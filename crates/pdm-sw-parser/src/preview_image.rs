//! Turn a raw SolidWorks preview (640x480, opaque white background) into a
//! picture that can sit on any surface: background cut out, cropped to the
//! object, with a small copy for list rows.

extern crate alloc;
use alloc::vec::Vec;
use std::io::Cursor;

/// What the picture is, so the interface can place it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PreviewKind {
    /// A model with its background removed (has transparency).
    Cutout,
    /// A drawing sheet: cropped to the sheet, opaque.
    Sheet,
    /// The background was not one flat color, so the picture is untouched.
    Plain,
}

impl PreviewKind {
    pub fn as_str(self) -> &'static str {
        match self {
            PreviewKind::Cutout => "cutout",
            PreviewKind::Sheet => "sheet",
            PreviewKind::Plain => "plain",
        }
    }
    pub fn to_byte(self) -> u8 {
        match self {
            PreviewKind::Cutout => 0,
            PreviewKind::Sheet => 1,
            PreviewKind::Plain => 2,
        }
    }
    pub fn from_byte(b: u8) -> Option<Self> {
        match b {
            0 => Some(PreviewKind::Cutout),
            1 => Some(PreviewKind::Sheet),
            2 => Some(PreviewKind::Plain),
            _ => None,
        }
    }
}

/// Decoded, trimmed picture. Straight (not premultiplied) RGBA.
#[derive(Clone, Debug)]
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub kind: PreviewKind,
    /// Mean luminance of what is visible, 0 (black) to 255. A nearly black part
    /// needs a lighter backing in the dark theme.
    pub luma: u8,
}

/// Decoder memory ceiling.
const MAX_DECODE: usize = 64 * 1024 * 1024;
const MAX_PIXELS: usize = 2048 * 2048;

/// Decode and trim. `is_drawing` keeps the sheet opaque. `None` when the bytes
/// are not a usable PNG or the picture is blank (one flat color).
pub fn trim_preview(png: &[u8], is_drawing: bool) -> Option<Picture> {
    let (w, h, rgba) = decode(png)?;
    trim_rgba(w, h, rgba, is_drawing)
}

fn decode(png_bytes: &[u8]) -> Option<(usize, usize, Vec<u8>)> {
    let mut dec = png::Decoder::new_with_limits(
        Cursor::new(png_bytes),
        png::Limits { bytes: MAX_DECODE },
    );
    dec.set_transformations(png::Transformations::normalize_to_color8() | png::Transformations::ALPHA);
    let mut reader = dec.read_info().ok()?;
    let (w, h) = (reader.info().width as usize, reader.info().height as usize);
    if w == 0 || h == 0 || w.checked_mul(h)? > MAX_PIXELS {
        return None;
    }
    let mut buf = alloc::vec![0u8; reader.output_buffer_size()?];
    let frame = reader.next_frame(&mut buf).ok()?;
    buf.truncate(frame.buffer_size());
    let px = w * h;
    let rgba = match frame.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::Rgb => buf.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => {
            buf.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect()
        }
        png::ColorType::Grayscale => buf.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return None,
    };
    (rgba.len() == px * 4).then_some((w, h, rgba))
}

/// Encode straight RGBA as PNG.
pub fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, width, height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Balanced);
        let mut w = enc.write_header().ok()?;
        w.write_image_data(rgba).ok()?;
        w.finish().ok()?;
    }
    Some(out)
}

const MARGIN: usize = 2;

fn trim_rgba(w: usize, h: usize, mut px: Vec<u8>, is_drawing: bool) -> Option<Picture> {
    let at = |px: &[u8], i: usize| [px[i * 4], px[i * 4 + 1], px[i * 4 + 2], px[i * 4 + 3]];
    let corners = [0, w - 1, (h - 1) * w, h * w - 1].map(|i| at(&px, i));
    let bg = corners[0];
    if corners.iter().any(|c| *c != bg) {
        // A gradient or photo scene: cutting it would leave a ragged part.
        let luma = mean_luma(&px);
        let blank = px.chunks_exact(4).all(|p| p == &px[..4]);
        return (!blank).then_some(Picture {
            width: w as u32,
            height: h as u32,
            rgba: px,
            kind: PreviewKind::Plain,
            luma,
        });
    }

    // Pixels exactly the background color. SolidWorks paints it flat, and the
    // part's own pixels are almost never that exact value.
    let is_bg: Vec<bool> = px.chunks_exact(4).map(|p| p == bg).collect();
    let (x0, y0, x1, y1) = bounds(w, h, |i| !is_bg[i])?;

    let kind = if is_drawing { PreviewKind::Sheet } else { PreviewKind::Cutout };
    // A preview that is already transparent needs no cutting.
    if kind == PreviewKind::Cutout && bg[3] == 255 {
        cut_out(w, h, &mut px, &is_bg, [bg[0], bg[1], bg[2]]);
    }

    let margin = if kind == PreviewKind::Sheet { 0 } else { MARGIN };
    let (x0, y0) = (x0.saturating_sub(margin), y0.saturating_sub(margin));
    let (x1, y1) = ((x1 + margin).min(w - 1), (y1 + margin).min(h - 1));
    let (cw, ch) = (x1 - x0 + 1, y1 - y0 + 1);
    let mut out = Vec::with_capacity(cw * ch * 4);
    for y in y0..=y1 {
        out.extend_from_slice(&px[(y * w + x0) * 4..(y * w + x1 + 1) * 4]);
    }
    let luma = mean_luma(&out);
    Some(Picture { width: cw as u32, height: ch as u32, rgba: out, kind, luma })
}

