import { useEffect, useMemo, useState } from "react";
import { IconDiamond } from "@tabler/icons-react";
import { buildIndex, makeSnippet, searchIndex } from "../../modules/amethyst/data/searchIndex";
import { useKbVault } from "../../modules/amethyst/data/useVault";
import { useVaultRoot } from "../../modules/amethyst/data/useVaultRoot";
import { Icon, SubteamGlyph } from "../kit";
import { useSearchSource, useShell } from "../shell";
import { teamCode } from "../system/teams";
import { publishNotes } from "./store";
import "./notes.css";
import { factOf, plainBody } from "./words";

/** Reads the folder, keeps it read while it changes, and answers Search. */
export default function Engine({ onScreen }: { onScreen: boolean }) {
  const { root, pick, clear } = useVaultRoot();
  const { vault, loading, error, reload } = useKbVault(root, onScreen);
  const { open } = useShell();
  // While another folder is being read, the old one is not this one.
  const mine = vault && vault.root === root ? vault : null;
  const index = useMemo(() => (mine ? buildIndex(mine.notes) : null), [mine]);
  const [readAt, setReadAt] = useState<Date | null>(null);
  useEffect(() => {
    if (mine) setReadAt(new Date());
  }, [mine]);
  useEffect(() => {
    publishNotes({ root, vault: mine, index, loading: root !== null && (loading || (!mine && !error)), error, readAt: mine ? readAt : null, reload, pick, clear });
  }, [root, mine, index, loading, error, readAt, reload, pick, clear]);

  useSearchSource(
    mine && index
      ? {
          id: "notes",
          label: "Notes",
          search: (q) =>
            searchIndex(index, mine.resolve, q, 8).map((h, i) => {
              const n = h.note;
              const code = teamCode(typeof n.frontmatter.subteam === "string" ? n.frontmatter.subteam : null);
              const title = n.title.toLowerCase().includes(q.trim().toLowerCase());
              return {
                id: n.id,
                kind: "note",
                title: n.title,
                fact: factOf(n) || "Note",
                picture: code ? <SubteamGlyph code={code} /> : <Icon as={IconDiamond} />,
                preview: () => (
                  <div className="nx-nt-hit">
                    <div className="nx-h-obj">{n.title}</div>
                    <div className="nx-q">{factOf(n)}</div>
                    <p>{makeSnippet(plainBody(n.body), q).map((s, j) => (s.hit ? <mark key={j}>{s.text}</mark> : s.text))}</p>
                  </div>
                ),
                open: () => open("amethyst", { note: n.id, find: title ? undefined : q.trim() }),
                score: (title ? 130 : 34) - i * 2,
              };
            }),
        }
      : null,
  );
  return null;
}
