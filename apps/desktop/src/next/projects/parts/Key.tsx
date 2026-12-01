import type { ReactNode } from "react";
import type { TaskBorderProperty, TaskColorProperty } from "@helios/pm-ui";
import { TASK_COLOR_PROPERTY_LABEL, TASK_PRIORITIES, TASK_STATUSES } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { PRIORITY_WORD, STATUS_WORD } from "@pm/lib/labels";
import { subteamColor } from "../../kit";
import { KeyGroup, KeyRow } from "./Bar";
import { PRIORITY_TONE, STATUS_TONE } from "./tint";

/** A swatch drawn the way the mark is: a tint for what fills it, a line for what outlines it. */
const Sw = ({ tone, as }: { tone: string; as: "fill" | "edge" }) => <i className={as === "fill" ? "nx-pj-swf" : "nx-pj-swe"} style={{ "--tone": tone } as React.CSSProperties} />;

/** What the colours of a property mean, for the Key of any view that colours by one. */
export function PropKey({ role, prop, as }: { role: string; prop: TaskColorProperty | TaskBorderProperty; as: "fill" | "edge" }): ReactNode {
  const subteams = usePmStore((s) => s.subteams);
  if (prop === "none") return null;
  const title = `${role}, by ${TASK_COLOR_PROPERTY_LABEL[prop].toLowerCase()}`;
  if (prop === "owner") return <KeyGroup title={title}><li className="nx-pj-keynote">Each person has the colour of their face.</li></KeyGroup>;
  return (
    <KeyGroup title={title}>
      {prop === "status" && TASK_STATUSES.map((s) => <KeyRow key={s} swatch={<Sw tone={STATUS_TONE[s]} as={as} />}>{STATUS_WORD[s]}</KeyRow>)}
      {prop === "priority" && TASK_PRIORITIES.map((p) => <KeyRow key={p} swatch={<Sw tone={PRIORITY_TONE[p]} as={as} />}>{PRIORITY_WORD[p]}</KeyRow>)}
      {prop === "subteam" && subteams.map((s) => <KeyRow key={s.id} swatch={<Sw tone={subteamColor(s.code, "solid")} as={as} />}>{s.name}</KeyRow>)}
    </KeyGroup>
  );
}

/** `Fill by status`, `No outline`: the words on the bar for a colour choice. */
export const fillWord = (p: TaskColorProperty): string => `Fill by ${TASK_COLOR_PROPERTY_LABEL[p].toLowerCase()}`;
export const outlineWord = (p: TaskBorderProperty): string => (p === "none" ? "No outline" : `Outline by ${TASK_COLOR_PROPERTY_LABEL[p].toLowerCase()}`);
