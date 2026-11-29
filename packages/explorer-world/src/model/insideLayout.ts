/**
 * Where the inside of a part is drawn when it opens up: on a disc of its
 * own, in metres from the disc's centre. A pure function of the inside, so
 * that it is the same for every viewer and can be tested.
 *
 * - The main export (the one class, else the only export that does
 *   something) stands in the middle, its members on a ring around it.
 * - The other exports that do something stand on a ring further out; the
 *   ones that only name a type sit on the rim, small.
 * - An export that is a part of its own (a hook) is not drawn again: it
 *   stands beside the module already.
 * - What the part holds sits on an arc at the front: its stored keys (a
 *   lock rings the key it is named after), then its state.
 * - Each place in its code that reports a step is a mark on the place it
 *   sits in, in a small ring; marks of code it does not export sit on the
 *   disc's own rim.
 */
import type { PartInside, Place } from "./inside.ts";

export type InsideShape =
  "class" | "function" | "member" | "value" | "type" | "reexport";

export interface LaidPlace {
  place: Place;
  x: number;
  z: number;
  shape: InsideShape;
  /** The radius of the ring its step marks stand on. */
  ring: number;
}

export interface LaidHolding {
  kind: "key" | "lock" | "state";
  name: string;
  x: number;
  z: number;
}

export interface LaidSite {
  id: string;
  step: string;
  /** The place it sits on, or `null` on the rim. */
  place: string | null;
  x: number;
  z: number;
}

export interface InsideLayout {
  radius: number;
  places: LaidPlace[];
  holds: LaidHolding[];
  sites: LaidSite[];
  /** What the part holds, with values (`model/holdings.ts`), in front. */
  held: LaidHeld[];
  /** Where the mark of each pair of its holdings that should agree stands. */
  agree: LaidAgree[];
}

/**
 * A holding to lay out (`model/holdings.ts`): its name, the name of its key
 * or lock in storage, and every text its value line and its note line show
 * in the recording, so that its block is as wide as the widest.
 */
export interface HeldSlot {
  id: string;
  name: string;
  kind: "state" | "key" | "lock" | "listener";
  /** The key's own name, small beside the holding's (a key, a lock). */
  small: string | null;
  values: string[];
  notes: string[];
}

/** A holding's block: its shape on the disc, its lines standing over it. */
export interface LaidHeld {
  slot: HeldSlot;
  x: number;
  z: number;
  /** The height of its block's middle over the disc (m). */
  rise: number;
  width: number;
  height: number;
  /**
   * Where its block's middle stands when its words go below its shape (a
   * line arrives from behind it): over the disc, and in front of the shape.
   */
  below: { y: number; z: number };
}

/** The mark between two holdings that should agree, in front of them. */
export interface LaidAgree {
  pair: [string, string];
  x: number;
  z: number;
  width: number;
}

const shapeOf = (p: Place): InsideShape =>
  p.from
    ? "reexport"
    : p.typeOnly
      ? "type"
      : p.of
        ? "member"
        : p.kind === "class"
          ? "class"
          : p.kind === "function" || p.kind === "default"
            ? "function"
            : "value";

const around = (n: number, r: number, start = -Math.PI / 2) =>
  Array.from({ length: n }, (_, i) => {
    const a = start + (i / Math.max(1, n)) * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r] as const;
  });

/** The radius of a place's shape (m). */
export const SHAPE_SIZE: Record<InsideShape, number> = {
  class: 0.4,
  function: 0.14,
  member: 0.11,
  value: 0.125,
  type: 0.05,
  reexport: 0.06,
};

/** The size of a name on the disc (m), before it grows with distance. */
export const NAME_SIZE = {
  class: 0.17,
  export: 0.11,
  member: 0.095,
  steps: 0.088,
  key: 0.075,
  title: 0.26,
  path: 0.09,
};

/** How much a name grows, seen from as far as an opened part is framed. */
export const NAME_GROW = 1.8;
/** The width of a character, in font sizes (on average). */
const EM = 0.64;
/** A line's height, in font sizes. */
const LINE = 1.3;

/** The width of a name on the disc, grown (m). */
export const nameWidth = (text: string, size: number) =>
  Math.max(...text.split("\n").map((l) => l.length)) * size * EM * NAME_GROW;

/** The height of a name on the disc, grown (m). */
export const nameHeight = (text: string, size: number) =>
  text.split("\n").length * size * LINE * NAME_GROW;

/**
 * The opened disc is seen from as far out as up (`openFrame.ts`): a point
 * `y` over the disc and `z` toward the viewer stands `UP.y * y - UP.z * z`
 * up the window (m).
 */
export const UP = {
  y: 5.2 / Math.hypot(5.2, 6.4),
  z: 6.4 / Math.hypot(5.2, 6.4),
};

