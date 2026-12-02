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
        let mut rgb = self.rgb;
        let mut alpha = 1.0;
        if let Some((kind, o, doubles)) = self.parts(d) {
            // ambient diffuse specular shininess transparency emission
            let t = doubles[4];
            if (0.0..=1.0).contains(&t) {
                alpha = 1.0 - t;
            }
            // A texture appearance stores a tint over its picture, white for
            // carbon fibre. The picture is what shows.
            if kind == "texture" {
                if let Some(mean) = texture_mean(d, o) {
                    rgb = [0, 1, 2].map(|k| ((u16::from(rgb[k]) * u16::from(mean[k]) + 127) / 255) as u8);
                }
            }
        }
        [rgb[0], rgb[1], rgb[2], (alpha * 255.0).round() as u8]
    }

    /// The first string (the appearance kind), where the six doubles end, and
    /// the doubles.
    fn parts(&self, d: &[u8]) -> Option<(String, usize, [f64; 6])> {
        let (kind, o) = wstr(d, self.end)?;
        let (_, o) = wstr(d, o)?;
        let mut v = [0f64; 6];
        for (i, x) in v.iter_mut().enumerate() {
            *x = f64_at(d, o + 8 * i)?;
        }
        Some((kind, o + 48, v))
    }

    /// Both strings and six sane doubles: a record, not bytes that look like
    /// the start of one.
    fn whole(&self, d: &[u8]) -> bool {
        let named = wstr(d, self.end).and_then(|(_, o)| wstr(d, o)).is_some_and(|(m, _)| !m.is_empty());
        self.parts(d).is_some_and(|(_, _, v)| v.iter().all(|x| (0.0..=1.0001).contains(x)) && (named || v.iter().any(|x| *x != 0.0)))
    }
}

/// How far after a record its appearance (texture, name, `.p2m` file) can be,
/// and how many of its strings are looked at.
const APPEARANCE: usize = 2048;
const APPEARANCE_STRINGS: usize = 16;

/// Average colour of the picture of a texture appearance SolidWorks ships, by
/// the names in the record after `from`, up to its `.p2m` file and never past
/// the start of the next record. Only SolidWorks' own library names count
/// (a `.p2m`, or a path through `materials` or `textures`), not somebody's own
/// picture. Only pictures far from white are listed: a white tint over them is
/// wrong by a lot.
fn texture_mean(d: &[u8], from: usize) -> Option<[u8; 3]> {
    let mut to = from.saturating_add(APPEARANCE).min(d.len());
    if let Some(next) = find_all(d, &[0xff, 0xff, 0xff, 0xff], from, to).next() {
        to = next;
    }
    if let Some(next) = crate::bytes::find(d, CLASS, from, to) {
        to = next;
    }
    for i in find_all(d, &WSTR, from, to).take(APPEARANCE_STRINGS) {
        // Long strings (a length byte of FF) are no library names.
        if d.get(i + 3).is_none_or(|&n| n == 0xff) {
            continue;
        }
        let Some((text, end)) = wstr(d, i) else { continue };
        if end > to {
            break;
        }
        let path = text.to_ascii_lowercase().replace('\\', "/");
        let p2m = path.ends_with(".p2m");
        let library = p2m || path.contains("materials/") || path.contains("textures/");
        let name: String = path.chars().filter(char::is_ascii_alphanumeric).collect();
        if library && name.contains("carbonfib") {
            return Some(CARBON);
        }
        if p2m {
            break;
        }
    }
    None
}

/// Carbon fibre weave, averaged: near black with a cool sheen.
pub const CARBON: [u8; 3] = [48, 48, 52];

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

