//! A log on an even 20 Hz grid. The logger runs at 100-417 Hz, which no speed
//! source here can use; the grid is what the speed estimate works on, and it is
//! small enough to keep while a whole test day is read.

use crate::Channels;

pub const DT: f64 = 0.05;
/// Longer gaps between samples are a logger dropout; nothing is assumed there.
pub const MAX_GAP_S: f64 = 1.0;
/// A wheel at 135 km/h. The counter wraps to 65,536 and spikes when it misreads.
const MAX_WHEEL_RPM: f64 = 1800.0;

#[derive(Debug, Default, Clone)]
pub struct Grid {
    pub n: usize,
    /// Seconds of logged time in each step.
    pub h: Vec<f64>,
    /// The first step after a logger dropout: speed may have changed.
    pub fresh: Vec<bool>,
    pub rpm: Vec<f64>,
    pub gearbox: Vec<f64>,
    /// FL, FR, RL, RR in rpm. `None` when not logged.
    pub wheels: [Option<Vec<f64>>; 4],
    /// The IMU, in g, whatever the logger called its axes.
    pub acc: Vec<Vec<f64>>,
    pub acc_xy: bool,
    pub yaw: Vec<f64>,
    pub tilt: [Vec<f64>; 2],
    /// Damper travel in mm, spikes gone. Empty when not logged.
    pub dampers: [Vec<f64>; 4],
    pub throttle: Vec<f64>,
    pub gps: Vec<f64>,
    pub fix: Vec<bool>,
}

fn median(v: &mut [f64]) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    let m = v.len() / 2;
    *v.select_nth_unstable_by(m, f64::total_cmp).1
}

/// Each step's samples, reduced by `f`. Empty channel, empty result.
fn reduce(src: &[f64], cuts: &[(usize, usize)], mut f: impl FnMut(&mut Vec<f64>, usize) -> f64) -> Vec<f64> {
    if src.is_empty() {
        return Vec::new();
    }
    let mut buf = Vec::new();
    cuts.iter()
        .map(|&(a, b)| {
            buf.clear();
            let end = b.min(src.len());
            buf.extend(src[a.min(end)..end].iter().copied().filter(|v| v.is_finite()));
            f(&mut buf, b - a)
        })
        .collect()
}
#[allow(clippy::ptr_arg)] // the shape `reduce` calls
fn mean(v: &mut Vec<f64>, _: usize) -> f64 {
    if v.is_empty() { f64::NAN } else { v.iter().sum::<f64>() / v.len() as f64 }
}
/// Most of a step has to be believable for the step to count: a misreading
/// counter mixes good values with spikes, a dead one gives nothing else.
fn wheel(v: &mut Vec<f64>, total: usize) -> f64 {
    v.retain(|x| (0.0..MAX_WHEEL_RPM).contains(x));
    if v.len() * 2 < total { f64::NAN } else { median(v) }
}

impl Grid {
    pub fn new(c: &Channels) -> Self {
        let len = c.time.len();
        let mut g = Grid::default();
        if len < 2 {
            return g;
        }
        let mut cuts = Vec::new();
        let (mut from, mut sum, mut broke) = (0, 0.0, false);
        for i in 1..len {
            let step = c.time[i] - c.time[i - 1];
            if step > 0.0 && step <= MAX_GAP_S {
                sum += step;
            } else if step != 0.0 {
                // A clock that jumps, either way, is a dropout.
                broke = true;
            }
            if sum >= DT - 1e-9 || i + 1 == len {
                cuts.push((from, i + 1));
                g.h.push(sum);
                g.fresh.push(broke);
                (from, sum, broke) = (i + 1, 0.0, false);
            }
        }
        g.n = cuts.len();
        g.rpm = reduce(&c.rpm, &cuts, |v, _| median(v));
        g.gearbox = reduce(&c.gearbox, &cuts, |v, _| median(v));
        for (dst, src) in g.wheels.iter_mut().zip(&c.wheels) {
            *dst = (!src.is_empty()).then(|| reduce(src, &cuts, wheel));
        }
        g.acc = c.acc.iter().filter(|a| !a.is_empty()).map(|a| reduce(a, &cuts, mean)).collect();
        g.yaw = reduce(&c.yaw, &cuts, mean);
        for (dst, src) in g.tilt.iter_mut().zip(&c.tilt) {
            *dst = reduce(src, &cuts, mean);
        }
        g.acc_xy = c.acc_xy;
        for (dst, src) in g.dampers.iter_mut().zip(&c.dampers) {
            *dst = despike(&reduce(src, &cuts, |v, _| median(v)), 2);
        }
        g.throttle = reduce(&c.throttle, &cuts, |v, _| median(v));
        g.gps = reduce(&c.gps, &cuts, |v, _| v.last().copied().unwrap_or(f64::NAN));
        let unit = gps_unit(c);
        g.gps.iter_mut().for_each(|v| *v *= unit);
        g.fix = reduce(&c.gps_fix, &cuts, |v, _| median(v)).iter().map(|f| *f >= 1.0).collect();
        g
    }
    pub fn at(v: &[f64], i: usize) -> f64 {
        v.get(i).copied().unwrap_or(f64::NAN)
    }
}

