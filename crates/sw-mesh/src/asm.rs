//! Assemblies. One `.SLDASM` carries the display mesh of everything in it, so
//! no referenced part is opened.
//!
//! - `FaceTessellations/Directory`: component path -> stream and content hash
//! - `FaceTessellations/NNN-NNN-NNN`: sections of u32, hash, face count, faces
//! - `swXmlContents/COMPINSTANCETREE`: instance tree, transforms, flags
//! - `Contents/DisplayLists`: colours per component, saved camera

use crate::bytes::{find, find_all, u32_at, wstr, WSTR};
use crate::colour::{self, Rgba};
use crate::container::Streams;
use crate::model::{Instance, Kind, Mesh, Model, Status, Xf, IDENTITY};
use crate::part::{DISPLAY, FACE};
use crate::tess::{header_len, Faces};
use crate::Limits;
use quick_xml::events::{BytesStart, Event};
use rayon::prelude::*;
use std::collections::{BTreeMap, HashMap};

pub const DIRECTORY: &str = "FaceTessellations/Directory";
pub const TREE: &str = "swXmlContents/COMPINSTANCETREE";
const MAX_DEPTH: usize = 24;
const MAX_NAMES: usize = 200;
/// Bytes after a component's name where the appearance the assembly gives it
/// can start (seen: 114 and 186).
const COMPONENT_HEADER: usize = 400;
type Hash = [u8; 8];

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub hash: [Hash; 3],
    pub stream: String,
}

/// Every entry up to the first that does not parse, and the offset after them.
pub fn directory(x: &[u8], max: usize) -> (Vec<Entry>, usize) {
    let n = u32_at(x, 8).unwrap_or(0) as usize;
    let mut out = Vec::new();
    let mut o = 12usize;
    let mut one = || -> Option<Entry> {
        let (name, at) = wstr(x, o + 4)?;
        let at = at + 4;
        let h = x.get(at..at + 24)?;
        let hash: [Hash; 3] = [h[..8].try_into().ok()?, h[8..16].try_into().ok()?, h[16..].try_into().ok()?];
        let (stream, at) = wstr(x, at + 24)?;
        let c = u32_at(x, at + 4)? as usize;
        o = at.checked_add(8)?.checked_add(c.checked_mul(12)?)?;
        Some(Entry { name, hash, stream })
    };
    for _ in 0..n.min(max) {
        let Some(e) = one() else { break };
        out.push(e);
    }
    (out, o)
}

/// Meshes of one stream: (hash, mesh without colours).
fn sections(x: &[u8], wanted: &[Hash], header: usize, limits: &Limits) -> Vec<(Hash, Mesh, bool)> {
    let mut at: Vec<(usize, Hash)> = wanted.iter().filter_map(|h| Some((memchr::memmem::find(x, h)?, *h))).collect();
    at.sort_unstable();
    at.dedup();
    let mut out = Vec::new();
    for (k, &(i, hash)) in at.iter().enumerate() {
        // A section ends where the next configuration's starts.
        let end = at.get(k + 1).map_or(x.len(), |n| n.0);
        let count = u32_at(x, i + 8).unwrap_or(0) as usize;
        let mut mesh = Mesh::default();
        let mut cut = false;
        for r in Faces::new(x, i + 12, end) {
            if !r.header_agrees(x, header) {
                continue; // cosmetic thread skin
            }
            if mesh.geo.faces as usize >= count {
                break;
            }
            if mesh.geo.tris.len() + r.tri_count() > limits.max_triangles {
                cut = true;
                break;
            }
            mesh.geo.push(&r);
        }
        out.push((hash, mesh, cut));
    }
    out
}

type Colours = Vec<Option<Rgba>>;

