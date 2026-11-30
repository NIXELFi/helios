//! Print the references of SolidWorks files, for checking. Read only.
//! Usage: `dump_refs <file>...` or `dump_refs @list.txt`.
fn main() {
    for a in std::env::args().skip(1) {
        let files: Vec<String> = match a.strip_prefix('@') {
            Some(l) => std::fs::read_to_string(l).unwrap().lines().map(String::from).collect(),
            None => vec![a],
        };
        for f in files {
            let t = std::time::Instant::now();
            match std::fs::read(&f).map_err(|e| e.to_string()).and_then(|b| pdm_sw_parser::parse_refs(&b).map_err(|e| e.to_string())) {
                Ok(r) => println!("F\t{f}\t{}\t{}", t.elapsed().as_millis(), r.iter().map(|x| x.basename()).collect::<Vec<_>>().join("|")),
                Err(e) => println!("E\t{f}\t{e}"),
            }
        }
    }
}