/** How high over its place a name stands, and where a place's step list begins. */
export const nameRise = (shape: InsideShape, name: string) =>
  Math.max(
    shapeHeight(shape) + (shape === "class" ? 0.24 : 0.17),
    // Its bottom clears the back of its ring of step marks on the window.
    (ringOf(shape) * UP.z + 0.06 + nameHeight(name, placeNameSize(shape)) / 2) /
      UP.y,
  );
export const shapeHeight = (shape: InsideShape) =>
  shape === "class" ? 0.08 : shape === "value" ? 0.05 : SHAPE_SIZE[shape] * 1.6;
/** A place's name size. */
export const placeNameSize = (shape: InsideShape) =>
  shape === "member"
    ? NAME_SIZE.member
    : shape === "class"
      ? NAME_SIZE.class
      : NAME_SIZE.export;

/**
 * Where a place's step list stands, from the place: its middle, laid on the
 * disc (y 0), its top just under the place's name on the window, beside
 * its step marks.
 */
export function stepsBox(
  shape: InsideShape,
  name: string,
  list: string,
): { x: number; z: number; halfWidth: number; height: number; size: number } {
  const size = stepsSize(shape);
  const w = nameWidth(list, size);
  const h = nameHeight(list, size);
  const nameBottom =
    nameRise(shape, name) * UP.y - nameHeight(name, placeNameSize(shape)) / 2;
  const top = Math.min(shapeHeight(shape) * UP.y, nameBottom - 0.04);
  return {
    x: ringOf(shape) + STEPS_GAP + w / 2,
    z: (h / 2 - top) / UP.z,
    halfWidth: w / 2,
    height: h,
    size,
  };
}

/** A step list's size, as a share of its place's name: no less, so it reads beside it. */
export const STEPS_SHARE = 0.72;
/** The size of a place's step list: at least {@link STEPS_SHARE} of its name's. */
export const stepsSize = (shape: InsideShape) =>
  Math.max(NAME_SIZE.steps, STEPS_SHARE * placeNameSize(shape));

/** The gap between a place's step marks and its step list (m). */
export const STEPS_GAP = 0.1;

/** The names of the steps a place can report, once each, in source order. */
export function stepsOf(inside: PartInside, place: string): string[] {
  const list = inside.sites
    .filter((s) => s.place === place)
    .sort((a, b) => a.line - b.line)
    .map((s) => s.step);
  return [...new Set(list)];
}

/** The mark before the step at the playhead in a step list, and before the others. */
export const STEP_MARK = { now: "› ", other: "  " };

/** A place's step list: one step to a line, the one at the playhead (`now`) marked. */
export const stepList = (steps: string[], now: string | null) =>
  steps
    .map((s) => (s === now ? STEP_MARK.now : STEP_MARK.other) + s)
    .join("\n");

/** The most step lines a place shows beside it: the latest ones. */
export const STEP_LINES = 3;

/**
 * The steps a place's list shows: the latest `STEP_LINES` of those given,
 * under a line "+n" that counts the ones before them.
 */
export function shownSteps(steps: string[]): string[] {
  if (steps.length <= STEP_LINES) return steps;
  return [`+${steps.length - STEP_LINES}`, ...steps.slice(-STEP_LINES)];
}

/**
 * The room a place's step list needs, whichever of its steps it shows: as
 * many lines as `shownSteps` can give, each as wide as its widest step.
 */
export function reserveList(steps: string[]): string {
  if (steps.length === 0) return "";
  const widest = steps.reduce((a, b) => (b.length > a.length ? b : a));
  const lines =
    Math.min(steps.length, STEP_LINES) + (steps.length > STEP_LINES ? 1 : 0);
  return stepList(Array(lines).fill(widest), null);
}

/** The ring a place's step marks stand on. */
const ringOf = (shape: InsideShape) =>
  shape === "class" ? 0.62 : shape === "member" ? 0.3 : 0.26;

/**
 * The room a place takes on the disc: to its left and right (m, across the
 * window), behind and in front of it (m, along the disc's depth). Its name
 * stands over it, centred; its step list stands to its right, from the top
 * of its shape down.
 */
interface Room {
  left: number;
  right: number;
  back: number;
  front: number;
}

interface Cell extends Room {
  place: Place;
  shape: InsideShape;
}

function cellOf(inside: PartInside, place: Place, shape: InsideShape): Cell {
  const ring = ringOf(shape);
  const nameSize =
    shape === "class"
      ? NAME_SIZE.class
      : shape === "member"
        ? NAME_SIZE.member
        : NAME_SIZE.export;
  const half = nameWidth(place.name, nameSize) / 2;
  const steps = stepsOf(inside, place.id);
  const text = reserveList(steps);
  const list = steps.length
    ? ring + STEPS_GAP + nameWidth(text, stepsSize(shape))
    : 0;
  // On the window: the name's top, and the list's bottom.
  const top =
    nameRise(shape, place.name) * UP.y + nameHeight(place.name, nameSize) / 2;
  const box = steps.length ? stepsBox(shape, place.name, text) : null;
  const bottom = box ? box.z * UP.z + box.height / 2 : 0;
  return {
    place,
    shape,
    left: Math.max(half, ring) + 0.12,
    right: Math.max(half, ring, list) + 0.12,
    back: Math.max(ring, top / UP.z) + 0.16,
    front: Math.max(ring, bottom / UP.z) + 0.16,
  };
}

