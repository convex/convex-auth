/**
 * The camera leads the eye in a story: one steady view per part.
 *
 * What a line changes comes from the data, never from a guess
 * ({@link changeAt}): the member whose code reported it (the sites the
 * recording says wrote it), the holdings it set (`model/holdings.ts`), and
 * the points of the rim where a lit line of the map meets the disc for it.
 *
 * For each part a story opens, its story frame ({@link storyFrame}) holds
 * everything the story touches there, whole in the free rectangle of the
 * window ({@link changeRect}), from the story's one direction, as near as
 * that allows and never farther than the whole part. Every stop and beat
 * in that part uses it, so the camera does not move within a part. The
 * story's first visit to a part shows the whole part first, then the
 * story frame. Between parts the camera goes straight from one frame to
 * the other, quickly, with the map quiet meanwhile (`storyMove`).
 *
 * {@link frameChange} is the one call that frames a change: the story's
 * stops and the beats of "play to next" use it.
 */
import { useFrame } from "@react-three/fiber";
import type { CameraControls } from "@react-three/drei";
import { useEffect } from "react";
import { PerspectiveCamera, Vector3, type Camera } from "three";
import {
  HELD_SIZE,
  NAME_GROW,
  nameBoxes,
  shapeHeight,
} from "../model/insideLayout.ts";
import { keptScale } from "./Label.tsx";
import { lineAt, playByPlayOf, type PlayLine } from "../model/playByPlay.ts";
import {
  bindStory,
  stretch,
  type BoundStop,
  type BoundStory,
} from "../model/story.ts";
import { done, heldAt, layoutOf, setsHolding } from "../insides.ts";
import { project, usePlayback, world } from "../store.ts";
import { useStory } from "../ui/Story.tsx";
import type { Rect } from "./homeFrame.ts";
import { discCentre, discRadius, titleOf } from "./Inside.tsx";
import { anchorPosition, placementOf } from "./look.ts";
import { storyMove } from "./focus.ts";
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

/** How the disc's names grow with distance (`Inside.tsx`, `Held.tsx`). */
const GROW = { distance: 5, max: NAME_GROW };

/** Away from the window's middle a name is drawn this much larger (measured). */
const OFF_AXIS = 1.05;

/** The height on the window (px) of a name of `size` (m) seen from `d` (m). */
const shownSize = (size: number, d: number, fov: number, height: number) =>
  (OFF_AXIS * size * keptScale(d, GROW) * height) /
  (2 * d * Math.tan(((fov / 2) * Math.PI) / 180));

/** The least a holding's name and value should be in a story frame (px). */
export const heldLeast = (height: number) =>
  13 + (3 * (height - 810)) / (1139 - 810);

/** How fast the camera moves in a story: done in about 0.8 s. */
const GLIDE = 0.2;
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
 * What of a change must be whole on the window: each acting member's
 * shape, name and step lines; each holding's shape, name and value.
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
      // A name's box stands on its middle: from half its height down, up.
      at: at(b.x, b.y - b.height / 2, b.z),
      halfWidth: b.halfWidth,
      rise: b.height,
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

/** Every name of the opened part: its whole view (`CameraRig.tsx`). */
function wholeNames(part: string): FitName[] {
  const lay = layoutOf(part);
  if (!lay) return [];
  const centre = discCentre(part);
  return nameBoxes(lay, titleOf(part)).map((b) => ({
    at: centre.clone().add(new Vector3(b.x, b.y - b.height / 2, b.z)),
    halfWidth: b.halfWidth,
    rise: b.height,
  }));
}

/**
 * Where every word of the opened part `part` stands on the canvas (px):
 * its title, holdings' words, members' names and step lines, as drawn
 * (grown with distance). For what must not cover them (`RimLine.tsx`).
 */
export function discWordRects(
  part: string,
  camera: Camera,
  width: number,
  height: number,
): Rect[] {
  const lay = layoutOf(part);
  if (!lay || !(camera instanceof PerspectiveCamera)) return [];
  const centre = discCentre(part);
  const tan = Math.tan(((camera.fov / 2) * Math.PI) / 180);
  const out: Rect[] = [];
  const p = new Vector3();
  for (const b of nameBoxes(lay, titleOf(part))) {
    p.copy(centre).add(new Vector3(b.x, b.y, b.z));
    const d = p.distanceTo(camera.position);
    p.project(camera);
    if (p.z > 1) continue;
    const x = ((p.x + 1) / 2) * width;
    const y = ((1 - p.y) / 2) * height;
    // Px per metre at the name, as it is drawn there: a box is laid out
    // at the most a name grows (`nameWidth`), and drawn at its growth here.
    const k =
      (OFF_AXIS * (keptScale(d, GROW) / NAME_GROW) * height) / (2 * d * tan);
    out.push({
      left: x - b.halfWidth * k,
      right: x + b.halfWidth * k,
      top: y - (b.height / 2) * k,
      bottom: y + (b.height / 2) * k,
    });
  }
  return out;
}

