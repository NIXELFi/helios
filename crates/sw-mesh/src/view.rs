//! Which way round to show a model first.
//!
//! The picture SolidWorks saved was taken from some view that is not stored
//! where we know to look. Rather than guess, the model is drawn very small from
//! each likely view and compared with the picture, outline and colours, so it
//! appears the way its thumbnail shows it.

use crate::colour::DEFAULT;
use crate::model::{Model, Xf};

/// Columns right, up, toward the viewer, rows x y z: the layout SolidWorks
/// saves and the viewer reads.
pub type View = [f64; 9];

/// Isometric with Y up, what a new SolidWorks part opens with.
pub const ISO: View = [
    std::f64::consts::FRAC_1_SQRT_2, -0.408_248_290_463_863, 0.577_350_269_189_625_8,
    0.0, 0.816_496_580_927_726, 0.577_350_269_189_625_8,
    -std::f64::consts::FRAC_1_SQRT_2, -0.408_248_290_463_863, 0.577_350_269_189_625_8,
];

/// The picture: `true` where the object is, and its colours when known. Row
/// major, cropped or not.
pub struct Mask<'a> {
    pub width: usize,
    pub height: usize,
    pub on: &'a [bool],
    pub rgba: Option<&'a [u8]>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Choice {
    pub view: View,
    /// saved | picture | default
    pub from: &'static str,
    /// Overlap with the picture's outline, 0 to 1, when there was one.
    pub overlap: Option<f64>,
}

const GRID: usize = 72;
/// Triangles looked at per candidate.
const MAX_TRIS: usize = 24_000;

#[derive(Clone, Copy)]
struct Tri {
    p: [[f64; 3]; 3],
    /// Unit normal, either way round.
    n: [f64; 3],
    rgb: [f32; 3],
}

fn place(x: &Xf, p: [f32; 3]) -> [f64; 3] {
    let p = p.map(f64::from);
    [0, 1, 2].map(|r| x[4 * r] * p[0] + x[4 * r + 1] * p[1] + x[4 * r + 2] * p[2] + x[4 * r + 3])
}

