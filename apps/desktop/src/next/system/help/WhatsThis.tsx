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
            {e.rows.map((r) => (
              <div key={r.label} className={r.why ? "nx-wt-off" : undefined}>
                <dt className="nx-b5">{r.label}{r.sub ? <span className="nx-q"> , a list</span> : null}{r.checked ? <span className="nx-q">, on</span> : null}</dt>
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

/** The anchor of a menu's answer: where the menu was. */
const anchorOf = (c: MenuHelpContext): FloatAt => (c.at instanceof Element ? (c.at.isConnected ? c.at : { x: innerWidth / 2, y: innerHeight / 3 }) : c.at);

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
    return () => openPopover(anchorOf(c), () => <MenuAnswer e={e} onMore={(t) => more.current(t)} />, { label: "What's this?", width: 380, align: "start" });
  }), []);

  const on = useWhatsThis();
  useEffect(() => {
    if (!on) return;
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
    const mine = (t: EventTarget | null) => t instanceof Element && !!t.closest(".nx-wt-bar");
    const candidate = (t: Element) => t.closest("[data-help], [data-mark], button, a[href], [role=menuitem], [role=tab], [role=option], [role=switch], [role=checkbox]") ?? t.closest("[data-scene], .nx-side, .nx-tbar");
    const over = (e: PointerEvent) => {
      if (mine(e.target) || !(e.target instanceof Element)) return light(null);
      light(candidate(e.target));
    };
    const press = (e: Event) => {
      if (mine(e.target) || !(e.target instanceof Element)) return;
      // Nothing pressed in this mode acts.
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.type !== "click") return;
      const m = e as MouseEvent;
      const p = pointedAt(e.target, activeRef.current as HelpModule);
      light(null);
      setWhatsThis(false);
      // After this press is over: the float layer closes on presses it sees.
      setTimeout(() => openPopover(p.anchor.isConnected ? p.anchor : { x: m.clientX, y: m.clientY }, () => <PointAnswer p={p} onMore={(t) => more.current(t)} />, { label: "What's this?", width: 360, align: "start" }), 0);
    };
    const kinds = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "contextmenu", "auxclick"] as const;
    for (const k of kinds) window.addEventListener(k, press, true);
    window.addEventListener("pointerover", over, true);
    return () => {
      for (const k of kinds) window.removeEventListener(k, press, true);
      window.removeEventListener("pointerover", over, true);
      light(null);
      delete document.documentElement.dataset.whatsthis;
      pop();
    };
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

