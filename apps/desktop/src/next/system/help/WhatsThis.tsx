import { useEffect, useRef, type ReactNode } from "react";
import { IconHelp } from "@tabler/icons-react";
import { Command, Icon, Mark, NxScope, closeFloat, openPopover, pushLayer, setMenuHelp, type FloatAt, type MenuHelpContext } from "../../kit";
import { useShell } from "../../shell";
import "./help.css";
import { Keys } from "../Panel";
import { Text } from "./Blocks";
import type { HelpModule, MarkHelp } from "./model";
import { MODULE_WORD } from "./model";
import { marksIn, moduleOf, pointedAt, setWhatsThis, useWhatsThis, type Pointed } from "./mode";
import { ACTIONS, THINGS, TOPICS, explainAction, explainMenu, hasSomething, markHelp, topicForModule, topicOf, type MenuExplained } from "./registry";

type More = (topic: string) => void;

function Marks({ marks }: { marks: readonly { help: MarkHelp; title: string }[] }) {
  if (!marks.length) return null;
  return (
    <ul className="nx-wt-marks" aria-label="Its marks">
      {marks.map(({ help, title }) => (
        <li key={help.name}>
          <span className="nx-sys-markbox nx-wt-markbox"><Mark name={help.name} title={title} /></span>
          <span><b className="nx-b6">{title}</b> <span className="nx-q">{help.text === title ? "" : help.text}</span></span>
        </li>
      ))}
    </ul>
  );
}

function Shell({ title, children, topic, onMore }: { title: string; children: ReactNode; topic?: { id: string; title: string }; onMore: More }) {
  return (
    <div className="nx-wt" data-t="whats-this-answer">
      <p className="nx-wt-kicker nx-q nx-s12"><Icon as={IconHelp} size={13} /> What's this?</p>
      <h3 className="nx-b6 nx-wt-title">{title}</h3>
      {children}
      {topic && (
        <div className="nx-wt-foot">
          <Command data-autofocus="" onClick={() => onMore(topic.id)}>More in Help: {topic.title}</Command>
        </div>
      )}
    </div>
  );
}

