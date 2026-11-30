//! Display meshes out of SolidWorks parts and assemblies.
//!
//! SolidWorks saves, next to the model, the triangles it last drew. This crate
//! reads those and nothing else: no geometry kernel, no SolidWorks code, no
//! referenced file is opened. The layout was worked out from the team's own
//! files (2015 and later); it is not documented and can change with any
//! release, so every record must check itself (counts that agree, unit sized
//! arrays, sizes inside the stream) and anything that does not is skipped.
//!
//! The result is a *display* mesh from the last save. It is good for looking,
//! never for machining.
//!
//! ```text
//! bytes -> container (streams) -> part | asm (Model) -> lod (decimation) -> pack (one buffer)
//! ```
//!
//! Hostile input: no unsafe, no unchecked read in the decoders, and every
//! allocation and loop is bounded by [`Limits`].

#![forbid(unsafe_code)]

pub mod asm;
mod bytes;
mod colour;
pub mod container;
pub mod lod;
pub mod model;
pub mod pack;
pub mod part;
#[cfg(feature = "synth")]
pub mod synth;
pub mod tess;
pub mod view;

pub use model::{Kind, Model, Status};
pub use pack::{pack, Detail, Level};

/// Work bounds. The defaults are above every real file seen (largest: 372 MB,
/// 12.7 M triangles drawn).
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// Largest file accepted.
    pub max_file: usize,
    /// Largest single stream after inflating.
    pub max_stream: usize,
    /// Bytes inflated over the whole file.
    pub max_inflated: u64,
    /// Stored triangles, before instancing.
    pub max_triangles: usize,
    /// CAD faces, before instancing.
    pub max_faces: usize,
    /// Placed parts.
    pub max_instances: usize,
    /// Nodes visited in the instance tree (shared subassemblies multiply).
    pub max_nodes: usize,
    /// Triangles drawn after decimation, per detail.
    pub fast_triangles: usize,
    pub fine_triangles: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_file: 1024 * 1024 * 1024,
            max_stream: 512 * 1024 * 1024,
            max_inflated: 1536 * 1024 * 1024,
            max_triangles: 24_000_000,
            max_faces: 2_000_000,
            max_instances: 50_000,
            max_nodes: 250_000,
            fast_triangles: 800_000,
            fine_triangles: 4_000_000,
        }
    }
}

/// Decode a part or an assembly. The container says which it is.
pub fn decode(file: &[u8], limits: &Limits) -> Model {
    if file.len() > limits.max_file {
        return Model::without(Kind::Part, Status::TooLarge);
    }
    let streams = container::Streams::open(file, limits);
    if streams.is_empty() {
        return Model::without(Kind::Part, Status::NotSolidWorks);
    }
    if streams.has(asm::DIRECTORY) || streams.has(asm::TREE) {
        asm::decode(&streams, limits)
    } else {
        part::decode(&streams, limits)
    }
}
