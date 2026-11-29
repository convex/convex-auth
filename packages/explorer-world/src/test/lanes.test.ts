/**
 * A story at a glance (`model/lanes.ts`): the table of what the story's
 * holdings hold over its lines, on real recordings.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseNdjson } from "../adapters/convexRecording.ts";
import { holdingsOf } from "../model/holdings.ts";
import { columnAt, lanesOf, storyHoldings } from "../model/lanes.ts";
import { allLines, playByPlayOf } from "../model/playByPlay.ts";
import { bindStory, readStory, type Story } from "../model/story.ts";
import { prepareProject, PROJECTS, worldFromEvents } from "../project.ts";
import { holdings as table } from "../../projects/convex-auth/holdings.ts";
import whoStarts from "../../projects/convex-auth/stories/who-starts-the-client.json";

const project = prepareProject(PROJECTS["convex-auth"]);
const SM = "module:browser/sessionManager";

function load(path: string) {
  const events = parseNdjson(
    readFileSync(new URL(path, import.meta.url), "utf8"),
  );
  const world = worldFromEvents(project, events, "page").world;
  const h = holdingsOf(world.timeline.items, table);
  const at = (part: string, t: number) =>
    h.parts.includes(part) && h.pages(part).length ? h.at(part, t) : null;
  return { world, sections: playByPlayOf(world), at };
}

/** A row's runs as `text` or `text (open what)`. */
const row = (l: { runs: { text: string; open: string | null }[] }) =>
  l.runs.map((r) => (r.open ? `${r.text} (${r.open})` : r.text));

describe("story 1 on the reload fixture", () => {
  const { sections, at } = load("./fixtures/reload.ndjson");
  const story = readStory(
    {
      ...whoStarts,
      // The React provider, as the story's owner will list it.
      stops: whoStarts.stops.map((s, i) =>
        i === 0
          ? {
              ...s,
              holdings: [{ part: "module:react/client", id: "provider" }],
            }
          : s,
      ),
    },
    "test",
  );
  const bound = bindStory(story, sections);
  const lanes = lanesOf(bound, bound.section!.lines, at)!;

  test("rows are the holdings the stops name, in the story's order, by their own names", () => {
    expect(storyHoldings(bound).map((r) => r.id)).toEqual([
      "provider",
      "listener",
      "session",
      "jwt",
      "refresh",
    ]);
    expect(lanes.lanes.map((l) => l.name)).toEqual([
      "the React provider",
      "the storage listener",
      "the session in memory",
      "the stored access token",
      "the stored refresh token",
    ]);
  });

  test("the columns run from the first stop's line to the last, and each stop stands over its line", () => {
    const first = lanes.columns[0].line;
    const last = lanes.columns.at(-1)!.line;
    expect(first.step).toBe("provider.mount");
    expect(last.step).toBe("state");
    expect(lanes.stops.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const s of lanes.stops)
      expect(lanes.columns[s.from].line.id).toBe(bound.stops[s.index].line!.id);
    // In the order they happened: stop 8's line comes last.
    expect(lanes.stops.at(-1)!.from).toBe(lanes.columns.length - 1);
  });

  test("the listener reads listening, not listening, listening", () => {
    const listener = lanes.lanes.find((l) => l.ref.id === "listener")!;
    expect(row(listener)).toEqual([
      "not known yet",
      "listening",
      "not listening",
      "listening",
    ]);
  });

  test("the provider reads mounted, unmounted, mounted; memory goes loading then signed out", () => {
    const provider = lanes.lanes.find((l) => l.ref.id === "provider")!;
    expect(row(provider)).toEqual(["mounted", "unmounted", "mounted"]);
    const session = lanes.lanes.find((l) => l.ref.id === "session")!;
    expect(row(session)).toEqual(["not known yet", "loading", "signed out"]);
  });

  test("a read that is out shows as asked until its answer's column", () => {
    const refresh = lanes.lanes.find((l) => l.ref.id === "refresh")!;
    // The page's first load read it empty before the press: storage
    // outlives the document.
    expect(row(refresh)).toEqual(["empty", "being read (read)", "empty"]);
    const asked = refresh.runs[1];
    expect(lanes.columns[asked.from].line.step).toBe("storage.read.asked");
    expect(lanes.columns[asked.to + 1].line.step).toBe("storage.read");
  });

  test("the column at the playhead is the last line that has played", () => {
    const c = lanes.columns[3];
    expect(columnAt(lanes, c.at)).toBe(3);
    expect(columnAt(lanes, lanes.columns[0].at - 1)).toBe(-1);
  });
});

describe("the first-load race without the fix", () => {
  const { sections, at } = load(
    "../../projects/convex-auth/stories/first-load-race/main.ndjson",
  );
  // A story over the race press and the reload after it.
  const story: Story = {
    id: "race",
    title: "race",
    stops: [
      { say: "The sign-in.", pin: { step: "signIn.call", nth: 1 } },
      {
        say: "The sign-in during the first load.",
        pin: { step: "session.set", nth: 2 },
        holdings: [
          { part: SM, id: "session" },
          { part: SM, id: "jwt" },
        ],
      },
      { say: "The reload.", pin: { step: "provider.mount" } },
    ],
  };
  const lines = allLines(sections);
  const bound = bindStory(story, sections);
  const lanes = lanesOf(bound, lines, at)!;

  test("memory and the stored access token are marked out of step from 33.39 s to the reload", () => {
    expect(lanes.marks).toHaveLength(1);
    const [mark] = lanes.marks;
    expect(mark.values).toEqual(["none", "1"]);
    expect(mark.rows).toEqual([0, 1]);
    const from = lanes.columns[mark.from];
    const to = lanes.columns[mark.to];
    expect(from.at).toBeCloseTo(33.38, 1);
    expect(to.at).toBeLessThan(34.72);
    expect(lanes.columns[mark.to + 1].line.text).toMatch(/goes to|mounts/);
  });
});