/** The part a stop looks at, as the story shows it (`Story.tsx`). */
function stopPart(b: BoundStop): string | null {
  const name = b.stop.look?.part;
  if (!name) return null;
  if (!name.endsWith("*")) return world.index.part.has(name) ? name : null;
  const prefix = name.slice(0, -1);
  const lines = [b.line, b.to].filter(Boolean) as PlayLine[];
  return (
    lines.flatMap((l) => l.parts).find((p) => p.startsWith(prefix)) ??
    [...world.index.part.keys()].find((p) => p.startsWith(prefix)) ??
    null
  );
}

/** The story on, bound to the recording, if any. */
function boundStory(): BoundStory | null {
  const st = useStory.getState();
  return st.story
    ? bindStory(st.story, playByPlayOf(world), {
        skip: st.skip,
        held: (part, id, t) => heldAt(part, id, t)?.text ?? null,
      })
    : null;
}

/**
 * Everything the story touches in `part`, as one change: each member that
 * reports one of its lines while the part is open (a stop's, and the beats
 * of "play to next" from it), and each holding a stop lists there or one
 * of those lines sets. Null when no stop opens the part.
 */
export function storyTouches(bound: BoundStory, part: string): Change | null {
  let open: string | null = null;
  let any = false;
  const lines: PlayLine[] = [];
  const holdings = new Set<string>();
  bound.stops.forEach((b, i) => {
    const p = stopPart(b);
    if (p && (b.stop.look?.open || discRadius(p) > 0)) open = p;
    if (open !== part) return;
    any = true;
    for (const r of b.stop.holdings ?? [])
      if (r.part === part) holdings.add(r.id);
    if (b.line) lines.push(b.line);
    if (b.to) lines.push(b.to);
    // The last beat is the next stop's line: that stop's part.
    lines.push(...stretch(bound, i).slice(0, -1));
  });
  if (!any) return null;
  const places = new Set<string>();
  const sites = new Set<string>();
  for (const line of lines) {
    const c = changeAt(line, part);
    c.places.forEach((x) => places.add(x));
    c.sites.forEach((x) => sites.add(x));
    c.holdings.forEach((x) => holdings.add(x));
  }
  return {
    part,
    places: [...places],
    sites: [...sites],
    holdings: [...holdings],
    rim: [],
    from: null,
  };
}

/** Where the camera stands for a part, and how it was chosen. */
export interface Frame {
  position: Vector3;
  target: Vector3;
  /** It is the part's whole view. */
  whole: boolean;
  /** Its distance, and the whole view's (m). */
  distance: number;
  wholeDistance: number;
  /** Each holding's name and value on the window there (px). */
  held: { id: string; name: number; value: number }[];
  /**
   * It holds the holdings alone: with the members too they would read
   * smaller than {@link heldLeast}.
   */
  holdingsOnly: boolean;
}

/** A story frame nearer than this share of the whole view is worth a move. */
const WORTH = 0.85;

/**
 * The frame of `part` for what `c` touches in it (all of the part when
 * null): from the story's one direction (`openDirection`), all of it whole
 * in `rect`, as near as that allows, never farther than the whole part.
 * Within {@link WORTH} of the whole view it is the whole view. The disc's
 * middle stays on the window: off it, the part would close (`openRule.ts`).
 */