/** Rows of cells, each no wider than `width`, in order. */
function rowsOf<C extends Room>(cells: C[], width: number): C[][] {
  const rows: C[][] = [];
  let row: C[] = [];
  let w = 0;
  for (const c of cells) {
    const cw = c.left + c.right;
    if (row.length && w + cw > width) {
      rows.push(row);
      row = [];
      w = 0;
    }
    row.push(c);
    w += cw;
  }
  if (row.length) rows.push(row);
  return rows;
}

/** Places the rows from the back of the disc to its front; returns the extent. */
function placeRows<C extends Room>(
  rows: C[][],
  z0: number,
  put: (c: C, x: number, z: number) => void,
) {
  let z = z0;
  let x1 = 0;
  for (const row of rows) {
    const back = Math.max(...row.map((c) => c.back));
    const front = Math.max(...row.map((c) => c.front));
    const width = row.reduce((w, c) => w + c.left + c.right, 0);
    let x = -width / 2;
    z += back;
    for (const c of row) {
      x += c.left;
      put(c, x, z);
      x += c.right;
    }
    x1 = Math.max(x1, width / 2);
    z += front;
  }
  return { z, x: x1 };
}

/** The radius of the circle round a set of rooms placed on the disc. */
function enclosing(placed: { c: Room; x: number; z: number }[]): number {
  let r = 0;
  for (const { c, x, z } of placed)
    for (const dx of [-c.left, c.right])
      for (const dz of [-c.back, c.front])
        r = Math.max(r, Math.hypot(x + dx, z + dz));
  return r;
}

/** The sizes of a holding's lines (m, before they grow). */
export const HELD_SIZE = {
  name: 0.125,
  value: 0.125,
  note: 0.08,
};
/** How high a holding's shape stands (m). */
export const HELD_SHAPE = 0.12;
/** The gap between two holdings of a pair, where their mark stands (m). */
const PAIR_GAP = 0.6;

/** A holding's small line: its key's own name, then its note. */
export const smallLine = (small: string | null, note: string | null) =>
  [small, note].filter(Boolean).join("  ·  ");

/** A holding's lines: its name, its value, and small, its key's name and its note. */
export function heldBlock(slot: HeldSlot): { width: number; height: number } {
  const smalls = slot.notes.length
    ? slot.notes.map((n) => smallLine(slot.small, n))
    : [smallLine(slot.small, null)];
  const width = Math.max(
    nameWidth(slot.name, HELD_SIZE.name),
    ...slot.values.map((v) => nameWidth(v, HELD_SIZE.value)),
    ...smalls.map((v) => nameWidth(v, HELD_SIZE.note)),
  );
  const height =
    nameHeight("h", HELD_SIZE.name) +
    nameHeight("h", HELD_SIZE.value) +
    nameHeight("h", HELD_SIZE.note);
  return { width, height };
}

/** How high a holding's block stands: its bottom just over its shape on the window. */
export const heldRise = (height: number) =>
  (HELD_REACH.top + 0.04 + height / 2) / UP.y;

/**
 * How far a holding's shape reaches on the window, lit (it grows when the
 * line at the playhead set it): over its middle, and across (m).
 */
export const HELD_REACH = {
  r: 0.25,
  top: HELD_SHAPE * 1.3 * UP.y + 0.25 * UP.z,
};

/** The height of the words of a pair's mark (m, grown). */
const agreeHeight = () => nameHeight("h", HELD_SIZE.note);
/**
 * Where a holding's words stand below its shape, on the window: a line from
 * behind it then reaches its shape without crossing them. Just over the
 * disc, in front of the shape, the top of the words clear of the shape lit.
 */
export function heldBelow(height: number): { y: number; z: number } {
  const y = 0.02 + (height / 2) * UP.y;
  return {
    y,
    z: (UP.y * y + HELD_REACH.r * UP.z + 0.06 + height / 2) / UP.z,
  };
}
/** How far in front of its shape a holding's words below reach (m, on the disc). */
const belowReach = (height: number) =>
  (HELD_REACH.r * UP.z + 0.06 + height) / UP.z;
/**
 * How far in front of its pair's shapes a pair's mark stands (m): below
 * the words of either, when they stand below.
 */
const agreeIn = (blocks: { height: number }[]) =>
  Math.max(...blocks.map((b) => belowReach(b.height))) +
  (0.06 + agreeHeight() / 2) / UP.z;

