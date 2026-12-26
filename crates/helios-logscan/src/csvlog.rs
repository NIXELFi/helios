//! CSV logs, for runs that have no `.ld`. Only the wanted columns are parsed.

use crate::{slot, Channels, Slot};
use std::io;
use std::path::Path;

pub fn read(path: &Path) -> io::Result<Channels> {
    let mut rd = csv::ReaderBuilder::new().flexible(true).has_headers(true).from_path(path).map_err(io::Error::other)?;
    let mut cols: Vec<(usize, Slot, Vec<f64>)> = Vec::new();
    for (i, h) in rd.byte_headers().map_err(io::Error::other)?.iter().enumerate() {
        if let Some(s) = slot(&String::from_utf8_lossy(h)) {
            if !cols.iter().any(|c| c.1 == s) {
                cols.push((i, s, Vec::new()));
            }
        }
    }
    let Some(tcol) = cols.iter().find(|c| c.1 == Slot::Time).map(|c| c.0) else {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "no time column"));
    };
    let num = |r: &csv::ByteRecord, i: usize| {
        r.get(i).and_then(|b| std::str::from_utf8(b).ok()).and_then(|s| s.trim().parse::<f64>().ok())
    };
    let mut rec = csv::ByteRecord::new();
    while rd.read_byte_record(&mut rec).map_err(io::Error::other)? {
        // A units row, or a line cut short, has no time.
        if num(&rec, tcol).is_none() {
            continue;
        }
        for (i, _, v) in &mut cols {
            v.push(num(&rec, *i).unwrap_or(f64::NAN));
        }
    }
    let mut out = Channels::default();
    for (_, s, v) in cols {
        out.put(s, v);
    }
    Ok(out)
}
