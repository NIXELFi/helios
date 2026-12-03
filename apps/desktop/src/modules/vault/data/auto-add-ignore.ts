// What automatic vaulting never picks up by itself: installers, programs and
// the temporary folders they unpack. 2026-12-02: a MATLAB installer downloaded
// into a vault folder unpacked 1,252 files into `_temp_matlab_R2026b_Windows`
// beside itself, and auto add vaulted 325 of them (.dll, .pak, .bpf) as drafts
// before anyone could stop it. A person can still add any of these by hand;
// this only keeps a background job from doing it.

/** Folders whose contents are never a team's work: unpacked installers, OS bins, archive junk. */
const JUNK_DIR = [
  /^_temp(?![a-z])/i, // installer self-extract (MATLAB `_temp_matlab_*`), not _Templates
  /^\$/, // `$RECYCLE.BIN`, `$WINDOWS.~BT`, `$Temp`
  /^__MACOSX$/i,
  /^node_modules$/i,
];

/** Programs, installer payloads and half-downloaded files. */
const JUNK_EXT = new Set([
  "exe", "msi", "msp", "msix", "msixbundle", "appx", "appxbundle",
  "dll", "sys", "ocx", "drv", "so", "dylib", "pdb",
  "pak", "bpf", "cab", "iso", "dmg", "pkg", "deb", "rpm",
  "tmp", "temp", "crdownload", "part", "partial", "download",
  "lnk",
]);

const JUNK_NAME = new Set(["thumbs.db", "desktop.ini"]);

/** Why auto add leaves this vault-relative path alone, or null when it may add it. Pure. */
export function autoAddSkipReason(relativePath: string): string | null {
  const parts = relativePath.split(/[\\/]+/).filter(Boolean);
  const name = parts.pop();
  if (!name) return null;
  const dir = parts.find((p) => JUNK_DIR.some((re) => re.test(p)));
  if (dir) return `in ${dir}, a temporary or system folder`;
  if (JUNK_NAME.has(name.toLowerCase())) return "a system file";
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (JUNK_EXT.has(ext)) return `a .${ext} file (programs and downloads are not added by themselves)`;
  return null;
}
