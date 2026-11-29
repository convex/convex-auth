import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import {
  useMemo,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  AdditiveBlending,
  Color,
  QuadraticBezierCurve3,
  Vector3,
  type Group,
  type Mesh,
} from "three";
import type { Cargo } from "../model/recording.ts";
import type { Movement } from "../model/schedule.ts";
import { currentState, hover, usePlayback, world } from "../store.ts";
import { Label } from "./Label.tsx";
import { lineEnd } from "./Inside.tsx";
import { anchorPosition } from "./look.ts";
import { storyMove } from "./focus.ts";
import { onOpenDisc } from "./rim.ts";
import { useStory } from "../ui/Story.tsx";
import { isDrag } from "./clicks.ts";
import { MOVEMENT_COLORS, TONE_COLORS } from "./palette.ts";

/** How cargo of a table is drawn, from the presentation. */
export function cargoLook(table: string): {
  shape: "key" | "coin" | "card";
  color: string;
} {
  const rule = world.presentation.cargo?.find((c) => c.table === table);
  return rule ?? { shape: "card", color: "#cfe6ff" };
}

/** The path of a movement: one arc, or two through the place it passes. */
export function movementPath(m: Movement): (t: number) => Vector3 {
  const ends = [m.from, m.to].map((a) => anchorPosition(a));
  // Into or out of the open part: at its rim (`lineEnd`).
  const points = [lineEnd(m.from, ends[1]), lineEnd(m.to, ends[0])];
  const curves: QuadraticBezierCurve3[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const lift = Math.min(14, 2 + a.distanceTo(b) * 0.28);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y = Math.max(a.y, b.y) + lift;
    curves.push(new QuadraticBezierCurve3(a, mid, b));
  }
  const lengths = curves.map((c) => c.getLength());
  const total = lengths.reduce((x, y) => x + y, 0);
  return (t: number) => {
    let d = Math.min(Math.max(t, 0), 1) * total;
    for (let i = 0; i < curves.length; i++) {
      if (d <= lengths[i] || i === curves.length - 1)
        return curves[i].getPointAt(Math.min(1, d / lengths[i]));
      d -= lengths[i];
    }
    return points[points.length - 1].clone();
  };
}

/** Eases in and out so a traveller departs and arrives gently. */
const ease = (t: number) =>
  t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

/** Every movement in flight now. */
export function Travellers() {
  const ids = usePlayback((s) => {
    void s.time;
    return currentState()
      .travellers.map((t) => t.movement.id)
      .join(",");
  });
  const movements = useMemo(
    () =>
      ids
        ? ids
            .split(",")
            .map((id) => world.timeline.movements.find((m) => m.id === id)!)
        : [],
    [ids],
  );
  return (
    <>
      {movements.map((m) => (
        <TravellerMesh key={m.id} movement={m} />
      ))}
    </>
  );
}

