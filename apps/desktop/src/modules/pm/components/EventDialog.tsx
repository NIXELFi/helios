"use client";

import type { CalendarEvent, EventRecurrence, Subteam } from "@helios/pm-ui";
import { EVENT_RECURRENCES } from "@helios/pm-ui";
import { IconTrash, IconX } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { FloatingWindow } from "@pm/components/ui/FloatingWindow";
import { askBefore } from "@pm/lib/ask";
import { MAX_PLAUSIBLE_YEAR, MIN_PLAUSIBLE_YEAR, isPlausibleIsoDate } from "@pm/lib/plausibleDate";

import { tc } from "@helios/ui";

const YEAR_ERROR = `Enter a year between ${MIN_PLAUSIBLE_YEAR} and ${MAX_PLAUSIBLE_YEAR}`;
const inputClass =
  "rounded border border-helios-line bg-helios-base px-2.5 py-1.5 text-sm text-helios-text " +
  "placeholder:text-helios-dim focus:border-asu-gold focus:outline-none";

const RECURRENCE_LABEL: Record<EventRecurrence, string> = {
  none: "Does not repeat",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
};

export interface EventDialogProps {
  open: boolean;
  onClose: () => void;
  onSave: (event: CalendarEvent) => void;
  onDelete?: (event: CalendarEvent) => void;
  projectId: string;
  subteams: ReadonlyArray<Subteam>;
  event?: CalendarEvent | null;
  defaultDate?: string | null;
}