/// The biggest triangles of the model, placed.
fn sample(m: &Model, focus: &[f64; 6]) -> Vec<Tri> {
    let total = m.drawn_triangles();
    // Every k-th from a very large model, then the largest of those.
    let step = (total / 400_000).max(1);
    let mut all: Vec<(f64, Tri)> = Vec::new();
    for i in &m.instances {
        let Some(mesh) = m.meshes.get(i.mesh as usize) else { continue };
        for t in mesh.geo.tris.iter().step_by(step) {
            let Some(p) = corners(mesh, t) else { continue };
            let p = p.map(|p| place(&i.xf, p));
            if (0..3).any(|k| p[0][k] < focus[k] || p[0][k] > focus[k + 3]) {
                continue;
            }
            let e = |a: [f64; 3], b: [f64; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
            let (a, b) = (e(p[1], p[0]), e(p[2], p[0]));
            let c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
            let l = (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt();
            if !(l > 0.0) {
                continue;
            }
            let face = mesh.geo.vface.get(t[0] as usize).copied().unwrap_or(0) as usize;
            let col = mesh.colours.get(face).copied().flatten().or(mesh.fallback).unwrap_or(DEFAULT);
            all.push((l, Tri { p, n: c.map(|x| x / l), rgb: [0, 1, 2].map(|k| f32::from(col[k]) / 255.0) }));
        }
    }
    if all.len() > MAX_TRIS {
        all.select_nth_unstable_by(MAX_TRIS, |a, b| b.0.total_cmp(&a.0));
        all.truncate(MAX_TRIS);
    }
    all.into_iter().map(|t| t.1).collect()
}

fn corners(mesh: &crate::model::Mesh, t: &[u32; 3]) -> Option<[[f32; 3]; 3]> {
    let p = &mesh.geo.pos;
    Some([*p.get(t[0] as usize)?, *p.get(t[1] as usize)?, *p.get(t[2] as usize)?])
}

/// A `GRID` square picture: depth (minus infinity where nothing is) and colour.
struct Small {
    z: Vec<f64>,
    rgb: Vec<[f32; 3]>,
}

/// The object's own box scaled to fit, centred.
fn draw(tris: &[Tri], v: &View) -> Small {
    let axis = |p: [f64; 3], c: usize| p[0] * v[c] + p[1] * v[3 + c] + p[2] * v[6 + c];
    let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
    for p in tris.iter().flat_map(|t| t.p) {
        for (k, q) in [axis(p, 0), -axis(p, 1)].into_iter().enumerate() {
            lo[k] = lo[k].min(q);
            hi[k] = hi[k].max(q);
        }
    }
    let mut out = Small { z: vec![f64::NEG_INFINITY; GRID * GRID], rgb: vec![[0.0; 3]; GRID * GRID] };
    let size = (hi[0] - lo[0]).max(hi[1] - lo[1]);
    if !(size > 0.0) || !size.is_finite() {
        return out;
    }
    let s = (GRID as f64 - 1.0) / size;
    let off = [0, 1].map(|k| (GRID as f64 - (hi[k] - lo[k]) * s) / 2.0 - lo[k] * s);
    for t in tris {
        let n = [axis(t.n, 0), axis(t.n, 1), axis(t.n, 2)];
        let up = if n[2] < 0.0 { -1.0 } else { 1.0 };
        // SolidWorks' default light: from above left of the viewer.
        let lit = (0.5 + 0.5 * (up * (-0.25 * n[0] + 0.55 * n[1] + 0.8 * n[2])).max(0.0)) as f32;
        let p = t.p.map(|p| [axis(p, 0) * s + off[0], -axis(p, 1) * s + off[1], axis(p, 2) * s]);
        fill(&mut out, p, t.rgb.map(|c| (c * lit).min(1.0)));
    }
    out
}

fn fill(out: &mut Small, t: [[f64; 3]; 3], rgb: [f32; 3]) {
    let clamp = |v: f64| v.clamp(0.0, GRID as f64 - 1.0) as usize;
    let mut put = |x: usize, y: usize, z: f64| {
        let i = y * GRID + x;
        if z > out.z[i] {
            out.z[i] = z;
            out.rgb[i] = rgb;
        }
    };
    // Corners always count, so nothing thin vanishes.
    for p in t {
        put(clamp(p[0]), clamp(p[1]), p[2]);
    }
    let (x0, x1) = (t.iter().map(|p| p[0]).fold(f64::MAX, f64::min), t.iter().map(|p| p[0]).fold(f64::MIN, f64::max));
    let (y0, y1) = (t.iter().map(|p| p[1]).fold(f64::MAX, f64::min), t.iter().map(|p| p[1]).fold(f64::MIN, f64::max));
    let area = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[1][1] - t[0][1]) * (t[2][0] - t[0][0]);
    if area.abs() < 1e-9 {
        return;
    }
    let side = |a: [f64; 3], b: [f64; 3], x: f64, y: f64| ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
    for y in clamp(y0)..=clamp(y1) {
        for x in clamp(x0)..=clamp(x1) {
            let (cx, cy) = (x as f64 + 0.5, y as f64 + 0.5);
            let w = [side(t[1], t[2], cx, cy), side(t[2], t[0], cx, cy), side(t[0], t[1], cx, cy)];
            if w.iter().all(|w| *w >= -1e-9) {
                put(x, y, w[0] * t[0][2] + w[1] * t[1][2] + w[2] * t[2][2]);
            }
        }
    }
}

struct Target {
    on: Vec<bool>,
    rgb: Option<Vec<[f32; 3]>>,
}

fn target(m: &Mask<'_>) -> Option<Target> {
    let area = m.width.checked_mul(m.height)?;
    if area == 0 || m.on.len() != area {
        return None;
    }
    let rgba = m.rgba.filter(|c| c.len() == area * 4);
    let (mut x0, mut x1, mut y0, mut y1) = (usize::MAX, 0, usize::MAX, 0);
    for (i, _) in m.on.iter().enumerate().filter(|(_, &v)| v) {
        let (x, y) = (i % m.width, i / m.width);
        x0 = x0.min(x);
        x1 = x1.max(x);
        y0 = y0.min(y);
        y1 = y1.max(y);
    }
    if x0 > x1 || y0 > y1 {
        return None;
    }
    let (w, h) = ((x1 - x0 + 1) as f64, (y1 - y0 + 1) as f64);
    let s = w.max(h) / GRID as f64;
    let off = [(GRID as f64 - w / s) / 2.0, (GRID as f64 - h / s) / 2.0];
    let mut out = Target { on: vec![false; GRID * GRID], rgb: rgba.map(|_| vec![[0.0; 3]; GRID * GRID]) };
    for y in 0..GRID {
        for x in 0..GRID {
            let (px, py) = ((x as f64 + 0.5 - off[0]) * s, (y as f64 + 0.5 - off[1]) * s);
            if px >= 0.0 && py >= 0.0 && px < w && py < h {
                let i = (y0 + py as usize) * m.width + x0 + px as usize;
                out.on[y * GRID + x] = m.on[i];
                if let (Some(to), Some(c)) = (&mut out.rgb, rgba) {
                    to[y * GRID + x] = [0, 1, 2].map(|k| f32::from(c[4 * i + k]) / 255.0);
                }
            }
        }
    }
    Some(out)
}

/// (outline overlap, the same weighed with how well the colours agree).
fn compare(a: &Small, b: &Target) -> (f64, f64) {
    let (mut and, mut or, mut off) = (0usize, 0usize, 0f64);
    for (i, &y) in b.on.iter().enumerate() {
        let x = a.z[i] > f64::NEG_INFINITY;
        and += usize::from(x && y);
        or += usize::from(x || y);
        if x && y {
            if let Some(c) = &b.rgb {
                off += f64::from((0..3).map(|k| (a.rgb[i][k] - c[i][k]).abs()).sum::<f32>()) / 3.0;
            }
        }
    }
    if or == 0 {
        return (0.0, 0.0);
    }
    let o = and as f64 / or as f64;
    let same = if b.rgb.is_some() && and > 0 { 1.0 - (off / and as f64).min(1.0) } else { 1.0 };
    (o, o * same * same)
}

/// Box of every placed mesh: min, max.
fn place_box(m: &Model) -> Vec<(usize, [f64; 6])> {
    let local: Vec<Option<[f64; 6]>> = m
        .meshes
        .iter()
        .map(|g| {
            let first = g.geo.tris.first().and_then(|t| g.geo.pos.get(t[0] as usize))?.map(f64::from);
            Some(g.geo.pos.iter().fold([first[0], first[1], first[2], first[0], first[1], first[2]], |mut b, p| {
                for k in 0..3 {
                    b[k] = b[k].min(f64::from(p[k]));
                    b[k + 3] = b[k + 3].max(f64::from(p[k]));
                }
                b
            }))
        })
        .collect();
    m.instances
        .iter()
        .filter_map(|i| {
            let b = local.get(i.mesh as usize).copied().flatten()?;
            let mut o = [f64::MAX, f64::MAX, f64::MAX, f64::MIN, f64::MIN, f64::MIN];
            for c in 0..8 {
                let p = [0, 1, 2].map(|k| if c >> k & 1 == 0 { b[k] } else { b[k + 3] });
                for r in 0..3 {
                    let v = i.xf[4 * r] * p[0] + i.xf[4 * r + 1] * p[1] + i.xf[4 * r + 2] * p[2] + i.xf[4 * r + 3];
                    o[r] = o[r].min(v);
                    o[r + 3] = o[r + 3].max(v);
                }
            }
            Some((i.mesh as usize, o))
        })
        .collect()
}

/// The box worth framing: everything, less a few parts parked far from the
/// rest (a spare shock under the car). Parts count as parked when an empty slab
/// of a tenth of the model's length separates at most a fiftieth of them.
pub fn focus(m: &Model) -> [f64; 6] {
    let mut boxes: Vec<[f64; 6]> = place_box(m).into_iter().map(|b| b.1).collect();
    let all = |b: &[[f64; 6]]| {
        b.iter().fold([f64::MAX, f64::MAX, f64::MAX, f64::MIN, f64::MIN, f64::MIN], |mut o, b| {
            for k in 0..3 {
                o[k] = o[k].min(b[k]);
                o[k + 3] = o[k + 3].max(b[k + 3]);
            }
            o
        })
    };
    if boxes.is_empty() {
        return [0.0; 6];
    }
    for _ in 0..4 {
        let o = all(&boxes);
        let mut cut: Option<(usize, f64, bool)> = None;
        for k in 0..3 {
            let gap = (0..3).map(|j| o[j + 3] - o[j]).fold(0.0, f64::max) * 0.1;
            boxes.sort_by(|a, b| a[k].total_cmp(&b[k]));
            let mut end = boxes[0][k + 3];
            for (i, b) in boxes.iter().enumerate().skip(1) {
                let few = (boxes.len() / 50).max(1);
                if b[k] - end > gap && boxes.len() >= 12 {
                    if i <= few {
                        cut = Some((k, end, true));
                    } else if boxes.len() - i <= few && cut.is_none() {
                        cut = Some((k, b[k], false));
                    }
                }
                end = end.max(b[k + 3]);
            }
            if cut.is_some() {
                break;
            }
        }
        match cut {
            Some((k, at, true)) => boxes.retain(|b| b[k] > at),
            Some((k, at, false)) => boxes.retain(|b| b[k] < at),
            None => break,
        }
        if boxes.is_empty() {
            return o;
        }
    }
    let mut o = all(&boxes);
    // A hair of slack, so points on the box are inside it.
    let slack = (0..3).map(|k| o[k + 3] - o[k]).fold(0.0, f64::max) * 1e-5;
    for k in 0..3 {
        o[k] -= slack;
        o[k + 3] += slack;
    }
    o
}

/// The 24 ways to turn an isometric onto the axes, right way up first.
fn isometrics() -> Vec<(View, bool)> {
    let mut out: Vec<(View, bool)> = Vec::new();
    for up_sign in [1.0, -1.0] {
        for up in [1usize, 2, 0] {
            for quarter in 0..4 {
                let (a, b) = ((up + 1) % 3, (up + 2) % 3);
                let (sa, sb) = [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)][quarter];
                let mut to = [0f64; 3];
                to[a] = sa * 0.577_350_269_189_625_8;
                to[b] = sb * 0.577_350_269_189_625_8;
                to[up] = up_sign * 0.577_350_269_189_625_8;
                let mut u = [0f64; 3];
                u[up] = up_sign;
                let d = u[0] * to[0] + u[1] * to[1] + u[2] * to[2];
                let mut v = [u[0] - d * to[0], u[1] - d * to[1], u[2] - d * to[2]];
                let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
                v = v.map(|x| x / l);
                let r = [v[1] * to[2] - v[2] * to[1], v[2] * to[0] - v[0] * to[2], v[0] * to[1] - v[1] * to[0]];
                out.push(([r[0], v[0], to[0], r[1], v[1], to[1], r[2], v[2], to[2]], up_sign < 0.0));
            }
        }
    }
    out
}

