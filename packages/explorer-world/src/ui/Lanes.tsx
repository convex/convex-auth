/**
 * A story at a glance (`model/lanes.ts`): while a story is on, a strip
 * along the bottom with a row for each thing the story is about and a
 * column for each reported line of its stretch, in the order they
 * happened. A row shows its value where it changes and a bar where it
 * holds; above the columns stand the stops, numbered. The column at the
 * playhead is lit. Hover a column for its line; click it to go there;
 * click a stop's number to go to the stop.
 */
import { useEffect, useMemo, useState } from "react";
import { holdingsAt } from "../insides.ts";
import { columnAt, lanesOf, type LaneRun } from "../model/lanes.ts";
import { allLines, playByPlayOf } from "../model/playByPlay.ts";
import { bindStory } from "../model/story.ts";
import { usePlayback, world } from "../store.ts";
import { heldText, show, useStory } from "./Story.tsx";

/** The left edge: right of the left column, or of the story's caption. */
function leftEdge(): number {
  const edges = [".playlist", ".story:not(.story-menu)"].map(
    (s) => document.querySelector(s)?.getBoundingClientRect().right ?? 0,
  );
  return Math.max(18, ...edges.map((r) => (r ? r + 12 : 0)));
}

let listSeq = 0;

/** How many tints a row's values cycle through. */
const TINTS = 4;

/**
 * A tint for each distinct value of a row, in the order the values first
 * appear: the same value always the same tint, so a change shows without
 * reading. A tint means nothing more.
 */
function tintsOf(runs: LaneRun[]): Map<string, number> {
  const tints = new Map<string, number>();
  for (const r of runs)
    if (r.value !== null && !r.open && !tints.has(r.value))
      tints.set(r.value, tints.size % TINTS);
  return tints;
}

/** The first sentence of a stop's words. */
const firstSentence = (say: string) =>
  /^.*?[.!?](?=\s|$)/.exec(say)?.[0] ?? say;

export function Lanes() {
  const { story, skip } = useStory();
  usePlayback((s) => s.version);
  const time = usePlayback((s) => s.time);
  const sections = playByPlayOf(world);
  const lanes = useMemo(() => {
    if (!story) return null;
    const bound = bindStory(story, sections, { skip, held: heldText });
    const lines = story.press
      ? (bound.section?.lines ?? [])
      : allLines(sections);
    return lanesOf(bound, lines, holdingsAt);
  }, [story, sections, skip]);
  const [left, setLeft] = useState(350);
  useEffect(() => {
    const place = () => setLeft(leftEdge());
    place();
    const t = setInterval(place, 500);
    window.addEventListener("resize", place);
    return () => {
      clearInterval(t);
      window.removeEventListener("resize", place);
    };
  }, []);

  if (!story || !lanes) return null;
  const n = lanes.columns.length;
  const lit = columnAt(lanes, time);
  const col = (from: number, to = from) => `${from + 2} / ${to + 3}`;

  const goToLine = (i: number) => {
    const line = lanes.columns[i].line;
    const s = usePlayback.getState();
    s.setTime(line.at + 0.02);
    s.pause();
    usePlayback.setState({
      listTo: { line: line.id, section: line.section, seq: ++listSeq },
    });
  };
  const goToStop = (index: number) => {
    const st = useStory.getState();
    if (!st.story) return;
    const b = bindStory(st.story, playByPlayOf(world), {
      skip: st.skip,
      held: heldText,
    }).stops[index];
    if (!b?.line) return;
    useStory.setState({ at: index, pending: null });
    show(b, st.camera);
  };
  const runTitle = (name: string, r: LaneRun) =>
    `${name}: ${r.text}${r.note ? ` (${r.note})` : ""}${
      r.open ? `; asked to ${r.open}, not answered yet` : ""
    }`;

  return (
    <section
      className="lanes panel"
      style={{ left }}
      aria-label="The story at a glance"
    >
      <div
        className="grid"
        style={{
          gridTemplateColumns: `minmax(9em, max-content) repeat(${n}, minmax(0, 1fr))`,
          gridTemplateRows: `auto repeat(${lanes.lanes.length}, 2em)`,
        }}
      >
        {/* The column at the playhead, under everything. */}
        {lit >= 0 && (
          <div
            className="playhead"
            style={{ gridColumn: col(lit), gridRow: "1 / -1" }}
          />
        )}
        {lanes.stops.map((s) => (
          <button
            key={s.index}
            className={`stop${s.to > s.from ? " span" : ""}${
              lit >= s.from && lit <= s.to ? " here" : ""
            }`}
            style={{ gridColumn: col(s.from, s.to), gridRow: 1 }}
            onClick={(e) => {
              e.currentTarget.blur();
              goToStop(s.index);
            }}
            title={`Stop ${s.n}: ${firstSentence(story.stops[s.index].say)}`}
          >
            {s.n}
          </button>
        ))}
        {lanes.lanes.map((lane, r) => (
          <div
            key={`name-${r}`}
            className="name"
            style={{ gridColumn: 1, gridRow: r + 2 }}
          >
            {lane.name}
          </div>
        ))}
        {lanes.marks.flatMap((m, k) =>
          m.rows.map((r) => (
            <div
              key={`mark-${k}-${r}`}
              className="mark"
              style={{ gridColumn: col(m.from, m.to), gridRow: r + 2 }}
              title={`Out of step: ${m.name} (${m.values[0]} and ${m.values[1]})`}
            />
          )),
        )}
        {lanes.lanes.flatMap((lane, r) => {
          const tints = tintsOf(lane.runs);
          return lane.runs.map((run, k) => (
            <div
              key={`run-${r}-${k}`}
              className={`run${
                run.value === null
                  ? " unknown"
                  : run.open
                    ? " open"
                    : ` tint-${tints.get(run.value)}`
              }`}
              style={{ gridColumn: col(run.from, run.to), gridRow: r + 2 }}
              title={runTitle(lane.name, run)}
            >
              {run.value !== null && (
                <span className="text">
                  {run.text}
                  {run.note && <span className="note"> {run.note}</span>}
                </span>
              )}
            </div>
          ));
        })}
        {/* A column to hover and click, over the rows. */}
        {lanes.columns.map((c, i) => (
          <button
            key={`col-${i}`}
            className="column"
            style={{ gridColumn: col(i), gridRow: `2 / -1` }}
            title={`${c.line.who} ${c.line.text}`}
            aria-label={`${c.line.who} ${c.line.text}`}
            onClick={(e) => {
              e.currentTarget.blur();
              goToLine(i);
            }}
          />
        ))}
      </div>
    </section>
  );
}
