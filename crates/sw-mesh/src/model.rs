//! What a file decodes to, before decimation.

use crate::colour::Rgba;
use crate::tess::Geometry;
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Part,
    Assembly,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    /// Everything the file says it has.
    Ok,
    /// Some faces or placed parts have no triangles. Still worth showing.
    Partial,
    /// Read, and there is no solid in it: sketches, reference geometry.
    Empty,
    /// Saved without a display mesh.
    NoStream,
    /// Not a file this reads (zeros, OLE from before 2015, something else).
    NotSolidWorks,
    /// Over the limits.
    TooLarge,
}

/// One stored mesh and one colour per CAD face.
#[derive(Clone, Debug, Default)]
pub struct Mesh {
    pub geo: Geometry,
    pub colours: Vec<Option<Rgba>>,
    pub fallback: Option<Rgba>,
}

/// Column vector transform, three rows of four.
pub type Xf = [f64; 12];
pub const IDENTITY: Xf = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];

#[derive(Clone, Debug)]
pub struct Instance {
    pub mesh: u32,
    pub xf: Xf,
}

#[derive(Clone, Debug)]
pub struct Model {
    pub kind: Kind,
    pub status: Status,
    pub meshes: Vec<Mesh>,
    pub instances: Vec<Instance>,
    /// Saved camera, columns right, up, toward the viewer.
    pub view: Option<[f64; 9]>,
    /// Faces the file declares and has no triangles for.
    pub missing_faces: usize,
    /// Visible placed parts with no triangles in this file.
    pub missing: usize,
    /// The first of their names.
    pub missing_names: Vec<String>,
    pub hidden: usize,
    pub suppressed: usize,
    /// Cosmetic thread skins left out.
    pub threads: usize,
    pub dl_version: u32,
    /// The picture SolidWorks saved, when there is one.
    pub preview_png: Option<Vec<u8>>,
    /// A limit cut the result short.
    pub truncated: bool,
}

impl Model {
    pub fn without(kind: Kind, status: Status) -> Self {
        Model {
            kind,
            status,
            meshes: Vec::new(),
            instances: Vec::new(),
            view: None,
            missing_faces: 0,
            missing: 0,
            missing_names: Vec::new(),
            hidden: 0,
            suppressed: 0,
            threads: 0,
            dl_version: 0,
            preview_png: None,
            truncated: false,
        }
    }

    /// Triangles as drawn, instances counted each time.
    pub fn drawn_triangles(&self) -> usize {
        self.instances.iter().filter_map(|i| self.meshes.get(i.mesh as usize)).map(|m| m.geo.tris.len()).sum()
    }
    /// Triangles as stored.
    pub fn stored_triangles(&self) -> usize {
        self.meshes.iter().map(|m| m.geo.tris.len()).sum()
    }
}
