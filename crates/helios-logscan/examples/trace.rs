//! Every driven run of a list on the 20 Hz grid, as raw f32 columns, to check a model of the car against.
//! `cargo run -p helios-logscan --release --example trace -- <list.txt> <out dir>`; a line is `day<TAB>name<TAB>path`.
use helios_logscan::{day_scales, read_log, Options, Reading};
use rayon::prelude::*;
use std::collections::BTreeMap;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let text = std::fs::read_to_string(&a[1]).expect("list");
    let mut days: BTreeMap<&str, Vec<(&str, &str)>> = BTreeMap::new();
    for l in text.lines() {
        let p: Vec<&str> = l.split('\t').collect();
        days.entry(p[0]).or_default().push((p[1], p[2]));
    }
    let pool = rayon::ThreadPoolBuilder::new().num_threads(4).build().expect("pool");
    for (day, runs) in days {
        let mut read: Vec<(&str, Reading)> = pool.install(|| runs.par_iter().filter_map(|(n, p)| read_log(p.as_ref()).ok().map(|c| (*n, Reading::new(&c, &Options::default())))).collect());
        let scales = day_scales(read.iter().map(|r| r.1.speed()));
        for (name, r) in &mut read {
            let e = r.estimate(&scales);
            let Some(t) = r.speed().trace(&e) else { println!("{day}\t{name}\tno accelerometer"); continue };
            let n = t.h.len();
            let still: Vec<f64> = t.still.iter().map(|s| f64::from(u8::from(*s))).collect();
            let cols = [&t.h, &t.v, &t.long, &t.lat, &still, &t.yaw, &t.tilt[0], &t.tilt[1], &t.dampers[0], &t.dampers[1], &t.dampers[2], &t.dampers[3]];
            let mut out = Vec::with_capacity(n * cols.len() * 4);
            for c in cols {
                (0..n).for_each(|i| out.extend((c.get(i).copied().unwrap_or(f64::NAN) as f32).to_le_bytes()));
            }
            std::fs::write(format!("{}/{day}__{name}.f32", a[2]), out).expect("write");
        }
    }
}
