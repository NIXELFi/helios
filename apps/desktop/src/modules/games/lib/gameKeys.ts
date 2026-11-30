/**
 * Whether a key press belongs to the game on screen. Games listen on the whole
 * window, so without this a word typed into a dialog played the hand under it.
 */
export function ignoreGameKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing) return true;
  // A chord is a command (Cmd S is not Stand).
  if (e.metaKey || e.ctrlKey || e.altKey) return true;
  const t = e.target as HTMLElement | null;
  if (t && typeof t.closest === "function") {
    if (t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return true;
    if (t.closest("[role='menu'], [role='dialog'], [role='alertdialog']")) return true;
    // Enter and Space press the focused control. They only belong to the game
    // when that control is the game's own. Only in the new look: in classic the
    // button that was clicked to get here keeps the focus.
    if (document.querySelector(".nx-gm-root") && (e.key === "Enter" || e.key === " ") && t.closest("button, a[href], [role='button'], [role='radio']") && !t.closest(".games-screen")) return true;
  }
  return document.querySelector("[role='dialog'][aria-modal='true'], [role='alertdialog'][aria-modal='true']") !== null;
}
