/**
 * What an opened part holds (`model/holdings.ts`), drawn on its disc in
 * front of its members: each holding is its name and its value at the
 * playhead, as reported by running code, and nothing else.
 *
 * - Its value says "not known yet", quietly, until a report sets it; a note
 *   the table gives stands small under it, with the key's own name for a
 *   stored key or a lock.
 * - When the line at the playhead set it, it shows before → after, lit, and
 *   a short line joins it to the member that reported the step (or runs to
 *   the rim, toward the part that reported it).
 * - While a call about it is asked and not answered, a line runs from it to
 *   the rim, toward the part that was asked.
 * - While it is tied to a part of the map (a listener to the store it
 *   listens on), a steady line runs from it to the rim toward that part,
 *   named there. A tie to something not on the map is words under it.
 * - A pair that should agree is joined by a mark: out of step (they differ
 *   and have settled), catching up (they differ, not settled yet), or in
 *   step.
 *
 * A click selects it, in place: its card says what set it.
 */
import { Billboard, Line } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useRef, useState } from "react";
import { Color, Vector3 } from "three";
import type {
  HoldingAt,
  OpenCall,
  OutOfStep,
  PartHoldings,
} from "../model/holdings.ts";
import {
  fromBehind,
  heldRoute,
  HELD_SHAPE,
  HELD_SIZE,
  NAME_GROW,
  nameHeight,
  smallLine,
  tieWords,
  type InsideLayout,
  type LaidAgree,
  type LaidHeld,
} from "../model/insideLayout.ts";
import { allLines, playByPlayOf, type PlayLine } from "../model/playByPlay.ts";
import { holdingsAt } from "../insides.ts";
import { hoverFrom, hoverGone } from "../hover.ts";
import { currentState, usePlayback, world } from "../store.ts";
import { isDrag } from "./clicks.ts";
import { glyphSafe, KeepSize, Label } from "./Label.tsx";
import { useDeclutter } from "./Labels.tsx";
import { anchorPosition } from "./look.ts";
import { rimMeets } from "./rim.ts";
import { storyHoldings, storySpan, useStory } from "../ui/Story.tsx";

/** Colours of what is held. */
const INK = {
  name: "#ffffff",
  value: "#bfe6ff",
  quiet: "#8b94b6",
  lit: "#ffd166",
  small: "#9aa6cc",
  call: "#7fe0c8",
  tie: "#c6a8ff",
  out: "#ff8a7a",
};
const SHAPE_INK: Record<LaidHeld["slot"]["kind"], string> = {
  state: "#8fd3ff",
  key: "#9fe8d8",
  lock: "#ffb86b",
  listener: "#c6a8ff",
};
/** How high over the disc its lines run (m). */
const LINE_Y = 0.03;

/** What the holdings draw, keyed so a change redraws them. */
const keyOf = (h: PartHoldings | null, line: PlayLine | null) =>
  h
    ? JSON.stringify([
        h.holdings.map((x) => [x.text, x.note, x.tie, x.setBy?.at]),
        h.open.map((c) => [c.holding, c.asked.at]),
        h.agree.map((a) => [a.values, a.differ, a.settled]),
        line?.id,
      ])
    : "";

/** Whether the report that set a holding is the line at the playhead. */
const setNow = (h: HoldingAt, line: PlayLine | null) =>
  Boolean(
    line &&
    h.setBy &&
    Math.abs(h.setBy.at - line.at) < 1e-6 &&
    (h.setBy.step === line.step || h.setBy.step === "page.newDocument"),
  );

/** A point on the rim toward another part, from the disc's centre (m). */
function rimToward(
  part: string,
  other: string,
  centre: Vector3,
  r: number,
): [number, number] | null {
  for (const m of rimMeets.values())
    if (m.part === part && m.other === other)
      return [m.at[0] - centre.x, m.at[2] - centre.z];
  if (!world.index.part.has(other)) return null;
  const a = anchorPosition(other);
  const dx = a.x - centre.x;
  const dz = a.z - centre.z;
  const d = Math.hypot(dx, dz) || 1;
  return [(dx / d) * r, (dz / d) * r];
}

const labelOf = (id: string) => world.index.part.get(id)?.label ?? id;

