//! What a run did to the car over time, small enough to keep with its record.
//!
//! Counting cycles, mean loads and frequencies all need the load as it went up
//! and down, and which load depends on the setup and on what is being asked. So
//! the driving itself is kept: the four dampers at 100 Hz, and g and speed at
//! 20 Hz, which is more than the accelerometer updates. A test day comes to a
//! few hundred kilobytes, and nothing has to be read from the logs again.

use crate::corners::Align;
use crate::grid::{median_of, DT, MAX_GAP_S};
use crate::speed::Trace;
use crate::Channels;
use base64::Engine;
use serde::Serialize;
use std::io::Write;

/// Samples a second of the dampers, and of g and speed.
pub const HZ: usize = 100;
const SLOW: usize = 5;
/// Steps the numbers are stored in: mm, g, m/s. `history.ts` has the same.
const STEP_MM: f64 = 0.05;
const STEP_G: f64 = 0.005;
const STEP_MS: f64 = 0.05;
const DRIVING_MS: f64 = 3.0;
/// Stops shorter than this stay in, and stretches shorter than this are left out.
const STOP_S: f64 = 2.0;
/// Further than this from both neighbours is a bad sample, not a bump.
const SPIKE_MM: f64 = 10.0;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    /// Damper samples, 100 a second. g and speed have a fifth as many.
    pub n: usize,
    /// Where each stretch of driving starts, in damper samples.
    pub starts: Vec<usize>,
    /// How many times a second the accelerometer gave a new reading.
    pub imu_hz: f64,
    /// Which dampers worked: FL, FR, RL, RR.
    pub dampers: [bool; 4],
    /// Zlib, then base64, of: FL, FR, RL, RR (pushed in, mm from where it sits
    /// driving straight), g left, g forward, speed. Each is the change from the
    /// sample before, zigzagged to 16 bits, all low bytes and then all high.
    pub data: String,
}

/// The dampers at 100 Hz, against logged time with the dropouts closed up.
#[derive(Debug, Default)]
pub(crate) struct Fast {
    dampers: [Vec<f32>; 4],
    /// Samples that follow a dropout.
    gaps: Vec<usize>,
    imu_hz: f64,
}

impl Fast {
    pub fn new(c: &Channels) -> Self {
        let len = c.time.len();
        let mut out = Fast::default();
        if len < 2 {
            return out;
        }
        // Which 10 ms step each sample falls in.
        let (mut at, mut t) = (vec![0usize; len], 0.0);
        for (i, at) in at.iter_mut().enumerate().skip(1) {
            let step = c.time[i] - c.time[i - 1];
            if step > 0.0 && step <= MAX_GAP_S {
                t += step;
            } else if step != 0.0 {
                out.gaps.push((t * HZ as f64 + 1e-6) as usize);
            }
            *at = (t * HZ as f64 + 1e-6) as usize;
        }
        let n = at[len - 1] + 1;
        let fresh = c.acc[0].windows(2).filter(|w| w[0] != w[1] && w[1].is_finite()).count();
        out.imu_hz = if t > 1.0 { fresh as f64 / t } else { 0.0 };
        for (dst, src) in out.dampers.iter_mut().zip(&c.dampers) {
            if src.len() < len {
                continue;
            }
            let (mut sum, mut k) = (vec![0.0f64; n], vec![0u32; n]);
            for i in 0..len {
                let x = src[i];
                let (a, b) = (src[i.saturating_sub(1)], src[(i + 1).min(len - 1)]);
                let spike = (x - a).abs() > SPIKE_MM && (x - b).abs() > SPIKE_MM && (x > a) == (x > b);
                if x.is_finite() && !spike {
                    sum[at[i]] += x;
                    k[at[i]] += 1;
                }
            }
            // Steps nothing fell in lie on the line between their neighbours.
            let mut v = vec![f32::NAN; n];
            let mut last: Option<usize> = None;
            for i in (0..n).filter(|i| k[*i] > 0) {
                v[i] = (sum[i] / f64::from(k[i])) as f32;
                let (from, a) = last.map_or((0, v[i]), |j| (j + 1, v[j]));
                let gap = (i + 1 - from) as f32;
                let b = v[i];
                (from..i).for_each(|j| v[j] = a + (b - a) * (j + 1 - from) as f32 / gap);
                last = Some(i);
            }
            if let Some(j) = last {
                let x = v[j];
                v[j..].fill(x);
                *dst = v;
            }
        }
        out
    }
}

