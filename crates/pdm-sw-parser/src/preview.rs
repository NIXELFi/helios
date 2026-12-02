//! Extract the saved preview picture from a SolidWorks file.
//!
//! Modern SolidWorks files (2015+) are a flat sequence of records. Each record
//! that matters here looks like a zip local header:
//!
//! ```text
//! 14 00 06 00 08 00        marker (method 8 = raw deflate)
//! xx xx xx xx              time stamp, ignored
//! crc32   u32 LE           of the decompressed bytes
//! csize   u32 LE
//! usize   u32 LE
//! nlen    u32 LE
//! name    nlen bytes       every byte rotated left by the file's key
//! data    csize bytes
//! ```
//!
//! The key is the low three bits of byte 7 of the file (4 in every file seen,
//! which is why the names look nibble swapped). The stream named `PreviewPNG`
//! holds the 640x480 picture SolidWorks saved with the file.
//!
//! The same name also appears in decoy records (random bytes, a size that is
//! exactly double the compressed size) and in the directory at the end of the
//! file, so a name match alone proves nothing: a candidate counts only when its
//! header is sane, it inflates to exactly the declared size, the CRC matches
//! and the bytes start like a PNG.
//!
//! The reader is scanned in fixed windows from the END (SolidWorks writes the
//! preview after the geometry), so a 300 MB assembly costs one or two 4 MiB
//! reads. Every loop is bounded by [`PreviewLimits`].

extern crate alloc;
use alloc::vec::Vec;
use std::io::{self, Read, Seek, SeekFrom};

const OLE_MAGIC: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
const MARKER: [u8; 6] = [0x14, 0x00, 0x06, 0x00, 0x08, 0x00];
const STREAM: &[u8] = b"PreviewPNG";
/// Bytes of record header in front of the name.
const HEADER: usize = 26;

/// Work bounds. The defaults are far above any real file.
#[derive(Clone, Copy, Debug)]
pub struct PreviewLimits {
    /// How much of the file to look through, counted from the end.
    pub max_scan_bytes: u64,
    /// Largest compressed preview accepted.
    pub max_compressed: u32,
    /// Largest PNG accepted.
    pub max_png: u32,
    /// Largest width or height accepted (from the PNG header).
    pub max_edge: u32,
    /// Candidates (valid looking headers) that may be inflated.
    pub max_candidates: u32,
    /// Compressed bytes that may be read across all candidates.
    pub max_candidate_bytes: u64,
    /// Scan window. One buffer of this size is all the memory the scan holds.
    pub window: usize,
    /// Largest OLE container handed to the `cfb` crate.
    pub max_ole_len: u64,
}

impl Default for PreviewLimits {
    fn default() -> Self {
        Self {
            max_scan_bytes: 1024 * 1024 * 1024,
            max_compressed: 8 * 1024 * 1024,
            max_png: 8 * 1024 * 1024,
            max_edge: 2048,
            max_candidates: 2048,
            max_candidate_bytes: 64 * 1024 * 1024,
            window: 4 * 1024 * 1024,
            max_ole_len: 512 * 1024 * 1024,
        }
    }
}

/// [`extract_preview_png_with`] with the default limits.
pub fn extract_preview_png<R: Read + Seek>(reader: R) -> io::Result<Option<Vec<u8>>> {
    extract_preview_png_with(reader, &PreviewLimits::default())
}

/// The PNG SolidWorks saved inside the file, byte for byte.
///
/// `Ok(None)` means the file was read and holds no usable preview. That is
/// normal: mirrored parts, imported bodies and files saved by another program
/// often have none. `Err` is an I/O failure, where nothing is known.
pub fn extract_preview_png_with<R: Read + Seek>(
    mut reader: R,
    limits: &PreviewLimits,
) -> io::Result<Option<Vec<u8>>> {
    let len = reader.seek(SeekFrom::End(0))?;
    if len < (8 + HEADER + STREAM.len()) as u64 {
        return Ok(None);
    }
    reader.seek(SeekFrom::Start(0))?;
    let mut head = [0u8; 8];
    reader.read_exact(&mut head)?;
    if head == OLE_MAGIC {
        return Ok(from_ole(reader, len, limits));
    }
    let key = u32::from(head[7] & 7);
    scan(&mut reader, len, key, limits)
}

struct Budget {
    candidates: u32,
    bytes: u64,
}