export function Held({
  part,
  lay,
  centre,
  radius,
  lineAt,
  placeOf,
  keep,
}: {
  part: string;
  lay: InsideLayout;
  /** The disc's centre, and its radius with its margin. */
  centre: Vector3;
  radius: number;
  /** The line at the playhead, now. */
  lineAt: () => PlayLine | null;
  /** Where a step of this part is reported: its place on the disc. */
  placeOf: (step: string) => { x: number; z: number } | null;
  keep: () => boolean;
}) {
  // What it holds and the line at the playhead, read together: a holding
  // the line set reads before -> after from the first frame it is drawn.
  const read = () => ({
    h: holdingsAt(part, currentState().time),
    line: lineAt(),
  });
  const [state, setNowState] = useState(read);
  const key = useRef("");
  useFrame(() => {
    const r = read();
    const k = keyOf(r.h, r.line);
    if (k !== key.current) {
      key.current = k;
      setNowState(r);
    }
  });
  const { h: now, line } = state;
  // A story's start or end changes where the words stand (`storyBelow`).
  useStory((s) => s.story);
  useStory((s) => s.skip);
  const selected = usePlayback((s) =>
    s.selected?.type === "holding" && s.selected.part === part
      ? s.selected.id
      : null,
  );
  if (!now || lay.held.length === 0) return null;
  const byId = new Map(now.holdings.map((h) => [h.id, h]));
  // Each holding's lines first: a holding a member's line reaches from behind has
  // its words below its shape, and every line goes around the words where
  // they stand.
  const linesBy = new Map<string, HeldLine[]>();
  const below = new Set<string>();
  for (const laid of lay.held) {
    const h = byId.get(laid.slot.id);
    if (!h) continue;
    const lines = linesOf(
      part,
      h,
      setNow(h, line),
      now.open.filter((c) => c.holding === h.id),
      centre,
      radius,
      placeOf,
    );
    linesBy.set(h.id, lines);
    // A member's line: those at the rim go around the words, as they are.
    if (lines.some((l) => l.member && fromBehind([laid.x, laid.z], l.to)))
      below.add(h.id);
  }
  // In a story, each holding keeps one place for the whole story: below if
  // any line the story plays reaches it from behind (`storyFacts`).
  const facts = storyFacts(part, lay, placeOf);
  if (facts) {
    below.clear();
    for (const id of facts.below) below.add(id);
  }
  // In a story, a holding it neither names nor changes is its shape alone.
  const quiet = (id: string) => facts !== null && !facts.shown.has(id);
  const isBelow = (id: string) => below.has(id);
  // The member lines as drawn, for the tag of the step at the playhead
  // (`Inside.tsx`): from the holding to the member.
  memberRoutes.set(
    part,
    lay.held.flatMap((laid) =>
      (linesBy.get(laid.slot.id) ?? [])
        .filter((l) => l.member)
        .map((l) => ({
          to: l.to,
          route: heldRoute(lay, [laid.x, laid.z], l.to, radius, isBelow),
        })),
    ),
  );
  return (
    <>
      {lay.held.map((laid) => {
        const h = byId.get(laid.slot.id);
        if (!h) return null;
        const changed = setNow(h, line);
        const calls = now.open.filter((c) => c.holding === h.id);
        return (
          <group key={laid.slot.id}>
            <HeldThing
              part={part}
              laid={laid}
              h={h}
              changed={changed}
              calls={calls}
              selected={selected === h.id}
              below={below.has(h.id)}
              words={!quiet(h.id)}
              keep={keep}
            />
            <HeldLines
              part={part}
              lay={lay}
              laid={laid}
              h={h}
              lines={quiet(h.id) ? [] : (linesBy.get(h.id) ?? [])}
              radius={radius}
              below={isBelow}
              keep={keep}
            />
          </group>
        );
      })}
      {lay.agree.map((a) => (
        <AgreeMark
          key={a.pair.join("+")}
          part={part}
          laid={a}
          lay={lay}
          below={isBelow}
          agree={now.agree.find(
            (x) =>
              x.pair[0] === `${part}#${a.pair[0]}` &&
              x.pair[1] === `${part}#${a.pair[1]}`,
          )}
          keep={keep}
        />
      ))}
    </>
  );
}

