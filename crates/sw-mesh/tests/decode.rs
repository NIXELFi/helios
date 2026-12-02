use sw_mesh::container::Streams;
use sw_mesh::synth::{self, assembly, cuboid, cylinder, SynthBody, SynthPart};
use sw_mesh::{decode, Kind, Limits, Model, Status};

fn open(file: &[u8]) -> Model {
    decode(file, &Limits::default())
}
const BOX: ([f32; 3], [f32; 3]) = ([0.0, 0.0, 0.0], [0.04, 0.03, 0.02]);

#[test]
fn a_part_gives_its_faces_colours_and_camera() {
    let (c, s) = (0.8, 0.6);
    let view = [c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c];
    let mut faces = cuboid(BOX.0, BOX.1);
    faces[2] = faces[2].clone().tinted([1, 2, 3, 51]);
    let p = SynthPart {
        bodies: vec![
            SynthBody { faces, colour: Some([9, 8, 7, 255]), declared: None },
            SynthBody { faces: cylinder([0.1, 0.0, 0.0], 0.01, 0.02, 16), colour: None, declared: None },
        ],
        colour: Some([40, 50, 60, 255]),
        view: Some(view),
        thread: true,
        ..Default::default()
    };
    let m = open(&p.file());
    assert_eq!((m.kind, m.status, m.threads), (Kind::Part, Status::Ok, 1));
    assert_eq!(m.view, Some(view));
    let mesh = &m.meshes[0];
    assert_eq!(mesh.geo.faces, 9);
    assert_eq!(mesh.geo.tris.len(), 12 + 32 + 14 + 14);
    assert_eq!(mesh.colours[0], Some([9, 8, 7, 255]), "the body's");
    assert_eq!(mesh.colours[2], Some([1, 2, 3, 51]), "the face's own, with its transparency");
    assert_eq!((mesh.colours[7], mesh.fallback), (None, Some([40, 50, 60, 255])), "the part's");
}

#[test]
fn a_body_record_of_the_second_layout_still_gives_the_body_colour() {
    let p = SynthPart {
        bodies: vec![SynthBody { faces: cuboid(BOX.0, BOX.1), colour: Some([9, 8, 7, 255]), declared: None }],
        colour: Some([40, 50, 60, 255]),
        ..Default::default()
    };
    // Flag 0, 6, then 1 0 0, where the usual one has 1, 6, then the rest.
    let mut first = vec![1, 0, 0, 0, 6, 0, 0, 0];
    first.extend([0x33; 12]);
    let mut second = vec![0, 0, 0, 0, 6, 0, 0, 0, 1, 0, 0, 0];
    second.extend([0; 8]);
    let mut dl = p.display_lists();
    let at = dl.windows(first.len()).position(|w| w == first.as_slice()).unwrap();
    dl[at..at + first.len()].copy_from_slice(&second);
    let m = sw_mesh::part::decode_stream(&dl, 18000, &Limits::default());
    assert_eq!(m.meshes[0].colours, vec![Some([9, 8, 7, 255]); 6]);
}

