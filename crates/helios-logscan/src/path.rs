//! The line a car drove, thinned enough to keep and to draw.

use crate::Channels;
use serde::Serialize;

const BIN_S: f64 = 0.1;
/// Positions are logged to about half a metre; closer points are only noise.
const STEP_M: f64 = 3.0;
/// Farther than this between two readings is a lost fix, not driving.
const JUMP_M: f64 = 25.0;
const M_PER_DEG: f64 = 111_195.0;
/// Shorter than this is a parked car wandering.
const MIN_LENGTH_M: f64 = 60.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpsPath {
    pub lat: f64,
    pub lon: f64,
    /// East and north of `lat`/`lon` in decimetres, then km/h. A speed of -1
    /// starts a new stroke.
    pub points: Vec<[i32; 3]>,
}

pub fn path_of(c: &Channels) -> Option<GpsPath> {
    let n = c.time.len().min(c.lat.len()).min(c.lon.len());
    let fixed = |i: usize| c.lat[i].is_finite() && c.lon[i].is_finite() && c.lat[i] != 0.0 && c.lon[i] != 0.0 && c.gps_fix.get(i).is_none_or(|f| *f >= 1.0);
    let first = (0..n).find(|i| fixed(*i))?;
    let (lat, lon) = (c.lat[first], c.lon[first]);
    let east = M_PER_DEG * lat.to_radians().cos();

    let mut points: Vec<[i32; 3]> = Vec::new();
    let mut length = 0.0;
    let mut at: Option<(f64, f64)> = None;
    let (mut x, mut y, mut v, mut k, mut t0) = (0.0, 0.0, 0.0, 0.0, c.time[first]);
    for i in first..n {
        if fixed(i) {
            x += (c.lon[i] - lon) * east;
            y += (c.lat[i] - lat) * M_PER_DEG;
            v += c.gps.get(i).copied().filter(|s| s.is_finite()).unwrap_or(0.0);
            k += 1.0;
        }
        if c.time[i] - t0 < BIN_S {
            continue;
        }
        t0 = c.time[i];
        if k == 0.0 {
            at = None;
            continue;
        }
        let (px, py, ps) = (x / k, y / k, v / k);
        (x, y, v, k) = (0.0, 0.0, 0.0, 0.0);
        let moved = at.map(|(ax, ay)| (px - ax).hypot(py - ay));
        if moved.is_some_and(|d| d < STEP_M) {
            continue;
        }
        let dm = |m: f64| (m * 10.0).round() as i32;
        let start = moved.is_none_or(|d| d > JUMP_M);
        if !start {
            length += moved.unwrap_or(0.0);
        }
        points.push([dm(px), dm(py), if start { -1 } else { ps.round().max(0.0) as i32 }]);
        at = Some((px, py));
    }
    (length >= MIN_LENGTH_M).then_some(GpsPath { lat, lon, points })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn drive(secs: usize, step_deg: f64) -> Channels {
        let n = secs * 100;
        Channels {
            time: (0..n).map(|i| i as f64 / 100.0).collect(),
            lat: (0..n).map(|i| 33.0 + i as f64 * step_deg).collect(),
            lon: vec![-111.0; n],
            gps: vec![36.0; n],
            gps_fix: vec![1.0; n],
            ..Default::default()
        }
    }
    #[test]
    fn a_straight_line_is_thinned_and_keeps_its_length() {
        // 10 m/s for 60 s, due north.
        let p = path_of(&drive(60, 0.1 / M_PER_DEG)).unwrap();
        assert!(p.points.len() < 205, "{}", p.points.len());
        let last = p.points.last().unwrap();
        assert!((last[1] - 6000).abs() < 40, "{last:?}");
        assert_eq!((last[0], last[2]), (0, 36));
    }
    #[test]
    fn a_lost_fix_lifts_the_pen() {
        let mut c = drive(60, 0.1 / M_PER_DEG);
        c.lat[2000..4000].fill(0.0);
        let p = path_of(&c).unwrap();
        assert_eq!(p.points.iter().filter(|q| q[2] == -1).count(), 2);
    }
    #[test]
    fn a_parked_car_has_no_line() {
        assert_eq!(path_of(&drive(60, 0.0)), None);
        assert_eq!(path_of(&Channels::default()), None);
    }
}
