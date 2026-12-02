/**
 * Preview picker for the start-up animations, dev builds only: Ctrl+Alt+Shift+B
 * (Cmd on a Mac) toggles a small panel to choose a variant and replay it. Plain DOM, outside
 * React and outside either look, so it works the same in both and can be
 * deleted in one go once a variant is chosen.
 */
import "./picker.css";
import { BOOT_VARIANTS } from "./variants";
import { chooseVariant, currentVariant, replayBoot, replayRestore } from "./handoff";

const ID = "helios-boot-picker";

function close(): void {
  document.getElementById(ID)?.remove();
}

function render(panel: HTMLElement): void {
  const cur = currentVariant().id;
  panel.replaceChildren();
  const head = document.createElement("div");
  head.className = "hbp-head";
  const title = document.createElement("strong");
  title.textContent = "Start-up animation (preview)";
  const x = document.createElement("button");
  x.type = "button";
  x.className = "hbp-x";
  x.setAttribute("aria-label", "Close");
  x.textContent = "×";
  x.onclick = close;
  head.append(title, x);
  panel.append(head);

  const list = document.createElement("div");
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-label", "Animation");
  for (const v of BOOT_VARIANTS) {
    const row = document.createElement("label");
    row.className = "hbp-row";
    const r = document.createElement("input");
    r.type = "radio";
    r.name = "hbp-variant";
    r.value = v.id;
    r.checked = v.id === cur;
    r.onchange = () => {
      chooseVariant(v.id);
      render(panel);
      replayBoot();
    };
    const txt = document.createElement("span");
    const name = document.createElement("b");
    name.textContent = v.label;
    const about = document.createElement("small");
    about.textContent = v.about;
    txt.append(name, about);
    row.append(r, txt);
    list.append(row);
  }
  panel.append(list);

  const acts = document.createElement("div");
  acts.className = "hbp-acts";
  const btn = (label: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onclick = run;
    acts.append(b);
  };
  btn("Replay start", () => replayBoot());
  btn("Slow start", () => replayBoot(2600));
  btn("Replay restore", () => replayRestore());
  btn("Reload window", () => {
    if (window.confirm("Reload the window to see a real start? Anything unsaved in it is lost.")) location.reload();
  });
  panel.append(acts);

  const note = document.createElement("p");
  note.className = "hbp-note";
  note.textContent = "Minimize and restore the window to see the restore for real.";
  panel.append(note);
}

export function toggleBootPicker(): void {
  if (document.getElementById(ID)) return close();
  const panel = document.createElement("div");
  panel.id = ID;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Start-up animation preview");
  render(panel);
  document.body.append(panel);
  panel.querySelector<HTMLInputElement>("input:checked")?.focus();
}

let installed = false;

export function installBootPicker(): void {
  if (installed) return;
  installed = true;
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.code === "KeyB" && e.altKey && e.shiftKey && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        toggleBootPicker();
      } else if (e.key === "Escape" && document.getElementById(ID)) {
        e.stopPropagation();
        close();
      }
    },
    true,
  );
}