/** A row's cell of holdings: one, or a pair that should agree, side by side. */
interface HeldCell extends Room {
  slots: HeldSlot[];
  /** Each one's shape, across from the cell's middle. */
  at: number[];
  blocks: { width: number; height: number }[];
}

function heldCell(slots: HeldSlot[]): HeldCell {
  const blocks = slots.map(heldBlock);
  const top = Math.max(
    ...blocks.map((b) => heldRise(b.height) * UP.y + b.height / 2),
  );
  const back = top / UP.z + 0.14;
  if (slots.length === 1) {
    const half = Math.max(blocks[0].width / 2, 0.25) + 0.14;
    return {
      slots,
      at: [0],
      blocks,
      left: half,
      right: half,
      back,
      front: belowReach(blocks[0].height) + 0.14,
    };
  }
  const [a, b] = blocks;
  return {
    slots,
    at: [-(a.width + PAIR_GAP) / 2, (b.width + PAIR_GAP) / 2],
    blocks,
    left: a.width + PAIR_GAP / 2 + 0.14,
    right: b.width + PAIR_GAP / 2 + 0.14,
    back,
    front: agreeIn(blocks) + agreeHeight() / 2 / UP.z + 0.16,
  };
}

/** Every order of a few things, the given one first. */
function orders_<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) =>
    orders_([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [
      x,
      ...rest,
    ]),
  );
}

/** The widest words a pair's mark can say, as wide as the pair. */
const agreeWidth = (c: HeldCell) => c.left + c.right - 0.28;

