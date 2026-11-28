/**
 * What the session manager holds (`model/holdings.ts`, with Convex Auth's
 * table), read from real recordings at named moments.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseNdjson } from "../adapters/convexRecording.ts";
import {
  holdingsOf,
  NOT_KNOWN,
  type Holdings,
  type HoldingsTable,
} from "../model/holdings.ts";
import type { PlacedItem } from "../model/schedule.ts";
import { prepareProject, PROJECTS, worldFromEvents } from "../project.ts";
import { holdings as table } from "../../projects/convex-auth/holdings.ts";

const project = prepareProject(PROJECTS["convex-auth"]);
const SM = "module:browser/sessionManager";

function load(path: string) {
  const events = parseNdjson(
    readFileSync(new URL(path, import.meta.url), "utf8"),
  );
  const world = worldFromEvents(project, events, "page").world;
  const items = world.timeline.items;
  const holdings = holdingsOf(items, table);
  /** When the pressed control named `name` was done. */
  const actionEnd = (name: string) => {
    const start = items.findIndex((p) => p.item.pressed?.includes(name));
    return items.slice(start).find((p) => p.item.scenario === "end")!.at;
  };
  // The moment of the last report, before the tab closed (which drops what
  // the document held).
  const end = holdings
    .changes(SM)
    .filter((c) => c.value !== null)
    .at(-1)!.source.at;
  return { items, holdings, end, actionEnd };
}

/** The values one holding took, in order. */
const valuesOf = (h: Holdings, id: string) =>
  h
    .changes(SM)
    .filter((c) => c.holding === id)
    .map((c) => c.value);

/** When the step `step` set `id` to `value`, the n-th time. */
function when(h: Holdings, id: string, value: string | null, n = 0) {
  const c = h.changes(SM).filter((c) => c.holding === id && c.value === value)[
    n
  ];
  if (!c) throw new Error(`${id} never became ${value}`);
  return c.source.at;
}

const valueAt = (h: Holdings, id: string, t: number) =>
  h.at(SM, t).holdings.find((x) => x.id === id)!;

describe("the reload fixture", () => {
  const { holdings: h, items } = load("./fixtures/reload.ndjson");

  test("the listener listens after the first start, not after dispose, and again after the second start", () => {
    const listening = when(h, "listener", "listening");
    const stopped = when(h, "listener", "not listening");
    const again = when(h, "listener", "listening", 1);
    expect(listening).toBeLessThan(stopped);
    expect(stopped).toBeLessThan(again);
    expect(valueAt(h, "listener", listening).text).toBe("listening");
    expect(valueAt(h, "listener", stopped)).toMatchObject({
      text: "not listening",
      before: { value: "listening" },
    });
    expect(valueAt(h, "listener", again).text).toBe("listening");
    // Each value points to the step that set it.
    const setBy = valueAt(h, "listener", stopped).setBy!;
    expect(items[setBy.item].item.step).toBe("dispose");
  });

  test("before any report, nothing is known", () => {
    const first = h.changes(SM)[0].source.at;
    for (const x of h.at(SM, first - 0.01).holdings) {
      expect(x.value).toBeNull();
      expect(x.text).toBe(NOT_KNOWN);
    }
  });

  test("memory goes loading, then signed out", () => {
    expect(valuesOf(h, "session").slice(0, 2)).toEqual([
      "loading",
      "signed out",
    ]);
  });

  test("each key goes being read, then empty, while its read is out", () => {
    for (const key of ["jwt", "refresh"]) {
      expect(valuesOf(h, key).slice(0, 2)).toEqual(["being read", "empty"]);
      const asked = when(h, key, "being read");
      const answered = when(h, key, "empty");
      expect(asked).toBeLessThan(answered);
      expect(h.at(SM, asked).open).toEqual([
        expect.objectContaining({ holding: key, what: "read" }),
      ]);
      expect(h.at(SM, answered).open).toEqual([]);
    }
  });

  test("what the document held is not known once the page leaves it, until reported again", () => {
    const left = h
      .changes(SM)
      .find((c) => c.holding === "session" && c.value === null)!;
    const at = valueAt(h, "session", left.source.at);
    expect(at).toMatchObject({
      text: NOT_KNOWN,
      before: { value: "signed out" },
    });
    expect(items[left.source.item].item.newDocument).toBe(true);
    // The stored keys outlive the document.
    expect(valueAt(h, "jwt", left.source.at).text).toBe("empty");
  });
});

