//! How many times a run loaded the car, and how hard.
//!
//! The team's force calculator checks each part for fatigue in five cases:
//! braking, turning, traction, and braking or power while turning. This counts
//! the times a run did each one and how many g it peaked at, so that a part's
//! life can be worked out from what the car actually did. Anti-roll bars are
//! counted from the dampers instead: a bar twists by left minus right.

use crate::grid::{smooth, Grid};
use serde::Serialize;

/// Counts per 0.1 g of peak: `turn_left[12]` is the left turns that peaked at 1.2-1.3 g.
const BIN_G: f64 = 0.1;
/// Harder than this is a kerb or a bad sample, not grip.
const MAX_G: f64 = 3.0;
const ON_G: f64 = 0.4;
const POWER_ON_G: f64 = 0.25;
/// Enough sideways to call braking or power "while turning".
const BOTH_G: f64 = 0.4;
/// Damper movement smaller than this is noise.
const TWIST_MM: f64 = 1.0;
/// Below this the car is being moved about the paddock.
const DRIVING_MS: f64 = 3.0;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loads {
    pub braking: Vec<u32>,
    pub brake_turn: Vec<u32>,
    pub turn_left: Vec<u32>,
    pub turn_right: Vec<u32>,
    pub power: Vec<u32>,
    pub power_turn: Vec<u32>,
    /// Metres driven at each 0.1 g sideways, for parts that turn with the wheel.
    pub across_m: Vec<f64>,
    /// Rainflow cycles of left minus right damper travel, per 1 mm of range.
    /// `None` when a damper on that axle did not work.
    pub roll_front: Option<Vec<f64>>,
    pub roll_rear: Option<Vec<f64>>,
    /// Left minus right damper travel per g sideways, front and rear, in mm. A
    /// connected bar makes it smaller, so it tells one day's bars from another's.
    pub roll_per_g: [Option<f64>; 2],
}

fn add<T: Default + Clone + std::ops::AddAssign>(v: &mut Vec<T>, bin: usize, by: T) {
    if v.len() <= bin {
        v.resize(bin + 1, T::default());
    }
    v[bin] += by;
}
fn bin(g: f64) -> usize {
    (g.min(MAX_G) / BIN_G + 1e-9) as usize
}

/// Each time `s` rises past `on` and falls to half its peak: from, to, peak.
fn events(s: &[f64], on: f64) -> Vec<(usize, usize, f64)> {
    let (mut out, mut from, mut peak, mut low) = (Vec::new(), None, 0.0, 0.0);
    for (i, &x) in s.iter().enumerate() {
        match from {
            None => {
                low = f64::min(low, x);
                // Easing off and going back on is a new one only from well below.
                if x > on && x > low + on / 2.0 {
                    (from, peak) = (Some(i), x);
                }
            }
            Some(a) => {
                peak = f64::max(peak, x);
                if x < peak / 2.0 || i + 1 == s.len() {
                    out.push((a, i, peak));
                    (from, low) = (None, x);
                }
            }
        }
    }
    out
}

/// ASTM E1049 rainflow: ranges and how many of each, in halves.
pub fn rainflow(v: &[f64], least: f64) -> Vec<(f64, f64)> {
    // Turning points, ignoring wiggles smaller than `least`.
    let mut t: Vec<f64> = Vec::new();
    for &x in v.iter().filter(|x| x.is_finite()) {
        match t.len() {
            0 => t.push(x),
            1 => {
                if (x - t[0]).abs() >= least {
                    t.push(x);
                }
            }
            n => {
                let up = t[n - 1] > t[n - 2];
                if (x > t[n - 1]) == up && x != t[n - 1] {
                    t[n - 1] = x;
                } else if (x - t[n - 1]).abs() >= least {
                    t.push(x);
                }
            }
        }
    }
    let (mut out, mut s): (Vec<(f64, f64)>, Vec<f64>) = (Vec::new(), Vec::new());
    for x in t {
        s.push(x);
        while s.len() >= 3 {
            let n = s.len();
            let (new, old) = ((s[n - 1] - s[n - 2]).abs(), (s[n - 2] - s[n - 3]).abs());
            if new < old {
                break;
            }
            if n == 3 {
                out.push((old, 0.5));
                s.remove(0);
            } else {
                out.push((old, 1.0));
                s.drain(n - 3..n - 1);
            }
        }
    }
    out.extend(s.windows(2).map(|w| ((w[1] - w[0]).abs(), 0.5)));
    out
}

