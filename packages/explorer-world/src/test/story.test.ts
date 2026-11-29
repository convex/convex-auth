/**
 * Stories (`model/story.ts`) on a recorded reload of the page in
 * development (`fixtures/reload.ndjson`: the recorder's page and step
 * events of a run that pressed "Reload the page" once).
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseNdjson, type Event } from "../adapters/convexRecording.ts";
import { allLines, playByPlayOf } from "../model/playByPlay.ts";
import {
  bindStory,
  matches,
  playUntil,
  readStory,
  stopHolds,
  stretch,
  type Story,
} from "../model/story.ts";
import { prepareProject, PROJECTS, worldFromEvents } from "../project.ts";
import { holdingsOf } from "../model/holdings.ts";
import { holdings as table } from "../../projects/convex-auth/holdings.ts";

const project = prepareProject(PROJECTS["convex-auth"]);
const events = parseNdjson(
  readFileSync(new URL("./fixtures/reload.ndjson", import.meta.url), "utf8"),
);
/** The list of a run, and what its parts hold (`model/holdings.ts`). */
const runOf = (evs: Event[]) => {
  const world = worldFromEvents(project, evs, "live").world;
  const h = holdingsOf(world.timeline.items, table);
  return {
    sections: playByPlayOf(world),
    held: (part: string, id: string, t: number) =>
      h.at(part, t).holdings.find((x) => x.id === id)?.text ?? null,
  };
};
const sectionsOf = (evs: Event[]) => runOf(evs).sections;
/** A story bound to a run, with what its parts hold. */
const bindTo = (s: Story, evs: Event[], opts: { skip?: number } = {}) => {
  const run = runOf(evs);
  return bindStory(s, run.sections, { ...opts, held: run.held });
};
const sections = sectionsOf(events);
const story = project.source.stories!.find(
  (s) => s.id === "who-starts-the-client",
)!;

/** A story on the reload, with the stops given. */
const reloadStory = (stops: Story["stops"]): Story => ({
  id: "test",
  title: "Test",
  press: { action: "reload", label: "Reload the page" },
  stops,
});

describe("a line is found", () => {
  const lines = allLines(sections);
  test("by its step, the part that reported it and its report", () => {
    const read = lines.find(
      (l) => l.step === "storage.read" && l.detail?.key === "__convexAuthJWT",
    )!;
    expect(matches(read, { step: "storage.read" })).toBe(true);
    expect(
      matches(read, {
        step: "storage.read",
        who: "module:browser/storage",
        detail: { key: "__convexAuthJWT", found: false },
      }),
    ).toBe(true);
    expect(
      matches(read, {
        step: "storage.read",
        detail: { key: "__convexAuthRefreshToken" },
      }),
    ).toBe(false);
    expect(matches(read, { who: "module:browser/sessionManager" })).toBe(false);
  });

  test("an operation by its own line, not its steps", () => {
    const op = lines.find((l) => l.mark === "op" && l.opKind === "init")!;
    expect(matches(op, { op: "init" })).toBe(true);
    const step = lines.find((l) => l.step === "init")!;
    expect(matches(step, { op: "init" })).toBe(false);
  });

  test("nothing to match finds nothing", () => {
    expect(lines.some((l) => matches(l, {}))).toBe(false);
  });
});