fn scan<R: Read + Seek>(
    reader: &mut R,
    len: u64,
    key: u32,
    limits: &PreviewLimits,
) -> io::Result<Option<Vec<u8>>> {
    let needle: Vec<u8> = STREAM.iter().map(|b| b.rotate_right(key)).collect();
    let finder = memchr::memmem::FinderRev::new(&needle);
    let record = HEADER + needle.len();
    let window = limits.window.max(record * 2);
    let mut budget = Budget {
        candidates: limits.max_candidates,
        bytes: limits.max_candidate_bytes,
    };
    let mut buf: Vec<u8> = Vec::new();
    let mut end = len;
    let stop = len.saturating_sub(limits.max_scan_bytes);
    loop {
        // `[start, end)`. Windows overlap by one header so a record straddling
        // the boundary is seen whole by the earlier window.
        let start = end.saturating_sub(window as u64).max(stop);
        let want = (end - start) as usize;
        buf.resize(want, 0);
        reader.seek(SeekFrom::Start(start))?;
        reader.read_exact(&mut buf)?;

        // Newest record first: a file re-saved in place appends.
        for at in finder.rfind_iter(&buf) {
            let Some(head_at) = at.checked_sub(HEADER) else { continue };
            let Some(rec) = parse_header(&buf[head_at..at], limits) else { continue };
            let data_at = start + (at + needle.len()) as u64;
            if data_at.saturating_add(u64::from(rec.csize)) > len {
                continue;
            }
            if budget.candidates == 0 || u64::from(rec.csize) > budget.bytes {
                return Ok(None);
            }
            budget.candidates -= 1;
            budget.bytes -= u64::from(rec.csize);
            if let Some(png) = read_candidate(reader, data_at, &rec, limits)? {
                return Ok(Some(png));
            }
        }
        if start <= stop {
            return Ok(None);
        }
        end = start + (record as u64 - 1);
    }
}

struct Record {
    crc: u32,
    csize: u32,
    usize_: u32,
}

fn parse_header(h: &[u8], limits: &PreviewLimits) -> Option<Record> {
    let u32_at = |o: usize| -> Option<u32> {
        Some(u32::from_le_bytes(h.get(o..o + 4)?.try_into().ok()?))
    };
    if h.get(..6)? != MARKER || u32_at(22)? as usize != STREAM.len() {
        return None;
    }
    let (crc, csize, usize_) = (u32_at(10)?, u32_at(14)?, u32_at(18)?);
    // 67 bytes is the smallest PNG there is.
    if csize == 0 || csize > limits.max_compressed || usize_ < 67 || usize_ > limits.max_png {
        return None;
    }
    Some(Record { crc, csize, usize_ })
}

fn read_candidate<R: Read + Seek>(
    reader: &mut R,
    at: u64,
    rec: &Record,
    limits: &PreviewLimits,
) -> io::Result<Option<Vec<u8>>> {
    reader.seek(SeekFrom::Start(at))?;
    let mut packed = alloc::vec![0u8; rec.csize as usize];
    reader.read_exact(&mut packed)?;
    let mut inflate = flate2::read::DeflateDecoder::new(packed.as_slice());
    // Decoys fail here, before anything is allocated for the output.
    let mut magic = [0u8; 8];
    if inflate.read_exact(&mut magic).is_err() || magic != PNG_MAGIC {
        return Ok(None);
    }
    let mut png = Vec::with_capacity(rec.usize_ as usize);
    png.extend_from_slice(&magic);
    // One byte past the declared size, so an over long stream is caught
    // without being inflated.
    let rest = u64::from(rec.usize_) - 8 + 1;
    if inflate.take(rest).read_to_end(&mut png).is_err() || png.len() != rec.usize_ as usize {
        return Ok(None);
    }
    let mut crc = flate2::Crc::new();
    crc.update(&png);
    if crc.sum() != rec.crc || !png_header_ok(&png, limits) {
        return Ok(None);
    }
    Ok(Some(png))
}

/// Signature, IHDR first, and a sane size, so a decoder never sees a bomb.
fn png_header_ok(png: &[u8], limits: &PreviewLimits) -> bool {
    if png.len() < 33 || png[..8] != PNG_MAGIC || &png[12..16] != b"IHDR" {
        return false;
    }
    let be = |o: usize| u32::from_be_bytes([png[o], png[o + 1], png[o + 2], png[o + 3]]);
    let (w, h) = (be(16), be(20));
    (1..=limits.max_edge).contains(&w) && (1..=limits.max_edge).contains(&h)
}

/// Files from before the 2015 format are OLE containers; the later ones carry
/// the same `PreviewPNG` stream, uncompressed. Older still have only a BMP,
/// which is not read.
fn from_ole<R: Read + Seek>(reader: R, len: u64, limits: &PreviewLimits) -> Option<Vec<u8>> {
    if len > limits.max_ole_len {
        return None;
    }
    let mut comp = cfb::CompoundFile::open(reader).ok()?;
    let stream = comp.open_stream("PreviewPNG").ok()?;
    if stream.len() > u64::from(limits.max_png) {
        return None;
    }
    let mut png = Vec::new();
    stream.take(u64::from(limits.max_png)).read_to_end(&mut png).ok()?;
    png_header_ok(&png, limits).then_some(png)
}