export function layInside(
  inside: PartInside,
  held: HeldSlot[] = [],
  pairs: [string, string][] = [],
  /**
   * For a holding tied to or called by a part of the map: which way that
   * part is across the window (-1 left, 1 right). Of the layouts nearly as
   * small as the smallest, the one with each such holding furthest toward
   * its side wins, so its line to the rim crosses no other holding.
   */
  bearing: Record<string, number> = {},
): InsideLayout {
  const shown = inside.places.filter((p) => !p.part && p.kind !== "all");
  const tops = shown.filter((p) => !p.of);
  const runtime = tops.filter((p) => !p.typeOnly && !p.from);
  const classes = runtime.filter((p) => p.kind === "class");
  const main =
    classes.length === 1
      ? classes[0]
      : runtime.length === 1
        ? runtime[0]
        : null;
  const members = main ? shown.filter((p) => p.of === main.id) : [];
  const others = runtime.filter((p) => p !== main);
  const rim = tops.filter((p) => p.typeOnly || p.from);

  // The main export on a row of its own at the back; its members, then the
  // other exports, in rows as wide as makes the disc smallest.
  const cells = new Map<Place, Cell>();
  const cell = (p: Place, shape: InsideShape) => {
    const c = cellOf(inside, p, shape);
    cells.set(p, c);
    return c;
  };
  const head = main ? [cell(main, shapeOf(main))] : [];
  const body = [
    ...members.map((p) => cell(p, "member")),
    ...others.map((p) => cell(p, shapeOf(p))),
  ];
  // What it holds, with values, in rows in front: a pair that should
  // agree side by side, its mark between them. With them, the keys, the
  // lock and the state the structure names are not drawn again.
  const heldCells: HeldCell[] = [];
  for (const slot of held) {
    if (heldCells.some((c) => c.slots.includes(slot))) continue;
    const pair = pairs.find((p) => p.includes(slot.id));
    const other = pair && held.find((h) => h !== slot && pair.includes(h.id));
    heldCells.push(heldCell(other ? [slot, other] : [slot]));
  }
  const holdsOwn = held.length ? [] : inside.holds;
  const keys = holdsOwn.filter((h) => h.kind === "key");
  const keyRow = keys.map((h) => ({
    h,
    half: Math.max(0.2, nameWidth(h.name, NAME_SIZE.key) / 2 + 0.1),
  }));
  // A key's name stands over it (`KEY_NAME_RISE`): the row starts far
  // enough in front that the name clears what is behind it on the window.
  const keyH = nameHeight("k", NAME_SIZE.key);
  const keyIn = (KEY_NAME_RISE * UP.y + keyH / 2) / UP.z + 0.08;
  const keyDepth = keys.length ? keyIn + 0.25 : 0;
  const state = holdsOwn.filter((h) => h.kind === "state");
  // State is not drawn (what a part holds is drawn with values).
  const stateDepth = 0;
  type Laid = {
    places: LaidPlace[];
    held: LaidHeld[];
    agree: LaidAgree[];
    radius: number;
    front: number;
  };
  const laidAll: Laid[] = [];
  let best: Laid | null = null;
  const widest = Math.max(
    0.6,
    ...[...cells.values()].map((c) => c.left + c.right),
  );
  const widestHeld = Math.max(0, ...heldCells.map((c) => c.left + c.right));
  const total = body.reduce((w, c) => w + c.left + c.right, 0);
  const heldTotal = heldCells.reduce((w, c) => w + c.left + c.right, 0);
  const keysWidth = keyRow.reduce((w, k) => w + 2 * k.half, 0);
  // The holdings' cells in each order (few: a part holds a handful), the
  // table's first: the order that makes the disc smallest wins.
  const orders = heldCells.length <= 5 ? orders_(heldCells) : [heldCells];
  for (let k = 0; k <= 12; k++) {
    for (const order of orders)
      for (let j = 0; j <= (heldCells.length ? 8 : 0); j++) {
        const width = Math.max(widest, keysWidth) + ((total - widest) * k) / 12;
        const heldWidth = widestHeld + ((heldTotal - widestHeld) * j) / 8;
        const placed: { c: Room; x: number; z: number }[] = [];
        const places: LaidPlace[] = [];
        const rows = [...(head.length ? [head] : []), ...rowsOf(body, width)];
        const end = placeRows(rows, 0, (c, x, z) => {
          places.push({
            place: c.place,
            x,
            z,
            shape: c.shape,
            ring: ringOf(c.shape),
          });
          placed.push({ c, x, z });
        });
        const laidHeld: LaidHeld[] = [];
        const agree: LaidAgree[] = [];
        const heldEnd = placeRows(
          rowsOf(order, heldWidth),
          end.z + (heldCells.length ? 0.1 : 0),
          (c, x, z) => {
            placed.push({ c, x, z });
            c.slots.forEach((slot, i) =>
              laidHeld.push({
                slot,
                x: x + c.at[i],
                z,
                rise: heldRise(c.blocks[i].height),
                below: heldBelow(c.blocks[i].height),
                ...c.blocks[i],
              }),
            );
            if (c.slots.length === 2)
              agree.push({
                pair: [c.slots[0].id, c.slots[1].id],
                x: (c.at[0] + c.at[1]) / 2 + x,
                z: z + agreeIn(c.blocks),
                width: agreeWidth(c),
              });
          },
        );
        // Centre it all in depth, the holdings' rows in front included.
        const depth =
          (heldCells.length ? heldEnd.z : end.z) + keyDepth + stateDepth;
        for (const p of places) p.z -= depth / 2;
        for (const h of laidHeld) h.z -= depth / 2;
        for (const a of agree) a.z -= depth / 2;
        for (const p of placed) p.z -= depth / 2;
        const front = end.z - depth / 2;
        let radius = enclosing(placed);
        const corner = (x: number, z: number) =>
          (radius = Math.max(radius, Math.hypot(x, z)));
        corner(keysWidth / 2, front + keyDepth);
        corner(state.length * 0.08, front + keyDepth + stateDepth);
        laidAll.push({ places, held: laidHeld, agree, radius, front });
      }
  }
  const smallest = Math.min(...laidAll.map((l) => l.radius));
  const toward = (l: Laid) =>
    l.held.reduce((s, h) => s + (bearing[h.slot.id] ?? 0) * h.x, 0);
  for (const l of laidAll)
    if (
      l.radius <= smallest * 1.03 + 1e-9 &&
      (!best ||
        toward(l) > toward(best) + 1e-6 ||
        (Math.abs(toward(l) - toward(best)) <= 1e-6 && l.radius < best.radius))
    )
      best = l;
  const radius = Math.max(0.7, best!.radius + 0.1);
  const places = best!.places;
  const laidHeld = best!.held;
  const laidAgree = best!.agree;
  // Types and re-exports, small and unnamed, on the back of the rim.
  rim.forEach((p, i) => {
    const a = -Math.PI + (Math.PI * (i + 1)) / (rim.length + 1);
    places.push({
      place: p,
      x: Math.cos(a) * (radius + 0.2),
      z: Math.sin(a) * (radius + 0.2),
      shape: shapeOf(p),
      ring: 0.14,
    });
  });

  // What it holds: its stored keys in a row in front, a lock on the key it
  // is named after; its state in a row in front of them.
  const holds: LaidHolding[] = [];
  let x = -keysWidth / 2;
  const keyZ = best!.front + keyIn;
  for (const k of keyRow) {
    x += k.half;
    holds.push({ kind: "key", name: k.h.name, x, z: keyZ });
    x += k.half;
  }
  state.forEach((h, i) =>
    holds.push({
      kind: "state",
      name: h.name,
      x: (i - (state.length - 1) / 2) * 0.16,
      z: best!.front + keyDepth + stateDepth * 0.6,
    }),
  );
  for (const l of holdsOwn.filter((h) => h.kind === "lock")) {
    const key = holds.find((h) => h.kind === "key" && h.name === l.detail);
    holds.push({
      kind: "lock",
      name: l.name,
      x: key?.x ?? 0,
      z: key?.z ?? radius,
    });
  }

  // Step marks: a small ring on each place, in the order of the source.
  const at = new Map(places.map((p) => [p.place.id, p]));
  const byPlace = new Map<string | null, typeof inside.sites>();
  for (const s of inside.sites) {
    const key = s.place && at.has(s.place) ? s.place : null;
    byPlace.set(key, [...(byPlace.get(key) ?? []), s]);
  }
  const sites: LaidSite[] = [];
  for (const [key, list] of byPlace) {
    const p = key ? at.get(key)! : null;
    const ordered = [...list].sort((a, b) => a.line - b.line);
    if (p) {
      around(ordered.length, p.ring).forEach(([dx, dz], i) =>
        sites.push({
          id: ordered[i].id,
          step: ordered[i].step,
          place: key,
          x: p.x + dx,
          z: p.z + dz,
        }),
      );
    } else {
      around(ordered.length, radius - 0.08).forEach(([x, z], i) =>
        sites.push({
          id: ordered[i].id,
          step: ordered[i].step,
          place: null,
          x,
          z,
        }),
      );
    }
  }
  return { radius, places, holds, sites, held: laidHeld, agree: laidAgree };
}

