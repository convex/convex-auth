/**
 * The map keeps room around a part for the disc it opens to, with what it
 * holds in the recording: no other part stands under an open disc.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseNdjson } from "../adapters/convexRecording.ts";
import { holdingsOf } from "../model/holdings.ts";
import { DISC_MARGIN } from "../model/insideLayout.ts";
import { openedLayout } from "../model/opened.ts";
import { prepareProject, PROJECTS, worldFromEvents } from "../project.ts";

const project = prepareProject(PROJECTS["convex-auth"]);
const { inside, holdings } = project.source;

describe("an open disc stands clear of the rest of the map", () => {
  for (const path of [
    "./fixtures/reload.ndjson",
    "../../projects/convex-auth/stories/first-load-race/main.ndjson",
  ]) {
    test(path.split("/").pop()!, () => {
      const events = parseNdjson(
        readFileSync(new URL(path, import.meta.url), "utf8"),
      );
      const world = worldFromEvents(project, events, "page").world;
      const held = holdings ? holdingsOf(world.timeline.items, holdings) : null;
      const parts = [...world.layout.parts.values()];
      for (const [id, own] of Object.entries(inside?.parts ?? {})) {
        const p = world.layout.parts.get(id);
        if (!p) continue;
        const r =
          openedLayout(id, own, holdings, held ? [held] : [], (x) =>
            world.index.part.has(x),
          ).radius + DISC_MARGIN;
        const under = parts.filter(
          (q) =>
            q.id !== id &&
            q.shape !== "island" &&
            Math.hypot(
              q.position[0] - p.position[0],
              q.position[2] - p.position[2],
            ) < r,
        );
        expect(
          under.map((q) => q.id),
          id,
        ).toEqual([]);
      }
    });
  }
});