/** Per part, its member lines as drawn now: the member's end, and the route (m, from the centre). */
export const memberRoutes = new Map<
  string,
  { to: [number, number]; route: [number, number][] }[]
>();

/** Per part, what the story on decides about its holdings (`storyFacts`). */
const factsCache = new Map<string, { key: string; facts: StoryFacts }>();

interface StoryFacts {
  /** Their words stand below their shape for the whole story. */
  below: Set<string>;
  /** Named by the story or set on one of its lines: the others are shapes only. */
  shown: Set<string>;
}

/**
 * In a story, for the holdings of `part`: those whose words stand below
 * their shape for the whole story (a member's line reaches them from
 * behind on a line the story plays), and those it shows in words (named at
 * one of its stops, or set on one of its lines). Null outside a story.
 */
function storyFacts(
  part: string,
  lay: InsideLayout,
  placeOf: (step: string) => { x: number; z: number } | null,
): StoryFacts | null {
  const named = storyHoldings();
  const span = storySpan();
  if (!named || !span) return null;
  const key = `${span[0]}|${span[1]}|${usePlayback.getState().version}|${[...named].join()}`;
  const hit = factsCache.get(part);
  if (hit?.key === key) return hit.facts;
  const below = new Set<string>();
  const shown = new Set<string>();
  for (const h of lay.held)
    if (named.has(`${part}#${h.slot.id}`)) shown.add(h.slot.id);
  for (const l of allLines(playByPlayOf(world))) {
    if (l.at < span[0] - 1e-6 || l.at > span[1] + 1e-6 || !l.step) continue;
    const now = holdingsAt(part, l.at + 0.02);
    for (const h of now?.holdings ?? []) {
      if (!setNow(h, l)) continue;
      shown.add(h.id);
      if (h.setBy?.reporter !== part) continue;
      const p = placeOf(h.setBy.step);
      const laid = lay.held.find((x) => x.slot.id === h.id);
      if (p && laid && fromBehind([laid.x, laid.z], [p.x, p.z]))
        below.add(h.id);
    }
  }
  const facts = { below, shown };
  factsCache.set(part, { key, facts });
  return facts;
}

/** A holding: its shape on the disc, and its lines over it. */
function HeldThing({
  part,
  laid,
  h,
  changed,
  calls,
  selected,
  below,
  words,
  keep,
}: {
  part: string;
  laid: LaidHeld;
  h: HoldingAt;
  changed: boolean;
  calls: OpenCall[];
  selected: boolean;
  /** Its words stand below its shape: a line reaches it from behind. */
  below: boolean;
  /** Its name and value are drawn; else its shape alone. */
  words: boolean;
  keep: () => boolean;
}) {
  const known = h.value !== null;
  const tint = changed
    ? new Color(INK.lit).multiplyScalar(1.5)
    : new Color(SHAPE_INK[laid.slot.kind]).multiplyScalar(known ? 1 : 0.45);
  const pick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (isDrag(e)) return;
    usePlayback.getState().select({ type: "holding", part, id: h.id });
  };
  const hover = {
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hoverFrom(
        `inside:${part}`,
        `${h.name} · ${h.text}${h.place ? ` · ${h.place}` : ""}${
          calls.length ? ` · asked: ${calls.map((c) => c.what).join(", ")}` : ""
        }`,
      );
    },
    onPointerOut: () => hoverGone(`inside:${part}`),
  };
  const size = changed ? 1.3 : 1;
  const tie = h.tie && !world.index.part.has(h.tie) ? tieWords(h.tie) : null;
  const small = smallLine(
    laid.slot.small,
    [h.note, tie].filter(Boolean).join("  ·  ") || null,
  );
  return (
    <group position={[laid.x, 0, laid.z]}>
      <group scale={size} onClick={pick} {...hover}>
        {laid.slot.kind === "lock" ? (
          <mesh position-y={0.06} rotation-x={-Math.PI / 2}>
            <torusGeometry args={[0.16, 0.035, 8, 28]} />
            <meshBasicMaterial color={tint} toneMapped={false} />
          </mesh>
        ) : laid.slot.kind === "key" ? (
          <mesh position-y={HELD_SHAPE / 2}>
            <boxGeometry args={[0.24, HELD_SHAPE, 0.16]} />
            <meshBasicMaterial color={tint} toneMapped={false} />
          </mesh>
        ) : laid.slot.kind === "listener" ? (
          <mesh position-y={HELD_SHAPE / 2}>
            <octahedronGeometry args={[0.15]} />
            <meshBasicMaterial color={tint} toneMapped={false} />
          </mesh>
        ) : (
          <mesh position-y={HELD_SHAPE / 2}>
            <cylinderGeometry args={[0.17, 0.17, HELD_SHAPE, 18]} />
            <meshBasicMaterial color={tint} toneMapped={false} />
          </mesh>
        )}
      </group>
      {selected && (
        <mesh position-y={0.02} rotation-x={-Math.PI / 2} raycast={() => null}>
          <ringGeometry args={[0.3, 0.36, 40]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} />
        </mesh>
      )}
      {words && (
        <HeldBlock
          name={`${part}|held:${h.id}`}
          laid={laid}
          below={below}
          lines={[
            {
              text: h.name,
              size: HELD_SIZE.name,
              color: INK.name,
              bold: changed || selected,
            },
            changed
              ? {
                  text: h.text,
                  before: h.before?.value ?? null,
                  size: HELD_SIZE.value,
                  color: INK.lit,
                  bold: true,
                }
              : {
                  text: h.text,
                  size: HELD_SIZE.value,
                  color: known ? INK.value : INK.quiet,
                  bold: false,
                },
            {
              text: small,
              size: HELD_SIZE.note,
              color: INK.small,
              bold: false,
            },
          ]}
          onPick={pick}
          keep={keep}
        />
      )}
    </group>
  );
}

