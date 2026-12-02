//! sha256 of file bytes. sha2 0.10 runs in software on Apple silicon (its ARM
//! code sits behind a feature that needs another crate), so there the digest
//! comes from ring, which TLS already links. Everywhere else it is sha2.

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
type Inner = ring::digest::Context;
#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
type Inner = sha2::Sha256;

pub struct Sha256(Inner);

impl Sha256 {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    pub fn new() -> Self {
        Sha256(Inner::new(&ring::digest::SHA256))
    }

    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    pub fn new() -> Self {
        Sha256(sha2::Digest::new())
    }

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    pub fn update(&mut self, bytes: &[u8]) {
        self.0.update(bytes);
    }

    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    pub fn update(&mut self, bytes: &[u8]) {
        sha2::Digest::update(&mut self.0, bytes);
    }

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    pub fn finalize(self) -> [u8; 32] {
        let mut out = [0u8; 32];
        out.copy_from_slice(self.0.finish().as_ref());
        out
    }

    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    pub fn finalize(self) -> [u8; 32] {
        sha2::Digest::finalize(self.0).into()
    }

    pub fn digest(bytes: &[u8]) -> [u8; 32] {
        let mut h = Self::new();
        h.update(bytes);
        h.finalize()
    }
}

#[cfg(test)]
mod tests {
    use super::Sha256;

    #[test]
    fn agrees_with_sha2_at_every_block_edge_and_split() {
        let data: Vec<u8> = (0..1000u32).map(|i| (i * 31 % 251) as u8).collect();
        for len in [0, 1, 55, 56, 63, 64, 65, 127, 128, 129, 1000] {
            let reference: [u8; 32] = <sha2::Sha256 as sha2::Digest>::digest(&data[..len]).into();
            assert_eq!(Sha256::digest(&data[..len]), reference, "len {len}");
            let mut h = Sha256::new();
            data[..len].chunks(7).for_each(|c| h.update(c));
            assert_eq!(h.finalize(), reference, "len {len} in pieces");
        }
    }
}
