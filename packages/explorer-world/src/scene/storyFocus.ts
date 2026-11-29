/**
 * The camera leads the eye in a story: at each stop it glides close to what
 * the stop changes in the open part, so the viewer sees where to look.
 *
 * What a stop changes comes from the data, never from a guess
 * ({@link changeAt}): the member whose code reported the stop's line (the
 * sites the recording says wrote it), the holdings that line set
 * (`model/holdings.ts`), and the points of the rim where a lit line of the
 * map meets the disc for it. A line another part reported changes nothing
 * in the open part: the camera goes to the rim on that part's side.
 *
 * {@link frameChange} is the one action that frames a change: close enough
 * that its names read (within the distance at which the disc's names stop
 * growing, `NAME_GROW`), from the story's one direction, eased. The story
 * driver ({@link useStoryFocus}) calls it at every stop shown while
 * "Camera follows the story" is on, and once for "Go there": a stop that
 * first opens its part shows the whole part for a moment first.
 */
import { useFrame } from "@react-three/fiber";
import type { CameraControls } from "@react-three/drei";
import { useEffect } from "react";
import { PerspectiveCamera, Vector3, type Camera } from "three";
import { NAME_GROW, NAME_SIZE, nameBoxes } from "../model/insideLayout.ts";
import { lineAt, playByPlayOf, type PlayLine } from "../model/playByPlay.ts";
import { bindStory } from "../model/story.ts";
import { done, heldAt, layoutOf, setsHolding } from "../insides.ts";
import { project, usePlayback, world } from "../store.ts";
import { useStory } from "../ui/Story.tsx";
import type { Rect } from "./homeFrame.ts";
import { discCentre, discRadius, titleOf } from "./Inside.tsx";
import { anchorPosition, placementOf } from "./look.ts";
import { frameOpen, openDirection, type FitName } from "./openFrame.ts";
import { rimMeets } from "./rim.ts";

/** Where a story looks at an opened part from: the side Home looks from. */
export const STORY_HEADING = new Vector3(0, 0, 1);

/** What a moment changes in an opened part, to frame. */
export interface Change {
  /** The open part. */
  part: string;
  /** Its members (places, by id) whose code reported. */
  places: string[];
  /** The sites on the disc that reported (`LaidSite.id`). */
  sites: string[];
  /** Its holdings, by id, whose value changed. */
  holdings: string[];
  /** Points on its rim (world): where a line of the map meets it. */
  rim: Vector3[];
  /** The part that acted, when it is not the open one. */
  from: string | null;
}

/** The rim of `part`'s disc on the side toward `other` (world). */
export function rimToward(part: string, other: string): Vector3 {
  const c = discCentre(part);
  const o = anchorPosition(other);
  const dx = o.x - c.x;
  const dz = o.z - c.z;
  const d = Math.hypot(dx, dz) || 1;
  const r = discRadius(part);
  return new Vector3(c.x + (dx / d) * r, c.y, c.z + (dz / d) * r);
}

/** What the line `line` changes in the open part `part` (see the module). */
export function changeAt(line: PlayLine, part: string): Change {
  const lay = layoutOf(part);
  const hits = (done().hits.get(part) ?? []).filter(
    (h) => Math.abs(h.at - line.at) < 1e-6 && h.step === line.step,
  );
  const sites = [...new Set(hits.flatMap((h) => h.sites))].filter((s) =>
    lay?.sites.some((x) => x.id === s),
  );
  const places = [
    ...new Set(
      sites
        .map((s) => lay?.sites.find((x) => x.id === s)?.place ?? null)
        .filter((p): p is string => p !== null),
    ),
  ];
  const defs = project.source.holdings?.holders[part] ?? [];
  const holdings = defs
    .map((d) => d.id)
    .filter((id) => setsHolding(line, part, id));
  const actor =
    line.reporter && line.reporter !== part && placementOf(line.reporter)
      ? line.reporter
      : null;
  const from = hits.length ? null : actor;
  const rim: Vector3[] = [];
  for (const m of rimMeets.values())
    if (m.part === part && m.other !== part && line.parts.includes(m.other))
      rim.push(new Vector3(...m.at));
  if (from && !rim.length) rim.push(rimToward(part, from));
  return { part, places, sites, holdings, rim, from };
}

/** Whether a change has anything to frame. */
export const hasChange = (c: Change) =>
  c.places.length + c.sites.length + c.holdings.length + c.rim.length > 0;

/**
 * The least height of a name on the window, as a share of the window's
 * height: 13 px of 810 (and so more than 16 px of 1139).
 */
const READ_SHARE = 13 / 810;
/**
 * The farthest the camera stands from a change (m) with `fov`: a member's
 * name, the smallest name on the disc, grown as it is from there
 * (`NAME_GROW`), at {@link READ_SHARE}.
 */
const readFrom = (fov: number) =>
  (NAME_SIZE.member * NAME_GROW) /
  (2 * Math.tan(((fov / 2) * Math.PI) / 180) * READ_SHARE);
