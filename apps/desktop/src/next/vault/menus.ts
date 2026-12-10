/** Context menus and More. The whole set of verbs, in words, with the reason when one is off. */
import { folderNamePath } from "../../modules/vault/data/folder-paths";
import { folderPath } from "../../modules/vault/data/folder-paths";
import { leftFolder } from "./leftOut";
import { applyRule, leaveOutTest } from "../../modules/vault/data/leave-out";
import type { Folder, VaultFile } from "../../modules/vault/data/types";
import type { LocalFile } from "../../modules/vault/data/useLocalFolderScan";
import { FILE_MANAGER } from "../../lib/platform";
import { KEYS, WORDS, plural, sizeText, type MenuItem } from "../kit";
import type { Command } from "../shell";
import type { Browser } from "./ctx";
import type { AddedBack } from "./services/verbs";
import { checkInWhy, checkOutWhy, deleteWhy, getFileWhy, getVersionWhy, getWhy, giveBackWhy, jobWhy, moveWhy, serverWhy, writeWhy } from "./guards";
import { bytesOf, type LocalWhy, type Row } from "./rows";
import { hasEdits, isAssembly, isCad, type FileState } from "./state";
import { vaultStore } from "./services/store";
import { jobsStore } from "./services/jobs";
import { runText } from "./services/verbs";
import { quickCheckOut } from "./plan";
import { deleteOrAsk, quickDeleteWhyNot } from "./Lines";
import { bytesWhy } from "./guards";
import { IS_WINDOWS } from "../../lib/platform";
import { named, refusal } from "./words";

const copy = (b: Browser, text: string, what: string) => void navigator.clipboard?.writeText(text).then(() => b.say(`${what} copied.`), () => b.say({ text: "It could not be copied.", tone: "error" }));

/** Verbs of one file, or of many when several are selected. */
/** SolidWorks is asked, and what it says is said: a large assembly takes a while. */
export function openPart(b: Browser, path: string, name: string): void {
  b.say(`Opening ${name} in SolidWorks.`);
  void b.v.verbs.openPart(path, name).then((r) => { if (!r.ok) b.say({ text: r.text, tone: "error" }); });
}

/** Done at once when everything is known to be saved. Else the check in line asks: its tick says the saved copy is the one. */
export function giveBackOne(b: Pick<Browser, "v" | "say" | "place" | "openFile" | "openLine">, id: string): void {
  const s = vaultStore.get()?.states.get(id) ?? b.v.states.get(id);
  const f = b.v.fileById.get(id);
  const ask = () => {
    // These have no details to ask in.
    if (b.place.kind === "settings" || b.place.kind === "about" || b.place.kind === "deleted") b.openFile(id);
    b.openLine({ kind: "checkin", fileId: id });
  };
  if (s?.saved === "unknown" && !hasEdits(s)) return ask();
  void b.v.verbs.giveBack(id).then((r) => {
    if (r.ok) return b.say(`${f?.name ?? "It"} is given back.`);
    // SolidWorks began to talk meanwhile: that is a question, not a failure.
    const now = vaultStore.get()?.states.get(id);
    if (r.needs === "unsaved" && now?.saved === "unknown" && !hasEdits(now)) return ask();
    b.say({ text: named(f?.name ?? "It", r.text), tone: "error" });
  });
}
/** Mine, with nothing edited and nothing known to be open: giving these back loses nothing. */
export const canGoBack = (s: FileState | undefined): boolean => !!s && s.who === "me" && !s.draft && !hasEdits(s) && s.saved !== "unsaved";
/** Several. What only a tick can answer, or more than is decided in passing, is a plan first. Never throws an edit away. */
export function giveBackAll(b: Browser, ids: readonly string[]): void {
  const { ask, go } = givesBack(b, ids);
  if (ask) return b.setPlan({ op: "checkin", name: "Give back", ids: go });
  void b.v.verbs.giveBackMany(ids).then((r) => b.say(r.text ? { text: `Gave back ${r.ok} of ${ids.length}. ${r.text}`, tone: "error" } : `Gave back ${plural(r.ok, "file")}.`));
}
function givesBack(b: Browser, ids: readonly string[]): { ask: boolean; go: string[] } {
  const states = vaultStore.get()?.states ?? b.v.states;
  const can = ids.filter((id) => canGoBack(states.get(id)));
  const ask = can.length > 20 || can.some((id) => states.get(id)!.saved !== "saved");
  // A plan gives back what equals the vault's. The others go one by one.
  return { ask, go: ask ? can.filter((id) => states.get(id)!.here === "current") : can };
}
function giveBackItem(b: Browser, ids: readonly string[]): MenuItem {
  const { ask, go } = givesBack(b, ids);
  return go.length ? { label: `Give back ${go.length.toLocaleString("en-US")}${ask ? "..." : ""}`, why: writeWhy(b.v) ?? (b.v.vaultPath && b.v.rootMissing ? "The Helios folder cannot be reached" : null), run: () => giveBackAll(b, go) } : null;
}

