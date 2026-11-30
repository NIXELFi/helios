//! `Contents/DisplayLists` of a part.

use crate::bytes::{find, u16_at};
use crate::colour::{self, Rgba};
use crate::container::Streams;
use crate::model::{Instance, Kind, Mesh, Model, Status, IDENTITY};
use crate::tess::{header_len, tag_before, Faces, Raw};
use crate::Limits;

pub const DISPLAY: &str = "Contents/DisplayLists";
const BODY: &[u8] = b"uoTempBodyTessData_c";
pub const FACE: &[u8] = b"uoTempFaceTessData_c";

pub fn decode(s: &Streams<'_>, limits: &Limits) -> Model {
    let png = s.get("PreviewPNG");
    let version = s.dl_version();
    let mut m = match s.get(DISPLAY) {
        Some(d) => decode_stream(&d, version, limits),
        None => Model::without(Kind::Part, Status::NoStream),
    };
    m.preview_png = png;
    m.dl_version = version;
    m
}

struct Found<'a> {
    raw: Raw<'a>,
    body: usize,
}

/// The stream alone, for tests and tools.
pub fn decode_stream(d: &[u8], version: u32, limits: &Limits) -> Model {
    let mut m = Model::without(Kind::Part, Status::Empty);
    let h = header_len(version);
    let Some(bt) = find(d, BODY, 0, d.len()) else { return m };
    let declared_bodies = bt.checked_sub(8).and_then(|o| u16_at(d, o)).unwrap_or(0) as usize;
    let Some(first) = find(d, FACE, bt, d.len()).map(|i| i + FACE.len()) else { return m };
    let part_colour = colour::part_colour(d, bt);
    m.view = colour::find_view(d, bt);

    // 1. Every record whose own counts agree.
    let mut raws: Vec<Raw<'_>> = Vec::new();
    let mut tris = 0usize;
    for r in Faces::new(d, bt, d.len()) {
        tris = tris.saturating_add(r.tri_count());
        if tris > limits.max_triangles || raws.len() >= limits.max_faces {
            m.truncated = true;
            break;
        }
        raws.push(r);
    }
    if raws.is_empty() {
        // Empty bodies, or an encoding this does not know.
        m.status = if u16_at(d, bt + 20) == Some(0) { Status::Empty } else { Status::Partial };
        return m;
    }

    // 2. Real faces repeat their counts in a header that follows the face class
    // tag. The rest are cosmetic thread skins hanging off a face.
    let mut tags: Vec<(u16, usize)> = Vec::new();
    let mut ok = Vec::with_capacity(raws.len());
    for r in &raws {
        let good = r.header_agrees(d, h);
        let is_first = r.start.checked_sub(h) == Some(first);
        let tag = tag_before(d, r, h);
        if good && !is_first && tag & 0x8000 != 0 {
            if let Some(t) = tags.iter_mut().find(|t| t.0 == tag) {
                t.1 += 1;
            } else if tags.len() < 64 {
                // Real files have one; a few more is already damage.
                tags.push((tag, 1));
            }
        }
        ok.push((good, is_first, tag));
    }
    // The first of the most common.
    let most = tags.iter().map(|t| t.1).max().unwrap_or(0);
    let face_tag = tags.iter().find(|t| t.1 == most).map_or(0, |t| t.0);
    let (ft, bodyt) = (face_tag.to_le_bytes(), face_tag.wrapping_sub(2).to_le_bytes());

    let mut declared: Vec<usize> = Vec::new();
    let mut got: Vec<usize> = Vec::new();
    let mut faces: Vec<Found<'_>> = Vec::new();
    let mut prev_end = raws[0].end;
    for (r, &(good, is_first, tag)) in raws.iter().zip(&ok) {
        if !(good && (is_first || (tag == face_tag && face_tag != 0))) {
            m.threads += 1;
            continue;
        }
        if is_first {
            declared.push(usize::from(u16_at(d, bt + 20).unwrap_or(0)));
            got.push(0);
        } else {
            if declared.is_empty() {
                // Damaged first body record.
                declared.push(0);
                got.push(0);
            }
            // Body records (body tag, face count, face tag) sit between the
            // previous face and this one. More than one means bodies whose
            // faces carry no triangles.
            let until = r.start - h;
            let mut at = prev_end;
            while face_tag != 0 && declared.len() < 65_536 {
                let Some(i) = find(d, &bodyt, at, until) else { break };
                if i + 6 <= until && d.get(i + 4..i + 6) == Some(&ft) {
                    declared.push(usize::from(u16_at(d, i + 2).unwrap_or(0)));
                    got.push(0);
                    at = i + 6;
                } else {
                    at = i + 1;
                }
            }
        }
        prev_end = r.end;
        if let Some(g) = got.last_mut() {
            *g += 1;
        }
        faces.push(Found { raw: *r, body: got.len().saturating_sub(1) });
    }

    // 3. After a face: its colour override, then the body record.
    let mut body_colour: Vec<Option<Rgba>> = vec![None; declared.len()];
    let mut face_colour: Vec<Option<Rgba>> = vec![None; faces.len()];
    for i in 0..faces.len() {
        let from = faces[i].raw.end;
        let next = faces.get(i + 1);
        let to = next.map_or(d.len().min(from + 200_000), |n| n.raw.start);
        let last_of_body = next.map_or(true, |n| n.body != faces[i].body);
        let mut limit = to;
        let mut info = false;
        if last_of_body {
            if let Some(name_at) = colour::body_info(d, from, to) {
                body_colour[faces[i].body] = colour::body_colour(d, name_at);
                limit = name_at;
                info = true;
            }
        }
        if info || !last_of_body {
            face_colour[i] = colour::vis_in(d, from, limit).filter(|v| v.back).map(|v| v.rgba(d));
        }
    }

    let mut mesh = Mesh { fallback: part_colour, ..Mesh::default() };
    for (f, c) in faces.iter().zip(&face_colour) {
        mesh.geo.push(&f.raw);
        mesh.colours.push(c.or(body_colour[f.body]));
    }
    m.missing_faces = declared.iter().zip(&got).map(|(a, b)| a.saturating_sub(*b)).sum();
    let full = declared.len() <= declared_bodies && declared.iter().zip(&got).all(|(a, b)| b <= a);
    m.status = if full && m.missing_faces == 0 && !m.truncated { Status::Ok } else { Status::Partial };
    m.meshes.push(mesh);
    m.instances.push(Instance { mesh: 0, xf: IDENTITY });
    m
}
