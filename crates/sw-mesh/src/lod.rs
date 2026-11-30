//! Welding and decimation.
//!
//! Vertices are welded by position, with one *wedge* per (position, CAD face,
//! normal). Decimation collapses an edge onto one of its own end points, so
//! every vertex and normal that survives is one SolidWorks wrote. A vertex may
//! only move onto one that touches all of its CAD faces, along their shared
//! edge, so face borders stay crisp. Error is a quadric distance in metres.

use crate::tess::{unit, Geometry};
use rayon::prelude::*;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// Small multiply hash for integer keys. Keys come from file content, so this
/// can be made to collide; the tables it is used in are bounded by `Limits`.
#[derive(Default)]
pub struct IntHash(u64);
impl Hasher for IntHash {
    fn finish(&self) -> u64 {
        self.0 ^ (self.0 >> 29)
    }
    fn write(&mut self, b: &[u8]) {
        for c in b.chunks(4) {
            let mut x = [0u8; 4];
            x[..c.len()].copy_from_slice(c);
            self.write_u32(u32::from_le_bytes(x));
        }
    }
    fn write_u32(&mut self, v: u32) {
        self.0 = (self.0.rotate_left(5) ^ u64::from(v)).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    }
    fn write_u64(&mut self, v: u64) {
        self.write_u32(v as u32);
        self.write_u32((v >> 32) as u32);
    }
}
type Map<K, V> = HashMap<K, V, BuildHasherDefault<IntHash>>;

/// Octahedral normal, 16 bit.
pub fn oct(n: [f32; 3]) -> [i16; 2] {
    let s = n[0].abs() + n[1].abs() + n[2].abs();
    if s < 1e-12 {
        return [0, 0];
    }
    let (mut x, mut y) = (n[0] / s, n[1] / s);
    if n[2] < 0.0 {
        let (a, b) = (x, y);
        x = (1.0 - b.abs()) * if a >= 0.0 { 1.0 } else { -1.0 };
        y = (1.0 - a.abs()) * if b >= 0.0 { 1.0 } else { -1.0 };
    }
    let q = |v: f32| (v.clamp(-1.0, 1.0) * 32767.0).round() as i16;
    [q(x), q(y)]
}

pub fn unoct(o: [i16; 2]) -> [f32; 3] {
    let (x, y) = (f32::from(o[0]) / 32767.0, f32::from(o[1]) / 32767.0);
    let z = 1.0 - x.abs() - y.abs();
    let t = (-z).max(0.0);
    unit([x - t.copysign(x), y - t.copysign(y), z])
}

/// An indexed mesh: triangles of wedges, wedges on welded positions.
#[derive(Clone, Debug, Default)]
pub struct Lod {
    pub pos: Vec<[f32; 3]>,
    pub wedge_pos: Vec<u32>,
    pub wedge_nrm: Vec<[i16; 2]>,
    pub wedge_face: Vec<u32>,
    pub tris: Vec<[u32; 3]>,
    /// Largest accepted error so far, metres.
    pub error: f32,
}

