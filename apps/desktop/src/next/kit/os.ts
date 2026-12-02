import { IS_MAC, IS_WINDOWS } from "../../lib/platform";

/** What the interface imitates. Linux gets the Windows metrics inside its own frame. */
export const OS: "mac" | "win" = IS_MAC ? "mac" : "win";
/** Helios draws the caption buttons (frameless Windows window). */
export const DRAWS_FRAME = IS_WINDOWS;

/** Primary modifier, in words, never a symbol. */
export const MOD = OS === "mac" ? "Cmd" : "Ctrl";

/** Key text for a chord such as "Mod+Shift+E", in the order each platform writes it. */
export function keyText(chord: string, os: "mac" | "win" = OS): string {
  const parts = chord.split("+");
  const key = parts.pop()!;
  const has = (m: string) => parts.includes(m);
  const out: string[] = [];
  if (os === "mac") {
    if (has("Ctrl")) out.push("Control");
    if (has("Alt")) out.push("Option");
    if (has("Shift")) out.push("Shift");
    if (has("Mod")) out.push("Cmd");
  } else {
    if (has("Mod") || has("Ctrl")) out.push("Ctrl");
    if (has("Alt")) out.push("Alt");
    if (has("Shift")) out.push("Shift");
  }
  const names: Record<string, string> = {
    ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down",
    Escape: "Esc", Backspace: os === "mac" ? "Delete" : "Backspace", " ": "Space",
  };
  out.push(names[key] ?? (key.length === 1 ? key.toUpperCase() : key));
  return out.join(" ");
}

export const KEYS = {
  search: "Mod+K",
  settings: "Mod+,",
  filter: "Mod+F",
  undo: "Mod+Z",
  redo: OS === "mac" ? "Mod+Shift+Z" : "Mod+Y",
  back: OS === "mac" ? "Mod+[" : "Alt+ArrowLeft",
  forward: OS === "mac" ? "Mod+]" : "Alt+ArrowRight",
  sidebar: "Mod+Alt+S",
  inspector: "Mod+Alt+I",
  /** The car the whole window works on. */
  car: "Mod+Shift+P",
  refresh: OS === "mac" ? "Mod+R" : "F5",
  rename: OS === "mac" ? "Enter" : "F2",
  trash: OS === "mac" ? "Mod+Backspace" : "Delete",
  open: OS === "mac" ? "Enter" : "Enter",
  module: (n: number) => (OS === "mac" ? `Ctrl+${n}` : `Alt+${n}`),
} as const;

export const WORDS =
  OS === "win"
    ? { openPart: "Open in SolidWorks", show: "Show in File Explorer", trash: "Deleted", moveToTrash: "Delete..." }
    : { openPart: "Open", show: "Show in Finder", trash: "Deleted", moveToTrash: "Delete..." };

/** Commit first on Windows, last on the Mac. */
export function buttonOrder<T>(commit: T, cancel: T): [T, T] {
  return OS === "win" ? [commit, cancel] : [cancel, commit];
}
