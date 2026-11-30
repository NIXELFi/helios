use sw_mesh::lod::{oct, unoct, weld, Lod, Simplifier};
use sw_mesh::model::{Instance, IDENTITY};
use sw_mesh::synth::{assembly, cuboid, cylinder, sphere, SynthFace, SynthPart};
use sw_mesh::view::{choose, Mask, ISO};
use sw_mesh::{decode, pack, Detail, Limits, Model};

fn model(faces: Vec<SynthFace>) -> Model {
    decode(&SynthPart::solid(faces).file(), &Limits::default())
}
fn lod(faces: Vec<SynthFace>) -> Lod {
    weld(&model(faces).meshes[0].geo)
}

#[test]
fn normals_survive_packing() {
    for i in 0..2000 {
        let (a, b) = (i as f32 * 0.7, i as f32 * 0.13);
        let n = [a.sin() * b.cos(), a.sin() * b.sin(), a.cos()];
        let m = unoct(oct(n));
        assert!(n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0.999_99);
    }
}

#[test]
fn edges_are_the_cad_edges() {
    let b = lod(cuboid([0.0; 3], [1.0; 3]));
    assert_eq!((b.pos.len(), b.wedge_pos.len()), (8, 24));
    let (sharp, tangent) = b.edges();
    assert_eq!((sharp.len(), tangent.len()), (12, 0));
    // A closed cylinder: two circles and no seam.
    let (sharp, tangent) = lod(cylinder([0.0; 3], 1.0, 2.0, 32)).edges();
    assert_eq!((sharp.len(), tangent.len()), (64, 0));
    // Two coplanar faces meet in a tangent edge.
    let mut two = cuboid([0.0; 3], [1.0; 3]);
    two.extend(cuboid([1.0, 0.0, 0.0], [2.0, 1.0, 1.0]));
    two.retain(|f| f.strips[0][0].1[0] == 0.0);
    let (_, tangent) = lod(two).edges();
    assert_eq!(tangent.len(), 4);
}

#[test]
fn decimation_stays_within_its_error() {
    let mut s = Simplifier::new(lod(vec![sphere(1.0, 100, 200)]));
    let before = s.lod.tris.len();
    s.run(0.002, 8);
    s.compact();
    assert!(s.lod.tris.len() * 4 < before, "{} of {before}", s.lod.tris.len());
    // Original points only, and nothing dented.
    for p in &s.lod.pos {
        assert!((p.iter().map(|x| x * x).sum::<f32>().sqrt() - 1.0).abs() < 1e-4);
    }
    for t in &s.lod.tris {
        let c = t.map(|e| s.lod.pos[s.lod.wedge_pos[e as usize] as usize]);
        let m = [0, 1, 2].map(|k| (c[0][k] + c[1][k] + c[2][k]) / 3.0);
        let r = m.iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!(r > 0.97, "{r}");
    }
    assert!(s.lod.error <= 0.002);
    assert_eq!(s.lod.edges().0.len(), 0, "still closed");
}

#[test]
fn decimation_keeps_corners_and_borders() {
    let mut s = Simplifier::new(lod(cuboid([0.0; 3], [1.0; 3])));
    s.run(0.01, 1);
    assert_eq!(s.lod.tris.len(), 12);
    // The wall of a finely divided cylinder goes, its ends stay round and flat.
    let mut s = Simplifier::new(lod(cylinder([0.0; 3], 1.0, 4.0, 360)));
    s.run(0.005, 8);
    s.compact();
    assert!(s.lod.tris.len() < 360, "{}", s.lod.tris.len());
    assert!(s.lod.pos.iter().all(|p| (p[0].hypot(p[1]) - 1.0).abs() < 1e-5 && (p[2] == 0.0 || p[2] == 4.0)));
    // A flat sheet divided for no reason becomes almost nothing.
    let n = [0.0, 0.0, 1.0];
    let strips = (0..50)
        .map(|y| (0..=50).flat_map(|x| [([x as f32, y as f32 + 1.0, 0.0], n), ([x as f32, y as f32, 0.0], n)]).collect())
        .collect();
    let mut s = Simplifier::new(lod(vec![SynthFace { strips, colour: None }]));
    s.run(0.01, 2);
    let (lo, hi) = s.lod.bounds().unwrap();
    assert_eq!((lo, hi), ([0.0, 0.0, 0.0], [50.0, 50.0, 0.0]), "its outline stays");
    assert!(s.lod.tris.len() < 250, "{}", s.lod.tris.len());
}

struct Read {
    j: serde_json::Value,
    body: Vec<u8>,
}
fn read(b: &[u8]) -> Read {
    assert!(pack::looks_whole(b));
    let n = u32::from_le_bytes(b[8..12].try_into().unwrap()) as usize;
    Read { j: serde_json::from_slice(&b[16..16 + n]).unwrap(), body: b[16 + n..].to_vec() }
}
fn packed(m: Model, l: &Limits, d: Detail) -> Read {
    let v = choose(&m, None);
    read(&pack(m, &v, l, d).bytes)
}

