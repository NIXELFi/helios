//! What a run comes to: distance from the corrected speed (see `speed`), and
//! the engine's health figures.

use crate::grid::{Grid, MAX_GAP_S};
use crate::history::{Fast, Kept};
use crate::speed::{DayScales, Estimate, Prepared, SourceReport};
use crate::{corners, Channels, Corners, Loads};
use serde::{Deserialize, Serialize};

const ENGINE_ON_RPM: f64 = 500.0;
/// Slower than this with the engine off is the crew pushing the car.
const PUSH_KMH: f64 = 12.0;
/// Driving gives 5-8 km/h per 1000 rpm when the logger already scales the
/// channel and under 1 when it does not. Nothing real sits between.
const UNSCALED_BELOW: f64 = 2.0;
const LOADED_RPM: f64 = 4000.0;
/// About 1 bar. The team's engine sits at 300-450 kPa when the pump is fed.
const LOW_OIL_KPA: f64 = 100.0;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// `v_trans_out` to km/h.
    pub gearbox_scale: f64,
}
impl Default for Options {
    fn default() -> Self {
        Self { gearbox_scale: 8.8 }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunMetrics {
    pub samples: usize,
    pub duration_s: f64,
    pub engine_s: f64,
    pub moving_s: f64,
    /// The figure to use.
    pub distance_m: f64,
    /// About how far off `distance_m` could be.
    pub uncertainty_m: f64,
    /// Every speed source the log has: how well it worked and how much of the
    /// distance rests on it.
    pub sources: Vec<SourceReport>,
    /// Distance no sensor covered, carried by the accelerometer.
    pub bridged_m: f64,
    /// Moved with the engine off. Not in `distance_m`.
    pub pushed_m: f64,
    /// Share of the run with a GPS fix, 0-1.
    pub gps_share: f64,
    pub lockups: usize,
    pub lockup_s: f64,
    pub wheelspin_s: f64,
    pub slide_s: f64,
    /// The logger's own distance channel, when it recorded one.
    pub odometer_m: Option<f64>,
    pub max_speed_kmh: f64,
    pub max_rpm: f64,
    pub max_coolant_c: Option<f64>,
    pub max_oil_temp_c: Option<f64>,
    /// Lowest while driving above 4000 rpm.
    pub min_oil_press_kpa: Option<f64>,
    /// Time above 4000 rpm, and how much of it oil pressure was under 100 kPa.
    /// `None` when the log has no oil pressure.
    pub loaded_s: f64,
    pub low_oil_s: Option<f64>,
    pub min_battery_v: Option<f64>,
    /// How often the run loaded the car, for part fatigue.
    pub loads: Option<Loads>,
    /// What each corner did, to check a setup's load transfer against.
    pub corners: Option<Corners>,
}

fn median(v: &mut [f64]) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    let m = v.len() / 2;
    *v.select_nth_unstable_by(m, f64::total_cmp).1
}

/// Percentile, so that one corrupt sample is not a record.
fn pct(mut v: Vec<f64>, p: f64) -> Option<f64> {
    v.retain(|x| x.is_finite());
    if v.len() < 50 {
        return None;
    }
    let i = ((v.len() - 1) as f64 * p).round() as usize;
    Some(*v.select_nth_unstable_by(i, f64::total_cmp).1)
}

/// Whether the gearbox channel still needs scaling, judged from how it moves
/// with rpm: the same channel was logged both ways during 2026. `None` when
/// the run has too little driving to tell.
fn unscaled(c: &Channels) -> Option<bool> {
    let mut r: Vec<f64> = c.gearbox.iter().zip(&c.rpm).filter(|(g, r)| **r > 4000.0 && **r < 20_000.0 && **g > 0.3).map(|(g, r)| g / r * 1000.0).collect();
    (r.len() >= 300).then(|| median(&mut r) < UNSCALED_BELOW)
}

/// A run read once: small enough to hold until the whole test day is in.
pub struct Reading {
    metrics: RunMetrics,
    rpm: Vec<f64>,
    speed: Prepared,
    fast: Fast,
}

/// A run on its own, with no test day to learn sensor scales from.
pub fn analyse(c: &Channels, opt: &Options) -> RunMetrics {
    Reading::new(c, opt).finish(&DayScales::new())
}

impl Reading {
    pub fn new(c: &Channels, opt: &Options) -> Self {
        let raw = unscaled(c).unwrap_or(c.gearbox_raw);
        let grid = Grid::new(c);
        Self { metrics: engine(c), rpm: grid.rpm.clone(), speed: Prepared::new(grid, if raw { opt.gearbox_scale } else { 1.0 }), fast: Fast::new(c) }
    }
    pub fn speed(&self) -> &Prepared {
        &self.speed
    }
    /// The corrected speed itself.
    pub fn estimate(&mut self, day: &DayScales) -> Estimate {
        self.speed.estimate(day)
    }
    pub fn finish(self, day: &DayScales) -> RunMetrics {
        self.finish_with_history(day).0
    }
    pub(crate) fn finish_with_history(mut self, day: &DayScales) -> (RunMetrics, Option<Kept>) {
        let e = self.speed.estimate(day);
        let loads = self.speed.loads(&e);
        let trace = self.speed.trace(&e);
        let corners = trace.as_ref().and_then(corners::of);
        let align = corners.as_ref().and_then(|c| c.align);
        let kept = trace.and_then(|t| Kept::new(self.fast, &t, align));
        let mut out = self.metrics;
        (out.loads, out.corners) = (loads, corners);
        for ((v, h), rpm) in e.kmh.iter().zip(&e.h).zip(self.rpm.iter().chain(std::iter::repeat(&f64::NAN))) {
            let m = v / 3.6 * h;
            let on = *rpm >= ENGINE_ON_RPM;
            out.duration_s += h;
            out.engine_s += if on { *h } else { 0.0 };
            if !on && *v < PUSH_KMH {
                out.pushed_m += m;
                continue;
            }
            out.distance_m += m;
            out.moving_s += if *v > 5.0 { *h } else { 0.0 };
        }
        out.gps_share = self.speed.fix_share();
        out.max_speed_kmh = pct(e.kmh, 0.998).unwrap_or(0.0);
        // Pushing is in the sources' metres too; keep them parts of the distance.
        let all = out.distance_m + out.pushed_m;
        let part = if all > 0.0 { out.distance_m / all } else { 0.0 };
        out.sources = e.sources;
        out.sources.iter_mut().for_each(|s| s.distance_m *= part);
        out.bridged_m = e.bridged_m * part;
        out.uncertainty_m = e.uncertainty_m * part;
        (out.lockups, out.lockup_s, out.wheelspin_s, out.slide_s) = (e.lockups, e.lockup_s, e.wheelspin_s, e.slide_s);
        (out, kept)
    }
}

fn engine(c: &Channels) -> RunMetrics {
    let n = c.time.len();
    let mut out = RunMetrics { samples: n, ..Default::default() };
    if n < 2 {
        return out;
    }
    let get = |v: &Vec<f64>, i: usize| v.get(i).copied().unwrap_or(f64::NAN);
    out.max_rpm = pct(c.rpm.iter().copied().filter(|v| *v < 20_000.0).collect(), 0.999).unwrap_or(0.0);

    // The odometer channel exists but reads zero in every log so far.
    if let (Some(a), Some(b)) = (c.odometer_km.first(), c.odometer_km.last()) {
        if b > a {
            out.odometer_m = Some((b - a) * 1000.0);
        }
    }
    // -50 / 0 is what a sensor reads before the ECU answers.
    let real = |v: &Vec<f64>, lo: f64, hi: f64| v.iter().copied().filter(|x| *x > lo && *x < hi).collect::<Vec<_>>();
    out.max_coolant_c = pct(real(&c.coolant, 0.0, 160.0), 0.995);
    out.max_oil_temp_c = pct(real(&c.oil_temp, 0.0, 180.0), 0.995);
    out.min_battery_v = pct(real(&c.battery, 5.0, 20.0), 0.005);
    let (mut loaded, mut low) = (0.0, 0.0);
    for i in 1..n {
        let step = c.time[i] - c.time[i - 1];
        if step > 0.0 && step <= MAX_GAP_S && get(&c.rpm, i) > LOADED_RPM {
            loaded += step;
            if get(&c.oil_press, i) < LOW_OIL_KPA {
                low += step;
            }
        }
    }
    out.loaded_s = loaded;
    // A channel that never moves off zero is a missing sensor, not a dry sump.
    out.low_oil_s = c.oil_press.iter().any(|p| *p > LOW_OIL_KPA).then_some(low);
    let press = (0..n).filter(|i| get(&c.rpm, *i) > LOADED_RPM).map(|i| get(&c.oil_press, i)).collect();
    out.min_oil_press_kpa = pct(press, 0.01);
    out
}

/// Same samples, same value: across `.ld` and `.csv`, and across copies.
pub fn fingerprint(c: &Channels) -> String {
    let ms = |t: Option<&f64>| (t.copied().unwrap_or(0.0) * 1000.0).round() as i64;
    let rpm: f64 = c.rpm.iter().filter(|v| v.is_finite()).map(|v| v.round()).sum();
    format!("{}-{}-{}-{}", c.time.len(), ms(c.time.first()), ms(c.time.last()), rpm as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::speed::Source;
    /// 100 Hz for `secs`, each channel constant.
    fn run(secs: usize, rpm: f64, gear: f64, gps: Option<f64>) -> Channels {
        let n = secs * 100 + 1;
        Channels {
            time: (0..n).map(|i| i as f64 / 100.0).collect(),
            rpm: vec![rpm; n],
            gearbox: vec![gear; n],
            // A new value each second, never quite the same twice.
            gps: gps.map(|g| (0..n).map(|i| g + 0.02 * ((i / 100) % 3) as f64).collect()).unwrap_or_default(),
            gps_fix: gps.map(|_| vec![1.0; n]).unwrap_or_default(),
            ..Default::default()
        }
    }
    fn dist(c: &Channels) -> f64 {
        analyse(c, &Options::default()).distance_m
    }
    #[test]
    fn steady_speed_integrates() {
        assert!((dist(&run(60, 6000.0, 60.0, None)) - 1000.0).abs() < 5.0);
    }
    #[test]
    fn raw_gearbox_counts_are_scaled() {
        let mut c = run(60, 6000.0, 60.0 / 8.8, None);
        c.gearbox_raw = true;
        assert!((dist(&c) - 1000.0).abs() < 2.0);
    }
    #[test]
    fn scaling_is_judged_from_the_data_not_the_name() {
        // Old name, unscaled values; new name, values already scaled.
        assert!((dist(&run(60, 7000.0, 60.0 / 8.8, None)) - 1000.0).abs() < 2.0);
        let mut c = run(60, 7000.0, 60.0, None);
        c.gearbox_raw = true;
        assert!((dist(&c) - 1000.0).abs() < 2.0);
    }
    #[test]
    fn gps_wins_where_it_has_a_fix() {
        let m = analyse(&run(60, 6000.0, 66.0, Some(60.0)), &Options::default());
        assert!((m.distance_m - 1000.0).abs() < 2.0);
        // The gearbox read a tenth high: its scale is corrected, not believed.
        let g = m.sources.iter().find(|s| s.source == Source::Gearbox).unwrap();
        assert!((g.scale.unwrap() - 1.0 / 1.1).abs() < 0.01 && g.calibrated);
    }
    #[test]
    fn a_parked_car_at_idle_goes_nowhere() {
        let m = analyse(&run(60, 2600.0, 140.0, None), &Options::default());
        assert_eq!(m.distance_m, 0.0);
    }
    #[test]
    fn pushing_the_car_is_not_mileage() {
        let m = analyse(&run(60, 0.0, 90.0, Some(5.0)), &Options::default());
        assert_eq!(m.distance_m, 0.0);
        assert!((m.pushed_m - 83.3).abs() < 2.0);
    }
    #[test]
    fn coasting_with_the_clutch_in_still_counts() {
        let mut c = run(20, 6000.0, 50.0, None);
        for i in 1000..2001 {
            c.rpm[i] = 2100.0;
        }
        assert!((dist(&c) - 277.8).abs() < 2.0);
    }
    #[test]
    fn a_dropout_adds_nothing() {
        let mut c = run(60, 6000.0, 60.0, None);
        for t in c.time.iter_mut().skip(3000) {
            *t += 100.0;
        }
        assert!((dist(&c) - 1000.0).abs() < 3.0);
    }
    #[test]
    fn low_oil_pressure_is_timed_only_under_load() {
        let mut c = run(60, 6000.0, 60.0, None);
        c.oil_press = vec![350.0; c.time.len()];
        c.oil_press[1000..1500].fill(40.0);
        c.rpm[3000..].fill(2000.0);
        c.oil_press[4000..].fill(40.0);
        let m = analyse(&c, &Options::default());
        assert!((m.low_oil_s.unwrap() - 5.0).abs() < 0.1);
        assert!((m.loaded_s - 30.0).abs() < 0.1);
        assert_eq!(analyse(&run(60, 6000.0, 60.0, None), &Options::default()).low_oil_s, None);
    }
    #[test]
    fn an_empty_log_is_zero() {
        assert_eq!(analyse(&Channels::default(), &Options::default()).distance_m, 0.0);
    }
}