/** A menu, explained: the thing it is about, its marks, every item and why one is dimmed. */
export function MenuAnswer({ e, onMore }: { e: MenuExplained; onMore: More }) {
  const title = e.thing?.title ?? `This menu, in ${MODULE_WORD[e.module]}`;
  return (
    <Shell title={title} topic={e.topic} onMore={onMore}>
      {e.thing && <p className="nx-wt-text"><Text text={e.thing.text} /></p>}
      <Marks marks={e.marks} />
      {e.rows.length > 0 && (
        <>
          <h4 className="nx-wt-h nx-q nx-s12">In this menu</h4>
          <dl className="nx-wt-items">
            {e.rows.map((r, i) => (
              <div key={`${i}:${r.label}`} className={r.why ? "nx-wt-off" : undefined}>
                <dt className="nx-b5">{r.label}{r.sub ? <span className="nx-q">, a list</span> : null}{r.checked ? <span className="nx-q">, one is on</span> : null}</dt>
                <dd>
                  {r.text && <Text text={r.text} />}
                  {r.why && <span className="nx-wt-why">Dimmed now: {r.why.replace(/\.?$/, ".")}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {e.choices.length > 0 && <p className="nx-q nx-s12 nx-wt-choices">{e.rows.length ? "The rest are choices" : "Choices"}: {e.choices.slice(0, 8).join(", ")}{e.choices.length > 8 ? ", and more" : ""}.</p>}
    </Shell>
  );
}

/** One thing on screen, explained. */
export function PointAnswer({ p, onMore }: { p: Pointed; onMore: More }) {
  const thing = p.helpId ? THINGS.find((t) => t.id === p.helpId) : undefined;
  const byId = p.helpId ? ACTIONS.find((a) => a.id === p.helpId) : undefined;
  const page = p.helpId ? TOPICS.find((t) => t.id === p.helpId) : undefined;
  const action = byId ?? (p.label ? explainAction(p.module, p.label) : null);
  const marks = p.marks.map((m) => ({ m, h: markHelp(m.name) })).filter((x): x is { m: { name: string; title: string }; h: MarkHelp } => !!x.h);
  const fallback = topicForModule(p.module) ?? topicOf("start")!;
  if (thing || page) {
    const t = topicOf(thing?.topic) ?? page ?? fallback;
    return (
      <Shell title={thing?.title ?? page!.title} topic={t} onMore={onMore}>
        <p className="nx-wt-text"><Text text={thing?.text ?? page!.summary} /></p>
        <Marks marks={marks.map(({ m, h }) => ({ help: h, title: m.title || h.title }))} />
      </Shell>
    );
  }
  if (action) {
    return (
      <Shell title={p.label ?? "This button"} topic={topicOf(action.topic) ?? fallback} onMore={onMore}>
        <p className="nx-wt-text"><Text text={action.text} /></p>
        {p.why && <p className="nx-wt-why">Dimmed now: {p.why.replace(/\.?$/, ".")}</p>}
      </Shell>
    );
  }
  if (marks.length) {
    const first = marks[0]!;
    return (
      <Shell title={first.m.title || first.h.title} topic={topicOf(first.h.topic) ?? fallback} onMore={onMore}>
        <Marks marks={marks.map(({ m, h }) => ({ help: h, title: m.title || h.title }))} />
      </Shell>
    );
  }
  return (
    <Shell title={p.label ?? MODULE_WORD[p.module]} topic={fallback} onMore={onMore}>
      {p.why && <p className="nx-wt-why">Dimmed now: {p.why.replace(/\.?$/, ".")}</p>}
      <p className="nx-wt-text"><Text text={fallback.summary} /></p>
      <p className="nx-q nx-s12">Right-click it for what you can do with it. Its menu ends in What's this? too.</p>
    </Shell>
  );
}

/**
 * The anchor of a menu's answer: where the menu was. Taken when the menu opens:
 * a menu inside a popover loses its button when the popover closes.
 */
export function anchorOf(c: MenuHelpContext): () => FloatAt {
  if (!(c.at instanceof Element)) {
    const at = c.at;
    return () => at;
  }
  const el = c.at;
  const r = el.getBoundingClientRect();
  const point = { x: r.left, y: r.bottom };
  return () => (el.isConnected ? el : point);
}

/** Keys that still work while the pointer asks: leaving, moving the focus. */
const PASS = new Set(["Escape", "Tab", "Shift+Tab", "Shift+F1"]);
/** Presses that would act. Every one is swallowed while the mode is on. */
export const BLOCKED = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "contextmenu", "auxclick", "dragstart", "drop", "touchstart"] as const;
/** After an answer, the rest of a double click must not open what was asked about. */
export const AFTERMATH_MS = 400;

const mine = (t: EventTarget | null) => t instanceof Element && !!t.closest(".nx-wt-bar");
const answerOf = (t: EventTarget | null) => t instanceof Element && !!t.closest("[data-t=whats-this-answer]");
const candidate = (t: Element) => t.closest("[data-help], [data-mark], button, a[href], [role=menuitem], [role=tab], [role=option], [role=switch], [role=checkbox], [role=row]") ?? t.closest("[data-scene], .nx-side, .nx-tbar");

/**
 * The mode itself, with no React: every press and every key that would act is
 * swallowed; a press or Enter explains what it was on. Returns the way out.
 */
export function runMode(o: { active: () => HelpModule; answer: (p: Pointed, at: FloatAt) => void }): () => void {
  document.documentElement.dataset.whatsthis = "";
  closeFloat(false);
  const pop = pushLayer("popover", () => setWhatsThis(false));
  let lit: Element | null = null;
  const light = (el: Element | null) => {
    if (lit === el) return;
    lit?.removeAttribute("data-wt-lit");
    lit = el;
    lit?.setAttribute("data-wt-lit", "");
  };
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };
  const explain = (el: Element, at: FloatAt) => {
    const p = pointedAt(el, o.active());
    light(null);
    setWhatsThis(false);
    aftermath();
    // After this press is over: the float layer closes on presses it sees.
    setTimeout(() => o.answer(p, p.anchor.isConnected ? p.anchor : at), 0);
  };
  const press = (e: Event) => {
    if (mine(e.target)) return;
    swallow(e);
    // Explained on the press itself: a disabled button never gets a click.
    if (e.type !== "pointerdown") return;
    const m = e as PointerEvent;
    const under = document.elementFromPoint?.(m.clientX, m.clientY) ?? (e.target instanceof Element ? e.target : null);
    const el = under && !mine(under) ? under : e.target instanceof Element ? e.target : null;
    if (el) explain(el, { x: m.clientX, y: m.clientY });
  };
  const key = (e: KeyboardEvent) => {
    if (mine(e.target)) return;
    const chord = `${e.shiftKey ? "Shift+" : ""}${e.key}`;
    if (e.key === "Escape") {
      swallow(e);
      setWhatsThis(false);
      return;
    }
    // Window keys (Alt+F4, Alt+Tab, the Windows key) belong to the system.
    if (PASS.has(chord) || e.altKey || e.metaKey) return;
    swallow(e);
    if (e.type === "keydown" && (e.key === "Enter" || e.key === " ")) {
      const f = document.activeElement;
      const row = f?.getAttribute("aria-activedescendant");
      const el = (row && document.getElementById(row)) || f;
      if (el && el !== document.body) {
        const r = el.getBoundingClientRect();
        explain(el, { x: r.left, y: r.bottom });
      }
    }
  };
  const over = (e: PointerEvent) => {
    if (mine(e.target) || !(e.target instanceof Element)) return light(null);
    light(candidate(e.target));
  };
  for (const k of BLOCKED) window.addEventListener(k, press, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("keyup", key, true);
  window.addEventListener("pointerover", over, true);
  return () => {
    for (const k of BLOCKED) window.removeEventListener(k, press, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("keyup", key, true);
    window.removeEventListener("pointerover", over, true);
    light(null);
    delete document.documentElement.dataset.whatsthis;
    pop();
  };
}

/** For a moment after an answer, the rest of the press (and a second click) is swallowed. Not inside the answer. */
function aftermath(): void {
  const kinds = ["pointerup", "mouseup", "click", "dblclick", "pointerdown", "mousedown", "auxclick", "contextmenu"] as const;
  const eat = (e: Event) => {
    if (answerOf(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };
  for (const k of kinds) window.addEventListener(k, eat, true);
  setTimeout(() => {
    for (const k of kinds) window.removeEventListener(k, eat, true);
  }, AFTERMATH_MS);
}

/**
 * Gives every menu its "What's this?", and runs the mode Shift F1 starts.
 * Reads the page, never acts on it. Loaded by HelpHost once Helios is up.
 */
export default function WhatsThisEngine({ active }: { active: string }) {
  const { openHelp } = useShell();
  const more = useRef<More>(() => {});
  more.current = (topic) => {
    closeFloat(false);
    setWhatsThis(false);
    openHelp(topic);
  };
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => setMenuHelp((c) => {
    const from = c.mark ?? c.target;
    const module = moduleOf(c.target ?? (c.at instanceof Element ? c.at : null), activeRef.current as HelpModule);
    const e = explainMenu(module, c.items, { helpId: from?.closest?.("[data-help]")?.getAttribute("data-help") ?? null, marks: marksIn(c.mark) });
    if (!hasSomething(e)) return null;
    const at = anchorOf(c);
    return () => openPopover(at(), () => <MenuAnswer e={e} onMore={(t) => more.current(t)} />, { label: "What's this?", width: 380, align: "start" });
  }), []);

  const on = useWhatsThis();
  useEffect(() => {
    if (!on) return;
    return runMode({
      active: () => activeRef.current as HelpModule,
      answer: (p, at) => openPopover(at, () => <PointAnswer p={p} onMore={(t) => more.current(t)} />, { label: "What's this?", width: 360, align: "start" }),
    });
  }, [on]);

  if (!on) return null;
  return (
    <NxScope>
      <div className="nx-wt-bar" role="status">
        <Icon as={IconHelp} size={16} />
        <span>Press anything to learn what it is.</span>
        <span className="nx-q"><Keys text="Esc" /> stops</span>
        <Command onClick={() => setWhatsThis(false)}>Stop</Command>
      </div>
    </NxScope>
  );
}