/// A record stored by its class tag alone, `?? 80` and no `FF FF FF FF` in
/// front: how an assembly keeps the appearance it gives a component, right
/// after the component's header. First whole one in `d[from..to]`.
pub fn tagged_in(d: &[u8], from: usize, to: usize) -> Option<Vis> {
    let to = to.min(d.len());
    let head = d.get(from..to)?;
    memchr::memchr_iter(0x80, head)
        .filter(|&i| i >= 1 && head[i - 1] != 0xff)
        .map(|i| from + i - 1)
        .find_map(|o| body(d, o, o + 2, true).filter(|v| v.end <= to && v.whole(d)))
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
/// offset of the body name. Five u32 come before the name: a flag, 6, and
/// three more. The flag is mostly 1; a body whose own colour is unset and
/// whose part's colour follows has 0, and then the other three are 0 or 1.
pub fn body_info(d: &[u8], from: usize, to: usize) -> Option<usize> {
    let flag = |i: usize| crate::bytes::u32_at(d, i);
    find_all(d, &[6, 0, 0, 0], from.saturating_add(4), to)
        .filter(|&i| match flag(i - 4) {
            Some(1) => true,
            Some(0) => [4, 8, 12].iter().all(|k| matches!(flag(i + k), Some(0 | 1))),
            _ => false,
        })
        .map(|i| i + 16)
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

#[cfg(test)]
mod tests {
    use super::*;

    fn wstr_bytes(o: &mut Vec<u8>, s: &str) {
        let u: Vec<u16> = s.encode_utf16().collect();
        o.extend(WSTR);
        o.push(u.len() as u8);
        o.extend(u.iter().flat_map(|c| c.to_le_bytes()));
    }

    /// The fixed part of a record (colour, a second colour, two strings, six
    /// doubles), then what an appearance keeps after it.
    fn record(o: &mut Vec<u8>, rgb: [u8; 3], kind: &str, transparency: f64, after: &[&str]) {
        o.extend([rgb[0], rgb[1], rgb[2], 0, 0, 0, 0, 0, 0xc0, 0xc0, 0xc0, 0]);
        wstr_bytes(o, kind);
        wstr_bytes(o, "Material");
        for v in [1.0, 1.0, 1.0, 0.3125, transparency, 0.0] {
            o.extend(f64::to_le_bytes(v));
        }
        for s in after {
            o.extend([0x01, 0, 0, 0, 0x5a]);
            wstr_bytes(o, s);
        }
    }

    fn face_record(rgb: [u8; 3], kind: &str, after: &[&str]) -> Vec<u8> {
        let mut d = vec![0x10; 8];
        d.extend([0xff, 0xff, 0xff, 0xff, 0x33, 0x80]);
        record(&mut d, rgb, kind, 0.0, after);
        d.extend([0x10; 8]);
        d
    }

    #[test]
    fn carbon_fibre_shows_its_weave_not_its_white_tint() {
        let d = face_record([255, 255, 255], "texture", &["textures/composite/carbon fiber weave.jpg", "carbonfiberweave", "materials/composite/carbon fiber weave.p2m"]);
        let v = vis_in(&d, 0, d.len()).unwrap();
        assert_eq!(v.rgba(&d), [CARBON[0], CARBON[1], CARBON[2], 255]);
        // A grey tint darkens it further.
        let d = face_record([128, 128, 128], "texture", &["materials/composite/Carbon_Fiber_Plain.p2m"]);
        let c = vis_in(&d, 0, d.len()).unwrap().rgba(&d);
        assert!(c[0] < CARBON[0] && c[0] > 10, "{c:?}");
    }

    #[test]
    fn other_appearances_keep_their_colour() {
        // Plain colour appearances store the colour itself.
        let d = face_record([26, 26, 26], "", &["materials/plastic/black gloss.p2m"]);
        assert_eq!(vis_in(&d, 0, d.len()).unwrap().rgba(&d), [26, 26, 26, 255]);
        // Carbon steel is not carbon fibre.
        let d = face_record([135, 140, 140], "texture", &["materials/metal/cast carbon steel.p2m"]);
        assert_eq!(vis_in(&d, 0, d.len()).unwrap().rgba(&d), [135, 140, 140, 255]);
        // Only the record's own appearance counts: one named after its file is
        // somebody else's.
        let mut d = face_record([255, 255, 255], "texture", &["materials/plastic/white.p2m"]);
        wstr_bytes(&mut d, "materials/composite/carbon fiber.p2m");
        assert_eq!(vis_in(&d, 0, d.len()).unwrap().rgba(&d), [255, 255, 255, 255]);
        // A colour that is not a texture is never darkened by a name.
        let d = face_record([200, 10, 10], "", &["carbon fiber decal"]);
        assert_eq!(vis_in(&d, 0, d.len()).unwrap().rgba(&d), [200, 10, 10, 255]);
    }

    #[test]
    fn a_texture_never_takes_its_neighbours_appearance() {
        // A texture without a `.p2m` of its own, then the next face's carbon.
        let mut d = face_record([255, 255, 255], "texture", &["textures/metal/brushed.jpg"]);
        d.extend([0xff, 0xff, 0xff, 0xff, 0x33, 0x80]);
        record(&mut d, [255, 255, 255], "texture", 0.0, &["materials/composite/carbon fiber.p2m"]);
        let first = vis_in(&d, 0, d.len()).unwrap();
        assert_eq!(first.rgba(&d), [255, 255, 255, 255]);
        let second = vis_in(&d, first.end, d.len()).unwrap();
        assert_eq!(second.rgba(&d)[0], CARBON[0]);
        // The same with the next record introducing its class by name.
        let mut d = face_record([255, 255, 255], "texture", &[]);
        d.extend(CLASS);
        wstr_bytes(&mut d, "materials/composite/carbon fiber.p2m");
        assert_eq!(vis_in(&d, 0, d.len()).unwrap().rgba(&d), [255, 255, 255, 255]);
    }

    #[test]
    fn only_library_names_say_carbon() {
        // Somebody's own picture named after carbon is not SolidWorks' weave.
        let d = face_record([255, 255, 255], "texture", &["D:/photos/my carbon fiber hood.png", "materials/plastic/decal.p2m"]);
        assert_eq!(vis_in(&d, 0, d.len()).unwrap().rgba(&d), [255, 255, 255, 255]);
        let d = face_record([255, 255, 255], "texture", &["<SystemTexture>/Images/textures/composite/carbon fiber.jpg"]);
        assert_eq!(vis_in(&d, 0, d.len()).unwrap().rgba(&d)[0], CARBON[0]);
        // Very long strings are not read.
        let long = format!("materials/{}carbon fiber.p2m", "x".repeat(300));
        let mut d = face_record([255, 255, 255], "texture", &[]);
        let u: Vec<u16> = long.encode_utf16().collect();
        d.extend(WSTR);
        d.push(255);
        d.extend((u.len() as u16).to_le_bytes());
        d.extend(u.iter().flat_map(|c| c.to_le_bytes()));
        assert_eq!(vis_in(&d, 0, d.len()).unwrap().rgba(&d), [255, 255, 255, 255]);
    }

    #[test]
    fn a_tagged_record_of_nothing_but_zeros_is_not_one() {
        let mut d = vec![0x33, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        d.extend(WSTR);
        d.push(0);
        d.extend(WSTR);
        d.push(0);
        d.extend([0u8; 48]);
        assert!(tagged_in(&d, 0, d.len()).is_none());
    }

    #[test]
    fn a_record_kept_by_class_tag_alone_is_found_and_checked() {
        // After a component's header: doubles, then `33 80` and the record.
        let mut d = vec![0u8; 3];
        d.extend(f64::to_le_bytes(0.5));
        d.extend([0x33, 0x80]);
        record(&mut d, [10, 20, 30], "", 0.75, &[]);
        let v = tagged_in(&d, 0, d.len()).unwrap();
        assert_eq!(v.rgba(&d), [10, 20, 30, 64], "three quarters see through");
        // Bytes that only look like the start of one: no strings behind.
        let mut junk = vec![0x12, 0x80, 9, 9, 9, 0, 1, 2, 3, 4, 5, 6, 7, 0];
        junk.extend(WSTR);
        junk.extend([200, 0x41]);
        assert!(tagged_in(&junk, 0, junk.len()).is_none());
        // Doubles out of range: not a record.
        let mut bad = vec![0x33, 0x80];
        record(&mut bad, [1, 2, 3], "", 7.5, &[]);
        assert!(tagged_in(&bad, 0, bad.len()).is_none());
        // Its fixed part must end inside the range asked about.
        assert!(tagged_in(&d, 0, 20).is_none());
        assert!(tagged_in(&d, 0, 25).is_some());
    }

    #[test]
    fn both_layouts_of_the_body_record_give_the_body_name() {
        for flags in [[1u32, 6, 0, 1, 0], [0, 6, 1, 0, 0]] {
            let mut d = vec![0x52, 0x80, 0, 0];
            d.extend(flags.iter().flat_map(|f| f.to_le_bytes()));
            d.extend([0, 0]);
            let name_at = d.len() - 2;
            let mut d = d[..name_at].to_vec();
            wstr_bytes(&mut d, "Body");
            d.extend([0, 0, 0, 0, 1, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0x33, 0x80]);
            record(&mut d, [7, 8, 9], "", 0.0, &[]);
            let at = body_info(&d, 0, d.len()).unwrap();
            assert_eq!(at, name_at, "{flags:?}");
            assert_eq!(body_colour(&d, at), Some([7, 8, 9, 255]));
        }
        // Flag 0 with other numbers after it is something else.
        let mut d = Vec::new();
        d.extend([0u32, 6, 0x50, 0x74, 0].iter().flat_map(|f| f.to_le_bytes()));
        wstr_bytes(&mut d, "x");
        assert!(body_info(&d, 0, d.len()).is_none());
    }
}
