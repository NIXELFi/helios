import type { CursorEmitter, ViewStateEmitter } from "@helios/lib";
import type { ChannelStore } from "@helios/store";
import { loadViewStateFor, saveViewStateFor } from "../app-state";

const guard = (f: () => void) => {
  try {
    f();
  } catch (e) {
    console.warn("Logs: could not save the view", e);
  }
};

export interface BindOptions {
  /** Where the cursor goes in a run that was never looked at. */
  start?: number;
  /** Classic (v6.7.2): whatever the run has no saved value for stays as the run before it had it. */
  carry?: boolean;
}

/**
 * Put a run's cursor, zoom and markers on screen exactly as it left them,
 * which includes none, and keep saving them under its id until released.
 * Nothing of the run before it stays, not even its zoom history.
 */
export function bindViewState(id: string, store: ChannelStore, cursor: CursorEmitter, view: ViewStateEmitter, { start, carry }: BindOptions = {}): () => void {
  const ext = store.extentUs();
  const clampTo = (v: number) => Math.round(Math.max(ext.startUs, Math.min(ext.endUs, v)));
  const snap = loadViewStateFor(id);
  const z = snap?.zoomRange;
  const zoom = z
    ? { startUs: Math.round(Math.max(ext.startUs, z.startUs)), endUs: Math.round(Math.min(ext.endUs, z.endUs)) }
    : null;
  if (carry) {
    if (snap) cursor.emit(clampTo(snap.cursorUs));
    // Through setZoom: the zoom of the run before it is one step back.
    if (zoom && zoom.endUs > zoom.startUs) view.setZoom(zoom);
    if (snap?.datums?.length) {
      view.clearDatums();
      for (const d of snap.datums) if (d >= ext.startUs && d <= ext.endUs) view.addDatum(d);
    }
  } else {
    view.replace({
      zoomRange: zoom && zoom.endUs > zoom.startUs ? zoom : null,
      datums: [...new Set((snap?.datums ?? []).filter((d) => d >= ext.startUs && d <= ext.endUs))].sort((a, b) => a - b),
    });
    cursor.emit(clampTo(snap?.cursorUs ?? start ?? ext.startUs));
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending = false;
  const write = () => {
    const vs = view.get();
    guard(() => saveViewStateFor(id, { cursorUs: cursor.get(), zoomRange: vs.zoomRange, datums: vs.datums.length > 0 ? vs.datums.slice() : undefined }));
    pending = false;
  };
  const schedule = () => {
    pending = true;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(write, 500);
  };
  const offCursor = cursor.subscribe(schedule);
  const offView = view.subscribe(schedule);
  return () => {
    offCursor();
    offView();
    if (timer !== null) clearTimeout(timer);
    if (pending) write();
  };
}
