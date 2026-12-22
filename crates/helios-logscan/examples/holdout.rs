//! How good is the corrected speed where GPS is missing? Hides GPS from runs
//! that have it and compares with what it said.
//! `cargo run -p helios-logscan --release --example holdout -- <folder of one day> [trace dir]`
use helios_logscan::{day_scales, read_log, Channels, Options, Reading};
use rayon::prelude::*;
use std::path::PathBuf;

/// What GPS said and when it was true.
fn truth(c: &Channels, late: f64) -> Vec<(f64, f64)> {
    let (mut last, mut before) = (f64::NAN, f64::NAN);
    c.time.iter().zip(&c.gps).zip(&c.gps_fix).filter_map(|((t, v), f)| {
        let new = *f >= 1.0 && *v != last && last.is_finite() && *v < 140.0;
        last = if *f >= 1.0 { *v } else { f64::NAN };
        let new = new && *v != before;
        if new { before = *v; }
        new.then_some((*t - c.time[0] - late, *v))
    }).collect()
}
/// Distance both say over the same stretches, and the spread of speed error.
fn compare(kmh: &[f64], h: &[f64], gps: &[(f64, f64)], only: impl Fn(f64) -> bool) -> (f64, f64, f64) {
    let mut t = 0.0;
    let times: Vec<f64> = h.iter().map(|h| { t += h; t }).collect();
    let at = |x: f64| kmh[times.partition_point(|t| *t < x).min(kmh.len() - 1)];
    let (mut a, mut b, mut e) = (0.0, 0.0, Vec::new());
    for w in gps.windows(2) {
        let dt = w[1].0 - w[0].0;
        if dt < 1.6 && w[0].0 > 0.0 && only(w[0].0) && w[1].1 > 8.0 {
            let mine = (0..20).map(|k| at(w[0].0 + dt * (f64::from(k) + 0.5) / 20.0)).sum::<f64>() / 20.0;
            a += mine * dt / 3600.0;
            b += (w[0].1 + w[1].1) / 2.0 * dt / 3600.0;
            e.push((at(w[1].0) - w[1].1).abs());
        }
    }
    e.sort_by(f64::total_cmp);
    (a, b, e.get(e.len() * 68 / 100).copied().unwrap_or(f64::NAN))
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut files: Vec<PathBuf> = std::fs::read_dir(&a[1]).expect("dir").map(|e| e.expect("entry").path()).filter(|p| p.extension().is_some_and(|e| e == "ld") && p.is_file()).collect();
    files.sort();
    let opt = Options::default();
    let logs: Vec<(String, Channels)> = files.par_iter().filter_map(|p| read_log(p).ok().map(|c| (p.file_stem().unwrap_or_default().to_string_lossy().into_owned(), c))).filter(|(_, c)| truth(c, 0.5).iter().filter(|g| g.1 > 8.0).count() > 60).collect();
    let full: Vec<Reading> = logs.par_iter().map(|(_, c)| Reading::new(c, &opt)).collect();
    let out: Vec<String> = logs.par_iter().enumerate().map(|(k, (name, c))| {
        let gps = truth(c, full[k].speed().gps_delay_s());
        let others = day_scales(full.iter().enumerate().filter(|(j, _)| *j != k).map(|(_, r)| r.speed()));
        let show = |label: &str, c: &Channels, only: &dyn Fn(f64) -> bool| {
            let e = Reading::new(c, &opt).estimate(&others);
            let (mine, theirs, sd) = compare(&e.kmh, &e.h, &gps, only);
            format!("  {label} {:+.1}% ({sd:.1}, says {:.1}%)", (mine / theirs - 1.0) * 100.0, e.uncertainty_m / 10.0 / (e.kmh.iter().zip(&e.h).map(|(v, h)| v * h).sum::<f64>() / 3600.0))
        };
        let blank = |c: &Channels, hide: &dyn Fn(f64) -> bool| { let mut c = c.clone(); for i in 0..c.gps_fix.len() { if hide(c.time[i] - c.time[0]) { c.gps_fix[i] = 0.0; } } c };
        let odd = |t: f64| (t / 30.0) as i64 % 2 == 1;
        let none = blank(c, &|_| true);
        let mut s = format!("{name:<12} late {:.2} s {:>5.2} km", full[k].speed().gps_delay_s(), compare(&Reading::new(c, &opt).estimate(&others).kmh, &Reading::new(c, &opt).estimate(&others).h, &gps, |_| true).1);
        s += &show("all sensors", c, &|_| true);
        s += &show("| GPS lost 30 s in 60", &blank(c, &odd), &|t| odd(t) && odd(t + 1.0));
        s += &show("| no GPS", &none, &|_| true);
        s += &show("| no GPS, no gearbox", &Channels { gearbox: vec![], ..none.clone() }, &|_| true);
        s += &show("| no GPS, no wheels", &Channels { wheels: Default::default(), ..none.clone() }, &|_| true);
        s += &show("| GPS 30/60, nothing else", &Channels { wheels: Default::default(), gearbox: vec![], ..blank(c, &odd) }, &|t| odd(t) && odd(t + 1.0));
        // A day with no GPS at all, like April: nothing lends a scale.
        for (label, bare) in [("| alone, gearbox", Channels { wheels: Default::default(), ..none.clone() }), ("| alone, no wheels or gearbox", Channels { wheels: Default::default(), gearbox: vec![], ..none.clone() })] {
            let e = Reading::new(&bare, &opt).estimate(&Default::default());
            let (mine, theirs, sd) = compare(&e.kmh, &e.h, &gps, |_| true);
            s += &format!("  {label} {:+.1}% ({sd:.1})", (mine / theirs - 1.0) * 100.0);
        }
        if let Some(d) = a.get(2) {
            let e = Reading::new(c, &opt).estimate(&others);
            let txt: String = e.kmh.iter().zip(&e.h).scan(0.0, |t, (v, h)| { *t += h; Some(format!("{t:.3} {v:.2}\n", t = *t)) }).collect();
            std::fs::write(format!("{d}/{name}.txt"), txt).expect("write");
        }
        s
    }).collect();
    println!("error in distance (and 68 % of speed errors are under, km/h)");
    out.iter().for_each(|l| println!("{l}"));
}
