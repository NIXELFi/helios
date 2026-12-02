//! Invented SolidWorks like files, byte by byte, for tests. No real part is or
//! may be used: the shapes are boxes and cylinders.

use crate::colour::Rgba;
use std::f32::consts::TAU;
use std::io::Write;

pub type V = [f32; 3];
/// A CAD face: strips of (position, normal), and its own colour if any.
#[derive(Clone, Default)]
pub struct SynthFace {
    pub strips: Vec<Vec<(V, V)>>,
    pub colour: Option<Rgba>,
}

#[derive(Clone, Default)]
pub struct SynthBody {
    pub faces: Vec<SynthFace>,
    pub colour: Option<Rgba>,
    /// Face count written to the file, when it should differ.
    pub declared: Option<u16>,
}

impl SynthFace {
    pub fn tris(&self) -> usize {
        self.strips.iter().map(|s| s.len().saturating_sub(2)).sum()
    }
    fn quad(p: [V; 4], n: V) -> Self {
        SynthFace { strips: vec![vec![(p[0], n), (p[1], n), (p[3], n), (p[2], n)]], colour: None }
    }
    pub fn tinted(mut self, c: Rgba) -> Self {
        self.colour = Some(c);
        self
    }
}

/// Axis aligned box, six faces, two triangles each.
pub fn cuboid(min: V, max: V) -> Vec<SynthFace> {
    let mut out = Vec::new();
    for k in 0..3 {
        for (side, sign) in [(min[k], -1.0f32), (max[k], 1.0)] {
            let (a, b) = ((k + 1) % 3, (k + 2) % 3);
            let corner = |u: f32, v: f32| {
                let mut p = [0.0; 3];
                p[k] = side;
                p[a] = u;
                p[b] = v;
                p
            };
            let mut n = [0.0; 3];
            n[k] = sign;
            let mut q = [corner(min[a], min[b]), corner(max[a], min[b]), corner(max[a], max[b]), corner(min[a], max[b])];
            if sign < 0.0 {
                q.reverse();
            }
            out.push(SynthFace::quad(q, n));
        }
    }
    out
}

/// Closed cylinder along z: the wall is one face, each end is one.
pub fn cylinder(c: V, r: f32, h: f32, sides: usize) -> Vec<SynthFace> {
    let dir = |i: usize| {
        let a = TAU * (i % sides) as f32 / sides as f32;
        [a.cos(), a.sin(), 0.0]
    };
    let at = |i: usize, z: f32| {
        let d = dir(i);
        [c[0] + r * d[0], c[1] + r * d[1], z]
    };
    let wall = (0..=sides).flat_map(|i| [(at(i, c[2] + h), dir(i)), (at(i, c[2]), dir(i))]).collect();
    let mut out = vec![SynthFace { strips: vec![wall], colour: None }];
    for (z, s) in [(c[2], -1.0f32), (c[2] + h, 1.0)] {
        let n = [0.0, 0.0, s];
        // Zig zag across the disc.
        let strip = (0..sides)
            .map(|i| {
                let k = if i % 2 == 0 { i / 2 } else { sides - 1 - i / 2 };
                (at(if s > 0.0 { sides - k } else { k }, z), n)
            })
            .collect();
        out.push(SynthFace { strips: vec![strip], colour: None });
    }
    out
}

/// Unit sphere patch grid as one smooth face.
pub fn sphere(r: f32, rows: usize, cols: usize) -> SynthFace {
    let p = |i: usize, j: usize| {
        let (t, f) = (std::f32::consts::PI * i as f32 / rows as f32, TAU * (j % cols) as f32 / cols as f32);
        let s = if i == 0 || i == rows { 0.0 } else { t.sin() };
        let n = [s * f.cos(), s * f.sin(), if i == 0 { 1.0 } else if i == rows { -1.0 } else { t.cos() }];
        (n.map(|x| x * r), n)
    };
    SynthFace { strips: (0..rows).map(|i| (0..=cols).flat_map(|j| [p(i, j), p(i + 1, j)]).collect()).collect(), colour: None }
}

