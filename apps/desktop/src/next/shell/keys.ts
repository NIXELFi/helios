import { createContext, useContext, useEffect, useRef } from "react";
import type { ShellPlace } from "../../shell/useShellServices";
import { KEYS, OS } from "../kit/os";
import { anyLayer, keyboardTaken } from "../kit/layers";

/** A chord: `Mod+E`, `Mod+Shift+E`, `Alt+ArrowLeft`, `F2`, `y`, `?`. Mod is Cmd on the Mac and Ctrl elsewhere. */
export function chordOf(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, os: "mac" | "win" = OS): string {
  const mod = os === "mac" ? e.metaKey : e.ctrlKey;
  const ctrl = os === "mac" ? e.ctrlKey : false;
  let key = e.key;
  // Option and Control change what a key types. The physical key is what was meant.
  if (e.altKey || ctrl || mod) {
    if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
    else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  }
  const letter = /^[a-z]$/i.test(key);
  if (letter) key = mod || ctrl || e.altKey ? key.toUpperCase() : key.toLowerCase();
  const parts: string[] = [];
  if (mod) parts.push("Mod");
  if (ctrl) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  // For a symbol the shift is already in the character (`?`).
  if (e.shiftKey && (letter || key.length > 1 || mod || ctrl || e.altKey)) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

/** Write `Mod+e`, `Shift+Mod+E`: one spelling inside. */
export function normalChord(c: string): string {
  const parts = c.split("+");
  let key = parts.pop()!;
  if (key === "" ) key = "+";
  const has = (m: string) => parts.includes(m);
  const any = has("Mod") || has("Ctrl") || has("Alt");
  if (/^[a-z]$/i.test(key)) key = any ? key.toUpperCase() : key.toLowerCase();
  return [has("Mod") && "Mod", has("Ctrl") && "Ctrl", has("Alt") && "Alt", has("Shift") && "Shift", key].filter(Boolean).join("+");
}

export function isEditable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName !== "INPUT") return false;
  return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset"].includes((el as HTMLInputElement).type);
}

export interface KeyOptions {
  /** Also while typing. Only for chords with a modifier, such as Mod F. */
  inFields?: boolean;
  /** Also on auto repeat (held arrows). */
  repeat?: boolean;
}
export type KeyHandler = (e: KeyboardEvent) => boolean | void;

interface Entry {
  module: ShellPlace;
  chord: string;
  run: KeyHandler;
  opts: KeyOptions;
}
const entries = new Set<Entry>();

export const ModuleIdContext = createContext<ShellPlace | null>(null);
export function useModuleId(): ShellPlace {
  const id = useContext(ModuleIdContext);
  if (!id) throw new Error("useModuleId outside a next module");
  return id;
}

/**
 * Keys of this module. They work only while it is on screen, never while typing
 * (unless `inFields`), never under a menu, panel, sheet or dialog, and never
 * for a key something inside already used. Return `false` to let it pass on.
 * Single letters are fine here and nowhere else.
 */
export function useModuleKeys(map: Record<string, KeyHandler | [KeyHandler, KeyOptions] | null | false | undefined>): void {
  const module = useModuleId();
  const ref = useRef(map);
  ref.current = map;
  const chords = Object.keys(map).sort().join("|");
  useEffect(() => {
    const mine: Entry[] = chords.split("|").filter(Boolean).map((raw) => ({
      module,
      chord: normalChord(raw),
      opts: (() => {
        const v = ref.current[raw];
        return Array.isArray(v) ? v[1] : {};
      })(),
      run: (e) => {
        const v = ref.current[raw];
        if (!v) return false;
        return (Array.isArray(v) ? v[0] : v)(e);
      },
    }));
    for (const m of mine) entries.add(m);
    return () => {
      for (const m of mine) entries.delete(m);
    };
  }, [module, chords]);
}

/** Called by the frame for every key that nothing else took. True when a module used it. */
export function dispatchModuleKey(e: KeyboardEvent, active: ShellPlace): boolean {
  if (e.defaultPrevented || keyboardTaken() || e.isComposing) return false;
  const chord = chordOf(e);
  const typing = isEditable(e.target);
  // Latest registered first: a detail view wins over the list behind it.
  for (const en of [...entries].reverse()) {
    if (en.module !== active || en.chord !== chord) continue;
    if (typing && !en.opts.inFields) continue;
    if (e.repeat && !en.opts.repeat) continue;
    if (en.run(e) === false) continue;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return false;
}

/**
 * Undo everywhere: when no module used the key, the Undo on the note this module
 * shows is pressed, as a click would. Never while typing (the field undoes its
 * own words), never under a menu or dialog. True when there was one.
 */
export function pressNoteUndo(e: KeyboardEvent, active: ShellPlace): boolean {
  // Under anything open, even a popover or a line, the key is not about the note behind it.
  if (e.defaultPrevented || anyLayer() || e.isComposing || e.repeat || isEditable(e.target)) return false;
  if (chordOf(e) !== normalChord(KEYS.undo)) return false;
  const scene = document.querySelector(`[data-scene="${active}"]`);
  const seq = (b: Element) => Number(b.closest(".nx-note")?.getAttribute("data-seq") ?? 0);
  const undo = [...(scene?.querySelectorAll<HTMLButtonElement>('.nx-note [data-t="undo"]') ?? [])]
    .filter((b) => b.textContent?.trim() === "Undo" && b.getAttribute("aria-disabled") !== "true")
    .sort((a, b) => seq(b) - seq(a))[0];
  if (!undo) return false;
  e.preventDefault();
  undo.click();
  return true;
}

/** Tests only. */
export function __resetKeys() {
  entries.clear();
}
