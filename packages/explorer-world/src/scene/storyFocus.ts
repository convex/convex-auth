/**
 * The camera leads the eye in a story: at each stop it glides close to what
 * the stop changes in the open part, so the viewer sees where to look.
 *
 * What a stop changes comes from the data, never from a guess
 * ({@link changeAt}): the member whose code reported the stop's line (the
 * sites the recording says wrote it), the holdings that line set
 * (`model/holdings.ts`), and the points of the rim where a lit line of the
 * map meets the disc for it. A line another part reported that changes
 * nothing in the open part frames the whole part, with that line's words
 * at the rim on that part's side.
 *
 * {@link frameChange} is the one action that frames a change: from the
 * opened part's one direction, with all of it whole in the free rectangle
 * of the window ({@link changeRect}), at the distance where its names are
 * the sizes {@link readSize} gives, eased. The story driver
 * ({@link useStoryFocus}) calls it at every stop shown while "Camera
 * follows the story" is on, and once for "Go there"; the story's first
 * visit to a part shows the whole part for a moment first.
 */
import { useFrame } from "@react-three/fiber";
import type { CameraControls } from "@react-three/drei";
import { useEffect } from "react";
import { PerspectiveCamera, Vector3, type Camera } from "three";
import {
  HELD_SIZE,
  NAME_GROW,
  NAME_SIZE,
  nameBoxes,
  nameRise,
  placeNameSize,
  shapeHeight,
  titleAt,
} from "../model/insideLayout.ts";
import { keptScale } from "./Label.tsx";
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
  /** The words at the rim for that part's line (`RimLine.tsx`). */
  words?: string;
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
  const words =
    actor && line.mark !== "op" ? `${line.who} · ${line.text}` : undefined;
  if (words && !rim.length) rim.push(rimToward(part, actor!));
  return { part, places, sites, holdings, rim, from, words };
}

/** Whether a change has anything to frame. */
export const hasChange = (c: Change) =>
  c.places.length + c.sites.length + c.holdings.length + c.rim.length > 0;

/**
 * The size of a framed name or value on the window (px): from 13 to 22 px
 * on a window 810 px high, from 16 to 26 px on one 1139 px high, in
 * proportion between and beyond.
 */
export function readSize(height: number): { least: number; most: number } {
  const t = (height - 810) / (1139 - 810);
  return { least: 13 + 3 * t, most: 22 + 4 * t };
}

/** How the disc's names grow with distance (`Inside.tsx`, `Held.tsx`). */
const GROW = { distance: 5, max: NAME_GROW };

/** Away from the window's middle a name is drawn this much larger (measured). */
const OFF_AXIS = 1.05;

/** The height on the window (px) of a name of `size` (m) seen from `d` (m). */
const shownSize = (size: number, d: number, fov: number, height: number) =>
  (OFF_AXIS * size * keptScale(d, GROW) * height) /
  (2 * d * Math.tan(((fov / 2) * Math.PI) / 180));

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

/**
 * The free rectangle of the canvas for a change (px): the opened part's
 * (right of the left column, above the strip and the controls), and under
 * the row of the Home button and the legend's chip.
 */
export function changeRect(box: DOMRect, rect: Rect): Rect {
  let top = rect.top;
  for (const sel of ["div.camera.panel", ".legend"]) {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    if (r && r.height) top = Math.max(top, r.bottom - box.top + 12);
  }
  return { ...rect, top };
}

/** The free rectangle of the canvas for a change now (px), once the rig is bound. */
export function freeRect(): Rect | null {
  const b = bound;
  if (!b) return null;
  const box = b.canvas.getBoundingClientRect();
  return changeRect(box, b.rect(box));
}

/**
 * What of a change must be whole on the window: the acting member's
 * shape, name and step lines; each changed holding's shape, name and
 * value (the line between them runs from one to the other).
 */