fn bounds(w: usize, h: usize, inside: impl Fn(usize) -> bool) -> Option<(usize, usize, usize, usize)> {
    let mut b: Option<(usize, usize, usize, usize)> = None;
    for y in 0..h {
        for x in 0..w {
            if inside(y * w + x) {
                b = Some(match b {
                    None => (x, y, x, y),
                    Some((x0, y0, x1, y1)) => (x0.min(x), y0, x1.max(x), y1.max(y)),
                });
            }
        }
    }
    b
}

/// Make the background transparent: everything connected to the frame, plus
/// enclosed areas that are true openings (a bore, the bays of a space frame).
fn cut_out(w: usize, h: usize, px: &mut [u8], is_bg: &[bool], bg: [u8; 3]) {
    let n = w * h;
    // Reference planes count as open space: they are see through in SolidWorks.
    let is_open: Vec<bool> =
        (0..n).map(|i| is_bg[i] || plane_glaze(&px[i * 4..i * 4 + 3], bg).is_some()).collect();
    let mut clear = alloc::vec![false; n];
    let mut seen = alloc::vec![false; n];
    let mut region: Vec<usize> = Vec::new();
    for s in 0..n {
        if !is_open[s] || seen[s] {
            continue;
        }
        // Flood one region. The region list doubles as the queue.
        region.clear();
        region.push(s);
        seen[s] = true;
        let (mut touches_edge, mut edge_px, mut soft_px, mut hard_px) = (false, 0usize, 0usize, 0usize);
        let mut q = 0;
        while q < region.len() {
            let i = region[q];
            q += 1;
            let (x, y) = (i % w, i / w);
            if x == 0 || y == 0 || x == w - 1 || y == h - 1 {
                touches_edge = true;
            }
            for j in neighbours4(x, y, w, h) {
                if is_open[j] {
                    if !seen[j] {
                        seen[j] = true;
                        region.push(j);
                    }
                } else {
                    edge_px += 1;
                    if dist(&px[j * 4..j * 4 + 3], bg) >= HARD {
                        hard_px += 1;
                    } else if soft_around(px, j % w, j / w, w, h, bg) {
                        soft_px += 1;
                    }
                }
            }
        }
        // A highlight that clipped to white fades in softly; an opening has a
        // hard edge all round. Slivers are usually highlights, so they have to
        // prove it with the pixels right beside them.
        let opening = if region.len() < 64 {
            hard_px * 10 > edge_px * 6
        } else {
            soft_px * 10 < edge_px * 3
        };
        if touches_edge || opening {
            for &i in &region {
                clear[i] = true;
            }
        }
    }

    // Edge pixels were blended with the background. Undo that, or a light rim
    // shows on a dark surface.
    let src = px.to_vec();
    for i in 0..n {
        if clear[i] {
            let glaze = plane_glaze(&src[i * 4..i * 4 + 3], bg).unwrap_or(0);
            let c = if glaze == 0 { [0; 3] } else { PLANE };
            px[i * 4..i * 4 + 4].copy_from_slice(&[c[0], c[1], c[2], glaze]);
            continue;
        }
        let (x, y) = (i % w, i / w);
        if !neighbours4(x, y, w, h).any(|j| clear[j]) {
            continue;
        }
        let d = dist(&src[i * 4..i * 4 + 3], bg);
        // Only light pixels carry a visible rim.
        if d == 0 || d > 110 {
            continue;
        }
        let mut best = (d, i);
        for j in neighbours8(x, y, w, h) {
            if !clear[j] {
                let dj = dist(&src[j * 4..j * 4 + 3], bg);
                if dj > best.0 {
                    best = (dj, j);
                }
            }
        }
        if best.1 != i {
            let j = best.1 * 4;
            px[i * 4..i * 4 + 3].copy_from_slice(&src[j..j + 3]);
            px[i * 4 + 3] = ((d * 255) / best.0).clamp(1, 255) as u8;
        }
    }
}

/// Distance from the background that counts as a hard edge.
const HARD: u32 = 64;

/// The blue SolidWorks draws reference planes with: the glaze, the outline and
/// the name.
const PLANE: [u8; 3] = [80, 136, 255];