#[test]
fn the_buffer_says_where_everything_is() {
    let mut faces = cuboid([-0.01, 0.0, 0.0], [0.03, 0.02, 0.01]);
    faces[0] = faces[0].clone().tinted([255, 0, 0, 100]);
    let r = packed(model(faces), &Limits::default(), Detail::Fast);
    assert_eq!((r.j["status"].as_str(), r.j["exact"].as_bool(), r.j["hasFine"].as_bool()), (Some("ok"), Some(true), Some(false)));
    let t: Vec<usize> = r.j["meshes"][0].as_array().unwrap()[..11].iter().map(|v| v.as_u64().unwrap() as usize).collect();
    let [vo, vc, io, opaque, clear, lo, sharp, tangent, wide, xo, xc] = t[..] else { panic!() };
    assert_eq!((vc, opaque, clear, sharp, tangent, wide, xc), (24, 30, 6, 24, 0, 2, 1));
    let u16_at = |o: usize| u16::from_le_bytes([r.body[o], r.body[o + 1]]);
    let min: Vec<f64> = r.j["meshes"][0][11].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    let size: Vec<f64> = r.j["meshes"][0][12].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    for i in 0..opaque + clear {
        assert!((u16_at(io + 2 * i) as usize) < vc);
    }
    let v = u16_at(io) as usize;
    let x = min[0] + size[0] * f64::from(u16_at(vo + 16 * v)) / 65535.0;
    assert!((x + 0.01).abs() < 1e-6 || (x - 0.03).abs() < 1e-6);
    // The clear triangles come last and carry their colour.
    let last = u16_at(io + 2 * opaque) as usize;
    assert_eq!(r.body[vo + 16 * last + 12..vo + 16 * last + 16], [255, 0, 0, 100]);
    assert!((lo + 2 * sharp).div_ceil(4) * 4 == r.body.len());
    assert_eq!(f32::from_le_bytes(r.body[xo..xo + 4].try_into().unwrap()), 1.0);
}

#[test]
fn big_meshes_get_wide_indices() {
    let r = packed(model(vec![sphere(1.0, 200, 400)]), &Limits::default(), Detail::Fast);
    assert_eq!(r.j["meshes"][0][8], 4);
    assert!(r.j["meshes"][0][1].as_u64().unwrap() > 65535);
}

#[test]
fn budgets_hold_at_both_levels() {
    let l = Limits { fast_triangles: 4000, fine_triangles: 20_000, ..Limits::default() };
    let m = model(vec![sphere(1.0, 100, 200)]);
    let source = m.drawn_triangles() as u64;
    let fast = packed(m.clone(), &l, Detail::Fast);
    let fine = packed(m, &l, Detail::Fine);
    let n = |r: &Read| r.j["triangles"].as_u64().unwrap();
    assert!(n(&fast) <= 4000 && n(&fine) <= 20_000 && n(&fine) > n(&fast));
    assert_eq!((fast.j["hasFine"].as_bool(), fast.j["exact"].as_bool()), (Some(true), Some(false)));
    assert_eq!(fine.j["sourceTriangles"], source);
    assert!(fast.j["error"].as_f64().unwrap() > 0.0);
}

#[test]
fn far_too_many_parts_lose_the_smallest() {
    let mut m = model(cuboid([0.0; 3], [1.0; 3]));
    let tiny = model(cuboid([0.0; 3], [0.001; 3])).meshes.remove(0);
    m.meshes.push(tiny);
    for i in 0..5000 {
        let mut xf = IDENTITY;
        xf[3] = f64::from(i) * 0.002;
        m.instances.push(Instance { mesh: 1, xf });
    }
    let l = Limits { fast_triangles: 1000, ..Limits::default() };
    let r = packed(m, &l, Detail::Fast);
    assert_eq!((r.j["dropped"].as_u64(), r.j["triangles"].as_u64()), (Some(5000), Some(12)));
}

#[test]
fn nothing_to_draw_is_still_an_answer() {
    let r = packed(decode(&[0; 64], &Limits::default()), &Limits::default(), Detail::Fast);
    assert_eq!((r.j["status"].as_str(), r.j["meshes"].as_array().unwrap().len(), r.body.len()), (Some("notsolidworks"), 0, 0));
    assert!(!pack::looks_whole(b"HM3D"));
    assert!(!pack::looks_whole(b"HM3D\x01\0\0\0\xff\xff\xff\xff\0\0\0\0{"));
}