/** The words under a holding's value for a tie to something not on the map. */
export const tieWords = (tie: string) => `tied to ${tie}`;

/** The text of a holding's value line as it changes: before, then after. */
export const changeText = (before: string, after: string) =>
  `${before} → ${after}`;

/**
 * The slots of a part's holdings: each one's name, its key's name for a
 * key or a lock, and every value line and note line the recording's
 * changes give it (`model/holdings.ts`): the value, the change from the
 * one before, the note, and the words of a tie to something not on the map.
 */
export function heldSlots(
  defs: { id: string; name: string; kind: HeldSlot["kind"]; place?: string }[],
  changes: {
    holding: string;
    value: string | null;
    note: string | null;
    tie: string | null;
  }[],
  notKnown: string,
  isPart: (id: string) => boolean,
): HeldSlot[] {
  return defs.map((d) => {
    const values = new Set([notKnown]);
    const notes = new Set<string>();
    let before = notKnown;
    for (const c of changes) {
      if (c.holding !== d.id) continue;
      const after = c.value ?? notKnown;
      values.add(after);
      values.add(changeText(before, after));
      before = after;
      if (c.note) notes.add(c.note);
      if (c.tie && !isPart(c.tie)) notes.add(tieWords(c.tie));
    }
    return {
      id: d.id,
      name: d.name,
      kind: d.kind,
      small:
        (d.kind === "key" || d.kind === "lock") && d.place ? d.place : null,
      values: [...values],
      notes: [...notes],
    };
  });
}

/** How high a stored key's name stands over it (m). */
export const KEY_NAME_RISE = 0.26;

/** The margin of the disc around what it holds (m). */
export const DISC_MARGIN = 0.4;

/** Where the title stands: over the back of the rim. */
export const titleAt = (radius: number) => ({
  y: 0.25,
  z: -(radius + DISC_MARGIN) - 0.1,
});

/** A box a name takes, from the disc's centre: its middle, half its width, its height (m). */
export interface NameBox {
  /** The place it names or lists the steps of, if any. */
  of: string | null;
  x: number;
  y: number;
  z: number;
  halfWidth: number;
  height: number;
}

/**
 * The boxes of the names on an open disc, grown as seen from where it is
 * framed: the title and its path, each place's name and step list, and the
 * stored keys'. What the camera must keep on the window (`openFrame.ts`).
 */
export function nameBoxes(
  lay: InsideLayout,
  title: { label: string; path: string },
): NameBox[] {
  const out: NameBox[] = [];
  const t = titleAt(lay.radius);
  const titleW = nameWidth(title.label, NAME_SIZE.title);
  out.push({
    of: null,
    x: 0,
    ...t,
    halfWidth: titleW / 2,
    height: nameHeight("T", NAME_SIZE.title),
  });
  if (title.path) {
    const w = nameWidth(title.path, NAME_SIZE.path);
    out.push({
      of: null,
      x: titleW / 2 + 0.25 + w / 2,
      ...t,
      halfWidth: w / 2,
      height: nameHeight("T", NAME_SIZE.path),
    });
  }
  // A holding's words, over its shape, and where they stand below it.
  for (const h of lay.held)
    for (const at of [
      { y: h.rise, z: h.z },
      { y: h.below.y, z: h.z + h.below.z },
    ])
      out.push({
        of: `held:${h.slot.id}`,
        x: h.x,
        ...at,
        halfWidth: h.width / 2,
        height: h.height,
      });
  for (const a of lay.agree)
    out.push({
      of: `agree:${a.pair.join("+")}`,
      x: a.x,
      y: 0,
      z: a.z,
      halfWidth: a.width / 2,
      height: nameHeight("h", HELD_SIZE.note),
    });
  for (const n of insideNames(lay)) {
    if (n.kind === "state") continue;
    const p = n.place ? lay.places.find((x) => x.place.id === n.place) : null;
    if (n.kind === "key") {
      const h = lay.holds.find((x) => `hold:${x.kind}:${x.name}` === n.key);
      if (h)
        out.push({
          of: null,
          x: h.x,
          y: KEY_NAME_RISE,
          z: h.z,
          halfWidth: nameWidth(n.text, NAME_SIZE.key) / 2,
          height: nameHeight(n.text, NAME_SIZE.key),
        });
      continue;
    }
    if (!p) continue;
    if (n.kind === "steps") {
      const b = stepsBox(
        p.shape,
        p.place.name,
        reserveList(
          n.text.split("\n").map((l) => l.slice(STEP_MARK.other.length)),
        ),
      );
      out.push({
        of: p.place.id,
        x: p.x + b.x,
        y: 0,
        z: p.z + b.z,
        halfWidth: b.halfWidth,
        height: b.height,
      });
      continue;
    }
    const size = placeNameSize(p.shape);
    out.push({
      of: p.place.id,
      x: p.x,
      y: nameRise(p.shape, n.text),
      z: p.z,
      halfWidth: nameWidth(n.text, size) / 2,
      height: nameHeight(n.text, size),
    });
  }
  return out;
}

