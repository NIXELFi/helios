import { isOwnDrag } from "../modules/vault/data/drag-out";

/**
 * With dragDropEnabled:false, the webview's default action for an unhandled drop (a
 * dragged link, text, image, or OS file released over no drop target) is a FULL-DOCUMENT
 * NAVIGATION, which re-bootstraps the app and reads as a crash. preventDefault-ing
 * dragover/drop at the window cancels that default for every stray drag, app-wide. Real
 * drop targets handle their events on the elements themselves, which run BEFORE these
 * bubble-phase listeners.
 *
 * A drag of the vault's own files that nothing has taken by now is not taken at all: the
 * pointer says so, and its end tells that it went nowhere.
 */
export function guardStrayDrops(): () => void {
  function onDragOver(e: DragEvent) {
    if (!e.defaultPrevented && e.dataTransfer && isOwnDrag(e.dataTransfer)) e.dataTransfer.dropEffect = "none";
    e.preventDefault();
  }
  function onDrop(e: DragEvent) {
    e.preventDefault();
  }
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("drop", onDrop);
  return () => {
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("drop", onDrop);
  };
}