/** No nearer than this (m): what is around the change stays in view. */
const NEAREST = 5.5;
/** How fast the camera glides to a change: about 0.8 s. */
const GLIDE = 0.22;
/** The camera's usual smoothing (`CameraRig.tsx`). */
const USUAL = 0.6;

interface Bound {
  controls: CameraControls;
  camera: Camera;
  canvas: HTMLElement;
  rect: (box: DOMRect) => Rect;
}

let bound: Bound | null = null;

/** The camera rig hands its controls over, for {@link frameChange}. */
export function bindCamera(b: Bound | null) {
  bound = b;
}

/** The names and points of a change that must be on the window. */
function changeNames(c: Change): (FitName & { core: boolean })[] {
  const lay = layoutOf(c.part);
  if (!lay) return [];
  const centre = discCentre(c.part);
  const want = new Set([...c.places, ...c.holdings.map((h) => `held:${h}`)]);
  const out = nameBoxes(lay, titleOf(c.part))
    .filter((b) => b.of !== null && want.has(b.of))
    .map((b) => ({
      at: centre.clone().add(new Vector3(b.x, b.y, b.z)),
      halfWidth: b.halfWidth,
      rise: b.height / 2,
      core: b.of!.startsWith("held:"),
    }));
  // A holding's shape under its block, a place's shape under its name.
  for (const h of lay.held)
    if (c.holdings.includes(h.slot.id))
      out.push({
        at: centre.clone().add(new Vector3(h.x, 0, h.z)),
        halfWidth: 0.3,
        rise: 0,
        core: true,
      });
  for (const s of lay.sites)
    if (c.sites.includes(s.id))
      out.push({
        at: centre.clone().add(new Vector3(s.x, 0, s.z)),
        halfWidth: 0.2,
        rise: 0.2,
        core: false,
      });
  // A point of the rim, with room for the words that stand there.
  for (const p of c.rim)
    out.push({
      at: p.clone().setY(p.y + 0.4),
      halfWidth: 1.2,
      rise: 0.4,
      core: true,
    });
  return out;
}

const ndc = new Vector3();

/** Whether `p` is well inside the window, seen from `eye` looking at `target`. */
function onWindow(
  p: Vector3,
  eye: Vector3,
  target: Vector3,
  camera: Camera,
): boolean {
  if (!(camera instanceof PerspectiveCamera)) return true;
  const cam = camera.clone();
  cam.position.copy(eye);
  cam.lookAt(target);
  cam.updateMatrixWorld();
  ndc.copy(p).project(cam);
  return ndc.z < 1 && Math.abs(ndc.x) < 0.85 && Math.abs(ndc.y) < 0.85;
}

/** Directions a change is seen from: the opened part's, then lower, to see deeper across the disc. */
const ELEVATIONS = [null, 38, 28];

const direction = (deg: number | null) => {
  if (deg === null) return openDirection(STORY_HEADING);
  const a = (deg * Math.PI) / 180;
  return new Vector3(0, Math.sin(a), Math.cos(a)).normalize();
};

/**
 * Where the camera stands to frame a change, or null when there is nothing
 * to frame. Every name of the change on the window, the disc's middle too
 * (off the window, the part would close: `openRule.ts`), and no name
 * farther than it reads from ({@link readFrom}). When the member and what
 * it changed stand too far apart to read both, from the opened part's
 * direction or lower, the camera frames what changed: the holdings, or the
 * rim.
 */
export function changeFrame(
  c: Change,
  camera: Camera,
  width: number,
  height: number,
  rect: Rect,
): { position: Vector3; target: Vector3 } | null {
  const all = changeNames(c);
  if (!all.length) return null;
  const fov = camera instanceof PerspectiveCamera ? camera.fov : 42;
  const read = readFrom(fov);
  const centre = discCentre(c.part);
  const fit = (list: FitName[], dir: Vector3) => {
    const frame = (l: FitName[]) => {
      const mid = l
        .reduce((s, n) => s.add(n.at), new Vector3())
        .divideScalar(l.length);
      const f = frameOpen(mid, 0.3, dir, fov, width, height, rect, l);
      const d = Math.max(f.position.distanceTo(f.target), NEAREST);
      return {
        position: f.target.clone().addScaledVector(dir, d),
        target: f.target,
      };
    };
    let f = frame(list);
    if (!onWindow(centre, f.position, f.target, camera))
      f = frame([...list, { at: centre, halfWidth: 0, rise: 0 }]);
    const far = Math.max(...list.map((n) => n.at.distanceTo(f.position)));
    return { ...f, far };
  };
  const core = all.filter((n) => n.core);
  let best: ReturnType<typeof fit> | null = null;
  for (const list of [all, core]) {
    if (!list.length) continue;
    for (const deg of ELEVATIONS) {
      const f = fit(list, direction(deg));
      if (f.far <= read) return f;
      if (!best || f.far < best.far) best = f;
    }
  }
  return best;
}

let restore: ReturnType<typeof setTimeout> | null = null;

