import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { busyReasons } from "./busy";

/** The question, in words: what is not saved or not finished, one per line. */
export function quitWords(reasons: readonly string[]): string {
  return `${reasons.length === 1 ? "This is" : "These are"} not saved or not finished:\n\n${reasons.map((r) => `• ${r}`).join("\n")}\n\nQuit anyway, and lose ${reasons.length === 1 ? "it" : "them"}?`;
}

/** Ask, or say there is nothing to ask. Returns once Rust has the answer. */
export async function answerQuit(seq: number, reasons: readonly string[], askPerson: (words: string) => Promise<boolean>): Promise<void> {
  if (!reasons.length) return void (await invoke("quit_answer", { seq, ask: false }));
  // Rust brings the window up first; its wait for an answer ends here.
  await invoke("quit_answer", { seq, ask: true });
  let go: boolean;
  try {
    go = await askPerson(quitWords(reasons));
  } catch {
    // No dialog could be shown: Quit must still quit.
    go = true;
  }
  await invoke("quit_settle", { seq, go });
}

/**
 * Tray Quit, and closing the window when the close action is Quit, ask this
 * page first (src-tauri/src/quit.rs). With nothing in the busy list Helios
 * quits at once; else a dialog lists it, Quit anyway or Cancel. A page that
 * does not answer within 3 seconds is quit anyway, by Rust.
 */
export function useQuitAsk(): void {
  useEffect(() => {
    let off: (() => void) | null = null;
    let gone = false;
    void listen<number>("helios://quit-ask", (e) => {
      void answerQuit(e.payload, busyReasons(), async (words) => {
        const { ask } = await import("@tauri-apps/plugin-dialog");
        return ask(words, { title: "Quit Helios?", kind: "warning", okLabel: "Quit anyway", cancelLabel: "Cancel" });
      }).catch(() => {
        // Rust quits by itself when no answer comes.
      });
    }).then((u) => (gone ? u() : (off = u)), () => {});
    return () => {
      gone = true;
      off?.();
    };
  }, []);
}