fn twist(g: &Grid, l: usize, r: usize, driving: &[bool]) -> Option<Vec<f64>> {
    let (l, r) = (&g.dampers[l], &g.dampers[r]);
    if l.len() < g.n || r.len() < g.n {
        return None;
    }
    let works = |d: &[f64]| {
        let mut v: Vec<f64> = d.iter().zip(driving).filter(|(x, on)| **on && x.is_finite()).map(|(x, _)| *x).collect();
        v.sort_by(f64::total_cmp);
        v.len() > 100 && v[v.len() * 95 / 100] - v[v.len() * 5 / 100] > 1.5 && v[v.len() * 99 / 100] - v[v.len() / 100] < 80.0
    };
    if !works(l) || !works(r) {
        return None;
    }
    let d: Vec<f64> = (0..g.n).filter(|i| driving[*i]).map(|i| l[i] - r[i]).collect();
    let mut out = Vec::new();
    for (range, k) in rainflow(&d, TWIST_MM) {
        add(&mut out, range.min(80.0) as usize, k);
    }
    Some(out)
}

/// Slope of damper difference on sideways g, once the logger's delay between
/// the two is taken out. `None` when they do not move together.
fn per_g(g: &Grid, l: usize, r: usize, lat: &[f64], driving: &[bool]) -> Option<f64> {
    let d = smooth(&(0..g.n).map(|i| g.dampers[l][i] - g.dampers[r][i]).collect::<Vec<_>>(), 2);
    let fit = |late: isize| {
        let (mut n, mut x, mut y, mut xx, mut yy, mut xy) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        for i in (0..g.n).filter(|i| driving[*i]) {
            let Some(j) = i.checked_add_signed(late).filter(|j| *j < g.n) else { continue };
            let (a, b) = (lat[i], d[j]);
            if b.is_finite() {
                n += 1.0;
                x += a;
                y += b;
                xx += a * a;
                yy += b * b;
                xy += a * b;
            }
        }
        let (vx, vy, c) = (xx - x * x / n, yy - y * y / n, xy - x * y / n);
        // Straight-line driving has no slope to read.
        (n > 400.0 && vx / n > 0.04).then(|| (c / (vx * vy).sqrt(), c / vx))
    };
    let best = (-40..=40).filter_map(fit).max_by(|a, b| a.0.abs().total_cmp(&b.0.abs()))?;
    (best.0.abs() > 0.8).then_some(best.1.abs())
}

