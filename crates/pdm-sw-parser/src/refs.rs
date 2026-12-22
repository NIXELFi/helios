//! External references of a SolidWorks file saved by 2015 or later.
//!
//! The file is a run of records (see `preview.rs`); the one named `Header2`
//! holds, in clear, the list SolidWorks itself reads before it opens anything:
//!
//! ```text
//! .. "moExtObjectList_c" .. path title "" origin "" ""   one per referenced file
//!                        .. path title "" ""     "" config   the file itself
//! ```
//!
//! Strings are MFC wide strings: `FF FE FF`, a length (1 byte; `FF` + u16), then
//! UTF-16LE. In a drawing the closing record is empty. A part made in the context
//! of an assembly lists that ASSEMBLY: it is why SolidWorks opens, and wants to
//! change, assemblies nobody asked for.
//!
//! No list means no references; no readable `Header2` means nothing is known.
//!
//! That list is right for parts and drawings. In an ASSEMBLY it also keeps names
//! that left long ago (147 of 337 real ones), so an assembly is read from its
//! component tree, `swXmlContents/COMPINSTANCETREE`: what stands directly under
//! any of its configurations. A part's list can be old too: it says what the part
//! names, not that the assembly still holds it.

extern crate alloc;
use crate::ref_hint::{RefCount, RefCounts, RefHint};
use alloc::string::String;
use alloc::vec::Vec;
use std::io::Read;

const MARKER: [u8; 6] = [0x14, 0x00, 0x06, 0x00, 0x08, 0x00];
const STREAM: &[u8] = b"Header2";
const TREE: &[u8] = b"swXmlContents/COMPINSTANCETREE";
const MAX_TREE: usize = 64 * 1024 * 1024;
const HEADER: usize = 26;
const LIST: &[u8] = b"moExtObjectList_c";
/// Far above any real header; the largest seen is under 200 KB.
const MAX_STREAM: usize = 16 * 1024 * 1024;
const MAX_CANDIDATES: usize = 4096;
const MAX_REFS: usize = 20_000;

/// `None`: no readable header, so nothing is known about this file.
pub fn parse(file: &[u8]) -> Option<Vec<RefHint>> {
    Some(parse_counts(file)?.refs.into_iter().map(|r| RefHint { path: r.path }).collect())
}

/// The same, with how many of each there are.
pub fn parse_counts(file: &[u8]) -> Option<RefCounts> {
    let header = stream(file, STREAM, MAX_STREAM)?;
    Some(match stream(file, TREE, MAX_TREE) {
        Some(tree) => components(&tree),
        None => RefCounts::unknown(refs_of(&header)),
    })
}

/// The current content of a stream.
fn stream(file: &[u8], name: &[u8], max: usize) -> Option<Vec<u8>> {
    let key = u32::from(*file.get(7)? & 7);
    let needle: Vec<u8> = name.iter().map(|b| b.rotate_right(key)).collect();
    // Saved in place, a file grows: the last good record is the current one.
    memchr::memmem::rfind_iter(file, &needle)
        .take(MAX_CANDIDATES)
        .find_map(|at| at.checked_sub(HEADER).and_then(|h| record(file, h, needle.len(), max)))
}

fn record(file: &[u8], h: usize, name: usize, max: usize) -> Option<Vec<u8>> {
    let head = file.get(h..h + HEADER)?;
    let u = |o: usize| u32::from_le_bytes([head[o], head[o + 1], head[o + 2], head[o + 3]]);
    if head[..6] != MARKER || u(22) as usize != name {
        return None;
    }
    let (crc, csize, size) = (u(10), u(14) as usize, u(18) as usize);
    if csize == 0 || size == 0 || size > max {
        return None;
    }
    let from = h + HEADER + name;
    let packed = file.get(from..from.checked_add(csize)?)?;
    let mut out = Vec::new();
    flate2::read::DeflateDecoder::new(packed).take(size as u64 + 1).read_to_end(&mut out).ok()?;
    if out.len() != size {
        return None;
    }
    let mut c = flate2::Crc::new();
    c.update(&out);
    (c.sum() == crc).then_some(out)
}

/// `swReference`: what stands there, once per instance.
struct Child {
    of: String,
    live: bool,
    is_virtual: bool,
}

