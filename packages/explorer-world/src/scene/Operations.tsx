/**
 * One moving thing per operation of the client (see `model/operations.ts`):
 * a bright body that goes from the module that reported a step to the next
 * one, in the order the steps were reported, out to the way out with its
 * call and back, and on to the storage keys it wrote. Behind it, the way it
 * came, fading. Its size is kept on screen, so that from the distance of
 * the whole browser region it still reads as the one thing acting, and
 * where it is going.
 *
 * What its call carried rides with it, one small shape per thing in a row
 * over it (see {@link Loads}): out to the way out, and back to the storage
 * key that took it, where it is put down.
 *
 * Everything is a function of the playback time.
 */
import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type ComponentRef } from "react";
import {
  AdditiveBlending,
  Color,
  Vector3,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
  Quaternion,
} from "three";
import { loadName, type OpLoad, type OpPath } from "../model/operations.ts";
import type { Cargo } from "../model/recording.ts";
import { currentState, hover, usePlayback, world } from "../store.ts";
import { isDrag } from "./clicks.ts";
import { atPeak, storyMove } from "./focus.ts";
import { lineEnd } from "./Inside.tsx";
import { openDisc, rimMeets } from "./rim.ts";
import { anchorPosition } from "./look.ts";
import { TONE_COLORS } from "./palette.ts";
import { CargoMesh, cargoLook, heldPlace } from "./Travellers.tsx";
import { useRimTag } from "./RimLine.tsx";
import { useStory } from "../ui/Story.tsx";

/** In a story, nothing on the map is lit while the camera moves. */
const quietMove = () => storyMove.on && !!useStory.getState().story;

/** Shown seconds an operation stays at its last place before it fades. */
const WHITE = new Color("#ffffff");
const LINGER = 0.6;
/** The body's radius as a fraction of its distance to the camera. */
const ON_SCREEN = 0.011;
/** Its radius in world units, at least: close in, it is not huge. */
const LEAST = 0.35;

/**
 * A colour per kind of operation, from its name: the same kind always has
 * the same colour, and the world names no kind. An operation that failed is
 * red from the step that reported the error (at time `t`), not before.
 */
export const opColor = (op: OpPath, t = Infinity) => {
  if (op.tone === "error" && t >= (op.errorAt ?? -Infinity))
    return TONE_COLORS.error;
  let h = 0;
  for (const ch of op.kind) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return new Color().setHSL((h % 360) / 360, 0.75, 0.7).getStyle();
};

/** Where an operation is at time `t`, and how far along its path (0..n-1). */
export function opAt(
  op: OpPath,
  t: number,
  positions: Vector3[],
  out = new Vector3(),
): number {
  const p = op.points;
  if (t <= p[0].at) {
    out.copy(positions[0]);
    return 0;
  }
  for (let i = 0; i < p.length - 1; i++) {
    if (t < p[i + 1].at) {
      const k = (t - p[i].at) / (p[i + 1].at - p[i].at);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const a = positions[i];
      const b = positions[i + 1];
      out.lerpVectors(a, b, e);
      // An arc over the ground, higher for a longer way.
      out.y += Math.sin(Math.PI * e) * Math.min(6, 0.25 * a.distanceTo(b));
      return i + e;
    }
  }
  out.copy(positions[positions.length - 1]);
  return p.length - 1;
}

/** Until when an operation is drawn: its fade, and every load put down resting on its key. */
const shownUntil = (o: OpPath) =>
  Math.max(o.points.at(-1)!.at + LINGER, ...o.loads.map((l) => l.held ?? 0));

export function Operations() {
  // A live world is replaced as it grows: read its operations again then.
  const version = usePlayback((s) => s.version);
  const ops = useMemo(() => {
    void version;
    return world.timeline.ops;
  }, [version]);
  const live = usePlayback((s) => {
    const t = s.time;
    return world.timeline.ops
      .filter((o) => o.points[0].at <= t && t <= shownUntil(o))
      .map((o) => o.id)
      .join(",");
  });
  const shown = useMemo(
    () =>
      live
        ? live
            .split(",")
            .map((id) => ops.find((o) => o.id === id))
            .filter((o): o is OpPath => o !== undefined)
        : [],
    [live, ops],
  );
  return (
    <>
      {shown.map((op) => (
        <Operation key={`${op.id}@${op.points.length}`} op={op} />
      ))}
    </>
  );
}