describe("story 1 on a reload", () => {
  const bound = bindTo(story, events);

  test("binds to the press, and every stop holds", () => {
    expect(bound.section?.title).toBe("Reload the page");
    const failing = bound.stops
      .filter((b) => b.status !== "note" && !stopHolds(b))
      .map((b) => b.stop.say);
    expect(failing).toEqual([]);
    // The last stop is a note, never shown as having happened.
    expect(bound.stops.at(-1)!.status).toBe("note");
    expect(bound.stops.at(-1)!.line).toBeUndefined();
  });

  test("each pin is looked for after the stop before", () => {
    const [mount, start, reads, , stopped, again, restart, settled] =
      bound.stops;
    expect(start.line!.at).toBeGreaterThanOrEqual(mount.line!.at);
    expect(reads.line!.detail?.key).toBe("__convexAuthRefreshToken");
    // The second mount and start are the ones after the stop.
    expect(again.line!.at).toBeGreaterThan(stopped.line!.at);
    expect(restart.line!.op).not.toBe(start.line!.op);
    // Memory takes what was read after the second start: in the first one.
    expect(settled.line!.at).toBeGreaterThan(restart.line!.at);
    expect(settled.line!.op).toBe(start.line!.op);
  });

  test("the React provider's stops look at it, opened, and watch it", () => {
    const provider = bound.stops.filter(
      (b) => b.line?.reporter === "module:react/client",
    );
    expect(provider.map((b) => bound.stops.indexOf(b) + 1)).toEqual([1, 4, 6]);
    for (const b of provider) {
      expect(b.stop.look).toEqual({ part: "module:react/client", open: true });
      expect(b.stop.holdings?.[0]).toEqual({
        part: "module:react/client",
        id: "provider",
      });
    }
    // The look moves between the provider and the session manager five times.
    const looks = bound.stops.flatMap((b) => b.stop.look?.part ?? []);
    expect(looks.filter((p, i) => i > 0 && p !== looks[i - 1])).toHaveLength(5);
  });

  test("play to next goes line by line, each line reported to the next stop", () => {
    const steps = (i: number) =>
      stretch(bound, i).map((l) => `${l.step} ${l.detail?.key ?? ""}`.trim());
    // Stop 2 to stop 3: the start, its loading, and storage asked and answering.
    expect(steps(1)).toEqual([
      "init",
      "state",
      "ambientSignIn.init",
      "storage.read.asked __convexAuthJWT",
      "storage.read __convexAuthJWT",
      "storage.read.asked __convexAuthRefreshToken",
    ]);
    expect(stretch(bound, 1).at(-1)).toBe(bound.stops[2].line);
    // Another part's line is a beat too: storage answers before the unmount.
    expect(steps(2)).toEqual([
      "storage.read __convexAuthRefreshToken",
      "provider.unmount",
    ]);
    // An operation's own line is not a beat; its first step is.
    expect(stretch(bound, 3)).toEqual([bound.stops[4].line]);
    // The last pinned stop goes on to nothing.
    expect(stretch(bound, 7)).toEqual([]);
  });

  test("play to next holds at the next stop's line", () => {
    expect(playUntil(bound.stops, 0)).toBe(bound.stops[1].line!.at + 0.02);
    // The last pinned stop goes on to nothing.
    expect(playUntil(bound.stops, 7)).toBeNull();
  });
});

describe("a stop that did not happen", () => {
  test("says so, once the press is over", () => {
    const bound = bindStory(
      reloadStory([
        { say: "Signs out.", pin: { step: "signOut.start" } },
        { say: "Mounts.", pin: { step: "provider.mount" } },
      ]),
      sections,
    );
    expect(bound.stops.map((b) => b.status)).toEqual(["missing", "holds"]);
  });

  test("a check that does not hold, in either direction", () => {
    const [b] = bindStory(
      reloadStory([
        {
          say: "Starts.",
          pin: { op: "init" },
          checks: [
            { say: "Reads storage.", has: { step: "storage.read" } },
            { say: "Does not listen.", not: { step: "crossTab.listen" } },
            { say: "Never signs out.", not: { step: "signOut.start" } },
          ],
        },
      ]),
      sections,
    ).stops;
    expect(b.checks.map((c) => c.status)).toEqual([
      "holds",
      "missing",
      "holds",
    ]);
    expect(b.checks[1].line?.step).toBe("crossTab.listen");
    expect(stopHolds(b)).toBe(false);
  });
});

describe("a holding at a stop", () => {
  const SM = "module:browser/sessionManager";
  test("a held check holds on the value the code reported, and only on it", () => {
    const [b] = bindTo(
      reloadStory([
        {
          say: "It listens.",
          pin: { step: "crossTab.listen" },
          checks: [
            {
              say: "Listening.",
              held: { part: SM, id: "listener", value: "listening" },
            },
            {
              say: "Not listening.",
              held: { part: SM, id: "listener", value: "not listening" },
            },
            {
              say: "Memory is loading.",
              held: { part: SM, id: "session", value: "loading" },
            },
          ],
        },
      ]),
      events,
    ).stops;
    // Memory reports loading only after the listener is attached.
    expect(b.checks.map((c) => c.status)).toEqual([
      "holds",
      "missing",
      "missing",
    ]);
  });

  test("without what the parts hold, a held check is not taken as holding", () => {
    const [b] = bindStory(
      reloadStory([
        {
          say: "It listens.",
          pin: { step: "crossTab.listen" },
          checks: [
            {
              say: "Listening.",
              held: { part: SM, id: "listener", value: "listening" },
            },
          ],
        },
      ]),
      sections,
    ).stops;
    expect(b.checks[0].status).toBe("missing");
  });
});

