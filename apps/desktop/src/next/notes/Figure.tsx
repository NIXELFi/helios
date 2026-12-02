import { useEffect } from "react";
import { IconDiamond } from "@tabler/icons-react";
import type { KbNote } from "../../modules/amethyst/types";
import type { Attachments } from "../../modules/amethyst/data/useAttachments";
import { embedNames } from "../../modules/amethyst/data/parse";
import { Icon, SubteamGlyph } from "../kit";
import { teamCode } from "../system/teams";
import { teamOf } from "./words";

/** The first figure a note shows, when the folder has it. */
export function useFirstFigure(note: KbNote | null, att: Attachments, on = true): string | null {
  const name = note ? (embedNames(note.body)[0] ?? null) : null;
  useEffect(() => {
    if (on && name) att.ensure([name]);
  }, [on, name, att]);
  return name ? att.resolve(name) : null;
}

/** A note as a picture: its figure, or its subteam's glyph on a tile. */
export function NotePicture({ note, att }: { note: KbNote; att: Attachments }) {
  const url = useFirstFigure(note, att);
  const code = teamCode(teamOf(note));
  return (
    <span className="nx-pic nx-nt-pic">
      {url ? <img src={url} alt="" draggable={false} decoding="async" loading="lazy" /> : <span className="nx-nt-tile">{code ? <SubteamGlyph code={code} size={24} /> : <Icon as={IconDiamond} size={22} />}</span>}
    </span>
  );
}

/** The mark a note has in lists. */
export function NoteGlyph({ note }: { note: KbNote }) {
  const code = teamCode(teamOf(note));
  return code ? <SubteamGlyph code={code} /> : <Icon as={IconDiamond} />;
}
