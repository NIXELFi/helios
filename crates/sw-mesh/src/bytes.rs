//! Checked little endian reads and the two or three byte patterns everything
//! else is built from.

pub fn u16_at(d: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_le_bytes(d.get(o..o.checked_add(2)?)?.try_into().ok()?))
}
pub fn u32_at(d: &[u8], o: usize) -> Option<u32> {
    Some(u32::from_le_bytes(d.get(o..o.checked_add(4)?)?.try_into().ok()?))
}
pub fn f64_at(d: &[u8], o: usize) -> Option<f64> {
    Some(f64::from_le_bytes(d.get(o..o.checked_add(8)?)?.try_into().ok()?))
}

/// MFC packed array: u32 element size, u32 grow hint, u32 2, u32 count, data.
/// Gives (count, data offset, end).
pub fn arr(d: &[u8], o: usize, elem: usize) -> Option<(usize, usize, usize)> {
    let data = o.checked_add(16)?;
    let n = u32_at(d, o + 12)? as usize;
    if u32_at(d, o)? as usize != elem || u32_at(d, o + 8)? != 2 {
        return None;
    }
    let end = data.checked_add(n.checked_mul(elem)?)?;
    (end <= d.len()).then_some((n, data, end))
}

/// The marker in front of every MFC unicode string.
pub const WSTR: [u8; 3] = [0xff, 0xfe, 0xff];

/// `FF FE FF`, u8 length (`FF` means a u16 follows), UTF-16. Gives text and end.
pub fn wstr(d: &[u8], o: usize) -> Option<(String, usize)> {
    if d.get(o..o.checked_add(3)?)? != WSTR {
        return None;
    }
    let mut at = o + 4;
    let mut n = usize::from(*d.get(o + 3)?);
    if n == 255 {
        n = usize::from(u16_at(d, at)?);
        at += 2;
    }
    let raw = d.get(at..at.checked_add(2 * n)?)?;
    let text = char::decode_utf16(raw.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])))
        .map(|r| r.unwrap_or('\u{fffd}'))
        .collect();
    Some((text, at + 2 * n))
}

/// First `needle` in `d[from..to]`, as an absolute offset.
pub fn find(d: &[u8], needle: &[u8], from: usize, to: usize) -> Option<usize> {
    let to = to.min(d.len());
    memchr::memmem::find(d.get(from..to)?, needle).map(|i| from + i)
}

/// Every start of `needle` in `d[from..to]`, overlapping ones included.
pub fn find_all<'a>(d: &'a [u8], needle: &'static [u8], from: usize, to: usize) -> impl Iterator<Item = usize> + 'a {
    let finder = memchr::memmem::Finder::new(needle);
    let to = to.min(d.len());
    let mut at = from;
    std::iter::from_fn(move || {
        let i = at + finder.find(d.get(at..to)?)?;
        at = i + 1;
        Some(i)
    })
}
