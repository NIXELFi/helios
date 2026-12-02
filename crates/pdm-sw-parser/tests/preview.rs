//! Preview extraction and trimming on synthetic files. No real parts here.
use pdm_sw_parser::preview_image::{downscale, encode_png, trim_preview, PreviewKind};
use pdm_sw_parser::{extract_preview_png, extract_preview_png_with, PreviewLimits};
use std::io::{Cursor, Read, Seek, SeekFrom, Write};

const KEY: u8 = 4;

fn deflate(data: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(data).unwrap();
    e.finish().unwrap()
}

fn crc(data: &[u8]) -> u32 {
    let mut c = flate2::Crc::new();
    c.update(data);
    c.sum()
}

fn rotate(name: &[u8], key: u8) -> Vec<u8> {
    name.iter().map(|b| b.rotate_right(u32::from(key))).collect()
}

fn record_raw(name: &[u8], key: u8, crc: u32, packed: &[u8], usize_: u32) -> Vec<u8> {
    let mut r = vec![0x9f, 0xc4, 0xdd, 0x26]; // tag
    r.extend([0x14, 0, 6, 0, 8, 0]);
    r.extend([0x59, 0x52, 0x71, 0x1a]);
    r.extend(crc.to_le_bytes());
    r.extend((packed.len() as u32).to_le_bytes());
    r.extend(usize_.to_le_bytes());
    r.extend((name.len() as u32).to_le_bytes());
    r.extend(rotate(name, key));
    r.extend(packed);
    r
}

fn record(name: &[u8], key: u8, data: &[u8]) -> Vec<u8> {
    record_raw(name, key, crc(data), &deflate(data), data.len() as u32)
}

fn header(key: u8) -> Vec<u8> {
    vec![0x38, 0xb9, 0xb9, 0x5e, 0, 0, 0, key]
}

/// Directory entry at the end of the file: same name, no local header in front.
fn directory(name: &[u8], key: u8, offset: u32) -> Vec<u8> {
    let mut r = vec![0x67, 0x96, 0, 0, 0x14, 0, 6, 0, 8, 0, 1, 8, 0x20, 0x34];
    r.extend([0u8; 12]);
    r.extend((name.len() as u32).to_le_bytes());
    r.extend([0u8; 10]);
    r.extend(offset.to_le_bytes());
    r.extend(rotate(name, key));
    r
}

/// Cheap deterministic noise that does not compress.
fn noise(n: usize) -> Vec<u8> {
    let mut s = 0x2545_f491u32;
    (0..n)
        .map(|_| {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            (s >> 8) as u8
        })
        .collect()
}

type Rgb = [u8; 3];
const WHITE: Rgb = [255, 255, 255];
const GRAY: Rgb = [120, 124, 130];

fn picture(w: u32, h: u32, f: impl Fn(i32, i32) -> Rgb) -> Vec<u8> {
    let mut px = Vec::new();
    for y in 0..h as i32 {
        for x in 0..w as i32 {
            let [r, g, b] = f(x, y);
            px.extend([r, g, b, 255]);
        }
    }
    encode_png(w, h, &px).unwrap()
}

fn block_png() -> Vec<u8> {
    picture(64, 48, |x, y| if (20..40).contains(&x) && (10..30).contains(&y) { GRAY } else { WHITE })
}

fn file_with(png: &[u8], key: u8) -> Vec<u8> {
    let mut f = header(key);
    f.extend(record(b"Contents/DisplayLists", key, &noise(4000)));
    f.extend(record(b"PreviewPNG", key, png));
    f.extend(record(b"docProps/core.xml", key, b"<xml/>"));
    f.extend(directory(b"PreviewPNG", key, 0x97271));
    f
}

fn get(bytes: &[u8]) -> Option<Vec<u8>> {
    extract_preview_png(Cursor::new(bytes)).unwrap()
}

