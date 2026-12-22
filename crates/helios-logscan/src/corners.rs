//! What each corner of the car did, in a form any setup can be checked against.
//!
//! Load transfer follows from g, speed, mass and stiffness, and stiffness
//! changes with every spring and blade. So the log is boiled down to what does
//! not depend on the setup: how long the car spent at each g and speed, how
//! far each damper moved per g, and how fast the body rolled by the gyro.

use crate::grid::smooth;
use crate::speed::Trace;
use serde::Serialize;
use std::collections::BTreeMap;

const CELL_G: f64 = 0.1;
const MAX_G: f64 = 3.0;
const MOVING_MS: f64 = 4.0;
/// How far apart the logger may put the accelerometer and the dampers or gyro.
const MAX_LATE: isize = 40;
/// A slope from less driving than this is luck.
const MIN_STEPS: usize = 400;

/// Damper movement in mm for each g to the left, g forward, and (20 m/s)² of
/// speed. Positive is the damper pushed in.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pot {
    pub lat: f64,
    pub long: f64,
    pub aero: f64,
    /// Share of the damper's slow movement the three explain, 0-1.
    pub fits: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GyroRoll {
    /// Degrees the body rolls per g sideways.
    pub per_g: f64,
    pub fits: f64,
}

/// How the dampers were logged against the rest of the run.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Align {
    /// 20 Hz steps they run behind the accelerometer.
    pub late: isize,
    /// 1 when pushed in reads higher, -1 when it reads lower.
    pub sign: f64,
    pub front_swapped: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Corners {
    /// `[tenths of g left, tenths of g forward, seconds, mean m²/s²]`.
    pub time: Vec<[f64; 4]>,
    /// FL, FR, RL, RR. `None` when a damper did not work.
    pub pots: Option<[Pot; 4]>,
    /// The front pair is wired the wrong way round; `pots` has it put right.
    pub front_swapped: bool,
    pub gyro: Option<GyroRoll>,
    /// Seconds of driving the slopes rest on.
    pub fit_s: f64,
    #[serde(skip)]
    pub align: Option<Align>,
}

/// Least squares by the normal equations. `None` when the columns say the same.
fn solve<const N: usize>(rows: impl Iterator<Item = ([f64; N], f64)>) -> Option<([f64; N], f64)> {
    let (mut a, mut b) = ([[0.0f64; N]; N], [0.0f64; N]);
    let (mut yy, mut y1, mut n) = (0.0f64, 0.0f64, 0.0f64);
    for (x, y) in rows {
        for i in 0..N {
            for j in 0..N {
                a[i][j] += x[i] * x[j];
            }
            b[i] += x[i] * y;
        }
        (yy, y1, n) = (yy + y * y, y1 + y, n + 1.0);
    }
    let (m, rhs) = (a, b);
    for i in 0..N {
        let p = (i..N).max_by(|p, q| a[*p][i].abs().total_cmp(&a[*q][i].abs()))?;
        a.swap(i, p);
        b.swap(i, p);
        if a[i][i].abs() < 1e-9 * n.max(1.0) {
            return None;
        }
        for r in i + 1..N {
            let k = a[r][i] / a[i][i];
            let top = a[i];
            a[r].iter_mut().zip(top).skip(i).for_each(|(v, t)| *v -= k * t);
            b[r] -= k * b[i];
        }
    }
    let mut x = [0.0; N];
    for i in (0..N).rev() {
        x[i] = (b[i] - (i + 1..N).map(|c| a[i][c] * x[c]).sum::<f64>()) / a[i][i];
    }
    let quad: f64 = (0..N).map(|i| x[i] * (0..N).map(|j| m[i][j] * x[j]).sum::<f64>()).sum();
    let left = yy - 2.0 * (0..N).map(|i| x[i] * rhs[i]).sum::<f64>() + quad;
    let var = yy - y1 * y1 / n;
    Some((x, if var > 0.0 { (1.0 - left / var).clamp(0.0, 1.0) } else { 0.0 }))
}

/// The gyro and the accelerometer share a logger, so hardly any delay.
const GYRO_LATE: isize = 3;

