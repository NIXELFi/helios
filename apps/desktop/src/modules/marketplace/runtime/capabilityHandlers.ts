// Host implementations behind each SDK capability. The broker only invokes one
// of these AFTER confirming the plugin declared the matching permission, so each
// handler can assume it is authorised — its job is just to do the real work
// (open a picker, save a blob, read/write namespaced storage).

import type { PluginManifest } from "@helios/plugin-sdk";
import type { CapabilityHandler } from "./broker";
import {
  migrateLegacyPluginStorage,
  pluginStorageKeys,
  pluginStorageNamespace,
} from "./pluginStorage";

export interface HostServices {
  /** Append a line to the plugin's host-side log console. */
  log: (line: string) => void;
  /** Surface a transient toast in the Helios chrome. */
  notify: (message: string, level: "info" | "warn" | "error") => void;
  /** The signed-in member's id — the storage namespace's outer scope. `null`
   *  only while signed out, which disables storage entirely (see below). */
  userId: string | null;
}

const STORAGE_QUOTA_BYTES = 1_000_000; // 1 MB per plugin (MVP soft cap)

/** Build the capability handlers bound to one plugin. Storage is namespaced by
 *  USER id AND plugin id, so one plugin can never read another's keys and one
 *  member can never read another's — see pluginStorage.ts. */
export function makeHandlers(manifest: PluginManifest, services: HostServices): Record<string, CapabilityHandler> {
  // No signed-in member means there is no namespace to write into. Rather than
  // fall back to a shared bucket (the exact cross-member leak we're closing), the
  // storage capability simply fails closed.
  const ns = services.userId ? pluginStorageNamespace(services.userId, manifest.id) : null;
  if (services.userId) {
    // Adopt anything this plugin stored before keys were per-user, so namespacing
    // doesn't read as "the add-on forgot all my settings" after an update.
    migrateLegacyPluginStorage(services.userId, manifest.id);
  }
  const requireNs = (): string => {
    if (!ns) throw new Error("plugin storage is unavailable while signed out");
    return ns;
  };

  return {
    // ── Tier 0 ──
    "host.log": (params) => {
      const args = (params as { args?: unknown[] })?.args ?? [];
      services.log(args.map((a) => String(a)).join(" "));
      return undefined;
    },
    "host.notify": (params) => {
      const p = (params as { message?: string; level?: "info" | "warn" | "error" }) ?? {};
      services.notify(String(p.message ?? ""), p.level ?? "info");
      return undefined;
    },
    // Context is delivered at the init handshake; this is just a fallback.
    "host.getContext": () => null,

    // ── Tier 1: file.read — user-mediated picker ──
    "file.read": async (params) => {
      const p = (params as { accept?: string; multiple?: boolean; directory?: boolean }) ?? {};
      // Without `multiple` the answer is the single file (or null), as it always was.
      return p.multiple || p.directory ? pickFiles(p.accept, !!p.directory) : pickFile(p.accept);
    },

    // ── Tier 1: file.write — user-confirmed save ──
    "file.write": (params) => {
      const p = (params as { bytes?: Uint8Array | string; suggestedName?: string }) ?? {};
      return saveFile(p.bytes ?? new Uint8Array(), p.suggestedName ?? "download.bin");
    },

    // ── Tier 1: clipboard.write — write-only, on the user's click ──
    // The plugin's sandboxed iframe can't reach the clipboard itself; the host
    // writes it (the click's user activation reaches ancestor frames). Only PNG
    // images and plain text; nothing is ever read back.
    "clipboard.write": async (params) => {
      // The install screen promises "only when you click". Engines without
      // userActivation make their own gesture check in navigator.clipboard.
      if (navigator.userActivation && !navigator.userActivation.isActive) throw new Error("clipboard.write only works right after a click");
      const p = (params as { bytes?: Uint8Array; text?: string; type?: string }) ?? {};
      if (typeof p.text === "string") {
        await navigator.clipboard.writeText(p.text);
        return undefined;
      }
      if (p.type !== "image/png" || !(p.bytes instanceof Uint8Array)) throw new Error("clipboard.write takes text or PNG bytes");
      const blob = new Blob([new Uint8Array(p.bytes)], { type: "image/png" });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      return undefined;
    },

    // ── Tier 1: storage — namespaced + quota'd ──
    "storage.get": (params) => {
      const prefix = requireNs();
      const key = (params as { key?: string })?.key ?? "";
      const raw = localStorage.getItem(prefix + key);
      return raw === null ? null : JSON.parse(raw);
    },
    "storage.set": (params) => {
      const prefix = requireNs();
      const p = (params as { key?: string; value?: unknown }) ?? {};
      const key = String(p.key ?? "");
      const serialized = JSON.stringify(p.value ?? null);
      // Enforce a CUMULATIVE per-plugin quota, not just per-value, so a plugin
      // can't exhaust the host's shared localStorage by writing many small keys.
      let total = serialized.length;
      for (const k of pluginStorageKeys(prefix)) {
        if (k !== prefix + key) total += (localStorage.getItem(k) ?? "").length;
      }
      if (total > STORAGE_QUOTA_BYTES) {
        throw new Error("plugin storage quota (1 MB) exceeded");
      }
      localStorage.setItem(prefix + key, serialized);
      return undefined;
    },
    "storage.keys": () => {
      const prefix = requireNs();
      return pluginStorageKeys(prefix).map((k) => k.slice(prefix.length));
    },
    "storage.delete": (params) => {
      const prefix = requireNs();
      const key = (params as { key?: string })?.key ?? "";
      localStorage.removeItem(prefix + key);
      return undefined;
    },

    // ── Tier 2: engine bridges — declared-gated, not wired in the MVP. A plugin
    // that declared engine:matlab passes the broker's permission gate and lands
    // here; one that did NOT declare it never reaches this point. ──
    "engine.matlab.run": () => {
      throw new Error("the MATLAB bridge is not available in this build (arrives in Sub-project E)");
    },
  };
}