fn wstr(o: &mut Vec<u8>, s: &str) {
    let u: Vec<u16> = s.encode_utf16().collect();
    o.extend([0xff, 0xfe, 0xff]);
    if u.len() >= 255 {
        o.push(255);
        o.extend((u.len() as u16).to_le_bytes());
    } else {
        o.push(u.len() as u8);
    }
    o.extend(u.iter().flat_map(|c| c.to_le_bytes()));
}

fn u32s(o: &mut Vec<u8>, v: &[u32]) {
    o.extend(v.iter().flat_map(|x| x.to_le_bytes()));
}

fn vis_body(o: &mut Vec<u8>, c: Rgba) {
    o.extend([c[0], c[1], c[2], 0]);
    o.extend([7; 8]);
    wstr(o, "");
    wstr(o, "steel");
    for v in [0.3, 0.7, 0.2, 0.3, 1.0 - f64::from(c[3]) / 255.0, 0.0] {
        o.extend(f64::to_le_bytes(v));
    }
}

fn vis_ref(o: &mut Vec<u8>, c: Rgba) {
    o.extend([0xff, 0xff, 0xff, 0xff, 0x0c, 0x80]);
    vis_body(o, c);
}

/// Header and arrays of a face record.
pub fn face_record(f: &SynthFace, header: usize) -> Vec<u8> {
    let mut o = Vec::new();
    u32s(&mut o, &[f.tris() as u32, f.strips.len() as u32]);
    o.extend(vec![0; header - 8]);
    arrays(&mut o, f);
    o
}

fn arrays(o: &mut Vec<u8>, f: &SynthFace) {
    let verts: Vec<(V, V)> = f.strips.iter().flatten().copied().collect();
    u32s(o, &[4, 16, 2, f.strips.len() as u32]);
    u32s(o, &f.strips.iter().map(|s| s.len() as u32).collect::<Vec<_>>());
    for pick in [0, 1] {
        u32s(o, &[12, 16, 2, verts.len() as u32]);
        for v in &verts {
            let p = if pick == 0 { v.0 } else { v.1 };
            o.extend(p.iter().flat_map(|x| x.to_le_bytes()));
        }
    }
    u32s(o, &[4, 16, 2, 0, 4, 16, 2, 0, 1, 16, 2, 0]);
}

/// The trailer of a face: a box, a surface id, maybe a colour.
fn trailer(o: &mut Vec<u8>, c: Option<Rgba>) {
    o.extend([0x11; 24]);
    if let Some(c) = c {
        vis_ref(o, c);
    }
    o.extend([0x22; 8]);
}

fn body_info(o: &mut Vec<u8>, name: &str, c: Option<Rgba>) {
    u32s(o, &[1, 6]);
    o.extend([0x33; 12]);
    wstr(o, name);
    o.extend([0; 4]);
    if let Some(c) = c {
        vis_ref(o, c);
    }
    o.extend([0x44; 64]);
}

pub fn class(o: &mut Vec<u8>, name: &str) {
    o.extend([0xff, 0xff, 1, 0]);
    o.extend((name.len() as u16).to_le_bytes());
    o.extend(name.as_bytes());
}

pub struct SynthPart {
    pub bodies: Vec<SynthBody>,
    pub colour: Option<Rgba>,
    pub view: Option<[f64; 9]>,
    pub version: u32,
    /// A cosmetic thread after the first face: same arrays, no header.
    pub thread: bool,
}

impl Default for SynthPart {
    fn default() -> Self {
        SynthPart { bodies: Vec::new(), colour: None, view: None, version: 18000, thread: false }
    }
}

impl SynthPart {
    pub fn solid(faces: Vec<SynthFace>) -> Self {
        SynthPart { bodies: vec![SynthBody { faces, ..Default::default() }], ..Default::default() }
    }

