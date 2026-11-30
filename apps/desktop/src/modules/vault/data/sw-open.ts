// Open a copy in SolidWorks, and say in words why it did not. SolidWorks's own file
// launcher has one sentence for everything.

import { invoke } from "@tauri-apps/api/core";

export interface SwOpened {
  status: string;
  detail: string | null;
}

/** swFileLoadError_e: bits. */
const WHY: readonly (readonly [number, (name: string) => string])[] = [
  [8192, (n) => `${n} was saved in a newer SolidWorks than the one that is running.`],
  [65536, (n) => `SolidWorks already has another ${n} open, from a different folder. It can only have one of a name: close that one first.`],
  [2097152, (n) => `SolidWorks says ${n} needs repair.`],
  [4194304, (n) => `SolidWorks says important data in ${n} is damaged.`],
  [1024, (n) => `SolidWorks says ${n} is not one of its files. It may be damaged.`],
  [262144, () => "SolidWorks is out of memory or other resources. Close something in it and try again."],
  [8388608, () => "SolidWorks is busy. Finish what it is doing, then try again."],
  [1048576, () => "An add-in in SolidWorks stopped it from opening."],
  [524288, (n) => `${n} has no display data for the way SolidWorks opened it.`],
  [2, (n) => `SolidWorks could not find ${n}.`],
];

export function swOpenText(r: SwOpened, name: string): string | null {
  switch (r.status) {
    case "opened":
    case "active":
    case "starting":
      return null;
    case "same-name":
      return `SolidWorks already has another ${name} open${r.detail ? `, from ${r.detail}` : ""}. It can only have one of a name: close that one first.`;
    case "wait":
      return "SolidWorks is still starting. Open it again in a moment.";
    case "busy":
      return "SolidWorks is still opening another file, or is asking something. Look in SolidWorks, then try again.";
    case "slow":
      return `SolidWorks is still opening ${name}, or is asking something. Look in SolidWorks.`;
    case "unreachable":
      return "SolidWorks is running but does not answer Helios. Finish or close what it is asking; if it runs as administrator, open the file from there.";
    case "none":
      return "SolidWorks is not installed on this computer.";
    case "error": {
      const n = Number(r.detail);
      const why = Number.isFinite(n) && n > 0 ? WHY.find(([bit]) => (n & bit) !== 0) : undefined;
      return why ? why[1](name) : `SolidWorks did not open ${name}${r.detail && n > 0 ? ` (error ${r.detail})` : ""}.`;
    }
    default:
      return `SolidWorks could not be asked to open ${name}.`;
  }
}

export async function openInSolidWorks(path: string, name: string): Promise<{ ok: true; text: string } | { ok: false; text: string }> {
  try {
    const r = await invoke<SwOpened>("sw_open", { path });
    const bad = swOpenText(r, name);
    return bad ? { ok: false, text: bad } : { ok: true, text: "" };
  } catch (e) {
    return { ok: false, text: `Not opened: ${e instanceof Error ? e.message : String(e)}.` };
  }
}
