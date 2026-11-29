/** Where the tag of the step at the playhead stands (`model/nowTag.ts`). */
import { describe, expect, test } from "vitest";
import { nowTagAt, type Px } from "../model/nowTag.ts";

const free = { left: 350, top: 100, right: 1400, bottom: 550 };
const room = { ...free, top: 60 };
const half: Px = [60, 15];

describe("the now tag", () => {
  test("stands over its member's name when the member is on the free rectangle", () => {
    expect(nowTagAt([800, 200], [800, 240], [], free, room, half)).toEqual([800, 200]);
  });

  test("may rise above the free rectangle, up to under the heading", () => {
    expect(nowTagAt([800, 70], [800, 120], [], free, room, half)).toEqual([800, 75]);
  });

  test("stands where the member's line enters the rectangle when the member is off it", () => {
    // From the member above the window, straight down to the holding.
    const at = nowTagAt([800, -80], [800, -40], [[800, -40], [800, 400]], free, room, half);
    expect(at[0]).toBeCloseTo(800);
    expect(at[1]).toBeCloseTo(75, 3);
  });

  test("follows a line around a corner", () => {
    const at = nowTagAt(
      [300, 10],
      [300, 20],
      [[300, 20], [300, 300], [700, 300]],
      free,
      room,
      half,
    );
    expect(at[0]).toBeCloseTo(410, 3);
    expect(at[1]).toBeCloseTo(300);
  });

  test("skips the line's points behind the camera", () => {
    const at = nowTagAt([800, -80], [800, -40], [null, [800, 0], [800, 400]], free, room, half);
    expect(at[1]).toBeCloseTo(75, 3);
  });

  test("with no line, stands at the edge nearest its member", () => {
    expect(nowTagAt([900, -200], [900, -150], [], free, room, half)).toEqual([900, 75]);
    expect(nowTagAt([100, 300], [100, 340], [], free, room, half)).toEqual([410, 300]);
  });
});