function TravellerMesh({ movement }: { movement: Movement }) {
  const whole = useRef<Group>(null);
  const group = useRef<Group>(null);
  const head = useRef<Mesh>(null);
  const path = useMemo(() => movementPath(movement), [movement]);
  const select = usePlayback((s) => s.select);
  const selected = usePlayback(
    (s) => s.selected?.type === "movement" && s.selected.id === movement.id,
  );
  const color = useMemo(
    () =>
      new Color(
        movement.tone === "normal"
          ? MOVEMENT_COLORS[movement.kind]
          : TONE_COLORS[movement.tone],
      ),
    [movement],
  );
  const start = useMemo(() => path(0), [path]);

  useFrame(() => {
    const { time } = currentState();
    const p = (time - movement.start) / (movement.end - movement.start);
    const at = path(ease(Math.min(Math.max(p, 0), 1)));
    group.current?.position.copy(at);
    // In a story: none while the camera moves, none on or under an open
    // disc (the disc shows what arrives at its rim).
    if (whole.current)
      whole.current.visible = !(
        useStory.getState().story &&
        (storyMove.on || onOpenDisc(at.x, at.z))
      );
    if (head.current)
      head.current.scale.setScalar(
        (selected ? 1.5 : 1) * (1 + 0.15 * Math.sin(time * 12)),
      );
  });

  const big = movement.kind === "request" || movement.kind === "response";
  return (
    <group ref={whole}>
      <Streak
        path={path}
        movement={movement}
        color={color}
        width={big ? 5 : 3.5}
      />
      <group
        ref={group}
        position={start}
        onClick={(e) => {
          if (isDrag(e)) return;
          e.stopPropagation();
          select({ type: "movement", id: movement.id });
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          hover.label = movement.label;
        }}
        onPointerOut={() => (hover.label = "")}
      >
        <mesh ref={head}>
          <sphereGeometry args={[big ? 0.55 : 0.4, 24, 16]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={4}
            toneMapped={false}
          />
        </mesh>
        {/* An invisible, larger target so a moving thing is easy to click. */}
        <mesh visible={false}>
          <sphereGeometry args={[1.4, 8, 8]} />
        </mesh>
        {movement.cargo.map((cargo, i) => (
          <group
            key={cargo.row}
            position={[(i - (movement.cargo.length - 1) / 2) * 2, 1.5, 0]}
          >
            <CargoMesh cargo={cargo} scale={1.5} labelled={false} />
          </group>
        ))}
      </group>
    </group>
  );
}

const STREAK_POINTS = 40;

/**
 * The trail behind a traveller: the stretch of its path it just covered,
 * fading out. Computed from the time, so it stays in place while paused.
 */
function Streak({
  path,
  movement,
  color,
  width,
}: {
  path: (t: number) => Vector3;
  movement: Movement;
  color: Color;
  width: number;
}) {
  const line = useRef<ComponentRef<typeof Line>>(null);
  const initial = useMemo(
    () => Array.from({ length: STREAK_POINTS }, (_, i) => path(i * 0.002)),
    [path],
  );
  const colors = useMemo(
    () =>
      Array.from({ length: STREAK_POINTS }, (_, i) => {
        const k = Math.pow(i / (STREAK_POINTS - 1), 2);
        return color.clone().multiplyScalar(k * 1.6);
      }),
    [color],
  );
  const flat = useMemo(() => new Float32Array(STREAK_POINTS * 3), []);
  useFrame(() => {
    const l = line.current;
    if (!l) return;
    const { time } = currentState();
    const p = ease(
      Math.min(
        Math.max((time - movement.start) / (movement.end - movement.start), 0),
        1,
      ),
    );
    const tail = Math.max(0, p - 0.3);
    for (let i = 0; i < STREAK_POINTS; i++) {
      // Points never coincide: a zero-length segment breaks the line shader.
      const v = path(tail + ((p - tail) * i) / (STREAK_POINTS - 1) + i * 1e-5);
      flat[i * 3] = v.x;
      flat[i * 3 + 1] = v.y + i * 1e-4;
      flat[i * 3 + 2] = v.z;
    }
    l.geometry.setPositions(flat);
    const m = l.material;
    m.blending = AdditiveBlending;
    m.depthWrite = false;
  });
  return (
    <Line
      ref={line}
      points={initial}
      vertexColors={colors}
      lineWidth={width}
      transparent
      raycast={() => null}
    />
  );
}

/** A row as cargo: a coin, a key or a card, as the presentation draws its table. */
export function CargoMesh({
  cargo,
  tint,
  scale = 1,
  labelled = true,
}: {
  cargo: Cargo;
  tint?: string;
  scale?: number;
  labelled?: boolean;
}) {
  const look = cargoLook(cargo.table);
  const color = tint ?? look.color;
  return (
    <group scale={scale}>
      {/* Still: a token at rest does nothing, so nothing moves. */}
      <group>
        {look.shape === "card" ? (
          <mesh>
            <boxGeometry args={[0.9, 0.12, 0.6]} />
            <meshStandardMaterial
              color={color}
              emissive={color}
              emissiveIntensity={1.8}
              toneMapped={false}
            />
          </mesh>
        ) : look.shape === "coin" ? (
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.5, 0.5, 0.14, 6]} />
            <meshStandardMaterial
              color={color}
              emissive={color}
              emissiveIntensity={1.6}
              metalness={0.9}
              roughness={0.25}
              toneMapped={false}
            />
          </mesh>
        ) : (
          <group rotation={[0, 0, Math.PI / 2]}>
            <mesh>
              <capsuleGeometry args={[0.2, 0.7, 6, 16]} />
              <meshStandardMaterial
                color={color}
                emissive={color}
                emissiveIntensity={2.2}
                toneMapped={false}
              />
            </mesh>
            <mesh position={[0, 0.62, 0]}>
              <torusGeometry args={[0.24, 0.07, 8, 24]} />
              <meshStandardMaterial
                color={color}
                emissive={color}
                emissiveIntensity={2.2}
                toneMapped={false}
              />
            </mesh>
          </group>
        )}
      </group>
      {labelled && (
        <Label
          billboard
          position={[0, 0.85, 0]}
          fontSize={0.42}
          color={color}
          weight="bold"
          outlineWidth={0.035}
          outlineColor="#03050a"
        >
          {cargo.label}
        </Label>
      )}
    </group>
  );
}

