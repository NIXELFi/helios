//! Folder to runs to test sessions.

use crate::corners::Align;
use crate::distance::fingerprint;
use crate::{csvlog, date_from_name, day_scales, ld, path_of, DayScales, GpsPath, History, Options, Reading, RunMetrics};
use rayon::prelude::*;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_DEPTH: usize = 16;
/// Less than this is the car being moved about.
const MIN_HISTORY_M: f64 = 50.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunScan {
    /// Test folder this run belongs to, relative to the scanned folder ("" = itself).
    pub session: String,
    pub name: String,
    /// The file that was read, relative to the scanned folder, forward slashes.
    pub path: String,
    pub format: &'static str,
    pub fingerprint: String,
    /// A folder between the test and its files that is not a format name: the
    /// team files driver days as `4-16-26_DriverSelection/Kaden/ld`.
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

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for e in fs::read_dir(dir)? {
        let e = e?;
        let t = e.file_type()?;
        if t.is_symlink() {
            continue;
        }
        if t.is_dir() {
            if depth < MAX_DEPTH {
                walk(&e.path(), depth + 1, out)?;
            }
        } else {
            out.push(e.path());
        }
    }
    Ok(())
}

fn is_format_folder(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.starts_with("motec") || n.starts_with("raw") || n.starts_with("converted") || matches!(n.as_str(), "ld" | "csv" | "bin" | ".ld" | "data" | "logs")
}

pub fn scan_folder(root: &Path, opt: &Options) -> Result<FolderScan, String> {
    let mut files = Vec::new();
    walk(root, 0, &mut files).map_err(|e| format!("Could not read {}: {e}", root.display()))?;
    let root_name = root.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    // A dated folder is one test. Anything else holds one test per subfolder.
    let single = date_from_name(&root_name).is_some();

    // (session, driver, stem) -> best file. `.ld` over `.csv`; raw only if alone.
    let mut groups: BTreeMap<(String, String, String), BTreeMap<u8, PathBuf>> = BTreeMap::new();
    for f in files {
        let rank = match f.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).as_deref() {
            Some("ld") => 0,
            Some("csv") => 1,
            Some("bin") => 2,
            _ => continue,
        };
        let rel: Vec<String> = f.strip_prefix(root).unwrap_or(&f).iter().map(|s| s.to_string_lossy().into_owned()).collect();
        let dirs = &rel[..rel.len() - 1];
        let session = if single { String::new() } else { dirs.first().cloned().unwrap_or_default() };
        let rest = if single || dirs.is_empty() { dirs } else { &dirs[1..] };
        let driver = rest.iter().find(|d| !is_format_folder(d) && **d != session && date_from_name(d).is_none()).cloned().unwrap_or_default();
        let stem = f.file_stem().map(|s| s.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        groups.entry((session, driver, stem)).or_default().entry(rank).or_insert(f);
    }
    let rel = |p: &Path| p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/");

    let mut unconverted = Vec::new();
    let mut work = Vec::new();
    for ((session, driver, _), files) in groups {
        let readable: Vec<_> = files.iter().filter(|(r, _)| **r < 2).map(|(r, p)| (*r, p.clone())).collect();
        if readable.is_empty() {
            unconverted.extend(files.values().map(|p| rel(p)));
        } else {
            work.push((session, driver, readable));
        }
    }
    // Few at a time: logs run to 200 MB and the app is in use meanwhile.
    let pool = rayon::ThreadPoolBuilder::new().num_threads(4).build().map_err(|e| e.to_string())?;
    let results: Vec<Result<(RunScan, Reading), ScanError>> = pool.install(|| {
        work.par_iter()
            .map(|(session, driver, files)| {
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
    let (mut read, mut errors) = (Vec::new(), Vec::new());
    for r in results {
        match r {
            Ok(r) => read.push(r),
            Err(e) => errors.push(e),
        }
    }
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
            let name = if key.is_empty() { root_name.clone() } else { key.clone() };
            let d = date_from_name(&name);
            SessionScan { key, name, year: d.and_then(|d| d.0), month: d.map(|d| d.1), day: d.map(|d| d.2) }
        })
        .collect();
    Ok(FolderScan { root: root.to_string_lossy().into_owned(), sessions, runs, errors, unconverted })
}
