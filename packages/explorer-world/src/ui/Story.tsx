/**
 * A story (`model/story.ts`), told over the world: a caption at the top of
 * the left column, above the play-by-play, with the stop's words, Back and
 * Next, "Play to next" and Exit. Keys: `]` next, `[` back, `p` play to next.
 *
 * "Play to next" goes line by line: each line reported between this stop
 * and the next (`stretch`) is a beat of {@link BEAT} seconds, with time held
 * at that line, the line lit in the list, and, while the camera follows the
 * story, the camera on what that line changes (`frameChange`). Pressing it
 * again, or Space, pauses on the beat; again resumes. The next stop's line
 * ends it, shown as Next shows it.
 *
 * On Next or Back, time goes to the stop's line and holds; the list shows
 * the line; the stop's thing is selected, opened up if it has an inside,
 * and the camera goes to frame it, unless it is already open (`show`).
 * Exit leaves time, selection and camera where they are.
 *
 * A story that starts with a press has a button that presses that control;
 * it binds to the lines of that press as they arrive. Until a stop's line
 * has arrived it reads as waiting for the code; a stop whose pin or check
 * did not hold in this run says so.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { requestAction, useControls } from "../controls.ts";
import { playByPlayOf, type PlayLine } from "../model/playByPlay.ts";
import {
  bindStory,
  playUntil,
  pressSections,
  stopTime,
  stretch,
  type BoundStop,
  type Holds,
  type Story as StoryOf,
} from "../model/story.ts";
import { discRadius } from "../scene/Inside.tsx";
import {
  cancelChangeFrame,
  changeAt,
  frameChange,
  freeRect,
} from "../scene/storyFocus.ts";
import { titleOf } from "../scene/Inside.tsx";
import { heldAt } from "../insides.ts";
import { NOT_KNOWN } from "../model/holdings.ts";
import { project, usePlayback, world } from "../store.ts";

interface StoryState {
  /** The list of stories is open. */
  menu: boolean;
  story: StoryOf | null;
  /** The stop shown; -1 before the first. */
  at: number;
  /** Presses of the story's control there were before it pressed it. */
  skip: number;
  /** The stop the viewer went to that had not arrived: it is gone to when it does. */
  pending: number | null;
  /**
   * Whether Next and Back take the camera to the stop. Off, the camera
   * stays wherever the viewer put it, through the whole story. Remembered.
   */
  camera: boolean;
  /** The part the shown stop opened up, while the story shows it. */
  staged: string | null;
  /** The shown stop is about something other than the part open, and the camera did not go. */
  elsewhere: boolean;
  /** "Play to next" under way: the beat shown (from 0) of how many, and whether it is paused. */
  beat: { at: number; of: number; paused: boolean; line: PlayLine } | null;
}

const CAMERA_KEY = "explorer.story.camera";

