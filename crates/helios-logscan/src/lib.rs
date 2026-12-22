//! Reads a folder of test-day logs and works out how far the car went.
//!
//! Used by the Paddock module. A run is normally saved three times (`.bin`,
//! `.ld`, `.csv`) and whole folders get copied, so files are grouped by run
//! first and every run carries a content fingerprint for the caller to
//! de-duplicate on.

mod corners;
mod csvlog;
mod distance;
mod folder;
mod grid;
mod history;
mod ld;
mod loads;
mod names;
mod path;
mod speed;

pub use corners::{Corners, GyroRoll, Pot};
pub use distance::{analyse, Options, Reading, RunMetrics};
pub use folder::{scan_folder, FolderScan, RunScan, ScanError};
pub use history::History;
pub use loads::Loads;
pub use names::date_from_name;
pub use path::{path_of, GpsPath};
pub use speed::{day_scales, DayScales, Estimate, Health, Source, SourceReport, Trace};

/// The channels the distance and health figures need, one sample per row.
/// A channel the logger did not record is empty.
#[derive(Debug, Default, Clone)]
pub struct Channels {
    pub time: Vec<f64>,
    pub rpm: Vec<f64>,
    /// Gearbox output speed as logged, before calibration.
    pub gearbox: Vec<f64>,
    /// True when `gearbox` is the raw `v_trans_out` count, which needs scaling.
    pub gearbox_raw: bool,
    pub gps: Vec<f64>,
    pub gps_fix: Vec<f64>,
    /// FL, FR, RL, RR in rpm.
    pub wheels: [Vec<f64>; 4],
    /// The IMU's axes in g, in whatever order the logger has them.
    pub acc: [Vec<f64>; 3],
    /// The IMU is the spring logger's, whose X points across the car. Used only
    /// when a run's own driving does not show which axis is which.
    pub acc_xy: bool,
    /// Degrees a second, left positive.
    pub yaw: Vec<f64>,
    /// The other two gyros, degrees a second, in the order the logger has them.
    pub tilt: [Vec<f64>; 2],
    /// FL, FR, RL, RR damper travel in mm.
    pub dampers: [Vec<f64>; 4],
    pub throttle: Vec<f64>,
    pub lat: Vec<f64>,
    pub lon: Vec<f64>,
    pub odometer_km: Vec<f64>,
    pub coolant: Vec<f64>,
    pub oil_temp: Vec<f64>,
    pub oil_press: Vec<f64>,
    pub battery: Vec<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Slot {
    Time,
    Rpm,
    GearboxRaw,
    Gearbox,
    Gps,
    GpsFix,
    Wheel(u8),
    Acc(u8),
    Yaw,
    YawMilli,
    Tilt(u8),
    TiltMilli(u8),
    AccXy(u8),
    Damper(u8),
    Throttle,
    Lat,
    Lon,
    Odometer,
    Coolant,
    OilTemp,
    OilPress,
    Battery,
}

/// Which figure a logged channel feeds. Three naming schemes are in use: the
/// fall 2026 logger, the spring 2026 `.ld` labels and the spring CSV headers.
///
/// The ECU's own accelerometers (`a_Long_ecu` and the like) are left out on
/// purpose: they are not calibrated. The IMU's axes are only numbered, because
/// one logger names them X and Y; `speed` finds which is which from the driving.
pub(crate) fn slot(name: &str) -> Option<Slot> {
    // "r_engine (rpm)" and "r_engine" are the same channel.
    let n = name.trim().trim_start_matches('\u{feff}');
    let n = n.split(" (").next().unwrap_or(n).trim();
    Some(match n {
        "timestamp" | "Time" | "TS" => Slot::Time,
        "r_engine" | "Engine Speed" | "ENGINE_SPEED" => Slot::Rpm,
        "v_trans_out" => Slot::GearboxRaw,
        "Vehicle Speed" | "GP_SPEED" => Slot::Gearbox,
        "v_car_gps" | "GPS Speed" => Slot::Gps,
        "gps_fix" | "GPS Fix" => Slot::GpsFix,
        "r_FL_wheel" | "FL Wheel RPM" => Slot::Wheel(0),
        "r_FR_wheel" | "FR Wheel RPM" => Slot::Wheel(1),
        "r_RL_wheel" | "RL Wheel RPM" => Slot::Wheel(2),
        "r_RR_wheel" | "RR Wheel RPM" => Slot::Wheel(3),
        "a_Long" => Slot::Acc(0),
        "a_Lat" => Slot::Acc(1),
        "IMU X Accel" => Slot::AccXy(0),
        "IMU Y Accel" => Slot::AccXy(1),
        "a_Vert" | "IMU Z Accel" => Slot::Acc(2),
        "r_Yaw" => Slot::Yaw,
        // Labelled deg/s, logged in thousandths of one.
        "IMU Z Gyro" => Slot::YawMilli,
        "r_Roll" => Slot::Tilt(0),
        "r_Pitch" => Slot::Tilt(1),
        "IMU X Gyro" => Slot::TiltMilli(0),
        "IMU Y Gyro" => Slot::TiltMilli(1),
        "l_FL_damper" | "FL Shock" => Slot::Damper(0),
        "l_FR_damper" | "FR Shock" => Slot::Damper(1),
        "l_RL_damper" | "RL Shock" => Slot::Damper(2),
        "l_RR_damper" | "RR Shock" => Slot::Damper(3),
        "%_TPS" | "Throttle Position" => Slot::Throttle,
        "gps_Lat" | "GPS Latitude" => Slot::Lat,
        "gps_Long" | "GPS Longitude" => Slot::Lon,
        "Accumulated Distance" | "ACCUM_DIST" => Slot::Odometer,
        "t_eng_coolant" | "Engine Coolant Temp" | "ECT" => Slot::Coolant,
        "t_oil" | "Engine Oil Temp" | "OIL_TEMP" => Slot::OilTemp,
        "p_oil" | "Oil Pressure" | "OIL_PRESS" => Slot::OilPress,
        "v_batt" | "Battery Voltage" | "BATTERY" => Slot::Battery,
        _ => return None,
    })
}

/// One log, `.ld` or `.csv`.
pub fn read_log(p: &std::path::Path) -> std::io::Result<Channels> {
    if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("ld")) { ld::read(p) } else { csvlog::read(p) }
}