/// Pick the first view. With no usable picture: isometric.
pub fn choose(m: &Model, picture: Option<&Mask<'_>>) -> Choice {
    // Where the picture says nothing the isometric is right far more often than
    // the saved camera.
    let plain = Choice { view: ISO, from: "default", overlap: None };
    let Some(target) = picture.and_then(target) else { return plain };
    let tris = sample(m, &focus(m));
    if tris.is_empty() {
        return plain;
    }
    let assembly = m.instances.len() > 1;
    // In order of how likely they are. A later one has to be clearly better,
    // because a symmetric part looks the same from several.
    let (overlap, mut top) = compare(&draw(&tris, &ISO), &target);
    let plain_score = top;
    let mut best = Choice { view: ISO, from: "default", overlap: Some(overlap) };
    let mut scores = vec![top];
    let mut take = |view: View, from: &'static str, margin: f64| {
        let (overlap, s) = compare(&draw(&tris, &view), &target);
        scores.push(s);
        if s > top + margin {
            top = s;
            best = Choice { view, from, overlap: Some(overlap) };
        }
    };
    if let Some(v) = m.view {
        take(v, "saved", 0.05);
    }
    for (view, upside_down) in isometrics() {
        take(view, "picture", if upside_down { 0.10 } else { 0.06 });
    }
    // A picture that fits no view (cropped, zoomed, a bare sketch) says nothing.
    let overlap = best.overlap.unwrap_or(0.0);
    let agrees = agrees(best.from, m.view.as_ref(), &best.view);
    if overlap < 0.7 && !(assembly && ahead(overlap, top, plain_score, &scores, agrees)) {
        return Choice { overlap: best.overlap, ..plain };
    }
    best
}