type P = [f64; 3];
fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: P, b: P) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: P, b: P) -> P {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn len(a: P) -> f64 {
    dot(a, a).sqrt()
}

pub fn weld(g: &Geometry) -> Lod {
    let mut l = Lod::default();
    let mut at: Map<[u32; 3], u32> = Map::default();
    let mut wedge: Map<[u32; 3], u32> = Map::default();
    let bits = |v: f32| if v == 0.0 { 0 } else { v.to_bits() };
    let mut map = vec![u32::MAX; g.pos.len()];
    let mut flat: Vec<P> = Vec::new();
    for t in &g.tris {
        if t.iter().any(|&v| v as usize >= g.pos.len()) {
            continue;
        }
        let mut out = [0u32; 3];
        for (k, &v) in t.iter().enumerate() {
            let v = v as usize;
            if map[v] == u32::MAX {
                let p = g.pos[v];
                let n = l.pos.len() as u32;
                let w = *at.entry([bits(p[0]), bits(p[1]), bits(p[2])]).or_insert(n);
                if w == n {
                    l.pos.push(p);
                }
                let o = oct(g.nrm[v]);
                let key = [w, g.vface[v], (u32::from(o[0] as u16) << 16) | u32::from(o[1] as u16)];
                let n = l.wedge_pos.len() as u32;
                let e = *wedge.entry(key).or_insert(n);
                if e == n {
                    l.wedge_pos.push(w);
                    l.wedge_nrm.push(o);
                    l.wedge_face.push(g.vface[v]);
                    flat.push(if g.nrm[v] == [0.0; 3] { [0.0; 3] } else { [f64::NAN; 3] });
                }
                map[v] = e;
            }
            out[k] = map[v];
        }
        let w = out.map(|e| l.wedge_pos[e as usize]);
        if w[0] == w[1] || w[1] == w[2] || w[0] == w[2] {
            continue;
        }
        // A missing normal takes the triangles' own.
        if out.iter().any(|&e| flat[e as usize][0].is_finite()) {
            let p = w.map(|i| l.pos[i as usize].map(f64::from));
            let n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
            for &e in &out {
                let f = &mut flat[e as usize];
                if f[0].is_finite() {
                    *f = [f[0] + n[0], f[1] + n[1], f[2] + n[2]];
                }
            }
        }
        l.tris.push(out);
    }
    for (o, f) in l.wedge_nrm.iter_mut().zip(&flat) {
        let s = len(*f);
        if s.is_finite() && s > 0.0 {
            *o = oct([(f[0] / s) as f32, (f[1] / s) as f32, (f[2] / s) as f32]);
        }
    }
    l
}

impl Lod {
    fn corner(&self, e: u32) -> usize {
        self.wedge_pos[e as usize] as usize
    }
    fn points(&self, t: &[u32; 3]) -> [u32; 3] {
        t.map(|e| self.wedge_pos[e as usize])
    }

    pub fn bounds(&self) -> Option<([f32; 3], [f32; 3])> {
        let mut it = self.tris.iter().flatten().map(|&e| self.pos[self.corner(e)]);
        let first = it.next()?;
        Some(it.fold((first, first), |(mut a, mut b), p| {
            for k in 0..3 {
                a[k] = a[k].min(p[k]);
                b[k] = b[k].max(p[k]);
            }
            (a, b)
        }))
    }

    /// CAD edges as pairs of wedges: (sharp, tangent). An edge is one that a
    /// face's triangles use once; tangent when the neighbour across it has the
    /// same normals there.
    pub fn edges(&self) -> (Vec<[u32; 2]>, Vec<[u32; 2]>) {
        // Sorted by (face, low, high): runs of one are the borders.
        let mut all: Vec<(u32, u64, [u32; 2])> = Vec::with_capacity(self.tris.len() * 3);
        for t in &self.tris {
            let f = self.wedge_face[t[0] as usize];
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                let (pa, pb) = (self.wedge_pos[a as usize], self.wedge_pos[b as usize]);
                let (a, b, lo, hi) = if pa < pb { (a, b, pa, pb) } else { (b, a, pb, pa) };
                all.push((f, (u64::from(lo) << 32) | u64::from(hi), [a, b]));
            }
        }
        all.sort_unstable();
        let mut border: Vec<(u64, u32, [u32; 2])> = Vec::new();
        let mut i = 0;
        while i < all.len() {
            let mut j = i + 1;
            while j < all.len() && (all[j].0, all[j].1) == (all[i].0, all[i].1) {
                j += 1;
            }
            if j - i == 1 {
                border.push((all[i].1, all[i].0, all[i].2));
            }
            i = j;
        }
        drop(all);
        border.sort_unstable();
        let (mut sharp, mut tangent) = (Vec::new(), Vec::new());
        let n = |e: u32| unoct(self.wedge_nrm[e as usize]);
        let near = |a: u32, b: u32| {
            let (p, q) = (n(a), n(b));
            p[0] * q[0] + p[1] * q[1] + p[2] * q[2] > 0.985
        };
        let mut i = 0;
        while i < border.len() {
            let mut j = i + 1;
            while j < border.len() && border[j].0 == border[i].0 {
                j += 1;
            }
            let e = border[i].2;
            let smooth = j - i == 2 && near(e[0], border[i + 1].2[0]) && near(e[1], border[i + 1].2[1]);
            if smooth { tangent.push(e) } else { sharp.push(e) }
            i = j;
        }
        (sharp, tangent)
    }
}

/// Symmetric quadric: xx xy xz yy yz zz, x y z, constant.
#[derive(Clone, Copy, Default)]
struct Quadric {
    q: [f64; 10],
    w: f64,
}

