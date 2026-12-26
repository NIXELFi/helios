import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconChevronDown, IconFileUpload, IconPlus, IconSelector } from "@tabler/icons-react";
import { Button, Command, Empty, Icon, ReachLine, SubteamGlyph, ToolButton, dateText, moneyText, openMenu, plural, readDate, readStored, writeStored, type MenuItem } from "../../kit";
import { ModuleBar, useBusy, useModuleKeys } from "../../shell";
import { STATUS_LABEL, can, deleteView, itemCost, saveView, setCarSubteam, subteamsOfCar, addItems, type Item, type Priority, type Status } from "../../../modules/purchasing/lib/api";
import { inRange, rangeBounds, rangeSize, summarize, type CellRange } from "../../../modules/purchasing/lib/cellRange";
import { PART_COLUMNS, NUMERIC, cellInput, cellText, cellValue, fillPatch, toPatch, type PartColumn } from "../../../modules/purchasing/lib/partCells";
import { canEditPart, statusOptions, whyNotEdit } from "../../../modules/purchasing/lib/partRules";
import { planPaste, type PastePlan } from "../../../modules/purchasing/lib/partPaste";
import { parseCsv, parseTsv, type NewRow } from "../../../modules/purchasing/lib/paste";
import { centsToInput, typedCents } from "../../../modules/purchasing/lib/money";
import { normalizeVendor } from "../../../modules/purchasing/finance/importers";
import { BUILTIN_VIEWS, GROUP_LABEL, SORT_LABEL, applyView, type GroupBy, type SavedView, type SortBy, type ViewConfig } from "../../../modules/purchasing/lib/views";
import { today } from "../../../modules/purchasing/lib/dates";
import type { PageProps } from "../View";
import { teamsOfView } from "../place";
import { Frame } from "../parts/Frame";
import { BulkPane, PartPane } from "../requests/PartPane";
import { EditRequest, addedAs } from "../requests/RequestForm";
import { act, say } from "../act";
import { partDraft, useDrafts } from "../drafts";
import { needsLine, partMenu, putStatus } from "../verbs";
import { setUi, useUi } from "../ui";
import { drawnColumns, saysNothing, sheetColumns } from "./columns";
import { usePartGrid, type Change } from "./usePartGrid";
import { ids, useLost } from "../lost";
import { restartsOf } from "../undo";
import { ViewSheet, type ViewDraft } from "./ViewSheet";
import { useCurrentCar } from "../../system/car/store";

const ROW_H = 28;
const PREFS = "helios:agora:abacus";
const PROJECT = "helios:purchasing:project";
const WIDTHS: Record<string, number> = { title: 250, quantity: 64, unit_price_cents: 92, tax_shipping_cents: 84, total: 120, vendor: 132, funding_source: 120, part_number: 128, product_url: 150, status: 150, priority: 84, needed_by: 104, notes: 190, justification: 190 };
const HEADS: Record<string, string> = { unit_price_cents: "Each", tax_shipping_cents: "Tax, ship", part_number: "Part number", quantity: "Qty" };
const HINT: Record<string, string> = { unit_price_cents: "price?", vendor: "vendor?", product_url: "link?" };
const W_CODE = 72, W_TEAM = 132, W_WHO = 128;
interface Prefs { view?: string; tab?: string | null; addCar?: string | null; addTeam?: string | null }

type Line = { kind: "head"; id: string; label: string; n: number; cents: number; open: boolean } | { kind: "row"; item: Item; r: number };