export function fileMenu(b: Browser, ids: readonly string[]): MenuItem[] {
  const { v } = b;
  if (ids.length > 1) return manyMenu(b, ids);
  const f = v.fileById.get(ids[0] ?? "");
  const s = f ? v.states.get(f.id) : undefined;
  if (!f || !s) return [];
  const lock = s.lock;
  const path = s.local?.absolutePath ?? null;
  // Something is being done to it: every verb on it waits for that.
  const busy = jobWhy(f.id);
  const vaultPath = [folderNamePath(f.folder_id, v.folders ?? []), f.name].filter(Boolean).join("/");
  return [
    path && IS_WINDOWS && isCad(f.name) ? { label: WORDS.openPart, why: busy, run: () => openPart(b, path, f.name) } : null,
    path ? { label: WORDS.show, run: () => void v.verbs.show(path) } : null,
    s.here === "behind" || s.here === "notHere" || (s.here === "notStored" && f.latest) ? { label: `Get ${f.latest ? `v${f.latest.version_num}` : "it"}`, why: busy ?? getFileWhy(v, s), run: () => b.get([f.id]) } : null,
    (s.here === "edited" || s.here === "twoVersions") && !s.draft && f.latest ? { label: `Get v${f.latest.version_num} instead of mine...`, why: busy ?? getVersionWhy(v, s, false), run: () => b.openLine({ kind: "getversion", fileId: f.id, version: null }) } : null,
    s.here === "current" && s.who !== "me" && f.latest ? { label: "Get it again", why: busy ?? getWhy(v), run: () => b.get([f.id]) } : null,
    f.latest ? { label: "Save a copy of the newest...", why: v.offlineSince ? "Needs the server" : null, run: () => void v.verbs.openCopy(f, f.latest!).then((r) => r.text && b.say(r.ok ? r.text : { text: named(f.name, r.text), tone: "error" })) } : null,
    f.latest ? { label: "Versions", run: () => { b.setNotes(true); } } : null,
    isAssembly(f.name) && b.showAssembly ? { label: "Show what's in it", run: () => b.showAssembly?.(f.id) } : null,
    { label: "Watch", checked: v.watched.isWatched(f.id), run: () => v.watched.toggle(f.id) },
    "-",
    s.who === "nobody" ? { label: "Check out", keys: "Mod+E", why: busy ?? checkOutWhy(v, f, s, true), run: () => b.checkOut(f.id) } : null,
    s.who === "me" ? { label: "Check in...", keys: "Mod+Shift+E", why: busy ?? checkInWhy(v, s), run: () => b.openLine({ kind: "checkin", fileId: f.id }) } : null,
    s.who === "me" && !s.draft ? { label: "Give back", why: busy ?? giveBackWhy(v, s), run: () => giveBackOne(b, f.id) } : null,
    s.who === "me" && !s.draft && (hasEdits(s) || s.saved !== "saved") ? { label: "Throw away my changes...", why: busy ?? writeWhy(v) ?? getWhy(v), run: () => b.setAsk({ kind: "throwaway", fileId: f.id }) } : null,
    s.draft && f.created_by !== undefined && (f.created_by === null || f.created_by === v.me) ? { label: "Throw away...", why: busy ?? writeWhy(v), run: () => b.setAsk({ kind: "discard", fileId: f.id }) } : null,
    s.who === "other" && lock ? { label: `Ask ${v.nameOf(lock.user_id).split(/\s+/)[0]}...`, run: () => b.openLine({ kind: "message", fileId: f.id }) } : null,
    f.latest && !s.draft ? { label: "Set revision...", why: busy ?? writeWhy(v), run: () => b.setAsk({ kind: "revision", fileId: f.id }) } : null,
    s.who === "other" && lock && v.perms.isVaultAdmin ? { label: "Release the lock...", why: busy ?? serverWhy(v), run: () => b.openLine({ kind: "release", fileId: f.id, lock }) } : null,
    "-",
    { label: "Copy name", run: () => copy(b, f.name, "Name") },
    { label: "Copy vault path", run: () => copy(b, vaultPath, "Path") },
    path ? { label: `Copy path on this computer`, run: () => copy(b, path, "Path") } : null,
    { label: "Move...", why: busy ?? moveWhy(v), run: () => b.openLine({ kind: "move", ids: [f.id] }) },
    { label: quickDeleteWhyNot(v, [f.id]) ? WORDS.moveToTrash : "Delete", keys: KEYS.trash, why: busy ?? deleteWhy(v, [s]), run: () => void deleteOrAsk(b, [f.id]) },
  ];
}

