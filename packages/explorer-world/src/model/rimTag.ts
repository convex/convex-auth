/**
 * Where the tag of another part's line stands at the open disc's rim
 * (`scene/RimLine.tsx`), from points already projected (px): never over
 * the disc's words, the "now" tag or the heading.
 */
import type { Rect } from "../scene/homeFrame.ts";
import type { Px } from "./nowTag.ts";

/** Clear space kept between the tag and what it must not cover (px). */
const GAP = 6;
/** How far a tag may be pushed from where it belongs (px). */
const REACH = 360;
const STEP = 8;

const overlaps = (a: Rect, b: Rect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * - The rim point `rim` on `room`: beside it on its free side, first
 *   outward (away from the disc's centre `centre`), else above, below,
 *   left or right of it, as near as it fits.
 * - Off `room` (or behind the camera, null): where the line from the rim
 *   point to the disc's centre enters `room`, else the edge of `room`
 *   nearest the rim point, slid along that edge until it fits.
 *
 * The tag stays whole inside `room` and clear of every rectangle in
 * `keep`. `half` is half the tag's size. Null when no place fits.
 */
export function rimTagAt(
  rim: Px | null,
  centre: Px | null,
  room: Rect,
  half: Px,
  keep: Rect[],
): Px | null {
  const inner = {
    left: room.left + half[0],
    right: room.right - half[0],
    top: room.top + half[1],
    bottom: room.bottom - half[1],
  };
  if (inner.left > inner.right || inner.top > inner.bottom) return null;
  const inside = ([x, y]: Px) =>
    x >= inner.left && x <= inner.right && y >= inner.top && y <= inner.bottom;
  const fits = (p: Px) => {
    if (!inside(p)) return false;
    const box = {
      left: p[0] - half[0] - GAP,
      right: p[0] + half[0] + GAP,
      top: p[1] - half[1] - GAP,
      bottom: p[1] + half[1] + GAP,
    };
    return !keep.some((k) => overlaps(box, k));
  };
  const onRoom =
    rim &&
    rim[0] >= room.left &&
    rim[0] <= room.right &&
    rim[1] >= room.top &&
    rim[1] <= room.bottom;
  if (rim && onRoom) {
    let u: Px = centre ? [rim[0] - centre[0], rim[1] - centre[1]] : [0, -1];
    const n = Math.hypot(u[0], u[1]);
    u = n > 1e-6 ? [u[0] / n, u[1] / n] : [0, -1];
    const along = Math.abs(u[0]) * half[0] + Math.abs(u[1]) * half[1];
    for (let d = 0; d <= REACH; d += STEP) {
      const out = along + GAP + d;
      for (const p of [
        [rim[0] + u[0] * out, rim[1] + u[1] * out],
        [rim[0], rim[1] - half[1] - GAP - d],
        [rim[0], rim[1] + half[1] + GAP + d],
        [rim[0] - half[0] - GAP - d, rim[1]],
        [rim[0] + half[0] + GAP + d, rim[1]],
      ] as Px[])
        if (fits(p)) return p;
    }
    return null;
  }
  const start = entry(rim, centre, inside) ?? clampTo(rim ?? centre, inner);
  if (!start) return null;
  // Along the edge it stands on, then in from it.
  const onSide =
    Math.abs(start[0] - inner.left) < 0.5 ||
    Math.abs(start[0] - inner.right) < 0.5;
  const slide: Px = onSide ? [0, 1] : [1, 0];
  const mid: Px = [
    (inner.left + inner.right) / 2,
    (inner.top + inner.bottom) / 2,
  ];
  const inward: Px = onSide
    ? [Math.sign(mid[0] - start[0]), 0]
    : [0, Math.sign(mid[1] - start[1])];
  for (let e = 0; e <= REACH; e += STEP * 4)
    for (let d = 0; d <= REACH; d += STEP)
      for (const s of d ? [d, -d] : [0]) {
        const p: Px = [
          start[0] + slide[0] * s + inward[0] * e,
          start[1] + slide[1] * s + inward[1] * e,
        ];
        if (fits(p)) return p;
      }
  return null;
}

function clampTo(p: Px | null, r: Rect): Px | null {
  if (!p) return null;
  return [
    Math.min(Math.max(p[0], r.left), r.right),
    Math.min(Math.max(p[1], r.top), r.bottom),
  ];
}

/** Where the segment from `a` to `b` first enters the inner room. */
function entry(
  a: Px | null,
  b: Px | null,
  inside: (p: Px) => boolean,
): Px | null {
  if (!a || !b || !inside(b)) return null;
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 24; k++) {
    const m = (lo + hi) / 2;
    if (inside([a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m])) hi = m;
    else lo = m;
  }
  return [a[0] + (b[0] - a[0]) * hi, a[1] + (b[1] - a[1]) * hi];
}