interface BlockLine {
  text: string;
  size: number;
  color: string;
  bold: boolean;
  /** Shown before the text, dim, with an arrow: what it was before. */
  before?: string | null;
}

/**
 * A holding's lines over its shape, set from their left edge: one entry to
 * the declutter, each line in its own size and colour.
 */
function HeldBlock({
  name,
  laid,
  below,
  lines,
  onPick,
  keep,
}: {
  name: string;
  laid: LaidHeld;
  below: boolean;
  lines: BlockLine[];
  onPick: (e: ThreeEvent<MouseEvent>) => void;
  keep: () => boolean;
}) {
  const size = HELD_SIZE.value;
  const group = useDeclutter(`inside:${name}`, {
    // As wide as the layout keeps for it.
    chars: Math.ceil(laid.width / (size * 0.64 * NAME_GROW)),
    lines: lines.length,
    size,
    grow: { distance: 5, max: NAME_GROW },
    priority: 90,
    keep,
    over: true,
  });
  // In font units (the block grows as one).
  const left = -laid.width / 2 / NAME_GROW;
  let y = laid.height / 2 / NAME_GROW;
  return (
    <group
      ref={group}
      position={below ? [0, laid.below.y, laid.below.z] : [0, laid.rise, 0]}
    >
      <KeepSize distance={5} max={NAME_GROW}>
        <Billboard>
          {lines.map((l, i) => {
            const h = nameHeight("h", l.size) / NAME_GROW;
            y -= h;
            const at: [number, number, number] = [left, y + h / 2, 0];
            if (!l.text) return null;
            return l.before !== undefined ? (
              <Change key={i} at={at} line={l} onPick={onPick} />
            ) : (
              <group key={i} position={at} onClick={onPick}>
                <Label
                  fontSize={l.size}
                  color={l.color}
                  outlineWidth={l.size * 0.1}
                  outlineColor="#03050a"
                  weight={l.bold ? "bold" : "regular"}
                  anchorX="left"
                  anchorY="middle"
                  renderOrder={1}
                >
                  {l.text}
                </Label>
              </group>
            );
          })}
        </Billboard>
      </KeepSize>
    </group>
  );
}