#[test]
fn finds_the_picture_whatever_the_name_key_is() {
    let png = block_png();
    for key in 0..8 {
        assert_eq!(get(&file_with(&png, key)).as_deref(), Some(&png[..]), "key {key}");
    }
}

#[test]
fn skips_decoys_bad_crc_wrong_size_and_non_png() {
    let png = block_png();
    let name = b"PreviewPNG";
    let mut f = header(KEY);
    f.extend(record(name, KEY, &png));
    // After the good one, so the backwards scan meets every one of these first.
    f.extend(record_raw(name, KEY, 0x1abc_5259, &noise(440), 880)); // decoy
    f.extend(record_raw(name, KEY, crc(&png) ^ 1, &deflate(&png), png.len() as u32));
    f.extend(record_raw(name, KEY, crc(&png), &deflate(&png), png.len() as u32 + 1));
    f.extend(record_raw(name, KEY, crc(&png), &deflate(&png), png.len() as u32 - 1));
    f.extend(record(name, KEY, &noise(900)));
    f.extend(directory(name, KEY, 39));
    assert_eq!(get(&f), Some(png));
}

#[test]
fn a_longer_name_ending_the_same_is_another_stream() {
    let mut f = header(KEY);
    f.extend(record(b"Config-0-PreviewPNG", KEY, &block_png()));
    assert_eq!(get(&f), None);
}

#[test]
fn no_preview_is_none_not_an_error() {
    let mut f = header(KEY);
    f.extend(record(b"Contents/CMgr", KEY, &noise(3000)));
    assert_eq!(get(&f), None);
    assert_eq!(get(b""), None);
    assert_eq!(get(b"short"), None);
    assert_eq!(get(&noise(100_000)), None);
}

#[test]
fn truncated_anywhere_never_panics() {
    let f = file_with(&block_png(), KEY);
    for cut in 0..f.len() {
        let _ = extract_preview_png(Cursor::new(&f[..cut]));
    }
}

#[test]
fn flipped_bytes_never_panic_and_never_yield_a_different_picture() {
    let png = block_png();
    let f = file_with(&png, KEY);
    for i in 0..f.len() {
        let mut g = f.clone();
        g[i] ^= 0xff;
        if let Some(got) = get(&g) {
            assert_eq!(got, png, "byte {i}");
        }
    }
}

#[test]
fn found_across_every_window_boundary() {
    let png = block_png();
    for pad in 0..160 {
        let mut f = header(KEY);
        f.extend(noise(300 + pad));
        f.extend(record(b"PreviewPNG", KEY, &png));
        f.extend(noise(200));
        let limits = PreviewLimits { window: 128, ..Default::default() };
        let got = extract_preview_png_with(Cursor::new(&f), &limits).unwrap();
        assert_eq!(got.as_deref(), Some(&png[..]), "pad {pad}");
    }
}

/// Counts bytes read and pretends to be huge, so the memory and I/O bounds can
/// be checked without a huge file.
struct Counting {
    inner: Cursor<Vec<u8>>,
    read: u64,
    largest: usize,
}
impl Read for Counting {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.largest = self.largest.max(buf.len());
        let n = self.inner.read(buf)?;
        self.read += n as u64;
        Ok(n)
    }
}
impl Seek for Counting {
    fn seek(&mut self, p: SeekFrom) -> std::io::Result<u64> {
        self.inner.seek(p)
    }
}

#[test]
fn a_big_file_costs_one_window() {
    let png = block_png();
    let mut f = header(KEY);
    f.resize(24 * 1024 * 1024, 0xa5);
    f.extend(record(b"PreviewPNG", KEY, &png));
    f.extend(noise(50_000));
    let mut r = Counting { inner: Cursor::new(f), read: 0, largest: 0 };
    assert_eq!(extract_preview_png(&mut r).unwrap(), Some(png));
    assert!(r.read < 5 * 1024 * 1024, "read {}", r.read);
    assert!(r.largest <= 4 * 1024 * 1024);
}