/// `long` and `lat` in g, forward and left positive; `v` in m/s. `None` without
/// a working IMU or when the car was never driven.
pub fn count(g: &Grid, long: Option<&Vec<f64>>, lat: Option<&Vec<f64>>, v: &[f64], still: &[bool]) -> Option<Loads> {
    let (long, lat) = (long?, lat?);
    let driving: Vec<bool> = (0..g.n).map(|i| v[i] > DRIVING_MS && !still[i]).collect();
    if driving.iter().filter(|d| **d).count() < 100 {
        return None;
    }
    let clean = |s: &[f64]| smooth(&s.iter().zip(&driving).map(|(x, on)| if *on && x.abs() < MAX_G { *x } else { 0.0 }).collect::<Vec<_>>(), 2);
    let (x, y) = (clean(long), clean(lat));
    let part = |s: &[f64], sign: f64| s.iter().map(|a| (a * sign).max(0.0)).collect::<Vec<_>>();
    let mut out = Loads::default();
    for (_, _, p) in events(&part(&y, 1.0), ON_G) {
        add(&mut out.turn_left, bin(p), 1);
    }
    for (_, _, p) in events(&part(&y, -1.0), ON_G) {
        add(&mut out.turn_right, bin(p), 1);
    }
    for (sign, on, alone, turning) in [(-1.0, ON_G, &mut out.braking, &mut out.brake_turn), (1.0, POWER_ON_G, &mut out.power, &mut out.power_turn)] {
        for (a, b, p) in events(&part(&x, sign), on) {
            // The worst moment of it, both directions together.
            let k = (a..=b).max_by(|i, j| x[*i].hypot(y[*i]).total_cmp(&x[*j].hypot(y[*j]))).unwrap_or(a);
            if y[k].abs() >= BOTH_G { add(turning, bin(x[k].hypot(y[k])), 1) } else { add(alone, bin(p), 1) }
        }
    }
    for i in (0..g.n).filter(|i| driving[*i]) {
        add(&mut out.across_m, bin(y[i].abs()), v[i] * g.h[i]);
    }
    out.across_m.iter_mut().for_each(|m| *m = m.round());
    out.roll_front = twist(g, 0, 1, &driving);
    out.roll_rear = twist(g, 2, 3, &driving);
    out.roll_per_g = [out.roll_front.as_ref().and_then(|_| per_g(g, 0, 1, &y, &driving)), out.roll_rear.as_ref().and_then(|_| per_g(g, 2, 3, &y, &driving))];
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rainflow_matches_the_standards_example() {
        // ASTM E1049-85, figure 6.
        let mut r = rainflow(&[-2.0, 1.0, -3.0, 5.0, -1.0, 3.0, -4.0, 4.0, -2.0], 0.1);
        r.sort_by(|a, b| a.0.total_cmp(&b.0));
        assert_eq!(r, vec![(3.0, 0.5), (4.0, 0.5), (4.0, 1.0), (6.0, 0.5), (8.0, 0.5), (8.0, 0.5), (9.0, 0.5)]);
    }
    #[test]
    fn a_lap_is_counted_by_what_the_car_did() {
        let n = 2000;
        let g = Grid { n, h: vec![0.05; n], ..Default::default() };
        let (mut long, mut lat) = (vec![0.0; n], vec![0.0; n]);
        long[100..130].fill(-1.25);
        lat[200..260].fill(1.55);
        lat[300..360].fill(-1.05);
        long[500..530].fill(-0.9);
        lat[500..560].fill(0.95);
        long[700..760].fill(0.55);
        // One corner with the wheel eased a little is still one corner.
        lat[900..960].fill(1.35);
        lat[920..925].fill(1.0);
        let l = count(&g, Some(&long), Some(&lat), &vec![15.0; n], &vec![false; n]).unwrap();
        let at = |v: &Vec<u32>| v.iter().enumerate().filter(|x| *x.1 > 0).map(|x| (x.0, *x.1)).collect::<Vec<_>>();
        assert_eq!(at(&l.braking), [(12, 1)]);
        assert_eq!(at(&l.turn_left), [(9, 1), (13, 1), (15, 1)]);
        assert_eq!(at(&l.turn_right), [(10, 1)]);
        assert_eq!(at(&l.brake_turn), [(13, 1)]);
        assert_eq!(at(&l.power), [(5, 1)]);
        assert!(l.power_turn.is_empty() && l.roll_front.is_none());
        assert!((l.across_m.iter().sum::<f64>() - 1500.0).abs() < 5.0);
    }
    #[test]
    fn roll_per_g_is_read_through_the_loggers_delay() {
        let n = 2000;
        let lat: Vec<f64> = (0..n).map(|i| 1.2 * (i as f64 * 0.05).sin()).collect();
        // 9 mm per g, 0.4 s late, half on each side; the front is wired the wrong way round.
        let d = |k: f64| (0..n).map(|i| k * 1.2 * ((i as f64 - 8.0) * 0.05).sin()).collect::<Vec<_>>();
        let g = Grid { n, h: vec![0.05; n], dampers: [d(-4.5), d(4.5), d(5.0), d(-5.0)], ..Default::default() };
        let l = count(&g, Some(&vec![0.0; n]), Some(&lat), &vec![15.0; n], &vec![false; n]).unwrap();
        assert!((l.roll_per_g[0].unwrap() - 9.0).abs() < 0.3 && (l.roll_per_g[1].unwrap() - 10.0).abs() < 0.3, "{:?}", l.roll_per_g);
        let bins = l.roll_front.unwrap();
        assert!((bins[20..].iter().sum::<f64>() - 16.0).abs() < 2.0, "{bins:?}");
    }
    #[test]
    fn a_parked_car_loads_nothing() {
        let g = Grid { n: 500, h: vec![0.05; 500], ..Default::default() };
        assert_eq!(count(&g, Some(&vec![1.0; 500]), Some(&vec![1.0; 500]), &vec![0.0; 500], &vec![false; 500]), None);
    }
}