const TRAIL = 48;

/** Whether a point is under the open part's disc, inside its rim. */
function underDisc(p: Vector3): boolean {
  const disc = openDisc();
  return !!disc && Math.hypot(p.x - disc.c.x, p.z - disc.c.z) < disc.r * 0.97;
}

/** Whether a point is on the open part's rim. */
function onRim(p: Vector3): boolean {
  const disc = openDisc();
  if (!disc) return false;
  return Math.abs(Math.hypot(p.x - disc.c.x, p.z - disc.c.z) - disc.r) < 0.6;
}

/** Whether an operation, at path position `along`, rests at the open part. */
function arrived(op: OpPath, along: number, open: string | null): boolean {
  const j = Math.round(along);
  return (
    open !== null &&
    Math.abs(along - j) < 1e-3 &&
    op.points[Math.min(j, op.points.length - 1)].anchor === open
  );
}

/**
 * Whether an operation's way at path position `along` is going into or
 * coming out of the open part (or resting there, having come in), and the
 * stop at its other end.
 */
function rimMeet(
  op: OpPath,
  along: number,
  open: string | null,
): { part: string; side: "in" | "out"; other: string } | null {
  if (!open) return null;
  const j = Math.min(Math.floor(along), op.points.length - 1);
  const here = op.points[j].anchor;
  const next = op.points[j + 1]?.anchor;
  if (next === open && here !== open)
    return { part: open, side: "in", other: here };
  if (here === open && next !== undefined && next !== open)
    return { part: open, side: "out", other: next };
  if (here === open && next === undefined && j > 0)
    return { part: open, side: "in", other: op.points[j - 1].anchor };
  return null;
}