#[test]
fn the_scan_and_candidate_budgets_hold() {
    let png = block_png();
    let mut f = header(KEY);
    f.extend(record(b"PreviewPNG", KEY, &png));
    f.extend(noise(10_000));
    // Out of the scan range.
    let limits = PreviewLimits { max_scan_bytes: 4096, ..Default::default() };
    assert_eq!(extract_preview_png_with(Cursor::new(&f), &limits).unwrap(), None);

    // Thousands of valid looking headers, each claiming a large stream: the
    // byte budget ends the walk before the good one is reached.
    let mut f = header(KEY);
    f.extend(record(b"PreviewPNG", KEY, &png));
    for _ in 0..5000 {
        let mut r = record_raw(b"PreviewPNG", KEY, 1, &[], 5000);
        r[18..22].copy_from_slice(&(1000u32).to_le_bytes());
        f.extend(r);
    }
    f.extend(noise(2000));
    let mut r = Counting { inner: Cursor::new(f), read: 0, largest: 0 };
    let limits = PreviewLimits { max_candidate_bytes: 100_000, ..Default::default() };
    assert_eq!(extract_preview_png_with(&mut r, &limits).unwrap(), None);
    assert!(r.read < 1_500_000, "read {}", r.read);
}

#[test]
fn a_deflate_bomb_is_cut_off_at_its_declared_size() {
    // Starts like a PNG, inflates to 60 MB, declares 5000 bytes.
    let mut big = block_png();
    big.resize(60 * 1024 * 1024, 0);
    let mut f = header(KEY);
    f.extend(record_raw(b"PreviewPNG", KEY, 0, &deflate(&big), 5000));
    assert_eq!(get(&f), None);
}

#[test]
fn a_png_claiming_a_huge_size_is_refused() {
    let mut png = block_png();
    png[16..20].copy_from_slice(&60_000u32.to_be_bytes());
    let mut f = header(KEY);
    f.extend(record(b"PreviewPNG", KEY, &png));
    assert_eq!(get(&f), None);
}

#[test]
fn old_ole_files_give_their_stream() {
    let png = block_png();
    let mut buf = Vec::new();
    {
        let mut comp = cfb::CompoundFile::create(Cursor::new(&mut buf)).unwrap();
        comp.create_stream("PreviewPNG").unwrap().write_all(&png).unwrap();
        comp.flush().unwrap();
    }
    assert_eq!(get(&buf), Some(png));
    for cut in (0..buf.len()).step_by(97) {
        let _ = extract_preview_png(Cursor::new(&buf[..cut]));
    }
    let limits = PreviewLimits { max_ole_len: 100, ..Default::default() };
    assert_eq!(extract_preview_png_with(Cursor::new(&buf), &limits).unwrap(), None);
}

fn alpha(p: &pdm_sw_parser::preview_image::Picture, x: u32, y: u32) -> u8 {
    p.rgba[((y * p.width + x) * 4 + 3) as usize]
}

#[test]
fn crops_to_the_part_and_clears_the_background() {
    let p = trim_preview(&block_png(), false).unwrap();
    assert_eq!(p.kind, PreviewKind::Cutout);
    assert_eq!((p.width, p.height), (24, 24)); // 20 plus a 2 px margin each side
    assert_eq!(alpha(&p, 0, 0), 0);
    assert_eq!(alpha(&p, 12, 12), 255);
    assert!((118..=130).contains(&p.luma));
}

#[test]
fn opens_bores_but_keeps_clipped_highlights() {
    // A plate with a hard edged bore on the left and, on the right, a highlight
    // that fades to pure white.
    let png = picture(160, 80, |x, y| {
        let r2 = (x - 40) * (x - 40) + (y - 40) * (y - 40);
        let hl = ((x - 110).pow(2) + (y - 40).pow(2)) as f64;
        if !(10..150).contains(&x) || !(10..70).contains(&y) || r2 < 100 {
            WHITE
        } else {
            let v = (280.0 - hl.sqrt() * 5.0).clamp(120.0, 255.0) as u8;
            [v, v, v]
        }
    });
    let p = trim_preview(&png, false).unwrap();
    assert_eq!(alpha(&p, 40 - 8, 40 - 8), 0, "bore");
    assert_eq!(alpha(&p, 110 - 8, 40 - 8), 255, "highlight");
}

