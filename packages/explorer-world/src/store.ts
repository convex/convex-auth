import { create } from "zustand";
import { parseNdjson } from "./adapters/convexRecording.ts";
import { setActionEndpoint, takeControls } from "./controls.ts";
import {
  anchorTime,
  connectLive,
  LiveFeed,
  liveEdge,
  liveToken,
  playLive,
  liveUrl,
  nextStart,
  placedBehind,
  withToken,
} from "./live.ts";
import { nextStop, previousStop } from "./model/playback.ts";
import { allLines, lineStop, playByPlayOf } from "./model/playByPlay.ts";
import { selectionKeepsOpened } from "./scene/openRule.ts";
import type { World } from "./model/world.ts";
import { prepareProject, PROJECTS, worldFromEvents } from "./project.ts";
import { reportProblem } from "./problems.ts";

const params = new URLSearchParams(location.search);
const chosen = params.get("project");
const name =
  chosen && PROJECTS[chosen] ? chosen : (Object.keys(PROJECTS)[0] ?? "");
/** The project in the URL, ready to take recordings. */
export const project = prepareProject(PROJECTS[name]);

/** `?live=<url>`: the recorder's stream, for a recording still being made. */
let liveSource: URL | null = null;
try {
  liveSource = liveUrl(params.get("live"));
} catch (error) {
  reportProblem(error instanceof Error ? error.message : String(error));
}

/**
 * `?recording=<name>`: a saved recording of the project, shown only when
 * asked for by name. Without it and without `?live=`, the world is the map
 * alone, still.
 */
const recordingName = (() => {
  const asked = params.get("recording");
  if (asked === null) return null;
  if (asked in project.source.timelines) return asked;
  reportProblem(
    `No saved recording "${asked}"; the project has ${Object.keys(project.source.timelines).join(", ")}.`,
  );
  return null;
})();

/** Neither live nor a saved recording: the world waits for live mode. */
export const idle = !liveSource && recordingName === null;

/**
 * The world of the project in the URL (`?project=`), or the first one, with
 * the live recording at `?live=`, or the saved recording `?recording=`, or
 * none. Live, it is replaced as the recording grows: read it where it is
 * used, not once at the top of a module.
 */
export let world: World =
  liveSource || recordingName === null
    ? worldFromEvents(project, [], liveSource ? "live" : "none").world
    : worldFromEvents(
        project,
        parseNdjson(project.source.timelines[recordingName] ?? ""),
        recordingName,
      ).world;
export const projectName = name;

/** What the HUD shows of a live recording. */
export interface LiveStatus {
  url: string;
  connection: "connecting" | "open" | "ended" | "lost";
  /** Events received. */
  events: number;
  /** Runs that arrived late and fell before the run the playhead was in. */
  placedBehind: number;
  /**
   * Whether the lines written before the world connected are in. Until then
   * the world shows the newest state, still; after, what is new plays.
   */
  caughtUp: boolean;
}

export type Selection =
  | { type: "part"; id: string }
  | { type: "row"; table: string; id: string }
  | { type: "movement"; id: string }
  | { type: "run"; id: string }
  | { type: "op"; id: string }
  | { type: "cargo"; holder: string; table: string; row: string }
  /** What a part holds (`model/holdings.ts`), drawn on its opened disc. */
  | { type: "holding"; part: string; id: string };

/**
 * Where the camera can be asked to fly: the overview, Home, a selection, or
 * close to a part to open it up (`fixed`: from the same direction every
 * time, as a story does, rather than from where the camera is).
 */
export type FlightTarget =
  | "overview"
  | "home"
  | Selection
  | { type: "open"; id: string; fixed?: boolean };

/** What is drawn over the world besides the selection. */
export interface Overlays {
  /** Every dependency, as a thin line. */
  links: boolean;
  /** The relations between top-level islands. */
  relations: boolean;
  /** Every unresolved dependency, as a stub. */
  unresolved: boolean;
}

