export const PINS_KEY = "helios.next.cfd.pins";
export const MAX = 4;
/** Adds a result to Compare from anywhere. The oldest one goes when there are four. */
export function addPin(id: string): void {
  try {
    const now = JSON.parse(localStorage.getItem(PINS_KEY) ?? "[]") as string[];
    if (!now.includes(id)) localStorage.setItem(PINS_KEY, JSON.stringify([...now, id].slice(-MAX)));
  } catch { /* the next visit starts empty */ }
}