function Operation({ op }: { op: OpPath }) {
  const body = useRef<Group>(null);
  const core = useRef<Mesh>(null);
  const halo = useRef<Mesh>(null);
  const line = useRef<ComponentRef<typeof Line>>(null);
  const select = usePlayback((s) => s.select);
  // A line into the open part ends at its rim (`lineEnd`).
  const open = usePlayback((s) => s.open);
  const positions = useMemo(() => {
    const at = op.points.map((p) => anchorPosition(p.anchor).clone());
    // The rim toward the nearest stop outside the open part, before it,
    // else after it: two stops in a row in the part keep to one point of
    // the rim, never its middle.
    const outside = (i: number) => {
      for (let j = i - 1; j >= 0; j--)
        if (op.points[j].anchor !== open) return at[j];
      for (let j = i + 1; j < at.length; j++)
        if (op.points[j].anchor !== open) return at[j];
      return null;
    };
    return op.points.map((p, i) => {
      if (p.anchor !== open) return at[i];
      const toward = outside(i);
      return toward ? lineEnd(p.anchor, toward) : at[i];
    });
  }, [op, open]);
  // An operation wholly in the open part is the disc's to show.
  const within = open !== null && op.points.every((p) => p.anchor === open);
  // The way it came keeps its kind's colour; the body turns red once the
  // error is reported.
  const color = useMemo(() => new Color(opColor(op, -Infinity)), [op]);
  const failed = useMemo(() => new Color(opColor(op)), [op]);
  const colors = useMemo(
    () =>
      Array.from({ length: TRAIL }, (_, i) =>
        color.clone().multiplyScalar(Math.pow(i / (TRAIL - 1), 1.5) * 1.4),
      ),
    [color],
  );
  const flat = useMemo(() => new Float32Array(TRAIL * 3), []);
  const at = useMemo(() => new Vector3(), []);
  const v = useMemo(() => new Vector3(), []);
  // A way that is no longer drawn meets no rim.
  useEffect(() => () => void rimMeets.delete(`traveller:${op.id}`), [op.id]);
  // Waiting at the rim it is named, as the list names it (its code name
  // without a phrase), the way the rim's tags are (`RimLine.tsx`): the
  // disc's names are the open part's, not this one's.
  const tag = useRimTag("tag");

  useFrame(({ camera }) => {
    const { time } = currentState();
    const end = op.points.at(-1)!.at;
    // What the client did by itself is drawn quieter than an action.
    const quiet = op.unasked ? 0.45 : 1;
    const fade =
      (time > end ? Math.max(0, 1 - (time - end) / LINGER) : 1) * quiet;
    const along = opAt(op, time, positions, at);
    // Its way into or out of the open part ends at the rim (`lineEnd`):
    // where it meets the rim is kept, and once it has arrived, what it
    // does there is the disc's to show, not the map's.
    const meet = rimMeet(op, along, usePlayback.getState().open);
    const key = `traveller:${op.id}`;
    if (meet && fade > 0)
      rimMeets.set(key, { ...meet, at: at.toArray(), line: "traveller" });
    else rimMeets.delete(key);
    // Waiting at the rim, it is a small mark in its own colour, not a glow.
    const rim = onRim(at);
    const g = body.current;
    if (g) {
      g.position.copy(at);
      const r = Math.max(LEAST, camera.position.distanceTo(at) * ON_SCREEN);
      g.scale.setScalar(
        r * (op.unasked ? 0.6 : 1) * (0.6 + 0.4 * fade) * (rim ? 0.45 : 1),
      );
      g.visible = !(
        arrived(op, along, usePlayback.getState().open) ||
        underDisc(at) ||
        quietMove()
      );
      const open = usePlayback.getState().open;
      if (rim && g.visible && fade > 0.05 && open)
        tag.place(
          world.presentation.phrases?.ops?.[op.kind] ?? op.kind,
          `#${color.getHexString()}`,
          at,
          open,
        );
      else tag.hide();
    }
    const now = time >= (op.errorAt ?? Infinity) ? failed : color;
    for (const m of [core.current, halo.current])
      if (m) {
        const mat = m.material as MeshBasicMaterial;
        mat.opacity = (m === core.current ? 1 : rim ? 0 : 0.28) * fade;
        mat.color.copy(now);
        // The brightest thing in view, in its own colour: lightened, at
        // full strength, never past it (times 3 clipped to white).
        if (m === core.current)
          atPeak(rim ? mat.color : mat.color.lerp(WHITE, 0.3), 1);
      }
    // The way it came: the last stretch of its path, fading behind it.
    const l = line.current;
    if (l) {
      const from = Math.max(0, along - 4);
      for (let i = 0; i < TRAIL; i++) {
        const s = from + ((along - from) * i) / (TRAIL - 1);
        // The time at path position s.
        const j = Math.min(Math.floor(s), op.points.length - 1);
        const k = s - j;
        const t =
          j >= op.points.length - 1
            ? op.points[j].at
            : op.points[j].at + k * (op.points[j + 1].at - op.points[j].at);
        opAt(op, t, positions, v);
        flat[i * 3] = v.x;
        flat[i * 3 + 1] = v.y + i * 1e-4;
        flat[i * 3 + 2] = v.z + i * 1e-5;
      }
      l.geometry.setPositions(flat);
      l.material.opacity = fade;
      l.visible = !within && !quietMove();
      l.material.blending = AdditiveBlending;
      l.material.depthWrite = false;
    }
  });

  const label = `${op.kind} · ${op.points
    .map((p) => p.step)
    .filter((s, i, a) => a.indexOf(s) === i)
    .join(" → ")}`;
  return (
    <>
      <Line
        ref={line}
        points={Array.from(
          { length: TRAIL },
          (_, i) => [i * 1e-3, 0, 0] as [number, number, number],
        )}
        vertexColors={colors}
        lineWidth={4}
        transparent
        raycast={() => null}
      />
      <group
        ref={body}
        onClick={(e) => {
          if (isDrag(e)) return;
          e.stopPropagation();
          select({ type: "op", id: op.id });
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          hover.label = label;
        }}
        onPointerOut={() => (hover.label = "")}
      >
        <mesh ref={core}>
          <sphereGeometry args={[1, 24, 16]} />
          <meshBasicMaterial color={color} toneMapped={false} transparent />
        </mesh>
        <mesh ref={halo}>
          <sphereGeometry args={[2.2, 24, 16]} />
          <meshBasicMaterial
            color={color}
            toneMapped={false}
            transparent
            depthWrite={false}
            blending={AdditiveBlending}
          />
        </mesh>
      </group>
      {op.loads.length > 0 && <Loads op={op} positions={positions} />}
    </>
  );
}

/** Shown seconds a load takes to appear, or to go into the way out or down onto its key. */
const HAND = 0.3;
/** A load's size, and the gap between loads, as multiples of the body's radius. */
const LOAD_SIZE = 3.4;
const LOAD_GAP = 3.8;
/** How high over the body the row of loads rides, in body radii. */
const LOAD_LIFT = 4.2;

