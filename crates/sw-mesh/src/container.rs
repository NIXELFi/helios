//! The outer file: a run of zip like records with scrambled names.
//!
//! ```text
//! 14 00 06 00 08 00   marker (method 8 = raw deflate)
//! time  crc32  csize  usize   u32 each
//! nlen  xlen                  u16 each
//! extra (xlen)  name (nlen, every byte rotated by the file's key)  data (csize)
//! ```
//!
//! The file is salted with decoy records that carry the same names over random
//! bytes. A record counts only when it inflates to exactly the declared size
//! and the CRC matches.

use crate::bytes::{u16_at, u32_at};
use crate::Limits;
use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};

const MARKER: [u8; 6] = [0x14, 0x00, 0x06, 0x00, 0x08, 0x00];
const HEADER: usize = 26;
const MAX_RECORDS: usize = 200_000;

#[derive(Clone, Copy, Debug)]
struct Record {
    data: usize,
    csize: usize,
    size: usize,
    crc: u32,
}

/// The streams of one file that this crate reads. Nothing is inflated until
/// asked for.
pub struct Streams<'a> {
    file: &'a [u8],
    records: HashMap<String, Vec<Record>>,
    max_stream: usize,
    /// Output bytes still allowed, over every `get`.
    budget: AtomicU64,
    /// Input bytes still allowed, so thousands of records over the same data
    /// cannot be used to burn time.
    input: AtomicU64,
}

fn wanted(name: &str) -> bool {
    matches!(name, "Contents/DisplayLists" | "PreviewPNG" | "swXmlContents/COMPINSTANCETREE" | "[Content_Types].xml")
        || name.starts_with("FaceTessellations/")
        || name.starts_with("_DL_VERSION_")
}

fn take(counter: &AtomicU64, n: u64) -> bool {
    counter.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |v| v.checked_sub(n)).is_ok()
}

impl<'a> Streams<'a> {
    pub fn open(file: &'a [u8], limits: &Limits) -> Self {
        let mut records: HashMap<String, Vec<Record>> = HashMap::new();
        let mut count = 0usize;
        let key = u32::from(file.get(7).copied().unwrap_or(0) & 7);
        for at in memchr::memmem::find_iter(file, &MARKER) {
            let Some((name, rec)) = header(file, at, key, limits.max_stream) else { continue };
            if !wanted(&name) {
                continue;
            }
            count += 1;
            if count > MAX_RECORDS {
                break;
            }
            records.entry(name).or_default().push(rec);
        }
        Streams {
            file,
            records,
            max_stream: limits.max_stream,
            budget: AtomicU64::new(limits.max_inflated),
            input: AtomicU64::new((file.len() as u64).saturating_mul(4)),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.records.is_empty()
    }

    /// A record with this name exists. Its content is not checked.
    pub fn has(&self, name: &str) -> bool {
        self.records.contains_key(name)
    }

    /// Display list version from the `_DL_VERSION_nnnnn` stream name.
    pub fn dl_version(&self) -> u32 {
        let mut names: Vec<&str> = self.records.keys().filter_map(|k| k.strip_prefix("_DL_VERSION_")).collect();
        names.sort_unstable();
        names
            .iter()
            .find_map(|n| {
                let digits: String = n.chars().skip_while(|c| !c.is_ascii_digit()).take_while(char::is_ascii_digit).collect();
                digits.parse().ok()
            })
            .unwrap_or(18000)
    }

    /// The stream, or `None` when it is absent, damaged or over the limits. A
    /// file saved in place appends, so the last good record wins.
    pub fn get(&self, name: &str) -> Option<Vec<u8>> {
        self.records.get(name)?.iter().rev().find_map(|r| self.inflate(r))
    }

    fn inflate(&self, r: &Record) -> Option<Vec<u8>> {
        let packed = self.file.get(r.data..r.data.checked_add(r.csize)?)?;
        if r.size > self.max_stream || !take(&self.input, r.csize as u64) {
            return None;
        }
        // Decoys stop here, after a few bytes and before anything is allocated.
        let mut inflate = flate2::read::DeflateDecoder::new(packed);
        let mut head = [0u8; 64];
        let probe = r.size.min(head.len());
        inflate.read_exact(&mut head[..probe]).ok()?;
        if !take(&self.budget, r.size as u64) {
            return None;
        }
        // Grows with what really comes out, never with what the header claims.
        let mut out = Vec::with_capacity(r.size.min(r.csize.saturating_mul(8)).max(probe));
        out.extend_from_slice(&head[..probe]);
        let rest = (r.size - probe) as u64 + 1;
        let ok = inflate.take(rest).read_to_end(&mut out).is_ok() && out.len() == r.size && {
            let mut crc = flate2::Crc::new();
            crc.update(&out);
            crc.sum() == r.crc
        };
        if !ok {
            self.budget.fetch_add(r.size as u64, Ordering::Relaxed);
            return None;
        }
        Some(out)
    }
}

fn header(d: &[u8], at: usize, key: u32, max_stream: usize) -> Option<(String, Record)> {
    let crc = u32_at(d, at + 10)?;
    let csize = u32_at(d, at + 14)? as usize;
    let size = u32_at(d, at + 18)? as usize;
    let nlen = usize::from(u16_at(d, at + 22)?);
    let xlen = usize::from(u16_at(d, at + 24)?);
    if nlen == 0 || nlen >= 300 || csize > d.len() || size > max_stream {
        return None;
    }
    let name_at = at + HEADER + xlen;
    let raw = d.get(name_at..name_at + nlen)?;
    let name: Vec<u8> = raw.iter().map(|b| b.rotate_left(key)).collect();
    let data = name_at + nlen;
    if data.checked_add(csize)? > d.len() {
        return None;
    }
    Some((String::from_utf8(name).ok()?, Record { data, csize, size, crc }))
}
