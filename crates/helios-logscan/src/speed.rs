//! One true ground speed out of every sensor that has an opinion.
//!
//! No single channel is the car's speed. GPS is right but comes once a second,
//! a second late, and sometimes not at all. A wheel is right until it locks or
//! spins, and its counter misreads. The gearbox is a driven wheel with a
//! calibration that changes with the sprockets, and invents speed at idle.
//! Accelerometers never drop out but drift.
//!
//! So the car itself is modelled: speed carried forward by the accelerometer,
//! pulled toward each sensor by how far that sensor can be trusted, run
//! forward and then backward over the whole log so a gap is bridged from both
//! ends. Readings that do not fit the rest are weighted out and the estimate is
//! made again, until what is left agrees. What was weighted out, and what the
//! car was doing then, is how a lock-up is told from a bad sensor.

use crate::loads::{self, Loads};
use crate::grid::{despike, median_of, smooth, Grid, DT};
use serde::Serialize;
use std::collections::BTreeMap;

const G: f64 = 9.81;
const KMH: f64 = 3.6;
const ENGINE_ON_RPM: f64 = 500.0;
pub const MAX_KMH: f64 = 140.0;
/// Centre of one tire to the other, across the car.
const TRACK_M: f64 = 1.2;
/// A 16 in slick, loaded. Used only when nothing in the test day says better.
const WHEEL_M_PER_TURN: f64 = 1.25;

/// Above any gear's road speed per 1000 rpm (driving sits near 7-8).
const MAX_KMH_PER_KRPM: f64 = 14.0;
/// Below this any rpm is believable (clutch slipping, first gear).
const CREEP_KMH: f64 = 8.0;
/// Clutch in at speed: rpm falls to idle while the car rolls on.
const COAST_STEP_KMH: f64 = 2.0;

/// Yaw rate this steady for this long is a car standing still, engine running
/// or not. Creeping gives 0.12 and up, driving 0.5 and up.
const STILL_YAW: f64 = 0.10;
const STILL_ACC_G: f64 = 0.07;
const STILL_STEPS: usize = 30;

