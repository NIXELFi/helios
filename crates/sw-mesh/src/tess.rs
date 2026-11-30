//! Face records: triangle strips with positions and normals, shared by parts
//! and assemblies.

use crate::bytes::{arr, find, u16_at, u32_at};

/// One face record found in a stream, not yet copied out.
#[derive(Clone, Copy, Debug)]
pub struct Raw<'a> {
    /// Offset of the strip length array. The face header ends here.
    pub start: usize,
    /// Offset after the normals.
    pub end: usize,
    strips: &'a [u8],
    pos: &'a [u8],
    nrm: &'a [u8],
    /// A mesh body: plain triangle list.
    soup: bool,
}

impl Raw<'_> {
    pub fn strip_count(&self) -> usize {
        if self.soup { self.pos.len() / 36 } else { self.strips.len() / 4 }
    }
    fn strip_lens(&self) -> impl Iterator<Item = usize> + '_ {
        self.strips.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]]) as usize)
    }
    pub fn tri_count(&self) -> usize {
        if self.soup {
            return self.pos.len() / 36;
        }
        self.strip_lens().map(|n| n.saturating_sub(2)).sum()
    }
    pub fn vert_count(&self) -> usize {
        self.pos.len() / 12
    }
    /// The header in front of a real face repeats both counts. Cosmetic thread
    /// skins have the same arrays and no such header.
    pub fn header_agrees(&self, d: &[u8], header: usize) -> bool {
        let Some(h) = self.start.checked_sub(header) else { return false };
        u32_at(d, h) == Some(self.tri_count() as u32) && u32_at(d, h + 4) == Some(self.strip_count() as u32)
    }
}

/// Bytes of face header before the strip array.
pub fn header_len(dl_version: u32) -> usize {
    if dl_version >= 17000 { 40 } else { 8 }
}

/// Face records in `d[from..to]`, in order.
pub struct Faces<'a> {
    d: &'a [u8],
    at: usize,
    to: usize,
    /// Strip entries that may still be added up. A crafted stream can point
    /// many overlapping headers at the same numbers; this keeps it linear.
    work: usize,
}

impl<'a> Faces<'a> {
    pub fn new(d: &'a [u8], from: usize, to: usize) -> Self {
        Faces { d, at: from, to: to.min(d.len()), work: d.len() }
    }

    fn at_sig(&mut self, s: usize) -> Option<Raw<'a>> {
        let d = self.d;
        let (n, so, se) = arr(d, s, 4)?;
        if n == 0 {
            return None;
        }
        let (np, po, pe) = arr(d, se, 12)?;
        if np < 3 {
            return None;
        }
        let first = u32_at(d, so)?;
        let soup = n == 1 && first == 3 && np > 3 && np % 3 == 0;
        if !soup {
            self.work = self.work.checked_sub(n)?;
            let sum: u64 = d[so..se].chunks_exact(4).map(|c| u64::from(u32::from_le_bytes([c[0], c[1], c[2], c[3]]))).sum();
            if sum != np as u64 {
                return None;
            }
        }
        let (nq, qo, qe) = arr(d, pe, 12)?;
        if nq != np {
            return None;
        }
        Some(Raw { start: s, end: qe, strips: &d[so..se], pos: &d[po..pe], nrm: &d[qo..qe], soup })
    }
}

impl<'a> Iterator for Faces<'a> {
    type Item = Raw<'a>;
    fn next(&mut self) -> Option<Raw<'a>> {
        // `04 00 00 00 ?? ?? ?? ?? 02 00 00 00`
        loop {
            let two = find(self.d, &[2, 0, 0, 0], self.at.checked_add(8)?, self.to)?;
            let s = two - 8;
            self.at = s + 1;
            if u32_at(self.d, s) != Some(4) {
                continue;
            }
            if let Some(r) = self.at_sig(s) {
                self.at = r.end;
                return Some(r);
            }
        }
    }
}

/// Triangles of one part, in part coordinates (metres), grouped by CAD face.
#[derive(Clone, Debug, Default)]
pub struct Geometry {
    pub pos: Vec<[f32; 3]>,
    pub nrm: Vec<[f32; 3]>,
    /// CAD face of each vertex.
    pub vface: Vec<u32>,
    pub tris: Vec<[u32; 3]>,
    pub faces: u32,
}

/// Larger than any car, small enough that f32 maths stays finite.
const MAX_COORD: f32 = 1.0e5;

fn v3(c: &[u8]) -> [f32; 3] {
    let f = |i: usize| f32::from_le_bytes([c[i], c[i + 1], c[i + 2], c[i + 3]]);
    [f(0), f(4), f(8)]
}

impl Geometry {
    /// Add a face. Always counts as a face, even when its numbers are unusable,
    /// so face indices keep matching the file.
    pub fn push(&mut self, r: &Raw<'_>) {
        let face = self.faces;
        self.faces += 1;
        let Ok(base) = u32::try_from(self.pos.len()) else { return };
        if base.checked_add(r.vert_count() as u32).is_none() {
            return;
        }
        let good = r.pos.chunks_exact(12).all(|c| v3(c).iter().all(|x| x.is_finite() && x.abs() < MAX_COORD));
        if !good {
            return;
        }
        self.pos.extend(r.pos.chunks_exact(12).map(v3));
        self.nrm.extend(r.nrm.chunks_exact(12).map(|c| unit(v3(c))));
        self.vface.resize(self.pos.len(), face);
        if r.soup {
            self.tris.extend((0..(r.vert_count() / 3) as u32).map(|i| [base + 3 * i, base + 3 * i + 1, base + 3 * i + 2]));
            return;
        }
        let mut s = base;
        for len in r.strip_lens() {
            let len = len as u32;
            for i in 0..len.saturating_sub(2) {
                let odd = i & 1;
                self.tris.push([s + i, s + i + 1 + odd, s + i + 2 - odd]);
            }
            s += len;
        }
    }
}

/// Unit length, or zero when there is no direction in it.
pub fn unit(n: [f32; 3]) -> [f32; 3] {
    let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
    if !l.is_finite() || l < 1e-12 {
        return [0.0; 3];
    }
    [n[0] / l, n[1] / l, n[2] / l]
}

/// u16 in front of a face header: an MFC class tag, if it looks like one.
pub fn tag_before(d: &[u8], r: &Raw<'_>, header: usize) -> u16 {
    r.start.checked_sub(header + 2).and_then(|o| u16_at(d, o)).unwrap_or(0)
}
