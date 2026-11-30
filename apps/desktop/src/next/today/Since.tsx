import type { ReactNode } from "react";
import { Face, cx } from "../kit";

export interface SinceCard {
  id: string;
  picture: ReactNode;
  text: string;
  quiet?: boolean;
  person: string | null;
  fact: string;
  describe: string;
  open: () => void;
  menu: (e: React.MouseEvent) => void;
}

export function Since({ title, command, cards, empty, columns }: { title: string; columns: number; command?: ReactNode; cards: readonly SinceCard[]; empty: ReactNode }) {
  return (
    <section className="nx-td-since" data-pane tabIndex={-1} aria-label={title}>
      <div className="nx-td-h">
        <h2 className="nx-h-pane">{title}</h2>
        {command}
      </div>
      {cards.length === 0 ? (
        <div className="nx-q">{empty}</div>
      ) : (
        <div className="nx-td-cards" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {cards.map((c) => (
            <button key={c.id} type="button" className="nx-td-card" aria-label={c.describe} onClick={c.open} onContextMenu={c.menu}>
              <span className="nx-td-cp">{c.picture}</span>
              <span className={cx("nx-td-ct", c.quiet && "nx-q")}>{c.text}</span>
              <span className="nx-td-cw">
                {c.person && <Face name={c.person} size={18} />}
                <span className="nx-cut">{c.fact}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
