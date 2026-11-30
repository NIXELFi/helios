//! One buffer per level of detail, laid out so the viewer can hand slices of it
//! straight to WebGL.
//!
//! ```text
//! "HM3D"  u32 version (1)  u32 header length  u32 0
//! header: JSON, padded with spaces to 4 bytes
//! body:   vertices, instances, indices, as the header's offsets say
//! ```
//!
//! Vertex, 16 bytes: u16 x y z (fractions of the mesh box), u16 0, i16 x2
//! octahedral normal, u8 x4 sRGB colour and opacity. Instance, 48 bytes: f32
//! 3x4, row major. Indices: u16 or u32. Little endian throughout.

use crate::colour::{Rgba, DEFAULT};
use crate::lod::{weld, Lod, Simplifier};
use crate::model::{Kind, Mesh, Model, Status, Xf};
use crate::view::Choice;
use crate::Limits;
use rayon::prelude::*;
use serde::Serialize;

pub const MAGIC: &[u8; 4] = b"HM3D";
pub const VERSION: u32 = 1;
pub const VERTEX: usize = 16;
pub const INSTANCE: usize = 48;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Detail {
    /// Cheap enough to orbit on integrated graphics.
    Fast,
    /// For zooming in.
    Fine,
}

#[derive(Clone, Debug)]
pub struct Level {
    pub bytes: Vec<u8>,
    pub triangles: usize,
    /// Placed parts left out because they were too small to keep.
    pub dropped: usize,
    /// Largest decimation error, metres.
    pub error: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Header<'a> {
    v: u32,
    kind: Kind,
    status: Status,
    detail: Detail,
    /// Every triangle in the file is here.
    exact: bool,
    has_fine: bool,
    triangles: usize,
    source_triangles: usize,
    parts: usize,
    dropped: usize,
    error: f32,
    view: [f64; 9],
    view_from: &'a str,
    view_overlap: Option<f64>,
    bbox: [f32; 6],
    /// The box to frame: `bbox` without parts parked far away.
    focus: [f64; 6],
    missing: usize,
    missing_names: &'a [String],
    missing_faces: usize,
    hidden: usize,
    suppressed: usize,
    truncated: bool,
    meshes: Vec<Table>,
}

/// vertex offset, vertex count, index offset, opaque count, clear count, line
/// offset, sharp count, tangent count, index bytes, instance offset, instance
/// count, box min, box size.
type Table = (usize, usize, usize, usize, usize, usize, usize, usize, usize, usize, usize, [f32; 3], [f32; 3]);

/// What the levels need of a mesh once its source arrays are gone.
struct Item {
    simple: Simplifier,
    colours: Vec<Option<Rgba>>,
    fallback: Rgba,
    places: Vec<Xf>,
    /// Radius of the box, metres.
    radius: f32,
}

impl Item {
    fn drawn(&self) -> usize {
        self.simple.lod.tris.len() * self.places.len()
    }
}