/// The spring logger keeps a position as ten-millionths of a degree in a whole
/// number that lost its sign.
fn degrees(mut v: Vec<f64>) -> Vec<f64> {
    if v.iter().any(|x| x.abs() > 1000.0) {
        v.iter_mut().for_each(|x| *x = if *x > 2_147_483_648.0 { *x - 4_294_967_296.0 } else { *x } * 1e-7);
    }
    v
}

impl Channels {
    pub(crate) fn put(&mut self, s: Slot, v: Vec<f64>) {
        match s {
            Slot::Time => self.time = v,
            Slot::Rpm => self.rpm = v,
            Slot::GearboxRaw => {
                self.gearbox = v;
                self.gearbox_raw = true;
            }
            Slot::Gearbox => self.gearbox = v,
            Slot::Gps => self.gps = v,
            Slot::GpsFix => self.gps_fix = v,
            Slot::Wheel(k) => self.wheels[usize::from(k)] = v,
            Slot::Acc(k) => self.acc[usize::from(k)] = v,
            Slot::AccXy(k) => {
                self.acc[usize::from(k)] = v;
                self.acc_xy = true;
            }
            Slot::Yaw => self.yaw = v,
            Slot::YawMilli => self.yaw = v.iter().map(|y| y / 1000.0).collect(),
            Slot::Tilt(k) => self.tilt[usize::from(k)] = v,
            Slot::TiltMilli(k) => self.tilt[usize::from(k)] = v.iter().map(|y| y / 1000.0).collect(),
            Slot::Damper(k) => self.dampers[usize::from(k)] = v,
            Slot::Throttle => self.throttle = v,
            Slot::Lat => self.lat = degrees(v),
            Slot::Lon => self.lon = degrees(v),
            Slot::Odometer => self.odometer_km = v,
            Slot::Coolant => self.coolant = v,
            Slot::OilTemp => self.oil_temp = v,
            Slot::OilPress => self.oil_press = v,
            Slot::Battery => self.battery = v,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_spring_loggers_numbers_are_read_as_what_they_are() {
        let mut c = Channels::default();
        for (n, v) in [("GPS Longitude", 3.453e9), ("GPS Latitude", 4.207e8), ("IMU Z Gyro", 85_000.0), ("IMU X Accel", 1.2), ("RL Shock", 4.0)] {
            c.put(slot(n).unwrap(), vec![v]);
        }
        assert!((c.lon[0] + 84.197).abs() < 0.001 && (c.lat[0] - 42.07).abs() < 0.001);
        assert_eq!((c.yaw[0], c.acc[0][0], c.acc_xy, c.dampers[2][0]), (85.0, 1.2, true, 4.0));
        assert!(slot("a_Lat_ecu").is_none());
    }
}
