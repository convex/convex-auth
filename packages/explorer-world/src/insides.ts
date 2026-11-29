/**
 * The insides of the parts of the current project, and what its parts have
 * done in the current recording, computed once per timeline.
 */
import { doneIn, type Done } from "./model/done.ts";
import type { PartInside } from "./model/inside.ts";
import type { Timeline } from "./model/schedule.ts";
import {
  holdingsOf,
  NOT_KNOWN,
  type HoldingAt,
  type Holdings,
  type PartHoldings,
  type Source,
} from "./model/holdings.ts";
import { allLines, playByPlayOf, type PlayLine } from "./model/playByPlay.ts";
import { placementOf } from "./scene/look.ts";
import {
  heldSlots,
  layInside,
  type InsideLayout,
} from "./model/insideLayout.ts";
import { project, world } from "./store.ts";

/** What the project says of a part's inside, if anything. */
export const insideOf = (id: string): PartInside | undefined =>
  project.source.inside?.parts[id];

const cache = new WeakMap<Timeline, Done>();

/** What running code did, in the current recording. */
export function done(): Done {
  let d = cache.get(world.timeline);
  if (!d) {
    d = doneIn(world.recording, world.timeline, project.source.inside);
    cache.set(world.timeline, d);
  }
  return d;
}

const heldCache = new WeakMap<Timeline, Holdings | null>();

/** What the parts hold in the current recording, when the project says. */
export function held(): Holdings | null {
  let h = heldCache.get(world.timeline);
  if (h === undefined) {
    const table = project.source.holdings;
    h = table ? holdingsOf(world.timeline.items, table) : null;
    heldCache.set(world.timeline, h);
  }
  return h;
}

/**
 * What a part holds at shown time `t`, if it holds anything: on the page
 * that changed what it holds last by then (a recording with two tabs has a
 * page each).
 */
export function holdingsAt(part: string, t: number): PartHoldings | null {
  const h = held();
  if (!h || !h.parts.includes(part)) return null;
  const pages = h.pages(part);
  if (pages.length <= 1) return h.at(part, t);
  let page = pages[0];
  let last = -Infinity;
  for (const p of pages) {
    const at = h
      .changes(part, p)
      .filter((c) => c.source.at <= t)
      .at(-1)?.source.at;
    if (at !== undefined && at > last) [page, last] = [p, at];
  }
  return h.at(part, t, page);
}

const layouts = new WeakMap<Timeline, Map<string, InsideLayout | null>>();

/**
 * A part's opened disc (`model/insideLayout.ts`), with what it holds: the
 * same for the scene, the camera and the card, per recording (its
 * holdings' blocks are as wide as the values it gives them).
 */
export function layoutOf(part: string): InsideLayout | null {
  let byPart = layouts.get(world.timeline);
  if (!byPart) layouts.set(world.timeline, (byPart = new Map()));
  if (byPart.has(part)) return byPart.get(part)!;
  const inside = insideOf(part);
  let lay: InsideLayout | null = null;
  if (inside) {
    const table = project.source.holdings;
    const defs = table?.holders[part] ?? [];
    const h = held();
    const changes = h
      ? h.pages(part).flatMap((page) => h.changes(part, page))
      : [];
    const slots = heldSlots(defs, changes, NOT_KNOWN, (id) =>
      world.index.part.has(id),
    );
    const pairs = (table?.agree ?? [])
      .map((a) => a.pair.map((r) => r.split("#")) as [string[], string[]])
      .filter(([a, b]) => a[0] === part && b[0] === part)
      .map(([a, b]): [string, string] => [a[1], b[1]]);
    // Which way the parts its holdings are tied to or called by stand.
    const bearing: Record<string, number> = {};
    const own = placementOf(part);
    for (const c of changes) {
      const other =
        c.tie && world.index.part.has(c.tie)
          ? c.tie
          : c.source.reporter !== part
            ? c.source.reporter
            : null;
      const p = other ? placementOf(other) : null;
      if (own && p && bearing[c.holding] === undefined)
        bearing[c.holding] = Math.sign(p.position[0] - own.position[0]);
    }
    lay = layInside(inside, slots, pairs, bearing);
  }
  byPart.set(part, lay);
  return lay;
}

/** One holding of a part at shown time `t`. */
export function heldAt(part: string, id: string, t: number): HoldingAt | null {
  return holdingsAt(part, t)?.holdings.find((h) => h.id === id) ?? null;
}

/** Whether a line of the play-by-play is a report that set it. */
const sameReport = (line: PlayLine, s: Source) =>
  line.step === s.step &&
  line.reporter === s.reporter &&
  Math.abs(line.at - s.at) < 1e-6;

/** The line of the play-by-play a report that set a holding is, if listed. */
export function lineOf(s: Source): PlayLine | null {
  return allLines(playByPlayOf(world)).find((l) => sameReport(l, s)) ?? null;
}

const setters = new WeakMap<Timeline, Map<string, Source[]>>();

/** Whether a line of the play-by-play set a part's holding `id`, ever. */
export function setsHolding(line: PlayLine, part: string, id: string): boolean {
  let byKey = setters.get(world.timeline);
  if (!byKey) setters.set(world.timeline, (byKey = new Map()));
  const key = `${part}#${id}`;
  let list = byKey.get(key);
  if (!list) {
    const h = held();
    list = h
      ? h
          .pages(part)
          .flatMap((p) => h.changes(part, p))
          .filter((c) => c.holding === id)
          .map((c) => c.source)
      : [];
    byKey.set(key, list);
  }
  return list.some((s) => sameReport(line, s));
}

/**
 * The places of `part` whose code reported a line in `from`..`to` (shown
 * time): the members that take part in that stretch.
 */
export function placesReporting(
  part: string,
  from: number,
  to: number,
): Set<string> {
  const lay = layoutOf(part);
  const out = new Set<string>();
  if (!lay) return out;
  for (const h of done().hits.get(part) ?? []) {
    if (h.at < from - 1e-6 || h.at > to + 1e-6) continue;
    for (const s of h.sites) {
      const place = lay.sites.find((x) => x.id === s)?.place;
      if (place) out.add(place);
    }
  }
  return out;
}