impl Quadric {
    fn add_plane(&mut self, n: P, d: f64, w: f64) {
        let t = [n[0] * n[0], n[0] * n[1], n[0] * n[2], n[1] * n[1], n[1] * n[2], n[2] * n[2], n[0] * d, n[1] * d, n[2] * d, d * d];
        for (a, b) in self.q.iter_mut().zip(t) {
            *a += b * w;
        }
        self.w += w;
    }
    fn add(&mut self, o: &Quadric) {
        for (a, b) in self.q.iter_mut().zip(o.q) {
            *a += b;
        }
        self.w += o.w;
    }
    /// Mean squared distance of `p` from the planes.
    fn at(&self, p: P) -> f64 {
        if self.w <= 0.0 {
            return 0.0;
        }
        let q = &self.q;
        let [x, y, z] = p;
        let v = q[0] * x * x + 2.0 * q[1] * x * y + 2.0 * q[2] * x * z + q[3] * y * y + 2.0 * q[4] * y * z + q[5] * z * z
            + 2.0 * (q[6] * x + q[7] * y + q[8] * z)
            + q[9];
        (v / self.w).max(0.0)
    }
}

/// A mesh that can be decimated further and further.
pub struct Simplifier {
    pub lod: Lod,
    quadrics: Vec<Quadric>,
    centre: P,
}

struct Adjacency {
    start: Vec<u32>,
    tri: Vec<u32>,
}

impl Adjacency {
    fn of(l: &Lod) -> Self {
        let mut start = vec![0u32; l.pos.len() + 1];
        for t in &l.tris {
            for p in l.points(t) {
                start[p as usize + 1] += 1;
            }
        }
        for i in 1..start.len() {
            start[i] += start[i - 1];
        }
        let mut fill = start.clone();
        let mut tri = vec![0u32; l.tris.len() * 3];
        for (i, t) in l.tris.iter().enumerate() {
            for p in l.points(t) {
                let f = &mut fill[p as usize];
                tri[*f as usize] = i as u32;
                *f += 1;
            }
        }
        Adjacency { start, tri }
    }
    fn tris(&self, p: u32) -> &[u32] {
        &self.tri[self.start[p as usize] as usize..self.start[p as usize + 1] as usize]
    }
}

/// Vertices with more triangles than this stay where they are.
const MAX_VALENCE: usize = 64;

impl Simplifier {
    pub fn new(lod: Lod) -> Self {
        let centre = lod.bounds().map_or([0.0; 3], |(a, b)| [0, 1, 2].map(|k| (f64::from(a[k]) + f64::from(b[k])) / 2.0));
        let mut s = Simplifier { quadrics: vec![Quadric::default(); lod.pos.len()], lod, centre };
        for t in &s.lod.tris {
            let pts = s.lod.points(t);
            let p = pts.map(|i| s.point(i));
            let n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
            let a = len(n);
            if a <= 0.0 {
                continue;
            }
            let n = n.map(|x| x / a);
            for &i in &pts {
                s.quadrics[i as usize].add_plane(n, -dot(n, p[0]), a);
            }
        }
        // Face borders are held sideways too, or a tangent border would drift.
        let (sharp, tangent) = s.lod.edges();
        for e in sharp.iter().chain(&tangent) {
            let (a, b) = (s.lod.wedge_pos[e[0] as usize], s.lod.wedge_pos[e[1] as usize]);
            let (p, q) = (s.point(a), s.point(b));
            let d = sub(q, p);
            let nr = unoct(s.lod.wedge_nrm[e[0] as usize]).map(f64::from);
            let n = cross(d, nr);
            let l = len(n);
            if l <= 0.0 {
                continue;
            }
            let n = n.map(|x| x / l);
            let w = dot(d, d);
            for i in [a, b] {
                s.quadrics[i as usize].add_plane(n, -dot(n, p), w);
            }
        }
        s
    }

