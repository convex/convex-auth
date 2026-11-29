/**
 * A story at a glance: what the things a story is about hold over its
 * stops, as a small table. Rows are the holdings the story's stops name;
 * columns are the reported lines of the story's stretch, in the order they
 * happened, from the first stop's line to the last stop's line, each the
 * same width. A row is cut into runs of one value; a run that is not known
 * yet is marked so, and so is one with a call asked and not answered. Pairs
 * the holdings table says should agree are marked where they are out of
 * step (differ and settled).
 *
 * Everything comes from the bound story (`story.ts`) and the holdings
 * (`holdings.ts`): nothing is shown that they do not give.
 */
import type { PartHoldings } from "./holdings.ts";
import type { PlayLine } from "./playByPlay.ts";
import { inOrder, type BoundStory, type HeldRef } from "./story.ts";

/** One column: a reported line. */
export interface LaneColumn {
  line: PlayLine;
  /** The time its values are read at: the line's own (shown s). */
  at: number;
}

/** A stretch of one row with one value. */
export interface LaneRun {
  /** The first and last column it covers (inclusive). */
  from: number;
  to: number;
  /** The value, or null when not known yet. */
  value: string | null;
  /** Its words: the value, or "not known yet". */
  text: string;
  /** A call about this holding that was asked and not yet answered, as asked ("read"). */
  open: string | null;
  /** A fact to show small beside it. */
  note: string | null;
}

export interface Lane {
  ref: HeldRef;
  /** The holding's own name. */
  name: string;
  runs: LaneRun[];
}

/** A stop, over the columns it covers. */
export interface LaneStop {
  /** Its number, from 1. */
  n: number;
  /** Its index in the story's stops. */
  index: number;
  from: number;
  to: number;
}

/** A pair out of step (differ and settled), over the columns it holds. */
export interface LaneMark {
  name: string;
  /** The rows of the pair, by index in `lanes`. */
  rows: number[];
  from: number;
  to: number;
  values: [string | null, string | null];
}

export interface Lanes {
  columns: LaneColumn[];
  lanes: Lane[];
  stops: LaneStop[];
  marks: LaneMark[];
}

/** A part's holdings at a moment, or null when it holds none. */
export type HoldingsAt = (part: string, t: number) => PartHoldings | null;

/** The holdings a story's stops name, in the order they first name them. */
export function storyHoldings(bound: BoundStory): HeldRef[] {
  const out: HeldRef[] = [];
  const add = (r: HeldRef) => {
    if (!out.some((o) => o.part === r.part && o.id === r.id))
      out.push({ part: r.part, id: r.id });
  };
  for (const s of bound.story.stops) {
    for (const h of s.holdings ?? []) add(h);
    for (const c of s.checks ?? []) if (c.held) add(c.held);
  }
  return out;
}

/**
 * The table of a bound story, or null when it has fewer than one stop with
 * a line, or names no holding.
 */
export function lanesOf(
  bound: BoundStory,
  lines: PlayLine[],
  holdingsAt: HoldingsAt,
): Lanes | null {
  const pinned = bound.stops.filter((b) => b.line);
  const refs = storyHoldings(bound);
  if (!pinned.length || !refs.length) return null;
  // The lines the story bound to, in the order it bound them.
  const ordered = inOrder(lines);
  const pos = new Map(ordered.map((l, i) => [l.id, i]));
  const ends = pinned.flatMap((b) => [b.line!, b.to ?? b.line!]);
  const first = Math.min(...ends.map((l) => pos.get(l.id) ?? Infinity));
  const last = Math.max(...ends.map((l) => pos.get(l.id) ?? -Infinity));
  if (!Number.isFinite(first) || !Number.isFinite(last)) return null;
  const stopLines = new Set(ends.map((l) => l.id));
  const columns: LaneColumn[] = ordered
    .slice(first, last + 1)
    .filter((l) => l.step !== undefined || stopLines.has(l.id))
    .map((line) => ({ line, at: line.at }));
  const colOf = new Map(columns.map((c, i) => [c.line.id, i]));

  const lanes: Lane[] = [];
  const atCache = new Map<string, PartHoldings | null>();
  const partAt = (part: string, i: number) => {
    const k = `${part}@${i}`;
    if (!atCache.has(k)) atCache.set(k, holdingsAt(part, columns[i].at));
    return atCache.get(k)!;
  };
  for (const ref of refs) {
    let name: string | null = null;
    const runs: LaneRun[] = [];
    columns.forEach((_, i) => {
      const ph = partAt(ref.part, i);
      const h = ph?.holdings.find((x) => x.id === ref.id);
      if (!h) return;
      name ??= h.name;
      const open = ph!.open.find((o) => o.holding === ref.id)?.what ?? null;
      const prev = runs.at(-1);
      if (
        prev &&
        prev.to === i - 1 &&
        prev.value === h.value &&
        prev.open === open &&
        prev.note === h.note
      )
        prev.to = i;
      else
        runs.push({
          from: i,
          to: i,
          value: h.value,
          text: h.text,
          open,
          note: h.note,
        });
    });
    if (name !== null) lanes.push({ ref, name, runs });
  }

  const stops: LaneStop[] = [];
  bound.stops.forEach((b, index) => {
    if (!b.line) return;
    const from = colOf.get(b.line.id);
    const to = colOf.get((b.to ?? b.line).id);
    if (from !== undefined && to !== undefined)
      stops.push({ n: index + 1, index, from, to });
  });

  // Out of step: each pair the table names whose two holdings are rows.
  const marks: LaneMark[] = [];
  const rowOf = (ref: string) =>
    lanes.findIndex((l) => `${l.ref.part}#${l.ref.id}` === ref);
  const parts = [...new Set(lanes.map((l) => l.ref.part))];
  columns.forEach((_, i) => {
    for (const part of parts)
      for (const a of partAt(part, i)?.agree ?? []) {
        const rows = a.pair.map(rowOf);
        if (rows.some((r) => r < 0) || !(a.differ && a.settled)) continue;
        const prev = marks.findLast((m) => m.name === a.name);
        if (
          prev &&
          prev.to === i - 1 &&
          prev.values[0] === a.values[0] &&
          prev.values[1] === a.values[1]
        )
          prev.to = i;
        else if (!(prev && prev.to === i))
          marks.push({ name: a.name, rows, from: i, to: i, values: a.values });
      }
  });
  return { columns, lanes, stops, marks };
}

/** The column at shown time `t`: the last whose line has played. */
export function columnAt(lanes: Lanes, t: number): number {
  let at = -1;
  lanes.columns.forEach((c, i) => {
    if (c.at <= t + 1e-6) at = i;
  });
  return at;
}
