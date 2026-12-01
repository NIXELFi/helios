"use client";

import type { Subteam } from "@helios/pm-ui";
import { useEffect, useRef, useState } from "react";

export interface RemoveSubteamDialogProps {
  /** The subteam to remove. Null: closed. */
  subteam: Subteam | null;
  /** Where its tasks may go. */
  others: ReadonlyArray<Subteam>;
  onRemove: (subteam: Subteam, fallback: Subteam) => void;
  onClose: () => void;
}

/** Asks which team takes over the tasks that belong only to a removed subteam. */
export function RemoveSubteamDialog({ subteam, others, onRemove, onClose }: RemoveSubteamDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [fallbackId, setFallbackId] = useState("");
  const id = subteam?.id ?? null;
  useEffect(() => setFallbackId(""), [id]);
  const fallback = others.find((x) => x.id === fallbackId) ?? others[0];

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (subteam && !node.open) node.showModal();
    if (!subteam && node.open) node.close();
  }, [subteam]);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.addEventListener("close", onClose);
    return () => node.removeEventListener("close", onClose);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      className="w-full max-w-md rounded-md border border-helios-line bg-helios-panel p-0 text-helios-text backdrop:bg-black/60"
      aria-labelledby="remove-subteam-title"
    >
      <form
        className="flex flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          if (subteam && fallback) onRemove(subteam, fallback);
        }}
      >
        <header className="border-b border-helios-line px-5 py-4">
          <h2 id="remove-subteam-title" className="text-base font-medium">
            Remove {subteam?.name}?
          </h2>
        </header>
        <div className="flex flex-col gap-4 px-5 py-5">
          <p className="text-sm text-helios-dim">
            Any task that belongs only to this subteam moves to the team you pick. No tasks are
            deleted.
          </p>
          <label htmlFor="remove-subteam-fallback" className="flex flex-col gap-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-helios-dim">
              Move its tasks to
            </span>
            <select
              id="remove-subteam-fallback"
              value={fallback?.id ?? ""}
              onChange={(e) => setFallbackId(e.target.value)}
              className="w-full rounded border border-helios-line bg-helios-base px-2.5 py-1.5 text-sm text-helios-text focus:border-asu-gold focus:outline-none"
            >
              {others.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <footer className="flex justify-end gap-2 border-t border-helios-line bg-helios-base/30 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-helios-line bg-transparent px-3 py-1.5 text-sm font-normal text-helios-text hover:bg-helios-base"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded bg-asu-gold px-3 py-1.5 text-sm font-medium text-helios-on-gold hover:bg-asu-gold/90"
          >
            Remove
          </button>
        </footer>
      </form>
    </dialog>
  );
}
