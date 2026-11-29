/** Where the tag of another part's line stands at the rim (`model/rimTag.ts`). */
import { describe, expect, test } from "vitest";
import { rimTagAt } from "../model/rimTag.ts";
import type { Px } from "../model/nowTag.ts";
import type { Rect } from "../scene/homeFrame.ts";

const room = { left: 350, top: 100, right: 1400, bottom: 800 };
const half: Px = [100, 16];

const boxOf = ([x, y]: Px): Rect => ({
  left: x - half[0],
  right: x + half[0],
  top: y - half[1],
  bottom: y + half[1],
});
const crosses = (a: Rect, b: Rect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe("the rim tag", () => {
  test("stands outward of its rim point, clear of the disc", () => {
    // The rim point right of the centre: the tag goes right of it.
    const at = rimTagAt([900, 400], [700, 400], room, half, [])!;
    expect(at[1]).toBeCloseTo(400);
    expect(at[0] - half[0]).toBeGreaterThan(900);
  });

  test("never covers the disc's words", () => {
    // Words right where the outward place would be, and above it.
    const keep: Rect[] = [
      { left: 880, right: 1300, top: 370, bottom: 430 },
      { left: 700, right: 1100, top: 300, bottom: 370 },
    ];
    const at = rimTagAt([900, 400], [700, 400], room, half, keep)!;
    expect(at).not.toBeNull();
    for (const k of keep) expect(crosses(boxOf(at), k)).toBe(false);
  });

  test("stays whole inside the room", () => {
    const at = rimTagAt([1390, 400], [1200, 400], room, half, [])!;
    const b = boxOf(at);
    expect(b.right).toBeLessThanOrEqual(room.right);
    expect(b.left).toBeGreaterThanOrEqual(room.left);
    expect(b.top).toBeGreaterThanOrEqual(room.top);
    expect(b.bottom).toBeLessThanOrEqual(room.bottom);
  });

  test("off the room, stands where the line to the centre enters it", () => {
    // The rim point above the window, the centre below it on the room.
    const at = rimTagAt([800, -200], [800, 600], room, half, [])!;
    expect(at[0]).toBeCloseTo(800);
    expect(at[1]).toBeCloseTo(room.top + half[1], 3);
  });

  test("off the room, slides along the edge to clear the words", () => {
    const keep: Rect[] = [{ left: 700, right: 900, top: 100, bottom: 160 }];
    const at = rimTagAt([800, -200], [800, 600], room, half, keep)!;
    expect(crosses(boxOf(at), keep[0])).toBe(false);
    expect(at[1]).toBeLessThan(200);
  });

  test("is not shown where nothing fits", () => {
    const keep: Rect[] = [room];
    expect(rimTagAt([800, 400], [700, 400], room, half, keep)).toBeNull();
  });
});