/**
 * Several files, each of which a check out simply takes: no plan, it runs. Anything
 * edited here, open, held by somebody, still being asked, or more than a handful
 * gets the plan, where it is said first. Null then.
 */
export function quickCheckOutOf(b: Pick<Browser, "v">, files: readonly VaultFile[]): string[] | null {
  const { v } = b;
  if (writeWhy(v) ?? (v.vaultPath ? bytesWhy(v) : null)) return null;
  const rows = files.flatMap((file) => { const st = v.states.get(file.id); return st && !checkOutWhy(v, file, st, true) ? [{ file, st }] : []; });
  const ids = quickCheckOut(rows, files.length, v.nameOf, v.asked);
  if (!ids) return null;
  const busy = jobsStore.get().runs.some((r) => r.phase !== "done" && r.ids.some((id) => ids.includes(id)));
  return busy ? null : ids;
}
/** A run over several files that threw: it may have gone part way, so the list is the answer. */
export const batchFailed = (verb: string, e: unknown): string =>
  `The ${verb} stopped. ${refusal(e instanceof Error ? e.message : String(e))} Some files may have gone: the list shows which.`;

/** Checks out these at once, and the note says what went, with a Give back. */
export function checkOutAll(b: Browser, ids: readonly string[]): Promise<void> {
  return b.v.verbs.checkOutMany(ids).then((r) => {
    if (!r) return;
    const took = r.done ?? [];
    const bad = r.outcomes.some((o) => o.kind === "failed") || r.stopped;
    b.say({
      text: runText({ id: 0, op: "checkout", ids: [...ids], phase: "done", progress: null, stopping: false, result: r, at: 0 }),
      ...(bad ? { tone: "error" as const } : {}),
      ...(took.length ? { action: { label: "Give back", run: () => giveBackAll(b, took) }, still: () => took.some((id) => vaultStore.get()?.states.get(id)?.who === "me") } : {}),
    });
  }, (e: unknown) => b.say({ text: batchFailed("check out", e), tone: "error" }));
}

