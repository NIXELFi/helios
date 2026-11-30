import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconFilter } from "@tabler/icons-react";
import { usePmStore } from "@pm/lib/pmStore";
import { Command, Face, Icon, cx, firstName, openMenu, openPopover, useSize, type MenuItem } from "../../kit";
import { personName } from "../actions";
import type { Work } from "../data";
import { ONLY_WORD, filterWords, isOpen, ownerIds, passesOnly, type Only } from "../model/tasks";
import { useUi } from "../state";
import { NoFace } from "./bits";
import { FilterBox } from "./FilterBox";

const ONLYS: readonly Only[] = ["late", "week", "blocked", "review", "unowned", "undated"];

/** Who carries it, what is wrong with it. Each is a filter; what is hidden is said and one press away. */
export const ScopeRow = memo(function ScopeRow({ work, held, onRelease }: { work: Work; held: number; onRelease: () => void }) {
  const filter = useUi((s) => s.filter);
  const setFilter = useUi((s) => s.setFilter);
  const clear = useUi((s) => s.clearFilter);
  const subsystems = usePmStore((s) => s.subsystems);
  const subteams = usePmStore((s) => s.subteams);
  const open = work.base.filter(isOpen);
  const people = work.scope.kind === "subteam";
  const unowned = open.filter((t) => ownerIds(t).length === 0).length;
  const total = open.length;
  const shown = work.shown.filter(isOpen).length;
  const words = work.filtering ? filterWords(filter, (id) => firstName(personName(id)), (id) => subsystems.find((s) => s.id === id)?.name ?? "a subsystem", (id) => subteams.find((s) => s.id === id)?.name ?? "a subteam") : "";
  type Chip = { key: string; on: boolean; label: string; n: number | string; lead: ReactNode; run: () => void; test?: string };
  const chips: Chip[] = people
    ? work.load.slice(0, 60).map((l) => ({ key: l.user.id, on: filter.who === l.user.id, label: firstName(l.user.name), n: l.open || "none", lead: <Face name={l.user.name} size={20} />, run: () => setFilter({ who: filter.who === l.user.id ? null : l.user.id }), test: "scope-person" }))
    : ONLYS.flatMap((o): Chip[] => {
        const n = open.filter((t) => passesOnly(t, o, work.today, work.longest)).length;
        if ((!n && filter.only !== o) || (o === "late" && work.scope.kind === "late")) return [];
        return [{ key: o, on: filter.only === o, label: ONLY_WORD[o], n, lead: null, run: () => setFilter({ only: filter.only === o ? null : o }) }];
      });
  // Nobody's work is what a lead looks for: it stays on screen when the row is short.
  if (people && unowned > 0) chips.unshift({ key: "-", on: filter.who === "-", label: "No owner", n: unowned, lead: <NoFace size={20} alone={false} />, run: () => setFilter({ who: filter.who === "-" ? null : "-" }) });
  // Whole names or none: what does not fit is counted and one press away.
  const [row, size] = useSize<HTMLDivElement>();
  const widths = useRef(new Map<string, number>());
  const sign = chips.map((c) => `${c.key}:${c.label}:${c.n}`).join("|");
  const [fit, setFit] = useState(chips.length);
  const measured = chips.every((c) => widths.current.has(`${c.label}:${c.n}`));
  useLayoutEffect(() => {
    for (const el of row.current?.querySelectorAll<HTMLElement>("[data-chip]") ?? []) widths.current.set(el.dataset.chip!, el.offsetWidth);
    if (!size.w) return;
    const w = chips.map((c) => (widths.current.get(`${c.label}:${c.n}`) ?? 90) + 2);
    const all = w.reduce((a, b) => a + b, 0);
    let n = chips.length;
    if (all > size.w) {
      let used = 96;
      n = 0;
      while (n < w.length && used + w[n]! <= size.w) used += w[n++]!;
    }
    setFit(n);
  }, [sign, size.w, measured]); // eslint-disable-line react-hooks/exhaustive-deps
  // One that is pressed is never folded away.
  const shownChips = measured ? chips.filter((c, i) => i < fit || c.on) : chips;
  const folded = chips.filter((c) => !shownChips.includes(c));
  const more = (): MenuItem[] => folded.map((c) => ({ label: c.label, fact: String(c.n), lead: c.lead, run: c.run }));
  return (
    <div className="nx-pj-scope" data-pane tabIndex={-1} aria-label="Filter" role="group">
      <div className="nx-pj-chiprow" ref={row}>
        {shownChips.map((c) => (
          <button key={c.key} type="button" className="nx-pj-who" data-chip={`${c.label}:${c.n}`} aria-pressed={c.on} data-t={c.test} onClick={c.run}>
            {c.lead}
            <span>{c.label}</span>
            <span className="nx-q nx-num">{c.n}</span>
          </button>
        ))}
        {folded.length > 0 && <button type="button" className="nx-pj-who nx-q" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, more(), { label: people ? "More people" : "More" })}><span>and {folded.length} more</span></button>}
      </div>
      <div className="nx-pj-scoperight">
        {held > 0 && <Command onClick={onRelease}>{held === 1 ? "1 change" : `${held} changes`}</Command>}
        {work.filtering && (
          <span className="nx-pj-hidden" role="status">
            <span className="nx-cut">{shown} of {total}, filtered by {words}</span>
            <Command testId="show-all" onClick={clear}>Show all</Command>
          </span>
        )}
        <button type="button" className={cx("nx-tb nx-pj-filterbtn")} aria-haspopup="true" aria-label="Filter" data-tip="Filter" onClick={(e) => openPopover(e.currentTarget, () => <FilterBox scope={work.scope} />, { label: "Filter", width: 320 })}>
          <Icon as={IconFilter} />
          {work.filtering && <span className="nx-dot" />}
        </button>
      </div>
    </div>
  );
});