/// A run's driving, before the test day has said how its dampers are wired.
pub(crate) struct Kept {
    fast: Fast,
    /// `[from, to)` in 20 Hz steps.
    stretches: Vec<(usize, usize)>,
    /// Left g, forward g, m/s at 20 Hz.
    slow: [Vec<f64>; 3],
    pub align: Option<Align>,
}

impl Kept {
    pub fn new(fast: Fast, t: &Trace, align: Option<Align>) -> Option<Self> {
        // The grid's steps are 50 ms or a little over. Put them on an even clock.
        let end: Vec<f64> = t.h.iter().scan(0.0, |s, h| { *s += h; Some(*s) }).collect();
        let n = (end.last()? / DT) as usize;
        let mut j = 0;
        let from: Vec<usize> = (0..n).map(|i| {
            while j + 1 < end.len() && end[j] < (i as f64 + 0.5) * DT {
                j += 1;
            }
            j
        }).collect();
        let even = |v: &[f64]| from.iter().map(|j| v[*j]).collect::<Vec<_>>();
        let (lat, long, v) = (even(&t.lat), even(&t.long), even(&t.v));
        let on: Vec<bool> = from.iter().zip(&v).map(|(j, v)| *v > DRIVING_MS && !t.still[*j]).collect();
        let short = (STOP_S / DT) as usize;
        let mut stretches: Vec<(usize, usize)> = Vec::new();
        for i in (0..n).filter(|i| on[*i]) {
            match stretches.last_mut() {
                Some(s) if i - s.1 < short && !fast.gaps.iter().any(|g| (s.1 * SLOW - SLOW..i * SLOW).contains(g)) => s.1 = i + 1,
                _ => stretches.push((i, i + 1)),
            }
        }
        stretches.retain(|s| s.1 - s.0 >= short);
        (!stretches.is_empty()).then_some(Self { fast, stretches, slow: [lat, long, v], align })
    }

    pub fn pack(&self, a: Align) -> History {
        let n = self.stretches.iter().map(|s| s.1 - s.0).sum::<usize>() * SLOW;
        let mut starts = Vec::new();
        let mut at = 0;
        for s in &self.stretches {
            starts.push(at);
            at += (s.1 - s.0) * SLOW;
        }
        let steps = || self.stretches.iter().flat_map(|s| s.0..s.1);
        let calm: Vec<bool> = steps().map(|i| self.slow[0][i].abs() < 0.15 && self.slow[1][i].abs() < 0.15).collect();
        let mut works = [false; 4];
        let mut bytes = Vec::with_capacity(n * 10);
        for (k, works) in works.iter_mut().enumerate() {
            let src = &self.fast.dampers[match (k, a.front_swapped) { (0, true) => 1, (1, true) => 0, _ => k }];
            let x: Vec<f64> = steps().flat_map(|i| (0..SLOW).map(move |j| i * SLOW + j)).map(|i| src.get(i.saturating_add_signed(a.late * SLOW as isize)).or(src.last()).map_or(f64::NAN, |x| f64::from(*x) * a.sign)).collect();
            *works = moves(&x);
            if *works {
                let zero = median_of(x.iter().enumerate().filter(|(i, _)| calm[i / SLOW]).map(|x| *x.1).collect()).or_else(|| median_of(x.clone())).unwrap_or(0.0);
                plane(&mut bytes, x.iter().map(|x| (x - zero) / STEP_MM));
            }
        }
        for (v, step) in self.slow.iter().zip([STEP_G, STEP_G, STEP_MS]) {
            plane(&mut bytes, steps().map(|i| v[i] / step));
        }
        let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
        let packed = z.write_all(&bytes).and_then(|()| z.finish()).unwrap_or_default();
        History { n, starts, imu_hz: (self.fast.imu_hz * 10.0).round() / 10.0, dampers: works, data: base64::engine::general_purpose::STANDARD.encode(packed) }
    }
}

/// A damper that is stuck, missing or reading rubbish says nothing.
fn moves(x: &[f64]) -> bool {
    let mut v: Vec<f64> = x.iter().copied().filter(|x| x.is_finite()).collect();
    if v.len() < x.len() || v.len() < 100 {
        return false;
    }
    v.sort_by(f64::total_cmp);
    let at = |p: usize| v[(v.len() - 1) * p / 100];
    at(95) - at(5) > 1.0 && at(99) - at(1) < 80.0
}