#[test]
fn assemblies_share_a_mesh_between_places() {
    let r = packed(decode(&assembly().file(), &Limits::default()), &Limits::default(), Detail::Fast);
    let counts: Vec<u64> = r.j["meshes"].as_array().unwrap().iter().map(|t| t[10].as_u64().unwrap()).collect();
    assert_eq!(counts.iter().sum::<u64>(), 3);
    assert_eq!((counts.len(), r.j["missing"].as_u64(), r.j["missingNames"][0].as_str()), (2, Some(1), Some("Sketch-1")));
    let b: Vec<f64> = r.j["bbox"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    assert!((b[5] - 0.55).abs() < 1e-4, "{b:?}");
}

/// Outline of points along an axis pair, the way a picture would show it.
fn l_shape(flip: bool) -> Vec<bool> {
    (0..64 * 64).map(|i| { let (x, y) = (i % 64, i / 64); let x = if flip { 63 - x } else { x }; x < 16 || y >= 48 }).collect()
}

#[test]
fn the_first_view_is_the_one_in_the_picture() {
    // A plate lying in XY with an L outline, pictured square on is not an
    // isometric, so only the saved camera can match it.
    let mut faces = cuboid([0.0; 3], [0.25, 1.0, 0.01]);
    faces.extend(cuboid([0.0; 3], [1.0, 0.25, 0.01]));
    let mut m = model(faces);
    let front = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    let back = [-1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, -1.0];
    assert_eq!(choose(&m, None).view, ISO);
    for (v, flip) in [(front, false), (back, true)] {
        m.view = Some(v);
        let on = l_shape(flip);
        let c = choose(&m, Some(&Mask { width: 64, height: 64, on: &on, rgba: None }));
        assert_eq!((c.from, c.view), ("saved", v));
        assert!(c.overlap.unwrap() > 0.9);
    }
    // A picture of something else says nothing; a broken one is ignored.
    let dot: Vec<bool> = (0..64 * 64).map(|i| i % 64 == i / 64 && i % 7 == 0).collect();
    assert_eq!(choose(&m, Some(&Mask { width: 64, height: 64, on: &dot, rgba: None })).view, ISO);
    assert_eq!(choose(&m, Some(&Mask { width: 9, height: 64, on: &dot, rgba: None })).overlap, None);
}

#[test]
fn colours_settle_what_outlines_cannot() {
    // A cube looks the same from every corner; its colours do not.
    let c = [[255, 0, 0, 255], [255, 160, 0, 255], [0, 200, 0, 255], [0, 200, 200, 255], [0, 0, 255, 255], [200, 0, 200, 255]];
    let faces = cuboid([0.0; 3], [1.0; 3]).into_iter().zip(c).map(|(f, c)| f.tinted(c)).collect();
    let m = model(faces);
    // Faces are -x +x -y +y -z +z. Looking from -x, +y, +z shows faces 0, 3, 5.
    let (w, h) = (64usize, 74usize);
    let mut rgba = vec![0u8; w * h * 4];
    let mut on = vec![false; w * h];
    for y in 0..h {
        for x in 0..w {
            let (fx, fy) = ((x as f64 + 0.5) / w as f64 * 2.0 - 1.0, (y as f64 + 0.5) / h as f64 * 4.0 - 2.0);
            let (sx, sy) = (fx.abs(), fy);
            if sy.abs() + sx > 2.0 {
                continue;
            }
            let k = if sy < -sx { 3 } else if fx < 0.0 { 0 } else { 5 };
            on[y * w + x] = true;
            rgba[4 * (y * w + x)..4 * (y * w + x) + 4].copy_from_slice(&c[k].map(|v| (f64::from(v) * 0.8) as u8));
        }
    }
    let got = choose(&m, Some(&Mask { width: w, height: h, on: &on, rgba: Some(&rgba) }));
    assert_eq!(got.from, "picture");
    assert!(got.view[2] < 0.0 && got.view[5] > 0.0 && got.view[8] > 0.0, "{:?}", got.view);
}

#[test]
fn parts_parked_far_away_are_not_framed() {
    let mut m = model(cuboid([0.0; 3], [0.1; 3]));
    for i in 0..60 {
        let mut xf = IDENTITY;
        xf[3] = f64::from(i % 10) * 0.1;
        m.instances.push(Instance { mesh: 0, xf });
    }
    let close = sw_mesh::view::focus(&m);
    assert!((close[3] - 1.0).abs() < 1e-3);
    let mut xf = IDENTITY;
    xf[11] = -5.0;
    m.instances.push(Instance { mesh: 0, xf });
    assert_eq!(sw_mesh::view::focus(&m).map(|v| (v * 100.0).round()), close.map(|v| (v * 100.0).round()));
    // Half of it far away is the design, not a leftover.
    for i in 0..60 {
        let mut xf = IDENTITY;
        xf[3] = f64::from(i % 10) * 0.1;
        xf[11] = -5.0;
        m.instances.push(Instance { mesh: 0, xf });
    }
    assert!(sw_mesh::view::focus(&m)[2] < -4.9);
    assert_eq!(sw_mesh::view::focus(&decode(&[0; 9], &Limits::default())), [0.0; 6]);
}
