export type ClassValue = string | false | null | undefined;
export const cx = (...parts: ClassValue[]): string => parts.filter(Boolean).join(" ");

/** Cheap stable hash (FNV-1a with a final mix). Used for faces, never for identity. */
export function hash(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  x ^= x >>> 15;
  x = Math.imul(x, 2246822519);
  x ^= x >>> 13;
  return x >>> 0;
}