fn model_diagonal(items: &[Item]) -> f64 {
    let b = boxes(items);
    let d = [0, 1, 2].map(|k| f64::from(b[k + 3] - b[k]));
    (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt()
}

/// Box around every placed mesh: min, max.
fn boxes(items: &[Item]) -> [f32; 6] {
    let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for i in items {
        let Some((a, b)) = i.simple.lod.bounds() else { continue };
        for x in &i.places {
            for c in 0..8 {
                let p = [0, 1, 2].map(|k| f64::from(if c >> k & 1 == 0 { a[k] } else { b[k] }));
                for r in 0..3 {
                    let v = x[4 * r] * p[0] + x[4 * r + 1] * p[1] + x[4 * r + 2] * p[2] + x[4 * r + 3];
                    lo[r] = lo[r].min(v);
                    hi[r] = hi[r].max(v);
                }
            }
        }
    }
    if lo[0] > hi[0] {
        return [0.0; 6];
    }
    [lo[0] as f32, lo[1] as f32, lo[2] as f32, hi[0] as f32, hi[1] as f32, hi[2] as f32]
}

/// Triangles below this per mesh are not worth taking away.
const FLOOR: usize = 12;
/// One mesh is one draw call.
const MAX_MESHES: usize = 6000;
/// First error tried, and the largest, as fractions of the model's diagonal.
const FIRST: f64 = 1.5e-5;
const LAST: f64 = 6e-3;

/// One level of a model. A model with nothing to draw gives a header that says
/// why and an empty body.
pub fn pack(m: Model, view: &Choice, limits: &Limits, detail: Detail) -> Level {
    let source = m.drawn_triangles();
    let focus = crate::view::focus(&m);
    let budget = match detail {
        Detail::Fast => limits.fast_triangles,
        Detail::Fine => limits.fine_triangles,
    };
    // A model far over its budget starts with a larger step.
    let start = if source / 4 > budget { FIRST * 5.0 } else { FIRST };
    let mut places: Vec<Vec<Xf>> = vec![Vec::new(); m.meshes.len()];
    for i in &m.instances {
        if let Some(p) = places.get_mut(i.mesh as usize) {
            p.push(i.xf);
        }
    }
    let mut meta = m;
    let meshes: Vec<(Mesh, Vec<Xf>)> = std::mem::take(&mut meta.meshes)
        .into_iter()
        .zip(places)
        .filter(|(mesh, p)| !p.is_empty() && !mesh.geo.tris.is_empty())
        .collect();

    let heavy = source > budget;
    // A first, invisible step happens mesh by mesh while the source arrays are
    // freed, so a 12 M triangle car never sits in memory twice.
    let first = if heavy { source_diagonal(&meshes) * start } else { 0.0 };
    let mut items: Vec<Item> = meshes
        .into_par_iter()
        .with_max_len(1)
        .map(|(mesh, places)| {
            let lod = weld(&mesh.geo);
            let Mesh { geo, colours, fallback } = mesh;
            drop(geo);
            let radius = lod.bounds().map_or(0.0, |(a, b)| {
                ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt() / 2.0
            });
            let mut simple = Simplifier::new(lod);
            if heavy {
                simple.run(first, FLOOR);
                simple.compact();
            }
            Item { simple, colours, fallback: fallback.unwrap_or(DEFAULT), places, radius }
        })
        .filter(|i| !i.simple.lod.tris.is_empty())
        .collect();

    let diagonal = model_diagonal(&items);
    let mut eps = start * diagonal;
    let mut dropped = 0;
    let drawn = |items: &[Item]| items.iter().map(Item::drawn).sum::<usize>();
    // A model without a size, or without an end, never reaches the limit below.
    while diagonal > 0.0 && diagonal.is_finite() && drawn(&items) > budget && eps <= LAST * diagonal {
        items.par_iter_mut().with_max_len(1).for_each(|i| {
            i.simple.run(eps, FLOOR);
            i.simple.compact();
        });
        eps *= 1.8;
    }
    let mut total = drawn(&items);
    if total > budget || items.len() > MAX_MESHES {
        // Still too much: thousands of small parts. The smallest go.
        items.sort_by(|a, b| b.radius.total_cmp(&a.radius));
        while items.len() > 1 && (total > budget || items.len() > MAX_MESHES) {
            if let Some(i) = items.pop() {
                total -= i.drawn();
                dropped += i.places.len();
            }
        }
    }
    let has_fine = detail == Detail::Fast && heavy;
    write(&meta, view, &items, detail, source, dropped, has_fine, focus)
}

fn source_diagonal(meshes: &[(Mesh, Vec<Xf>)]) -> f64 {
    let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for (m, places) in meshes {
        let (mut a, mut b) = ([f32::MAX; 3], [f32::MIN; 3]);
        for p in &m.geo.pos {
            for k in 0..3 {
                a[k] = a[k].min(p[k]);
                b[k] = b[k].max(p[k]);
            }
        }
        if a[0] > b[0] {
            continue;
        }
        for x in places {
            for c in 0..8 {
                let p = [0, 1, 2].map(|k| f64::from(if c >> k & 1 == 0 { a[k] } else { b[k] }));
                for r in 0..3 {
                    let v = x[4 * r] * p[0] + x[4 * r + 1] * p[1] + x[4 * r + 2] * p[2] + x[4 * r + 3];
                    lo[r] = lo[r].min(v);
                    hi[r] = hi[r].max(v);
                }
            }
        }
    }
    if lo[0] > hi[0] {
        return 0.0;
    }
    ((hi[0] - lo[0]).powi(2) + (hi[1] - lo[1]).powi(2) + (hi[2] - lo[2]).powi(2)).sqrt()
}

struct Built {
    vertices: Vec<u8>,
    indices: Vec<u8>,
    lines: Vec<u8>,
    count: usize,
    opaque: usize,
    clear: usize,
    sharp: usize,
    tangent: usize,
    wide: bool,
    min: [f32; 3],
    size: [f32; 3],
}

fn build(i: &Item) -> Built {
    let l: &Lod = &i.simple.lod;
    let (min, max) = l.bounds().unwrap_or(([0.0; 3], [0.0; 3]));
    let size = [0, 1, 2].map(|k| max[k] - min[k]);
    let colour = |e: u32| -> Rgba {
        let f = l.wedge_face[e as usize] as usize;
        i.colours.get(f).copied().flatten().unwrap_or(i.fallback)
    };
    let mut slot = vec![u32::MAX; l.wedge_pos.len()];
    let mut vertices = Vec::new();
    let mut count = 0u32;
    let (mut opaque, mut clear) = (Vec::new(), Vec::new());
    for t in &l.tris {
        let out = t.map(|e| {
            let s = &mut slot[e as usize];
            if *s == u32::MAX {
                *s = count;
                count += 1;
                let p = l.pos[l.wedge_pos[e as usize] as usize];
                for k in 0..3 {
                    let q = if size[k] > 0.0 { ((p[k] - min[k]) / size[k] * 65535.0).round().clamp(0.0, 65535.0) as u16 } else { 0 };
                    vertices.extend_from_slice(&q.to_le_bytes());
                }
                vertices.extend_from_slice(&[0, 0]);
                for n in l.wedge_nrm[e as usize] {
                    vertices.extend_from_slice(&n.to_le_bytes());
                }
                vertices.extend_from_slice(&colour(e));
            }
            *s
        });
        if colour(t[0])[3] < 250 { clear.push(out) } else { opaque.push(out) }
    }
    let wide = count > 65535;
    let put = |o: &mut Vec<u8>, v: u32| {
        if wide { o.extend_from_slice(&v.to_le_bytes()) } else { o.extend_from_slice(&(v as u16).to_le_bytes()) }
    };
    let mut indices = Vec::new();
    for t in opaque.iter().chain(&clear) {
        for &v in t {
            put(&mut indices, v);
        }
    }
    let (sharp, tangent) = l.edges();
    let mut lines = Vec::new();
    for e in sharp.iter().chain(&tangent) {
        for &v in e {
            put(&mut lines, slot[v as usize]);
        }
    }
    Built {
        vertices,
        indices,
        lines,
        count: count as usize,
        opaque: opaque.len() * 3,
        clear: clear.len() * 3,
        sharp: sharp.len() * 2,
        tangent: tangent.len() * 2,
        wide,
        min,
        size,
    }
}

fn pad(v: &mut Vec<u8>) {
    while v.len() % 4 != 0 {
        v.push(0);
    }
}

#[allow(clippy::too_many_arguments)]
fn write(m: &Model, view: &Choice, items: &[Item], detail: Detail, source: usize, dropped: usize, has_fine: bool, focus: [f64; 6]) -> Level {
    let built: Vec<Built> = items.par_iter().map(build).collect();
    let triangles: usize = items.iter().map(Item::drawn).sum();
    let error = items.iter().map(|i| i.simple.lod.error).fold(0.0, f32::max);
    let parts: usize = items.iter().map(|i| i.places.len()).sum();

    let mut body: Vec<u8> = Vec::new();
    let mut table: Vec<Table> = Vec::with_capacity(built.len());
    for b in &built {
        table.push((body.len(), b.count, 0, b.opaque, b.clear, 0, b.sharp, b.tangent, if b.wide { 4 } else { 2 }, 0, 0, b.min, b.size));
        body.extend_from_slice(&b.vertices);
    }
    for (t, i) in table.iter_mut().zip(items) {
        t.9 = body.len();
        t.10 = i.places.len();
        for x in &i.places {
            for v in x {
                body.extend_from_slice(&(*v as f32).to_le_bytes());
            }
        }
    }
    for (t, b) in table.iter_mut().zip(&built) {
        t.2 = body.len();
        body.extend_from_slice(&b.indices);
        pad(&mut body);
        t.5 = body.len();
        body.extend_from_slice(&b.lines);
        pad(&mut body);
    }
    drop(built);
    let header = Header {
        v: VERSION,
        kind: m.kind,
        status: m.status,
        detail,
        exact: triangles == source && dropped == 0,
        has_fine,
        triangles,
        source_triangles: source,
        parts,
        dropped,
        error,
        view: view.view,
        view_from: view.from,
        view_overlap: view.overlap,
        bbox: boxes(items),
        focus,
        missing: m.missing,
        missing_names: &m.missing_names,
        missing_faces: m.missing_faces,
        hidden: m.hidden,
        suppressed: m.suppressed,
        truncated: m.truncated,
        meshes: table,
    };
    let mut json = serde_json::to_vec(&header).unwrap_or_default();
    while json.len() % 4 != 0 {
        json.push(b' ');
    }
    let mut bytes = Vec::with_capacity(16 + json.len() + body.len());
    bytes.extend_from_slice(MAGIC);
    bytes.extend_from_slice(&VERSION.to_le_bytes());
    bytes.extend_from_slice(&(json.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&[0; 4]);
    bytes.extend_from_slice(&json);
    bytes.extend_from_slice(&body);
    Level { bytes, triangles, dropped, error }
}

/// Cheap check that a stored buffer is whole: magic, version and a header whose
/// last offset lands inside.
pub fn looks_whole(b: &[u8]) -> bool {
    if b.len() < 16 || &b[..4] != MAGIC || b[4..8] != VERSION.to_le_bytes() {
        return false;
    }
    let n = u32::from_le_bytes([b[8], b[9], b[10], b[11]]) as usize;
    b.len() >= 16 + n && b.get(16) == Some(&b'{')
}