function changeNames(c: Change): FitName[] {
  const lay = layoutOf(c.part);
  if (!lay) return [];
  const centre = discCentre(c.part);
  const at = (x: number, y: number, z: number) =>
    centre.clone().add(new Vector3(x, y, z));
  const want = new Set([...c.places, ...c.holdings.map((h) => `held:${h}`)]);
  const out: FitName[] = nameBoxes(lay, titleOf(c.part))
    .filter((b) => b.of !== null && want.has(b.of))
    .map((b) => ({
      at: at(b.x, b.y, b.z),
      halfWidth: b.halfWidth,
      rise: b.height / 2,
    }));
  for (const h of lay.held)
    if (c.holdings.includes(h.slot.id))
      out.push({ at: at(h.x, 0, h.z), halfWidth: 0.3, rise: 0.3 });
  for (const p of lay.places)
    if (c.places.includes(p.place.id))
      out.push({
        at: at(p.x, 0, p.z),
        halfWidth: p.ring + 0.1,
        rise: shapeHeight(p.shape),
      });
  for (const s of lay.sites)
    if (c.sites.includes(s.id))
      out.push({ at: at(s.x, 0, s.z), halfWidth: 0.15, rise: 0.15 });
  return out;
}

/**
 * The whole opened part, as its opened view frames it, with the words
 * that stand at its rim for another part's line (`RimLine.tsx`).
 */
function wholeNames(c: Change): FitName[] {
  const lay = layoutOf(c.part);
  if (!lay) return [];
  const centre = discCentre(c.part);
  const out: FitName[] = nameBoxes(lay, titleOf(c.part)).map((b) => ({
    at: centre.clone().add(new Vector3(b.x, b.y, b.z)),
    halfWidth: b.halfWidth,
    rise: b.height / 2,
  }));
  return out;
}

/** A name framed, where it stands and its size before it grows (m). */
interface Sized {
  at: Vector3;
  size: number;
}

/** The framed names of a change, with their sizes: what must read. */
function sizedNames(c: Change): Sized[] {
  const lay = layoutOf(c.part);
  if (!lay) return [];
  const centre = discCentre(c.part);
  const at = (x: number, y: number, z: number) =>
    centre.clone().add(new Vector3(x, y, z));
  const out: Sized[] = [];
  for (const p of lay.places)
    if (c.places.includes(p.place.id))
      out.push({
        at: at(p.x, nameRise(p.shape, p.place.name), p.z),
        size: placeNameSize(p.shape),
      });
  for (const h of lay.held)
    if (c.holdings.includes(h.slot.id)) {
      out.push({ at: at(h.x, h.rise, h.z), size: HELD_SIZE.name });
      out.push({ at: at(h.x, h.rise, h.z), size: HELD_SIZE.value });
    }
  return out;
}

/** The most a part's title may be on the window (px). */
const TITLE_MOST = 32;

/**
 * How far a pose is from the sizes a framed name should have: none when
 * every name is between the least and the most ({@link readSize}) and the
 * title is at most {@link TITLE_MOST}. Too small counts twice: reading
 * comes first.
 */
function sizeMiss(
  eye: Vector3,
  names: Sized[],
  title: Sized | null,
  fov: number,
  height: number,
): number {
  const { least, most } = readSize(height);
  let miss = 0;
  for (const n of names) {
    const px = shownSize(n.size, eye.distanceTo(n.at), fov, height);
    miss +=
      (2 * Math.max(0, least - px)) / least + Math.max(0, px - most) / most;
  }
  if (title) {
    const px = shownSize(title.size, eye.distanceTo(title.at), fov, height);
    miss += Math.max(0, px - TITLE_MOST) / TITLE_MOST;
  }
  return miss;
}

const ndc = new Vector3();

/** Whether `p` is well inside the window, seen from `eye` looking at `target`. */
function onWindow(
  p: Vector3,
  eye: Vector3,
  target: Vector3,
  camera: Camera,
  edge = 0.9,
): boolean {
  if (!(camera instanceof PerspectiveCamera)) return true;
  const cam = camera.clone();
  cam.position.copy(eye);
  cam.lookAt(target);
  cam.updateMatrixWorld();
  ndc.copy(p).project(cam);
  return ndc.z < 1 && Math.abs(ndc.x) < edge && Math.abs(ndc.y) < edge;
}