function manyMenu(b: Browser, ids: readonly string[]): MenuItem[] {
  const { v } = b;
  const files = ids.map((id) => v.fileById.get(id)).filter((f): f is NonNullable<typeof f> => !!f);
  const states = files.map((f) => v.states.get(f.id)!).filter(Boolean);
  const get = files.filter((f) => ["behind", "notHere"].includes(v.states.get(f.id)?.here ?? ""));
  const quick = quickCheckOutOf(b, files);
  const here = files.flatMap((f) => { const p = v.states.get(f.id)?.local?.absolutePath; return p ? [p] : []; });
  const watching = files.every((f) => v.watched.isWatched(f.id));
  // Set revision is offered where the one-file menu offers it: a version, not a draft.
  const numbered = files.filter((f) => f.latest && !v.states.get(f.id)?.draft);
  return [
    { head: plural(files.length, "file") },
    get.length ? { label: `Get ${get.length}, ${sizeText(bytesOf(get))}`, why: getWhy(v), run: () => b.get(get.map((f) => f.id), editedOf(b, files)) } : null,
    quick ? { label: `Check out ${quick.length}`, keys: "Mod+E", run: () => checkOutAll(b, quick) }
      : { label: "Check out...", why: writeWhy(v), run: () => b.setPlan({ op: "checkout", name: null, ids: files.map((f) => f.id) }) },
    { label: "Check in...", why: writeWhy(v), run: () => b.setPlan({ op: "checkin", name: null, ids: files.map((f) => f.id) }) },
    giveBackItem(b, files.map((f) => f.id)),
    numbered.length ? { label: numbered.length === files.length ? "Set revisions..." : `Set revisions on ${numbered.length}...`, why: writeWhy(v), run: () => b.setAsk({ kind: "revisions", ids: numbered.map((f) => f.id) }) } : null,
    { label: "Watch", checked: watching, run: () => { for (const f of files) if (watching) v.watched.unwatch(f.id); else v.watched.watch(f.id); } },
    "-",
    { label: "Copy names", run: () => copy(b, files.map((f) => f.name).join("\n"), "Names") },
    { label: "Copy vault paths", run: () => copy(b, files.map((f) => [folderNamePath(f.folder_id, v.folders ?? []), f.name].filter(Boolean).join("/")).join("\n"), "Paths") },
    here.length ? { label: here.length === files.length ? "Copy paths on this computer" : `Copy ${here.length} paths on this computer`, run: () => copy(b, here.join("\n"), "Paths") } : null,
    "-",
    { label: "Move...", why: moveWhy(v), run: () => b.openLine({ kind: "move", ids: files.map((f) => f.id) }) },
    { label: quickDeleteWhyNot(v, files.map((f) => f.id)) ? WORDS.moveToTrash : "Delete", keys: KEYS.trash, why: deleteWhy(v, states), run: () => void deleteOrAsk(b, files.map((f) => f.id)) },
  ];
}

/** What a Get of a whole folder brings, and what is left out of it. */
export function splitLeftOut(b: Browser, files: readonly VaultFile[]): { now: VaultFile[]; left: VaultFile[] } {
  const test = b.v.leaveOut?.test;
  return { now: test ? files.filter((f) => !test(f)) : [...files], left: test ? files.filter((f) => test(f)) : [] };
}

const editedOf = (b: Browser, files: readonly VaultFile[]): string[] => files.filter((f) => { const s = b.v.states.get(f.id); return !!s && hasEdits(s); }).map((f) => f.id);

/** Get of what is older or not here among these: a plan above `most`, and what is left out on its own. */
export function getsOf(b: Browser, files: readonly VaultFile[], name: string | null, most = 20, /** The place itself is left out: a Get in it asks for exactly that. */ asked = false): { now: VaultFile[]; left: VaultFile[]; act: { label: string; why: string | null; run: () => void } | null; leftAct: { label: string; why: string | null; run: () => void } | null } {
  const all = files.filter((f) => { const h = b.v.states.get(f.id)?.here; return h === "behind" || (h === "notHere" && !!f.latest); });
  const { now, left } = asked ? { now: all, left: [] } : splitLeftOut(b, all);
  const edited = editedOf(b, files);
  const run = (list: readonly VaultFile[]) => () => (list.length > most ? b.setPlan({ op: "get", name, ids: list.map((f) => f.id) }) : b.get(list.map((f) => f.id), edited));
  return {
    now, left,
    act: now.length ? { label: `Get ${now.length.toLocaleString("en-US")}, ${sizeText(bytesOf(now))}${now.length > most ? "..." : ""}`, why: getWhy(b.v), run: run(now) } : null,
    leftAct: left.length ? { label: `Get the left out too${all.length > most ? "..." : ""}`, why: getWhy(b.v), run: run(all) } : null,
  };
}

