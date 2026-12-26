//! Folder to runs to test sessions.

use crate::corners::Align;
use crate::distance::fingerprint;
use crate::{csvlog, date_from_name, day_scales, ld, path_of, DayScales, GpsPath, History, Options, Reading, RunMetrics};
use rayon::prelude::*;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_DEPTH: usize = 16;
/// Less than this is the car being moved about.
const MIN_HISTORY_M: f64 = 50.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunScan {
    /// Test folder this run belongs to, relative to the scanned folder, forward
    /// slashes ("" = itself).
    pub session: String,
    pub name: String,
    /// The file that was read, relative to the scanned folder, forward slashes.
    pub path: String,
    pub format: &'static str,
    pub fingerprint: String,
    /// A folder between the test and its files that is not a format name: the
    /// team files driver days as `4-16-26_DriverSelection/Sam/ld`.
    pub driver_hint: Option<String>,
    pub metrics: RunMetrics,
    /// Where the car went, when the log has GPS positions.
    pub gps_path: Option<GpsPath>,
    /// The driving itself, for counting load cycles. `None` when it did not drive.
    pub history: Option<History>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanError {
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionScan {
    pub key: String,
    pub name: String,
    pub year: Option<i32>,
    pub month: Option<u32>,
    pub day: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderScan {
    pub root: String,
    pub sessions: Vec<SessionScan>,
    pub runs: Vec<RunScan>,
    pub errors: Vec<ScanError>,
    /// Raw logger files that have no `.ld` or `.csv` beside them.
    pub unconverted: Vec<String>,
}

/// What most of a day's runs say. Pushed in reads higher when none can tell.
fn usual(mut v: Vec<Align>) -> Align {
    let most = |yes: usize| yes * 2 > v.len();
    let (down, swapped) = (most(v.iter().filter(|a| a.sign < 0.0).count()), most(v.iter().filter(|a| a.front_swapped).count()));
    v.sort_by_key(|a| a.late);
    Align { late: v.get(v.len() / 2).map_or(0, |a| a.late), sign: if down { -1.0 } else { 1.0 }, front_swapped: swapped }
}

/// A folder that cannot be opened is told of, and the rest is still read.
fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>, bad: &mut Vec<(PathBuf, String)>) {
    let entries = match fs::read_dir(dir) {
        Ok(v) => v,
        Err(e) => return bad.push((dir.to_path_buf(), e.to_string())),
    };
    for e in entries {
        let (e, t) = match e.and_then(|e| e.file_type().map(|t| (e, t))) {
            Ok(v) => v,
            Err(e) => {
                bad.push((dir.to_path_buf(), e.to_string()));
                continue;
            }
        };
        if t.is_symlink() {
            continue;
        }
        if !t.is_dir() {
            out.push(e.path());
        } else if depth < MAX_DEPTH {
            walk(&e.path(), depth + 1, out, bad);
        } else {
            bad.push((e.path(), "It is too many folders deep.".into()));
        }
    }
}

fn is_format_folder(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.starts_with("motec") || n.starts_with("raw") || n.starts_with("converted") || matches!(n.as_str(), "ld" | "csv" | "bin" | ".ld" | "data" | "logs")
}

/// Session, the folders in it that are not a format, and the file's stem.
type Place = (String, Vec<String>, String);
type Date = (Option<i32>, u32, u32);
fn same_day(a: Date, b: Date) -> bool {
    (a.1, a.2) == (b.1, b.2) && (a.0 == b.0 || a.0.is_none() || b.0.is_none())
}

/// How many of these folders lead to the test day: down to the nearest dated
/// one, or the first when none is.
fn day_depth(dirs: &[String]) -> usize {
    let mut day: Option<(usize, Date)> = None;
    for (i, d) in dirs.iter().enumerate() {
        let Some(date) = date_from_name(d) else { continue };
        // Inside a day, its own date again is the same day, and a name with no
        // year is as likely a range of runs ("runs 1-5").
        if day.is_none_or(|(_, on)| date.0.is_some() && !same_day(on, date)) {
            day = Some((i + 1, date));
        }
    }
    day.map_or(dirs.len().min(1), |d| d.0)
}

pub fn scan_folder(root: &Path, opt: &Options) -> Result<FolderScan, String> {
    fs::read_dir(root).map_err(|e| format!("Could not read {}: {e}", root.display()))?;
    let (mut files, mut shut) = (Vec::new(), Vec::new());
    walk(root, 0, &mut files, &mut shut);
    let root_name = root.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    // A dated folder is one test. Anything else holds one test per dated folder
    // in it, or per subfolder where there is no date.
    let single = date_from_name(&root_name).is_some();

    // A `.ld` goes before the `.csv` beside it; raw only if alone.
    let mut groups: BTreeMap<Place, BTreeMap<u8, Vec<PathBuf>>> = BTreeMap::new();
    for f in files {
        let rank = match f.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).as_deref() {
            Some("ld") => 0,
            Some("csv") => 1,
            Some("bin") => 2,
            _ => continue,
        };
        let rel: Vec<String> = f.strip_prefix(root).unwrap_or(&f).iter().map(|s| s.to_string_lossy().into_owned()).collect();
        let dirs = &rel[..rel.len() - 1];
        let (to_day, rest) = dirs.split_at(if single { 0 } else { day_depth(dirs) });
        let day = date_from_name(to_day.last().unwrap_or(&root_name));
        let again = |d: &str| day.zip(date_from_name(d)).is_some_and(|(a, b)| same_day(a, b));
        let place = rest.iter().filter(|d| !is_format_folder(d) && !again(d)).cloned().collect();
        let stem = f.file_stem().map(|s| s.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        groups.entry((to_day.join("/"), place, stem)).or_default().entry(rank).or_default().push(f);
    }
    let rel = |p: &Path| p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/");

    let mut unconverted = Vec::new();
    let mut work = Vec::new();
    for ((session, place, _), mut files) in groups {
        let (lds, csvs) = (files.remove(&0).unwrap_or_default(), files.remove(&1).unwrap_or_default());
        if lds.is_empty() && csvs.is_empty() {
            unconverted.extend(files.values().flatten().map(|p| rel(p)));
            continue;
        }
        let folder = session.rsplit('/').next().unwrap_or_default();
        let driver = place.into_iter().find(|d| d != folder && date_from_name(d).is_none()).unwrap_or_default();
        // One `.csv` beside a `.ld` is the same run, read only if the `.ld` cannot
        // be. More than one may be other runs.
        let alone = if lds.is_empty() || csvs.len() > 1 { csvs.clone() } else { Vec::new() };
        for p in lds {
            let files = std::iter::once((0, p)).chain(csvs.iter().map(|c| (1, c.clone()))).collect();
            work.push((session.clone(), driver.clone(), files));
        }
        work.extend(alone.into_iter().map(|p| (session.clone(), driver.clone(), vec![(1, p)])));
    }
    // Few at a time: logs run to 200 MB and the app is in use meanwhile.
    let pool = rayon::ThreadPoolBuilder::new().num_threads(4).build().map_err(|e| e.to_string())?;
    let results: Vec<Result<(RunScan, Reading), ScanError>> = pool.install(|| {
        work.par_iter()
            .map(|(session, driver, files): &(String, String, Vec<(u8, PathBuf)>)| {
                let mut why = String::new();
                for (rank, p) in files {
                    let read = if *rank == 0 { ld::read(p) } else { csvlog::read(p) };
                    match read {
                        Ok(c) => {
                            let run = RunScan {
                                session: session.clone(),
                                name: p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
                                path: rel(p),
                                format: if *rank == 0 { "ld" } else { "csv" },
                                fingerprint: fingerprint(&c),
                                driver_hint: (!driver.is_empty()).then(|| driver.clone()),
                                metrics: RunMetrics::default(),
                                gps_path: path_of(&c),
                                history: None,
                            };
                            return Ok((run, Reading::new(&c, opt)));
                        }
                        Err(e) => why = e.to_string(),
                    }
                }
                Err(ScanError { path: rel(&files[0].1), message: why })
            })
            .collect()
    });
    let mut read = Vec::new();
    let mut errors: Vec<ScanError> = shut.into_iter().map(|(p, message)| ScanError { path: rel(&p), message }).collect();
    for r in results {
        match r {
            Ok(r) => read.push(r),
            Err(e) => errors.push(e),
        }
    }
    // The same samples under the same name and driver are one run, saved twice.
    let id = |r: &RunScan| (r.session.clone(), r.driver_hint.clone(), r.name.to_lowercase(), r.fingerprint.clone());
    let mut best: HashMap<_, (bool, usize)> = HashMap::new();
    for (i, (r, _)) in read.iter().enumerate() {
        let me = (r.format != "ld", i);
        best.entry(id(r)).and_modify(|b| *b = me.min(*b)).or_insert(me);
    }
    let mut i = 0;
    read.retain(|(r, _)| {
        i += 1;
        best[&id(r)].1 == i - 1
    });
    // A run with no GPS takes its sensor scales from the day's runs that had it.
    let mut days: BTreeMap<String, DayScales> = BTreeMap::new();
    for key in read.iter().map(|r| r.0.session.clone()).collect::<std::collections::BTreeSet<_>>() {
        let scales = day_scales(read.iter().filter(|r| r.0.session == key).map(|r| r.1.speed()));
        days.insert(key, scales);
    }
    let done: Vec<_> = pool.install(|| {
        read.into_par_iter()
            .map(|(mut run, r)| {
                let (metrics, kept) = r.finish_with_history(&days[&run.session]);
                run.metrics = metrics;
                (run, kept)
            })
            .collect()
    });
    // How the dampers are wired shows only in corners. A run without any goes
    // by the rest of its test day.
    let mut wired: BTreeMap<String, Vec<Align>> = BTreeMap::new();
    for (run, k) in &done {
        wired.entry(run.session.clone()).or_default().extend(k.as_ref().and_then(|k| k.align));
    }
    let wired: BTreeMap<String, Align> = wired.into_iter().map(|(day, v)| (day, usual(v))).collect();
    let runs: Vec<RunScan> = pool.install(|| {
        done.into_par_iter()
            .map(|(mut run, k)| {
                run.history = k.filter(|_| run.metrics.distance_m >= MIN_HISTORY_M).map(|k| k.pack(k.align.unwrap_or(wired[&run.session])));
                run
            })
            .collect()
    });
    let mut keys: Vec<String> = runs.iter().map(|r| r.session.clone()).collect();
    keys.dedup();
    let sessions = keys
        .into_iter()
        .map(|key| {
            let name = if key.is_empty() { root_name.clone() } else { key.rsplit('/').next().unwrap_or_default().to_owned() };
            let d = date_from_name(&name);
            SessionScan { key, name, year: d.and_then(|d| d.0), month: d.map(|d| d.1), day: d.map(|d| d.2) }
        })
        .collect();
    Ok(FolderScan { root: root.to_string_lossy().into_owned(), sessions, runs, errors, unconverted })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder of its own, gone when the test is.
    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str, files: &[(&str, u32)]) -> Self {
            let d = Dir(std::env::temp_dir().join(format!("helios-logscan-{}-{name}", std::process::id())).join("Testing"));
            let _ = fs::remove_dir_all(d.0.parent().unwrap());
            fs::create_dir_all(&d.0).unwrap();
            for (p, rpm) in files {
                d.put(p, *rpm);
            }
            d
        }
        /// Logs of the same rpm hold the same samples. A `.ld` here is not a real one.
        fn put(&self, p: &str, rpm: u32) {
            let f = self.0.join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            let rows: String = (0..50).map(|i| format!("{},{rpm}\n", f64::from(i) / 10.0)).collect();
            fs::write(f, format!("Time,r_engine\n{rows}")).unwrap();
        }
        fn scan(&self, sub: &str) -> FolderScan {
            scan_folder(&self.0.join(sub), &Options::default()).unwrap()
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.0.parent().unwrap());
        }
    }
    fn days(s: &FolderScan) -> Vec<(&str, [Option<i32>; 3])> {
        s.sessions.iter().map(|x| (x.key.as_str(), [x.year, x.month.map(|v| v as i32), x.day.map(|v| v as i32)])).collect()
    }
    fn runs(s: &FolderScan) -> Vec<(&str, &str, Option<&str>)> {
        s.runs.iter().map(|r| (r.session.as_str(), r.path.as_str(), r.driver_hint.as_deref())).collect()
    }

    #[test]
    fn day_folders_inside_a_year_folder_are_days_of_their_own() {
        let d = Dir::new("year", &[("2026/11_14_26/1.csv", 1000), ("2026/11_16_26/1.csv", 2000), ("2026/11_16_26/Sam/csv/2.csv", 3000)]);
        let s = d.scan("");
        assert_eq!(days(&s), [("2026/11_14_26", [Some(2026), Some(11), Some(14)]), ("2026/11_16_26", [Some(2026), Some(11), Some(16)])]);
        assert_eq!(s.sessions[0].name, "11_14_26");
        assert_eq!(runs(&s), [("2026/11_14_26", "2026/11_14_26/1.csv", None), ("2026/11_16_26", "2026/11_16_26/1.csv", None), ("2026/11_16_26", "2026/11_16_26/Sam/csv/2.csv", Some("Sam"))]);
    }
    #[test]
    fn a_full_date_inside_another_day_is_a_day_of_its_own() {
        let d = Dir::new("nested", &[("Week 11_14_26/1.csv", 1000), ("Week 11_14_26/11_16_26/1.csv", 2000)]);
        assert_eq!(days(&d.scan("")).iter().map(|x| x.0).collect::<Vec<_>>(), ["Week 11_14_26", "Week 11_14_26/11_16_26"]);
    }
    #[test]
    fn the_layouts_the_team_uses_keep_their_keys() {
        let d = Dir::new("keys", &[
            ("4-16-26_DriverSelection/Sam/ld/1.csv", 1000), ("4-16-26_DriverSelection/Alex/csv/1.csv", 2000),
            // The day again, and a range of runs, are not other days.
            ("Homecoming_11_21_26/CSV 11_21_26/1.csv", 3000), ("Homecoming_11_21_26/runs 1-5/2.csv", 4000),
            ("Brake test/3.csv", 5000), ("4.csv", 6000),
        ]);
        let s = d.scan("");
        assert_eq!(days(&s).iter().map(|x| x.0).collect::<Vec<_>>(), ["", "4-16-26_DriverSelection", "Brake test", "Homecoming_11_21_26"]);
        assert_eq!(s.runs.iter().map(|r| r.driver_hint.as_deref().unwrap_or("")).collect::<Vec<_>>(), ["", "Alex", "Sam", "", "", ""]);
        // The dated folder itself.
        let s = d.scan("4-16-26_DriverSelection");
        assert_eq!(days(&s), [("", [Some(2026), Some(4), Some(16)])]);
        assert_eq!(runs(&s), [("", "Alex/csv/1.csv", Some("Alex")), ("", "Sam/ld/1.csv", Some("Sam"))]);
    }
    #[test]
    fn two_logs_of_one_name_in_one_day_are_both_kept() {
        let d = Dir::new("same", &[
            ("11_14_26/Sam/morning/1.csv", 1000), ("11_14_26/Sam/evening/1.csv", 2000),
            ("11_14_26/data/2.csv", 3000), ("11_14_26/csv/2.csv", 4000),
            // The same samples again are one run.
            ("11_14_26/data/3.csv", 5000), ("11_14_26/csv/3.csv", 5000),
        ]);
        let s = d.scan("");
        assert_eq!(s.runs.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["2", "2", "3", "1", "1"]);
        assert!(s.errors.is_empty());
        assert_eq!(d.scan("11_14_26").runs.len(), 5);
    }
    #[test]
    fn a_csv_stands_in_for_the_ld_beside_it() {
        let d = Dir::new("pair", &[("11_14_26/ld/1.ld", 1000), ("11_14_26/csv/1.csv", 1000), ("11_14_26/raw/1.bin", 1), ("11_14_26/raw/2.bin", 1)]);
        let s = d.scan("");
        assert_eq!(runs(&s), [("11_14_26", "11_14_26/csv/1.csv", None)]);
        assert!(s.errors.is_empty());
        assert_eq!(s.unconverted, ["11_14_26/raw/2.bin"]);
    }
    #[test]
    fn a_folder_that_cannot_be_opened_is_reported_and_the_rest_is_read() {
        let d = Dir::new("shut", &[("11_14_26/1.csv", 1000), ("11_16_26/1.csv", 2000)]);
        let shut = d.0.join("11_16_26");
        lock(&shut, true);
        let s = scan_folder(&d.0, &Options::default());
        lock(&shut, false);
        let s = s.unwrap();
        assert_eq!(runs(&s), [("11_14_26", "11_14_26/1.csv", None)]);
        assert_eq!(s.errors.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), ["11_16_26"]);
        assert!(scan_folder(&d.0.join("not here"), &Options::default()).is_err());
    }
    #[cfg(windows)]
    fn lock(p: &Path, on: bool) {
        // Everyone, by its number: the name is translated.
        let a: &[&str] = if on { &["/deny", "*S-1-1-0:(RD)"] } else { &["/remove:d", "*S-1-1-0"] };
        assert!(std::process::Command::new("icacls").arg(p).args(a).output().unwrap().status.success());
    }
    #[cfg(unix)]
    fn lock(p: &Path, on: bool) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(p, fs::Permissions::from_mode(if on { 0o000 } else { 0o755 })).unwrap();
    }
}