fn plane(out: &mut Vec<u8>, v: impl Iterator<Item = f64>) {
    let mut last = 0i32;
    let z: Vec<u16> = v.map(|x| {
        let q = if x.is_finite() { x.round().clamp(-16_000.0, 16_000.0) as i32 } else { last };
        let d = q - last;
        last = q;
        ((d << 1) ^ (d >> 31)) as u16
    }).collect();
    out.extend(z.iter().map(|z| *z as u8));
    out.extend(z.iter().map(|z| (z >> 8) as u8));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn unpack(h: &History) -> Vec<Vec<f64>> {
        let z = base64::engine::general_purpose::STANDARD.decode(&h.data).unwrap();
        let mut b = Vec::new();
        flate2::read::ZlibDecoder::new(&z[..]).read_to_end(&mut b).unwrap();
        let (mut at, mut out) = (0, Vec::new());
        let sizes = h.dampers.iter().filter(|d| **d).map(|_| (h.n, STEP_MM)).chain([(h.n / SLOW, STEP_G), (h.n / SLOW, STEP_G), (h.n / SLOW, STEP_MS)]);
        for (n, step) in sizes.collect::<Vec<_>>() {
            let mut q = 0i32;
            out.push((0..n).map(|i| {
                let z = u32::from(b[at + i]) | u32::from(b[at + n + i]) << 8;
                q += (z >> 1) as i32 ^ -((z & 1) as i32);
                f64::from(q) * step
            }).collect());
            at += 2 * n;
        }
        assert_eq!(at, b.len());
        out
    }

    /// 60 s at 250 Hz, driving from 10 s to 50 s, with the dampers 0.3 s behind.
    fn drive() -> (Channels, Trace) {
        let n = 15_000;
        let time: Vec<f64> = (0..n).map(|i| i as f64 / 250.0).collect();
        let bump = |t: f64| 10.0 * (t * 1.1).sin() + 3.0 * (t * 2.0 * std::f64::consts::PI * 12.0).sin();
        let d = |k: f64| time.iter().map(|t| 40.0 - k * bump(t - 0.3)).collect::<Vec<_>>();
        let mut dampers = [d(-1.0), d(1.0), d(-0.8), vec![5.0; n]];
        dampers[0][6000] = 400.0;
        let c = Channels { acc: [time.iter().map(|t| (t * 10.0).floor()).collect(), vec![], vec![]], time, dampers, ..Default::default() };
        let m = 1200;
        let at = |i: usize| i as f64 * DT;
        let t = Trace {
            h: vec![DT; m], v: (0..m).map(|i| if (200..1000).contains(&i) { 15.0 } else { 0.0 }).collect(),
            lat: (0..m).map(|i| (at(i) * 1.1).sin()).collect(), long: vec![0.0; m], still: vec![false; m], ..Default::default()
        };
        (c, t)
    }

    #[test]
    fn bumps_up_to_tens_of_hertz_survive_and_line_up_with_the_g() {
        let (c, t) = drive();
        let k = Kept::new(Fast::new(&c), &t, None).unwrap();
        let h = k.pack(Align { late: 6, sign: -1.0, front_swapped: true });
        assert_eq!((h.n, h.starts.as_slice(), h.dampers), (4000, &[0][..], [true, true, true, false]));
        assert!((h.imu_hz - 10.0).abs() < 0.3, "{}", h.imu_hz);
        let p = unpack(&h);
        assert_eq!(p.len(), 6);
        // Swapped wires: the first plane is what was logged as front right.
        let (mut worst, w) = (0.0f64, 2.0 * std::f64::consts::PI * 12.0);
        for (i, x) in p[0].iter().enumerate() {
            let t = 10.0 + (i as f64 + 0.5) / 100.0;
            worst = worst.max((x - (10.0 * (t * 1.1).sin() + 3.0 * (t * w).sin())).abs());
        }
        assert!(worst < 1.2, "{worst}");
        // The one bad sample is gone.
        assert!(p[1].iter().all(|x| x.abs() < 14.0));
        assert!((p[5][100] - 15.0).abs() < 0.03 && (p[3][100] - (15.0f64 * 1.1).sin()).abs() < 0.06);
    }

    #[test]
    fn a_dropout_splits_the_driving_and_a_parked_car_has_none() {
        let (mut c, mut t) = drive();
        c.time.iter_mut().skip(7500).for_each(|x| *x += 60.0);
        let h = Kept::new(Fast::new(&c), &t, None).unwrap().pack(Align { late: 0, sign: 1.0, front_swapped: false });
        assert_eq!(h.starts.len(), 2);
        t.v.fill(0.0);
        assert!(Kept::new(Fast::new(&c), &t, None).is_none());
    }
}
