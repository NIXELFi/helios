//! Pack one file the way the app does: export <file> <out.hm3d> [fast|fine]
//! Local checks only: the output holds real geometry, never commit it.
use std::time::Instant;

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
    let t = Instant::now();
    let bytes = std::fs::read(&a[1]).unwrap();
    let limits = sw_mesh::Limits::default();
    let m = sw_mesh::decode(&bytes, &limits);
    drop(bytes);
    let mk = m.preview_png.as_deref().and_then(mask);
    if let Some(p) = &m.preview_png {
        std::fs::write(format!("{}.png", a[2]), p).unwrap();
    }
    let v = sw_mesh::view::choose(&m, mk.as_ref().map(|(w, h, on, rgba)| sw_mesh::view::Mask { width: *w, height: *h, on, rgba: Some(rgba) }).as_ref());
    let d = if a.get(3).is_some_and(|s| s == "fine") { sw_mesh::Detail::Fine } else { sw_mesh::Detail::Fast };
    let drawn = m.drawn_triangles();
    let p = sw_mesh::pack(m, &v, &limits, d);
    std::fs::write(&a[2], &p.bytes).unwrap();
    println!("{} tris of {drawn}, {} bytes, error {:.3} mm, view {} {:?}, {} ms", p.triangles, p.bytes.len(), p.error * 1e3, v.from, v.overlap, t.elapsed().as_millis());
}
