/** The ring is drawn on it: somebody went there by keyboard. */
function keyboardOn(t: HTMLElement): boolean {
  try {
    return t.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** A dialog that is on screen. One left in a hidden module holds no keys. */
function dialogUp(): boolean {
  for (const d of document.querySelectorAll<HTMLElement>("[role='dialog'][aria-modal='true'], [role='alertdialog'][aria-modal='true']")) {
    if (typeof d.checkVisibility !== "function" || d.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions)) return true;
  }
  return false;
}

/**
 * Whether a key press belongs to the game on screen. Games listen on the whole
 * window, so without this a word typed into a dialog played the hand under it.
 * `arcade`: no chips are at stake, so a button the mouse was last on loses Space to the game.
 */
export function ignoreGameKey(e: KeyboardEvent, arcade = false): boolean {
  if (e.defaultPrevented || e.isComposing) return true;
  // A chord is a command (Cmd S is not Stand).
  if (e.metaKey || e.ctrlKey || e.altKey) return true;
  const t = e.target as HTMLElement | null;
  if (t && typeof t.closest === "function") {
    if (t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return true;
    if (t.closest("[role='menu'], [role='dialog'], [role='alertdialog'][aria-modal='true']")) return true;
    // Enter and Space press the focused control. They only belong to the game
    // when that control is the game's own. Only in the new look: in classic the
    // button that was clicked to get here keeps the focus.
    // One that a press of the mouse left the focus on was not meant: the keys stay the game's.
    if (document.querySelector(".nx-gm-root") && !(arcade && !keyboardOn(t) && !t.closest(".nx-gm-veil")) && (e.key === "Enter" || e.key === " ") && t.closest("button, a[href], [role='button'], [role='radio']") && !t.closest(".games-screen")) return true;
  }
  return dialogUp();
}