#[test]
fn windings_agree_with_the_stored_normals() {
    let mut faces = cuboid(BOX.0, BOX.1);
    faces.extend(cylinder([0.1, 0.0, 0.0], 0.01, 0.02, 17));
    let m = open(&SynthPart::solid(faces).file());
    let g = &m.meshes[0].geo;
    for t in &g.tris {
        let p = t.map(|i| g.pos[i as usize]);
        let e = |a: [f32; 3], b: [f32; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        let (a, b) = (e(p[1], p[0]), e(p[2], p[0]));
        let n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        let s = g.nrm[t[0] as usize];
        assert!(n[0] * s[0] + n[1] * s[1] + n[2] * s[2] > 0.0);
    }
}

#[test]
fn old_display_versions_have_a_short_face_header() {
    for version in [5000, 12000, 15000, 17000, 18000] {
        let p = SynthPart { version, ..SynthPart::solid(cuboid(BOX.0, BOX.1)) };
        let m = open(&p.file());
        assert_eq!((m.status, m.dl_version, m.drawn_triangles()), (Status::Ok, version, 12));
    }
}

#[test]
fn says_what_is_not_there() {
    assert_eq!(open(&[]).status, Status::NotSolidWorks);
    assert_eq!(open(&vec![0; 4096]).status, Status::NotSolidWorks);
    assert_eq!(open(b"PK\x03\x04 a zip of something else").status, Status::NotSolidWorks);
    let none = synth::file(&[("[Content_Types].xml", b"<x/>".to_vec())]);
    assert_eq!(open(&none).status, Status::NoStream);
    assert_eq!(open(&SynthPart::default().file()).status, Status::Empty);
    let small = Limits { max_file: 10, ..Limits::default() };
    assert_eq!(decode(&SynthPart::default().file(), &small).status, Status::TooLarge);
}

#[test]
fn faces_without_triangles_make_it_partial() {
    let p = SynthPart {
        bodies: vec![
            SynthBody { faces: cuboid(BOX.0, BOX.1), declared: Some(8), ..Default::default() },
            SynthBody { faces: cuboid(BOX.0, BOX.1), ..Default::default() },
        ],
        ..Default::default()
    };
    let m = open(&p.file());
    assert_eq!((m.status, m.missing_faces, m.drawn_triangles()), (Status::Partial, 2, 24));
}

#[test]
fn decoys_and_damage_are_not_streams() {
    let good = SynthPart::solid(cuboid(BOX.0, BOX.1)).display_lists();
    let mut f = synth::file(&[("Contents/DisplayLists", good.clone())]);
    // A later record that lies about its size, and one with a wrong checksum.
    synth::record(&mut f, "Contents/DisplayLists", &[0x03, 0x00], 1 << 28, 0);
    synth::record(&mut f, "Contents/DisplayLists", &[0x4b, 0x04, 0x00], 1, 5);
    let l = Limits::default();
    assert_eq!(Streams::open(&f, &l).get("Contents/DisplayLists"), Some(good));
    // Saved again in place: the newer one wins.
    let newer = SynthPart::solid(cylinder([0.0; 3], 0.01, 0.02, 16)).display_lists();
    f.extend(synth::file(&[("Contents/DisplayLists", newer.clone())]));
    assert_eq!(Streams::open(&f, &l).get("Contents/DisplayLists"), Some(newer));
}

#[test]
fn unusable_numbers_are_dropped_and_the_rest_stays() {
    for bad in [f32::NAN, f32::INFINITY, 1e30] {
        let mut faces = cuboid(BOX.0, BOX.1);
        faces[1].strips[0][2].0[1] = bad;
        let m = open(&SynthPart::solid(faces).file());
        assert_eq!(m.meshes[0].geo.faces, 6, "colours still line up");
        assert_eq!(m.drawn_triangles(), 10);
        assert!(m.meshes[0].geo.pos.iter().flatten().all(|v| v.is_finite()));
    }
}

#[test]
fn an_assembly_places_its_parts() {
    let m = open(&assembly().file());
    assert_eq!((m.kind, m.status), (Kind::Assembly, Status::Partial));
    assert_eq!((m.instances.len(), m.meshes.len(), m.hidden, m.suppressed), (3, 2, 1, 1));
    assert_eq!((m.missing, m.missing_names.as_slice()), (1, &["Sketch-1".to_string()][..]));
    let mut x: Vec<[f64; 12]> = m.instances.iter().map(|i| i.xf).collect();
    x.sort_by(|a, b| a[3].total_cmp(&b[3]));
    assert_eq!((x[1][3], x[1][11]), (0.1, 0.0));
    assert_eq!((x[2][0], x[2][3], x[2][11]), (-1.0, 0.2, 0.5), "mirrored, through the subassembly");
    let colour = |tris: usize, face: usize| m.meshes.iter().find(|g| g.geo.tris.len() == tris).unwrap().colours[face];
    assert_eq!(colour(12, 0), Some([200, 0, 0, 255]), "the face's own");
    assert_eq!(colour(12, 1), Some([10, 20, 30, 255]), "the body's");
    assert_eq!(colour(48 + 44, 0), Some([0, 90, 0, 128]), "the assembly's override");
}

#[test]
fn the_assembly_override_newer_files_keep_by_tag_alone_wins() {
    let mut a = assembly();
    a.components[1].over = Some([30, 30, 30, 255]);
    a.components[1].tagged = true;
    let m = open(&a.file());
    let colour = |tris: usize, face: usize| m.meshes.iter().find(|g| g.geo.tris.len() == tris).unwrap().colours[face];
    assert_eq!(colour(48 + 44, 0), Some([30, 30, 30, 255]));
    assert!(m.meshes.iter().find(|g| g.geo.tris.len() == 48 + 44).unwrap().colours.iter().all(|c| *c == Some([30, 30, 30, 255])));
    // The plate's own colours still come through.
    assert_eq!(colour(12, 0), Some([200, 0, 0, 255]));
    assert_eq!(colour(12, 1), Some([10, 20, 30, 255]));
}

#[test]
fn directories_parse_to_the_last_byte() {
    let s = assembly().streams();
    let d = &s.iter().find(|(n, _)| n.ends_with("Directory")).unwrap().1;
    let (all, end) = sw_mesh::asm::directory(d, 100);
    assert_eq!((all.len(), end), (3, d.len()));
    assert_eq!(sw_mesh::asm::directory(d, 2).0.len(), 2);
}

#[test]
fn trees_that_never_end_do() {
    // A model that contains itself twice: 2^24 nodes without the bound.
    let mut a = assembly();
    a.tree = r#"<t><swConfiguration swModelRef="m"/><swModel id="m"><swReference swName="a" swReferenceNumber="1" swModelRef="m"/><swReference swName="b" swReferenceNumber="1" swModelRef="m"/></swModel></t>"#.into();
    let l = Limits { max_nodes: 5000, ..Limits::default() };
    let m = decode(&a.file(), &l);
    assert!(m.truncated && m.instances.is_empty());
    // Deep XML, unclosed, and not XML at all.
    for t in ["<a>".repeat(100_000), "<swModel id='x'><swReference".into(), "\0\0\0".into(), "<a b='&#xFFFFFFF;'/>".into()] {
        a.tree = t;
        assert!(decode(&a.file(), &l).instances.is_empty());
    }
    a.tree = assembly().tree;
    let few = Limits { max_instances: 1, ..Limits::default() };
    let m = decode(&a.file(), &few);
    assert_eq!((m.instances.len(), m.truncated, m.status), (1, true, Status::Partial));
}

#[test]
fn limits_hold() {
    let f = SynthPart::solid(vec![synth::sphere(0.05, 60, 60)]).file();
    let m = decode(&f, &Limits { max_triangles: 100, ..Limits::default() });
    assert!(m.drawn_triangles() <= 100);
    let m = decode(&f, &Limits { max_stream: 1000, ..Limits::default() });
    assert_eq!(m.drawn_triangles(), 0);
    let m = decode(&f, &Limits { max_inflated: 1000, ..Limits::default() });
    assert_eq!(m.drawn_triangles(), 0);
    let a = assembly().file();
    let m = decode(&a, &Limits { max_triangles: 20, ..Limits::default() });
    assert!(m.stored_triangles() <= 20 && m.truncated);
}

/// xorshift, so a failure can be replayed.
struct Rng(u64);
impl Rng {
    fn next(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n.max(1) as u64) as usize
    }
}