/// Component path -> one colour per face, in face order.
pub fn colours(d: &[u8], entries: &[Entry]) -> HashMap<String, Colours> {
    if find(d, FACE, 0, d.len()).is_none() {
        return HashMap::new();
    }
    // Later faces refer to the face class by tag: the most common
    // `?? 80 01 00 00 00 ff ff ff ff 00 00`.
    let mut counts: HashMap<[u8; 2], (usize, usize)> = HashMap::new();
    for i in find_all(d, &[1, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0, 0], 2, d.len()) {
        if d[i - 1] == 0x80 {
            let c = counts.entry([d[i - 2], d[i - 1]]).or_insert((0, i));
            c.0 += 1;
        }
    }
    let tag = counts.iter().max_by_key(|(_, (n, at))| (*n, usize::MAX - *at)).map_or([0xff, 0xff], |(t, _)| *t);

    // One pass over every string, rather than one search per component.
    let mut names: HashMap<&str, usize> = HashMap::with_capacity(entries.len());
    for (i, e) in entries.iter().enumerate() {
        names.entry(e.name.as_str()).or_insert(i);
    }
    let mut marks: Vec<(usize, usize)> = Vec::new();
    let mut seen = vec![false; entries.len()];
    for i in memchr::memmem::find_iter(d, &WSTR) {
        let Some((text, _)) = wstr(d, i) else { continue };
        if let Some(&e) = names.get(text.as_str()) {
            if !std::mem::replace(&mut seen[e], true) {
                marks.push((i, e));
            }
        }
    }
    (0..marks.len())
        .into_par_iter()
        .map(|k| {
            let (from, e) = marks[k];
            let to = marks.get(k + 1).map_or(d.len(), |m| m.0);
            (entries[e].name.clone(), component_colours(d, from, to, tag))
        })
        .collect()
}

fn component_colours(d: &[u8], from: usize, to: usize, tag: [u8; 2]) -> Colours {
    const PAIR: &[u8] = &[1, 0, 0, 0, 0xff, 0xff, 0xff, 0xff];
    let faces: Vec<usize> = find_all(d, PAIR, from, to)
        .filter(|&i| {
            let by_tag = i >= from + 2 && d[i - 2..i] == tag;
            let by_name = i >= from + FACE.len() && &d[i - FACE.len()..i] == FACE;
            by_tag || by_name
        })
        .collect();
    let header_end = faces.first().copied().unwrap_or(to);
    // The appearance the assembly gives the component sits right after its
    // header, by class tag; older files mark it the way faces are marked.
    let name_end = wstr(d, from).map_or(from, |(_, e)| e);
    let over = colour::tagged_in(d, name_end, header_end.min(name_end.saturating_add(COMPONENT_HEADER)))
        .or_else(|| colour::vis_in(d, from, header_end))
        .map(|v| v.rgba(d));
    if let Some(c) = over {
        // An override at assembly level wins.
        return vec![Some(c); faces.len().max(1)];
    }
    let mut out: Colours = Vec::with_capacity(faces.len());
    let mut body_start = 0usize;
    for (j, &o) in faces.iter().enumerate() {
        let end = faces.get(j + 1).copied().unwrap_or(to);
        out.push(colour::vis_at(d, o + 4).map(|v| v.rgba(d)));
        if let Some(name_at) = colour::body_info(d, o, end) {
            let c = colour::body_colour(d, name_at);
            for f in &mut out[body_start..] {
                *f = f.or(c);
            }
            body_start = out.len();
        }
    }
    if out.is_empty() || out.iter().any(Option::is_none) {
        // A body without its own colour takes the part's, which the last body
        // record of the part carries.
        let mut last = None;
        let mut at = from;
        while let Some(name_at) = colour::body_info(d, at, to) {
            if let Some(c) = colour::body_colour(d, name_at) {
                last = Some(c);
            }
            at = name_at;
        }
        if let Some(c) = last {
            if out.is_empty() {
                out.push(Some(c));
            }
            for f in &mut out {
                *f = f.or(Some(c));
            }
        }
    }
    out
}

