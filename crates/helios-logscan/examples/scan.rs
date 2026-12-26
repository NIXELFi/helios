//! `cargo run -p helios-logscan --release --example scan -- <folder> [out.json]`
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let t = std::time::Instant::now();
    let s = helios_logscan::scan_folder(std::path::Path::new(&a[1]), &Default::default()).expect("scan");
    for r in &s.runs {
        let m = &r.metrics;
        if m.distance_m + m.pushed_m < 5.0 {
            continue;
        }
        let src: Vec<String> = m.sources.iter().map(|s| format!("{:?}:{:?} {:.0}% {:.0}m{}", s.source, s.health, s.used * 100.0, s.distance_m, s.scale.map_or(String::new(), |k| format!(" x{k:.3}{}", if s.calibrated { "*" } else { "" })))).collect();
        println!("{:.18}/{:.20} {:.3}km +-{:.0}m push {:.0} bridge {:.0} fix {:.0}% vmax {:.0} | lock {}x {:.1}s spin {:.1}s slide {:.1}s | {}", r.session, r.name, m.distance_m / 1e3, m.uncertainty_m, m.pushed_m, m.bridged_m, m.gps_share * 100.0, m.max_speed_kmh, m.lockups, m.lockup_s, m.wheelspin_s, m.slide_s, src.join(", "));
    }
    println!("{} runs, {} errors, {} unconverted, {:.1}s", s.runs.len(), s.errors.len(), s.unconverted.len(), t.elapsed().as_secs_f32());
    for e in &s.errors {
        println!("ERR {} {}", e.path, e.message);
    }
    if let Some(p) = a.get(2) {
        std::fs::write(p, serde_json::to_vec(&s).expect("json")).expect("write");
    }
}