/**
 * Frames a change: the camera glides close to it, eased, in about 0.8 s.
 * False when the part is not open or there is nothing of it to frame.
 */
export function frameChange(c: Change): boolean {
  const b = bound;
  if (!b || usePlayback.getState().open !== c.part || !hasChange(c))
    return false;
  const box = b.canvas.getBoundingClientRect();
  const f = changeFrame(c, b.camera, box.width, box.height, b.rect(box));
  if (!f) return false;
  pending = null;
  const ctl = b.controls;
  ctl.smoothTime = GLIDE;
  if (restore) clearTimeout(restore);
  restore = setTimeout(() => {
    ctl.smoothTime = USUAL;
    restore = null;
  }, 1600);
  const { position: p, target: t } = f;
  void ctl.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, true);
  (globalThis as { explorerChange?: unknown }).explorerChange = {
    ...c,
    rim: c.rim.map((v) => v.toArray()),
    distance: p.distanceTo(t),
  };
  return true;
}

/** A change waiting to be framed: after the part's whole view has been seen. */
let pending: {
  line: PlayLine;
  part: string;
  whole: boolean;
  /** Frames to wait: the lines of the map meet the rim at the new time. */
  frames: number;
} | null = null;

/** The viewer took the camera: no change waits to be framed. */
export function cancelChangeFrame() {
  pending = null;
}

/** How long the whole part is shown before the camera goes in (s). */
const WHOLE = 0.9;

/** The bound stop shown now, if any. */
function shownLine(): PlayLine | null {
  const st = useStory.getState();
  if (!st.story || st.at < 0) return null;
  const b = bindStory(st.story, playByPlayOf(world), {
    skip: st.skip,
    held: (part, id, t) => heldAt(part, id, t)?.text ?? null,
  }).stops[st.at];
  return b?.line ?? null;
}

/**
 * The story driver, run by the camera rig: at each stop shown (Next, Back,
 * arriving by "Play to next", "Go there"), the change it makes is framed.
 */
export function useStoryFocus() {
  useEffect(() => {
    let at = useStory.getState().at;
    let flown = usePlayback.getState().flight?.seq ?? 0;
    return usePlayback.subscribe((s, was) => {
      if (s.listTo === was.listTo || !s.listTo) return;
      const st = useStory.getState();
      // Next, Back and arriving move the stop; "Go there" and "Back to
      // this stop" show the same stop again, and always frame.
      const moved = st.at !== at;
      at = st.at;
      const flight = s.flight;
      const opened =
        !!flight &&
        flight.seq > flown &&
        flight.target !== "home" &&
        flight.target !== "overview" &&
        flight.target.type === "open";
      flown = flight?.seq ?? flown;
      pending = null;
      if ((moved && !st.camera) || st.elsewhere || !st.story) return;
      const part = s.openedOn;
      const line = shownLine();
      if (!part || !line) return;
      pending = { line, part, whole: opened, frames: 2 };
    });
  }, []);

  let still = 0;
  const last = new Vector3();
  const now = new Vector3();
  useFrame((_, delta) => {
    const b = bound;
    if (!pending || !b) return;
    b.controls.getPosition(now, false);
    const moving = now.distanceTo(last) > 0.002;
    last.copy(now);
    still = moving ? 0 : still + delta;
    const s = usePlayback.getState();
    if (s.open !== pending.part) return;
    if (pending.frames > 0) {
      pending.frames--;
      return;
    }
    // A stop that opened its part: the whole part first, for a moment.
    if (pending.whole && (!s.openedArrived || still < WHOLE)) return;
    const { line, part } = pending;
    pending = null;
    frameChange(changeAt(line, part));
  });
}

/** For the rim's words: the line at the playhead, as the list lights it. */
export function playheadLine(): PlayLine | null {
  const s = usePlayback.getState();
  const sections = playByPlayOf(world);
  if (s.listTo) {
    const l = sections
      .flatMap((x) => x.lines)
      .find((x) => x.id === s.listTo!.line);
    if (l && Math.abs(l.at + 0.02 - s.time) < 0.03) return l;
  }
  return lineAt(sections, s.time);
}

// For scripted checks: what the line at the playhead changes in the open part.
(globalThis as { explorerChangeNow?: unknown }).explorerChangeNow = () => {
  const open = usePlayback.getState().open;
  const line = playheadLine();
  if (!open || !line) return null;
  const c = changeAt(line, open);
  const shown = shownLine();
  return {
    at: useStory.getState().at,
    time: usePlayback.getState().time,
    shown: shown && {
      step: shown.step,
      reporter: shown.reporter,
      at: shown.at,
      detail: shown.detail,
    },
    line: {
      step: line.step,
      reporter: line.reporter,
      at: line.at,
      who: line.who,
    },
    hits: (done().hits.get(open) ?? [])
      .filter((h) => h.step === line.step)
      .map((h) => h.at),
    places: c.places,
    holdings: c.holdings,
    from: c.from,
  };
};
