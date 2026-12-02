import { useEffect, useRef } from "react";
import { IconChevronDown, IconPlayerPlayFilled, IconRoute } from "@tabler/icons-react";
import { Button, Icon, cx, openMenu, type MenuItem } from "../../kit";
import { useHub } from "../hub";
import { courses } from "../model/boards";
import { CoursePic } from "./CoursePic";

/**
 * Which course, in sight above the times, and the way into the car. Courses made
 * from a seed share one tab, with the list behind it. `null` is every course.
 */
export function Courses({ value, onChange, all }: { value: string | null; onChange: (track: string | null) => void; /** Offers every course at once. */ all?: boolean }) {
  const hub = useHub();
  const list = courses(hub.c.allRuns);
  const known = list.filter((t) => !t.generated);
  const made = list.filter((t) => t.generated);
  const onMade = made.find((t) => t.track === value);
  const pick = (t: string | null) => t !== value && onChange(t);
  const items: { id: string | null; label: string }[] = [...(all ? [{ id: null, label: "All courses" }] : []), ...known.map((t) => ({ id: t.track as string | null, label: t.name.replace(/ 2026$/, "") }))];
  const at = items.findIndex((i) => i.id === value);
  // The one that is on stays in sight where they do not all fit.
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => { tabs.current?.querySelector("[aria-checked=true]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [value]);
  return (
    <div className="nx-sm-courses">
      <div
        ref={tabs} className="nx-sm-ctabs" role="radiogroup" aria-label="Course"
        onKeyDown={(e) => {
          const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          const next = d && items[at + d];
          if (!next) return;
          e.preventDefault();
          e.stopPropagation();
          pick(next.id);
          e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[at + d]?.focus();
        }}
      >
        {items.map((i) => (
          <button key={i.id ?? "all"} type="button" role="radio" aria-checked={i.id === value} tabIndex={i.id === value || (at < 0 && i === items[0]) ? 0 : -1} className={cx("nx-sm-ctab", i.id === value && "nx-on")} onClick={() => pick(i.id)}>
            {i.id && <span className="nx-sm-ctabpic"><CoursePic track={i.id} w={26} h={16} stroke={1.5} /></span>}
            <span>{i.label}</span>
          </button>
        ))}
        {made.length > 0 && (
          <button
            type="button" role="radio" aria-checked={!!onMade} aria-haspopup="menu" tabIndex={onMade ? 0 : -1} className={cx("nx-sm-ctab", onMade && "nx-on")}
            onClick={(e) => openMenu(e.currentTarget, made.map((t): MenuItem => ({ label: t.name, fact: String(t.runs), checked: t.track === value, run: () => pick(t.track) })), { label: "Random courses" })}
          >
            <span className="nx-sm-ctabpic"><Icon as={IconRoute} size={14} /></span>
            <span className="nx-cut">{onMade ? onMade.name : "Random"}</span>
            <Icon as={IconChevronDown} size={14} />
          </button>
        )}
      </div>
      <Button kind="filled" icon={IconPlayerPlayFilled} className="nx-sm-go" onClick={() => hub.go({ at: "launch", track: value ?? undefined })}>Launch simulator</Button>
    </div>
  );
}