const getLeft = (b: Browser, left: readonly VaultFile[], all: readonly VaultFile[], name: string | null): MenuItem =>
  left.length ? { label: `Get the left out too, ${left.length.toLocaleString("en-US")}, ${sizeText(bytesOf(left))}${all.length > 20 ? "..." : ""}`, why: getWhy(b.v), run: () => (all.length > 20 ? b.setPlan({ op: "get", name, ids: all.map((f) => f.id) }) : b.get(all.map((f) => f.id))) } : null;

/** Folders only: formats are set in Vault settings. */
function leaveOutItem(b: Browser, folder: Folder): MenuItem {
  const lo = b.v.leaveOut;
  if (!lo) return null;
  const mine = lo.mine.folders.includes(folder.id);
  const by = mine ? null : lo.test?.({ name: "", folder_id: folder.id }) ?? null;
  return {
    label: "Leave out on this computer",
    checked: mine || !!by,
    why: by ? (by.by === "team" ? "It is left out for everyone" : `${b.v.folderById.get(by.value)?.name ?? "A folder above it"} is left out`) : null,
    run: () => {
      lo.setMine("folder", folder.id, !mine);
      // Another rule may cover it as well: a parent, or the one for everyone.
      const rest = mine ? leaveOutTest(lo.team, applyRule(lo.mine, "folder", folder.id, false), b.v.folders ?? [])?.({ name: "", folder_id: folder.id }) ?? null : null;
      if (rest) return b.say(rest.by === "team" ? `${folder.name} is still left out, for everyone.` : `${folder.name} is still left out, with ${b.v.folderById.get(rest.value)?.name ?? "a folder above it"}.`);
      b.say(mine ? `${folder.name} is no longer left out.` : `${folder.name} is left out. Helios gets nothing in it by itself, and what is here stays. SolidWorks does not find parts of it that you have not got.`);
    },
  };
}

export function folderMenu(b: Browser, folder: Folder): MenuItem[] {
  const { v } = b;
  const files = b.filesOf([`folder:${folder.id}`]);
  const ids = files.map((f) => f.id);
  const all = files.filter((f) => ["behind", "notHere"].includes(v.states.get(f.id)?.here ?? ""));
  const asked = leftFolder(v, folder.id) !== null;
  const { now: get, left } = asked ? { now: all, left: [] } : splitLeftOut(b, all);
  const big = asked && get.length > 20;
  const none = files.length ? null : "It has no files";
  const pinned = b.pins.includes(folder.id);
  return [
    { label: "Open", run: () => b.openFolder(folder.id) },
    { label: pinned ? "Unpin" : "Pin to the sidebar", run: () => b.setPin(folder.id, !pinned) },
    { label: `Show in ${FILE_MANAGER}`, why: v.vaultPath ? null : "No Helios folder is chosen", run: () => { const p = folderPath(folder.id, v.folders ?? []); if (v.vaultPath && p) void v.verbs.show(`${v.vaultPath}/${p}`); } },
    { label: "Copy vault path", run: () => copy(b, folderNamePath(folder.id, v.folders ?? []), "Path") },
    "-",
    { label: get.length ? `Get ${get.length.toLocaleString("en-US")}, ${sizeText(bytesOf(get))}${big ? "..." : ""}` : "Get", why: none ?? (get.length ? getWhy(v) : left.length ? "What is not here is left out" : "Everything in it is here"), run: () => (big ? b.setPlan({ op: "get", name: folder.name, ids: get.map((f) => f.id) }) : b.get(get.map((f) => f.id), editedOf(b, files))) },
    getLeft(b, left, all, folder.name),
    leaveOutItem(b, folder),
    { label: "Check out everything in it...", why: none ?? writeWhy(v), run: () => b.setPlan({ op: "checkout", name: folder.name, ids }) },
    { label: "Check in everything in it...", why: none ?? writeWhy(v), run: () => b.setPlan({ op: "checkin", name: folder.name, ids }) },
    giveBackItem(b, ids),
    "-",
    { label: "New folder in it...", why: writeWhy(v), run: () => { b.openFolder(folder.id); b.openLine({ kind: "newFolder", parent: folder.id }); } },
    { label: WORDS.moveToTrash, why: writeWhy(v) ?? (files.length === 0 || v.perms.isVaultAdmin ? null : "It holds files. An admin of this vault can delete it."), run: () => b.openLine({ kind: "deleteFolder", folder }) },
  ];
}