    pub fn display_lists(&self) -> Vec<u8> {
        let h = crate::tess::header_len(self.version);
        let mut o = vec![0x10; 40];
        if let Some(c) = self.colour {
            class(&mut o, "moVisualProperties_c");
            vis_body(&mut o, c);
        }
        if let Some(v) = self.view {
            o.extend([0; 5]);
            o.extend(v.iter().flat_map(|x| x.to_le_bytes()));
        }
        o.extend((self.bodies.len() as u16).to_le_bytes());
        class(&mut o, "uoTempBodyTessData_c");
        for (b, body) in self.bodies.iter().enumerate() {
            if b > 0 {
                o.extend(0x8003u16.to_le_bytes());
            }
            o.extend(body.declared.unwrap_or(body.faces.len() as u16).to_le_bytes());
            for (i, f) in body.faces.iter().enumerate() {
                if b == 0 && i == 0 {
                    class(&mut o, "uoTempFaceTessData_c");
                } else {
                    o.extend(0x8005u16.to_le_bytes());
                }
                o.extend(face_record(f, h));
                trailer(&mut o, f.colour);
                if b == 0 && i == 0 && self.thread {
                    o.extend([0x66; 64]);
                    arrays(&mut o, &cylinder([0.0; 3], 0.002, 0.01, 8)[0]);
                }
            }
            body_info(&mut o, "Boss-Extrude1", body.colour);
        }
        o
    }

    pub fn file(&self) -> Vec<u8> {
        file(&[(&format!("_DL_VERSION_{}", self.version), b"x".to_vec()), ("Contents/DisplayLists", self.display_lists())])
    }
}

/// Records the way SolidWorks writes them, decoys included.
pub fn file(streams: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut f = vec![1, 2, 3, 4, 0, 0, 0, 4];
    f.extend(vec![0xa5; 200]);
    for (name, data) in streams {
        record(&mut f, name, &[0x9d; 40], 80, 0x1234_5678); // decoy
        let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
        e.write_all(data).unwrap_or_default();
        let packed = e.finish().unwrap_or_default();
        let mut crc = flate2::Crc::new();
        crc.update(data);
        record(&mut f, name, &packed, data.len() as u32, crc.sum());
    }
    f.extend([0x5a; 120]);
    f
}

pub fn record(f: &mut Vec<u8>, name: &str, packed: &[u8], size: u32, crc: u32) {
    f.extend([0x14, 0, 6, 0, 8, 0, 9, 9, 9, 9]);
    u32s(f, &[crc, packed.len() as u32, size]);
    f.extend((name.len() as u16).to_le_bytes());
    f.extend([0, 0]);
    f.extend(name.bytes().map(|b| b.rotate_right(4)));
    f.extend(packed);
}

/// One component of an assembly's directory.
pub struct SynthComponent {
    /// `sub-1/pin-2`
    pub path: String,
    pub hash: [u8; 8],
    /// Faces it owns. `None`: it shares the mesh `hash` belongs to.
    pub faces: Option<Vec<SynthFace>>,
    /// Colour the assembly gives the whole component.
    pub over: Option<Rgba>,
    /// Written the newer way: by class tag alone, right after the header.
    pub tagged: bool,
}

pub struct SynthAssembly {
    pub components: Vec<SynthComponent>,
    /// The instance tree, as XML.
    pub tree: String,
}

impl SynthAssembly {
    pub fn streams(&self) -> Vec<(String, Vec<u8>)> {
        let mut out = vec![("_DL_VERSION_18000".to_string(), b"x".to_vec())];
        let mut dir = Vec::new();
        u32s(&mut dir, &[2, 0, self.components.len() as u32]);
        for (i, c) in self.components.iter().enumerate() {
            let stream = if c.faces.is_some() { format!("000-000-{i:03}") } else { String::new() };
            u32s(&mut dir, &[i as u32]);
            wstr(&mut dir, &c.path);
            u32s(&mut dir, &[77]);
            dir.extend([0; 8]);
            let (second, third) = if c.faces.is_some() { ([0; 8], c.hash) } else { (c.hash, [0; 8]) };
            dir.extend(second);
            dir.extend(third);
            wstr(&mut dir, &stream);
            u32s(&mut dir, &[i as u32, 1, 0, 0, 0]);
            if let Some(faces) = &c.faces {
                let mut s = vec![0x77; 20];
                u32s(&mut s, &[1]);
                s.extend(c.hash);
                u32s(&mut s, &[faces.len() as u32]);
                for f in faces {
                    s.extend([0x05, 0x80]);
                    s.extend(face_record(f, 40));
                    trailer(&mut s, None);
                }
                out.push((format!("FaceTessellations/{stream}"), s));
            }
        }
        out.push(("FaceTessellations/Directory".into(), dir));
        let mut dl = vec![0x10; 64];
        let mut first = true;
        for c in &self.components {
            wstr(&mut dl, &c.path);
            dl.extend([0x55; 16]);
            match (c.over, c.tagged) {
                (Some(o), true) => {
                    dl.extend(0.25f64.to_le_bytes());
                    dl.extend([0x0c, 0x80]);
                    vis_body(&mut dl, o);
                }
                (Some(o), false) => vis_ref(&mut dl, o),
                (None, _) => {}
            }
            for f in c.faces.iter().flatten() {
                if std::mem::take(&mut first) {
                    class(&mut dl, "uoTempFaceTessData_c");
                } else {
                    dl.extend([0x05, 0x80]);
                }
                u32s(&mut dl, &[1]);
                match f.colour {
                    Some(k) => vis_ref(&mut dl, k),
                    None => dl.extend([0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0]),
                }
            }
            body_info(&mut dl, "Body", Some([10, 20, 30, 255]));
        }
        out.push(("Contents/DisplayLists".into(), dl));
        out.push(("swXmlContents/COMPINSTANCETREE".into(), self.tree.clone().into_bytes()));
        out
    }

