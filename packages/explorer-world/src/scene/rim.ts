/**
 * The rim of the open part's disc, for the lines of the map. While a part
 * is open its disc is the part: a line of the map (a link, a lit contact,
 * a traveller's path) that goes into it ends at the rim, and one that comes
 * out of it starts there. Where each lit line meets the rim is kept in
 * {@link rimMeets}, so that what is drawn inside the disc can pick it up
 * from that point.
 */
import { Vector3 } from "three";
import { usePlayback } from "../store.ts";
import { discCentre, discRadius } from "./Inside.tsx";
import { placementOf } from "./look.ts";

/** Where a lit line of the map meets the rim of the open part's disc. */
export interface RimMeet {
  /** The open part. */
  part: string;
  /** Whether the line goes into the part, or comes out of it. */
  side: "in" | "out";
  /** The point on the rim (world units). */
  at: [x: number, y: number, z: number];
  /** The part at the line's other end. */
  other: string;
  /** What line it is. */
  line: "contact" | "link" | "traveller";
}

/**
 * The lit lines meeting the open part's rim now, by a key of the line
 * (`contact:<from>><other>`, `link:<from>><to>`, `traveller:<op id>`).
 * Rewritten as the lines are drawn; empty while no part is open.
 */
export const rimMeets = new Map<string, RimMeet>();

/** The lit lines meeting the open part's rim now. */
export function openRimMeets(): RimMeet[] {
  const open = usePlayback.getState().open;
  return [...rimMeets.values()].filter((m) => m.part === open);
}

// For scripted checks.
(globalThis as { explorerRimMeets?: unknown }).explorerRimMeets = openRimMeets;

/** The open part's disc on the ground plan, if a part is open. */
export function openDisc(): { id: string; c: Vector3; r: number } | null {
  const id = usePlayback.getState().open;
  if (!id) return null;
  const r = discRadius(id);
  return r > 0 ? { id, c: discCentre(id), r } : null;
}

/**
 * The part a story's stop is opening (`openUp` with `fixed`), from the
 * press on: its disc is drawn from the first frame of the move, so the
 * map has nothing there from then on either.
 */
export function storyOpened(): string | null {
  const s = usePlayback.getState();
  const t = s.flight?.target;
  return t && typeof t === "object" && t.type === "open" && t.fixed
    ? s.openedOn === t.id
      ? t.id
      : null
    : null;
}

/**
 * Whether a part stands under the open part's disc, or the disc of the
 * part a story is opening (the part itself included): there, the disc is
 * what is drawn.
 */
export function underOpenDisc(id: string): boolean {
  const p = placementOf(id);
  if (!p || p.shape === "island") return false;
  return onOpenDisc(p.position[0], p.position[2]);
}

/** Whether the ground at (x, z) is under one of those discs. */
export function onOpenDisc(x: number, z: number): boolean {
  const opening = storyOpened();
  const discs = [
    openDisc(),
    opening && discRadius(opening) > 0
      ? { c: discCentre(opening), r: discRadius(opening) }
      : null,
  ];
  return discs.some((d) => d && Math.hypot(x - d.c.x, z - d.c.z) < d.r);
}