/** A held token's size in world units, at least. */
export const HELD_SIZE = 1.3;
/** Its size as a fraction of its distance to the camera, at least: from Home it still reads. */
const HELD_ON_SCREEN = 0.022;
/** How high over its holder a held token rests, and the gap between two, per unit of size. */
const HELD_LIFT = 2.2 / HELD_SIZE;
const HELD_GAP = 2.2 / HELD_SIZE;

/**
 * Where the `i`th of `n` tokens a holder holds rests, and how large it is,
 * seen from `camera`: over the holder, kept to a least size on the window.
 */
export function heldPlace(
  holder: string,
  i: number,
  n: number,
  camera: Vector3,
  out: Vector3,
): number {
  out.copy(anchorPosition(holder));
  const size = Math.max(HELD_SIZE, camera.distanceTo(out) * HELD_ON_SCREEN);
  out.x += (i - (n - 1) / 2) * HELD_GAP * size;
  out.y += HELD_LIFT * size;
  return size;
}

/** The cargo each caller holds now, hovering over it. */
export function Holdings() {
  const signature = usePlayback((s) => {
    void s.time;
    return [...currentState().holdings]
      .map(([holder, list]) => `${holder}:${list.map((c) => c.row).join(",")}`)
      .join("|");
  });
  const select = usePlayback((s) => s.select);
  const held = useMemo(() => {
    void signature;
    return [...currentState().holdings];
  }, [signature]);
  return (
    <>
      {held.flatMap(([holder, list]) =>
        list.map((cargo, i) => (
          <Held
            key={`${holder}/${cargo.row}`}
            holder={holder}
            i={i}
            n={list.length}
            onClick={(e) => {
              if (isDrag(e)) return;
              e.stopPropagation();
              select({
                type: "cargo",
                holder,
                table: cargo.table,
                row: cargo.row,
              });
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              hover.label = `${cargo.label}${cargo.derived ? " (derived)" : ""}`;
            }}
            onPointerOut={() => (hover.label = "")}
          >
            <CargoMesh cargo={cargo} labelled={false} />
          </Held>
        )),
      )}
    </>
  );
}

function Held({
  holder,
  i,
  n,
  children,
  ...handlers
}: {
  holder: string;
  i: number;
  n: number;
  children: ReactNode;
} & Pick<
  ComponentProps<"group">,
  "onClick" | "onPointerOver" | "onPointerOut"
>) {
  const ref = useRef<Group>(null);
  useFrame(({ camera }) => {
    const g = ref.current;
    if (g)
      g.scale.setScalar(heldPlace(holder, i, n, camera.position, g.position));
  });
  return (
    <group ref={ref} {...handlers}>
      {children}
    </group>
  );
}