    /// Forget the vertices and wedges no triangle uses any more.
    pub fn compact(&mut self) {
        let l = &self.lod;
        let mut pmap = vec![u32::MAX; l.pos.len()];
        let mut wmap = vec![u32::MAX; l.wedge_pos.len()];
        let mut o = Lod { error: l.error, ..Lod::default() };
        let mut quadrics = Vec::new();
        for t in &l.tris {
            o.tris.push(t.map(|e| {
                let e = e as usize;
                if wmap[e] == u32::MAX {
                    let p = l.wedge_pos[e] as usize;
                    if pmap[p] == u32::MAX {
                        pmap[p] = o.pos.len() as u32;
                        o.pos.push(l.pos[p]);
                        quadrics.push(self.quadrics[p]);
                    }
                    wmap[e] = o.wedge_pos.len() as u32;
                    o.wedge_pos.push(pmap[p]);
                    o.wedge_nrm.push(l.wedge_nrm[e]);
                    o.wedge_face.push(l.wedge_face[e]);
                }
                wmap[e]
            }));
        }
        self.lod = o;
        self.quadrics = quadrics;
    }

    fn point(&self, i: u32) -> P {
        let p = self.lod.pos[i as usize];
        [0, 1, 2].map(|k| f64::from(p[k]) - self.centre[k])
    }

    /// Collapse everything that stays within `eps` metres, down to `target`
    /// triangles at most.
    pub fn run(&mut self, eps: f64, target: usize) {
        for _ in 0..40 {
            if self.lod.tris.len() <= target {
                break;
            }
            let before = self.lod.tris.len();
            if !self.pass(eps, target) || (before - self.lod.tris.len()) * 40 < before {
                break;
            }
        }
    }