describe("the first-load race", () => {
  const RACE = "first load is still reading";
  test("without the fix, memory and storage end the sign-in out of step", () => {
    const { holdings: h, actionEnd } = load(
      "../../projects/convex-auth/stories/first-load-race/main.ndjson",
    );
    const end = actionEnd(RACE);
    const at = h.at(SM, end);
    expect(valueAt(h, "session", end).text).toBe("signed out");
    expect(valueAt(h, "jwt", end).text).toBe("tokens 1");
    expect(h.pages(SM)).toEqual(["page:p1"]);
    expect(at.agree).toEqual([
      expect.objectContaining({ values: ["none", "1"], differ: true }),
    ]);
  });

  test("the listener is tied to the store it listens on, only while listening", () => {
    const { holdings: h } = load(
      "../../projects/convex-auth/stories/first-load-race/main.ndjson",
    );
    const listening = when(h, "listener", "listening");
    const stopped = when(h, "listener", "not listening");
    expect(valueAt(h, "listener", listening).tie).toBe("store:local");
    expect(valueAt(h, "listener", stopped).tie).toBeNull();
  });

  test("a difference is settled only when no call is open and the operations that set the pair have ended", () => {
    const { holdings: h } = load(
      "../../projects/convex-auth/stories/first-load-race/main.ndjson",
    );
    const agreeAt = (t: number) => h.at(SM, t).agree[0];
    // The refresh's new tokens are in storage before memory has them.
    for (const t of [16.01, 16.3, 16.6]) {
      expect(agreeAt(t)).toMatchObject({ differ: true, settled: false });
    }
    // The race: memory signed out, storage tokens 1, until the reload.
    for (const t of [33.39, 34, 34.7])
      expect(agreeAt(t)).toMatchObject({
        values: ["none", "1"],
        differ: true,
        settled: true,
      });
    const fix = load(
      "../../projects/convex-auth/stories/first-load-race/fix-3e952bb.ndjson",
    ).holdings;
    for (const t of [31.6, 32.5, 34.6])
      expect(fix.at(SM, t).agree[0]).toMatchObject({ settled: false });
  });

  test("with 3e952bb, they end the sign-in in step, and the recording too", () => {
    const {
      holdings: h,
      end,
      actionEnd,
    } = load(
      "../../projects/convex-auth/stories/first-load-race/fix-3e952bb.ndjson",
    );
    // When the sign-in's last storage call was answered: its write is still
    // out when the action ends, so the stored value is not known then.
    const settled = h
      .changes(SM)
      .map((c) => c.source.at)
      .find((t) => t >= actionEnd(RACE) && h.at(SM, t).open.length === 0)!;
    expect(h.at(SM, actionEnd(RACE)).agree[0].differ).toBeNull();
    for (const t of [settled, end]) {
      const [agree] = h.at(SM, t).agree;
      expect(agree.differ).toBe(false);
      expect(agree.values[0]).toBe(agree.values[1]);
    }
  });
});

describe("the rules", () => {
  // A small table on made-up items: the model knows no project.
  const item = (
    at: number,
    step: string,
    detail: Record<string, string | number | boolean | null>,
  ): PlacedItem => ({
    at,
    run: null,
    item: {
      time: at,
      kind: "step",
      part: "p",
      text: step,
      tone: "normal",
      step,
      report: { step, detail },
      op: "page|load1|1",
    },
  });
  const rules: HoldingsTable = {
    holders: {
      p: [
        {
          id: "box",
          name: "the box",
          kind: "key",
          sets: [
            { step: "put.asked", value: "being put: {n}" },
            {
              step: "put.done",
              value: "holds {asked.n}",
              compare: "{asked.n}",
            },
            { step: "look", value: "holds {n}", compare: "{n}" },
          ],
          calls: [
            {
              asked: { step: "put.asked" },
              answered: { step: "put.done" },
              match: ["call"],
              what: "put {n}",
            },
          ],
        },
      ],
    },
  };

  test("an answer takes what was asked from its question, paired by the match fields", () => {
    const h = holdingsOf(
      [
        item(1, "put.asked", { call: 1, n: 7 }),
        item(2, "put.asked", { call: 2, n: 8 }),
        item(3, "put.done", { call: 1 }),
        item(4, "put.done", { call: 2 }),
      ],
      rules,
    );
    expect(h.at("p", 2.5).open.map((c) => c.what)).toEqual(["put 7", "put 8"]);
    expect(h.at("p", 3).holdings[0]).toMatchObject({
      text: "holds 7",
      before: { value: "being put: 8" },
    });
    expect(h.at("p", 3).open.map((c) => c.what)).toEqual(["put 8"]);
    expect(h.at("p", 4).holdings[0].compare).toBe("8");
  });

  test("each page holds its own, and a page must be named when there are several", () => {
    const on = (page: string, p: PlacedItem): PlacedItem => ({
      ...p,
      item: { ...p.item, op: `${page}|load1|1` },
    });
    const h = holdingsOf(
      [
        on("tab1", item(1, "look", { n: 1 })),
        on("tab2", item(2, "look", { n: 2 })),
      ],
      rules,
    );
    expect(h.pages("p")).toEqual(["tab1", "tab2"]);
    expect(h.at("p", 3, "tab1").holdings[0].text).toBe("holds 1");
    expect(h.at("p", 3, "tab2").holdings[0].text).toBe("holds 2");
    expect(() => h.at("p", 3)).toThrow(/2 pages/);
  });

  test("a rule whose fields the report lacks does not apply, and no value is made up", () => {
    const h = holdingsOf([item(1, "look", {})], rules);
    expect(h.at("p", 2).holdings[0].value).toBeNull();
  });
});