/// How many steps `b` runs behind `a`, and how closely they follow each other.
fn late(a: &[f64], b: &[f64], idx: &[usize]) -> (isize, f64) {
    let at = |e: isize| {
        let (mut n, mut x, mut y, mut xx, mut yy, mut xy) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        for &i in idx {
            let (p, q) = (a[i], b[i.wrapping_add_signed(e)]);
            if p.is_finite() && q.is_finite() {
                (n, x, y, xx, yy, xy) = (n + 1.0, x + p, y + q, xx + p * p, yy + q * q, xy + p * q);
            }
        }
        let d = ((xx - x * x / n) * (yy - y * y / n)).sqrt();
        if d > 0.0 { (xy - x * y / n) / d } else { 0.0 }
    };
    (-MAX_LATE..=MAX_LATE).map(|e| (e, at(e))).max_by(|p, q| p.1.abs().total_cmp(&q.1.abs())).unwrap_or((0, 0.0))
}

/// Change a second, over a short span so that noise does not swamp it.
fn rate(v: &[f64], dt: f64) -> Vec<f64> {
    const SPAN: usize = 4;
    (0..v.len()).map(|i| {
        let (a, b) = (i.saturating_sub(SPAN), (i + SPAN).min(v.len() - 1));
        (v[b] - v[a]) / ((b - a) as f64 * dt)
    }).collect()
}

