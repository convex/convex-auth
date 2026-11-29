/**
 * Focus on the thing being shown. While a part is open (`open` and
 * `openedOn` in the store, kept through small moves and clicks by
 * `openRule.ts`), or a story's stop shows a part (`useStory` in
 * `ui/Story.tsx`: the part it opened up, else the part it selected), what
 * is not it recedes: other parts, other groups' grounds and rims, the links of the
 * map, the names. Receded is dimmer and flatter, not gone, so the viewer
 * still sees where they are. Kept at full strength: the open part and the
 * parts below it (a module's hooks), its group and the islands it stands on
 * (their names say where it is), and whatever acts now (each layer checks
 * that itself). Focus comes and goes eased over {@link EASE} seconds.
 */
import { useFrame } from "@react-three/fiber";
import { useState } from "react";
import { Color } from "three";
import type { Cluster } from "../layout/types.ts";
import { usePlayback, world } from "../store.ts";
import { useStory } from "../ui/Story.tsx";
import { placementOf } from "./look.ts";

/** How long focus takes to come or go (s). */
const EASE = 0.35;
/** How bright what recedes is drawn, at full focus. */
export const RECEDED = 0.28;

/**
 * A story's camera is moving from one view to the next: the map says
 * nothing meanwhile (no names but the open discs' own, no selection mark),
 * so the eye follows the discs (`storyFocus.ts`).
 */
export const storyMove = { on: false };

export const focus = {
  /** The part focused on, while focus is coming, held or going. */
  id: null as string | null,
  /** How far focus has come: 0 none, 1 full. */
  k: 0,
  /** The parts kept at full strength. */
  parts: new Set<string>(),
  /** The groups kept, as `island|cluster`. */
  groups: new Set<string>(),
  /** The islands kept: the ones the part stands on, up to the top. */
  islands: new Set<string>(),
};

function keep(id: string) {
  focus.parts = new Set([id]);
  focus.groups = new Set();
  focus.islands = new Set();
  // The parts below it (a module's hooks).
  for (const p of world.graph.parts) if (p.parent === id) focus.parts.add(p.id);
  let island = placementOf(id)?.island ?? null;
  while (island && !focus.islands.has(island)) {
    focus.islands.add(island);
    const at = world.layout.islands.find((i) => i.id === island);
    const c = at?.clusters.find((c: Cluster) => c.members.includes(id));
    if (at && c) focus.groups.add(`${at.id}|${c.id}`);
    island = at?.parentIsland ?? null;
  }
}

/** How bright a thing is drawn under focus: 1, or less while it recedes. */
export const recede = (kept: boolean) =>
  kept ? 1 : 1 - focus.k * focus.k * (3 - 2 * focus.k) * (1 - RECEDED);

export const partShade = (id: string) => recede(focus.parts.has(id));
export const groupShade = (key: string) => recede(focus.groups.has(key));
export const islandShade = (id: string) =>
  recede(focus.islands.has(id) || focus.parts.has(id));

/**
 * `c` scaled so its brightest channel is `peak`: lit things keep their
 * colour, where a colour times 2 or 3 clips to white on the screen.
 */
export function atPeak<T extends { r: number; g: number; b: number }>(
  c: T & { multiplyScalar(s: number): T },
  peak: number,
): T {
  return c.multiplyScalar(peak / Math.max(c.r, c.g, c.b, 1e-3));
}

const shadeColor = new Color();
const NIGHT = new Color("#141a2c");
/** A name's colour toward the night as it recedes (`shade` 1 keeps it). */
export function shaded(color: string, shade: number): string {
  if (shade >= 1) return color;
  return `#${shadeColor
    .set(color)
    .lerp(NIGHT, (1 - shade) * 0.85)
    .getHexString()}`;
}

/** A key that changes while focus moves, for layers that redraw on change. */
export const focusKey = () => `${focus.id}|${focus.k.toFixed(2)}`;

/**
 * How bright what is not kept is drawn now, as React state, for layers
 * drawn with props (lines): it changes in steps of a twentieth.
 */
export function useRecede(): number {
  const [shade, setShade] = useState(1);
  useFrame(() => {
    const now = Math.round(recede(false) * 20) / 20;
    if (now !== shade) setShade(now);
  });
  return shade;
}

// For scripted checks: what is focused on, and how far.
(globalThis as { explorerFocus?: unknown }).explorerFocus = () => ({
  id: focus.id,
  k: focus.k,
  parts: [...focus.parts],
  groups: [...focus.groups],
  islands: [...focus.islands],
});

/** The part shown now, if any: the one open, else a story stop's. */
function subject(): string | null {
  const s = usePlayback.getState();
  if (s.open) return s.open;
  if (s.openedOn) return s.openedOn;
  const story = useStory.getState();
  if (!story.story || story.at < 0) return null;
  if (story.staged) return story.staged;
  const sel = s.selected;
  return sel?.type === "part" && placementOf(sel.id)?.shape !== "island"
    ? sel.id
    : null;
}

/** Eases focus toward the part shown now. Mount once, before what reads it. */
export function FocusClock() {
  useFrame((_, delta) => {
    const open = subject();
    if (open && open !== focus.id) {
      // From one part straight to another: no fade between.
      focus.id = open;
      keep(open);
    }
    const goal = open ? 1 : 0;
    const step = Math.min(delta, 0.1) / EASE;
    focus.k =
      goal > focus.k
        ? Math.min(goal, focus.k + step)
        : Math.max(goal, focus.k - step);
    if (!open && focus.k === 0 && focus.id) {
      focus.id = null;
      focus.parts = new Set();
      focus.groups = new Set();
      focus.islands = new Set();
    }
  }, -1);
  return null;
}
