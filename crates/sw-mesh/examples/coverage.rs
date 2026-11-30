//! Read only coverage run over a folder of real files. Prints one JSON line per
//! file; compare with the Python spike. Never ship its output (it holds paths).
//!   coverage <root> <parts|asms> [jobs]
use rayon::prelude::*;
use std::path::{Path, PathBuf};
use std::time::Instant;

fn walk(dir: &Path, ext: &str, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let (p, Ok(t)) = (e.path(), e.file_type()) else { continue };
        if t.is_dir() {
            walk(&p, ext, out);
        } else if t.is_file() {
            let n = e.file_name().to_string_lossy().to_lowercase();
            if n.ends_with(ext) && !n.starts_with("~$") {
                out.push(p);
            }
        }
    }
}

/// The object in a saved preview, good enough for an outline: what is not white.
fn mask(png: &[u8]) -> Option<(usize, usize, Vec<bool>, Vec<u8>)> {
    let mut d = png::Decoder::new(std::io::Cursor::new(png));
    d.set_transformations(png::Transformations::normalize_to_color8() | png::Transformations::ALPHA);
    let mut r = d.read_info().ok()?;
    let mut buf = vec![0; r.output_buffer_size()?];
    let f = r.next_frame(&mut buf).ok()?;
    let n = f.color_type.samples();
    let on = buf.chunks_exact(n).take((f.width * f.height) as usize).map(|p| p[..3.min(n)].iter().any(|&c| c < 250)).collect();
    let rgba = buf.chunks_exact(n).take((f.width * f.height) as usize).flat_map(|p| [p[0], p[1 % n], p[2 % n], 255]).collect();
    Some((f.width as usize, f.height as usize, on, rgba))
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let ext = if a[2] == "parts" { ".sldprt" } else { ".sldasm" };
    let jobs: usize = a.get(3).map_or(8, |s| s.parse().unwrap());
    let mut files = Vec::new();
    walk(Path::new(&a[1]), ext, &mut files);
    files.sort();
    let pool = rayon::ThreadPoolBuilder::new().num_threads(jobs).build().unwrap();
    let pack = a.get(4).is_some_and(|s| s == "pack");
    let lines: Vec<String> = pool.install(|| {
        files
            .par_iter()
            .map(|p| {
                let t0 = Instant::now();
                let bytes = std::fs::read(p).unwrap();
                let read = t0.elapsed();
                let t = Instant::now();
                let limits = sw_mesh::Limits::default();
                let m = sw_mesh::decode(&bytes, &limits);
                let decode = t.elapsed();
                let mut j = serde_json::json!({
                    "f": p.to_string_lossy(), "s": m.status, "v": m.dl_version, "inst": m.instances.len(),
                    "miss": m.missing, "missf": m.missing_faces, "uniq": m.meshes.len(), "hid": m.hidden, "sup": m.suppressed,
                    "tris": m.drawn_triangles(), "stored": m.stored_triangles(), "threads": m.threads,
                    "faces": m.meshes.iter().map(|x| x.geo.faces as usize).sum::<usize>(),
                    "fc": m.meshes.iter().map(|x| x.colours.iter().filter(|c| c.is_some()).count()).sum::<usize>(),
                    "rgb": m.meshes.first().and_then(|x| x.fallback), "view": m.view.is_some(), "png": m.preview_png.is_some(),
                    "cut": m.truncated, "bytes": bytes.len(), "read_ms": read.as_secs_f64() * 1e3, "ms": decode.as_secs_f64() * 1e3,
                });
                drop(bytes);
                if pack {
                    let t = Instant::now();
                    let mask = m.preview_png.as_deref().and_then(mask);
                    let view = sw_mesh::view::choose(&m, mask.as_ref().map(|(w, h, on, rgba)| sw_mesh::view::Mask { width: *w, height: *h, on, rgba: Some(rgba) }).as_ref());
                    j["view_ms"] = (t.elapsed().as_secs_f64() * 1e3).into();
                    j["view"] = view.from.into();
                    j["overlap"] = view.overlap.into();
                    let fine = (m.drawn_triangles() > limits.fast_triangles).then(|| m.clone());
                    let t = Instant::now();
                    let p = sw_mesh::pack(m, &view, &limits, sw_mesh::Detail::Fast);
                    j["pack_ms"] = (t.elapsed().as_secs_f64() * 1e3).into();
                    j["fast"] = serde_json::json!([p.triangles, p.bytes.len(), p.dropped, p.error]);
                    if let Some(m) = fine {
                        let t = Instant::now();
                        let p = sw_mesh::pack(m, &view, &limits, sw_mesh::Detail::Fine);
                        j["fine_ms"] = (t.elapsed().as_secs_f64() * 1e3).into();
                        j["fine"] = serde_json::json!([p.triangles, p.bytes.len(), p.dropped, p.error]);
                    }
                }
                j.to_string()
            })
            .collect()
    });
    for l in lines {
        println!("{l}");
    }
}