/** Verbs of a file that Search offers too, with the reason when one is off. Check in and out have commands of their own. */
const IN_SEARCH = /^(Open in SolidWorks|Get |Give back|Set revision|Move\.\.\.|Throw away|Release the lock|Ask |Save a copy|Show in |Watch)/;
const ALSO: readonly (readonly [RegExp, string])[] = [[/^Get /, "download update newest"], [/^Give back/, "undo check out unlock release"], [/^Set revision/, "rev release"], [/^Throw away/, "discard revert"], [/^Show in/, "reveal open folder"]];

/** Pure but for `first`, which brings the Vault on screen. */
export function fileCommands(items: readonly MenuItem[], name: string, first: () => void): Command[] {
  return items.flatMap((i): Command[] => {
    if (!i || typeof i === "string" || !("label" in i) || typeof i.label !== "string" || !("run" in i) || !i.run || !IN_SEARCH.test(i.label)) return [];
    const { label, run, why } = i;
    return [{ id: `vault.file:${label}`, module: "vault", title: label, also: ALSO.find(([re]) => re.test(label))?.[1], fact: name, keys: "keys" in i ? i.keys : undefined, why: why || null, quiet: true, run: () => { first(); run(); } }];
  });
}

/** An add that made no new file. Pure. */
export function backText(x: AddedBack): string {
  const v = x.num === null ? "what is there" : `v${x.num}`;
  if (x.same === false) return `${x.name}: It was in Deleted and is back for everyone, with ${v}. Your copy is an edit of it.${x.mine ? "" : " Somebody else has it checked out."}`;
  if (x.same === true) return `${x.name} is in the vault already, the same as ${v}.${x.mine ? " It is checked out to you." : " Somebody else has it checked out."}`;
  return `${x.name} was in the vault already, or in Deleted and is back for everyone. Your copy here was left as it is.`;
}

/** Adds them and says how it went. Choosing not to add a huge file is an answer, not a failure. */
export function addLocals(b: Browser, files: readonly LocalFile[]): Promise<void> {
  const one = files.length === 1 ? files[0]!.basename : null;
  return b.v.verbs.addLocal(files).then((r) => {
    const back = r.back ?? [];
    if (back.length === 1 && !r.added && !r.failed.length) return b.say(backText(back[0]!));
    if (back.length && !r.failed.length) return b.say(`Added ${r.added}. ${plural(back.length, "file")} ${back.length === 1 ? "was" : "were"} in the vault already or in Deleted: ${back.map((x) => x.name).slice(0, 3).join(", ")}. Your copies are edits of what is there.`);
    if (r.failed.length) return b.say({ text: one ? named(one, r.failed[0]!.why) : `Added ${r.added}. ${plural(r.failed.length, "file")} did not go: ${r.failed[0]!.name}, ${r.failed[0]!.why}`, tone: "error" });
    if (r.added) return b.say(one ? `${one} is added. Only you see it until you check it in.` : `Added ${plural(r.added, "file")}. Only you see them until you check them in.`);
    if (r.declined) b.say(one ? `${one} was not added.` : "Nothing was added.");
  });
}

/** Its copy here, its record in Deleted: back as one file, with its history. */
export function putBackLocal(b: Browser, id: string, name: string): Promise<void> {
  return b.v.verbs.restoreFiles([id]).then((r) => b.say(r.done.includes(id) ? `${name} is back, not checked out.` : { text: r.failed.length ? named(name, r.failed[0]!.why) : `${name} was not put back.`, tone: "error" }));
}
/** The same rule as in Deleted: whoever deleted it, or an admin. */
export function putBackLocalWhy(b: Browser, id: string): string | null {
  const by = b.v.deletedFiles?.find((f) => f.id === id)?.deleted_by ?? null;
  return writeWhy(b.v) ?? (by === b.v.me || b.v.perms.isVaultAdmin ? null : `${by ? b.v.nameOf(by) : "Whoever deleted it"} or an admin can put it back`);
}