/**
 * What the operation's call carried, riding over its body: a row facing
 * the camera, one shape per thing, as the storage keys draw a token (a coin,
 * a key), and a hollow ring for a field the recorder redacted. A load
 * appears where the body picked it up, goes into the way out, or comes
 * back from it and is put down onto the key that took it.
 */
function Loads({ op, positions }: { op: OpPath; positions: Vector3[] }) {
  const groups = useRef<(Group | null)[]>([]);
  const select = usePlayback((s) => s.select);
  const at = useMemo(() => new Vector3(), []);
  const right = useMemo(() => new Vector3(), []);
  const up = useMemo(() => new Vector3(), []);
  const goal = useMemo(() => new Vector3(), []);
  const still = useMemo(() => new Quaternion(), []);

  useFrame(({ camera }) => {
    const { time } = currentState();
    opAt(op, time, positions, at);
    const r =
      Math.max(LEAST, camera.position.distanceTo(at) * ON_SCREEN) *
      (op.unasked ? 0.6 : 1);
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    // The loads riding now, in a row.
    const riding = op.loads.filter(
      (l) => time >= l.from - HAND && time <= l.to,
    );
    op.loads.forEach((l, i) => {
      const g = groups.current[i];
      if (!g) return;
      // One put down rests on its key until the key shows it held.
      const rest =
        l.held !== undefined ? Math.max(l.to + HAND, l.held) : l.to + HAND;
      const shown = time >= l.from - HAND && time < rest;
      g.visible = shown;
      if (!shown) return;
      const slot = Math.max(0, riding.indexOf(l));
      const n = Math.max(1, riding.length);
      g.position
        .copy(at)
        .addScaledVector(right, (slot - (n - 1) / 2) * LOAD_GAP * r)
        .addScaledVector(up, LOAD_LIFT * r);
      g.quaternion.copy(camera.quaternion);
      let size = LOAD_SIZE * r;
      if (time < l.from) {
        // Appearing: from the key it was picked up at, or out of the body.
        const k = (time - (l.from - HAND)) / HAND;
        if (l.at) {
          const held = heldPlace(l.at, 0, 1, camera.position, goal);
          g.position.lerp(goal, 1 - k);
          g.quaternion.slerp(still, 1 - k);
          size = size * k + held * (1 - k);
        } else size *= k;
      } else if (time > l.to) {
        const k = Math.min(1, (time - l.to) / HAND);
        if (l.dir === "back" && l.at) {
          // Put down onto the key that took it, at rest as the key draws
          // what it holds.
          const held = heldPlace(l.at, 0, 1, camera.position, goal);
          g.position.lerp(goal, k);
          g.quaternion.slerp(still, k);
          size = size * (1 - k) + held * k;
        } else size *= 1 - k;
      }
      g.scale.setScalar(Math.max(1e-3, size));
    });
  });

  return (
    <>
      {op.loads.map((l, i) => (
        <group
          key={i}
          ref={(g) => {
            groups.current[i] = g;
          }}
          visible={false}
          onClick={(e) => {
            if (isDrag(e)) return;
            e.stopPropagation();
            select({ type: "op", id: op.id });
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            hover.label = `${l.dir === "out" ? "carried out" : "carried back"}: ${loadName(l.load)}`;
          }}
          onPointerOut={() => (hover.label = "")}
        >
          <LoadMesh load={l.load} />
        </group>
      ))}
    </>
  );
}

const REDACTED_COLOR = "#c3cad8";

/** The colour a carried thing is drawn in, and named in. */
export const loadColor = (load: OpLoad["load"]) =>
  load.kind === "redacted"
    ? REDACTED_COLOR
    : load.cargo
      ? cargoLook(load.cargo.table).color
      : cargoLook("").color;

function LoadMesh({ load }: { load: OpLoad["load"] }) {
  if (load.kind === "redacted")
    return (
      <mesh>
        <torusGeometry args={[0.36, 0.12, 10, 28]} />
        <meshStandardMaterial
          color={REDACTED_COLOR}
          emissive={REDACTED_COLOR}
          emissiveIntensity={1.4}
          toneMapped={false}
        />
      </mesh>
    );
  const cargo: Cargo = load.cargo ?? {
    table: "",
    row: load.secret,
    label: `${load.type} secret ${load.secret}`,
    secret: load.secret,
  };
  return <CargoMesh cargo={cargo} labelled={false} />;
}