/// A view the picture chose has the same axis up as the saved camera, right
/// way up: two separate hints that agree. The saved camera chosen for itself
/// agrees with itself trivially, so it never counts; a camera upside down is
/// more often some other rotation than a camera.
fn agrees(from: &str, saved: Option<&View>, best: &View) -> bool {
    from == "picture" && saved.and_then(up_axis).is_some_and(|u| u.1 && up_axis(best) == Some(u))
}

/// The model axis pointing up the screen, with its sign, when one clearly does.
fn up_axis(v: &View) -> Option<(usize, bool)> {
    let up = [v[1], v[4], v[7]];
    let k = (0..3).max_by(|&a, &b| up[a].abs().total_cmp(&up[b].abs()))?;
    (up[k].abs() >= 0.8).then_some((k, up[k] > 0.0))
}

/// An assembly's picture often shows what is hidden or not loaded here (a car with
/// its bounding boxes), so the right view fits it only half. It is still the right
/// one when it stands alone: a quarter better than every other, and far better
/// than the isometric it would be turned to instead, which lays a car on its side.
/// A view the saved camera agrees with (the same axis up) need not stand alone:
/// a car modelled Z up has a Y up view that fits its picture nearly as well,
/// lying on its side.
fn ahead(overlap: f64, top: f64, plain: f64, scores: &[f64], agrees: bool) -> bool {
    let next = scores.iter().copied().filter(|s| *s < top).fold(0.0, f64::max);
    overlap >= 0.45 && (top > next * 1.25 || agrees) && top > plain * 1.5
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn up_is_the_axis_the_camera_clearly_has_up() {
        assert_eq!(up_axis(&ISO), Some((1, true)));
        // A car seen three quarters from the front, Z up.
        let car = [-0.667, -0.218, 0.712, 0.744, -0.166, 0.647, -0.022, 0.962, 0.273];
        assert_eq!(up_axis(&car), Some((2, true)));
        let tilted = [1.0, 0.0, 0.0, 0.0, 0.7, -0.714, 0.0, 0.714, 0.7];
        assert_eq!(up_axis(&tilted), None);
    }

    #[test]
    fn a_view_the_camera_agrees_with_need_not_stand_alone() {
        // The scores a Z up car gave: its view first, a Y up one lying on its
        // side close behind.
        let scores = [0.125, 0.25, 0.194, 0.279, 0.312];
        assert!(!ahead(0.649, 0.312, 0.125, &scores, false));
        assert!(ahead(0.649, 0.312, 0.125, &scores, true));
        // Agreeing is not enough when the picture hardly fits, or the
        // isometric fits about as well.
        assert!(!ahead(0.40, 0.312, 0.125, &scores, true));
        assert!(!ahead(0.649, 0.312, 0.25, &scores, true));
    }

    #[test]
    fn only_a_picture_view_can_agree_with_the_camera() {
        let car = [-0.667, -0.218, 0.712, 0.744, -0.166, 0.647, -0.022, 0.962, 0.273];
        let z_up = isometrics().into_iter().find(|(v, _)| up_axis(v) == Some((2, true))).unwrap().0;
        assert!(agrees("picture", Some(&car), &z_up));
        assert!(!agrees("picture", Some(&car), &ISO));
        assert!(!agrees("picture", None, &z_up));
        // A saved Front view chosen as itself: no second opinion.
        let front = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        assert!(!agrees("saved", Some(&front), &front));
        assert!(agrees("picture", Some(&front), &ISO));
        assert!(!agrees("default", Some(&car), &z_up));
        // Upside down cameras never count.
        let z_down = isometrics().into_iter().find(|(v, _)| up_axis(v) == Some((2, false))).unwrap().0;
        assert!(!agrees("picture", Some(&z_down), &z_down));
    }

    #[test]
    fn isometrics_are_rotations_with_the_axis_up() {
        for (v, upside_down) in isometrics() {
            let det = v[0] * (v[4] * v[8] - v[5] * v[7]) - v[1] * (v[3] * v[8] - v[5] * v[6]) + v[2] * (v[3] * v[7] - v[4] * v[6]);
            assert!((det - 1.0).abs() < 1e-9);
            assert_eq!(up_axis(&v).map(|u| !u.1), Some(upside_down));
        }
    }
}
