//! MoTeC `.ld` reader. Channels are stored one after another, so only the
//! wanted ones are read: a 170 MB log costs a few megabytes of IO.

use crate::{slot, Channels, Slot};
use std::collections::HashSet;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

const META: usize = 124;
/// A header chain longer than this is a corrupt file, not a log.
const MAX_CHANNELS: usize = 4096;

fn bad(m: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, m)
}
fn u32_at(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}
fn u16_at(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}
fn i16_at(b: &[u8], o: usize) -> i16 {
    u16_at(b, o) as i16
}

struct Meta {
    slot: Slot,
    data: u64,
    n: usize,
    kind: u16,
    width: usize,
    hz: u16,
    offset: f64,
    mul: f64,
    scale: f64,
    dec: i32,
}

pub fn read(path: &Path) -> io::Result<Channels> {
    let mut f = File::open(path)?;
    let len = f.metadata()?.len();
    let mut head = [0u8; 16];
    f.read_exact(&mut head).map_err(|_| bad("file is too short to be a MoTeC log"))?;
    if u32_at(&head, 0) != 0x40 {
        return Err(bad("not a MoTeC .ld file"));
    }
    let mut at = u64::from(u32_at(&head, 8));
    let mut seen = HashSet::new();
    let mut metas: Vec<Meta> = Vec::new();
    while at != 0 && at + META as u64 <= len && seen.insert(at) && seen.len() <= MAX_CHANNELS {
        let mut b = [0u8; META];
        f.seek(SeekFrom::Start(at))?;
        f.read_exact(&mut b)?;
        at = u64::from(u32_at(&b, 4));
        let raw = &b[32..64];
        let end = raw.iter().position(|c| *c == 0).unwrap_or(raw.len());
        let name = String::from_utf8_lossy(&raw[..end]);
        let Some(slot) = slot(&name) else { continue };
        metas.push(Meta {
            slot,
            data: u64::from(u32_at(&b, 8)),
            n: u32_at(&b, 12) as usize,
            kind: u16_at(&b, 18),
            width: u16_at(&b, 20) as usize,
            hz: u16_at(&b, 22),
            offset: f64::from(i16_at(&b, 24)),
            mul: f64::from(i16_at(&b, 26)),
            scale: f64::from(i16_at(&b, 28)),
            dec: i32::from(i16_at(&b, 30)),
        });
    }
    let mut out = Channels::default();
    let mut hz = 0;
    let mut longest = 0;
    for m in &metas {
        let v = data(&mut f, len, m)?;
        if m.slot != Slot::Time && v.len() > longest {
            longest = v.len();
            hz = m.hz;
        }
        out.put(m.slot, v);
    }
    // Logs without their own clock channel are evenly sampled.
    if out.time.is_empty() && hz > 0 {
        out.time = (0..longest).map(|i| i as f64 / f64::from(hz)).collect();
    }
    Ok(out)
}

fn data(f: &mut File, len: u64, m: &Meta) -> io::Result<Vec<f64>> {
    if m.width != 2 && m.width != 4 {
        return Err(bad("unsupported sample width"));
    }
    // A log cut short by a power loss declares more samples than it holds.
    let room = (len.saturating_sub(m.data) / m.width as u64) as usize;
    let mut buf = vec![0u8; m.n.min(room) * m.width];
    f.seek(SeekFrom::Start(m.data))?;
    f.read_exact(&mut buf)?;
    let scale = if m.scale == 0.0 { 1.0 } else { m.scale };
    let mul = if m.mul == 0.0 { 1.0 } else { m.mul };
    let k = 10f64.powi(-m.dec);
    let float = m.kind == 7;
    Ok(buf
        .chunks_exact(m.width)
        .map(|c| {
            let raw = match (float, m.width) {
                (true, 4) => f64::from(f32::from_le_bytes([c[0], c[1], c[2], c[3]])),
                (true, _) => half(u16::from_le_bytes([c[0], c[1]])),
                (false, 4) => f64::from(i32::from_le_bytes([c[0], c[1], c[2], c[3]])),
                (false, _) => f64::from(i16::from_le_bytes([c[0], c[1]])),
            };
            (raw / scale * k + m.offset) * mul
        })
        .collect())
}

fn half(b: u16) -> f64 {
    let sign = if b >> 15 == 1 { -1.0 } else { 1.0 };
    let exp = i32::from((b >> 10) & 31);
    let man = f64::from(b & 1023);
    sign * match exp {
        0 => man * 2f64.powi(-24),
        31 => f64::NAN,
        _ => (1.0 + man / 1024.0) * 2f64.powi(exp - 15),
    }
}
