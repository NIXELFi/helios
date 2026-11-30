//! `moVisualProperties_c` records (colour and transparency) and the saved
//! camera.

use crate::bytes::{f64_at, find_all, wstr, WSTR};

pub type Rgba = [u8; 4];
/// What SolidWorks shows when nothing has a colour.
pub const DEFAULT: Rgba = [202, 209, 238, 255];
const CLASS: &[u8] = b"moVisualProperties_c";

/// A visual properties record.
#[derive(Clone, Copy, Debug)]
pub struct Vis {
    pub start: usize,
    /// After the fixed part, where two strings and six doubles follow.
    end: usize,
    rgb: [u8; 3],
    /// Refers back to a class seen before, rather than introducing it.
    pub back: bool,
}

impl Vis {
    pub fn rgba(&self, d: &[u8]) -> Rgba {
        let alpha = (|| {
            let (_, o) = wstr(d, self.end)?;
            let (_, o) = wstr(d, o)?;
            // ambient diffuse specular shininess transparency emission
            let t = f64_at(d, o + 32)?;
            f64_at(d, o + 40)?;
            (0.0..=1.0).contains(&t).then_some(1.0 - t)
        })()
        .unwrap_or(1.0);
        [self.rgb[0], self.rgb[1], self.rgb[2], (alpha * 255.0).round() as u8]
    }
}

/// Colour bytes at `o`, where the fixed part of a record starts.
fn body(d: &[u8], start: usize, o: usize, back: bool) -> Option<Vis> {
    let c = d.get(o..o.checked_add(15)?)?;
    (c[3] == 0 && c[12..15] == WSTR).then(|| Vis { start, end: o + 12, rgb: [c[0], c[1], c[2]], back })
}

/// A record starting exactly at `o`.
pub fn vis_at(d: &[u8], o: usize) -> Option<Vis> {
    if d.get(o..o.checked_add(4)?)? != [0xff; 4] {
        return None;
    }
    if *d.get(o + 5)? == 0x80 {
        if let Some(v) = body(d, o, o + 6, true) {
            return Some(v);
        }
    }
    if d.get(o + 4..o + 10)? == [0xff, 0xff, 1, 0, 20, 0] && d.get(o + 10..o + 30)? == CLASS {
        return body(d, o, o + 30, false);
    }
    None
}

/// First record in `d[from..to]`. The record's fixed part must end inside.
pub fn vis_in(d: &[u8], from: usize, to: usize) -> Option<Vis> {
    find_all(d, &[0xff, 0xff, 0xff, 0xff], from, to).find_map(|i| vis_at(d, i).filter(|v| v.end <= to))
}

/// The part's own colour: the first record in the preamble.
pub fn part_colour(d: &[u8], to: usize) -> Option<Rgba> {
    find_all(d, CLASS, 0, to).find_map(|i| body(d, i, i + CLASS.len(), false)).map(|v| v.rgba(d))
}

/// `uoBodyPropInfo_c` after a body's last face, in `d[from..to]`. Gives the
/// offset of the body name.
pub fn body_info(d: &[u8], from: usize, to: usize) -> Option<usize> {
    find_all(d, &[1, 0, 0, 0, 6, 0, 0, 0], from, to)
        .map(|i| i + 20)
        .find(|&n| n + 3 <= to.min(d.len()) && d.get(n..n + 3) == Some(&WSTR))
}

/// The colour that follows a body name, if there is one right there.
pub fn body_colour(d: &[u8], name_at: usize) -> Option<Rgba> {
    let (_, so) = wstr(d, name_at)?;
    let v = vis_in(d, so, (so + 120).min(d.len()))?;
    (v.start - so < 24).then(|| v.rgba(d))
}

/// Saved camera: the first rotation matrix of doubles that is not the
/// identity. Columns are screen right, up and toward the viewer.
pub fn find_view(d: &[u8], to: usize) -> Option<[f64; 9]> {
    let head = d.get(..to.min(d.len()).min(8 * 1024 * 1024))?;
    for at in memchr::memchr2_iter(0x3f, 0xbf, head) {
        let Some(o) = at.checked_sub(7) else { continue };
        if o + 72 > head.len() {
            break;
        }
        let mut m = [0f64; 9];
        let mut ok = true;
        for (i, v) in m.iter_mut().enumerate() {
            *v = f64_at(head, o + 8 * i).unwrap_or(f64::NAN);
            if !(v.abs() <= 1.0001) {
                ok = false;
                break;
            }
        }
        if ok && is_rotation(&m) {
            return Some(m);
        }
    }
    None
}

fn is_rotation(m: &[f64; 9]) -> bool {
    let mut away = 0f64;
    for i in 0..3 {
        for j in 0..3 {
            let dot: f64 = (0..3).map(|k| m[3 * i + k] * m[3 * j + k]).sum();
            let id = if i == j { 1.0 } else { 0.0 };
            if (dot - id).abs() >= 1e-5 {
                return false;
            }
            away = away.max((m[3 * i + j] - id).abs());
        }
    }
    // Mirrored cameras do not exist; a left handed match is a coincidence.
    let det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    away > 1e-3 && det > 0.0
}