/**
 * Where the camera stands to frame a change, or null when there is nothing
 * to frame. Always from the opened part's direction (`openDirection`):
 * only the point looked at and the distance change.
 *
 * - A change inside the part: all of it whole in `rect`, from as near as
 *   its names stay at most the largest size ({@link readSize}); farther
 *   when that is what it takes for all of it to be on the window.
 * - A line of another part only: the whole part, with the words at its rim.
 *
 * The disc's middle stays on the window either way: off it, the part would
 * close (`openRule.ts`).
 */
export function changeFrame(
  c: Change,
  camera: Camera,
  width: number,
  height: number,
  rect: Rect,
): { position: Vector3; target: Vector3 } | null {
  const inside = c.places.length + c.sites.length + c.holdings.length > 0;
  const centre = discCentre(c.part);
  const base = inside ? changeNames(c) : wholeNames(c);
  if (!base.length) return null;
  const fov = camera instanceof PerspectiveCamera ? camera.fov : 42;
  const dir = openDirection(STORY_HEADING);
  const tan = Math.tan(((fov / 2) * Math.PI) / 180);
  // The words at the rim keep one size on the window (16 px, about 8.6 px
  // a letter): as wide on the ground as that is from distance `d`.
  const words = (d: number): FitName[] => {
    if (!c.words) return [];
    const perPx = (2 * d * tan) / height;
    return c.rim.map((p) => ({
      at: p.clone().setY(p.y + 0.5),
      halfWidth: ((c.words!.length * 8.6 + 28) / 2) * perPx,
      rise: 18 * perPx,
    }));
  };
  let names = base;
  const frame = (list: FitName[]) => {
    const mid = inside
      ? list
          .reduce((s, n) => s.add(n.at), new Vector3())
          .divideScalar(list.length)
      : centre;
    const radius = inside ? 0.3 : discRadius(c.part);
    const f = frameOpen(mid, radius, dir, fov, width, height, rect, list);
    return { target: f.target, d: f.position.distanceTo(f.target) };
  };
  let f = frame(names);
  // The words of another part's line are framed when they are all there
  // is: inside, the change itself comes first.
  if (c.words && !inside) {
    names = [...base, ...words(f.d)];
    f = frame(names);
    names = [...base, ...words(f.d)];
    f = frame(names);
  }
  const eye = (d: number) => f.target.clone().addScaledVector(dir, d);
  if (!onWindow(centre, eye(f.d), f.target, camera))
    f = frame([...names, { at: centre, halfWidth: 0, rise: 0 }]);
  if (!inside) return { position: eye(f.d), target: f.target };
  // From as near as all of it fits, out: the nearest distance at which
  // the names read best. Farther than the fit, all of it stays on the
  // window, drawn in toward the point looked at.
  const sized = sizedNames(c);
  const lay = layoutOf(c.part);
  const title = lay
    ? {
        at: centre
          .clone()
          .add(new Vector3(0, titleAt(lay.radius).y, titleAt(lay.radius).z)),
        size: NAME_SIZE.title,
      }
    : null;
  let best = f.d;
  let bestMiss = Infinity;
  for (let d = f.d; d <= f.d + 40; d *= 1.02) {
    const e = eye(d);
    const shownTitle =
      title && onWindow(title.at, e, f.target, camera, 1.05) ? title : null;
    const miss = sizeMiss(e, sized, shownTitle, fov, height);
    if (miss < bestMiss - 1e-6) {
      bestMiss = miss;
      best = d;
    }
  }
  const e = eye(best);
  lastSearch = {
    fit: f.d,
    best,
    names: sized.map((n) => shownSize(n.size, e.distanceTo(n.at), fov, height)),
    title:
      title && onWindow(title.at, e, f.target, camera, 1.05)
        ? shownSize(title.size, e.distanceTo(title.at), fov, height)
        : null,
  };
  return { position: e, target: f.target };
}