    pub fn file(&self) -> Vec<u8> {
        let s = self.streams();
        let s: Vec<(&str, Vec<u8>)> = s.iter().map(|(n, d)| (n.as_str(), d.clone())).collect();
        file(&s)
    }
}

/// An assembly: a plate, two pins sharing a mesh (one mirrored, inside a
/// subassembly), one hidden, one suppressed and one part without a mesh.
pub fn assembly() -> SynthAssembly {
    let tree = r#"<?xml version="1.0" encoding="UTF-8"?>
<t:swTree xmlns:t="urn:x">
 <t:swFile id="f0" swDocType="ASSEMBLY" swPath="C:\a.SLDASM"/><t:swFile id="f1" swDocType="PART" swPath="C:\plate &amp; co.SLDPRT"/>
 <t:swFile id="f2" swDocType="ASSEMBLY"/><t:swFile id="f3" swDocType="PART"/>
 <t:swConfiguration swModelRef="none"/><t:swConfiguration swMostRecentConfiguration="YES" swModelRef="m0"/>
 <t:swModel id="m0" swFileRef="f0">
  <t:swReference swName="Plate" swReferenceNumber="1" swModelRef="m1"/>
  <t:swReference swName="Sub" swReferenceNumber="1" swModelRef="m2" swTransform="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0.5 1"></t:swReference>
  <t:swReference swName="Pin" swReferenceNumber="1" swModelRef="m3" swTransform="1 0 0 0 0 1 0 0 0 0 1 0 0.1 0 0 1"/>
  <t:swReference swName="Pin" swReferenceNumber="8" swModelRef="m3" swHidden="YES"/>
  <t:swReference swName="Pin" swReferenceNumber="9" swModelRef="m3" swSuppressed="YES"/>
  <t:swReference swName="Sketch" swReferenceNumber="1" swModelRef="m4"/>
 </t:swModel>
 <t:swModel id="m1" swFileRef="f1"/><t:swModel id="m3" swFileRef="f3"/><t:swModel id="m4" swFileRef="f3"/>
 <t:swModel id="m2" swFileRef="f2"><t:swReference swName="Pin" swReferenceNumber="2" swModelRef="m3" swTransform="-1 0 0 0 0 1 0 0 0 0 1 0 0.2 0 0 1"/></t:swModel>
</t:swTree>"#;
    let c = |path: &str, hash: u8, faces, over| SynthComponent { path: path.into(), hash: [hash; 8], faces, over, tagged: false };
    SynthAssembly {
        components: vec![
            c("Plate-1@a", 0xb1, Some(cuboid([0.0; 3], [0.3, 0.2, 0.01]).into_iter().enumerate().map(|(i, f)| if i == 0 { f.tinted([200, 0, 0, 255]) } else { f }).collect()), None),
            c("Pin-1@a", 0xb2, Some(cylinder([0.0; 3], 0.01, 0.05, 24)), Some([0, 90, 0, 128])),
            c("Sub-1@a/Pin-2@sub", 0xb2, None, None),
        ],
        tree: tree.into(),
    }
}