interface PlaybackStore {
  time: number;
  playing: boolean;
  /** The viewer paused: what arrives live does not start playback. */
  held: boolean;
  /**
   * Live, playing back from where the viewer moved time to: not following
   * live until it reaches the newest moment (`liveStep`).
   */
  replaying: boolean;
  speed: number;
  selected: Selection | null;
  /**
   * Whether the selection shows all there is on it: the panel with its full
   * detail, and its links in the source (imports, dependencies, the
   * unresolved ones). Off on each new selection: a click leads with what it
   * is and what it did.
   */
  detail: boolean;
  /** The camera follows the action until the viewer takes the controls. */
  director: boolean;
  /** The part whose inside is open now (`scene/Inside.tsx`), if any. */
  open: string | null;
  /** The open part, when the camera is close and looking at it. */
  framed: string | null;
  /**
   * The part opened on purpose (Open up, a story's stop): framed whole from
   * however far that takes, and kept open until the viewer closes it or
   * moves clearly away (`scene/openRule.ts`).
   */
  openedOn: string | null;
  /** How far from its disc's centre the opened part is framed (m). */
  openedReach: number | null;
  /** The camera has come within reach of the opened part since it was opened. */
  openedArrived: boolean;
  /** Bumped to ask the camera to fly somewhere. */
  flight: { target: FlightTarget; seq: number } | null;
  overlays: Overlays;
  /** Bumped when the world is rebuilt (a live recording grew). */
  version: number;
  /** Bumped when the map is laid out again; the scene mounts afresh. */
  layoutVersion: number;
  /** Null unless the world shows a live recording. */
  live: LiveStatus | null;
  /**
   * The viewer asked to watch what nobody asked for (opened it in the
   * play-by-play): its stretches (`Timeline.quiet`) play at the pace of the
   * rest instead of passing quickly.
   */
  watchQuiet: boolean;
  /**
   * Bumped to show a line in the play-by-play: its section open, the line
   * lit and resting whole (a story's stop, `ui/Story.tsx`).
   */
  listTo: { line: string; section: string; seq: number } | null;
  /** Plays the newest run of a live recording. */
  skipToLive: () => void;
  setTime: (t: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  step: (direction: 1 | -1) => void;
  setSpeed: (speed: number) => void;
  select: (selection: Selection | null) => void;
  setDetail: (on: boolean) => void;
  /** Flies close to a part, where its inside opens (`scene/openFrame.ts`). */
  openUp: (id: string, fixed?: boolean) => void;
  setDirector: (on: boolean) => void;
  flyTo: (target: FlightTarget) => void;
  toggleOverlay: (name: keyof Overlays) => void;
}

/**
 * The part framed open: the one the camera is close to and looking at, or
 * the one opened on purpose while it is open.
 */
export const framedPart = (s: {
  framed: string | null;
  open: string | null;
  openedOn: string | null;
}): string | null =>
  s.framed ?? (s.openedOn && s.open === s.openedOn ? s.openedOn : null);

/**
 * The parts a selection is about: a part itself; for an operation or a run,
 * the parts its lines in the play-by-play are about and that reported them.
 */
function partsOfSelection(sel: Selection): string[] {
  if (sel.type === "part") return [sel.id];
  if (sel.type === "holding") return [sel.part];
  if (sel.type !== "op" && sel.type !== "run") return [];
  const key = JSON.stringify(sel);
  return allLines(playByPlayOf(world))
    .filter(
      (l) =>
        JSON.stringify(l.target) === key ||
        (sel.type === "op" && l.op === sel.id) ||
        (sel.type === "run" && l.inRun === sel.id),
    )
    .flatMap((l) => [...l.parts, ...(l.reporter ? [l.reporter] : [])]);
}

const clamp = (t: number) => Math.min(Math.max(t, 0), world.timeline.duration);

export const usePlayback = create<PlaybackStore>((set, get) => ({
  time: 0,
  // Still on load: nothing plays until something new happens.
  playing: false,
  held: false,
  replaying: false,
  speed: 1,
  selected: null,
  detail: false,
  // The camera stays where the viewer put it; it follows only when asked (F).
  director: false,
  flight: null,
  open: null,
  framed: null,
  openedOn: null,
  openedReach: null,
  openedArrived: false,
  overlays: { links: false, relations: true, unresolved: false },
  watchQuiet: false,
  listTo: null,
  version: 0,
  layoutVersion: 0,
  live: liveSource
    ? {
        url: liveSource.href,
        connection: "connecting",
        events: 0,
        placedBehind: 0,
        caughtUp: false,
      }
    : null,
  skipToLive: () =>
    set({
      time: liveEdge(world.timeline),
      playing: true,
      held: false,
      replaying: false,
    }),
  setTime: (t) => set({ time: clamp(t) }),
  play: () => {
    const live = get().live;
    // A live recording that is still growing does not start over at its end.
    if (
      get().time >= world.timeline.duration &&
      !(live && live.connection !== "ended")
    )
      set({ time: 0 });
    set({
      playing: true,
      held: false,
      replaying: live ? playLive(world.timeline, get().time).replaying : false,
    });
  },
  pause: () => set({ playing: false, held: true, replaying: false }),
  toggle: () => (get().playing ? get().pause() : get().play()),
  // A step goes line by line through the play-by-play, else beat by beat.
  step: (direction) =>
    set((s) => ({
      playing: false,
      held: true,
      replaying: false,
      time:
        lineStop(playByPlayOf(world), s.time, direction) ??
        (direction === 1
          ? nextStop(world.timeline, s.time)
          : previousStop(world.timeline, s.time)),
    })),
  setSpeed: (speed) => set({ speed }),
  select: (selected) =>
    set((s) =>
      JSON.stringify(selected) === JSON.stringify(s.selected)
        ? {}
        : {
            selected,
            detail: false,
            ...(s.openedOn &&
            selectionKeepsOpened(selected, s.openedOn, partsOfSelection)
              ? {}
              : { openedOn: null, openedArrived: false }),
          },
    ),
  setDetail: (detail) => set({ detail }),
  openUp: (id, fixed = false) =>
    set((s) => ({
      director: false,
      openedOn: id,
      openedReach: null,
      openedArrived: false,
      flight: {
        target: { type: "open", id, fixed },
        seq: (s.flight?.seq ?? 0) + 1,
      },
    })),
  setDirector: (director) => set({ director }),
  flyTo: (target) =>
    set((s) => ({
      director: false,
      // Home and the overview close a part opened on purpose.
      ...(target === "home" || target === "overview"
        ? { openedOn: null, openedArrived: false }
        : {}),
      flight: { target, seq: (s.flight?.seq ?? 0) + 1 },
    })),
  toggleOverlay: (name) =>
    set((s) => ({ overlays: { ...s.overlays, [name]: !s.overlays[name] } })),
}));

let cached: { time: number; state: ReturnType<typeof world.stateAt> } | null =
  null;

/** The world at the current time, computed once per time value. */
export function currentState() {
  const { time } = usePlayback.getState();
  if (!cached || cached.time !== time)
    cached = { time, state: world.stateAt(time) };
  return cached.state;
}

/** Seconds of quiet the playhead keeps before something new it jumps to. */
const LEAD_IN = 0.3;

/**
 * Replaces the world with `next`, a rebuild of the same recording with more
 * events. The playhead keeps its place in the run it is in (see `live.ts`).
 */
export function replaceWorld(next: World, relaidOut: boolean) {
  const s = usePlayback.getState();
  const before = world.timeline;
  const behind = placedBehind(before, s.time, next.timeline);
  // Before the world caught up, what arrives is the past: the playhead stays
  // at the newest state. After, what arrives is new: a playhead waiting at
  // the end plays it, unless the viewer paused.
  const caughtUp = s.live?.caughtUp ?? true;
  const atEnd = s.time >= before.duration - 1e-6;
  const grew = next.timeline.duration > before.duration + 1e-6;
  const resumes = Boolean(s.live && caughtUp && atEnd && grew && !s.held);
  // A world at rest that something new reaches goes straight to it: the
  // pause before it (a person who had not pressed anything) is not played.
  const time = !caughtUp
    ? next.timeline.duration
    : resumes
      ? Math.max(
          s.time,
          nextStart(next.timeline, before.duration - 1e-6) - LEAD_IN,
        )
      : anchorTime(before, s.time, next.timeline);
  world = next;
  cached = null;
  usePlayback.setState({
    ...(resumes && !s.playing ? { playing: true } : {}),
    time,
    version: s.version + 1,
    layoutVersion: s.layoutVersion + (relaidOut ? 1 : 0),
    live: s.live && {
      ...s.live,
      placedBehind: s.live.placedBehind + behind,
    },
  });
}

/** When each rebuild was made and first drawn, for measuring the lag. */
export const liveTrace: {
  /** The events of the stream, in order. */
  events: readonly unknown[];
  /** Per event of the stream, in order: when the world received it. */
  received: number[];
  /**
   * Per rebuild: how many events it held, when it was built, how long the
   * rebuild took (ms), and when the next frame began.
   */
  builds: {
    events: number;
    builtAt: number;
    ms: number;
    drawnAt: number | null;
  }[];
} = { events: [], received: [], builds: [] };

if (liveSource) {
  const token = liveToken(location.hash);
  const stream = withToken(liveSource, token);
  setActionEndpoint(liveSource, token);
  const feed = new LiveFeed();
  liveTrace.received = feed.arrivals;
  liveTrace.events = feed.events;
  let lastBuild = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Rebuilding takes a few ms; at most one every MIN_GAP ms.
  const MIN_GAP = 100;
  const rebuild = () => {
    timer = null;
    lastBuild = performance.now();
    const started = lastBuild;
    const { world: next, relaidOut } = worldFromEvents(
      project,
      feed.events,
      "live",
      world,
    );
    replaceWorld(next, relaidOut);
    liveTrace.builds.push({
      events: feed.events.length,
      builtAt: Date.now(),
      ms: performance.now() - started,
      drawnAt: null,
    });
    usePlayback.setState((s) => ({
      live: s.live && { ...s.live, events: feed.events.length },
    }));
  };
  connectLive(stream, feed, {
    onCaughtUp: () => {
      if (usePlayback.getState().live?.caughtUp) return;
      if (timer !== null) clearTimeout(timer);
      rebuild();
      usePlayback.setState((s) => ({
        time: world.timeline.duration,
        live: s.live && { ...s.live, caughtUp: true },
      }));
    },
    onControls: takeControls,
    onLines: () => {
      if (timer !== null) return;
      timer = setTimeout(
        rebuild,
        Math.max(0, lastBuild + MIN_GAP - performance.now()),
      );
    },
    onStatus: (connection) => {
      if (connection === "lost")
        reportProblem(
          `The live recording at ${liveSource.href} cannot be reached${token === null ? " (the link has no #token=: open the link that explorer:live printed)" : ""}; the world keeps what it received.`,
        );
      usePlayback.setState((s) => ({
        live: s.live && { ...s.live, connection },
      }));
    },
  });
}

export { hover } from "./hover.ts";