export function localMenu(b: Browser, local: LocalFile, why: LocalWhy, goneId?: string): MenuItem[] {
  const { v } = b;
  return [
    { label: WORDS.show, run: () => void v.verbs.show(local.absolutePath) },
    why === "deleted" && goneId ? { label: "Put back", why: putBackLocalWhy(b, goneId), run: () => void putBackLocal(b, goneId, local.basename) } : null,
    why === "deleted" ? { label: "Show in Deleted", run: () => b.go({ kind: "deleted" }) } : null,
    why === "notStored" || why === "deleted" ? null : { label: why === "huge" ? "Add to the vault..." : "Add to the vault", why: writeWhy(v), run: () => addLocals(b, [local]) },
    "-",
    { label: "Copy name", run: () => copy(b, local.basename, "Name") },
    { label: "Copy path", run: () => copy(b, local.absolutePath, "Path") },
  ];
}

export function rowMenu(b: Browser, row: Row, ids: ReadonlySet<string>): MenuItem[] {
  if (ids.size > 1) {
    const files = b.filesOf(ids).map((f) => f.id);
    if (files.length > 1) return fileMenu(b, files);
  }
  if (row.kind === "folder") return folderMenu(b, row.folder);
  if (row.kind === "local") return localMenu(b, row.local, row.why, row.goneId);
  return fileMenu(b, [row.id]);
}

/** Empty part of the list, and the title. */
export function hereMenu(b: Browser): MenuItem[] {
  const { v } = b;
  const folderId = b.place.kind === "folder" ? b.place.folderId : null;
  const folder = folderId ? v.folderById.get(folderId) : null;
  const files = b.place.kind === "folder" ? b.filesOf([`folder:${folderId ?? ""}`]) : [];
  const all = files.filter((f) => ["behind", "notHere"].includes(v.states.get(f.id)?.here ?? ""));
  const { now: get, left } = leftFolder(v, folderId) ? { now: all, left: [] } : splitLeftOut(b, all);
  if (b.place.kind !== "folder") return [{ label: "Look again", keys: "F5", run: v.refresh }];
  return [
    { label: "New folder...", why: writeWhy(v), run: () => b.openLine({ kind: "newFolder", parent: folderId }) },
    folder ? { label: b.pins.includes(folder.id) ? "Unpin this folder" : "Pin this folder", run: () => b.setPin(folder.id, !b.pins.includes(folder.id)) } : null,
    { label: `Show in ${FILE_MANAGER}`, why: v.vaultPath ? null : "No Helios folder is chosen", run: () => { const p = folder ? folderPath(folder.id, v.folders ?? []) : ""; if (v.vaultPath && (p || !folder)) void v.verbs.show(p ? `${v.vaultPath}/${p}` : v.vaultPath); } },
    folder ? { label: "Copy vault path", run: () => copy(b, folderNamePath(folder.id, v.folders ?? []), "Path") } : null,
    "-",
    { label: folder ? `Get everything in ${folder.name}${get.length ? `, ${sizeText(bytesOf(get))}` : ""}${get.length > 20 ? "..." : ""}` : `Get all ${get.length.toLocaleString("en-US")}, ${sizeText(bytesOf(get))}...`, why: get.length ? getWhy(v) : left.length ? "What is not here is left out" : "Everything is here", run: () => (get.length > 20 ? b.setPlan({ op: "get", name: folder?.name ?? v.vault?.name ?? null, ids: get.map((f) => f.id) }) : b.get(get.map((f) => f.id))) },
    getLeft(b, left, all, folder?.name ?? v.vault?.name ?? null),
    folder ? leaveOutItem(b, folder) : null,
    folder ? { label: "Check out everything in it...", why: writeWhy(v), run: () => b.setPlan({ op: "checkout", name: folder.name, ids: files.map((f) => f.id) }) } : null,
    { label: "Check in everything of mine here...", why: writeWhy(v), run: () => b.setPlan({ op: "checkin", name: folder?.name ?? v.vault?.name ?? null, ids: files.filter((f) => v.states.get(f.id)?.who === "me").map((f) => f.id) }) },
    "-",
    { label: "Look again", keys: "F5", run: v.refresh },
  ];
}