fn everything(file: &[u8]) {
    let limits = Limits { fast_triangles: 30, fine_triangles: 60, ..Limits::default() };
    let m = decode(file, &limits);
    let v = sw_mesh::view::choose(&m, None);
    let p = sw_mesh::pack(m, &v, &limits, sw_mesh::Detail::Fast);
    assert!(sw_mesh::pack::looks_whole(&p.bytes));
}

#[test]
fn damaged_streams_never_panic() {
    // SW_MESH_FUZZ=50 cargo test --release for a long run.
    let times: usize = std::env::var("SW_MESH_FUZZ").ok().and_then(|v| v.parse().ok()).unwrap_or(1);
    let mut r = Rng(0x5eed);
    let mut faces = cuboid(BOX.0, BOX.1);
    faces.extend(cylinder([0.1, 0.0, 0.0], 0.01, 0.02, 40));
    faces[1] = faces[1].clone().tinted([1, 2, 3, 100]);
    let part = SynthPart { colour: Some([1, 2, 3, 255]), thread: true, ..SynthPart::solid(faces) };
    let dl = part.display_lists();
    let asm = assembly().streams();
    // Damage inside intact records, where the decoders see it.
    for round in 0..500 * times {
        let mut d = dl.clone();
        hurt(&mut d, &mut r, round);
        everything(&synth::file(&[("Contents/DisplayLists", d)]));
    }
    for round in 0..500 * times {
        let mut s = asm.clone();
        let k = r.next(s.len());
        hurt(&mut s[k].1, &mut r, round);
        let s: Vec<(&str, Vec<u8>)> = s.iter().map(|(n, d)| (n.as_str(), d.clone())).collect();
        everything(&synth::file(&s));
    }
    // And the container itself.
    for (f, rounds) in [(part.file(), 200 * times), (assembly().file(), 200 * times)] {
        for round in 0..rounds {
            let mut d = f.clone();
            hurt(&mut d, &mut r, round);
            everything(&d);
        }
    }
}

fn hurt(d: &mut Vec<u8>, r: &mut Rng, round: usize) {
    if d.is_empty() {
        return;
    }
    match round % 4 {
        0 => d.truncate(r.next(d.len())),
        1 => {
            for _ in 0..1 + r.next(6) {
                let i = r.next(d.len());
                d[i] = r.next(256) as u8;
            }
        }
        2 => {
            // A count gone wild.
            let i = r.next(d.len());
            for (k, b) in [0xff, 0xff, 0xff, [0x7f, 0xff, 0x00][r.next(3)]].into_iter().enumerate() {
                if let Some(x) = d.get_mut(i + k) {
                    *x = b;
                }
            }
        }
        _ => {
            let (a, b) = (r.next(d.len()), r.next(d.len()));
            let cut: Vec<u8> = d[a.min(b)..a.max(b)].to_vec();
            let at = r.next(d.len());
            d.splice(at..at, cut.into_iter().take(4000));
        }
    }
}

#[test]
fn overlapping_headers_stay_linear() {
    // 16 bytes of signature repeated: every offset looks like an array start.
    let mut d = Vec::new();
    sw_mesh::synth::class(&mut d, "uoTempBodyTessData_c");
    d.extend([1, 0]);
    sw_mesh::synth::class(&mut d, "uoTempFaceTessData_c");
    let n = 200_000u32;
    for i in 0..n {
        for v in [4u32, 0, 2, (n - i) * 4 - 4] {
            d.extend(v.to_le_bytes());
        }
    }
    for v in [12u32, 0, 2, 3] {
        d.extend(v.to_le_bytes());
    }
    d.extend([0; 36]);
    let t = std::time::Instant::now();
    let _ = sw_mesh::part::decode_stream(&d, 18000, &Limits::default());
    assert!(t.elapsed().as_secs() < 5, "{:?}", t.elapsed());
}
