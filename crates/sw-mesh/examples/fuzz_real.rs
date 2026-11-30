//! Damage copies of real files in memory and decode them. Read only.
//!   fuzz_real <rounds> <file>...
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let rounds: usize = a[1].parse().unwrap();
    let limits = sw_mesh::Limits::default();
    let mut s = 0x9e37_79b9_7f4a_7c15u64;
    let mut next = |n: usize| {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        (s % n.max(1) as u64) as usize
    };
    let mut done = 0;
    for f in &a[2..] {
        let whole = std::fs::read(f).unwrap();
        let st = sw_mesh::container::Streams::open(&whole, &limits);
        let Some(dl) = st.get("Contents/DisplayLists") else { continue };
        let version = st.dl_version();
        for r in 0..rounds {
            let mut d = dl.clone();
            if r % 3 == 0 {
                d.truncate(next(d.len()));
            } else {
                for _ in 0..1 + next(40) {
                    let i = next(d.len());
                    d[i] = next(256) as u8;
                }
            }
            let m = sw_mesh::part::decode_stream(&d, version, &limits);
            let v = sw_mesh::view::choose(&m, None);
            sw_mesh::pack(m, &v, &limits, sw_mesh::Detail::Fast);
            done += 1;
        }
        for _ in 0..rounds / 10 {
            let mut d = whole.clone();
            for _ in 0..1 + next(200) {
                let i = next(d.len());
                d[i] = next(256) as u8;
            }
            let m = sw_mesh::decode(&d, &limits);
            let v = sw_mesh::view::choose(&m, None);
            sw_mesh::pack(m, &v, &limits, sw_mesh::Detail::Fast);
            done += 1;
        }
    }
    println!("{done} damaged copies decoded");
}