test("a held check can say what a holding is not, so it holds signed in or out", () => {
  const [b] = bindTo(
    reloadStory([
      {
        say: "Memory takes what it read.",
        pin: { step: "state", detail: { isLoading: false } },
        checks: [
          {
            say: "Not loading.",
            held: {
              part: "module:browser/sessionManager",
              id: "session",
              not: "loading",
            },
          },
          {
            say: "Not signed out.",
            held: {
              part: "module:browser/sessionManager",
              id: "session",
              not: "signed out",
            },
          },
        ],
      },
    ]),
    events,
  ).stops;
  expect(b.checks.map((c) => c.status)).toEqual(["holds", "missing"]);
  expect(() =>
    readStory(
      {
        id: "a",
        title: "A",
        stops: [
          {
            say: "x",
            pin: { step: "state" },
            checks: [
              {
                say: "both",
                held: { part: "p", id: "i", value: "a", not: "b" },
              },
            ],
          },
        ],
      },
      "a",
    ),
  ).toThrow(/a value or a not/);
});

describe("while the press is being recorded", () => {
  const scenario = events
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.kind === "scenario");
  const [start, end] = scenario.map((x) => x.i);

  test("before the press, the story waits for it", () => {
    const bound = bindTo(story, events.slice(0, start));
    expect(bound.section).toBeNull();
    expect(
      bound.stops.every((b) => b.status === "waiting" || b.status === "note"),
    ).toBe(true);
  });

  test("what has arrived holds; what has not waits, it is not missing", () => {
    // Up to the second mount: the rest of the press has not arrived.
    const cut = events.findIndex(
      (e, i) =>
        i > start &&
        e.kind === "step" &&
        e.step === "provider.mount" &&
        events
          .slice(start, i)
          .some((x) => x.kind === "step" && x.step === "dispose"),
    );
    const bound = bindTo(story, events.slice(0, cut));
    expect(bound.section?.closed).toBe(false);
    expect(bound.stops.slice(0, 5).every(stopHolds)).toBe(true);
    expect(bound.stops.slice(5, 8).map((b) => b.status)).toEqual([
      "waiting",
      "waiting",
      "waiting",
    ]);
  });

  test("that nothing was read is known only when the press is over", () => {
    const upTo = (n: number) => bindTo(story, events.slice(0, n)).stops[6];
    const open = upTo(end);
    expect(open.status).toBe("holds");
    expect(open.checks.map((c) => c.status)).toEqual([
      "holds",
      "waiting",
      "waiting",
    ]);
    expect(upTo(end + 1).checks.every((c) => c.status === "holds")).toBe(true);
  });

  test("a press from before the story started is not used", () => {
    const bound = bindTo(story, events, { skip: 1 });
    expect(bound.section).toBeNull();
  });
});

test("a story with no words, no stops or nothing to match is refused", () => {
  const ok = { id: "a", title: "A", stops: [{ say: "Hi." }] };
  expect(readStory(ok, "a").stops).toHaveLength(1);
  expect(() => readStory({ ...ok, stops: [] }, "a")).toThrow(/no stops/);
  expect(() => readStory({ ...ok, stops: [{ say: " " }] }, "a")).toThrow(
    /says nothing/,
  );
  expect(() =>
    readStory({ ...ok, stops: [{ say: "x", pin: { nth: 2 } }] }, "a"),
  ).toThrow(/nothing to match/);
  expect(() =>
    readStory(
      { ...ok, stops: [{ say: "x", checks: [{ say: "y", has: {} }] }] },
      "a",
    ),
  ).toThrow(/no pin/);
  const pinned = { say: "x", pin: { step: "init" } };
  expect(() =>
    readStory(
      {
        ...ok,
        stops: [
          {
            ...pinned,
            checks: [
              {
                say: "y",
                has: { step: "init" },
                held: { part: "p", id: "h", value: "v" },
              },
            ],
          },
        ],
      },
      "a",
    ),
  ).toThrow(/one of has, not or held/);
  expect(() =>
    readStory(
      {
        ...ok,
        stops: [{ ...pinned, checks: [{ say: "y", held: { part: "p" } }] }],
      },
      "a",
    ),
  ).toThrow(/a part, an id and a value/);
  expect(() =>
    readStory(
      { ...ok, stops: [{ ...pinned, holdings: [{ part: "p" }] }] },
      "a",
    ),
  ).toThrow(/a part and an id/);
});