/// How long a sensor's error lasts: readings within it are one opinion, not twenty.
const ERROR_S: f64 = 1.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Gps,
    WheelFl,
    WheelFr,
    WheelRl,
    WheelRr,
    Gearbox,
}
pub const WHEELS: [Source; 4] = [Source::WheelFl, Source::WheelFr, Source::WheelRl, Source::WheelRr];
impl Source {
    fn driven(self) -> bool {
        matches!(self, Source::WheelRl | Source::WheelRr | Source::Gearbox)
    }
    /// Yaw makes the outer wheels cover more ground than the car's middle.
    fn side(self) -> f64 {
        match self {
            Source::WheelFl | Source::WheelRl => -1.0,
            Source::WheelFr | Source::WheelRr => 1.0,
            _ => 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Health {
    Good,
    /// Usable, with stretches that had to be thrown out.
    Noisy,
    /// Never reads anything, though the car moved.
    Dead,
    /// Moves, but not with the car.
    Wrong,
    /// Holds an old value.
    Frozen,
    /// The car did not move enough to tell.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceReport {
    pub source: Source,
    pub health: Health,
    /// Share of the moving time it was believed, 0-1.
    pub used: f64,
    /// Metres of the distance that rest on it.
    pub distance_m: f64,
    /// Metres per turn for a wheel, km/h per logged unit for the gearbox.
    pub scale: Option<f64>,
    /// Whether this run's own GPS gave the scale.
    pub calibrated: bool,
    /// How many times this wheel locked, or came near it, under braking.
    pub lockups: usize,
}

/// What a test day says about the sensors, for its runs that cannot tell.
pub type DayScales = BTreeMap<Source, DayScale>;
#[derive(Debug, Clone, Copy)]
pub struct DayScale {
    /// `None` when no run that day had GPS to measure it by.
    pub scale: Option<f64>,
    pub follows: bool,
    /// Whether GPS gave the scale, not cornering.
    pub gps: bool,
}

#[derive(Debug, Clone, Copy)]
struct Fit {
    scale: f64,
    pairs: usize,
    follows: bool,
}
struct Channel {
    source: Source,
    /// Logged value to m/s at the car's middle, before scale: `raw * unit * scale + shift`.
    raw: Vec<f64>,
    unit: f64,
    shift: Vec<f64>,
    fit: Option<Fit>,
    /// The same from cornering, for a run without GPS.
    corner: Option<Fit>,
    nominal: f64,
    /// Without GPS: whether it moves with the car, and on how many moments that rests.
    vote: Option<(bool, usize)>,
    /// Whether the channel ever read anything.
    alive: bool,
}
impl Channel {
    fn speed(&self, scale: f64) -> Vec<f64> {
        self.raw.iter().zip(&self.shift).map(|(r, s)| if *r > 0.0 { (r * self.unit * scale + s).max(0.0) } else { *r * 0.0 }).collect()
    }
}
#[derive(Debug, Clone, Copy)]
struct Seen {
    at: usize,
    v: f64,
    /// Worked out from cornering, not received.
    corner: bool,
}
impl Seen {
    fn sd(&self) -> f64 {
        if self.corner { 0.5 + 0.18 * self.v } else { gps_sd(self.v) }
    }
}

/// A run after its own evidence is read, before the day's is added.
pub struct Prepared {
    grid: Grid,
    channels: Vec<Channel>,
    /// GPS readings, moved back to when they were true.
    gps: Vec<Seen>,
    /// Speed from cornering, used when GPS gave next to nothing.
    corners: Vec<Seen>,
    /// Sideways g, left positive.
    lat: Option<Vec<f64>>,
    gps_health: Option<Health>,
    /// Steps GPS lagged behind the wheels.
    delay: usize,
    long: Option<Vec<f64>>,
    /// The channel `long` was found by.
    lead: Option<Source>,
    still: Vec<bool>,
    yaw: Vec<f64>,
}

#[derive(Debug, Default, Clone)]
pub struct Trace {
    pub h: Vec<f64>,
    /// m/s.
    pub v: Vec<f64>,
    /// g, forward and left positive.
    pub long: Vec<f64>,
    pub lat: Vec<f64>,
    pub still: Vec<bool>,
    /// Degrees a second.
    pub yaw: Vec<f64>,
    pub tilt: [Vec<f64>; 2],
    /// FL, FR, RL, RR in mm.
    pub dampers: [Vec<f64>; 4],
}

#[derive(Debug, Clone, Default)]
pub struct Estimate {
    /// km/h on the grid.
    pub kmh: Vec<f64>,
    pub h: Vec<f64>,
    pub sources: Vec<SourceReport>,
    /// Distance no sensor covered, carried by the accelerometer alone.
    pub bridged_m: f64,
    pub uncertainty_m: f64,
    pub lockups: usize,
    pub lockup_s: f64,
    pub wheelspin_s: f64,
    pub slide_s: f64,
}

fn corr(p: &[(f64, f64)]) -> f64 {
    let n = p.len() as f64;
    let (mx, my) = (p.iter().map(|a| a.0).sum::<f64>() / n, p.iter().map(|a| a.1).sum::<f64>() / n);
    let (mut xy, mut xx, mut yy) = (0.0, 0.0, 0.0);
    for (x, y) in p {
        xy += (x - mx) * (y - my);
        xx += (x - mx) * (x - mx);
        yy += (y - my) * (y - my);
    }
    if xx > 0.0 && yy > 0.0 { xy / (xx * yy).sqrt() } else { 0.0 }
}

/// The readings GPS actually made: the log repeats each one until the next.
fn gps_readings(g: &Grid) -> (Vec<Seen>, Option<Health>) {
    let (mut out, mut last, mut since) = (Vec::new(), f64::NAN, 0usize);
    let (mut moving, mut stuck) = (0usize, 0usize);
    let mut any = false;
    let mut before = f64::NAN;
    for i in 0..g.n.min(g.gps.len()) {
        let (v, ok) = (g.gps[i], g.fix.get(i).copied().unwrap_or(false));
        if !ok || !v.is_finite() || !(0.0..=MAX_KMH).contains(&v) {
            last = f64::NAN;
            since = 0;
            continue;
        }
        any = true;
        since += 1;
        if v > 5.0 {
            moving += 1;
            // Real GPS speed changes every second; three the same is a held value.
            stuck += usize::from(since > 60);
        }
        if v != last {
            // The value on screen when a fix comes back may be from before it
            // went, and a flicker can put the old one back: neither is news.
            if v < 2.0 || (last.is_finite() && v != before) {
                out.push(Seen { at: i, v: v / KMH, corner: false });
            }
            before = v;
            (last, since) = (v, 0);
        } else if v < 2.0 && since >= 20 {
            out.push(Seen { at: i, v: v / KMH, corner: false });
            since = 0;
        }
    }
    let health = if !any || !g.gps.iter().any(|v| *v > 0.0) {
        (!g.gps.is_empty()).then_some(Health::Dead)
    } else if moving > 200 && stuck * 2 > moving {
        Some(Health::Frozen)
    } else if moving < 200 {
        Some(Health::Unknown)
    } else {
        Some(Health::Good)
    };
    if health == Some(Health::Frozen) || health == Some(Health::Dead) {
        out.clear();
    }
    (out, health)
}

/// How late GPS is, against the channel that follows it best.
fn gps_delay(seen: &[Seen], channels: &[Channel]) -> usize {
    const TYPICAL: usize = 8;
    let mut best = (0.85, TYPICAL);
    for c in channels {
        let v = smooth(&c.raw, 2);
        for d in 0..=40 {
            let p: Vec<(f64, f64)> = seen.iter().filter(|s| s.at >= d && s.v > 2.0).map(|s| (v[s.at - d], s.v)).filter(|p| p.0 > 0.0).collect();
            // A few spikes must not hide a good match: drop the worst fits first.
            if p.len() < 30 {
                continue;
            }
            let m = median_of(p.iter().map(|q| q.1 / q.0).collect()).unwrap_or(1.0);
            let p: Vec<_> = p.into_iter().filter(|q| (q.1 / q.0 / m - 1.0).abs() < 0.35).collect();
            if p.len() < 30 {
                continue;
            }
            let r = corr(&p);
            if r > best.0 {
                best = (r, d);
            }
        }
    }
    best.1
}

/// A channel's scale against GPS, from steady driving: under hard braking or
/// power a tire slips, and that is not its calibration.
fn fit(c: &Channel, seen: &[Seen], long: Option<&Vec<f64>>) -> Option<Fit> {
    let v = smooth(&c.raw, 2);
    let mut r = Vec::new();
    for s in seen {
        if s.v < 4.0 || long.is_some_and(|a| a[s.at].abs() > 0.25 * G) {
            continue;
        }
        let x = v[s.at] * c.unit;
        r.push(if x > 0.3 / c.nominal { (s.v - c.shift[s.at], x) } else { (0.0, 1.0) });
    }
    if r.len() < 20 {
        return None;
    }
    // The nominal scale picks out which readings are speed at all.
    let q = |p: &(f64, f64)| p.0 / p.1;
    let m = median_of(r.iter().map(q).filter(|k| (k / c.nominal - 1.0).abs() < 0.3).collect())?;
    let tight: Vec<_> = r.iter().filter(|p| (q(p) / m - 1.0).abs() < 0.12).collect();
    let (n, share) = (r.len(), tight.len() as f64 / r.len() as f64);
    // Total over total, not the middle ratio: a reading matched a moment too
    // early while speeding up is made good by one while slowing down.
    let scale = tight.iter().map(|p| p.0).sum::<f64>() / tight.iter().map(|p| p.1).sum::<f64>();
    Some(Fit { scale, pairs: n, follows: share >= 0.4 && (scale / c.nominal - 1.0).abs() < 0.25 })
}

/// Which accelerometer points along the car, by which one speed follows, and
/// how late it is. The names cannot be used: one logger calls them X and Y.
/// The channel that follows it best comes back too: with no GPS it is the one
/// to judge the others by, since a sensor stuck at a value has no acceleration.
fn along(g: &Grid, channels: &[Channel], seen: &[Seen], ask: impl Fn(Source) -> bool) -> (Option<Vec<f64>>, Option<usize>) {
    let axes: Vec<Vec<f64>> = g.acc.iter().map(|a| smooth(a, 8)).collect();
    // Correlation, axis, steps late, sign.
    let best_axis = |pairs: &[(usize, f64)]| {
        let mut best = (0.5, None);
        for (k, s) in axes.iter().enumerate() {
            for late in 0..=12 {
                let p: Vec<(f64, f64)> = pairs.iter().filter(|(i, _)| i + late < g.n).map(|(i, dv)| (s[i + late], *dv)).filter(|p| p.0.is_finite()).collect();
                let r = if p.len() < 60 { 0.0 } else { corr(&p) };
                if r.abs() > best.0 {
                    best = (r.abs(), Some((k, late, r.signum())));
                }
            }
        }
        best
    };
    // The driveline shows acceleration twenty times as finely as GPS does.
    let (mut best, mut lead) = ((0.5, None), None);
    for (c, ch) in channels.iter().enumerate().filter(|c| c.1.alive && ask(c.1.source)) {
        let v = smooth(&despike(&ch.speed(ch.nominal), 4), 3);
        let pairs: Vec<_> = (8..g.n.saturating_sub(8)).step_by(5).filter_map(|i| {
            let a = (v[i + 8] - v[i - 8]) / (16.0 * DT);
            (v[i - 8] > 4.0 && v[i + 8] > 4.0 && a.abs() < 1.6 * G && Grid::at(&g.rpm, i) > 2500.0).then_some((i, a))
        }).collect();
        if pairs.len() >= 100 {
            let b = best_axis(&pairs);
            if b.0 > best.0 {
                (best, lead) = (b, Some(c));
            }
        }
    }
    if best.1.is_none() {
        let pairs: Vec<_> = seen.windows(2).filter_map(|w| {
            let dt = (w[1].at - w[0].at) as f64 * DT;
            (dt > 0.6 && dt < 1.6 && w[0].v.min(w[1].v) > 3.0).then(|| ((w[0].at + w[1].at) / 2, (w[1].v - w[0].v) / dt))
        }).collect();
        best = best_axis(&pairs);
    }
    // Nothing to follow: go by the names, each logger's axes being known.
    let named = (g.acc.len() > 1).then_some(if g.acc_xy { (1, 6, 1.0) } else { (0, 6, 1.0) });
    let Some((k, late, sign)) = best.1.or(named) else { return (None, None) };
    let mut a: Vec<f64> = (0..g.n).map(|i| Grid::at(&g.acc[k], i + late)).map(|x| if x.is_finite() { x * G * sign } else { 0.0 }).collect();
    // Its zero is wherever it is mounted; what is left over drifts slowly and
    // the estimate follows that.
    let offset = median_of(a.iter().copied().filter(|x| *x != 0.0).collect()).unwrap_or(0.0);
    a.iter_mut().for_each(|x| *x = (*x - offset).clamp(-2.5 * G, 2.0 * G));
    (Some(a), lead)
}

/// Sideways g, left positive and zero in a straight line, on whichever axis
/// turns with the car.
fn across(g: &Grid, yaw: &[f64]) -> Option<Vec<f64>> {
    let turning = yaw.iter().filter(|r| r.abs() > 0.2).count();
    let (r, k) = g.acc.iter().take(2).enumerate().map(|(k, a)| {
        let s = smooth(a, 5);
        let p: Vec<(f64, f64)> = (0..g.n).filter(|i| s[*i].is_finite() && s[*i].abs() < 3.0).map(|i| (yaw[i], s[i])).collect();
        (if turning < 60 || p.len() < 60 { 0.0 } else { corr(&p) }, k)
    }).max_by(|a, b| a.0.abs().total_cmp(&b.0.abs()))?;
    if r.abs() < 0.6 {
        return None;
    }
    let off = median_of(g.acc[k].iter().zip(yaw).filter(|(_, r)| r.abs() < 0.05).map(|(a, _)| *a).collect()).unwrap_or(0.0);
    Some(g.acc[k].iter().map(|a| if a.is_finite() { (a - off) * r.signum() } else { 0.0 }).collect())
}

/// A car holding a corner pulls speed times yaw rate sideways, so the two give
/// the speed with no wheel or satellite. Against GPS on six fall runs: 0.97 to
/// 1.00 of it on the whole, 13 % either way at any one moment. With every other
/// sensor hidden, eleven runs' distances came out within 3.1 % (examples/holdout).
fn cornering(g: &Grid, yaw: &[f64], lat: &[f64]) -> Vec<Seen> {
    let (r, y) = (smooth(yaw, 5), smooth(lat, 5));
    (5..g.n.saturating_sub(5)).step_by(10).filter_map(|i| {
        let steady = (r[i + 5] - r[i - 5]).abs() < 0.25 * r[i].abs();
        let v = y[i] * G / r[i];
        (r[i].abs() > 0.5 && y[i].abs() > 0.45 && steady && v > 3.0 && v < 30.0).then_some(Seen { at: i, v, corner: true })
    }).collect()
}

fn spread(v: &[f64], r: usize) -> Vec<f64> {
    let m = smooth(v, r);
    let sq: Vec<f64> = v.iter().map(|x| x * x).collect();
    smooth(&sq, r).iter().zip(&m).map(|(s, m)| (s - m * m).max(0.0).sqrt()).collect()
}

fn standing(g: &Grid) -> Vec<bool> {
    let mut quiet = vec![false; g.n];
    if g.yaw.len() < g.n || g.acc.is_empty() || !g.yaw.iter().any(|y| *y != 0.0) {
        return quiet;
    }
    // Nobody drives without once turning, pulling or braking. Wheels that say so
    // were spun by hand or on a stand.
    let felt = |v: &[f64], by: f64| {
        let v = smooth(v, 5);
        let mid = median_of(v.iter().copied().filter(|x| x.is_finite()).collect()).unwrap_or(0.0);
        v.iter().any(|x| (x - mid).abs() > by)
    };
    if !felt(&g.yaw, 5.0) && !g.acc.iter().take(2).any(|a| felt(a, 0.12)) {
        return vec![true; g.n];
    }
    let y = spread(&g.yaw, 10);
    let acc: Vec<Vec<f64>> = g.acc.iter().take(2).map(|a| spread(a, 10)).collect();
    for i in 0..g.n {
        quiet[i] = y[i] < STILL_YAW && acc.iter().all(|a| a[i] < STILL_ACC_G);
    }
    // A moment of calm is not a stop.
    let mut out = vec![false; g.n];
    let mut from = 0;
    for i in 0..=g.n {
        if i == g.n || !quiet[i] {
            if i - from >= STILL_STEPS {
                out[from..i].fill(true);
            }
            from = i + 1;
        }
    }
    out
}

/// The gearbox pickup reads 140 km/h with the car parked at idle. Only speeds
/// the engine could be driving, or that carry on from one, are kept.
fn believable_gearbox(g: &Grid, unit_kmh: f64) -> Vec<f64> {
    let mut last = 0.0;
    (0..g.n)
        .map(|i| {
            let (v, rpm) = (Grid::at(&g.gearbox, i) * unit_kmh, Grid::at(&g.rpm, i));
            let ok = rpm >= ENGINE_ON_RPM && v <= MAX_KMH && (v <= CREEP_KMH || v <= rpm / 1000.0 * MAX_KMH_PER_KRPM || (last > CREEP_KMH && v <= last + COAST_STEP_KMH));
            last = if ok { v } else { 0.0 };
            if ok { Grid::at(&g.gearbox, i) } else { f64::NAN }
        })
        .collect()
}

impl Prepared {
    /// `gearbox_scale`: km/h per logged unit, the best guess before calibration.
    pub fn new(grid: Grid, gearbox_scale: f64) -> Self {
        let n = grid.n;
        let yaw: Vec<f64> = if grid.yaw.len() == n {
            let still = standing(&grid);
            let bias = median_of(grid.yaw.iter().zip(&still).filter(|(_, s)| **s).map(|(y, _)| *y).collect()).unwrap_or(0.0);
            smooth(&grid.yaw, 2).iter().map(|y| if y.is_finite() { (y - bias).to_radians() } else { 0.0 }).collect()
        } else {
            vec![0.0; n]
        };
        let mut channels = Vec::new();
        for (s, w) in WHEELS.iter().zip(&grid.wheels) {
            if let Some(w) = w {
                channels.push(Channel {
                    source: *s,
                    alive: w.iter().filter(|x| **x > 0.0).count() > 20,
                    raw: w.clone(),
                    unit: 1.0 / 60.0,
                    shift: yaw.iter().map(|r| -s.side() * r * TRACK_M / 2.0).collect(),
                    fit: None,
                    corner: None,
                    vote: None,
                    nominal: WHEEL_M_PER_TURN,
                });
            }
        }
        if !grid.gearbox.is_empty() {
            channels.push(Channel {
                source: Source::Gearbox,
                alive: grid.gearbox.iter().filter(|x| **x > 0.0).count() > 20,
                raw: believable_gearbox(&grid, gearbox_scale),
                unit: 1.0 / KMH,
                shift: vec![0.0; n],
                fit: None,
                corner: None,
                vote: None,
                nominal: gearbox_scale,
            });
        }
        let (mut gps, gps_health) = gps_readings(&grid);
        let late = gps_delay(&gps, &channels);
        gps.retain(|s| s.at >= late);
        gps.iter_mut().for_each(|s| s.at -= late);
        let (long, lead) = along(&grid, &channels, &gps, |_| true);
        for c in &mut channels {
            c.fit = if c.alive { fit(c, &gps, long.as_ref()) } else { None };
        }
        // No GPS to judge by: hold the others against the one the accelerometer backs.
        if let (true, Some(l)) = (gps.len() < 20, lead) {
            let v = smooth(&despike(&channels[l].speed(channels[l].nominal), 4), 3);
            let marks: Vec<Seen> = (0..grid.n).step_by(10).filter(|i| v[*i] > 7.0 && Grid::at(&grid.rpm, *i) > 2500.0).map(|at| Seen { at, v: v[at], corner: false }).collect();
            for k in (0..channels.len()).filter(|k| *k != l) {
                if channels[k].alive && marks.len() >= 60 {
                    channels[k].vote = Some((fit(&channels[k], &marks, long.as_ref()).is_some_and(|f| f.follows), marks.len()));
                }
            }
            channels[l].vote = Some((true, marks.len()));
        }
        let lat = across(&grid, &yaw);
        let corners = if gps.len() < 20 { lat.as_ref().map(|a| cornering(&grid, &yaw, a)).unwrap_or_default() } else { Vec::new() };
        // With nothing to hold it, an accelerometer drives a parked car a kilometre.
        let long = long.filter(|_| lead.is_some() || gps.len().max(corners.len()) >= 20);
        if corners.len() >= 40 {
            for c in channels.iter_mut().filter(|c| c.alive) {
                c.corner = fit(c, &corners, long.as_ref());
                if let (None, Some(f)) = (c.vote, c.corner) {
                    c.vote = Some((f.follows, f.pairs));
                }
            }
        }
        let still = standing(&grid);
        let lead = lead.map(|l| channels[l].source);
        Self { grid, channels, gps, corners, lat, gps_health, delay: late, long, lead, still, yaw }
    }

    /// Seconds GPS lagged behind the wheels.
    pub fn gps_delay_s(&self) -> f64 {
        self.delay as f64 * DT
    }
    pub fn fix_share(&self) -> f64 {
        let t: f64 = self.grid.h.iter().sum();
        if t <= 0.0 || matches!(self.gps_health, None | Some(Health::Dead | Health::Frozen)) {
            return 0.0;
        }
        self.grid.fix.iter().zip(&self.grid.h).filter(|(f, _)| **f).map(|(_, h)| h).sum::<f64>() / t
    }

    /// The run's loads, from its corrected speed.
    pub fn loads(&self, e: &Estimate) -> Option<Loads> {
        let long = self.long.as_ref().map(|a| a.iter().map(|x| x / G).collect());
        let v: Vec<f64> = e.kmh.iter().map(|v| v / KMH).collect();
        loads::count(&self.grid, long.as_ref(), self.lat.as_ref(), &v, &self.still)
    }

    /// The run on its even grid, ready to compare with a model of the car.
    pub fn trace(&self, e: &Estimate) -> Option<Trace> {
        Some(Trace {
            h: self.grid.h.clone(),
            v: e.kmh.iter().map(|v| v / KMH).collect(),
            long: self.long.as_ref()?.iter().map(|x| x / G).collect(),
            lat: self.lat.clone()?,
            still: self.still.clone(),
            yaw: self.yaw.clone(),
            tilt: self.grid.tilt.clone(),
            dampers: self.grid.dampers.clone(),
        })
    }

    /// What to hold the speed to: GPS, or cornering without it.
    fn marks(&self) -> &[Seen] {
        if self.gps.len() < 20 && self.corners.len() > self.gps.len() { &self.corners } else { &self.gps }
    }

    /// This run's own scales, for `day_scales`: source, scale, moments it rests
    /// on, whether it follows the car, whether GPS said so.
    fn scales(&self) -> impl Iterator<Item = (Source, Option<f64>, usize, bool, bool)> + '_ {
        self.channels.iter().filter_map(|c| match (c.fit, c.vote) {
            (Some(f), _) => Some((c.source, Some(f.scale), f.pairs, f.follows, true)),
            (None, Some((ok, n))) => Some((c.source, c.corner.filter(|f| f.follows).map(|f| f.scale), n, ok, false)),
            _ => None,
        })
    }

    pub fn estimate(&mut self, day: &DayScales) -> Estimate {
        let n = self.grid.n;
        if n == 0 {
            return Estimate::default();
        }
        // This run went by a sensor the rest of the day shows is broken: what it
        // said of the others is void, and so is the accelerometer it picked.
        let denied = |s: Source| day.get(&s).is_some_and(|d| !d.follows);
        let misled = self.gps.len() < 20 && self.lead.is_some_and(denied);
        if misled {
            self.long = along(&self.grid, &self.channels, &self.gps, |s| !denied(s)).0;
        }
        // Scale: this run's own GPS, else the day's, else the usual figure.
        let mut wrong = Vec::new();
        let mut used: Vec<(usize, f64, Vec<f64>)> = Vec::new();
        for (k, c) in self.channels.iter().enumerate() {
            let own = c.fit.filter(|f| f.follows && f.pairs >= 40);
            let day_says = day.get(&c.source);
            if !c.alive {
                continue;
            }
            // Its own GPS settles it. Without, it takes both the run and the day.
            let follows = c.fit.map(|f| f.follows).or(c.vote.filter(|v| !v.0 && !misled).map(|v| v.0)).or(day_says.map(|d| d.follows)).or(c.vote.map(|v| v.0));
            if follows == Some(false) {
                wrong.push(c.source);
                continue;
            }
            let scale = own.map(|f| f.scale).or(day_says.and_then(|d| d.scale)).or(c.fit.or(c.corner.filter(|f| f.follows)).map(|f| f.scale)).unwrap_or(c.nominal);
            used.push((k, scale, c.speed(scale)));
        }
        let start = self.first_guess(&used);
        let (mut v, mut p) = (start, vec![1.0; n]);
        let mut w: Vec<Vec<f64>> = vec![vec![0.0; n]; used.len()];
        let mut wg = vec![1.0; self.marks().len()];
        // Loose at first, so a wrong start is not locked in, then strict.
        for tol in [6.0, 4.0, 3.0, 2.0, 1.5, 1.0, 1.0] {
            for ((k, _, z), w) in used.iter().zip(&mut w) {
                let s = self.channels[*k].source;
                for i in 0..n {
                    w[i] = if z[i].is_finite() { self.trust(s, i, z[i], v[i], tol) } else { 0.0 };
                }
            }
            for (s, w) in self.marks().iter().zip(&mut wg) {
                let e = (s.v - v[s.at]) / (s.sd() * 1.5 * tol);
                *w = 1.0 / (1.0 + e * e).powi(2);
            }
            (v, p) = self.smoother(&used, &w, &wg);
        }
        self.report(&used, &w, &wg, &wrong, day, v, p)
    }

    /// Agreement first: the middle of what the sensors say at each moment.
    fn first_guess(&self, used: &[(usize, f64, Vec<f64>)]) -> Vec<f64> {
        let n = self.grid.n;
        let clean: Vec<Vec<f64>> = used.iter().map(|u| despike(&u.2, 6)).collect();
        let mut gps = vec![f64::NAN; n];
        // Cornering is rougher than any sensor that works: only for want of one.
        for w in (if used.is_empty() { self.marks() } else { &self.gps }).windows(2) {
            let (a, b) = (w[0], w[1]);
            if b.at - a.at <= 60 {
                for (k, g) in gps[a.at..=b.at].iter_mut().enumerate() {
                    *g = a.v + (b.v - a.v) * k as f64 / (b.at - a.at).max(1) as f64;
                }
            }
        }
        let mut last = 0.0;
        (0..n)
            .map(|i| {
                last = if self.still[i] {
                    0.0
                } else if gps[i].is_finite() {
                    gps[i]
                } else {
                    median_of(clean.iter().map(|c| c[i]).collect()).unwrap_or(last)
                };
                last
            })
            .collect()
    }

    /// Weight 0-1 for a wheel or gearbox reading, given the current estimate.
    /// A tire errs in a known direction: slow under braking, fast under power.
    fn trust(&self, s: Source, i: usize, z: f64, v: f64, tol: f64) -> f64 {
        let e = z - v;
        let a = self.long.as_ref().map_or(0.0, |a| a[i]);
        let sliding = (e < 0.0 && a < -0.3 * G) || (e > 0.0 && s.driven() && a > 0.15 * G);
        let t = e / (sensor_sd(s, v) * 2.0 * tol * if sliding { 0.6 } else { 1.0 });
        1.0 / (1.0 + t * t).powi(2)
    }

    /// Forward filter and backward pass over speed and accelerometer offset.
    fn smoother(&self, used: &[(usize, f64, Vec<f64>)], w: &[Vec<f64>], wg: &[f64]) -> (Vec<f64>, Vec<f64>) {
        let n = self.grid.n;
        type M = [f64; 3]; // symmetric 2x2: vv, vb, bb
        let (mut xs, mut ps): (Vec<[f64; 2]>, Vec<M>) = (Vec::with_capacity(n), Vec::with_capacity(n));
        let (mut xq, mut pq): (Vec<[f64; 2]>, Vec<M>) = (Vec::with_capacity(n), Vec::with_capacity(n));
        let repeat = ERROR_S / DT;
        let (qv, qb) = if self.long.is_some() { (0.25, 0.02) } else { (6.0, 0.0) };
        let (mut x, mut p) = ([0.0, 0.0], [25.0, 0.0, 1.0]);
        let (marks, mut next) = (self.marks(), 0);
        for i in 0..n {
            let h = self.grid.h[i].max(1e-3);
            let a = self.long.as_ref().map_or(0.0, |a| a[i]);
            x[0] += (a - x[1]) * h;
            p = [p[0] - 2.0 * h * p[1] + h * h * p[2] + qv * h, p[1] - h * p[2], p[2] + qb * h];
            if self.grid.fresh[i] {
                p[0] += 100.0;
            }
            xq.push(x);
            pq.push(p);
            let mut take = |z: f64, var: f64| {
                let s = p[0] + var;
                let k = [p[0] / s, p[1] / s];
                let e = z - x[0];
                x = [x[0] + k[0] * e, x[1] + k[1] * e];
                p = [p[0] - k[0] * p[0], p[1] - k[0] * p[1], p[2] - k[1] * p[1]];
            };
            for ((k, _, z), w) in used.iter().zip(w) {
                if w[i] > 1e-3 {
                    let sd = sensor_sd(self.channels[*k].source, z[i]);
                    take(z[i], sd * sd * repeat / w[i]);
                }
            }
            while next < marks.len() && marks[next].at <= i {
                if marks[next].at == i && wg[next] > 1e-3 {
                    let s = marks[next];
                    // A reading a tenth of a second off matters when speed is changing.
                    let sd = s.sd() + 0.15 * a.abs();
                    take(s.v, sd * sd / wg[next]);
                }
                next += 1;
            }
            if self.still[i] {
                take(0.0, 0.01);
            }
            xs.push(x);
            ps.push(p);
        }
        for i in (0..n - 1).rev() {
            if self.grid.fresh[i + 1] {
                continue;
            }
            let h = self.grid.h[i + 1].max(1e-3);
            let (f, q) = (ps[i], pq[i + 1]);
            // Gain: P F' Q^-1, with F = [1 -h; 0 1].
            let (a, b) = ([f[0] - h * f[1], f[1]], [f[1] - h * f[2], f[2]]);
            let det = (q[0] * q[2] - q[1] * q[1]).max(1e-12);
            let g = [
                [(a[0] * q[2] - a[1] * q[1]) / det, (a[1] * q[0] - a[0] * q[1]) / det],
                [(b[0] * q[2] - b[1] * q[1]) / det, (b[1] * q[0] - b[0] * q[1]) / det],
            ];
            let d = [xs[i + 1][0] - xq[i + 1][0], xs[i + 1][1] - xq[i + 1][1]];
            xs[i] = [xs[i][0] + g[0][0] * d[0] + g[0][1] * d[1], xs[i][1] + g[1][0] * d[0] + g[1][1] * d[1]];
            let e = [ps[i + 1][0] - q[0], ps[i + 1][1] - q[1], ps[i + 1][2] - q[2]];
            let quad = |r: [f64; 2], s: [f64; 2]| r[0] * (e[0] * s[0] + e[1] * s[1]) + r[1] * (e[1] * s[0] + e[2] * s[1]);
            ps[i] = [f[0] + quad(g[0], g[0]), f[1] + quad(g[0], g[1]), f[2] + quad(g[1], g[1])];
        }
        (xs.iter().map(|x| x[0].max(0.0)).collect(), ps.iter().map(|p| p[0].max(0.0)).collect())
    }

    #[allow(clippy::too_many_arguments)] // one caller, one step of it
    fn report(&self, used: &[(usize, f64, Vec<f64>)], w: &[Vec<f64>], wg: &[f64], wrong: &[Source], day: &DayScales, v: Vec<f64>, p: Vec<f64>) -> Estimate {
        let n = self.grid.n;
        let mut out = Estimate { h: self.grid.h.clone(), ..Default::default() };
        let moving = |i: usize| v[i] > 1.5;
        let time: f64 = (0..n).filter(|i| moving(*i)).map(|i| self.grid.h[i]).sum();

        // Who the speed rests on, moment by moment: each source's share of the
        // information within half a second.
        let mut info: Vec<Vec<f64>> = used.iter().zip(w).map(|((k, _, _), w)| {
            let s = self.channels[*k].source;
            smooth(&(0..n).map(|i| w[i] / (sensor_sd(s, v[i]).powi(2) * ERROR_S / DT)).collect::<Vec<_>>(), 10)
        }).collect();
        let mut gi = vec![0.0; n];
        for (s, w) in self.marks().iter().zip(wg) {
            // One reading a second speaks for the second around it.
            for x in &mut gi[s.at.saturating_sub(10)..(s.at + 10).min(n)] {
                *x = f64::max(*x, w / s.sd().powi(2) * DT);
            }
        }
        info.push(gi);
        let mut by = vec![0.0; info.len()];
        let mut soft = 0.0;
        for i in 0..n {
            let d = v[i] * self.grid.h[i];
            let sum: f64 = info.iter().map(|s| s[i]).sum();
            // Less than a twentieth of what one healthy wheel gives is nothing.
            if sum < 0.002 {
                out.bridged_m += d;
                soft += p[i].sqrt().max(0.1 * v[i]) * self.grid.h[i];
                continue;
            }
            for (b, s) in by.iter_mut().zip(&info) {
                *b += d * s[i] / sum;
            }
        }
        // Hiding GPS from eleven real runs that had it (examples/holdout) left the
        // distance within 1.3 %, on scales lent by the day. Where no run of the day
        // had GPS nothing checks the scale, and the gearbox's has moved a tenth
        // between days.
        let cornered = self.marks().iter().any(|s| s.corner);
        let gps_m = by[used.len()];
        for (u, m) in used.iter().zip(&by) {
            let c = &self.channels[u.0];
            let known = c.fit.is_some_and(|f| f.follows && f.pairs >= 40);
            let lent = day.get(&c.source).filter(|d| d.scale.is_some());
            let cornered = c.corner.is_some_and(|f| f.follows);
            soft += m * if known { 0.02 } else if lent.is_some_and(|d| d.gps) { 0.03 } else if lent.is_some() || cornered { 0.05 } else { 0.1 };
        }
        out.uncertainty_m = f64::min(soft + gps_m * if cornered { 0.1 } else { 0.01 }, v.iter().zip(&self.grid.h).map(|(v, h)| v * h).sum());

        if let Some(h) = self.gps_health {
            let ok = wg.iter().zip(self.marks()).filter(|(_, s)| s.v > 1.5 && !s.corner);
            let good = ok.filter(|(w, _)| **w > 0.25).count() as f64;
            // Each reading stands for a second; the rest of the time had no fix.
            out.sources.push(SourceReport { source: Source::Gps, health: h, used: if time > 0.0 { f64::min(good / time, 1.0) } else { 0.0 }, distance_m: if cornered { 0.0 } else { gps_m }, scale: None, calibrated: false, lockups: 0 });
        }
        for (k, c) in self.channels.iter().enumerate() {
            let u = used.iter().position(|u| u.0 == k);
            let share = u.map_or(0.0, |u| if time > 0.0 { (0..n).filter(|i| moving(*i) && w[u][*i] > 0.25).map(|i| self.grid.h[i]).sum::<f64>().max(0.0) / time } else { 0.0 });
            let health = if time < 10.0 {
                Health::Unknown
            } else if !c.alive {
                Health::Dead
            } else if wrong.contains(&c.source) || share < 0.25 {
                Health::Wrong
            } else if share < 0.8 {
                Health::Noisy
            } else {
                Health::Good
            };
            out.sources.push(SourceReport {
                source: c.source,
                health,
                used: share,
                distance_m: u.map_or(0.0, |u| by[u]),
                scale: u.map(|u| used[u].1),
                calibrated: c.fit.is_some_and(|f| f.follows && f.pairs >= 40),
                lockups: 0,
            });
        }
        self.events(used, &v, &mut out);
        out.kmh = v.iter().map(|x| x * KMH).collect();
        out
    }

    /// Lock-ups, wheelspin and slides, from what disagreed with the final speed
    /// and what the car was doing. Only claimed where an accelerometer was found:
    /// without one a bad reading and a locked wheel look the same.
    fn events(&self, used: &[(usize, f64, Vec<f64>)], v: &[f64], out: &mut Estimate) {
        let (n, Some(long)) = (self.grid.n, &self.long) else { return };
        let a = smooth(long, 2);
        let run = |test: &dyn Fn(usize) -> bool, least: usize| -> (usize, f64) {
            let (mut count, mut secs, mut from) = (0, 0.0, 0);
            for i in 0..=n {
                if i == n || !test(i) {
                    if i - from >= least {
                        count += 1;
                        secs += (from..i).map(|j| self.grid.h[j]).sum::<f64>();
                    }
                    from = i + 1;
                }
            }
            (count, secs)
        };
        let healthy = |s: Source, out: &Estimate| out.sources.iter().any(|r| r.source == s && matches!(r.health, Health::Good | Health::Noisy));
        let wheels: Vec<_> = used.iter().filter(|u| self.channels[u.0].source != Source::Gearbox && healthy(self.channels[u.0].source, out)).map(|u| (self.channels[u.0].source, &u.2)).collect();
        let locks = |z: &[f64], i: usize| v[i] > 5.0 && a[i] < -0.35 * G && z[i] < v[i] * 0.85 - 0.5;
        (out.lockups, out.lockup_s) = run(&|i| wheels.iter().any(|w| locks(w.1, i)), 3);
        for (s, z) in &wheels {
            if let Some(r) = out.sources.iter_mut().find(|r| r.source == *s) {
                r.lockups = run(&|i| locks(z, i), 3).0;
            }
        }
        let driven: Vec<_> = used.iter().filter(|u| self.channels[u.0].source.driven() && healthy(self.channels[u.0].source, out)).map(|u| &u.2).collect();
        let throttle = |i: usize| Grid::at(&self.grid.throttle, i);
        // Every driven reading has to agree, or it is a spike on one of them.
        let spin = |i: usize| v[i] > 3.0 && a[i] > 0.0 && (throttle(i).is_nan() || throttle(i) >= 20.0) && !driven.is_empty() && driven.iter().all(|z| z[i] > v[i] * 1.12 + 0.5 && z[i] < v[i] * 2.0 + 5.0);
        out.wheelspin_s = run(&spin, 3).1;

        // Sideways: the car turns faster or slower than the grip holding it to its line.
        let path: Vec<f64> = smooth(&v.iter().zip(&self.yaw).map(|(v, r)| v * r / G).collect::<Vec<_>>(), 5);
        let across = self.grid.acc.iter().map(|x| smooth(x, 5)).filter_map(|s| {
            let p: Vec<(f64, f64)> = (0..n).step_by(5).filter(|i| v[*i] > 6.0 && s[*i].is_finite()).map(|i| (path[i], s[i])).collect();
            (p.len() > 100).then(|| (corr(&p), s))
        }).max_by(|x, y| x.0.abs().total_cmp(&y.0.abs()));
        if let Some((r, s)) = across.filter(|x| x.0.abs() > 0.85) {
            let off = median_of((0..n).filter(|i| self.still[*i]).map(|i| s[i]).collect()).unwrap_or(0.0);
            out.slide_s = run(&|i| v[i] > 6.0 && ((s[i] - off) * r.signum() - path[i]).abs() > 0.5, 6).1;
        }
    }
}

/// How far off a healthy sensor is, one standard deviation.
fn sensor_sd(s: Source, v: f64) -> f64 {
    match s {
        Source::WheelFl | Source::WheelFr => 0.2 + 0.012 * v,
        Source::Gps => gps_sd(v),
        // Driven wheels always slip a little under power.
        Source::WheelRl | Source::WheelRr => 0.25 + 0.025 * v,
        Source::Gearbox => 0.3 + 0.025 * v,
    }
}
fn gps_sd(v: f64) -> f64 {
    0.25 + 0.015 * v
}

/// The middle of what a day's runs say, longest driving first to speak.
pub fn day_scales<'a>(runs: impl Iterator<Item = &'a Prepared>) -> DayScales {
    type Said = (Option<f64>, usize, bool, bool);
    let mut all: BTreeMap<Source, Vec<Said>> = BTreeMap::new();
    for r in runs {
        for (s, scale, pairs, ok, gps) in r.scales() {
            all.entry(s).or_default().push((scale, pairs, ok, gps));
        }
    }
    all.into_iter()
        .filter_map(|(s, v)| {
            let count = |want: bool| v.iter().filter(|x| x.2 == want).map(|x| x.1).sum::<usize>();
            let (yes, no) = (count(true), count(false));
            if yes == 0 && no < 100 {
                return None;
            }
            // One run with GPS outweighs any number judged by their cornering.
            let sky = v.iter().any(|x| x.2 && x.3 && x.0.is_some());
            let mut good: Vec<(f64, usize)> = v.iter().filter(|x| x.2 && x.3 == sky).filter_map(|x| x.0.map(|k| (k, x.1))).collect();
            good.sort_by(|a, b| a.0.total_cmp(&b.0));
            let half = good.iter().map(|g| g.1).sum::<usize>() / 2;
            let mut seen = 0;
            let scale = good.iter().find(|g| {
                seen += g.1;
                seen > half
            }).map(|g| g.0);
            Some((s, DayScale { scale, follows: yes >= no, gps: sky }))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Channels, Options, Reading};

    const HZ: usize = 100;
    /// Two minutes of laps, 25-75 km/h, every sensor healthy: GPS once a second
    /// and 0.4 s late, the accelerometer 0.3 s late with an offset.
    fn laps() -> (Channels, Vec<f64>) {
        let n = 120 * HZ;
        let v = |i: f64| 50.0 - 25.0 * (i / HZ as f64 * 0.9).cos();
        let kmh: Vec<f64> = (0..n).map(|i| v(i as f64)).collect();
        let g: Vec<f64> = (0..n).map(|i| (v(i as f64 - 29.0) - v(i as f64 - 31.0)) / 3.6 * HZ as f64 / 2.0 / G).collect();
        let rev = |k: f64| kmh.iter().map(|x| x / 3.6 * 60.0 / 1.25 * k).collect::<Vec<_>>();
        let c = Channels {
            time: (0..n).map(|i| i as f64 / HZ as f64).collect(),
            rpm: vec![7000.0; n],
            gearbox: kmh.clone(),
            wheels: [rev(1.0), rev(1.0), rev(1.0), rev(1.0)],
            acc: [vec![0.05; n], g.iter().map(|a| a - 0.15).collect(), vec![]],
            throttle: g.iter().map(|a| if *a > 0.0 { 80.0 } else { 0.0 }).collect(),
            gps: (0..n).map(|i| v((i / HZ * HZ) as f64 - 40.0)).collect(),
            gps_fix: vec![1.0; n],
            ..Default::default()
        };
        (c, kmh)
    }
    fn est(c: &Channels) -> Estimate {
        Reading::new(c, &Options::default()).estimate(&DayScales::new())
    }
    /// Metres the estimate is out, and the worst speed error in km/h, off the ends.
    fn off(e: &Estimate, truth: &[f64]) -> (f64, f64) {
        let m: f64 = e.kmh.iter().zip(&e.h).map(|(v, h)| v / 3.6 * h).sum();
        let t: f64 = truth.iter().map(|v| v / 3.6 / HZ as f64).sum();
        let worst = (20..e.kmh.len() - 20).map(|i| (e.kmh[i] - truth[i * truth.len() / e.kmh.len()]).abs()).fold(0.0, f64::max);
        ((m - t).abs(), worst)
    }
    fn health(e: &Estimate, s: Source) -> Health {
        e.sources.iter().find(|r| r.source == s).unwrap().health
    }
    fn span(a: f64, b: f64) -> std::ops::Range<usize> {
        (a * HZ as f64) as usize..(b * HZ as f64) as usize
    }
    /// Seconds where the car brakes and where it pulls, clear of the turning points.
    fn phases() -> (Vec<f64>, Vec<f64>) {
        let lap = std::f64::consts::TAU / 0.9;
        ((1..15).map(|k| (f64::from(k) + 0.75) * lap).collect(), (1..15).map(|k| (f64::from(k) + 0.25) * lap).collect())
    }

    #[test]
    fn healthy_sensors_agree() {
        let (c, v) = laps();
        let e = est(&c);
        let (m, worst) = off(&e, &v);
        assert!(m < 10.0 && worst < 3.0, "{m} m, {worst} km/h");
        assert_eq!((e.lockups, e.wheelspin_s), (0, 0.0));
        assert!(e.sources.iter().all(|s| s.health == Health::Good), "{:?}", e.sources);
    }
    /// The same laps with bends, on the spring logger's axes: X across, Y along.
    fn bends() -> (Channels, Vec<f64>) {
        let (mut c, v) = laps();
        let n = v.len();
        let deg: Vec<f64> = (0..n).map(|i| 50.0 * (i as f64 / HZ as f64 * 0.35).sin()).collect();
        c.acc = [(0..n).map(|i| -deg[i].to_radians() * v[i] / 3.6 / G - 0.05).collect(), c.acc[1].clone(), vec![]];
        c.acc_xy = true;
        c.yaw = deg;
        (c, v)
    }
    #[test]
    fn cornering_alone_gives_the_speed_and_the_gearbox_scale() {
        let (mut c, v) = bends();
        (c.gps, c.gps_fix, c.wheels) = (vec![], vec![], Default::default());
        // Read a fifth high, as April's did.
        c.gearbox.iter_mut().for_each(|x| *x *= 1.2);
        let e = est(&c);
        let total: f64 = v.iter().map(|v| v / 3.6 / HZ as f64).sum();
        assert!(off(&e, &v).0 < 0.03 * total, "{:?}", off(&e, &v));
        c.gearbox.clear();
        let e = est(&c);
        assert!(off(&e, &v).0 < 0.05 * total, "{:?}", off(&e, &v));
        assert!(e.uncertainty_m > 0.05 * total);
    }
    #[test]
    fn miles_per_hour_labelled_as_kilometres_are_caught_by_the_positions() {
        let (mut c, v) = laps();
        let mut m = 0.0;
        c.lat = v.iter().enumerate().map(|(i, v)| { m += v / 3.6 / HZ as f64; if i % HZ == 0 { 42.0 + m / 111_195.0 } else { f64::NAN } }).collect();
        for i in 1..c.lat.len() { if c.lat[i].is_nan() { c.lat[i] = c.lat[i - 1]; } }
        c.lon = vec![-84.0; v.len()];
        (c.gearbox, c.wheels) = (vec![], Default::default());
        let right = est(&c);
        assert!(off(&right, &v).0 < 30.0, "{:?}", off(&right, &v));
        c.gps.iter_mut().for_each(|x| *x /= 1.609);
        assert!(off(&est(&c), &v).0 < 30.0, "{:?}", off(&est(&c), &v));
    }
    #[test]
    fn wheels_spun_on_a_stand_go_nowhere() {
        let n = 60 * HZ;
        let shake = |k: usize, by: f64| (0..n).map(|i| by * ((i * k) as f64).sin()).collect::<Vec<_>>();
        let spin: Vec<f64> = (0..n).map(|i| if i % 1500 < 500 { 400.0 } else { 0.0 }).collect();
        let mut c = Channels { time: (0..n).map(|i| i as f64 / HZ as f64).collect(), acc: [shake(7, 0.04), shake(11, 0.04), vec![]], yaw: shake(5, 0.4), acc_xy: true, ..Default::default() };
        (c.wheels[2], c.wheels[3]) = (spin.clone(), spin);
        assert_eq!(off(&est(&c), &vec![0.0; n]).0, 0.0);
    }
    #[test]
    fn a_parked_car_with_only_an_accelerometer_goes_nowhere() {
        let n = 60 * HZ;
        let shake = |k: usize| (0..n).map(|i| 0.1 * ((i * k) as f64).sin() + 0.05).collect::<Vec<_>>();
        let c = Channels { time: (0..n).map(|i| i as f64 / HZ as f64).collect(), rpm: vec![3000.0; n], acc: [shake(7), shake(11), vec![]], yaw: shake(5), acc_xy: true, ..Default::default() };
        assert_eq!(off(&est(&c), &vec![0.0; n]).0, 0.0);
    }
    #[test]
    fn locked_wheels_are_counted_and_not_believed() {
        let (mut c, v) = laps();
        for t in phases().0 {
            for w in 0..4 {
                c.wheels[w][span(t - 0.3, t + 0.3)].iter_mut().for_each(|x| *x *= 0.2);
            }
        }
        let e = est(&c);
        let (m, worst) = off(&e, &v);
        assert!(m < 12.0 && worst < 5.0, "{m} m, {worst} km/h");
        assert_eq!(e.lockups, 14);
        assert!((e.lockup_s - 8.4).abs() < 1.5, "{}", e.lockup_s);
    }
    #[test]
    fn wheelspin_is_timed_and_not_believed() {
        let (mut c, v) = laps();
        for t in phases().1 {
            let s = span(t - 0.4, t + 0.4);
            c.wheels[2][s.clone()].iter_mut().for_each(|x| *x *= 1.4);
            c.wheels[3][s.clone()].iter_mut().for_each(|x| *x *= 1.4);
            c.gearbox[s].iter_mut().for_each(|x| *x *= 1.4);
        }
        let e = est(&c);
        let (m, worst) = off(&e, &v);
        assert!(m < 15.0 && worst < 5.0, "{m} m, {worst} km/h");
        assert!((e.wheelspin_s - 11.2).abs() < 2.5, "{}", e.wheelspin_s);
        assert_eq!(e.lockups, 0);
    }
    #[test]
    fn gps_loss_is_carried_by_the_rest() {
        let (mut c, v) = laps();
        c.gps_fix[span(40.0, 90.0)].fill(0.0);
        let (m, worst) = off(&est(&c), &v);
        assert!(m < 12.0 && worst < 4.0, "{m} m, {worst} km/h");
    }
    #[test]
    fn a_held_gps_value_is_frozen_not_speed() {
        let (mut c, v) = laps();
        c.gps.fill(73.0);
        let e = est(&c);
        assert_eq!(health(&e, Source::Gps), Health::Frozen);
        assert!(off(&e, &v).0 < 15.0);
    }
    #[test]
    fn dead_and_unrelated_wheels_are_named() {
        let (mut c, v) = laps();
        c.wheels[0].fill(0.0);
        // Capped, the way the spring logger's fronts were.
        c.wheels[1].iter_mut().for_each(|x| *x = x.min(150.0));
        let e = est(&c);
        assert_eq!((health(&e, Source::WheelFl), health(&e, Source::WheelFr)), (Health::Dead, Health::Wrong));
        assert_eq!(health(&e, Source::WheelRr), Health::Good);
        assert!(off(&e, &v).0 < 12.0);
    }
    #[test]
    fn stuck_wheels_lose_to_the_gearbox_without_gps() {
        // The spring logger: three wheels agreeing on a speed the car is not doing.
        let (mut c, v) = laps();
        c.gps.clear();
        c.gps_fix.clear();
        for w in 0..3 {
            c.wheels[w].iter_mut().for_each(|x| *x = 270.0 + f64::from(u8::from(*x > 600.0)));
        }
        c.yaw = (0..v.len()).map(|i| 40_000.0 * (i as f64 / 500.0).sin()).collect();
        c.wheels[3].clear();
        let e = est(&c);
        assert_eq!(health(&e, Source::WheelFl), Health::Wrong);
        assert_eq!(health(&e, Source::Gearbox), Health::Good);
        assert!(off(&e, &v).0 < 20.0, "{}", off(&e, &v).0);
    }
    #[test]
    fn counter_spikes_are_dropped() {
        let (mut c, v) = laps();
        for w in 0..4 {
            c.wheels[w].iter_mut().skip(w * 3).step_by(17).for_each(|x| *x = 65_536.0);
        }
        let e = est(&c);
        assert!(off(&e, &v).0 < 12.0);
        assert_eq!(health(&e, Source::WheelFl), Health::Good);
    }
    #[test]
    fn a_new_tire_size_is_learned_and_lent_to_the_day() {
        let (mut c, v) = laps();
        c.wheels.iter_mut().flatten().for_each(|x| *x *= 1.1);
        c.gearbox.clear();
        let day = day_scales([Reading::new(&c, &Options::default())].iter().map(Reading::speed));
        assert!((day[&Source::WheelFl].scale.unwrap() - 1.25 / 1.1).abs() < 0.015);
        c.gps_fix.fill(0.0);
        let e = Reading::new(&c, &Options::default()).estimate(&day);
        assert!(off(&e, &v).0 < 20.0, "{}", off(&e, &v).0);
    }
}
