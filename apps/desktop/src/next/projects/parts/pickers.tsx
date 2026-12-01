import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { Face, SubteamGlyph, TaskRing, TextField, cx, openPopover, type FloatAt } from "../../kit";
import { rankedPeople } from "../data";
import { ringState } from "../model/tasks";
import { shortDay } from "../text";
import { NoFace } from "./bits";
import { TeamGlyph } from "./TeamGlyph";

export interface Pick {
  id: string;
  label: string;
  /** Searched too, and printed in ink 2. */
  note?: string;
  lead?: ReactNode;
  head?: string;
  checked?: boolean;
  why?: string | null;
}

/** A list with a field on top: people, tasks, subsystems. Never cut at eight. */
function PickList({ items, placeholder, onPick, empty, add }: { items: readonly Pick[]; placeholder: string; onPick: (id: string) => void; empty: string; add?: { label: string; why?: string | null; run: (q: string) => void } }) {
  const [q, setQ] = useState("");
  // Enter on a list nobody touched keeps what is already chosen.
  const [at, setAt] = useState(() => Math.max(0, items.findIndex((i) => i.checked)));
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (at > 0) box.current?.querySelector(`[data-n="${at}"]`)?.scrollIntoView?.({ block: "nearest" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return items;
    return items.filter((i) => {
      const hay = `${i.label} ${i.note ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [items, q]);
  const go = (n: number) => {
    const i = Math.max(0, Math.min(hits.length - 1, n));
    setAt(i);
    box.current?.querySelector(`[data-n="${i}"]`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    <div className="nx-pj-pick">
      <TextField
        value={q}
        onChange={(v) => {
          setQ(v);
          setAt(0);
        }}
        placeholder={placeholder}
        data-autofocus=""
        role="combobox"
        aria-expanded
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            go(at + (e.key === "ArrowDown" ? 1 : -1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            const h = hits[at];
            if (h && !h.why) onPick(h.id);
            else if (!hits.length && add && !add.why && q.trim()) add.run(q.trim());
          }
        }}
      />
      <div ref={box} className="nx-pj-picklist nx-scroll" role="listbox">
        {hits.length === 0 && !add && <p className="nx-q nx-pj-pickempty">{empty}</p>}
        {hits.slice(0, 300).map((h, i) => (
          <div key={h.id}>
            {h.head && (i === 0 || hits[i - 1]!.head !== h.head) && !q && <div className="nx-mh">{h.head}</div>}
            <button
              type="button"
              role="option"
              data-n={i}
              tabIndex={-1}
              aria-selected={i === at}
              aria-disabled={h.why ? true : undefined}
              data-tip={h.why ?? undefined}
              className={cx("nx-pj-pickrow", h.checked && "nx-b6")}
              onPointerMove={() => i !== at && setAt(i)}
              onClick={() => !h.why && onPick(h.id)}
            >
              {h.lead}
              <span className="nx-cut">{h.label}</span>
              {h.note && <span className="nx-q nx-s12 nx-cut nx-pj-picknote">{h.note}</span>}
            </button>
          </div>
        ))}
        {hits.length > 300 && <p className="nx-q nx-pj-pickempty">{hits.length - 300} more. Type to narrow.</p>}
        {add && (
          <button type="button" className="nx-pj-pickrow" aria-disabled={add.why ? true : undefined} data-tip={add.why ?? undefined} onClick={() => !add.why && add.run(q.trim())}>
            <span className="nx-b5">{q.trim() ? `${add.label} ${q.trim()}` : `${add.label}...`}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function openPick(at: FloatAt, o: { label: string; placeholder: string; items: readonly Pick[]; onPick: (id: string) => void; empty: string; width?: number; align?: "start" | "end"; add?: { label: string; why?: string | null; run: (q: string) => void } }): void {
  openPopover(
    at,
    (close) => (
      <PickList
        items={o.items}
        placeholder={o.placeholder}
        empty={o.empty}
        add={o.add && { ...o.add, run: (q) => { close(); o.add!.run(q); } }}
        onPick={(id) => {
          close();
          o.onPick(id);
        }}
      />
    ),
    { label: o.label, width: o.width ?? 300, align: o.align ?? "start" },
  );
}

/** Owner, co-owner, filter: this subteam's people first, then everyone. */
export function openPersonPick(at: FloatAt, o: { label: string; subteamId: string | null; current?: string | null; none?: string; skip?: ReadonlySet<string>; onPick: (id: string | null) => void }): void {
  const people = rankedPeople(o.subteamId).filter((p) => !o.skip?.has(p.user.id));
  const { subteams, currentUserId, tasks } = usePmStore.getState();
  const open = new Map<string, number>();
  for (const t of tasks) if (t.status !== "done" && t.owner_id) open.set(t.owner_id, (open.get(t.owner_id) ?? 0) + 1);
  const team = subteams.find((s) => s.id === o.subteamId)?.name;
  const anyNear = people.some((p) => p.near);
  const mine = people.find((p) => p.user.id === currentUserId);
  const rest = people.filter((p) => p !== mine);
  const row = (p: (typeof people)[number], head: string | undefined): Pick => ({
    id: p.user.id,
    label: p.user.id === currentUserId ? `${p.user.name} (you)` : p.user.name,
    lead: <Face name={p.user.name} size={18} />,
    note: open.get(p.user.id) ? `${open.get(p.user.id)} open` : "none open",
    head,
    checked: p.user.id === o.current,
  });
  openPick(at, {
    label: o.label,
    placeholder: "Find a person",
    empty: "Nobody by that name.",
    items: [
      ...(o.none ? [{ id: "-", label: o.none, lead: <NoFace size={18} alone={false} />, checked: o.current === null }] : []),
      ...(mine ? [row(mine, undefined)] : []),
      ...rest.map((p) => row(p, !anyNear ? undefined : p.near ? team : "Everyone else")),
    ],
    onPick: (id) => o.onPick(id === "-" ? null : id),
  });
}

/** Any task, found by name, subteam or owner. */
export function openTaskPick(at: FloatAt, o: { label: string; tasks: readonly TaskRow[]; none?: string; current?: string | null; nearSubteamId?: string | null; whyOf?: (t: TaskRow) => string | null; onPick: (id: string | null) => void }): void {
  const list = [...o.tasks].sort((a, b) => Number(b.subteam_id === o.nearSubteamId) - Number(a.subteam_id === o.nearSubteamId) || Number(a.status === "done") - Number(b.status === "done") || a.title.localeCompare(b.title, undefined, { numeric: true }));
  openPick(at, {
    label: o.label,
    placeholder: "Find a task",
    empty: "No task by that name.",
    width: 400,
    items: [
      ...(o.none ? [{ id: "-", label: o.none, checked: o.current === null }] : []),
      ...list.map((t): Pick => ({
        id: t.id,
        label: t.title,
        lead: <TaskRing state={ringState[t.status]} code={t.subteam?.code} size={14} />,
        note: [t.subteam?.name, t.owner?.name, t.due_date ? shortDay(t.due_date) : null].filter(Boolean).join(", "),
        checked: t.id === o.current,
        why: o.whyOf?.(t) ?? null,
      })),
    ],
    onPick: (id) => o.onPick(id === "-" ? null : id),
  });
}

export function openSubteamPick(at: FloatAt, o: { label: string; skip?: ReadonlySet<string>; current?: string | null; onPick: (id: string) => void }): void {
  const { subteams } = usePmStore.getState();
  openPick(at, {
    label: o.label,
    placeholder: "Find a subteam",
    empty: "No subteam by that name.",
    width: 260,
    items: subteams.filter((s) => !o.skip?.has(s.id)).map((s) => ({ id: s.id, label: s.name, lead: <TeamGlyph code={s.code} />, checked: s.id === o.current })),
    onPick: o.onPick,
  });
}
