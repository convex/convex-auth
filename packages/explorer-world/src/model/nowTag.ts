/**
 * Where the tag of the step at the playhead stands on the window
 * (`scene/Inside.tsx`), from points already projected (px).
 */
import type { Rect } from "../scene/homeFrame.ts";

export type Px = [number, number];

/**
 * - Its member's shape on the free rectangle `free`: over its name
 *   (`anchor`), kept whole inside `room` (the free rectangle, up to under
 *   the window's heading).
 * - Off it: where the member's line to the holding (`line`, from the member
 *   to the holding; a point behind the camera is null) enters `room`.
 * - Off it, with no such line: the edge of `room` nearest the anchor.
 *
 * `half` is half the tag's size.
 */
export function nowTagAt(
  anchor: Px,
  shape: Px,
  line: (Px | null)[],
  free: Rect,
  room: Rect,
  half: Px,
): Px {
  const inner = {
    left: room.left + half[0],
    right: room.right - half[0],
    top: room.top + half[1],
    bottom: room.bottom - half[1],
  };
  const inside = ([x, y]: Px) =>
    x >= inner.left && x <= inner.right && y >= inner.top && y <= inner.bottom;
  const clamp = ([x, y]: Px): Px => [
    Math.min(Math.max(x, inner.left), inner.right),
    Math.min(Math.max(y, inner.top), inner.bottom),
  ];
  const seen =
    shape[0] >= free.left &&
    shape[0] <= free.right &&
    shape[1] >= free.top &&
    shape[1] <= free.bottom;
  if (seen) return clamp(anchor);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (!a || !b || !inside(b)) continue;
    if (inside(a)) return a;
    // The segment's first point inside, by halving.
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 24; k++) {
      const m = (lo + hi) / 2;
      if (inside([a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m])) hi = m;
      else lo = m;
    }
    return [a[0] + (b[0] - a[0]) * hi, a[1] + (b[1] - a[1]) * hi];
  }
  return clamp(anchor);
}