/// Colours for a mesh of `faces` faces, when the list can be trusted: one per
/// face, or all the same.
fn fit(list: &Colours, faces: usize) -> Option<Colours> {
    if list.len() == faces {
        return Some(list.clone());
    }
    let first = list.iter().flatten().next()?;
    list.iter().flatten().all(|c| c == first).then(|| vec![Some(*first); faces])
}

// ------------------------------------------------------------- instance tree

#[derive(Debug, Default)]
struct Reference {
    model: String,
    name: String,
    hidden: bool,
    suppressed: bool,
    xf: Option<Xf>,
}
#[derive(Debug, Default)]
struct SwModel {
    file: String,
    refs: Vec<Reference>,
}
#[derive(Debug, Default)]
struct Tree {
    models: HashMap<String, SwModel>,
    assembly_files: HashMap<String, bool>,
    root: Option<String>,
}

fn attrs(e: &BytesStart<'_>) -> BTreeMap<String, String> {
    e.attributes()
        .with_checks(false)
        .flatten()
        .filter_map(|a| {
            let key = String::from_utf8(a.key.local_name().as_ref().to_vec()).ok()?;
            let raw = String::from_utf8(a.value.into_owned()).ok()?;
            let value = quick_xml::escape::unescape(&raw).map(|v| v.into_owned()).unwrap_or(raw);
            Some((key, value))
        })
        .collect()
}

/// `swTransform`: 4x4, row vectors.
fn transform(s: &str) -> Option<Xf> {
    let v: Vec<f64> = s.split_ascii_whitespace().map(str::parse).collect::<Result<_, _>>().ok()?;
    if v.len() != 16 || v.iter().any(|x| !x.is_finite() || x.abs() > 1e6) {
        return None;
    }
    Some([v[0], v[4], v[8], v[12], v[1], v[5], v[9], v[13], v[2], v[6], v[10], v[14]])
}

fn tree(xml: &[u8], limits: &Limits) -> Tree {
    let text;
    let xml: &[u8] = if xml.starts_with(&[0xff, 0xfe]) {
        text = char::decode_utf16(xml[2..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])))
            .map(|r| r.unwrap_or('\u{fffd}'))
            .collect::<String>();
        text.as_bytes()
    } else {
        xml
    };
    let mut t = Tree::default();
    let mut reader = quick_xml::Reader::from_reader(xml);
    reader.config_mut().check_end_names = false;
    let mut stack: Vec<Option<String>> = Vec::new();
    let mut recent: Option<String> = None;
    let mut refs = 0usize;
    loop {
        let (e, opens) = match reader.read_event() {
            Ok(Event::Start(e)) => (e, true),
            Ok(Event::Empty(e)) => (e, false),
            Ok(Event::End(_)) => {
                stack.pop();
                continue;
            }
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => continue,
        };
        if stack.len() > 256 {
            break;
        }
        let mut model = None;
        match e.local_name().as_ref() {
            b"swModel" => {
                let mut a = attrs(&e);
                if let Some(id) = a.remove("id") {
                    let file = a.remove("swFileRef").unwrap_or_default();
                    t.models.insert(id.clone(), SwModel { file, refs: Vec::new() });
                    model = Some(id);
                }
            }
            b"swReference" => {
                if let Some(Some(parent)) = stack.last() {
                    refs += 1;
                    if refs > limits.max_nodes {
                        break;
                    }
                    let mut a = attrs(&e);
                    let yes = |v: Option<&String>| v.is_some_and(|v| v == "YES");
                    let r = Reference {
                        hidden: yes(a.get("swHidden")),
                        suppressed: yes(a.get("swSuppressed")),
                        xf: match a.get("swTransform") {
                            None => Some(IDENTITY),
                            Some(s) if s.trim().is_empty() => Some(IDENTITY),
                            Some(s) => transform(s),
                        },
                        name: format!(
                            "{}-{}",
                            a.get("swName").map_or("", String::as_str),
                            a.get("swReferenceNumber").map_or("", String::as_str)
                        ),
                        model: a.remove("swModelRef").unwrap_or_default(),
                    };
                    if let Some(m) = t.models.get_mut(parent) {
                        m.refs.push(r);
                    }
                }
            }
            b"swFile" => {
                let mut a = attrs(&e);
                if let Some(id) = a.remove("id") {
                    t.assembly_files.insert(id, a.get("swDocType").is_some_and(|v| v == "ASSEMBLY"));
                }
            }
            b"swConfiguration" => {
                let mut a = attrs(&e);
                let yes = a.get("swMostRecentConfiguration").is_some_and(|v| v == "YES");
                let m = a.remove("swModelRef");
                if yes && recent.is_none() {
                    recent = m.clone();
                }
                if t.root.is_none() {
                    t.root = m;
                }
            }
            _ => {}
        }
        if opens {
            stack.push(model);
        }
    }
    t.root = recent.or(t.root);
    t
}

