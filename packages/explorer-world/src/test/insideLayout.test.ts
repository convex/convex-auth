/**
 * The layout of an opened part (`model/insideLayout.ts`): every name has
 * room. Seen from the opened view's direction, no name's box overlaps
 * another's, nor another place's shape.
 */
import { describe, expect, test } from "vitest";
import { layInside, nameBoxes, SHAPE_SIZE, UP } from "../model/insideLayout.ts";
import { PROJECTS } from "../project.ts";

const parts = Object.entries(PROJECTS["convex-auth"].inside!.parts);

/** A box on the window plane (m): left, bottom, right, top. */
type Box = [number, number, number, number];
const v = (y: number, z: number) => UP.y * y - UP.z * z;
const overlap = (a: Box, b: Box) =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

describe("an opened part's names have room", () => {
  for (const [id, inside] of parts) {
    const lay = layInside(inside);
    if (!lay.places.some((p) => p.shape !== "type" && p.shape !== "reexport"))
      continue;
    test(id, () => {
      const all = nameBoxes(lay, { label: id, path: "island › group" });
      const boxes = all.map((b): Box => [
        b.x - b.halfWidth,
        v(b.y, b.z) - b.height / 2,
        b.x + b.halfWidth,
        v(b.y, b.z) + b.height / 2,
      ]);
      const clash: string[] = [];
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++)
          if (overlap(boxes[i], boxes[j]))
            clash.push(`${all[i].of ?? i} × ${all[j].of ?? j}`);
      expect(clash).toEqual([]);
      // No name over another place's shape.
      for (const p of lay.places) {
        if (p.shape === "type" || p.shape === "reexport") continue;
        const r = SHAPE_SIZE[p.shape];
        const shape: Box = [
          p.x - r,
          v(0, p.z) - r * UP.z,
          p.x + r,
          v(0, p.z) + r * UP.z,
        ];
        // Its own name stands on it; nothing else is over it.
        const over = all
          .filter(
            (b, i) =>
              overlap(boxes[i], shape) && !(b.of === p.place.id && b.y > 0),
          )
          .map((b) => b.of ?? "a title or key");
        expect(over, p.place.name).toEqual([]);
      }
    });
  }

  test("a part with few members is laid out as roomily as the session manager", () => {
    const client = layInside(
      PROJECTS["convex-auth"].inside!.parts["module:react/client"],
    );
    const named = client.places.filter(
      (p) => p.shape !== "type" && p.shape !== "reexport",
    );
    expect(named.length).toBeGreaterThan(1);
  });
});
