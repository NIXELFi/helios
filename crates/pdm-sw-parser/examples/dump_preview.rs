//! Write the preview of SolidWorks files as PNG, for checking by eye.
//!
//! Usage: `cargo run -p pdm-sw-parser --release --example dump_preview -- <out dir> <file>...`
//! or pass `@list.txt` (one path per line). Read only on the inputs.
use pdm_sw_parser::{extract_preview_png, preview_image};
use std::time::Instant;

fn main() {
    let mut args = std::env::args().skip(1);
    let out = std::path::PathBuf::from(args.next().expect("out dir"));
    let mut files: Vec<String> = Vec::new();
    for a in args {
        match a.strip_prefix('@') {
            Some(list) => files.extend(std::fs::read_to_string(list).unwrap().lines().map(String::from)),
            None => files.push(a),
        }
    }
    let (mut ok, mut none, mut blank, mut err) = (0, 0, 0, 0);
    let (mut t_extract, mut t_trim, mut worst) = (0.0f64, 0.0f64, (0.0f64, String::new()));
    let mut bytes = 0usize;
    for (n, f) in files.iter().enumerate() {
        let t = Instant::now();
        let got = std::fs::File::open(f).and_then(extract_preview_png);
        let dt = t.elapsed().as_secs_f64();
        t_extract += dt;
        if dt > worst.0 {
            worst = (dt, f.clone());
        }
        match got {
            Err(e) => {
                err += 1;
                println!("error {f}: {e}");
            }
            Ok(None) => none += 1,
            Ok(Some(png)) => {
                let t = Instant::now();
                let pic = preview_image::trim_preview(&png, f.to_ascii_lowercase().ends_with(".slddrw"));
                let enc = pic.as_ref().and_then(|p| preview_image::encode_png(p.width, p.height, &p.rgba));
                t_trim += t.elapsed().as_secs_f64();
                match (pic, enc) {
                    (Some(p), Some(e)) => {
                        ok += 1;
                        bytes += e.len();
                        let name = format!("{n:04}-{}-{:03}.png", p.kind.as_str(), p.luma);
                        std::fs::write(out.join(name), e).unwrap();
                    }
                    _ => {
                        blank += 1;
                        println!("blank or undecodable {f}");
                    }
                }
            }
        }
    }
    println!("{} files: {ok} pictures, {none} without a preview, {blank} blank, {err} errors", files.len());
    println!(
        "extract {:.2} ms each, trim {:.2} ms each, {} KB each, slowest {:.0} ms {}",
        t_extract * 1e3 / files.len().max(1) as f64,
        t_trim * 1e3 / ok.max(1) as f64,
        bytes / 1024 / ok.max(1),
        worst.0 * 1e3,
        worst.1
    );
}