/// `a * b`, both column vector.
fn mul(a: &Xf, b: &Xf) -> Xf {
    let mut o = [0f64; 12];
    for r in 0..3 {
        for c in 0..4 {
            o[4 * r + c] = (0..3).map(|k| a[4 * r + k] * b[4 * k + c]).sum::<f64>() + if c == 3 { a[4 * r + 3] } else { 0.0 };
        }
    }
    o
}

struct Placed {
    key: String,
    xf: Xf,
}

struct Walk<'a> {
    tree: &'a Tree,
    has_mesh: &'a dyn Fn(&str) -> bool,
    placed: Vec<Placed>,
    missing: usize,
    missing_names: Vec<String>,
    hidden: usize,
    suppressed: usize,
    nodes: usize,
    max_nodes: usize,
    max_instances: usize,
    truncated: bool,
}

impl Walk<'_> {
    fn go(&mut self, id: &str, at: &Xf, path: &mut Vec<String>) {
        let tree = self.tree;
        if path.len() > MAX_DEPTH {
            self.truncated = true;
            return;
        }
        let Some(model) = tree.models.get(id) else { return };
        for r in &model.refs {
            if self.nodes >= self.max_nodes || self.placed.len() >= self.max_instances {
                self.truncated = true;
                return;
            }
            self.nodes += 1;
            if r.suppressed {
                self.suppressed += 1;
                continue;
            }
            if r.hidden {
                self.hidden += 1;
                continue;
            }
            let Some(xf) = r.xf.as_ref().map(|x| mul(at, x)).filter(|x| x.iter().all(|v| v.is_finite())) else {
                self.missing += 1;
                continue;
            };
            path.push(r.name.to_lowercase());
            let child = tree.models.get(&r.model);
            let assembly = child.is_some_and(|c| !c.refs.is_empty() || tree.assembly_files.get(&c.file).copied().unwrap_or(false));
            let key = path.join("/");
            if (self.has_mesh)(&key) {
                self.placed.push(Placed { key, xf });
            } else if !assembly {
                self.missing += 1;
                if self.missing_names.len() < MAX_NAMES {
                    self.missing_names.push(r.name.chars().take(200).collect());
                }
            }
            if assembly {
                self.go(&r.model, &xf, path);
            }
            path.pop();
        }
    }
}

// ------------------------------------------------------------------- decode

