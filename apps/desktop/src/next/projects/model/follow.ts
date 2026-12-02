/*
 * A form beside a row that goes on living: other people change it while the
 * form is open, and after it was saved. Pure.
 */

const blank = (v: unknown): boolean => v === null || v === undefined || v === "";
/** Nothing and empty are one value, and a list is the same in any order. */
export function same(a: unknown, b: unknown): boolean {
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  return a === b;
}

/**
 * A field nobody typed in takes the live value. One that was typed keeps what was
 * typed, and is a clash when the row has another value there than when the typing began.
 */
export function follow<T extends object>(base: T, d: T, live: T): { base: T; d: T; clash: (keyof T)[]; moved: boolean } {
  const b = { ...base }, n = { ...d };
  const clash: (keyof T)[] = [];
  let moved = false;
  for (const k of Object.keys(live) as (keyof T)[]) {
    if (same(live[k], base[k])) continue;
    if (same(d[k], base[k]) || same(d[k], live[k])) { b[k] = n[k] = live[k]; moved = true; }
    else clash.push(k);
  }
  return moved ? { base: b, d: n, clash, moved } : { base, d, clash, moved };
}

/** The fields of `to` that are not what they are in `from`. */
export function differing<T extends object>(from: T, to: T): Partial<T> {
  return Object.fromEntries(Object.entries(to).filter(([k, v]) => !same((from as Record<string, unknown>)[k], v))) as Partial<T>;
}

/**
 * What an undo may put back on the row as it is now: the fields that still hold
 * what was written. Fields that only make sense together go together or not at all.
 */
export function backOf(now: object, wrote: object, was: object, pairs: readonly (readonly string[])[] = []): { patch: Record<string, unknown>; left: string[] } {
  const at = (o: object, k: string) => (o as Record<string, unknown>)[k];
  const keys = Object.keys(wrote);
  let left = keys.filter((k) => !same(at(now, k), at(wrote, k)) && !same(at(now, k), at(was, k)));
  for (const p of pairs) if (p.some((k) => !same(at(now, k), at(wrote, k)) && !same(at(now, k), at(was, k)))) left = [...new Set([...left, ...p.filter((k) => keys.includes(k))])];
  const patch = Object.fromEntries(keys.filter((k) => !left.includes(k) && same(at(now, k), at(wrote, k))).map((k) => [k, at(was, k) ?? null]));
  return { patch, left };
}