pub fn of(t: &Trace) -> Option<Corners> {
    let n = t.h.len();
    let moving = |i: usize| t.v[i] > MOVING_MS && !t.still[i] && t.lat[i].abs() < MAX_G && t.long[i].abs() < MAX_G;
    if (0..n).filter(|i| moving(*i)).count() < 100 {
        return None;
    }
    let mut out = Corners::default();
    let (lat, long) = (smooth(&t.lat, 2), smooth(&t.long, 2));
    let mut cells: BTreeMap<(i32, i32), (f64, f64)> = BTreeMap::new();
    for i in (0..n).filter(|i| moving(*i)) {
        let c = cells.entry(((lat[i] / CELL_G).round() as i32, (long[i] / CELL_G).round() as i32)).or_default();
        c.0 += t.h[i];
        c.1 += t.h[i] * t.v[i] * t.v[i];
    }
    out.time = cells.into_iter().filter(|(_, c)| c.0 > 0.0).map(|((a, b), (s, v))| [f64::from(a), f64::from(b), (s * 100.0).round() / 100.0, (v / s).round()]).collect();

    // Half a second at a time: springs and bars, not dampers and bumps.
    let slow = |v: &[f64]| smooth(v, 5);
    let v2: Vec<f64> = t.v.iter().map(|v| v * v / 400.0).collect();
    let (x, y, v2) = (slow(&t.long), slow(&t.lat), slow(&v2));
    let edge = MAX_LATE.unsigned_abs() + 1;
    let idx: Vec<usize> = (edge..n.saturating_sub(edge)).filter(|i| moving(*i)).collect();
    if idx.len() < MIN_STEPS {
        return Some(out);
    }
    out.fit_s = idx.iter().map(|i| t.h[*i]).sum::<f64>().round();
    if t.dampers.iter().all(|d| d.len() == n) {
        let d: Vec<Vec<f64>> = t.dampers.iter().map(|d| slow(d)).collect();
        let rear: Vec<f64> = (0..n).map(|i| d[2][i] - d[3][i]).collect();
        let (e, follows) = late(&y, &rear, &idx);
        let mut p = [Pot::default(); 4];
        let ok = follows.abs() > 0.6 && (0..4).all(|k| {
            let rows = idx.iter().map(|&i| ([y[i], x[i], v2[i], 1.0], d[k][i.wrapping_add_signed(e)])).filter(|r| r.1.is_finite());
            solve(rows).map(|(c, fits)| p[k] = Pot { lat: c[0], long: c[1], aero: c[2], fits }).is_some()
        });
        if ok && p.iter().all(|p| p.fits > 0.4) {
            // Turning left pushes the right rear in; that sets which way is in.
            let sign = if p[3].lat - p[2].lat > 0.0 { 1.0 } else { -1.0 };
            p.iter_mut().for_each(|q| (q.lat, q.long, q.aero) = (q.lat * sign, q.long * sign, q.aero * sign));
            if p[1].lat < p[0].lat {
                p.swap(0, 1);
                out.front_swapped = true;
            }
            out.pots = Some(p);
            out.align = Some(Align { late: e, sign, front_swapped: out.front_swapped });
        }
    }
    // The gyro that follows cornering is the roll one, whichever the logger calls it.
    if t.yaw.len() == n && t.tilt.iter().all(|g| g.len() == n) && n > 2 * edge {
        let turn = rate(&y, 0.05);
        let yaw = slow(&t.yaw);
        // A gyro not quite level also feels some of the turning itself.
        let fit = |g: &[f64], e: isize| solve(idx.iter().map(|&i| ([turn[i], yaw[i], 1.0], g[i.wrapping_add_signed(e)])).filter(|r| r.1.is_finite() && r.0.iter().all(|v| v.is_finite())));
        let axis = t.tilt.iter().map(|g| slow(g)).max_by(|a, b| late(&turn, a, &idx).1.abs().total_cmp(&late(&turn, b, &idx).1.abs()));
        let best = axis.and_then(|g| (-GYRO_LATE..=GYRO_LATE).filter_map(|e| fit(&g, e)).max_by(|a, b| a.1.total_cmp(&b.1)));
        out.gyro = best.filter(|r| r.1 > 0.25).map(|(c, fits)| GyroRoll { per_g: c[0].abs(), fits });
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A car that weaves, speeds up and slows down, with known movement per g.
    fn weave(swap: bool) -> Trace {
        let n = 4000;
        let s = |i: f64, w: f64| (i * 0.05 * w).sin();
        let lat = |i: f64| 0.7 * s(i, 1.3) + 0.5 * s(i, 0.45) + 0.2 * s(i, 2.3);
        let long = |i: f64| 0.7 * s(i, 0.37);
        let v = |i: f64| 15.0 + 5.0 * s(i, 0.11);
        // 0.4 s behind the accelerometer, pushed in is negative.
        let pot = move |a: f64, b: f64, c: f64| (0..n).map(|i| { let i = i as f64 - 8.0; -(a * lat(i) + b * long(i) + c * v(i) * v(i) / 400.0) + 30.0 }).collect::<Vec<_>>();
        let (l, r) = (pot(-5.0, -3.0, 4.0), pot(5.0, -3.0, 4.0));
        let roll = (0..n).map(|i| { let i = i as f64; -0.7 * (lat(i + 0.5) - lat(i - 0.5)) / 0.05 + 0.03 * 60.0 * lat(i) }).collect();
        Trace {
            h: vec![0.05; n],
            v: (0..n).map(|i| v(i as f64)).collect(),
            long: (0..n).map(|i| long(i as f64)).collect(),
            lat: (0..n).map(|i| lat(i as f64)).collect(),
            still: vec![false; n],
            yaw: (0..n).map(|i| 60.0 * lat(i as f64)).collect(),
            tilt: [vec![0.0; n], roll],
            dampers: if swap { [r, l, pot(-6.0, 4.0, 5.0), pot(6.0, 4.0, 5.0)] } else { [l, r, pot(-6.0, 4.0, 5.0), pot(6.0, 4.0, 5.0)] },
        }
    }
    #[test]
    fn damper_and_gyro_slopes_are_read_through_delay_sign_and_swapped_wires() {
        for swap in [false, true] {
            let c = of(&weave(swap)).unwrap();
            assert_eq!(c.front_swapped, swap);
            let p = c.pots.unwrap();
            for (q, want) in p.iter().zip([[-5.0, -3.0, 4.0], [5.0, -3.0, 4.0], [-6.0, 4.0, 5.0], [6.0, 4.0, 5.0]]) {
                assert!((q.lat - want[0]).abs() < 0.15 && (q.long - want[1]).abs() < 0.15 && (q.aero - want[2]).abs() < 0.15 && q.fits > 0.98, "{q:?}");
            }
            assert!((c.gyro.unwrap().per_g - 0.7).abs() < 0.06, "{:?}", c.gyro);
        }
    }
    #[test]
    fn time_at_each_g_adds_up_to_the_driving() {
        let c = of(&weave(false)).unwrap();
        assert!((c.time.iter().map(|t| t[2]).sum::<f64>() - 200.0).abs() < 1.0);
        assert!(c.time.iter().all(|t| t[0].abs() <= 14.0 && t[1].abs() <= 7.0 && (90.0..410.0).contains(&t[3])));
    }
    #[test]
    fn dead_dampers_and_a_parked_car_say_nothing() {
        let mut t = weave(false);
        t.dampers[2] = vec![4.0; 4000];
        t.dampers[3] = vec![4.0; 4000];
        assert!(of(&t).unwrap().pots.is_none());
        t.still = vec![true; 4000];
        assert!(of(&t).is_none());
    }
}