pub fn decode(s: &Streams<'_>, limits: &Limits) -> Model {
    let version = s.dl_version();
    let mut m = Model::without(Kind::Assembly, Status::NoStream);
    m.dl_version = version;
    m.preview_png = s.get("PreviewPNG");
    let (Some(dir), Some(xml)) = (s.get(DIRECTORY), s.get(TREE)) else { return m };
    let (entries, _) = directory(&dir, limits.max_nodes);
    let header = header_len(version);

    // First, so this stream (the largest) is gone before the meshes arrive.
    let lists = match s.get(DISPLAY) {
        Some(dl) => {
            let end = find(&dl, b"uoTempSubAss", 0, dl.len()).unwrap_or(0);
            m.view = colour::find_view(&dl, end);
            colours(&dl, &entries)
        }
        None => HashMap::new(),
    };

    let mut wanted: BTreeMap<&str, Vec<Hash>> = BTreeMap::new();
    for e in entries.iter().filter(|e| !e.stream.is_empty()) {
        wanted.entry(e.stream.as_str()).or_default().push(e.hash[2]);
    }
    for v in wanted.values_mut() {
        v.sort_unstable();
        v.dedup();
    }
    let wanted: Vec<(&str, Vec<Hash>)> = wanted.into_iter().collect();
    let found: Vec<Vec<(Hash, Mesh, bool)>> = wanted
        .par_iter()
        .map(|(name, hashes)| match s.get(&format!("FaceTessellations/{name}")) {
            Some(x) => sections(&x, hashes, header, limits),
            None => Vec::new(),
        })
        .collect();
    let mut meshes: Vec<Mesh> = Vec::new();
    let mut by_hash: HashMap<Hash, u32> = HashMap::new();
    let (mut tris, mut faces) = (0usize, 0usize);
    for (hash, mesh, cut) in found.into_iter().flatten() {
        m.truncated |= cut;
        tris += mesh.geo.tris.len();
        faces += mesh.geo.faces as usize;
        if tris > limits.max_triangles || faces > limits.max_faces {
            m.truncated = true;
            break;
        }
        by_hash.insert(hash, meshes.len() as u32);
        meshes.push(mesh);
    }

    // Colours come from the component that owns the stream. Components that share
    // a mesh always share its colours: SolidWorks stores a separate mesh for one
    // that does not (0 exceptions in 12,686 placed parts).
    let mesh_of = |e: &Entry| -> Option<u32> {
        let k = if !e.stream.is_empty() || e.hash[1] == [0; 8] { e.hash[2] } else { e.hash[1] };
        by_hash.get(&k).copied().filter(|&i| !meshes[i as usize].geo.tris.is_empty())
    };
    let fitted: Vec<Option<(u32, Option<Colours>)>> = entries
        .iter()
        .map(|e| {
            let i = mesh_of(e)?;
            Some((i, lists.get(&e.name).and_then(|l| fit(l, meshes[i as usize].geo.faces as usize))))
        })
        .collect();
    for (e, f) in entries.iter().zip(&fitted) {
        if let (false, Some((i, Some(c)))) = (e.stream.is_empty(), f) {
            meshes[*i as usize].colours.clone_from(c);
        }
    }
    let mut component: HashMap<String, u32> = HashMap::new();
    for (e, f) in entries.iter().zip(fitted) {
        let Some((i, _)) = f else { continue };
        let key: Vec<&str> = e.name.split('/').map(|q| q.split('@').next().unwrap_or(q)).collect();
        component.insert(key.join("/").to_lowercase(), i);
    }

    let t = tree(&xml, limits);
    drop(xml);
    let has_mesh = |k: &str| component.contains_key(k);
    let mut w = Walk {
        tree: &t,
        has_mesh: &has_mesh,
        placed: Vec::new(),
        missing: 0,
        missing_names: Vec::new(),
        hidden: 0,
        suppressed: 0,
        nodes: 0,
        max_nodes: limits.max_nodes,
        max_instances: limits.max_instances,
        truncated: false,
    };
    if let Some(root) = &t.root {
        w.go(root, &IDENTITY, &mut Vec::new());
    }
    m.instances = w
        .placed
        .iter()
        .filter_map(|p| {
            Some(Instance { mesh: *component.get(&p.key)?, xf: p.xf })
        })
        .collect();
    m.missing = w.missing;
    m.missing_names = std::mem::take(&mut w.missing_names);
    m.hidden = w.hidden;
    m.suppressed = w.suppressed;
    m.truncated |= w.truncated;
    m.meshes = meshes;
    m.status = if m.instances.is_empty() {
        Status::Empty
    } else if m.missing > 0 || m.truncated {
        Status::Partial
    } else {
        Status::Ok
    };
    m
}