/** How far the camera is from an open disc after "Open up" (m). */
export const OPEN_UP_DISTANCE = Math.hypot(5.2, 6.4);

/** A name drawn on an open disc. */
export interface InsideName {
  key: string;
  /** The place it names, or `null` for a holding. */
  place: string | null;
  kind: "export" | "member" | "steps" | "key" | "state";
  text: string;
  /** Wins a crowded spot over a lower one. */
  priority: number;
  /** Shown from nearer than this (m). */
  far: number;
}

/**
 * The names on an open disc, by rank. Every export that does something and
 * every member is named from where "Open up" puts the camera, and wins over
 * everything else on the disc: a step's name never takes a member's place.
 * Beside a place, the names of the steps it can report, one to a line
 * (`stepList`); the reported ones are lit where it is drawn. The
 * stored keys are named from the same distance; state only close in.
 */
export function insideNames(lay: InsideLayout): InsideName[] {
  // As far as an opened part is framed whole (`scene/openFrame.ts`), names
  // on its far side included; farther, they are too small to read anyway.
  const far = OPEN_UP_DISTANCE * 2.5;
  const out: InsideName[] = [];
  for (const p of lay.places) {
    if (p.shape === "type" || p.shape === "reexport") continue;
    out.push({
      key: p.place.id,
      place: p.place.id,
      kind: p.shape === "member" ? "member" : "export",
      text: p.place.name,
      priority: p.shape === "class" ? 62 : p.shape === "member" ? 60 : 59,
      far,
    });
    const steps = [
      ...new Set(
        lay.sites.filter((s) => s.place === p.place.id).map((s) => s.step),
      ),
    ];
    if (steps.length)
      out.push({
        key: `${p.place.id}|steps`,
        place: p.place.id,
        kind: "steps",
        text: stepList(steps, null),
        priority: 52,
        far,
      });
  }
  for (const h of lay.holds) {
    if (h.kind === "lock") continue;
    out.push({
      key: `hold:${h.kind}:${h.name}`,
      place: null,
      kind: h.kind === "key" ? "key" : "state",
      text: h.name,
      priority: h.kind === "key" ? 55 : 45,
      far: h.kind === "key" ? far : 3.4,
    });
  }
  return out;
}

/** A point on a disc (m, from its centre): x, z. */
export type DiscPoint = [number, number];

/**
 * The elevations (degrees) the lines keep clear of text from: the opened
 * view's (`UP`), the one the story frames from first (`storyFocus.ts`) and
 * the layout keeps the names apart from. Lower, a text block covers so much
 * of the disc behind it that the rows of holdings close off.
 */
const VIEW_ELEVATIONS = [(Math.atan2(UP.z, UP.y) * 180) / Math.PI];

/** How far a line keeps from a holding's text (m). */
const TEXT_CLEARANCE = 0.08;

/** An area of the disc: min x, min z, max x, max z. */
type Area = [number, number, number, number];

/**
 * Where a holding's text stands over the disc, as seen from the
 * elevations above: a text block stands `rise` over its shape and faces
 * the camera, so on the window it covers the disc behind its shape.
 */
export function heldTextAreas(
  lay: InsideLayout,
  below: (id: string) => boolean = () => false,
): Area[] {
  return lay.held.map((h) => {
    let near = -Infinity;
    let far = Infinity;
    const at = below(h.slot.id)
      ? { y: h.below.y, z: h.z + h.below.z }
      : { y: h.rise, z: h.z };
    for (const deg of VIEW_ELEVATIONS) {
      const a = (deg * Math.PI) / 180;
      const [up, back] = [Math.cos(a), Math.sin(a)];
      // On the window plane, v = up·y − back·z; the disc (y = 0) is at −back·z.
      const top = up * at.y + h.height / 2;
      const bottom = up * at.y - h.height / 2;
      far = Math.min(far, at.z - top / back);
      near = Math.max(near, at.z - bottom / back);
    }
    const m = TEXT_CLEARANCE;
    return [h.x - h.width / 2 - m, far - m, h.x + h.width / 2 + m, near + m];
  });
}

