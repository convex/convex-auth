/**
 * The layout of an opened part (`model/insideLayout.ts`): every name has
 * room. Seen from the opened view's direction, no name's box overlaps
 * another's, nor another place's shape.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  HELD_REACH,
  heldRoute,
  heldSlots,
  heldTextAreas,
  fromBehind,
  placeNameSize,
  stepsBox,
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

/**
 * No line from a holding, to any point of the rim or to any member, nor
 * between the pair that agree, runs through a holding's text.
 */
function linesClear(lay: InsideLayout) {
  const through = (
    path: [number, number][],
    below: (id: string) => boolean = () => false,
  ) => {
    const areas = heldTextAreas(lay, below);
    const [from, to] = [path[0], path.at(-1)!];
    const ends = (a: number[]) =>
      [from, to].some(
        (p) => p[0] > a[0] && p[0] < a[2] && p[1] > a[1] && p[1] < a[3],
      );
    for (let i = 1; i < path.length; i++)
      for (let k = 1; k < 40; k++) {
        const t = k / 40;
        const x = path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t;
        const z = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t;
        const hit = areas.findIndex(
          (a) =>
            !ends(a) &&
            x > a[0] + 1e-3 &&
            x < a[2] - 1e-3 &&
            z > a[1] + 1e-3 &&
            z < a[3] - 1e-3,
        );
        if (hit >= 0) return lay.held[hit].slot.id;
      }
    return null;
  };
  const bad: string[] = [];
  // Nor over another holding's shape, nor nearer it than its radius again
  // (0.22 m, lit): passing, it would look touched.
  const overShape = (path: [number, number][], self: string) => {
    for (let i = 1; i < path.length; i++)
      for (let k = 1; k < 40; k++) {
        const t = k / 40;
        const x = path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t;
        const z = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t;
        const o = lay.held.find(
          (g) =>
            g.slot.id !== self &&
            Math.hypot(g.x - x, g.z - z) < 0.44 &&
            Math.hypot(path.at(-1)![0] - g.x, path.at(-1)![1] - g.z) > 0.5,
        );
        if (o) return o.slot.id;
      }
    return null;
  };
  for (const h of lay.held) {
    const ends: [string, [number, number]][] = lay.places.map((p) => [
      p.place.name,
      [p.x, p.z],
    ]);
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI;
      ends.push([
        `rim ${k * 15}°`,
        [lay.radius * Math.cos(a), lay.radius * Math.sin(a)],
      ]);
    }
    for (const [name, to] of ends) {
      // Its words stand below it when a member's line comes from behind.
      const below = (id: string) =>
        id === h.slot.id &&
        !name.startsWith("rim") &&
        fromBehind([h.x, h.z], to);
      const hit = through(
        heldRoute(lay, [h.x, h.z], to, lay.radius, below),
        below,
      );
      if (hit) bad.push(`${h.slot.id} → ${name} through ${hit}`);
      const over = overShape(
        heldRoute(lay, [h.x, h.z], to, lay.radius, below),
        h.slot.id,
      );
      if (over) bad.push(`${h.slot.id} → ${name} over ${over}'s shape`);
    }
  }
  for (const g of lay.agree) {
    const [a, b] = g.pair.map((id) => lay.held.find((x) => x.slot.id === id)!);
    const hit = through(
      heldRoute(lay, [a.x + 0.3, a.z], [b.x - 0.3, b.z], lay.radius),
    );
    if (hit) bad.push(`${g.pair.join(" + ")} through ${hit}`);
  }
  expect(bad).toEqual([]);
}

describe("an opened part's names have room", () => {
  for (const [id, inside] of parts) {
    const lay = layInside(inside);
    if (!lay.places.some((p) => p.shape !== "type" && p.shape !== "reexport"))
      continue;
    test(id, () => roomy(lay, id));
  }

  test("a member's line to the React provider's holding is one straight line", () => {
    const project = prepareProject(PROJECTS["convex-auth"]);
    const RC = "module:react/client";
    const slots = heldSlots(table.holders[RC], [], NOT_KNOWN, () => true);
    const lay = layInside(project.source.inside!.parts[RC], slots, []);
    const [h] = lay.held;
    expect(h.slot.id).toBe("provider");
    for (const p of lay.places) {
      const to: [number, number] = [p.x, p.z];
      expect(fromBehind([h.x, h.z], to)).toBe(true);
      const path = heldRoute(lay, [h.x, h.z], to, lay.radius, () => true);
      expect(path, p.place.name).toHaveLength(2);
    }
    linesClear(lay);
  });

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

test("a place's step list reads beside its name: at least 0.7 of its size", () => {
  for (const shape of ["class", "function", "member", "value"] as const)
    expect(stepsBox(shape, "name", "step").size).toBeGreaterThanOrEqual(
      0.7 * placeNameSize(shape),
    );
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
      linesClear(lay);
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
