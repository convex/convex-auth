/**
 * Which part is open (`Inside.tsx`), and whether it is framed.
 *
 * A part opened on purpose (Open up, a story's stop) stays open and framed
 * until the viewer closes it (the card's ✕, another selection, Home) or
 * moves clearly away from it: farther than KEEP_OPEN times the distance it
 * was framed from, or with it off the window. The story's own moves never
 * count as moving away: a first visit frames the whole part, then glides
 * to a nearer frame, and the farther camera is not the viewer's doing. Orbiting, panning and zooming
 * in keep it. It is open from the moment it is opened: through its flight
 * there too, so the move has its disc to go to.
 *
 * Otherwise a part opens by distance: the selected one from nearer than
 * `selected`, else the nearest within `near`.
 *
 * Pure: it works on the numbers it is given.
 */

/** How much farther than its framing an opened part is kept open. */
export const KEEP_OPEN = 1.25;

/** A part that could open, and the camera's distance to its disc (m). */
export interface OpenCandidate {
  id: string;
  distance: number;
}

/** The part opened on purpose, as the camera sees it now. */
export interface Opened {
  id: string;
  /** How far from the disc's centre it was framed (m). */
  reach: number;
  /** Its disc's centre is on the window. */
  onScreen: boolean;
  /** The camera has been within reach since it was opened. */
  arrived: boolean;
  /** A story's own move is taking the camera to it now. */
  moving?: boolean;
}

export interface OpenChoice {
  /** The part open, if any. */
  open: string | null;
  /** The part opened on purpose is still kept: it is open and framed. */
  kept: boolean;
  /** The camera came within reach of the opened part just now. */
  arrived: boolean;
  /** The opened part was moved away from: it is no longer kept. */
  left: boolean;
}

/** Whether a part opened on purpose is kept open from here. */
export function keepsOpened(o: Opened, distance: number): boolean {
  return o.onScreen && distance <= o.reach * KEEP_OPEN;
}

export function chooseOpen(
  candidates: OpenCandidate[],
  selected: string | null,
  opened: Opened | null,
  reach: { selected: number; near: number },
): OpenChoice {
  const mine = opened && candidates.find((c) => c.id === opened.id);
  if (opened && mine && (opened.moving || keepsOpened(opened, mine.distance)))
    return { open: opened.id, kept: true, arrived: true, left: false };
  if (opened && mine && !opened.arrived)
    return { open: opened.id, kept: false, arrived: false, left: false };
  let best: string | null = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const chosen = c.id === selected;
    if (c.distance <= (chosen ? reach.selected : reach.near)) {
      if (chosen) {
        best = c.id;
        break;
      }
      if (c.distance < bestD) {
        best = c.id;
        bestD = c.distance;
      }
    }
  }
  return {
    open: best,
    kept: false,
    arrived: false,
    left: Boolean(opened && mine && opened.arrived),
  };
}

/**
 * Whether a new selection keeps a part opened on purpose open: it is the
 * part, or something inside it (an operation, a run or a step it took part
 * in: `partsOf` gives the parts a selection is about). Anything else closes
 * it.
 */
export function selectionKeepsOpened<S>(
  selection: S | null,
  opened: string,
  partsOf: (s: S) => string[],
): boolean {
  return selection !== null && partsOf(selection).includes(opened);
}
