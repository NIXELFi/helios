export interface Pt { x: number; y: number }
interface Box { left: number; right: number; top: number; bottom: number }

const SLACK = 6;

/**
 * Between a menu item and its submenu: is `now` inside the triangle from the last
 * point over the item to the near edge of the submenu? Then the pointer is on its
 * way there, and the items it crosses do not count. Pure.
 */
export function toward(from: Pt, now: Pt, box: Box): boolean {
  const right = box.left >= from.x; // which side the submenu is on
  if (!right && box.right > from.x) return false;
  const apex = { x: from.x + (right ? -SLACK : SLACK), y: from.y };
  const edge = right ? box.left : box.right;
  const t = (now.x - apex.x) / (edge - apex.x);
  if (!(t >= 0 && t <= 1.02)) return false;
  return now.y >= apex.y + (box.top - SLACK - apex.y) * t && now.y <= apex.y + (box.bottom + SLACK - apex.y) * t;
}
