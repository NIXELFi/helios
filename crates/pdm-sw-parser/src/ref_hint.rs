use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct RefHint {
    /// Raw path string as it appeared in the SW file. May be Windows-style
    /// (`..\parts\foo.sldprt`), Unix-style (`/Users/x/foo.sldprt`), or just a
    /// basename (`foo.sldprt`). Resolution against the vault is done elsewhere.
    pub path: String,
}

/// One referenced file of an assembly, with how often it stands in it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RefCount {
    pub path: String,
    /// Instances directly in the assembly, not suppressed, in the configuration it was
    /// saved in. 0: only suppressed there, or only in another configuration. `None`:
    /// not known, which is never to be shown as one.
    pub quantity: Option<u32>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefCounts {
    pub refs: Vec<RefCount>,
    /// Components that live inside the assembly and are no file. `None`: not known.
    pub virtual_parts: Option<u32>,
}

impl RefCounts {
    /// References from a place that names each file once, however often it is used.
    pub fn unknown(refs: Vec<RefHint>) -> Self {
        Self { refs: refs.into_iter().map(|r| RefCount { path: r.path, quantity: None }).collect(), virtual_parts: None }
    }
}

impl RefHint {
    /// Last path segment after either '/' or '\\'.
    pub fn basename(&self) -> &str {
        let last_slash = self.path.rfind(['/', '\\']);
        match last_slash {
            Some(i) => &self.path[i + 1..],
            None => &self.path,
        }
    }
}