#[test]
fn unblends_the_light_rim() {
    // One light antialiased column against the background.
    let png = picture(40, 40, |x, y| {
        if !(8..32).contains(&y) {
            return WHITE;
        }
        match x {
            10 => [200, 200, 200],
            11..=29 => [20, 20, 20],
            _ => WHITE,
        }
    });
    let p = trim_preview(&png, false).unwrap();
    let i = ((16 * p.width + 2) * 4) as usize;
    assert_eq!(&p.rgba[i..i + 3], &[20, 20, 20]);
    assert!(p.rgba[i + 3] < 80, "alpha {}", p.rgba[i + 3]);
}

#[test]
fn reference_planes_become_a_faint_glaze() {
    let png = picture(60, 60, |x, y| {
        if (25..35).contains(&x) && (25..35).contains(&y) {
            GRAY
        } else if (5..55).contains(&x) && (5..55).contains(&y) {
            [246, 249, 255]
        } else {
            WHITE
        }
    });
    let p = trim_preview(&png, false).unwrap();
    let a = alpha(&p, 8, 8);
    assert!((8..=20).contains(&a), "alpha {a}");
    assert_eq!(alpha(&p, 27, 27), 255);
}

#[test]
fn drawings_keep_their_sheet() {
    let png = picture(80, 60, |x, y| {
        if (0..80).contains(&x) && (6..54).contains(&y) {
            if x == 40 { [0, 0, 0] } else { [231, 230, 219] }
        } else {
            WHITE
        }
    });
    let p = trim_preview(&png, true).unwrap();
    assert_eq!(p.kind, PreviewKind::Sheet);
    assert_eq!((p.width, p.height), (80, 48));
    assert!(p.rgba.chunks_exact(4).all(|c| c[3] == 255));
}

#[test]
fn blank_and_broken_pictures_are_none_and_scenes_stay_whole() {
    assert!(trim_preview(&picture(64, 48, |_, _| WHITE), false).is_none());
    assert!(trim_preview(&picture(64, 48, |_, _| [0, 0, 0]), true).is_none());
    assert!(trim_preview(b"not a png", false).is_none());
    let png = block_png();
    assert!(trim_preview(&png[..png.len() / 2], false).is_none());
    let p = trim_preview(&picture(64, 48, |_, y| [100 + y as u8, 120, 140]), false).unwrap();
    assert_eq!(p.kind, PreviewKind::Plain);
    assert_eq!((p.width, p.height), (64, 48));
    // One pixel pictures must not trip the neighbour walk.
    assert!(trim_preview(&picture(1, 1, |_, _| WHITE), false).is_none());
    let _ = trim_preview(&picture(2, 1, |x, _| if x == 0 { WHITE } else { GRAY }), false);
}

#[test]
fn downscale_keeps_shape_color_and_soft_edges() {
    let p = trim_preview(
        &picture(640, 480, |x, y| if (100..500).contains(&x) && (100..300).contains(&y) { GRAY } else { WHITE }),
        false,
    )
    .unwrap();
    let t = downscale(&p, 96);
    assert_eq!(t.width, 96);
    assert!((47..=50).contains(&t.height));
    let i = ((24 * t.width + 48) * 4) as usize;
    assert_eq!(&t.rgba[i..i + 4], &[120, 124, 130, 255]);
    // Nothing visible may have picked up the (black) cleared color.
    assert!(t.rgba.chunks_exact(4).filter(|c| c[3] > 0).all(|c| c[0] >= 118));
    // Never enlarged.
    assert_eq!(downscale(&p, 9999).width, p.width);
}
