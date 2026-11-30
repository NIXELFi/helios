/** The page says the title. A first heading that says it again is not drawn twice. */
export function untitled(body: string, title: string): string {
  const m = /^\s*#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(body);
  const same = (x: string) => x.replace(/[*_`]/g, "").trim().toLowerCase();
  return m && same(m[1]!) === same(title) ? body.slice(m[0].length) : body;
}
