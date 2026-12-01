import { memo } from "react";
import { usePmStore } from "@pm/lib/pmStore";
import { GLYPH_LABELS, PICKABLE_GLYPHS, SubteamIcon, type SubteamGlyph as Glyph } from "@pm/components/SubteamIcon";
import type { Subteam } from "@helios/pm-ui";
import { Command, SubteamGlyph, openPopover, subteamColor } from "../../kit";
import { useUi } from "../state";
import { offlineNow } from "../actions";

/**
 * A subteam's mark. With no icon chosen it is the kit's mark for its code; once somebody
 * picks one (the same `setSubteamIcon` Classic uses) every glyph in Projects draws that one.
 */
export const TeamGlyph = memo(function TeamGlyph({ code, size = 16 }: { code: string | null | undefined; size?: number }) {
  const icon = usePmStore((s) => (code ? (s.subteams.find((x) => x.code === code)?.icon ?? null) : null));
  if (!icon) return <SubteamGlyph code={code} size={size} />;
  return (
    <span className="nx-glyph" style={{ color: subteamColor(code, "glyph") }}>
      <SubteamIcon glyph={icon} code={code} size={size} />
    </span>
  );
});

/** Where the last right click was, so a menu item can open its picker beside it. */
let point = { x: 320, y: 200 };
if (typeof document !== "undefined") document.addEventListener("contextmenu", (e) => { point = { x: e.clientX, y: e.clientY }; }, true);

/** Classic's icon picker, as a popover: the same glyph bank, saved by the same `setSubteamIcon`. */
export function openIconPicker(sub: Subteam): void {
  openPopover(point, (close) => (
    <div className="nx-pj-iconpick" role="group" aria-label={`Icon for ${sub.name}`}>
      <p className="nx-q nx-s12">Icon for {sub.name}</p>
      <div className="nx-pj-icongrid">
        {PICKABLE_GLYPHS.map((g: Glyph) => (
          <button key={g} type="button" className="nx-pj-iconbtn" aria-pressed={sub.icon === g} data-tip={GLYPH_LABELS[g]} aria-label={GLYPH_LABELS[g]} onClick={() => { close(); void save(sub, g); }}>
            <span className="nx-glyph" style={{ color: subteamColor(sub.code, "glyph") }}><SubteamIcon glyph={g} size={20} /></span>
          </button>
        ))}
      </div>
      <Command onClick={() => { close(); void save(sub, null); }}>Reset to automatic</Command>
    </div>
  ), { label: "Subteam icon", width: 256, align: "start" });
}

async function save(sub: Subteam, glyph: Glyph | null): Promise<void> {
  if (offlineNow()) return useUi.getState().say({ text: "The server cannot be reached. Nothing was changed.", tone: "error" });
  const ok = await usePmStore.getState().setSubteamIcon(sub.id, glyph);
  useUi.getState().say(ok ? { text: glyph ? `${sub.name} has a new icon.` : `${sub.name} is back to its automatic icon.` } : { text: `The icon of ${sub.name} was not saved.`, tone: "error" });
}
