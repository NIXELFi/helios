/* What is on screen, as one picture. */
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { logs } from "../../lib/logs/logs-store";
import { tokens } from "../kit";
import { slugifyForFilename } from "../../lib/workspace-bundle";
import { colorFont } from "./fonts";
import { clockText, lapTime, pairName } from "./names";
import { notes } from "./note";
import { moveTo, readUs, type Pair } from "./model";

function draw(pair: Pair): HTMLCanvasElement | null {
  const strip = document.querySelector<HTMLElement>(".nx-logs-strip");
  if (!strip) return null;
  const box = strip.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const head = 44;
  const c = document.createElement("canvas");
  c.width = Math.round(box.width * dpr);
  c.height = Math.round((box.height + head) * dpr);
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.scale(dpr, dpr);
  const t = tokens(strip, ["content", "insp", "ink", "ink2", "line", "gain", "loss"]);
  const font = colorFont();
  ctx.fillStyle = t.content;
  ctx.fillRect(0, 0, box.width, box.height + head);
  ctx.textBaseline = "middle";
  ctx.fillStyle = t.ink;
  ctx.font = font(15, 600);
  const all = logs.get().sessions;
  const main = pair.run ? (pair.mainRef && pair.main?.lap ? `${pairName(pair.run, pair.mainRef.lapIndex, all)}  ${lapTime(pair.main.lap.durationS)}` : pair.run.label) : "";
  ctx.fillText(main, 12, head / 2);
  let x = 12 + ctx.measureText(main).width + 18;
  ctx.font = font(13, 400);
  ctx.fillStyle = t.ink2;
  if (pair.refRef && pair.ref?.lap) {
    const r = `${pairName(pair.ref.session, pair.refRef.lapIndex, all)}  ${lapTime(pair.ref.lap.durationS)}`;
    ctx.fillText(r, x, head / 2);
    x += ctx.measureText(r).width + 18;
  } else if (pair.ref) {
    const r = `with ${pair.ref.session.label}, by time from the start`;
    ctx.fillText(r, x, head / 2);
    x += ctx.measureText(r).width + 18;
  }
  ctx.fillText(clockText(readUs() - (pair.main?.startUs ?? 0)), x, head / 2);
  ctx.save();
  ctx.translate(0, head);
  for (const cv of strip.querySelectorAll("canvas")) {
    const r = cv.getBoundingClientRect();
    if (r.width && r.height) ctx.drawImage(cv, r.left - box.left, r.top - box.top, r.width, r.height);
  }
  // The words of the value column.
  const clip = strip.querySelector(".nx-logs-body")?.getBoundingClientRect() ?? box;
  for (const el of strip.querySelectorAll<HTMLElement>(".nx-logs-cell span:not(:has(*)), .nx-logs-cell b, .nx-logs-nm i, .nx-logs-lane i, .nx-logs-pos span")) {
    const r = el.getBoundingClientRect();
    const inHead = el.closest(".nx-logs-ruler");
    if (!r.width || (!inHead && (r.bottom < clip.top || r.top > clip.bottom - 4))) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    if (el.tagName === "I") {
      ctx.fillStyle = cs.backgroundColor;
      ctx.fillRect(r.left - box.left, r.top - box.top, r.width, r.height);
    } else if (el.textContent) {
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.fillStyle = cs.color;
      ctx.fillText(el.textContent, r.left - box.left, r.top - box.top + r.height / 2, r.width + 2);
    }
  }
  ctx.restore();
  return c;
}

export async function copyPicture(pair: Pair, us?: number): Promise<void> {
  if (us !== undefined) moveTo(us);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const c = draw(pair);
  const blob = c && (await new Promise<Blob | null>((r) => c.toBlob(r, "image/png")));
  if (!blob) return notes.error("The picture could not be made.");
  try {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("no clipboard");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    notes.say("Picture copied.");
  } catch {
    try {
      const path = await save({ defaultPath: `${slugifyForFilename(pair.run?.label ?? "log")}.png`, filters: [{ name: "Picture", extensions: ["png"] }] });
      if (!path) return;
      await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
      notes.say(`Saved ${path.split(/[\\/]/).pop()}.`);
    } catch (e) {
      notes.error(`Not saved. ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`);
    }
  }
}