/** A value line that changed now: before, dim, an arrow, then after, lit. */
function Change({
  at,
  line,
  onPick,
}: {
  at: [number, number, number];
  line: BlockLine;
  onPick: (e: ThreeEvent<MouseEvent>) => void;
}) {
  const before = `${line.before ?? "not known yet"} → `;
  // One text, coloured in two ranges: the new value follows the old one as
  // laid out in the same pass, in the same frame. Two texts would wait on
  // a measure of the first, a frame or more at a low frame rate.
  const from = glyphSafe(before).length;
  return (
    <group position={at} onClick={onPick}>
      <Label
        fontSize={line.size}
        color={line.color}
        // troika's own prop, passed through drei's Text, which does not type it.
        {...({
          colorRanges: {
            0: new Color(INK.quiet).getHex(),
            [from]: new Color(line.color).getHex(),
          },
        } as object)}
        outlineWidth={line.size * 0.1}
        outlineColor="#03050a"
        weight="bold"
        anchorX="left"
        anchorY="middle"
        renderOrder={1}
      >
        {before + line.text}
      </Label>
    </group>
  );
}

/** A line from a holding (see {@link linesOf}). */
interface HeldLine {
  key: string;
  /** Its far end, on the disc (m, from the centre). */
  to: [number, number];
  color: string;
  width: number;
  dashed?: boolean;
  /** The part it runs toward, named at the rim. */
  name?: string;
  /** It runs to a member of the part, not to the rim. */
  member?: boolean;
}

/**
 * The lines from a holding: to the member that set it now, or to the rim
 * toward the part that did; to the rim toward the part an open call asked;
 * to the rim toward the part it is tied to, named there.
 */
function linesOf(
  part: string,
  h: HoldingAt,
  changed: boolean,
  calls: OpenCall[],
  centre: Vector3,
  radius: number,
  placeOf: (step: string) => { x: number; z: number } | null,
): HeldLine[] {
  const out: HeldLine[] = [];
  const toRim = (other: string) => rimToward(part, other, centre, radius);
  let litToward: string | null = null;
  if (changed && h.setBy) {
    if (h.setBy.reporter === part) {
      const p = placeOf(h.setBy.step);
      if (p)
        out.push({
          key: "set",
          to: [p.x, p.z],
          color: INK.lit,
          width: 2.5,
          member: true,
        });
    } else {
      const to = toRim(h.setBy.reporter);
      if (to) {
        litToward = h.setBy.reporter;
        out.push({
          key: "set",
          to,
          color: INK.lit,
          width: 2.5,
          name: labelOf(h.setBy.reporter),
        });
      }
    }
  }
  for (const c of calls) {
    const asked = c.asked.reporter;
    if (asked === part || asked === litToward) continue;
    const to = toRim(asked);
    if (to)
      out.push({
        key: `call:${c.asked.at}`,
        to,
        color: INK.call,
        width: 1.6,
        dashed: true,
        name: labelOf(asked),
      });
  }
  if (h.tie && world.index.part.has(h.tie) && h.tie !== litToward) {
    const to = toRim(h.tie);
    if (to)
      out.push({
        key: "tie",
        to,
        color: INK.tie,
        width: 1.8,
        name: labelOf(h.tie),
      });
  }
  return out;
}

/** A holding's lines, drawn around the holdings' words. */
function HeldLines({
  part,
  lay,
  laid,
  h,
  lines: out,
  radius,
  below,
  keep,
}: {
  part: string;
  lay: InsideLayout;
  laid: LaidHeld;
  h: HoldingAt;
  lines: HeldLine[];
  radius: number;
  below: (id: string) => boolean;
  keep: () => boolean;
}) {
  return (
    <>
      {out.map((l) => (
        <group key={l.key}>
          <Line
            // Around the holdings' text, never through it.
            points={heldRoute(lay, [laid.x, laid.z], l.to, radius, below).map(
              ([x, z]) => [x, LINE_Y, z] as [number, number, number],
            )}
            color={l.color}
            lineWidth={l.width}
            dashed={l.dashed}
            dashSize={0.18}
            gapSize={0.12}
            transparent
            opacity={0.9}
            depthWrite={false}
            renderOrder={0.5}
            raycast={() => null}
          />
          {l.name && (
            <RimName
              name={`${part}|rim:${h.id}:${l.key}`}
              text={l.name}
              at={[l.to[0] * 1.04, 0.15, l.to[1] * 1.04]}
              color={l.color}
              keep={keep}
            />
          )}
        </group>
      ))}
    </>
  );
}