/** For scripted checks: how the last change's distance was chosen. */
let lastSearch: unknown = null;

let restore: ReturnType<typeof setTimeout> | null = null;
/** A glide to a change is under way. */
let gliding = false;

/**
 * Frames a change: the camera glides to it, eased, in about 0.8 s. False
 * when the part is neither open nor being opened, or there is nothing of
 * it to frame. The one call that frames a change: the story's stops use
 * it, and so can anything that steps through reported lines.
 */
export function frameChange(c: Change): boolean {
  const b = bound;
  const s = usePlayback.getState();
  if (!b || (s.open !== c.part && s.openedOn !== c.part) || !hasChange(c))
    return false;
  const box = b.canvas.getBoundingClientRect();
  const rect = changeRect(box, b.rect(box));
  const f = changeFrame(c, b.camera, box.width, box.height, rect);
  if (!f) return false;
  pending = null;
  const ctl = b.controls;
  ctl.smoothTime = GLIDE;
  gliding = true;
  if (restore) clearTimeout(restore);
  restore = setTimeout(() => {
    ctl.smoothTime = USUAL;
    restore = null;
    gliding = false;
  }, 1600);
  const { position: p, target: t } = f;
  // The part stays opened from here (`openRule.ts` keeps it within its
  // reach): the change's view is now the one it was opened to.
  usePlayback.setState({ openedReach: p.distanceTo(discCentre(c.part)) });
  void ctl.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, true);
  const lay = layoutOf(c.part);
  const now = usePlayback.getState().time;
  (globalThis as { explorerChange?: unknown }).explorerChange = {
    ...c,
    rim: c.rim.map((v) => v.toArray()),
    distance: p.distanceTo(t),
    rect,
    search: lastSearch,
    // The words framed, for a scripted check of their boxes on the window.
    steps: [
      ...new Set(
        c.sites.map((id) => lay?.sites.find((x) => x.id === id)?.step ?? id),
      ),
    ],
    title: titleOf(c.part).label,
    texts: [
      ...c.places.map(
        (id) => lay?.places.find((x) => x.place.id === id)?.place.name ?? id,
      ),
      ...c.holdings.flatMap((id) => {
        const h = heldAt(c.part, id, now);
        return h ? [h.name, h.text] : [];
      }),
    ],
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

/**
 * The viewer took the camera, or left the story: no change waits to be
 * framed, and a glide to one stops where it is.
 */
export function cancelChangeFrame() {
  pending = null;
  const b = bound;
  if (!b || !gliding) return;
  gliding = false;
  // Where it is now: `stop()` would finish the glide at once.
  const p = b.controls.getPosition(new Vector3(), false);
  const t = b.controls.getTarget(new Vector3(), false);
  void b.controls.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, false);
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
 * The story's first visit to a part shows the whole part first; later
 * visits glide straight to the change.
 */
export function useStoryFocus() {
  useEffect(() => {
    let at = useStory.getState().at;
    let flown = usePlayback.getState().flight?.seq ?? 0;
    let story = useStory.getState().story;
    const visited = new Set<string>();
    // Exit, or another story: nothing more is framed, nothing moves.
    const off = useStory.subscribe((st) => {
      if (st.story === story) return;
      story = st.story;
      visited.clear();
      cancelChangeFrame();
    });
    const on = usePlayback.subscribe((s, was) => {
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
      const first = !visited.has(part);
      visited.add(part);
      pending = { line, part, whole: opened && first, frames: 2 };
    });
    return () => {
      off();
      on();
    };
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
    if (pending.frames > 0) {
      pending.frames--;
      return;
    }
    // The story's first visit to a part: the whole part first, for a
    // moment, once the camera is there.
    if (
      pending.whole &&
      (s.open !== pending.part || !s.openedArrived || still < WHOLE)
    )
      return;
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
