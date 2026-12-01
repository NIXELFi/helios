import { useState, type ReactNode } from "react";
import { IconSelector } from "@tabler/icons-react";
import { Checkbox, Command, Icon, cx, openMenu, openPopover, type MenuItem } from "../../kit";

/**
 * The one bar under the toolbar, the same in every view: what is shown on the
 * left (each a word that opens its choices, as in Agora's All parts), what the
 * view says and its few tools on the right. It wraps; it never scrolls. It is not a
 * pane of its own (Agora's is not either): the keyboard lands on the work under it.
 */
export function Bar({ label, children, right, testId }: { label: string; children?: ReactNode; right?: ReactNode; testId?: string }) {
  return (
    <div className="nx-pj-fb" role="group" aria-label={label} data-t={testId}>
      {children}
      {right && <span className="nx-pj-fbr">{right}</span>}
    </div>
  );
}

const Word = ({ name, value, on, testId, onOpen }: { name: string; value: string; on: boolean; testId?: string; onOpen: (el: HTMLElement) => void }) => (
  <button type="button" className={cx("nx-cmd nx-pj-fc", on && "nx-on")} aria-haspopup="true" aria-label={`${name}, ${value}`} data-tip={name} data-t={testId} onClick={(e) => onOpen(e.currentTarget)}>
    <span className="nx-cut">{value}</span>
    <Icon as={IconSelector} size={12} />
  </button>
);

/** One choice out of a few: the value is the label, a press opens the menu. `on` when it is not at rest. */
export function Pick({ name, value, on = false, items, testId }: { name: string; value: string; on?: boolean; items: () => MenuItem[]; testId?: string }) {
  return <Word name={name} value={value} on={on} testId={testId} onOpen={(el) => openMenu(el, items(), { label: name })} />;
}

export interface Tick {
  id: string;
  label: string;
  lead?: ReactNode;
  /** A count, quiet, at the end of the row. */
  n?: number;
}

/** Several at once: a list of ticks that stays open while they are set. `none` puts all of them back. */
export function PickMany({ name, value, on, list, testId, width = 248 }: { name: string; value: string; on: boolean; list: () => ReactNode; testId?: string; width?: number }) {
  return <Word name={name} value={value} on={on} testId={testId} onOpen={(el) => openPopover(el, () => list(), { label: name, width, align: "start" })} />;
}

export function Ticks({ name, none, ticks, picked, onToggle, onNone, foot }: { name: string; none: string; ticks: readonly Tick[]; picked: readonly string[]; onToggle: (id: string) => void; onNone: () => void; foot?: ReactNode }) {
  return (
    <div className="nx-pj-ticks" role="group" aria-label={name}>
      <div className="nx-pj-tickhead">
        <span className="nx-b6">{name}</span>
        {picked.length > 0 && <Command onClick={onNone}>{none}</Command>}
      </div>
      <div className="nx-pj-ticklist nx-scroll">
        {ticks.map((t) => (
          <Checkbox key={t.id} checked={picked.includes(t.id)} onChange={() => onToggle(t.id)}>
            <span className="nx-pj-tick">
              {t.lead}
              <span className="nx-cut">{t.label}</span>
              {t.n !== undefined && <span className="nx-q nx-num">{t.n}</span>}
            </span>
          </Checkbox>
        ))}
      </div>
      {foot}
    </div>
  );
}

/** Ticks over a filter that lives in a view and not in the store: it reads again after every press. */
export function LiveTicks({ get, onToggle, onNone, ...p }: { name: string; none: string; ticks: readonly Tick[]; get: () => readonly string[]; onToggle: (id: string) => void; onNone: () => void; foot?: ReactNode }) {
  const [, bump] = useState(0);
  const again = (fn: () => void) => { fn(); setTimeout(() => bump((n) => n + 1), 0); };
  return <Ticks {...p} picked={get()} onToggle={(id) => again(() => onToggle(id))} onNone={() => again(onNone)} />;
}

/** `Blocked`, `2 statuses`, or the word for none. */
export const manyWord = (picked: readonly string[], none: string, one: (id: string) => string, many: string): string => (picked.length === 0 ? none : picked.length === 1 ? one(picked[0]!) : `${picked.length} ${many}`);

/** The legend of a view, in one place: a quiet word at the end of the bar that opens it. */
export function KeyButton({ children, width = 300 }: { children: () => ReactNode; width?: number }) {
  return <Command aria-haspopup="true" testId="key" onClick={(e) => openPopover(e.currentTarget, () => <div className="nx-pj-keypop">{children()}</div>, { label: "Key", width })}>Key</Command>;
}

/** A row of the key: a swatch and what it means. */
export const KeyRow = ({ swatch, children }: { swatch: ReactNode; children: ReactNode }) => (
  <li className="nx-pj-keyrow"><span className="nx-pj-keysw" aria-hidden>{swatch}</span><span>{children}</span></li>
);
export const KeyGroup = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="nx-pj-keygrp"><h3 className="nx-q nx-s12">{title}</h3><ul>{children}</ul></section>
);