/// The competition logger labels its GPS speed km/h and writes miles per hour.
/// The positions beside it say how fast the car really went.
fn gps_unit(c: &Channels) -> f64 {
    const MPH: f64 = 1.609_344;
    let n = c.time.len().min(c.lat.len()).min(c.lon.len()).min(c.gps.len());
    let mut at: Option<usize> = None;
    let mut r = Vec::new();
    for i in 0..n {
        if c.lat[i] == 0.0 || c.lon[i] == 0.0 || !c.lat[i].is_finite() || !c.lon[i].is_finite() || c.gps_fix.get(i).is_some_and(|f| *f < 1.0) {
            at = None;
            continue;
        }
        let Some(j) = at else {
            at = Some(i);
            continue;
        };
        let dt = c.time[i] - c.time[j];
        // One second is one reading or more on every receiver used so far.
        if dt >= 1.0 {
            let north = (c.lat[i] - c.lat[j]) * 111_195.0;
            let east = (c.lon[i] - c.lon[j]) * 111_195.0 * c.lat[i].to_radians().cos();
            let (v, said) = (north.hypot(east) / dt * 3.6, (c.gps[i] + c.gps[j]) / 2.0);
            if dt < 1.5 && said > 8.0 && v > 8.0 && v < 160.0 {
                r.push(v / said);
            }
            at = Some(i);
        }
    }
    if r.len() < 8 {
        return 1.0;
    }
    if (1.35..1.9).contains(&median(&mut r)) { MPH } else { 1.0 }
}

/// Running mean over `2 r + 1` steps, ignoring gaps.
pub fn smooth(v: &[f64], r: usize) -> Vec<f64> {
    let n = v.len();
    let (mut s, mut k) = (vec![0.0; n + 1], vec![0.0; n + 1]);
    for i in 0..n {
        let ok = v[i].is_finite();
        s[i + 1] = s[i] + if ok { v[i] } else { 0.0 };
        k[i + 1] = k[i] + f64::from(u8::from(ok));
    }
    (0..n)
        .map(|i| {
            let (a, b) = (i.saturating_sub(r), (i + r + 1).min(n));
            let c = k[b] - k[a];
            if c > 0.0 { (s[b] - s[a]) / c } else { f64::NAN }
        })
        .collect()
}

/// Running median, which drops single spikes and keeps edges.
pub fn despike(v: &[f64], r: usize) -> Vec<f64> {
    let mut buf = Vec::with_capacity(2 * r + 1);
    (0..v.len())
        .map(|i| {
            if !v[i].is_finite() {
                return f64::NAN;
            }
            buf.clear();
            buf.extend(v[i.saturating_sub(r)..(i + r + 1).min(v.len())].iter().copied().filter(|x| x.is_finite()));
            median(&mut buf)
        })
        .collect()
}

pub fn median_of(mut v: Vec<f64>) -> Option<f64> {
    v.retain(|x| x.is_finite());
    (!v.is_empty()).then(|| median(&mut v))
}
