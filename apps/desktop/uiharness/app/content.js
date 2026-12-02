// File bytes are a short marker that carries their own sha256, so 13,000 files cost nothing and hashes still line up.
const MARK = "HELIOS-HARNESS-FILE:";
export const contentFor = (sha) => new TextEncoder().encode(MARK + sha + "\n" + "0".repeat(160));
export const shaIn = (bytes) => { const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer ?? bytes); if (b.length < MARK.length + 64 || b[0] !== 72 || b[6] !== 45) return null; const s = new TextDecoder().decode(b.subarray(0, MARK.length + 64)); return s.startsWith(MARK) ? s.slice(MARK.length) : null; };
export const shaOfUpload = shaIn;
export function installDigest() {
  const real = crypto.subtle.digest.bind(crypto.subtle);
  crypto.subtle.digest = async (alg, data) => { const s = String(alg?.name ?? alg) === "SHA-256" ? shaIn(data) : null; if (!s) return real(alg, data); return Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16)).buffer; };
}
export const hex = async (bytes) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