/** The name of the part a line from a holding runs toward, at the rim. */
function RimName({
  name,
  text,
  at,
  color,
  keep,
}: {
  name: string;
  text: string;
  at: [number, number, number];
  color: string;
  keep: () => boolean;
}) {
  const size = HELD_SIZE.note;
  const group = useDeclutter(`inside:${name}`, {
    chars: text.length,
    lines: 1,
    size,
    grow: { distance: 5, max: NAME_GROW },
    priority: 85,
    keep,
    over: true,
  });
  return (
    <group ref={group} position={at}>
      <KeepSize distance={5} max={NAME_GROW}>
        <Billboard>
          <Label
            fontSize={size}
            color={color}
            outlineWidth={size * 0.12}
            outlineColor="#03050a"
            weight="bold"
            renderOrder={1}
          >
            {text}
          </Label>
        </Billboard>
      </KeepSize>
    </group>
  );
}

/** The words of a pair's mark, and how it is drawn. */
export function agreeWords(a: OutOfStep): {
  text: string;
  color: string;
  width: number;
  dashed: boolean;
} | null {
  if (a.differ === null) return null;
  if (a.differ && a.settled)
    return {
      text: `out of step: tokens ${a.values[0]} vs tokens ${a.values[1]}`,
      color: INK.out,
      width: 3,
      dashed: false,
    };
  if (a.differ)
    return { text: "catching up", color: INK.quiet, width: 1.2, dashed: true };
  return { text: "in step", color: INK.quiet, width: 1, dashed: false };
}

/** The mark joining a pair of holdings that should agree. */
function AgreeMark({
  part,
  laid,
  lay,
  agree,
  below,
  keep,
}: {
  part: string;
  laid: LaidAgree;
  lay: InsideLayout;
  below: (id: string) => boolean;
  agree: OutOfStep | undefined;
  keep: () => boolean;
}) {
  const words = agree ? agreeWords(agree) : null;
  // As large as a value's line, nearly: it reads at least 12 px where the
  // values do.
  const size = HELD_SIZE.value * 0.8;
  const group = useDeclutter(`inside:${part}|agree:${laid.pair.join("+")}`, {
    chars: words?.text.length ?? 1,
    lines: 1,
    size,
    grow: { distance: 5, max: NAME_GROW },
    priority: 88,
    keep,
    over: true,
  });
  const [a, b] = laid.pair.map((id) => lay.held.find((h) => h.slot.id === id));
  if (!a || !b) return null;
  const route = heldRoute(
    lay,
    [a.x + 0.3, a.z],
    [b.x - 0.3, b.z],
    lay.radius,
    below,
    false,
  );
  // On the link it names, at its middle: it says what is in step with what.
  const mid = midway(route);
  return (
    <>
      {words && (
        <Line
          points={route.map(
            ([x, z]) => [x, LINE_Y + 0.02, z] as [number, number, number],
          )}
          color={words.color}
          lineWidth={words.width}
          dashed={words.dashed}
          dashSize={0.15}
          gapSize={0.12}
          transparent
          opacity={0.9}
          depthWrite={false}
          renderOrder={0.5}
          raycast={() => null}
        />
      )}
      <group ref={group} position={[mid[0], LINE_Y + 0.04, mid[1]]}>
        {words && (
          <KeepSize distance={5} max={NAME_GROW}>
            <Billboard>
              <Label
                fontSize={size}
                color={words.color}
                // Cut into the line it stands on.
                outlineWidth={size * 0.3}
                outlineColor="#03050a"
                weight={words.color === INK.out ? "bold" : "regular"}
                renderOrder={1}
              >
                {words.text}
              </Label>
            </Billboard>
          </KeepSize>
        )}
      </group>
    </>
  );
}

/** The point halfway along a route, by its length. */
function midway(route: [number, number][]): [number, number] {
  const len = (i: number) =>
    Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]);
  let left = 0;
  for (let i = 1; i < route.length; i++) left += len(i);
  left /= 2;
  for (let i = 1; i < route.length; i++) {
    const d = len(i);
    if (left <= d && d > 0) {
      const t = left / d;
      return [
        route[i - 1][0] + (route[i][0] - route[i - 1][0]) * t,
        route[i - 1][1] + (route[i][1] - route[i - 1][1]) * t,
      ];
    }
    left -= d;
  }
  return route[0];
}