export function EventDialog({
  open,
  onClose,
  onSave,
  onDelete,
  projectId,
  subteams,
  event = null,
  defaultDate = null,
}: EventDialogProps) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [allSubteams, setAllSubteams] = useState(false);
  const [subteamIds, setSubteamIds] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [description, setDescription] = useState("");
  const [recurrence, setRecurrence] = useState<EventRecurrence>("none");
  const [recurrenceEnd, setRecurrenceEnd] = useState("");

  // Initialise on open (edit vs create).
  useEffect(() => {
    if (!open) return;
    setTitle(event?.title ?? "");
    setDate(event?.date ?? defaultDate ?? "");
    setAllSubteams(event?.all_subteams ?? false);
    setSubteamIds(event ? [...event.subteam_ids] : []);
    setTags(event ? [...event.type_tags] : []);
    setTagDraft("");
    setDescription(event?.description ?? "");
    setRecurrence(event?.recurrence ?? "none");
    setRecurrenceEnd(event?.recurrence_end ?? "");
  }, [open, event, defaultDate]);

  function toggleSubteam(id: string) {
    setSubteamIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function addTag() {
    const t = tagDraft.trim();
    if (t && !tags.includes(t)) setTags((prev) => [...prev, t]);
    setTagDraft("");
  }

  function removeTag(t: string) {
    setTags((prev) => prev.filter((x) => x !== t));
  }

  // A date input can hold a partial year (0202-...) at save time; an event
  // there would recur from year 202 and every calendar walk would pay for it.
  const dateError = date !== "" && !isPlausibleIsoDate(date) ? YEAR_ERROR : null;
  const endError =
    recurrence === "none" || recurrenceEnd === ""
      ? null
      : !isPlausibleIsoDate(recurrenceEnd)
        ? YEAR_ERROR
        : recurrenceEnd < date
          ? "Ends before the start date"
          : null;

  const canSave = title.trim().length > 0 && date !== "" && !dateError && !endError;

  function handleSave() {
    if (!canSave) return;
    onSave({
      id: event?.id ?? crypto.randomUUID(),
      project_id: projectId,
      title: title.trim(),
      date,
      all_subteams: allSubteams,
      subteam_ids: allSubteams ? [] : subteamIds,
      type_tags: tags,
      description: description.trim() === "" ? null : description.trim(),
      recurrence,
      recurrence_end: recurrence === "none" || recurrenceEnd === "" ? null : recurrenceEnd,
    });
    onClose();
  }

  return (
    <FloatingWindow
      open={open}
      title={event ? "Edit event" : "New event"}
      onClose={onClose}
      initialWidth={480}
      initialHeight={560}
      footer={
        <div className="flex w-full items-center justify-between">
          <div>
            {event && onDelete ? (
              <button
                type="button"
                onClick={async () => {
                  if (
                    event &&
                    (await askBefore(`Delete event "${event.title}"? This cannot be undone.`))
                  ) {
                    onDelete(event);
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-helios-line bg-transparent px-2.5 py-1.5 text-sm font-normal text-helios-dim hover:border-red-400/40 hover:bg-helios-base hover:text-red-400"
              >
                <IconTrash size={14} strokeWidth={1.5} />
                Delete
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-helios-line bg-transparent px-3 py-1.5 text-sm font-normal text-helios-dim hover:bg-helios-base hover:text-helios-text"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSave}
              className="rounded bg-asu-gold px-3 py-1.5 text-sm font-medium text-black hover:bg-asu-gold/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Save event
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4 p-5">
        <Field label="Title">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Event name…"
            className={inputClass}
            autoFocus
          />
        </Field>

        <Field label={recurrence === "none" ? "Date" : "Start date"}>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={inputClass}
          />
          {dateError ? <span className="text-xs text-red-400">{dateError}</span> : null}
        </Field>

        <div className="flex gap-3">
          <Field label="Repeats">
            <select
              value={recurrence}
              onChange={(e) => setRecurrence(e.target.value as EventRecurrence)}
              className={inputClass}
            >
              {EVENT_RECURRENCES.map((r) => (
                <option key={r} value={r}>
                  {RECURRENCE_LABEL[r]}
                </option>
              ))}
            </select>
          </Field>
          {recurrence !== "none" ? (
            <Field label="Ends (optional)">
              <input
                type="date"
                value={recurrenceEnd}
                min={date || undefined}
                onChange={(e) => setRecurrenceEnd(e.target.value)}
                className={inputClass}
              />
              {endError ? <span className="text-xs text-red-400">{endError}</span> : null}
            </Field>
          ) : null}
        </div>

        <Field label="Subteams">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAllSubteams((v) => !v)}
              className={
                "rounded-full border px-2 py-0.5 text-[11px] font-normal transition-colors " +
                (allSubteams
                  ? "border-asu-gold/60 bg-asu-gold/10 text-asu-gold"
                  : "border-helios-line bg-transparent text-helios-dim hover:text-helios-text")
              }
            >
              All subteams
            </button>
            {subteams.map((s) => {
              const active = !allSubteams && subteamIds.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={allSubteams}
                  onClick={() => toggleSubteam(s.id)}
                  className={
                    "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-normal transition-colors disabled:opacity-40 " +
                    (active
                      ? "border-helios-text/40 bg-helios-base text-helios-text"
                      : "border-helios-line bg-transparent text-helios-dim hover:text-helios-text")
                  }
                >
                  <span
                    aria-hidden
                    className="size-2 rounded-full"
                    style={{ backgroundColor: s.color ?? tc("dim") }}
                  />
                  {s.code}
                </button>
              );
            })}
          </div>
        </Field>

        <Field label="Type tags">
          <div className="flex flex-col gap-2">
            <input
              type="text"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addTag();
                }
              }}
              onBlur={addTag}
              placeholder="Type a tag, press Enter…"
              className={inputClass}
            />
            {tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded-full border border-helios-line bg-helios-base px-2 py-0.5 text-[11px] text-helios-text"
                  >
                    {t}
                    <button
                      type="button"
                      onClick={() => removeTag(t)}
                      aria-label={`Remove ${t}`}
                      className="text-helios-dim hover:text-helios-text"
                    >
                      <IconX size={11} strokeWidth={1.5} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </Field>

        <Field label="Description">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            placeholder="Optional details…"
            className={inputClass + " resize-none"}
          />
        </Field>
      </div>
    </FloatingWindow>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[10px] font-medium uppercase tracking-widest text-helios-dim">
        {label}
      </span>
      {children}
    </label>
  );
}