export function partFrame(
  part: string,
  c: Change | null,
  camera: Camera,
  width: number,
  height: number,
  rect: Rect,
): Frame | null {
  const all = wholeNames(part);
  if (!all.length) return null;
  const centre = discCentre(part);
  const fov = camera instanceof PerspectiveCamera ? camera.fov : 42;
  const dir = openDirection(STORY_HEADING);
  const fit = (mid: Vector3, radius: number, list: FitName[]) => {
    const f = frameOpen(mid, radius, dir, fov, width, height, rect, list);
    return { ...f, d: f.position.distanceTo(f.target) };
  };
  const whole = fit(centre, discRadius(part) || 2, all);
  const lay = layoutOf(part);
  // Each holding's name and value on the window from `f` (px).
  const sizes = (f: { position: Vector3 }) =>
    (lay?.held ?? [])
      .filter((h) => c?.holdings.includes(h.slot.id))
      .map((h) => {
        const at = centre.clone().add(new Vector3(h.x, h.rise, h.z));
        const d = f.position.distanceTo(at);
        return {
          id: h.slot.id,
          name: shownSize(HELD_SIZE.name, d, fov, height),
          value: shownSize(HELD_SIZE.value, d, fov, height),
        };
      });
  const near = (of: Change) => {
    const names = changeNames(of);
    if (!names.length) return whole;
    const mid = names
      .reduce((s, n) => s.add(n.at), new Vector3())
      .divideScalar(names.length);
    let f = fit(mid, 0.3, names);
    if (!onWindow(centre, f.position, f.target, camera))
      f = fit(mid, 0.3, [...names, { at: centre, halfWidth: 0, rise: 0 }]);
    return f.d >= whole.d * WORTH ? whole : f;
  };
  let f = c ? near(c) : whole;
  let held = sizes(f);
  // Where the holdings do not read with the members in the frame, the
  // holdings alone: the members may then stand beyond the window.
  let holdingsOnly = false;
  const least = heldLeast(height);
  if (c && held.some((h) => Math.min(h.name, h.value) < least)) {
    const g = near({ ...c, places: [], sites: [] });
    if (g !== f) {
      f = g;
      held = sizes(f);
      holdingsOnly = true;
    }
  }
  return {
    position: f.position,
    target: f.target,
    whole: f === whole,
    distance: f.d,
    wholeDistance: whole.d,
    held,
    holdingsOnly,
  };
}

const frames = new WeakMap<object, Map<string, Frame | null>>();

/** The window and its free rectangle now, once the rig is bound. */
function windowNow() {
  const b = bound;
  if (!b) return null;
  const box = b.canvas.getBoundingClientRect();
  return { b, box, rect: changeRect(box, b.rect(box)) };
}

/**
 * The story frame of `part`: the one frame for every stop and beat of the
 * story there ({@link storyTouches}), worked out once per story, window
 * and recording. Null without a story, or when no stop opens the part.
 */
export function storyFrame(part: string): Frame | null {
  const w = windowNow();
  const st = useStory.getState();
  if (!w || !st.story) return null;
  // Not the free rectangle's edges: the caption's height changes them a
  // little from stop to stop, and the frame stays put.
  const key = [st.story.id, st.skip, part, w.box.width, w.box.height].join("|");
  let byKey = frames.get(world.timeline);
  if (!byKey) frames.set(world.timeline, (byKey = new Map()));
  if (byKey.has(key)) return byKey.get(key)!;
  const story = boundStory();
  const c = story && storyTouches(story, part);
  const f: Frame | null = c
    ? partFrame(part, c, w.b.camera, w.box.width, w.box.height, w.rect)
    : null;
  // The whole view exactly as the first visit showed it: no move after it.
  const whole = f?.whole ? wholeFrame(part) : null;
  const out = f && whole ? { ...whole, held: f.held } : f;
  byKey.set(key, out);
  return out;
}

const wholes = new WeakMap<object, Map<string, Frame | null>>();

/** The whole view of `part`, as the story's first visit shows it. */
export function wholeFrame(part: string): Frame | null {
  const w = windowNow();
  if (!w) return null;
  const key = [part, w.box.width, w.box.height].join("|");
  let byKey = wholes.get(world.timeline);
  if (!byKey) wholes.set(world.timeline, (byKey = new Map()));
  if (!byKey.has(key))
    byKey.set(
      key,
      partFrame(part, null, w.b.camera, w.box.width, w.box.height, w.rect),
    );
  return byKey.get(key)!;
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
 * A move of the story's camera under way, to `end`: while it lasts the map
 * says nothing (`storyMove` in `focus.ts`).
 */
let moving: { end: Vector3; since: number } | null = null;

const endAt = new Vector3();
const endLook = new Vector3();

/**
 * Moves the camera to `f`, in about 0.8 s, unless it is there or on its
 * way there already. Whether it moves.
 */
function glide(f: { position: Vector3; target: Vector3 }): boolean {
  const ctl = bound?.controls;
  if (!ctl) return false;
  ctl.getPosition(endAt, true);
  ctl.getTarget(endLook, true);
  if (
    endAt.distanceTo(f.position) < 0.05 &&
    endLook.distanceTo(f.target) < 0.05
  )
    return false;
  ctl.smoothTime = GLIDE;
  moving = { end: f.position.clone(), since: performance.now() };
  storyMove.on = true;
  const { position: p, target: t } = f;
  void ctl.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, true);
  return true;
}