/// The files standing directly under any configuration of the assembly, and how many
/// of each stand, not suppressed, in the configuration it was saved in.
fn components(xml: &[u8]) -> RefCounts {
    use alloc::collections::{BTreeMap, BTreeSet};
    let text = if xml.starts_with(&[0xff, 0xfe]) {
        let units: Vec<u16> = xml[2..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(xml).into_owned()
    };
    let mut file: BTreeMap<String, String> = BTreeMap::new();
    let mut model: BTreeMap<String, (String, Vec<Child>)> = BTreeMap::new();
    let mut roots: Vec<(String, bool)> = Vec::new();
    let mut cur: Option<String> = None;
    // Tags only: attribute values never hold a raw `<` or `>` in XML.
    for tag in text.split('<').skip(1) {
        let tag = tag.split('>').next().unwrap_or("");
        let name = tag.split([' ', '\t', '\r', '\n', '/']).next().unwrap_or("");
        match name.rsplit(':').next().unwrap_or("") {
            "swFile" => {
                let path = attr(tag, "swPath").filter(|p| !p.is_empty()).or_else(|| attr(tag, "swName"));
                if let (Some(id), Some(p)) = (attr(tag, "id"), path) {
                    file.insert(id, p);
                }
            }
            "swModel" => {
                cur = attr(tag, "id");
                if let Some(id) = &cur {
                    model.insert(id.clone(), (attr(tag, "swFileRef").unwrap_or_default(), Vec::new()));
                }
            }
            "swReference" => {
                if let (Some(m), Some(r)) = (cur.as_ref().and_then(|c| model.get_mut(c)), attr(tag, "swModelRef")) {
                    m.1.push(Child {
                        of: r,
                        live: attr(tag, "swSuppressed").as_deref() != Some("YES"),
                        is_virtual: attr(tag, "swIsVirtualComponent").as_deref() == Some("YES"),
                    });
                }
            }
            "swConfiguration" => {
                roots.extend(attr(tag, "swModelRef").map(|r| (r, attr(tag, "swMostRecentConfiguration").as_deref() == Some("YES"))));
            }
            _ => {}
        }
    }
    let path_of = |c: &Child| model.get(&c.of).and_then(|m| file.get(&m.0));
    // More than one configuration and none marked: which one is meant is not guessed.
    let mut marked = roots.iter().filter(|r| r.1);
    let now = match (marked.next(), marked.next()) {
        (Some(r), None) => Some(r),
        _ if roots.len() == 1 => roots.first(),
        _ => None,
    };
    let shown = now.and_then(|r| model.get(&r.0));
    let mut count: BTreeMap<String, u32> = BTreeMap::new();
    let mut virtual_parts = 0;
    for c in shown.iter().flat_map(|m| &m.1).filter(|c| c.live) {
        let path = path_of(c).map_or("", String::as_str);
        let base = path.rsplit(['/', '\\']).next().unwrap_or(path).to_lowercase();
        if base.contains('^') || (c.is_virtual && base.is_empty()) {
            virtual_parts += 1;
        } else if !base.is_empty() {
            *count.entry(base).or_insert(0) += 1;
        }
    }
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for child in roots.iter().filter_map(|r| model.get(&r.0)).flat_map(|m| &m.1) {
        let Some(path) = path_of(child) else { continue };
        let base = path.rsplit(['/', '\\']).next().unwrap_or(path);
        if stem(path).is_none() || base.contains('^') || !seen.insert(base.to_lowercase()) || out.len() >= MAX_REFS {
            continue;
        }
        let quantity = shown.map(|_| count.get(&base.to_lowercase()).copied().unwrap_or(0));
        out.push(RefCount { path: path.clone(), quantity });
    }
    RefCounts { refs: out, virtual_parts: shown.map(|_| virtual_parts) }
}

fn attr(tag: &str, key: &str) -> Option<String> {
    let mut from = 0;
    loop {
        let at = from + tag[from..].find(key)?;
        let rest = &tag[at + key.len()..];
        let alone = tag[..at].ends_with([' ', '\t', '\r', '\n', ':']);
        if alone && rest.starts_with("=\"") {
            let v = &rest[2..];
            let v = &v[..v.find('"')?];
            return Some(v.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&#39;", "'").replace("&amp;", "&"));
        }
        from = at + key.len();
    }
}

/// Every wide string from `from` on, in order.
fn strings(b: &[u8], from: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = from;
    while i + 4 <= b.len() && out.len() < MAX_REFS * 8 {
        if b[i..i + 3] != [0xff, 0xfe, 0xff] {
            i += 1;
            continue;
        }
        let (n, at) = match b[i + 3] {
            0xff => match b.get(i + 4..i + 6) {
                Some(l) => (u16::from_le_bytes([l[0], l[1]]) as usize, i + 6),
                None => break,
            },
            n => (n as usize, i + 4),
        };
        match b.get(at..at + n * 2) {
            Some(s) => {
                let units: Vec<u16> = s.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                out.push(String::from_utf16_lossy(&units));
                i = at + n * 2;
            }
            None => i += 1,
        }
    }
    out
}

fn stem(path: &str) -> Option<&str> {
    let base = path.rsplit(['/', '\\']).next()?;
    let dot = base.rfind('.')?;
    let ext = &base[dot + 1..];
    ["sldprt", "sldasm", "slddrw"].iter().any(|e| ext.eq_ignore_ascii_case(e)).then(|| &base[..dot])
}

fn refs_of(h: &[u8]) -> Vec<RefHint> {
    let Some(at) = memchr::memmem::find(h, LIST) else { return Vec::new() };
    let all = strings(h, at + LIST.len());
    // A record is a path followed by its own title: nothing else looks like that.
    let mut found: Vec<(usize, &str)> = Vec::new();
    for i in 0..all.len().saturating_sub(1) {
        if stem(&all[i]).is_some_and(|s| !s.is_empty() && s.eq_ignore_ascii_case(&all[i + 1])) {
            found.push((i, all[i].as_str()));
        }
    }
    // The closing record is the file itself. In a drawing it is empty, and more
    // strings than one record's tail stand behind the last reference.
    if found.last().is_some_and(|(i, _)| all.len() - (i + 2) <= 5) {
        found.pop();
    }
    let mut out: Vec<RefHint> = Vec::new();
    let mut seen = alloc::collections::BTreeSet::new();
    for (_, p) in found {
        // `name^assembly` lives inside that assembly; it is no file.
        let base = p.rsplit(['/', '\\']).next().unwrap_or(p);
        if base.contains('^') || !seen.insert(base.to_lowercase()) || out.len() >= MAX_REFS {
            continue;
        }
        out.push(RefHint { path: p.into() });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn s(t: &str) -> Vec<u8> {
        let u: Vec<u8> = t.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let n = u.len() / 2;
        let mut o = alloc::vec![0xff, 0xfe, 0xff];
        if n < 255 {
            o.push(n as u8);
        } else {
            o.push(0xff);
            o.extend((n as u16).to_le_bytes());
        }
        o.extend(u);
        o
    }
    fn rec(path: &str, tail: &[&str]) -> Vec<u8> {
        let title = stem(path).unwrap_or("");
        let mut o = s(path);
        o.extend(s(title));
        o.extend([1, 2, 3]);
        for t in tail {
            o.extend(s(t));
        }
        o
    }
    const REF: &[&str] = &["", "", "", ""];
    const ME: &[&str] = &["", "", "", "Default"];
    fn put(f: &mut Vec<u8>, name: &[u8], body: &[u8], key: u32) {
        let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        e.write_all(body).unwrap();
        let packed = e.finish().unwrap();
        let mut c = flate2::Crc::new();
        c.update(body);
        f.extend(MARKER);
        f.extend([0; 4]);
        f.extend(c.sum().to_le_bytes());
        f.extend((packed.len() as u32).to_le_bytes());
        f.extend((body.len() as u32).to_le_bytes());
        f.extend((name.len() as u32).to_le_bytes());
        f.extend(name.iter().map(|b| b.rotate_right(key)));
        f.extend(packed);
    }
    fn file(list: Option<Vec<u8>>, key: u32) -> Vec<u8> {
        let mut h = b"moHeader_c".to_vec();
        h.extend(s("someone"));
        if let Some(l) = list {
            h.extend(LIST);
            h.extend([1, 0]);
            h.extend(l);
        } else {
            h.extend(rec("C:\\x\\Self.SLDPRT", ME));
        }
        let mut f = alloc::vec![0, 0, 0, 0, 0, 0, 0, key as u8];
        f.extend([9; 40]);
        put(&mut f, STREAM, &h, key);
        f
    }
    fn names(f: &[u8]) -> Vec<String> {
        parse(f).unwrap().iter().map(|r| r.basename().into()).collect()
    }

    #[test]
    fn an_assembly_names_its_parts_and_not_itself() {
        let long = alloc::format!("C:\\{}\\Hub.SLDPRT", "deep\\".repeat(60));
        let l = [rec("G:\\a\\Upright LF.SLDPRT", REF), rec(&long, REF), rec("G:\\b\\upright lf.sldprt", REF), rec("C:\\t\\X^Corner.SLDPRT", REF), rec("G:\\a\\Corner.SLDASM", ME)].concat();
        for key in [0, 4, 7] {
            assert_eq!(names(&file(Some(l.clone()), key)), ["Upright LF.SLDPRT", "Hub.SLDPRT"]);
        }
    }
    #[test]
    fn an_assembly_is_read_from_its_tree_not_from_the_list_that_keeps_old_names() {
        let l = [rec("G:\\a\\Gone Long Ago.SLDPRT", REF), rec("G:\\a\\Corner.SLDASM", ME)].concat();
        let xml = r#"<?xml version="1.0"?><d:swRoot xmlns:d="x"><d:swFile id="f1" swPath="C:\a\Corner.SLDASM"/><d:swFile id="f2" swPath="C:\a\Nut (A &amp; S).SLDPRT"/>
<d:swFile id="f3" swPath="C:\a\Sub.SLDASM"/><d:swFile id="f4" swPath="C:\a\Deep.SLDPRT"/><d:swFile id="f5" swPath="C:\t\V^Corner.SLDPRT"/>
<d:swModel id="m1" swFileRef="f1"><d:swReference swModelRef="m2"/><d:swReference swModelRef="m2"/><d:swReference swModelRef="m3"/><d:swReference swModelRef="m5"/></d:swModel>
<d:swModel id="m2" swFileRef="f2"/><d:swModel id="m3" swFileRef="f3"><d:swReference swModelRef="m4"/></d:swModel><d:swModel id="m4" swFileRef="f4"/><d:swModel id="m5" swFileRef="f5"/>
<d:swConfiguration swName="Default" swModelRef="m1"/></d:swRoot>"#;
        let wide: Vec<u8> = [0xff, 0xfe].into_iter().chain(xml.encode_utf16().flat_map(u16::to_le_bytes)).collect();
        for body in [xml.as_bytes(), &wide] {
            let mut f = file(Some(l.clone()), 4);
            put(&mut f, TREE, body, 4);
            assert_eq!(names(&f), ["Nut (A & S).SLDPRT", "Sub.SLDASM"]);
        }
    }
    /// The same fixture as the edge function's reader (tests/vault/vaultRefsFunction.test.ts).
    const REPEATED: &str = include_str!("../tests/repeated-parts.xml");
    fn counted(xml: &str) -> RefCounts {
        let mut f = file(Some(rec("G:\\a\\Corner.SLDASM", ME)), 4);
        put(&mut f, TREE, xml.as_bytes(), 4);
        parse_counts(&f).unwrap()
    }
    fn pairs(c: &RefCounts) -> Vec<(&str, Option<u32>)> {
        c.refs.iter().map(|r| (r.path.rsplit('\\').next().unwrap(), r.quantity)).collect()
    }
    #[test]
    fn a_repeated_part_is_counted_in_the_configuration_saved_last() {
        let c = counted(REPEATED);
        assert_eq!(pairs(&c), [("Bolt.SLDPRT", Some(3)), ("Plug.SLDPRT", Some(0)), ("Hub.SLDPRT", Some(1)), ("Cover.SLDPRT", Some(0))]);
        assert_eq!(c.virtual_parts, Some(1));
    }
    #[test]
    fn which_configuration_is_not_guessed() {
        let c = counted(&REPEATED.replace("swMostRecentConfiguration=\"YES\"", ""));
        assert_eq!(pairs(&c)[0], ("Bolt.SLDPRT", None));
        assert_eq!((c.refs.len(), c.virtual_parts), (4, None));
        // An assembly read from its list has no instances to count.
        let c = parse_counts(&file(Some([rec("G:\\a\\Hub.SLDPRT", REF), rec("G:\\a\\Corner.SLDASM", ME)].concat()), 4)).unwrap();
        assert_eq!((pairs(&c), c.virtual_parts), (alloc::vec![("Hub.SLDPRT", None)], None));
    }
    #[test]
    fn a_part_in_context_names_its_assembly_even_after_a_rename() {
        let l = [rec("G:\\a\\Master.SLDASM", REF), rec("G:\\old name.SLDPRT", ME)].concat();
        assert_eq!(names(&file(Some(l), 4)), ["Master.SLDASM"]);
    }
    #[test]
    fn a_drawing_names_its_model() {
        let l = [rec("G:\\a\\Bracket.SLDPRT", REF), s(""), s(""), s(""), s(""), s(""), s("")].concat();
        assert_eq!(names(&file(Some(l), 4)), ["Bracket.SLDPRT"]);
    }
    #[test]
    fn no_list_is_no_references_and_no_header_is_unknown() {
        assert_eq!(parse(&file(None, 4)), Some(Vec::new()));
        assert_eq!(parse(b"not a solidworks file at all"), None);
        assert_eq!(parse(b""), None);
        let mut cut = file(None, 4);
        cut.truncate(cut.len() - 6);
        assert_eq!(parse(&cut), None);
        let mut bad = file(Some(rec("G:\\a\\Master.SLDASM", REF)), 4);
        let n = bad.len();
        bad[n - 5] ^= 0xff;
        assert_eq!(parse(&bad), None);
    }
}