type Picked = { name: string; bytes: Uint8Array; path?: string };

/** Open the native picker. `null` = cancelled; otherwise the chosen files. */
function pickInput(accept: string | undefined, multiple: boolean, directory: boolean): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    // The folder dialog can't filter; pickFiles applies `accept` afterwards.
    if (accept && !directory) input.accept = accept;
    if (multiple || directory) input.multiple = true;
    if (directory) (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    input.style.display = "none";
    let settled = false;
    const finish = (value: File[] | null) => {
      if (settled) return;
      settled = true;
      if (input.parentNode) input.parentNode.removeChild(input);
      resolve(value);
    };
    input.addEventListener("change", () => {
      const files = Array.from(input.files ?? []);
      finish(files.length ? files : null);
    });
    // Modern browsers (incl. the WebView2 the desktop app uses) fire `cancel` on
    // the file input when the dialog is dismissed — a reliable signal that does
    // NOT risk clobbering a genuine selection the way a focus/timer heuristic did.
    input.addEventListener("cancel", () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

export async function pickFile(accept?: string): Promise<Picked | null> {
  const files = await pickInput(accept, false, false);
  const file = files?.[0];
  if (!file) return null;
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

/** Most a plugin can be handed in one go: past this the bytes would not fit in the webview. */
const MAX_PICK_BYTES = 500 * 1024 * 1024;

/** Does the name end in one of the extensions in `accept` (".csv,.mat")? True when it lists none. */
function accepted(name: string, accept?: string): boolean {
  const exts = (accept ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => s.startsWith("."));
  return !exts.length || exts.some((x) => name.toLowerCase().endsWith(x));
}

/** Several files, or a whole directory: each result carries its relative `path` for directory picks.
 *  In a directory only files matching `accept` are read, so a plugin never gets the rest of the folder. */
export async function pickFiles(accept?: string, directory = false): Promise<Picked[]> {
  const picked = await pickInput(accept, true, directory);
  if (!picked) return [];
  const files = directory ? picked.filter((f) => accepted(f.name, accept)) : picked;
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_PICK_BYTES) throw new Error(`Those files come to ${Math.round(total / 1048576).toLocaleString()} MB. Pick up to 500 MB at a time.`);
  const out: Picked[] = [];
  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    out.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), path: rel || undefined });
  }
  return out;
}

/**
 * The save dialog the permission promises. A webview download action is
 * cancelled on macOS (nothing was saved, and the plugin was told it had been),
 * so inside Helios the real dialog is used and the real answer returned.
 * True: written. False: cancelled. A failed write throws, and the plugin gets
 * the error.
 */
export async function saveFile(bytes: Uint8Array | string, suggestedName: string): Promise<boolean> {
  // A name, never a path: a plugin must not steer the dialog out of the folder
  // the person is looking at.
  const name = suggestedName.split(/[\\/]/).pop()?.trim() || "download.bin";
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) {
    // A plain browser (dev): download it.
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/octet-stream" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Deferred: revoking right after the click can cancel a large download.
    setTimeout(() => URL.revokeObjectURL(url), 0);
    return true;
  }
  const { save } = await import("@tauri-apps/plugin-dialog");
  const { writeFile } = await import("@tauri-apps/plugin-fs");
  const ext = /\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1];
  const path = await save({ defaultPath: name, ...(ext ? { filters: [{ name: ext.toUpperCase(), extensions: [ext] }] } : {}) });
  if (!path) return false;
  await writeFile(path, data);
  return true;
}