/** The move is over: the usual smoothing, and the map speaks again. */
function moved() {
  moving = null;
  storyMove.on = false;
  if (bound) bound.controls.smoothTime = USUAL;
}

/**
 * Frames a change: the camera goes to the story frame of its part
 * ({@link storyFrame}), or, outside a story, to a frame of the change
 * alone. Nothing moves when the camera is there already. False when the
 * part is neither open nor being opened, or there is nothing to frame.
 * The one call that frames a change: the story's stops and the beats of
 * "play to next" use it.
 */
export function frameChange(c: Change): boolean {
  const w = windowNow();
  const s = usePlayback.getState();
  if (!w || (s.open !== c.part && s.openedOn !== c.part)) return false;
  const f =
    storyFrame(c.part) ??
    (hasChange(c)
      ? partFrame(c.part, c, w.b.camera, w.box.width, w.box.height, w.rect)
      : null);
  if (!f) return false;
  pending = null;
  // The part stays opened from here (`openRule.ts` keeps it within its
  // reach): this is now the view it was opened to.
  usePlayback.setState({
    openedReach: f.position.distanceTo(discCentre(c.part)),
  });
  const lay = layoutOf(c.part);
  const now = usePlayback.getState().time;
  (globalThis as { explorerChange?: unknown }).explorerChange = {
    ...c,
    rim: c.rim.map((v) => v.toArray()),
    distance: f.distance,
    wholeDistance: f.wholeDistance,
    whole: f.whole,
    held: f.held,
    rect: w.rect,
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
  glide(f);
  return true;
}

/** The story's first visits, and whether the part opened last is one. */
const visited = new Set<string>();
let arrival: { part: string; first: boolean } | null = null;

/**
 * Where a story's stop flies to open `part` (`CameraRig.tsx`), or null
 * outside a story: the whole part on the story's first visit to it, else
 * straight to its story frame. The move is quick and the map is quiet
 * while it lasts.
 */
export function storyOpening(
  part: string,
): { position: Vector3; target: Vector3 } | null {
  if (!useStory.getState().story) return null;
  const first = arrival?.part === part ? arrival.first : !visited.has(part);
  const f = first ? wholeFrame(part) : (storyFrame(part) ?? wholeFrame(part));
  if (!f) return null;
  glide(f);
  return f;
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
  if (!b || !moving) return;
  moved();
  // Where it is now: `stop()` would finish the move at once.
  const p = b.controls.getPosition(new Vector3(), false);
  const t = b.controls.getTarget(new Vector3(), false);
  void b.controls.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, false);
}

/** How long the whole part is shown before the camera goes in (s). */
const WHOLE = 0.9;

/** The bound stop shown now, if any. */
function shownLine(): PlayLine | null {
  const at = useStory.getState().at;
  return (at >= 0 && boundStory()?.stops[at]?.line) || null;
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
    // Exit, or another story: nothing more is framed, nothing moves.
    const off = useStory.subscribe((st) => {
      if (st.story === story) return;
      story = st.story;
      visited.clear();
      arrival = null;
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
      // The move starts now, at the press: the camera rig's flight, a
      // moment later, finds it under way (`storyOpening`).
      if (opened) {
        arrival = { part, first };
        const f = storyOpening(part);
        if (f)
          usePlayback.setState({
            openedReach: f.position.distanceTo(discCentre(part)),
          });
      }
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
    if (!b) return;
    // The move is over, and the map speaks again, once the camera is
    // there (or after 2 s, whatever happened to it).
    if (moving) {
      b.controls.getPosition(now, false);
      if (
        now.distanceTo(moving.end) < 0.01 ||
        performance.now() - moving.since > 2000
      )
        moved();
    }
    if (!pending) return;
    b.controls.getPosition(now, false);
    const stirs = now.distanceTo(last) > 0.002;
    last.copy(now);
    still = stirs ? 0 : still + delta;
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

// For scripted checks: whether a story's move is under way, the story
// frame of a part, and where a part's disc centre is on the window (-1..1).
(globalThis as { explorerStoryMove?: unknown }).explorerStoryMove = () =>
  storyMove.on;
(globalThis as { explorerStoryFrame?: unknown }).explorerStoryFrame = (
  part: string,
) => {
  const f = storyFrame(part);
  return (
    f && { ...f, position: f.position.toArray(), target: f.target.toArray() }
  );
};
(globalThis as { explorerDiscOnWindow?: unknown }).explorerDiscOnWindow = (
  part: string,
) => {
  if (!bound) return null;
  const p = discCentre(part).project(bound.camera);
  return [p.x, p.y, p.z];
};