    fn pass(&mut self, eps: f64, target: usize) -> bool {
        let adj = Adjacency::of(&self.lod);
        let limit = eps * eps;
        let mut candidates: Vec<(f32, u32, u32)> = self
            .lod
            .tris
            .par_iter()
            .with_min_len(4096)
            .flat_map_iter(|t| {
                let p = self.lod.points(t);
                [(p[0], p[1]), (p[1], p[2]), (p[2], p[0])].into_iter().filter_map(|(a, b)| {
                    // An inner edge comes up once from each side.
                    if a > b && adj.tris(a).iter().filter(|&&o| self.has(o, b)).count() > 1 {
                        return None;
                    }
                    let (x, y) = (self.cost(&adj, a, b, eps), self.cost(&adj, b, a, eps));
                    let (c, u, v) = match (x, y) {
                        (Some(x), Some(y)) if x <= y => (x, a, b),
                        (_, Some(y)) => (y, b, a),
                        (Some(x), None) => (x, a, b),
                        (None, None) => return None,
                    };
                    (c <= limit).then_some((c as f32, u, v))
                })
            })
            .collect();
        candidates.par_sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));

        let n = self.lod.pos.len();
        let mut locked = vec![false; n];
        let mut dead = vec![false; n];
        let mut wedge_to: Vec<u32> = (0..self.lod.wedge_pos.len() as u32).collect();
        let mut left = self.lod.tris.len();
        let mut worst = 0f32;
        let mut any = false;
        for (c, u, v) in candidates {
            if locked[u as usize] || dead[v as usize] || left <= target {
                continue;
            }
            if !self.keeps_shape(&adj, u, v, eps) {
                continue;
            }
            self.move_wedges(&adj, u, v, &mut wedge_to);
            let q = self.quadrics[u as usize];
            self.quadrics[v as usize].add(&q);
            dead[u as usize] = true;
            locked[v as usize] = true;
            for &t in adj.tris(u) {
                let p = self.lod.points(&self.lod.tris[t as usize]);
                if p.contains(&v) {
                    left = left.saturating_sub(1);
                }
                for x in p {
                    locked[x as usize] = true;
                }
            }
            worst = worst.max(c);
            any = true;
        }
        if !any {
            return false;
        }
        self.lod.error = self.lod.error.max(worst.sqrt());
        let mut tris = std::mem::take(&mut self.lod.tris);
        for t in &mut tris {
            for e in t.iter_mut() {
                *e = wedge_to[*e as usize];
            }
        }
        tris.retain(|t| {
            let p = self.lod.points(t);
            p[0] != p[1] && p[1] != p[2] && p[0] != p[2]
        });
        self.lod.tris = tris;
        true
    }

    /// Error of moving `u` onto `v`, or `None` when that is not allowed.
    fn cost(&self, adj: &Adjacency, u: u32, v: u32, eps: f64) -> Option<f64> {
        let tu = adj.tris(u);
        if tu.len() > MAX_VALENCE || adj.tris(v).len() > MAX_VALENCE {
            return None;
        }
        let (pu, pv) = (self.point(u), self.point(v));
        let d = sub(pu, pv);
        let l2 = dot(d, d);
        // Anything smaller than the error is not worth its corners.
        if l2 >= eps * eps {
            let mut faces = [0u32; 8];
            let mut n = 0;
            // Faces on the edge u v, and how often: once is a border.
            let mut border = false;
            for &t in tu {
                let f = self.face(t);
                if !faces[..n].contains(&f) {
                    *faces.get_mut(n)? = f;
                    n += 1;
                }
                if self.has(t, v) {
                    let same = tu.iter().filter(|&&o| self.has(o, v) && self.face(o) == f).count();
                    border |= same == 1;
                }
            }
            if n >= 2 && !border {
                return None;
            }
            if n == 1 && !border && self.on_border(tu, u) {
                return None;
            }
            for f in &faces[..n] {
                if !adj.tris(v).iter().any(|&t| self.face(t) == *f) {
                    return None;
                }
            }
        }
        Some(self.quadrics[u as usize].at(pv) + l2 * 1e-7)
    }

    /// `u` lies on an open border of its only face.
    fn on_border(&self, tu: &[u32], u: u32) -> bool {
        tu.iter().any(|&t| {
            let p = self.lod.points(&self.lod.tris[t as usize]);
            p.iter().any(|&x| x != u && tu.iter().filter(|&&o| self.has(o, x)).count() == 1)
        })
    }

    fn face(&self, t: u32) -> u32 {
        self.lod.wedge_face[self.lod.tris[t as usize][0] as usize]
    }
    fn has(&self, t: u32, p: u32) -> bool {
        self.lod.points(&self.lod.tris[t as usize]).contains(&p)
    }

    /// No triangle that stays may turn over or become a sliver.
    fn keeps_shape(&self, adj: &Adjacency, u: u32, v: u32, eps: f64) -> bool {
        let pv = self.point(v);
        for &t in adj.tris(u) {
            let p = self.lod.points(&self.lod.tris[t as usize]);
            if p.contains(&v) {
                continue;
            }
            let old = p.map(|i| self.point(i));
            let new = p.map(|i| if i == u { pv } else { self.point(i) });
            let a = cross(sub(old[1], old[0]), sub(old[2], old[0]));
            let b = cross(sub(new[1], new[0]), sub(new[2], new[0]));
            let (la, lb) = (len(a), len(b));
            if la <= 0.0 {
                continue;
            }
            let longest = [(0, 1), (1, 2), (2, 0)].map(|(i, j)| len(sub(new[i], new[j]))).into_iter().fold(0.0, f64::max);
            if longest < eps {
                continue; // too small to see either way
            }
            if lb <= 1e-3 * longest * longest && lb < la {
                return false;
            }
            if dot(a, b) < 0.25 * la * lb {
                return false;
            }
        }
        true
    }

    /// Every wedge of `u` becomes the wedge of `v` on the same face with the
    /// closest normal, or a new one when `v` is not on that face.
    fn move_wedges(&mut self, adj: &Adjacency, u: u32, v: u32, wedge_to: &mut Vec<u32>) {
        let mut mine: Vec<u32> = Vec::with_capacity(8);
        for &t in adj.tris(u) {
            for e in self.lod.tris[t as usize] {
                if self.lod.wedge_pos[e as usize] == u && !mine.contains(&e) {
                    mine.push(e);
                }
            }
        }
        for e in mine {
            let face = self.lod.wedge_face[e as usize];
            let n = unoct(self.lod.wedge_nrm[e as usize]);
            let mut best: Option<(f32, u32)> = None;
            for &t in adj.tris(v) {
                for o in self.lod.tris[t as usize] {
                    if self.lod.wedge_pos[o as usize] == v && self.lod.wedge_face[o as usize] == face {
                        let m = unoct(self.lod.wedge_nrm[o as usize]);
                        let d = n[0] * m[0] + n[1] * m[1] + n[2] * m[2];
                        if best.map_or(true, |b| d > b.0) {
                            best = Some((d, o));
                        }
                    }
                }
            }
            wedge_to[e as usize] = match best {
                Some((_, o)) => o,
                None => {
                    let new = self.lod.wedge_pos.len() as u32;
                    self.lod.wedge_pos.push(v);
                    self.lod.wedge_nrm.push(self.lod.wedge_nrm[e as usize]);
                    self.lod.wedge_face.push(face);
                    wedge_to.push(new);
                    new
                }
            };
        }
    }
}