function readCamera(): boolean {
  try {
    return localStorage.getItem(CAMERA_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Turns the camera's following of the story on or off; it moves nothing now. */
export function setStoryCamera(on: boolean) {
  useStory.setState({ camera: on });
  try {
    localStorage.setItem(CAMERA_KEY, on ? "1" : "0");
  } catch {
    // A page without storage keeps it for this visit only.
  }
}

export const useStory = create<StoryState>(() => ({
  menu: false,
  story: null,
  at: -1,
  skip: 0,
  pending: null,
  camera: readCamera(),
  staged: null,
  elsewhere: false,
  beat: null,
}));

/** The part a look names: `prefix*` is the first of the line's parts that starts so. */
function lookPart(name: string, b: BoundStop): string | null {
  if (!name.endsWith("*")) return world.index.part.has(name) ? name : null;
  const prefix = name.slice(0, -1);
  const lines = [b.line, b.to].filter(Boolean) as PlayLine[];
  return (
    lines.flatMap((l) => l.parts).find((p) => p.startsWith(prefix)) ??
    [...world.index.part.keys()].find((p) => p.startsWith(prefix)) ??
    null
  );
}

let listSeq = 0;

/**
 * Shows a bound stop: time at its line, held; the line in the list; its
 * thing selected. Next, Back and arrival by "play to next" all show a stop
 * so:
 * - in the part already open: nothing closes, the camera stays;
 * - elsewhere, with `camera`: the camera takes the viewer there (a part
 *   with an inside always opens up, from the story's one direction);
 * - elsewhere, without `camera`: the stage is left as it is, and the
 *   caption says the stop is elsewhere and offers "Go there".
 */
export function show(b: BoundStop, camera: boolean) {
  const t = stopTime(b);
  if (t === null || !b.line) return;
  const s = usePlayback.getState();
  s.setTime(t);
  s.pause();
  const look = b.stop.look;
  const part = look ? lookPart(look.part, b) : null;
  const target = part ? { type: "part" as const, id: part } : b.line.target;
  const opens = part !== null && (look?.open || discRadius(part) > 0);
  const here = part !== null && part === s.openedOn;
  const elsewhere = !here && s.openedOn !== null && !camera;
  if (here) useStory.setState({ staged: part, elsewhere: false });
  else if (elsewhere) useStory.setState({ elsewhere: true });
  else {
    if (target) s.select(target);
    if (camera && part) {
      if (opens) s.openUp(part, true);
      else s.flyTo({ type: "part", id: part });
    }
    useStory.setState({
      staged: camera && opens ? part : null,
      elsewhere: false,
    });
  }
  usePlayback.setState({
    listTo: { line: b.line.id, section: b.line.section, seq: ++listSeq },
  });
}

/** How long a beat of "play to next" holds its line (s of wall time). */
export const BEAT = 1.1;

/** The beats of "play to next" under way. */
let run: {
  /** The stretch's lines; the last is the next stop's. */
  lines: PlayLine[];
  /** The next stop. */
  next: number;
  /** The beat shown; -1 before the first. */
  k: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** The time the beat holds, to tell when the viewer moved time. */
  time: number;
  /** The beats are moving time themselves. */
  moving: boolean;
} | null = null;

/** Ends "play to next" where it is; the world stays as it is. */
export function stopBeats() {
  if (run?.timer) clearTimeout(run.timer);
  run = null;
  if (useStory.getState().beat) useStory.setState({ beat: null });
}

/** The bound story now, as the story shows it. */
function boundNow() {
  const st = useStory.getState();
  return st.story
    ? bindStory(st.story, playByPlayOf(world), {
        skip: st.skip,
        held: heldText,
      })
    : null;
}

/**
 * The holdings the story names, at any of its stops (`holdings`, and the
 * holdings its checks read), as "part#id"; null while no story is on.
 */
export function storyHoldings(): Set<string> | null {
  const st = useStory.getState();
  if (!st.story) return null;
  const out = new Set<string>();
  for (const stop of st.story.stops) {
    for (const h of stop.holdings ?? []) out.add(`${h.part}#${h.id}`);
    for (const c of stop.checks ?? [])
      if (c.held) out.add(`${c.held.part}#${c.held.id}`);
  }
  return out;
}

/**
 * The stretch of shown time the story walks, from its first stop's line to
 * its last, while a story is on and has lines; else null.
 */
export function storySpan(): [number, number] | null {
  const b = boundNow();
  if (!b) return null;
  const ends = b.stops.flatMap((x) => [x.line, x.to]).filter(Boolean);
  if (!ends.length) return null;
  const at = ends.map((l) => l!.at);
  return [Math.min(...at), Math.max(...at)];
}

/** Shows the next beat, or arrives at the next stop after the last. */
function beat() {
  const r = run;
  if (!r) return;
  r.timer = null;
  r.k++;
  const line = r.lines[r.k];
  if (!line || r.k === r.lines.length - 1) {
    const b = boundNow();
    stopBeats();
    if (!b?.stops[r.next]?.line) return;
    useStory.setState({ at: r.next, pending: null });
    show(b.stops[r.next], useStory.getState().camera);
    return;
  }
  const s = usePlayback.getState();
  r.time = line.at + 0.02;
  r.moving = true;
  s.pause();
  s.setTime(r.time);
  usePlayback.setState({
    listTo: { line: line.id, section: line.section, seq: ++listSeq },
  });
  r.moving = false;
  // The story's own framing waits for a stop; a beat frames its own line.
  cancelChangeFrame();
  const st = useStory.getState();
  const open = usePlayback.getState().openedOn;
  if (st.camera && !st.elsewhere && open) frameChange(changeAt(line, open));
  useStory.setState({
    beat: { at: r.k, of: r.lines.length - 1, paused: false, line },
  });
  r.timer = setTimeout(beat, BEAT * 1000);
}

/** "Play to next": starts the beats from stop `i`, or pauses or resumes them. */
function playOrPause(i: number) {
  if (run) {
    const paused = run.timer === null;
    if (paused) beat();
    else {
      clearTimeout(run.timer!);
      run.timer = null;
      const b = useStory.getState().beat;
      if (b) useStory.setState({ beat: { ...b, paused: true } });
    }
    return;
  }
  const b = boundNow();
  if (!b) return;
  const lines = stretch(b, i);
  const next = b.stops.findIndex(
    (x, j) => j > i && x.line !== undefined && x.line === lines.at(-1),
  );
  if (!lines.length) return;
  if (next < 0) {
    // A span with no next stop: the beats end at the span's last line.
    run = {
      lines: [...lines, lines.at(-1)!],
      next: -1,
      k: -1,
      timer: null,
      time: 0,
      moving: false,
    };
  } else run = { lines, next, k: -1, timer: null, time: 0, moving: false };
  beat();
}

const MARK: Record<Holds, string> = { holds: "✓", missing: "!", waiting: "…" };

/** A holding's words at a moment (`model/holdings.ts`). */
export const heldText = (part: string, id: string, t: number) =>
  heldAt(part, id, t)?.text ?? null;

/**
 * The holdings a stop watches, each before → after: its words at the stop
 * before (just before this stop's line, for the first), and at this stop.
 */
function HeldAtStop({ bound, i }: { bound: BoundStop[]; i: number }) {
  const b = bound[i];
  const t = stopTime(b);
  if (t === null || !b.stop.holdings?.length) return null;
  let from: number | null = null;
  for (let j = i - 1; j >= 0 && from === null; j--) from = stopTime(bound[j]);
  const was = from ?? b.line!.at - 1e-3;
  return (
    <ul className="held">
      {b.stop.holdings.map((r) => {
        const now = heldAt(r.part, r.id, t);
        if (!now) return null;
        const before = heldAt(r.part, r.id, was)?.text ?? NOT_KNOWN;
        return (
          <li key={`${r.part}#${r.id}`}>
            <span className="name">{now.name}:</span>{" "}
            {before !== now.text ? (
              <>
                <span className="was">{before}</span> →{" "}
                <span className="now">{now.text}</span>
              </>
            ) : (
              <span className="same">{now.text}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The open part's title, while a story shows it: one heading at the top
 * middle of the window's free rectangle, so the part is always named in
 * the same place, whatever the camera frames. The disc's own title is not
 * drawn meanwhile (`Inside.tsx`).
 */
export function RoomSign() {
  const story = useStory((s) => s.story);
  const open = usePlayback((s) => s.open);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const el = box.current;
      const r = freeRect();
      if (!el || !r) return;
      const canvas = document.querySelector("canvas")?.getBoundingClientRect();
      const left = (canvas?.left ?? 0) + (r.left + r.right) / 2;
      // Over the camera's free rectangle, at the window's top edge: the
      // story frames its changes below it.
      const top = (canvas?.top ?? 0) + 14;
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px) translateX(-50%)`;
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [story, open]);
  if (!story || !open) return null;
  const { label, path } = titleOf(open);
  return (
    <div className="room-sign" ref={box} aria-label={`Open: ${label}`}>
      <span className="label">{label}</span>
      {path && <span className="path">{path}</span>}
    </div>
  );
}

export function Story() {
  const { menu, story, at, skip, pending, camera, staged, elsewhere, beat } =
    useStory();
  const openedOn = usePlayback((s) => s.openedOn);
  usePlayback((s) => s.version);
  const controls = useControls();
  const sections = playByPlayOf(world);
  const bound = useMemo(
    () => (story ? bindStory(story, sections, { skip, held: heldText }) : null),
    [story, sections, skip],
  );
  const [pressed, setPressed] = useState(false);

  const go = (i: number, camera = true) => {
    if (!bound) return;
    const j = Math.max(-1, Math.min(i, bound.stops.length - 1));
    stopBeats();
    const b = bound.stops[j];
    useStory.setState({
      at: j,
      pending: b && b.status === "waiting" ? j : null,
    });
    if (b) show(b, camera && useStory.getState().camera);
  };

  // A stop gone to before its line arrived: shown when it does.
  useEffect(() => {
    if (!bound || pending === null) return;
    const b = bound.stops[pending];
    if (b?.line) {
      useStory.setState({ pending: null });
      show(b, useStory.getState().camera);
    }
  }, [bound, pending]);

  // The viewer moved time or played it: the beats end where they are.
  useEffect(() => {
    const off = usePlayback.subscribe((s) => {
      if (!run || run.k < 0 || run.moving) return;
      if (s.playing || Math.abs(s.time - run.time) > 1e-6) stopBeats();
    });
    return () => {
      off();
      stopBeats();
    };
  }, []);

  const playToNext = () => {
    if (!bound || at < 0 || !bound.stops[at]?.line) return;
    playOrPause(at);
  };

  // Keys that the world does not use: `]` next, `[` back, `p` play to next.
  useEffect(() => {
    if (!story) return;
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /input|textarea|select/i.test(t.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "]") go(at + 1);
      else if (e.key === "[") go(at - 1);
      else if (e.key === "p" || e.key === "P") playToNext();
    };
    // Space pauses or resumes the beats, before the playback's Space sees it.
    const space = (e: KeyboardEvent) => {
      if (e.key !== " " || !run) return;
      const t = e.target as HTMLElement | null;
      if (t && /input|textarea|select/i.test(t.tagName)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      playOrPause(useStory.getState().at);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keydown", space, true);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keydown", space, true);
    };
  });

  const stories = project.source.stories ?? [];

  if (menu && !story)
    return (
      <aside className="story story-menu panel" aria-label="Stories">
        <header>
          <span>Stories</span>
          <button
            className="close"
            onClick={() => useStory.setState({ menu: false })}
            aria-label="Close the stories"
          >
            ×
          </button>
        </header>
        <ul>
          {stories.map((s) => (
            <li key={s.id}>
              <button
                onClick={(e) => {
                  e.currentTarget.blur();
                  setPressed(false);
                  useStory.setState({
                    menu: false,
                    story: s,
                    at: -1,
                    skip: 0,
                    pending: null,
                  });
                }}
              >
                <span className="title">{s.title}</span>
                {s.about && <span className="about">{s.about}</span>}
              </button>
            </li>
          ))}
        </ul>
      </aside>
    );

  if (!story || !bound) return null;

  const b = at >= 0 ? bound.stops[at] : null;
  const n = bound.stops.length;
  const press = story.press;
  const action = press
    ? controls.state?.actions.find((a) => a.id === press.action)
    : undefined;
  const busy =
    controls.asking === press?.action || controls.state?.busy === press?.action;
  const pressNow = () => {
    if (!press) return;
    useStory.setState({
      skip: pressSections(story, playByPlayOf(world)).length,
    });
    setPressed(true);
    void requestAction(press.action);
  };
  const pressState = !press
    ? null
    : busy
      ? "The page is doing it; the lines come in as the code reports them."
      : bound.section
        ? bound.section.closed
          ? pressed
            ? "Done. The stops are bound to the lines of this press."
            : "The stops are bound to the last time it was pressed. Press again to see a new run."
          : "The lines come in as the code reports them."
        : `Waiting for ${press.label}.`;

  const lineSaid = (l: PlayLine) => (
    <span className="said">
      <span className="who">{l.who}</span> {l.text}
    </span>
  );

  return (
    <>
      <RoomSign />
      <aside className="story panel" aria-label={`Story: ${story.title}`}>
        <header>
          <span className="title">{story.title}</span>
          <span className="count">
            {at < 0 ? `${n} stops` : `${at + 1} / ${n}`}
          </span>
          <button
            className="close"
            onClick={() => {
              stopBeats();
              useStory.setState({
                story: null,
                at: -1,
                pending: null,
                staged: null,
                elsewhere: false,
              });
            }}
            title="Exit the story; the world stays as it is"
          >
            Exit
          </button>
        </header>
        {press && (at < 0 || !bound.section) && (
          <div className="press">
            <button
              onClick={(e) => {
                e.currentTarget.blur();
                pressNow();
              }}
              disabled={busy || action?.enabled === false}
              title={action?.reason ?? undefined}
            >
              Press {press.label}
            </button>
            <span className="state">{pressState}</span>
          </div>
        )}
        {at < 0 ? (
          story.about && <p className="say">{story.about}</p>
        ) : b ? (
          <>
            <p className={`say${b.status === "note" ? " note" : ""}`}>
              {b.stop.say}
            </p>
            {b.status === "note" ? (
              <p className="status note">
                A note: not something the code reported.
              </p>
            ) : b.status === "missing" ? (
              <p className="status missing">This did not happen in this run.</p>
            ) : b.status === "waiting" ? (
              <p className="status waiting">Waiting for the code.</p>
            ) : (
              <p className="status reported">
                {b.to ? "From " : ""}
                {lineSaid(b.line!)}
                {b.to && <> to {lineSaid(b.to)}</>}
              </p>
            )}
            {beat && (
              <p className={`beat${beat.paused ? " paused" : ""}`}>
                <span className="of">
                  Line {beat.at + 1} of {beat.of}
                  {beat.paused ? ", paused" : ""}:
                </span>{" "}
                {lineSaid(beat.line)}
              </p>
            )}
            {b.status === "holds" && <HeldAtStop bound={bound.stops} i={at} />}
            {b.stop.look?.inside && b.status !== "missing" && (
              <p className="inside">
                Inside: <code>{b.stop.look.inside}</code>
              </p>
            )}
            {b.checks.length > 0 && (
              <ul className="checks">
                {b.checks.map((c, i) => (
                  <li key={i} className={c.status}>
                    <span className="mark" aria-hidden>
                      {MARK[c.status]}
                    </span>
                    {c.check.say}
                    {c.status === "missing" && (
                      <span className="why">
                        {" "}
                        This did not hold in this run.
                      </span>
                    )}
                    {c.status === "waiting" && (
                      <span className="why"> Waiting for the code.</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}
        {b?.line && elsewhere && (
          <p className="left">
            This stop is about another part; the view is left as it is.
          </p>
        )}
        {/* While "Play to next" frames each line, the view is the story's. */}
        {b?.line && !elsewhere && !beat && staged && openedOn !== staged && (
          <p className="left">
            You have left this stop's view.{" "}
            <button
              onClick={(e) => {
                e.currentTarget.blur();
                show(b, true);
              }}
            >
              Back to this stop
            </button>
          </p>
        )}
        <div className="camera">
          <label title="Whether Next and Back take the camera to the stop">
            <input
              type="checkbox"
              checked={camera}
              onChange={(e) => {
                setStoryCamera(e.currentTarget.checked);
                e.currentTarget.blur();
              }}
            />
            Camera follows the story
          </label>
          {(!camera || elsewhere) && b?.line && (
            <button
              className="go"
              onClick={(e) => {
                e.currentTarget.blur();
                show(b, true);
              }}
              title="Take the camera to this stop, this once"
            >
              Go there
            </button>
          )}
        </div>
        <footer>
          <button
            onClick={(e) => {
              e.currentTarget.blur();
              go(at - 1);
            }}
            disabled={at < 0}
            title="Back ([)"
          >
            Back
          </button>
          <button
            onClick={(e) => {
              e.currentTarget.blur();
              playToNext();
            }}
            disabled={
              !beat &&
              (at < 0 || !b?.line || playUntil(bound.stops, at) === null)
            }
            title={
              beat
                ? "Pause or resume, on this line (p or Space)"
                : "Play line by line from this stop to the next, then hold (p)"
            }
          >
            {!beat ? "Play to next" : beat.paused ? "Resume" : "Pause"}
          </button>
          <button
            onClick={(e) => {
              e.currentTarget.blur();
              go(at + 1);
            }}
            disabled={at >= n - 1}
            title="Next (])"
          >
            {at < 0 ? "Begin" : "Next"}
          </button>
        </footer>
      </aside>
    </>
  );
}