/** Every part as a sheet: edit in place, copy and fill blocks, paste over rows, new rows at the foot. */
export function SheetPage({ a, place, go, stale, shown, setShown, onNew }: PageProps & { onNew: () => void }) {
  const ui = useUi();
  const drafts = useDrafts();
  const { pur } = a;
  const prefs = useMemo(() => readStored<Prefs>(PREFS, {}) ?? {}, []);
  const [car, setCarRaw] = useState<string | null>(() => { try { const p = localStorage.getItem(PROJECT); return p && pur.projects.some((x) => x.id === p) ? p : null; } catch { return null; } });
  const setCar = (v: string | null) => { setCarRaw(v); try { if (v) localStorage.setItem(PROJECT, v); else localStorage.removeItem(PROJECT); } catch { /* private mode */ } };
  const [team, setTeamRaw] = useState<string | null>(() => (prefs.tab !== undefined ? prefs.tab : !a.can.approve && a.can.mine.length === 1 ? a.can.mine[0]!.id : null));
  const [viewId, setViewId] = useState(prefs.view ?? BUILTIN_VIEWS[0]!.id);
  const views: SavedView[] = [...BUILTIN_VIEWS, ...pur.views];
  const view = views.find((v) => v.id === viewId) ?? BUILTIN_VIEWS[0]!;
  const [tweak, setTweak] = useState<ViewConfig>({});
  const config: ViewConfig = { ...view.config, ...tweak };
  const tweaked = (Object.keys(tweak) as (keyof ViewConfig)[]).some((k) => JSON.stringify(tweak[k] ?? null) !== JSON.stringify(view.config[k] ?? null));
  const canEditView = !view.id.startsWith("builtin:") && (view.owner_id === a.uid || a.can.approve);
  const [viewSheet, setViewSheet] = useState<ViewDraft | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [addCarPick, setAddCar] = useState<string | null>(prefs.addCar ?? null);
  const [addTeamPick, setAddTeam] = useState<string | null>(prefs.addTeam ?? null);
  useEffect(() => writeStored(PREFS, { view: viewId, tab: team, addCar: addCarPick, addTeam: addTeamPick } satisfies Prefs), [viewId, team, addCarPick, addTeamPick]);
  // The window switched cars: a sheet showing one car shows the new one. "Both cars" stays.
  const onCar = useCurrentCar().car?.id ?? null;
  const seenCar = useRef(onCar);
  useEffect(() => {
    if (seenCar.current === onCar) return;
    seenCar.current = onCar;
    if (onCar && car && car !== onCar && pur.projects.some((x) => x.id === onCar)) setCarRaw(onCar);
  }, [onCar]); // eslint-disable-line react-hooks/exhaustive-deps
  const teams = subteamsOfCar(pur.subteams, pur.carSubteams, pur.items, car);
  const teamOf = useMemo(() => new Map(pur.subteams.map((s) => [s.id, s])), [pur.subteams]);
  // Sent from a budget several subteams share: all of them, until another subteam or none is picked.
  const shared = useMemo(() => { const xs = teamsOfView(place.view).filter((id) => teamOf.has(id)); return xs.length > 1 ? xs : null; }, [place.view, teamOf]);
  const setTeam = (id: string | null) => { setTeamRaw(id); if (place.view) go({ ...place, view: undefined }, { replace: true }); };
  const teamOn = !shared && team && teams.some((t) => t.id === team) ? team : null;
  const teamsOn = shared ?? (teamOn ? [teamOn] : null);
  const teamsKey = teamsOn?.join(",") ?? "";

  // Sent here from somewhere else: show that part whatever the view was.
  const asked = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!place.sel || asked.current === place.sel) return;
    asked.current = place.sel;
    const i = a.byId.get(place.sel);
    if (!i) return;
    const there = document.querySelector(`[data-part="${place.sel}"]`);
    if (!there) { setTeamRaw(null); setViewId(BUILTIN_VIEWS[0]!.id); setTweak({}); setCollapsed(new Set()); }
    requestAnimationFrame(() => requestAnimationFrame(() => focusPart(place.sel!)));
  }, [place.sel]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- rows ---------- */
  const needle = q.trim().toLowerCase();
  const base = useMemo(() => pur.items.filter((i) =>
    (!car || i.item_allocations.some((x) => x.project_id === car)) && (!teamsOn || i.item_allocations.some((x) => teamsOn.includes(x.subteam_id)))
    && (!needle || `${i.code} ${i.title} ${i.vendor ?? ""} ${i.part_number} ${i.notes} ${i.requester_name} ${i.vendor_order_id ?? ""}`.toLowerCase().includes(needle))), [pur.items, car, teamsKey, needle]); // eslint-disable-line react-hooks/exhaustive-deps
  const { groups, rows } = useMemo(() => applyView(base, config, { userId: a.uid, subteams: pur.subteams, today: today(), collapsed }), [base, JSON.stringify(config), a.uid, pur.subteams, collapsed]); // eslint-disable-line react-hooks/exhaustive-deps
  const grouped = (config.groupBy ?? "none") !== "none";
  // Nobody chose columns: what is empty or the same in every row here is left out. It is worked out
  // when the filter changes; an edit can bring a column back, never take one away under the hand.
  const held = useRef(false);
  const auto = useRef<{ key: string; hidden: string[] }>({ key: "", hidden: [] });
  const idle = useMemo(() => {
    if (config.hidden) return config.hidden;
    const key = `${car}|${teamsKey}|${viewId}|${needle}|${base.length > 0}`;
    // A cell is picked or open: columns stay where they are, or it would become another cell.
    if (auto.current.key === key && held.current) return auto.current.hidden;
    const now = saysNothing(base);
    auto.current = { key, hidden: auto.current.key === key ? auto.current.hidden.filter((k) => now.includes(k)) : now };
    return auto.current.hidden;
  }, [config.hidden, car, teamsKey, viewId, needle, base]);
  const cols = useMemo(() => drawnColumns(idle), [idle]);
  /** A block from another program lands in the sheet's own order, whatever is drawn. */
  const asSheet = useMemo(() => sheetColumns(config.hidden ?? []), [config.hidden]);
  const copied = useRef<string | null>(null);
  const pasteCols = useRef(asSheet);
  const lines = useMemo<Line[]>(() => {
    const out: Line[] = [];
    let r = 0;
    for (const g of groups) {
      const open = !collapsed.has(g.key);
      if (grouped) out.push({ kind: "head", id: g.key, label: g.label, n: g.items.length, cents: g.total_cents, open });
      if (open) for (const item of g.items) out.push({ kind: "row", item, r: r++ });
    }
    return out;
  }, [groups, collapsed, grouped]);
  const lineOfRow = useMemo(() => { const m: number[] = []; lines.forEach((l, i) => { if (l.kind === "row") m[l.r] = i; }); return m; }, [lines]);
  const shownCount = groups.reduce((t, g) => t + g.items.length, 0);
  const total = groups.reduce((t, g) => t + g.total_cents, 0);

  /* ---------- cells ---------- */
  const backTo = useRef<(ids: ReadonlySet<string>) => void>(() => {});
  const grid = usePartGrid(a, (ids) => requestAnimationFrame(() => backTo.current(ids)));
  const [range, setRangeRaw] = useState<CellRange | null>(null);
  const rangeRef = useRef<CellRange | null>(null);
  const setRange = (r: CellRange | null) => { rangeRef.current = r; setRangeRaw(r); };
  // By part, not by row: a save or a refresh can move rows under an open cell.
  const [editAt, setEditAt] = useState<{ id: string; key: string; title: string; text: string } | null>(null);
  const edit = useMemo(() => {
    if (!editAt) return null;
    const r = rows.findIndex((x) => x.id === editAt.id), c = cols.findIndex((x) => x.key === editAt.key);
    return r < 0 || c < 0 ? null : { r, c, text: editAt.text };
  }, [editAt, rows, cols]);
  const setEdit = (e: { r: number; c: number; text: string } | null) => {
    const i = e ? rows[e.r] : null, col = e ? cols[e.c] : null;
    setEditAt(e && i && col ? { id: i.id, key: col.key, title: i.title, text: e.text } : null);
  };
  const editRef = useRef(edit); editRef.current = edit;
  held.current = !!range || !!edit;
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const anchorRow = useRef<string | null>(null);
  const [fillTo, setFillTo] = useState<number | null>(null);
  const fillRef = useRef<number | null>(null);
  const drag = useRef<"cells" | "fill" | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(600);
  const bounds = range ? rangeBounds(range) : null;
  const active = range ? range.b : null;
  useEffect(() => { setRange(null); setEdit(null); }, [teamsKey, viewId, JSON.stringify(tweak), car, needle]); // eslint-disable-line react-hooks/exhaustive-deps
  // The picked cells stay on the parts they were picked on. Before any key or click:
  // Delete, paste and fill act on them.
  const rowIds = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    const was = rowIds.current;
    const now = rows.map((x) => x.id);
    rowIds.current = now;
    const r = rangeRef.current;
    if (r && was.length) {
      const b = rangeBounds(r);
      const same = was.slice(b.r0, b.r1 + 1).every((id, k) => now[b.r0 + k] === id);
      if (!same) {
        const a = now.indexOf(was[r.a[0]] ?? ""), z = now.indexOf(was[r.b[0]] ?? "");
        const lo = Math.min(a, z), hi = Math.max(a, z);
        const kept = a >= 0 && z >= 0 && hi - lo === b.r1 - b.r0 && now.slice(lo, hi + 1).every((id) => was.indexOf(id) >= b.r0 && was.indexOf(id) <= b.r1);
        if (kept) setRange({ a: [a, r.a[1]], b: [z, r.b[1]] });
        else if (z >= 0) setRange({ a: [z, r.b[1]], b: [z, r.b[1]] });
        else setRange(null);
      }
    }
    if (editAt && !now.includes(editAt.id)) {
      // `endEdit` answers the field's blur; this one is dropped, and said.
      editRef.current = null;
      setEditAt(null);
      say(`${editAt.title} is no longer in this list, so what you were typing was not saved.`, "error");
    }
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPicked((p) => { const live = new Set([...p].filter((id) => rows.some((x) => x.id === id))); return live.size === p.size ? p : live; }); }, [rows]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => { setTop(el.scrollTop); setH(el.clientHeight); };
    read();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const from = Math.max(0, Math.floor(top / ROW_H) - 8);
  const to = Math.min(lines.length, Math.ceil((top + h) / ROW_H) + 8);

  // The row under the caret stays drawn wherever the list is scrolled to: what is typed never goes nowhere.
  const editLine = edit ? lineOfRow[edit.r] : undefined;
  const drawn = useMemo(() => {
    const out = Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);
    if (editLine !== undefined && editLine < from) out.unshift(editLine);
    else if (editLine !== undefined && editLine >= to) out.push(editLine);
    return out;
  }, [from, to, editLine]);

  const offs = useMemo(() => { const m: number[] = []; let x = W_CODE; for (const c of cols) { m.push(x); x += WIDTHS[c.key]!; } return { m, end: x }; }, [cols]);
  const width = offs.end + W_TEAM + W_WHO;
  const template = `${W_CODE}px ${cols.map((c) => `${WIDTHS[c.key]}px`).join(" ")} ${W_TEAM}px ${W_WHO}px`;

  const revealCell = (r: number, c: number) => {
    const el = scroller.current;
    const line = lineOfRow[r];
    if (!el || line === undefined) return;
    const y = line * ROW_H;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW_H > el.scrollTop + el.clientHeight - ROW_H) el.scrollTop = y + 2 * ROW_H - el.clientHeight;
    if (c > 0) {
      const frozen = W_CODE + WIDTHS.title!;
      const x = offs.m[c]!;
      if (x - frozen < el.scrollLeft) el.scrollLeft = x - frozen;
      else if (x + WIDTHS[cols[c]!.key]! > el.scrollLeft + el.clientWidth) el.scrollLeft = x + WIDTHS[cols[c]!.key]! - el.clientWidth;
    }
  };
  function focusPart(id: string) {
    const r = rowsRef.current.findIndex((x) => x.id === id);
    if (r < 0) return;
    setRange({ a: [r, 0], b: [r, 0] });
    const line = lineRef.current[r] ?? r;
    const el = scroller.current;
    if (el) el.scrollTop = Math.max(0, line * ROW_H - el.clientHeight / 2);
  }
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const lineRef = useRef(lineOfRow); lineRef.current = lineOfRow;
  const move = (r: number, c: number, extend = false) => {
    const R = Math.max(0, Math.min(rows.length - 1, r));
    const C = Math.max(0, Math.min(cols.length - 1, c));
    if (!rows.length) return;
    setRange({ a: extend && range ? range.a : [R, C], b: [R, C] });
    setPicked(new Set());
    const id = rows[R]!.id;
    if (!extend && id !== place.sel) { asked.current = id; setUi({ line: null, edit: null }); go({ ...place, sel: id }, { replace: true }); }
    revealCell(R, C);
  };
  // What an undo put back is shown: the ring on the first of it, in the column it was in.
  backTo.current = (ids) => {
    const r = rows.findIndex((x) => ids.has(x.id));
    if (r >= 0 && !editRef.current) move(r, active?.[1] ?? 0);
  };
  const focusGrid = () => scroller.current?.focus({ preventScroll: true });

  const restarts = (changes: readonly Change[]) => restartsOf(changes, pur.approvals, a.rule);
  const [ask, setAsk] = useState<{ changes: Change[]; label: string; plan?: PastePlan; leftover?: string[][]; startKey?: string } | null>(null);
  /** Straight away, unless it restarts somebody's approval or leaves something out: then a line says so first. */
  const change = (changes: Change[], label: string, plan?: PastePlan, startKey?: string) => {
    if (!changes.length && !plan?.misses.length && !plan?.leftover.length) return;
    if (restarts(changes).length || plan?.misses.length || (plan && changes.length > 1)) { setAsk({ changes, label, plan, leftover: plan?.leftover, startKey }); return; }
    if (changes.length) void grid.send(changes, label);
    if (plan?.leftover.length) bringIn(plan.leftover, startKey ?? "title");
  };
  const commit = (text: string, r: number, c: number): boolean => {
    const i = rowsRef.current[r], col = cols[c];
    if (!i || !col) return true;
    if (text === cellInput(i, col.key)) return true;
    let raw = text;
    if (col.key === "needed_by") { const d = readDate(text); if (d === undefined) { say(`"${text.trim()}" is not a date. Nothing was changed.`, "error"); return false; } raw = d ?? ""; if (raw === (i.needed_by ?? "")) return true; }
    if (col.key === "vendor" && raw.trim()) raw = normalizeVendor(raw.trim(), pur.vendors);
    const patch = toPatch(col.key, raw);
    if (!patch) { say(`"${text.trim()}" is not a valid ${(HEADS[col.key] ?? col.label).toLowerCase()}. Nothing was changed.`, "error"); return false; }
    change([{ item: i, patch }], `${HEADS[col.key] ?? col.label} of ${i.title} saved.`);
    return true;
  };
  const endEdit = (save: boolean): boolean => {
    const e = editRef.current;
    if (!e) return true;
    // Where the part is NOW: rows may have moved since this was drawn.
    if (save && !commit(e.text, rowsRef.current.findIndex((x) => x.id === editAt?.id), e.c)) return false;
    // Leaving the field blurs it: that must not commit a second time.
    editRef.current = null;
    setEdit(null);
    focusGrid();
    return true;
  };
  const startEdit = (r: number, c: number, text?: string) => {
    const i = rows[r], col = cols[c];
    if (!i || !col || a.off) return;
    if (col.key === "total") return;
    if (col.key === "status" || col.key === "priority") { openCellMenu(r, c); return; }
    const why = whyNotEdit(a.caps, i);
    if (why) { say(`${i.title} cannot be changed. ${why}.`, "error"); return; }
    setEdit({ r, c, text: text ?? (col.key === "needed_by" && i.needed_by ? dateText(i.needed_by) : cellInput(i, col.key)) });
  };
  const openCellMenu = (r: number, c: number) => {
    const i = rows[r]!, col = cols[c]!;
    const el = scroller.current?.querySelector(`[data-cell="${r}:${c}"]`);
    if (!el) return;
    if (col.key === "status") {
      const opts = statusOptions(a.caps, i);
      openMenu(el, opts.map((s): MenuItem => ({ label: STATUS_LABEL[s] + (s !== i.status && needsLine(a, [i], s) ? "..." : ""), checked: s === i.status, run: () => s !== i.status && void putStatus(a, [i], s) })).concat(opts.length < 2 ? [{ head: whyNotEdit(a.caps, i) ?? "Nothing you can change here" }] : []), { label: "Status" });
    } else {
      const why = whyNotEdit(a.caps, i);
      openMenu(el, (["HIGH", "Medium", "Low"] as Priority[]).map((p): MenuItem => ({ label: p === "HIGH" ? "High" : p, checked: i.priority === p, why, run: () => p !== i.priority && change([{ item: i, patch: { priority: p } }], `Priority of ${i.title} saved.`) })), { label: "Priority" });
    }
  };

  const fillDown = (lo: number, hi: number) => {
    const r = rangeRef.current;
    if (!r) return;
    const { r0, r1, c0, c1 } = rangeBounds(r);
    const changes: Change[] = [];
    let skipped = 0;
    for (let t = lo; t <= hi; t++) {
      const target = rows[t], src = rows[r0 + ((t - r0) % Math.max(1, r1 - r0 + 1 - (lo <= r1 ? r1 - lo + 1 : 0)))];
      if (!target || !src || target === src) continue;
      if (!canEditPart(a.caps, target)) { skipped++; continue; }
      const patch: Record<string, unknown> = {};
      for (let k = c0; k <= c1; k++) Object.assign(patch, fillPatch(src, cols[k]!.key) ?? {});
      if (Object.keys(patch).length) changes.push({ item: target, patch });
    }
    if (!changes.length) { if (skipped) say(`${plural(skipped, "row")} cannot be changed by you.`, "error"); return; }
    change(changes, `Filled ${plural(changes.length, "row")}${skipped ? `, ${skipped} you cannot change left out` : ""}.`);
  };
  const clearCells = () => {
    if (!bounds) return;
    const changes: Change[] = [];
    let skipped = 0;
    for (let r = bounds.r0; r <= bounds.r1; r++) {
      const i = rows[r]!;
      if (!canEditPart(a.caps, i)) { skipped++; continue; }
      const patch: Record<string, unknown> = {};
      for (let c = bounds.c0; c <= bounds.c1; c++) { const k = cols[c]!.key; if (k === "title" || k === "status" || k === "priority" || k === "total" || cellInput(i, k) === "") continue; Object.assign(patch, toPatch(k, "") ?? {}); }
      if (Object.keys(patch).length) changes.push({ item: i, patch });
    }
    if (changes.length) change(changes, `Cleared ${plural(changes.length, "row")}${skipped ? `, ${skipped} you cannot change left out` : ""}.`);
  };
  const copyCells = (e: React.ClipboardEvent) => {
    if (edit || !bounds) return;
    const out = rows.slice(bounds.r0, bounds.r1 + 1).map((i) => cols.slice(bounds.c0, bounds.c1 + 1).map((c) => cellText(i, c.key)).join("\t")).join("\n");
    e.clipboardData.setData("text/plain", out);
    copied.current = out;
    e.preventDefault();
    say(`Copied ${plural(rangeSize(range!), "cell")}.`);
  };
  const pasteCells = (e: React.ClipboardEvent) => {
    if (edit || a.off) return;
    const text = e.clipboardData.getData("text");
    if (!text.trim()) return;
    e.preventDefault();
    const matrix = parseTsv(text);
    // Copied here: cell for cell as it is drawn.
    pasteCols.current = copied.current !== null && copied.current.trim() === text.replace(/\r\n/g, "\n").trim() ? cols : asSheet;
    if (!active) { bringIn(matrix, "title"); return; }
    const start = bounds!;
    const plan = planPaste(matrix, cols[start.c0]!.key, pasteCols.current, rows, start.r0, (i) => whyNotEdit(a.caps, i));
    // One value over a block: every cell of it.
    if (matrix.length === 1 && matrix[0]!.length === 1 && rangeSize(range!) > 1) {
      const changes: Change[] = [];
      for (let r = start.r0; r <= start.r1; r++) { const i = rows[r]!; if (!canEditPart(a.caps, i)) continue; const patch: Record<string, unknown> = {}; for (let c = start.c0; c <= start.c1; c++) { const k = cols[c]!.key; if (k !== "status") Object.assign(patch, toPatch(k, matrix[0]![0]!) ?? {}); } if (Object.keys(patch).length) changes.push({ item: i, patch }); }
      change(changes, `Pasted over ${plural(changes.length, "row")}.`);
      return;
    }
    change(plan.patches, `Pasted over ${plural(plan.patches.length, "row")}.`, plan, cols[start.c0]!.key);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const mod = navigator.userAgent.includes("Mac") ? e.metaKey : e.ctrlKey;
    const [r, c] = active ?? [0, 0];
    const k = e.key;
    const page = Math.max(1, Math.floor(h / ROW_H) - 2);
    if (k === "ArrowDown") move(active ? r + (mod ? rows.length : 1) : 0, c, e.shiftKey);
    else if (k === "ArrowUp") move(active ? r - (mod ? rows.length : 1) : 0, c, e.shiftKey);
    else if (k === "ArrowRight") move(r, mod ? cols.length : c + 1, e.shiftKey);
    else if (k === "ArrowLeft") move(r, mod ? 0 : c - 1, e.shiftKey);
    else if (k === "PageDown") move(r + page, c, e.shiftKey);
    else if (k === "PageUp") move(r - page, c, e.shiftKey);
    else if (k === "Home") move(mod ? 0 : r, 0, e.shiftKey);
    else if (k === "End") move(mod ? rows.length : r, cols.length, e.shiftKey);
    else if (k === "Tab" && active) move(r, c + (e.shiftKey ? -1 : 1));
    else if ((k === "Enter" || k === "F2") && active && !e.altKey) startEdit(r, c);
    else if ((k === "Delete" || k === "Backspace") && active) clearCells();
    else if (k === "Escape" && (range || picked.size)) { setRange(null); setPicked(new Set()); }
    else if (mod && k.toLowerCase() === "a" && rows.length) setRange({ a: [0, 0], b: [rows.length - 1, cols.length - 1] });
    else if (mod && k.toLowerCase() === "d" && bounds && bounds.r1 > bounds.r0) fillRows();
    else if ((k === "F10" && e.shiftKey) || k === "ContextMenu") { if (active) openMenu(scroller.current!.querySelector(`[data-cell="${r}:${c}"]`) ?? scroller.current!, menuFor(rows[r]!)); }
    else if (k.length === 1 && !mod && !e.ctrlKey && !e.altKey && k !== " " && active) startEdit(r, c, k);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  // Mod D: the first row of the block into the rest of it.
  const fillRows = () => {
    const { r0, r1, c0, c1 } = bounds!;
    const src = rows[r0]!;
    const changes: Change[] = [];
    for (let t = r0 + 1; t <= r1; t++) { const x = rows[t]!; if (!canEditPart(a.caps, x)) continue; const patch: Record<string, unknown> = {}; for (let k = c0; k <= c1; k++) Object.assign(patch, fillPatch(src, cols[k]!.key) ?? {}); if (Object.keys(patch).length) changes.push({ item: x, patch }); }
    change(changes, `Filled ${plural(changes.length, "row")}.`);
  };

  /* ---------- pointer ---------- */
  const cellFrom = (t: EventTarget): [number, number] | null => {
    const el = (t as Element).closest?.("[data-cell]");
    const v = el?.getAttribute("data-cell");
    if (!v) return null;
    const [r, c] = v.split(":").map(Number);
    return [r!, c!];
  };
  useEffect(() => {
    const up = () => {
      if (drag.current === "fill" && fillRef.current !== null && rangeRef.current) fillDown(rangeBounds(rangeRef.current).r1 + 1, fillRef.current);
      drag.current = null;
      fillRef.current = null;
      setFillTo(null);
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  });
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest("input, button, a")) return;
    if (edit && !endEdit(true)) return;
    if ((e.target as Element).closest("[data-fill]")) { drag.current = "fill"; e.preventDefault(); return; }
    const rowEl = (e.target as Element).closest("[data-rowhead]");
    if (rowEl) {
      const id = rowEl.getAttribute("data-rowhead")!;
      const ids = rows.map((x) => x.id);
      setRange(null);
      if (e.shiftKey && anchorRow.current) { const i = ids.indexOf(anchorRow.current), j = ids.indexOf(id); setPicked(new Set(ids.slice(Math.min(i, j), Math.max(i, j) + 1))); }
      else if (navigator.userAgent.includes("Mac") ? e.metaKey : e.ctrlKey) { const n = new Set(picked); if (n.has(id)) n.delete(id); else n.add(id); setPicked(n); anchorRow.current = id; }
      else { setPicked(new Set([id])); anchorRow.current = id; asked.current = id; go({ ...place, sel: id }, { replace: true }); }
      setUi({ line: null, edit: null });
      return;
    }
    const at = cellFrom(e.target);
    if (!at) return;
    if (e.shiftKey && range) setRange({ a: range.a, b: at });
    else { move(at[0], at[1]); drag.current = "cells"; }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !(e.buttons & 1)) return;
    const at = cellFrom(e.target);
    const r = rangeRef.current;
    if (!at || !r) return;
    if (drag.current === "fill") { const n = at[0] > rangeBounds(r).r1 ? at[0] : null; fillRef.current = n; setFillTo(n); return; }
    if (r.b[0] !== at[0] || r.b[1] !== at[1]) setRange({ a: r.a, b: at });
  };

  /* ---------- menus ---------- */
  const goTo = useMemo(() => ({ showInAll: undefined as never, openTxn: (id: number) => go({ at: "ledger", sel: String(id) }), budget: (k: string) => go({ at: "budgets", sel: k }) }), [go]);
  const selRows = picked.size ? rows.filter((x) => picked.has(x.id)) : bounds && bounds.r1 > bounds.r0 ? rows.slice(bounds.r0, bounds.r1 + 1) : [];
  const menuFor = (i: Item): MenuItem[] => partMenu(a, selRows.some((x) => x.id === i.id) ? selRows : [i], goTo);
  const head = (label: string, on: boolean, items: () => MenuItem[]) => <button type="button" className={`nx-cmd nx-ag-fc${on ? " nx-on" : ""}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, items(), { label })}>{label}<Icon as={IconSelector} size={12} /></button>;
  const notOnCar = car ? pur.subteams.filter((s) => !pur.carSubteams.some((x) => x.project_id === car && x.subteam_id === s.id)) : [];
  const countsBy = useMemo(() => { const m = new Map<string, number>(); for (const i of pur.items) if (!car || i.item_allocations.some((x) => x.project_id === car)) for (const x of i.item_allocations) m.set(x.subteam_id, (m.get(x.subteam_id) ?? 0) + 1); return m; }, [pur.items, car]);

  /* ---------- new rows ---------- */
  const addCar = car ?? (pur.projects.find((p) => p.id === addCarPick) ?? pur.projects[0])?.id ?? null;
  const addTeams = addCar ? subteamsOfCar(pur.subteams, pur.carSubteams, pur.items, addCar).filter((s) => a.can.approve || can(a.caps, "purchasing.request", s.id)) : [];
  const addTeam = (teamOn && addTeams.some((s) => s.id === teamOn) ? teamOn : null) ?? (addTeams.find((s) => s.id === addTeamPick && (!shared || shared.includes(s.id))) ?? (shared ? addTeams.find((s) => shared.includes(s.id)) : undefined) ?? addTeams.find((s) => a.can.mine.some((m) => m.id === s.id)) ?? addTeams[0])?.id ?? null;
  const canAdd = !!addCar && !!addTeam && !a.off;
  const addWhere = `${pur.projects.find((p) => p.id === addCar)?.car_code ?? ""} ${teamOf.get(addTeam ?? "")?.name ?? ""}`.trim();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const newTitle = useRef<HTMLInputElement>(null);
  useBusy("agora:newrow", draft.title?.trim() ? "A new part is not added yet" : null);
  useBusy("agora:cell", edit ? "A cell is being edited" : null);
  const again = useLost<{ title: string; car: string; team: string }, string>("agora:newrow", {
    look: async (x) => (await a.read()).items.find((i) => !x.had.has(i.id) && addedAs(i, x.what, a.uid))?.id ?? null,
    found: (_, w) => { setDraft({}); say(`It did arrive. ${w.title} is on the list, not sent.`); },
  });
  useEffect(() => { if (again.lost && again.text) say(again.text, "error"); }, [again.lost, again.text]);
  const addRow = async () => {
    if (adding || again.lost) return;
    again.clear();
    if (!addCar || !addTeam) { say("Pick the car and subteam it is for first.", "error"); return; }
    if (!draft.title?.trim()) { newTitle.current?.focus(); say("Name the item first.", "error"); return; }
    const row: NewRow = { title: draft.title.trim() };
    for (const [k, key, label] of [["unit_price_cents", "unit_price_cents", "price"], ["tax_shipping_cents", "tax_shipping_cents", "tax"], ["total", "total_estimate_cents", "total"]] as const) {
      const t = draft[k]?.trim();
      if (!t) continue;
      const c = typedCents(t);
      if (c === null) { say(`"${t}" is not a valid ${label}.`, "error"); return; }
      row[key] = c;
    }
    if (draft.quantity?.trim()) { const n = Number(draft.quantity.replace(/,/g, "")); if (!(n > 0)) { say(`"${draft.quantity}" is not a valid quantity.`, "error"); return; } row.quantity = n; }
    if (draft.needed_by?.trim()) { const d = readDate(draft.needed_by); if (!d) { say(`"${draft.needed_by}" is not a date.`, "error"); return; } row.needed_by = d; }
    if (draft.vendor?.trim()) row.vendor = normalizeVendor(draft.vendor.trim(), pur.vendors);
    for (const k of ["funding_source", "part_number", "product_url", "notes", "justification", "priority"] as const) if (draft[k]?.trim()) row[k] = draft[k];
    setAdding(true);
    const had = ids(pur.items);
    const r = await act("agora:new", () => addItems(a.client, addCar, addTeam, [row], false), { done: `Added ${row.title} to ${addWhere}. It is not sent.` });
    setAdding(false);
    again.took(r, had, { title: row.title, car: addCar, team: addTeam });
    if (r === true) { setDraft((d) => ({ vendor: d.vendor ?? "", priority: d.priority ?? "" })); requestAnimationFrame(() => newTitle.current?.focus()); }
  };
  const bringIn = (matrix: string[][], startKey: string) => {
    if (!addCar || !addTeam) { say(`${plural(matrix.length, "row")} not added. Pick the car and subteam they are for first.`, "error"); return; }
    const first = Math.max(0, pasteCols.current.findIndex((c) => c.key === startKey));
    setUi({ paste: { matrix, fields: pasteCols.current.slice(first).map((c) => c.field), car: addCar, team: addTeam, source: "Pasted rows" } });
  };
  const file = useRef<HTMLInputElement>(null);

  /* ---------- views ---------- */
  const storeView = async (v: ViewDraft): Promise<string | null> => {
    let id = "";
    const r = await act("agora:view", async () => { id = await saveView(a.client, v); }, { quiet: true });
    if (r !== true) return r;
    setViewId(id); setTweak({}); setViewSheet(null);
    say(`Saved the view ${v.name.trim()}${v.shared ? " for the team" : ", only you see it"}.`);
    return null;
  };

  useModuleKeys({
    // The sheet's own undo owns the key, even when there is nothing left to take back.
    "Mod+Z": () => { if (grid.canUndo) grid.undoLast(); },
    "Mod+N": () => { newTitle.current?.focus(); },
  });

  const one = active ? rows[active[0]] : place.sel ? a.byId.get(place.sel) : undefined;
  const bulk = picked.size > 1 ? rows.filter((x) => picked.has(x.id)) : [];
  const editing = ui.edit ? a.byId.get(ui.edit) : null;
  // One with something typed and not saved comes back as it was left.
  const left = !editing && bulk.length < 2 && one && drafts.has(partDraft(one.id)) ? one : editing;
  const insp = left ? <EditRequest key={left.id} a={a} item={left} onClose={() => setUi({ edit: null })} />
    : bulk.length > 1 ? <BulkPane a={a} items={bulk} at="all" go={goTo} />
    : one ? <PartPane key={one.id} a={a} item={one} at="all" hand={!!range || picked.size > 0} go={goTo} />
    : undefined;

  const summary = bounds && rangeSize(range!) > 1 ? summarize(rows.slice(bounds.r0, bounds.r1 + 1).flatMap((i) => cols.slice(bounds.c0, bounds.c1 + 1).map((c) => cellValue(i, c.key)))) : null;
  const restartsNow = ask ? restarts(ask.changes) : [];
  const frozenLine = scroller.current && scroller.current.scrollLeft > 0;

  return (
    <>
      <ModuleBar
        title="All parts" sub={stale ?? `${plural(shownCount, "part")}, ${moneyText(total)} estimated`}
        titleMenu={() => [...views.map((v): MenuItem => ({ label: v.shared || v.id.startsWith("builtin:") ? v.name : `${v.name}, only you`, checked: v.id === view.id, run: () => { setViewId(v.id); setTweak({}); setCollapsed(new Set()); } })), "-", { label: "New view...", run: () => setViewSheet({ id: null, name: "", config, shared: true }) }, canEditView && { label: `Change ${view.name}...`, run: () => setViewSheet({ id: view.id, name: view.name, config, shared: view.shared }) }]}
        commands={<>
          <Button icon={IconPlus} testId="part-new" why={canAdd ? null : a.off ?? "Adding parts needs a role in a subteam"} onClick={() => newTitle.current?.focus()}>New part</Button>
          <ToolButton icon={IconFileUpload} label="Bring in a CSV" why={canAdd ? null : a.off ?? "Adding parts needs a role in a subteam"} onClick={() => file.current?.click()} />
        </>}
        filter={{ value: q, onChange: setQ, placeholder: "Filter parts", onLeave: focusGrid }}
        inspector={{ shown: (shown && !!insp) || !!editing, onChange: setShown }}
      />
      <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void f.text().then((t) => { const m = parseCsv(t); if (m.length) setUi({ paste: { matrix: m, fields: asSheet.map((c) => c.field), car: addCar, team: addTeam, source: f.name } }); else say("That file has no rows.", "error"); }, () => say("That file could not be read.", "error")); }} />
      <Frame
        shown={shown || !!editing || !!ui.line} insp={insp}
        list={
          <div className="nx-ag-col">
            <div className="nx-ag-fb">
              {head(view.name, view.id !== BUILTIN_VIEWS[0]!.id, () => [...views.map((v): MenuItem => ({ label: v.shared || v.id.startsWith("builtin:") ? v.name : `${v.name}, only you`, checked: v.id === view.id, run: () => { setViewId(v.id); setTweak({}); setCollapsed(new Set()); } })), "-", { label: "New view...", run: () => setViewSheet({ id: null, name: "", config, shared: true }) }, canEditView && { label: `Change ${view.name}...`, run: () => setViewSheet({ id: view.id, name: view.name, config, shared: view.shared }) }])}
              {pur.projects.length > 1 && head(pur.projects.find((p) => p.id === car)?.car_code ?? "Both cars", !!car, () => [{ label: pur.projects.length === 2 ? "Both cars" : "Every car", checked: !car, run: () => setCar(null) }, ...pur.projects.map((p): MenuItem => ({ label: p.car_code, checked: p.id === car, run: () => setCar(p.id) }))])}
              {head(shared ? (shared.length === 2 ? shared.map((id) => teamOf.get(id)!.name).join(" and ") : plural(shared.length, "subteam")) : teamOf.get(teamOn ?? "")?.name ?? "Every subteam", !!teamsOn, () => [
                { label: "Every subteam", checked: !teamsOn, run: () => setTeam(null) }, "-",
                ...teams.map((t): MenuItem => ({ label: t.name, keys: undefined, lead: <SubteamGlyph code={t.code} />, checked: !!teamsOn?.includes(t.id), run: () => setTeam(t.id), items: undefined, testId: undefined })).map((m, k) => (m && typeof m === "object" && "label" in m ? { ...m, label: `${m.label}${countsBy.get(teams[k]!.id) ? `  ${countsBy.get(teams[k]!.id)}` : ""}` } : m)),
                a.can.structure && notOnCar.length > 0 && "-",
                a.can.structure && notOnCar.length > 0 && { label: `Put a subteam on ${pur.projects.find((p) => p.id === car)?.car_code}`, items: notOnCar.map((s): MenuItem => ({ label: s.name, lead: <SubteamGlyph code={s.code} />, why: a.off, run: () => void act("agora:structure", () => setCarSubteam(a.client, car!, s.id, true), { done: `${s.name} is on this car.` }).then((r) => r === true && setTeam(s.id)) })) },
              ])}
              {head(grouped ? `By ${GROUP_LABEL[config.groupBy!].toLowerCase()}` : "Not grouped", grouped, () => (Object.keys(GROUP_LABEL) as GroupBy[]).map((g): MenuItem => ({ label: GROUP_LABEL[g], checked: (config.groupBy ?? "none") === g, run: () => { setTweak((t) => ({ ...t, groupBy: g })); setCollapsed(new Set()); } })))}
              {head(SORT_LABEL[config.sortBy ?? "sheet"], (config.sortBy ?? "sheet") !== "sheet", () => (Object.keys(SORT_LABEL) as SortBy[]).map((s): MenuItem => ({ label: SORT_LABEL[s], checked: (config.sortBy ?? "sheet") === s, run: () => setTweak((t) => ({ ...t, sortBy: s })) })))}
              {head(idle.length ? `${plural(idle.length, "column")} hidden` : "Columns", !!config.hidden?.length, () => [
                { label: "Show every column", why: idle.length ? null : "Every column is shown", run: () => setTweak((t) => ({ ...t, hidden: [] })) },
                !!tweak.hidden && !view.config.hidden && { label: "Leave out what says nothing here", run: () => setTweak(({ hidden: _, ...t }) => t) },
                "-",
                ...PART_COLUMNS.filter((c) => c.key !== "title").map((c): MenuItem => ({ label: HEADS[c.key] ?? c.label, fact: !config.hidden && idle.includes(c.key) ? "nothing to tell apart" : undefined, checked: !idle.includes(c.key), run: () => setTweak((t) => ({ ...t, hidden: idle.includes(c.key) ? idle.filter((y) => y !== c.key) : [...idle, c.key] })) })),
              ])}
              {tweaked && <span className="nx-ag-tweak">{canEditView && <Command onClick={() => void storeView({ id: view.id, name: view.name, config, shared: view.shared }).then((e) => e && say(e, "error"))}>Save to {view.name}</Command>}<Command onClick={() => setViewSheet({ id: null, name: "", config, shared: true })}>Save as a view...</Command><Command onClick={() => setTweak({})}>Put back</Command></span>}
            </div>
            {needle && <div className="nx-ag-fline"><span className="nx-cut">{plural(shownCount, "part")}, filtered by {q.trim()}</span><Command onClick={() => setQ("")}>Show all</Command></div>}
            <div className="nx-ag-sheet">
              <div className="nx-ag-gridbox"><div
                ref={scroller} className={`nx-ag-grid nx-scroll${frozenLine ? " nx-scrolled" : ""}`} tabIndex={0} role="grid" aria-label="All parts" aria-rowcount={rows.length} aria-colcount={cols.length + 3} data-pane data-cellon={active || picked.size ? "" : undefined}
                onScroll={(e) => { setTop(e.currentTarget.scrollTop); if ((e.currentTarget.scrollLeft > 0) !== e.currentTarget.classList.contains("nx-scrolled")) e.currentTarget.classList.toggle("nx-scrolled", e.currentTarget.scrollLeft > 0); }}
                onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onCopy={copyCells} onPaste={pasteCells}
                onDoubleClick={(e) => { const at = cellFrom(e.target); if (at) startEdit(at[0], at[1]); }}
                onContextMenu={(e) => { const at = cellFrom(e.target); const id = (e.target as Element).closest("[data-rowhead]")?.getAttribute("data-rowhead"); const i = at ? rows[at[0]] : rows.find((x) => x.id === id); if (i) { e.preventDefault(); if (at && !(bounds && at[0] >= bounds.r0 && at[0] <= bounds.r1)) move(at[0], at[1]); openMenu({ x: e.clientX, y: e.clientY }, menuFor(i)); } }}
              >
                <div className="nx-ag-ghead" style={{ gridTemplateColumns: template, width }} role="row">
                  <span className="nx-ag-st0" role="columnheader">No.</span>
                  {cols.map((c) => <span key={c.key} role="columnheader" className={`${c.key === "title" ? "nx-ag-st1 " : ""}${NUMERIC.has(c.key) ? "nx-end" : ""}`}>{HEADS[c.key] ?? c.label}</span>)}
                  <span role="columnheader">Subteam</span><span role="columnheader">Asked by</span>
                </div>
                {rows.length === 0 && lines.length === 0 ? (
                  <div className="nx-ag-gempty"><Empty action={needle || tweaked || view.id !== BUILTIN_VIEWS[0]!.id ? <Button onClick={() => { setQ(""); setTweak({}); setViewId(BUILTIN_VIEWS[0]!.id); }}>Show all</Button> : canAdd ? <Button onClick={onNew}>Request a part...</Button> : undefined}>{base.length ? `Nothing in ${view.name} here.` : needle ? "Nothing here matches that." : "No parts here yet."}</Empty></div>
                ) : (
                  <div style={{ height: lines.length * ROW_H, width, position: "relative" }}>
                    {drawn.map((at) => {
                      const l = lines[at]!;
                      const y = at * ROW_H;
                      if (l.kind === "head") return (
                        <div key={l.id} role="row" className="nx-ag-gg" style={{ transform: `translateY(${y}px)`, width }}><span role="gridcell" aria-colspan={cols.length + 3} className="nx-ag-ggc">
                          <button type="button" className="nx-ag-ggb" aria-expanded={l.open} onClick={() => setCollapsed((s) => { const n = new Set(s); if (l.open) n.add(l.id); else n.delete(l.id); return n; })}>
                            <span className="nx-chev" aria-expanded={l.open}><Icon as={IconChevronDown} size={12} stroke={2} /></span><b className="nx-b6">{l.label}</b><span className="nx-q">{l.n}</span><span className="nx-q nx-num">{moneyText(l.cents)}</span>
                          </button>
                          <Command onClick={() => setPicked(new Set(groups.find((g) => g.key === l.id)?.items.map((x) => x.id) ?? []))}>Select</Command>
                        </span></div>
                      );
                      const i = l.item;
                      const p = grid.pending.get(i.id);
                      const can_ = canEditPart(a.caps, i);
                      return (
                        <div key={i.id} role="row" data-part={i.id} aria-rowindex={l.r + 1} className={`nx-ag-grow${picked.has(i.id) ? " nx-sel" : ""}${i.status === "CANCELLED" || i.status === "HAVE" || i.status === "DENIED" ? " nx-faded" : ""}`} style={{ transform: `translateY(${y}px)`, gridTemplateColumns: template, width }}>
                          <span className="nx-ag-st0 nx-q" data-rowhead={i.id} role="rowheader">{drafts.has(partDraft(i.id)) && <i className="nx-ag-dot" role="img" aria-label="Not saved yet" data-tip="Not saved yet" />}{i.code.replace(/^[A-Z]+-/, "")}</span>
                          {cols.map((c, ci) => <Cell key={c.key} i={i} col={c} r={l.r} c={ci} on={inRange(range, l.r, ci)} act={!!active && active[0] === l.r && active[1] === ci} fill={fillTo !== null && !!bounds && l.r > bounds.r1 && l.r <= fillTo && ci >= bounds.c0 && ci <= bounds.c1} corner={!!bounds && fillTo === null && l.r === bounds.r1 && ci === bounds.c1 && !edit} edit={edit && edit.r === l.r && edit.c === ci ? edit : null} setEdit={setEdit} endEdit={endEdit} after={(d) => move(l.r + d[0], ci + d[1])} pending={p?.patch} can={can_} />)}
                          <span className="nx-ag-gc" role="gridcell">{(() => { const t = teamOf.get(i.item_allocations[0]?.subteam_id ?? ""); return t ? <><SubteamGlyph code={t.code} size={14} /><span className="nx-cut">{t.name}</span></> : null; })()}</span>
                          <span className="nx-ag-gc nx-q" role="gridcell"><span className="nx-cut">{i.requester_name}</span></span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div></div>
              {addTeams.length > 0 && (
                <div className="nx-ag-newrow" role="group" aria-label="New part" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addRow(); } else if (e.key === "Escape") { e.stopPropagation(); focusGrid(); } }} onPaste={(e) => {
                  const t = e.clipboardData.getData("text");
                  const m = parseTsv(t);
                  if (m.length > 1 || (m[0]?.length ?? 0) > 1) { e.preventDefault(); pasteCols.current = asSheet; bringIn(m, (e.target as HTMLElement).getAttribute("data-key") ?? "title"); }
                }}>
                  <Icon as={IconPlus} size={14} />
                  <input ref={newTitle} data-key="title" className="nx-ag-nrt" aria-label="New part, item" placeholder="New part, or paste rows" value={draft.title ?? ""} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
                  <input data-key="quantity" className="nx-ag-nrq" aria-label="Quantity" placeholder="Qty" value={draft.quantity ?? ""} onChange={(e) => setDraft({ ...draft, quantity: e.target.value })} />
                  <input data-key="unit_price_cents" className="nx-ag-nrm" aria-label="Each" placeholder="Each" value={draft.unit_price_cents ?? ""} onChange={(e) => setDraft({ ...draft, unit_price_cents: e.target.value })} />
                  <input data-key="vendor" className="nx-ag-nrv" aria-label="Vendor" placeholder="Vendor" value={draft.vendor ?? ""} onChange={(e) => setDraft({ ...draft, vendor: e.target.value })} />
                  <input data-key="product_url" className="nx-ag-nrv" aria-label="Link" placeholder="Link" value={draft.product_url ?? ""} onChange={(e) => setDraft({ ...draft, product_url: e.target.value })} />
                  <input data-key="needed_by" className="nx-ag-nrm" aria-label="Needed by" placeholder="Needed" value={draft.needed_by ?? ""} onChange={(e) => setDraft({ ...draft, needed_by: e.target.value })} />
                  {!car && pur.projects.length > 1 && head(pur.projects.find((p) => p.id === addCar)?.car_code ?? "Car", false, () => pur.projects.map((p): MenuItem => ({ label: p.car_code, checked: p.id === addCar, run: () => setAddCar(p.id) })))}
                  {teamOn && addTeam === teamOn ? <span className="nx-q nx-cut">{teamOf.get(addTeam)?.name}</span> : head(teamOf.get(addTeam ?? "")?.name ?? "Subteam", false, () => addTeams.map((s): MenuItem => ({ label: s.name, lead: <SubteamGlyph code={s.code} />, checked: s.id === addTeam, run: () => setAddTeam(s.id) })))}
                  {again.lost ? again.button : <Button small busy={adding} why={a.off} onClick={() => void addRow()}>Add</Button>}
                </div>
              )}
            </div>
            {ask && (
              <ReachLine
                commit={ask.changes.length ? (ask.plan ? `Paste over ${plural(ask.changes.length, "row")}` : `Change ${plural(ask.changes.length, "row")}`) : "Continue"} onClose={() => { setAsk(null); focusGrid(); }} why={a.off}
                onCommit={() => { const x = ask; setAsk(null); if (x.changes.length) void grid.send(x.changes, x.label, { undoable: restartsNow.length === 0 }); if (x.leftover?.length) bringIn(x.leftover, x.startKey ?? "title"); focusGrid(); }}
              >
                {ask.changes.length > 0 && <span>{plural(ask.changes.length, "row")} {ask.changes.length === 1 ? "changes" : "change"}: {ask.changes.slice(0, 4).map((c) => c.item.code).join(", ")}{ask.changes.length > 4 ? ` and ${ask.changes.length - 4} more` : ""}.</span>}
                {restartsNow.length > 0 && <b className="nx-b5 nx-block">This restarts approval of {restartsNow.slice(0, 3).map((c) => c.item.title).join(", ")}{restartsNow.length > 3 ? ` and ${restartsNow.length - 3} more` : ""}.</b>}
                {!!ask.plan?.misses.length && <ul className="nx-ag-misses nx-scroll">{ask.plan.misses.slice(0, 40).map((m, k) => <li key={k}><span className="nx-cut">{[m.item?.code, m.column, m.value && `"${m.value}"`].filter(Boolean).join(" ")}</span><span className="nx-q">{m.why}</span></li>)}</ul>}
                {!!ask.leftover?.length && <span className="nx-q nx-block">{plural(ask.leftover.length, "row")} past the end can become new parts next.</span>}
              </ReachLine>
            )}
            <div className="nx-ag-sumbar" aria-live="off">
              <span className="nx-cut">{grid.busy ? "Saving" : selRows.length > 1 ? `${plural(selRows.length, "row")}, ${moneyText(selRows.reduce((s, x) => s + itemCost(x), 0))}` : ""}</span>
              {summary && <span className="nx-ag-sumr nx-num">{summary.moneyCount > 0 && <><span>Sum <b>{moneyText(summary.moneySum)}</b></span><span>Average <b>{moneyText(Math.round(summary.moneySum / summary.moneyCount))}</b></span></>}{summary.numberCount > 0 && <span>{summary.moneyCount > 0 ? "Quantity" : "Sum"} <b>{summary.numberSum.toLocaleString("en-US")}</b></span>}<span>Count <b>{summary.count}</b></span></span>}
              {selRows.length > 1 && !picked.size && <Command onClick={() => { setPicked(new Set(selRows.map((x) => x.id))); setRange(null); }}>Act on {selRows.length}</Command>}
              {picked.size > 1 && <Command onClick={(e) => openMenu(e.currentTarget, partMenu(a, selRows, goTo), { align: "end" })}>Act on {picked.size}...</Command>}
            </div>
          </div>
        }
      />
      {viewSheet && <ViewSheet initial={viewSheet} onSave={storeView} onClose={() => setViewSheet(null)} onDelete={viewSheet.id ? async () => { const r = await act("agora:view", () => deleteView(a.client, viewSheet.id!), { quiet: true }); if (r === true) { setViewSheet(null); setViewId(BUILTIN_VIEWS[0]!.id); setTweak({}); say("View deleted. No parts changed."); return null; } return r; } : undefined} />}
    </>
  );
}

interface CellProps {
  i: Item; col: PartColumn; r: number; c: number; on: boolean; act: boolean; fill: boolean; corner: boolean;
  edit: { r: number; c: number; text: string } | null; setEdit: (e: { r: number; c: number; text: string } | null) => void;
  endEdit: (save: boolean) => boolean; after: (d: [number, number]) => void; pending?: Record<string, unknown>; can: boolean;
}
function Cell({ i, col, r, c, on, act: isAct, fill, corner, edit, setEdit, endEdit, after, pending, can: can_ }: CellProps) {
  const key = col.key;
  const num = NUMERIC.has(key);
  const pk = key === "total" ? "total_estimate_cents" : key;
  const waiting = pending && (pk in pending || (key === "total" && ("quantity" in pending || "unit_price_cents" in pending)));
  const shown = waiting && key !== "total" ? { ...i, ...pending } as Item : i;
  const planning = i.status === "PLANNED" || i.status === "READY";
  let body: React.ReactNode;
  if (edit) {
    return (
      <span className="nx-ag-gc nx-ag-editing" role="gridcell">
        <input
          autoFocus aria-label={`${col.label} of ${i.title}`} className={num ? "nx-end" : ""} value={edit.text}
          // Enter and F2 edit what is there: the caret at its end. Typing replaces it, and has put its letter already.
          onFocus={(e) => { const n = e.currentTarget.value.length; e.currentTarget.setSelectionRange(n, n); e.currentTarget.scrollLeft = e.currentTarget.scrollWidth; }}
          onChange={(e) => setEdit({ ...edit, text: e.target.value })}
          onBlur={() => endEdit(true)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") { e.preventDefault(); if (endEdit(true)) after([e.shiftKey ? -1 : 1, 0]); }
            else if (e.key === "Tab") { e.preventDefault(); if (endEdit(true)) after([0, e.shiftKey ? -1 : 1]); }
            else if (e.key === "Escape") { e.preventDefault(); endEdit(false); }
            else if (e.key === "Home" || e.key === "End") {
              // On the Mac these would scroll the sheet away from the cell.
              e.preventDefault();
              const el = e.currentTarget, end = e.key === "End" ? el.value.length : 0;
              if (e.shiftKey) { const fixed = el.selectionDirection === "backward" ? el.selectionEnd! : el.selectionStart!; el.setSelectionRange(Math.min(fixed, end), Math.max(fixed, end), end < fixed ? "backward" : "forward"); }
              else el.setSelectionRange(end, end);
              el.scrollLeft = e.key === "End" ? el.scrollWidth : 0;
            } else if (e.key === "PageUp" || e.key === "PageDown") e.preventDefault();
          }}
        />
      </span>
    );
  }
  if (key === "status") body = <span className="nx-cut">{STATUS_LABEL[i.status as Status]}</span>;
  else if (key === "priority") body = <span className={i.priority === "HIGH" ? "nx-b6" : i.priority === "Low" ? "nx-q" : ""}>{shown.priority === "HIGH" ? "High" : shown.priority}</span>;
  else if (key === "total") body = cellValue(i, "total") === null ? null : <span className="nx-num">{moneyText(itemCost(i))}{i.actual_total_cents !== null && <span className="nx-q nx-ag-paid">paid</span>}</span>;
  else if (key === "quantity") body = <span className="nx-num">{shown.quantity ?? ""}</span>;
  else if (key === "unit_price_cents" || key === "tax_shipping_cents") body = shown[key] === null ? null : <span className="nx-num">{centsToInput(shown[key])}</span>;
  else if (key === "needed_by") body = shown.needed_by ? <span className="nx-cut">{dateText(shown.needed_by)}</span> : null;
  else body = <span className="nx-cut">{key === "product_url" ? cellText(shown, key).replace(/^https?:\/\/(www\.)?/i, "") : cellText(shown, key)}</span>;
  const blank = body === null || cellText(shown, key) === "";
  return (
    <span data-cell={`${r}:${c}`} role="gridcell" aria-selected={on} aria-readonly={!can_ || undefined} className={`nx-ag-gc${key === "title" ? " nx-ag-st1" : ""}${num ? " nx-end" : ""}${on ? " nx-in" : ""}${isAct ? " nx-act" : ""}${fill ? " nx-fill" : ""}${waiting ? " nx-q" : ""}`}>
      {blank && planning && can_ && HINT[key] && !on ? <span className="nx-ag-hint">{HINT[key]}</span> : body}
      {corner && <i data-fill="" className="nx-ag-corner" />}
    </span>
  );
}