/** Whether the segment p→q passes through the inside of `a` (Liang–Barsky). */
function crosses(p: DiscPoint, q: DiscPoint, a: Area): boolean {
  const e = 1e-4;
  const [dx, dz] = [q[0] - p[0], q[1] - p[1]];
  // Each side: k·t ≤ room, for the point p + t·(q − p).
  const sides: [number, number][] = [
    [-dx, p[0] - (a[0] + e)],
    [dx, a[2] - e - p[0]],
    [-dz, p[1] - (a[1] + e)],
    [dz, a[3] - e - p[1]],
  ];
  let t0 = 0;
  let t1 = 1;
  for (const [k, room] of sides) {
    if (Math.abs(k) < 1e-12) {
      if (room < 0) return false;
      continue;
    }
    const t = room / k;
    if (k < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return false;
  }
  return t1 - t0 > 1e-6;
}

const inside = (p: DiscPoint, a: Area) =>
  p[0] > a[0] && p[0] < a[2] && p[1] > a[1] && p[1] < a[3];

/**
 * How far a line keeps from a holding's shape (m, from its middle): the
 * shape's radius, lit, and as much again, so a line passing it never
 * looks as if it touched it.
 */
const SHAPE_CLEARANCE = 0.45;

/**
 * The holdings' shapes, and (with `links`) the link between a pair that
 * should agree: a line to one holding passing over another's shape, or
 * along that link, would read as if it were about the other.
 */
function heldShapeAreas(lay: InsideLayout, links: boolean): Area[] {
  const c = SHAPE_CLEARANCE;
  const out: Area[] = lay.held.map((h) => [h.x - c, h.z - c, h.x + c, h.z + c]);
  if (links)
    for (const g of lay.agree) {
      const [a, b] = g.pair.map((id) => lay.held.find((x) => x.slot.id === id));
      if (a && b)
        // Between the two shapes' areas, overlapping them: a line goes
        // round the pair's outer corners, never bends at a shape.
        out.push([
          Math.min(a.x, b.x) + c / 2,
          Math.min(a.z, b.z) - 0.12,
          Math.max(a.x, b.x) - c / 2,
          Math.max(a.z, b.z) + 0.12,
        ]);
    }
  return out;
}

/** Whether a line from a holding at `at` to `to` arrives from behind it: its words then stand below. */
export const fromBehind = (at: DiscPoint, to: DiscPoint) =>
  to[1] < at[1] - 1e-3;

/**
 * A line over an opened part's disc from `from` to `to` that passes
 * through no holding's text, as seen from the opened view: the
 * shortest way around the text blocks, by their corners, on the disc
 * (within `radius`). Text that covers an end of it cannot be gone around,
 * and is not. Straight when there is no way around.
 */
export function heldRoute(
  lay: InsideLayout,
  from: DiscPoint,
  to: DiscPoint,
  radius: number,
  below?: (id: string) => boolean,
  links = true,
): DiscPoint[] {
  const areas = [
    ...heldTextAreas(lay, below),
    ...heldShapeAreas(lay, links),
  ].filter((a) => !inside(from, a) && !inside(to, a));
  const clear = (p: DiscPoint, q: DiscPoint) =>
    areas.every((a) => !crosses(p, q, a));
  if (clear(from, to)) return [from, to];
  const e = 0.02;
  const corners: DiscPoint[] = areas
    .flatMap((a): DiscPoint[] => [
      [a[0] - e, a[1] - e],
      [a[2] + e, a[1] - e],
      [a[0] - e, a[3] + e],
      [a[2] + e, a[3] + e],
    ])
    .filter(
      (c) =>
        Math.hypot(c[0], c[1]) <= radius && areas.every((a) => !inside(c, a)),
    );
  const nodes: DiscPoint[] = [from, to, ...corners];
  const dist = nodes.map(() => Infinity);
  const prev = nodes.map(() => -1);
  const done = nodes.map(() => false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < nodes.length; i++)
      if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || u === 1) break;
    done[u] = true;
    for (let v = 0; v < nodes.length; v++) {
      if (done[v] || !clear(nodes[u], nodes[v])) continue;
      const d =
        dist[u] +
        Math.hypot(nodes[v][0] - nodes[u][0], nodes[v][1] - nodes[u][1]);
      if (d < dist[v]) {
        dist[v] = d;
        prev[v] = u;
      }
    }
  }
  if (dist[1] === Infinity) return [from, to];
  const path: DiscPoint[] = [];
  for (let i = 1; i >= 0; i = prev[i]) path.unshift(nodes[i]);
  return path;
}
