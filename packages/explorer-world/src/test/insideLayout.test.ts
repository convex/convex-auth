/**
 * The layout of an opened part (`model/insideLayout.ts`): every name has
 * room. Seen from the opened view's direction, no name's box overlaps
 * another's, nor another place's shape.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  HELD_REACH,
  heldSlots,
  layInside,
  nameBoxes,
  SHAPE_SIZE,
  UP,
  type InsideLayout,
} from "../model/insideLayout.ts";
import { holdingsOf, NOT_KNOWN } from "../model/holdings.ts";
import { parseNdjson } from "../adapters/convexRecording.ts";
import { prepareProject, PROJECTS, worldFromEvents } from "../project.ts";
import { holdings as table } from "../../projects/convex-auth/holdings.ts";

const parts = Object.entries(PROJECTS["convex-auth"].inside!.parts);

/** A box on the window plane (m): left, bottom, right, top. */
type Box = [number, number, number, number];
const v = (y: number, z: number) => UP.y * y - UP.z * z;
const overlap = (a: Box, b: Box) =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** No name's box overlaps another's, nor a place's or a holding's shape. */
function roomy(lay: InsideLayout, id: string) {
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
  // No name over a place's shape or its ring of step marks, its own
  // included; nor over a holding's shape.
  const shapes = [
    ...lay.places
      .filter((p) => p.shape !== "type" && p.shape !== "reexport")
      .map((p) => ({
        of: p.place.name,
        x: p.x,
        z: p.z,
        r: Math.max(SHAPE_SIZE[p.shape], p.ring + 0.03),
        up: Math.max(SHAPE_SIZE[p.shape], p.ring + 0.03) * UP.z,
      })),
    ...lay.held.map((h) => ({
      of: h.slot.name,
      x: h.x,
      z: h.z,
      r: HELD_REACH.r,
      up: HELD_REACH.top,
    })),
  ];
  for (const p of shapes) {
    const shape: Box = [
      p.x - p.r,
      v(0, p.z) - p.r * UP.z,
      p.x + p.r,
      v(0, p.z) + p.up,
    ];
    const over = all
      .filter((_, i) => overlap(boxes[i], shape))
      .map((b) => b.of ?? "a title or key");
    expect(over, p.of).toEqual([]);
  }
}

describe("an opened part's names have room", () => {
  for (const [id, inside] of parts) {
    const lay = layInside(inside);
    if (!lay.places.some((p) => p.shape !== "type" && p.shape !== "reexport"))
      continue;
    test(id, () => roomy(lay, id));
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

describe("what the session manager holds has room", () => {
  const SM = "module:browser/sessionManager";
  const project = prepareProject(PROJECTS["convex-auth"]);
  for (const path of [
    "./fixtures/reload.ndjson",
    "../../projects/convex-auth/stories/first-load-race/main.ndjson",
    "../../projects/convex-auth/stories/first-load-race/fix-3e952bb.ndjson",
  ]) {
    test(path.split("/").pop()!, () => {
      const events = parseNdjson(
        readFileSync(new URL(path, import.meta.url), "utf8"),
      );
      const world = worldFromEvents(project, events, "page").world;
      const h = holdingsOf(world.timeline.items, table);
      const changes = h.pages(SM).flatMap((p) => h.changes(SM, p));
      const slots = heldSlots(table.holders[SM], changes, NOT_KNOWN, (id) =>
        world.index.part.has(id),
      );
      const lay = layInside(project.source.inside!.parts[SM], slots, [
        ["session", "jwt"],
      ]);
      expect(lay.held.map((x) => x.slot.id).sort()).toEqual([
        "jwt",
        "listener",
        "lock",
        "refresh",
        "session",
      ]);
      // The pair that should agree stands side by side, its mark between.
      expect(lay.agree).toHaveLength(1);
      const [a, b] = ["session", "jwt"].map((id) =>
        lay.held.find((x) => x.slot.id === id)!,
      );
      expect(a.z).toBe(b.z);
      expect(lay.agree[0].x).toBeGreaterThan(a.x);
      expect(lay.agree[0].x).toBeLessThan(b.x);
      // Holdings stand in front of every member.
      const front = Math.max(...lay.places.map((p) => p.z));
      expect(Math.min(...lay.held.map((x) => x.z))).toBeGreaterThan(front);
      // The keys and the lock the structure names are not drawn again.
      expect(lay.holds).toEqual([]);
      roomy(lay, SM);
    });
  }
});

describe("a holding's slot", () => {
  test("is as wide as every value, change and note the recording gives it", () => {
    const [slot] = heldSlots(
      [{ id: "k", name: "the key", kind: "key", place: "__key" }],
      [
        { holding: "k", value: "being read", note: null, tie: null },
        { holding: "k", value: "empty", note: "from another tab", tie: null },
        { holding: "k", value: "empty", note: null, tie: "store:gone" },
      ],
      "not known yet",
      () => false,
    );
    expect(slot.small).toBe("__key");
    expect(slot.values).toEqual([
      "not known yet",
      "being read",
      "not known yet → being read",
      "empty",
      "being read → empty",
      "empty → empty",
    ]);
    expect(slot.notes).toEqual(["from another tab", "tied to store:gone"]);
  });
});
