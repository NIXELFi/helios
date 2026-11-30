/** The interface face, for canvas text. */
export function colorFont(): (px: number, weight?: number) => string {
  const at = document.querySelector(".nx");
  const fam = (at && getComputedStyle(at).fontFamily) || "system-ui, sans-serif";
  return (px, weight = 500) => `${weight} ${px}px ${fam}`;
}