/// Opacity of the plane ink in this pixel, when its color is exactly that blue
/// over white at some strength. A shaded part never holds blue at 255 while the
/// other two follow this line.
fn plane_glaze(p: &[u8], bg: [u8; 3]) -> Option<u8> {
    if bg != [255, 255, 255] || p[2] < 254 || !(80..=250).contains(&p[0]) {
        return None;
    }
    let ink = 255 - u32::from(p[0]);
    let green = 255 - ink * 119 / 175;
    if u32::from(p[1]).abs_diff(green) > 2 {
        return None;
    }
    Some((ink * 255 / 175).clamp(1, 255) as u8)
}

/// True when nothing within two pixels is clearly darker than the background:
/// a fading highlight, rather than a (possibly antialiased) edge.
fn soft_around(px: &[u8], x: usize, y: usize, w: usize, h: usize, bg: [u8; 3]) -> bool {
    let (x0, x1) = (x.saturating_sub(2), (x + 2).min(w - 1));
    let (y0, y1) = (y.saturating_sub(2), (y + 2).min(h - 1));
    (y0..=y1).all(|yy| (x0..=x1).all(|xx| dist(&px[(yy * w + xx) * 4..][..3], bg) < HARD))
}

fn neighbours4(x: usize, y: usize, w: usize, h: usize) -> impl Iterator<Item = usize> {
    let i = y * w + x;
    [
        (x > 0).then(|| i - 1),
        (x + 1 < w).then(|| i + 1),
        (y > 0).then(|| i - w),
        (y + 1 < h).then(|| i + w),
    ]
    .into_iter()
    .flatten()
}

fn neighbours8(x: usize, y: usize, w: usize, h: usize) -> impl Iterator<Item = usize> {
    let (x0, x1) = (x.saturating_sub(1), (x + 1).min(w - 1));
    let (y0, y1) = (y.saturating_sub(1), (y + 1).min(h - 1));
    (y0..=y1).flat_map(move |yy| (x0..=x1).map(move |xx| yy * w + xx))
}

/// Largest channel difference.
fn dist(p: &[u8], bg: [u8; 3]) -> u32 {
    (0..3).map(|c| u32::from(p[c].abs_diff(bg[c]))).max().unwrap_or(0)
}

fn mean_luma(px: &[u8]) -> u8 {
    let (mut sum, mut weight) = (0u64, 0u64);
    for p in px.chunks_exact(4) {
        let a = u64::from(p[3]);
        let l = u64::from(p[0]) * 299 + u64::from(p[1]) * 587 + u64::from(p[2]) * 114;
        sum += l * a / 1000;
        weight += a;
    }
    sum.checked_div(weight).map_or(0, |l| l.min(255) as u8)
}

/// Area average down so the longest edge is at most `max_edge`. Never enlarges.
pub fn downscale(pic: &Picture, max_edge: u32) -> Picture {
    let long = pic.width.max(pic.height);
    if long <= max_edge || max_edge == 0 {
        return pic.clone();
    }
    let scale = f64::from(max_edge) / f64::from(long);
    let nw = ((f64::from(pic.width) * scale).round() as usize).max(1);
    let nh = ((f64::from(pic.height) * scale).round() as usize).max(1);
    let (w, h) = (pic.width as usize, pic.height as usize);
    let xs = spans(w, nw);
    let ys = spans(h, nh);
    let mut out = Vec::with_capacity(nw * nh * 4);
    for yspan in &ys {
        for xspan in &xs {
            // Premultiplied, so transparent pixels do not darken the edge.
            let mut acc = [0f64; 4];
            let mut total = 0f64;
            for &(y, wy) in yspan {
                for &(x, wx) in xspan {
                    let p = &pic.rgba[(y * w + x) * 4..][..4];
                    let k = wx * wy;
                    let a = f64::from(p[3]) * k;
                    for c in 0..3 {
                        acc[c] += f64::from(p[c]) * a;
                    }
                    acc[3] += a;
                    total += k;
                }
            }
            if acc[3] <= 0.0 {
                out.extend_from_slice(&[0, 0, 0, 0]);
            } else {
                for c in 0..3 {
                    out.push((acc[c] / acc[3]).round().clamp(0.0, 255.0) as u8);
                }
                out.push((acc[3] / total).round().clamp(0.0, 255.0) as u8);
            }
        }
    }
    Picture { width: nw as u32, height: nh as u32, rgba: out, kind: pic.kind, luma: pic.luma }
}

/// For each output cell, the source cells it covers and by how much.
fn spans(src: usize, dst: usize) -> Vec<Vec<(usize, f64)>> {
    let step = src as f64 / dst as f64;
    (0..dst)
        .map(|i| {
            let (a, b) = (i as f64 * step, ((i + 1) as f64 * step).min(src as f64));
            (a.floor() as usize..(b.ceil() as usize).min(src))
                .map(|s| (s, (b.min((s + 1) as f64) - a.max(s as f64)).max(0.0)))
                .filter(|&(_, k)| k > 1e-9)
                .collect()
        })
        .collect()
}
