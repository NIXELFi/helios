//! Test dates out of folder names: `Homecoming_11_21_26`, `4-16-26_Drivers`,
//! `4_25_2026 AeroVal`, `sdm11.14`. The log header's date is when the file was
//! converted, not when the car ran, so the name is the only record.

/// `(year, month, day)`, month first. The year is `None` when the name has none.
pub fn date_from_name(name: &str) -> Option<(Option<i32>, u32, u32)> {
    let nums: Vec<(&str, usize, usize)> = numbers(name);
    let near = |a: &(&str, usize, usize), b: &(&str, usize, usize)| {
        b.1 == a.2 + 1 && matches!(name.as_bytes()[a.2], b'_' | b'-' | b'.' | b'/')
    };
    let md = |a: &str, b: &str| {
        let (m, d) = (a.parse::<u32>().ok()?, b.parse::<u32>().ok()?);
        (a.len() <= 2 && b.len() <= 2 && (1..=12).contains(&m) && (1..=31).contains(&d)).then_some((m, d))
    };
    for w in nums.windows(3) {
        if !near(&w[0], &w[1]) || !near(&w[1], &w[2]) {
            continue;
        }
        if w[0].0.len() == 4 {
            if let (Ok(y), Some((m, d))) = (w[0].0.parse(), md(w[1].0, w[2].0)) {
                return Some((Some(y), m, d));
            }
        }
        if let (Some((m, d)), Ok(y)) = (md(w[0].0, w[1].0), w[2].0.parse::<i32>()) {
            match w[2].0.len() {
                2 => return Some((Some(2000 + y), m, d)),
                4 => return Some((Some(y), m, d)),
                _ => {}
            }
        }
    }
    nums.windows(2).find_map(|w| if near(&w[0], &w[1]) { md(w[0].0, w[1].0).map(|(m, d)| (None, m, d)) } else { None })
}

fn numbers(s: &str) -> Vec<(&str, usize, usize)> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if !b[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let from = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        out.push((&s[from..i], from, i));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_teams_folder_names() {
        assert_eq!(date_from_name("Homecoming_11_21_26"), Some((Some(2026), 11, 21)));
        assert_eq!(date_from_name("SDM26 Test 11_16_26"), Some((Some(2026), 11, 16)));
        assert_eq!(date_from_name("4-16-26_DriverSelection"), Some((Some(2026), 4, 16)));
        assert_eq!(date_from_name("4_25_2026 AeroVal"), Some((Some(2026), 4, 25)));
        assert_eq!(date_from_name("sdm11.14"), Some((None, 11, 14)));
        assert_eq!(date_from_name("2026-05-02 aero"), Some((Some(2026), 5, 2)));
        assert_eq!(date_from_name("driver_tryout"), None);
        assert_eq!(date_from_name("SDM26 Testing"), None);
    }
}
