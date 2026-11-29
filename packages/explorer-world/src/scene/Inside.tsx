/**
 * A part opened up. Close in on a module and its inside rises above it, on
 * a disc of its own (`model/insideLayout.ts`): what it exports (the members
 * of its main export around it), what it holds (its stored keys, the lock
 * on one, its state), and, around each export or member, a ring with one
 * segment for each place in its code that reports a step. A segment is
 * warm once running code reported that step, and flashes as it does; the
 * others stay slate. A place that reported is warm too, and under its name
 * stand the names of the steps it reported. Only one part is open at a
 * time: one opened on purpose (Open up, a story's stop) until the viewer
 * closes it or moves clearly away (`openRule.ts`), else the selected one
 * from nearer than OPEN_SELECTED, else the nearest within OPEN_NEAR. While it is open, only its inside is named over its
 * disc (`openDisc` in `Labels.tsx`). A pointer on a place shows its own
 * line from the source; on a segment, the step's name.
 */
import { Billboard } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AdditiveBlending,
  type Group,
  Color,
  type Material,
  type Mesh,
  type MeshBasicMaterial,
  type Camera,
  type Object3D,
  PerspectiveCamera,
  Vector3,
} from "three";
import { doneBy } from "../model/done.ts";
import { allLines, playByPlayOf, type PlayLine } from "../model/playByPlay.ts";
import { inOrder } from "../model/story.ts";
import { groupFacts, groupName } from "./Groups.tsx";
import {
  insideNames,
  NAME_GROW,
  NAME_SIZE,
  nameHeight,
  nameRise,
  nameWidth,
  DISC_MARGIN as MARGIN,
  KEY_NAME_RISE,
  OPEN_UP_DISTANCE,
  titleAt,
  placeNameSize,
  SHAPE_SIZE,
  shapeHeight,
  reserveList,
  shownSteps,
  stepsBox,
  STEP_MARK,
  stepList,
  type InsideLayout,
  type InsideName,
  type LaidPlace,
} from "../model/insideLayout.ts";
import { done, insideOf, layoutOf, placesReporting } from "../insides.ts";
import { storySpan, useStory } from "../ui/Story.tsx";
import { hoverFrom, hoverGone } from "../hover.ts";
import { currentState, usePlayback, world } from "../store.ts";
import { isDrag } from "./clicks.ts";
import { KeepSize, Label } from "./Label.tsx";
import { openDisc, useDeclutter } from "./Labels.tsx";
import { chooseOpen, type Opened } from "./openRule.ts";
import { Held, memberRoutes } from "./Held.tsx";
import { freeRect } from "./storyFocus.ts";
import { anchorPosition, placementOf } from "./look.ts";

/** A selected part opens from this near (m); a part not selected from this near. */
export const OPEN_SELECTED = 16;
export const OPEN_NEAR = 8;
/** How high the disc floats over the top of the part (m). */
const LIFT = 1.1;
/** How long a segment flashes after its step was reported (s of shown time). */
const FLASH = 1.4;
/** How long a disc takes to open, or to close (s): it grows and fades in, or shrinks and fades out. */
const OPENING = 0.3;
/** How long an opening disc stays unseen first (s): see `OpenPart`. */
const OPEN_WAIT = 0.2;
/** In a story, how long a disc takes to fade in (s), at full size from the first frame. */
const STORY_FADE = 0.15;
/** In a story, the longest a disc being left stays while its centre is on the window (s). */
const STORY_KEEP = 3;

const LIT = new Color("#ffcf6a");
const DARK = new Color("#46507a");

/** The parts that have an inside to open: some place to show. */
function openable(): string[] {
  return [...world.layout.parts.keys()].filter((id) => {
    return (layoutOf(id)?.places.length ?? 0) > 0;
  });
}

/** The centre of a part's disc. */
export function discCentre(id: string, out = new Vector3()): Vector3 {
  anchorPosition(id, out);
  // The anchor is 0.6 over the top of the part.
  out.y += LIFT - 0.6;
  return out;
}

/** The radius of a part's disc (m). */
export function discRadius(id: string): number {
  const lay = layoutOf(id);
  return lay ? lay.radius + MARGIN : 0;
}

/**
 * Where a line from elsewhere ends at a part: at its anchor, or, while the
 * part is open, at its disc's rim, on the side toward `from`. A line into an
 * opened part never ends on nothing in its middle.
 */
export function lineEnd(part: string, from: Vector3, out = new Vector3()) {
  if (usePlayback.getState().open !== part) return anchorPosition(part, out);
  discCentre(part, out);
  const dx = from.x - out.x;
  const dz = from.z - out.z;
  const d = Math.hypot(dx, dz) || 1;
  const r = discRadius(part);
  return out.set(out.x + (dx / d) * r, out.y, out.z + (dz / d) * r);
}

/** The sites of a part reported by shown time `t`: sure ones at 1, one of several at 0.5. */
function litAt(part: string, t: number): Map<string, number> {
  const level = new Map<string, number>();
  for (const h of doneBy(done(), part, t).hits)
    for (const site of h.sites)
      level.set(
        site,
        Math.max(level.get(site) ?? 0, h.sites.length === 1 ? 1 : 0.5),
      );
  return level;
}

const centre = new Vector3();
const look = new Vector3();

export function Inside() {
  const ids = useMemo(openable, []);
  const [open, setOpen] = useState<string | null>(null);
  // The part that just closed, while its disc shrinks away.
  const [closing, setClosing] = useState<string | null>(null);
  const last = useRef(-1);
  const controls = useThree((s) => s.controls) as unknown as {
    getTarget?: (out: Vector3, end?: boolean) => Vector3;
  } | null;
  const camera = useThree((s) => s.camera);
  // For scripted checks: which part is open.
  (globalThis as { explorerInside?: unknown }).explorerInside = () => open;

  useFrame(({ clock }) => {
    if (clock.elapsedTime - last.current < 0.15) return;
    last.current = clock.elapsedTime;
    const s = usePlayback.getState();
    const sel = s.selected?.type === "part" ? s.selected.id : null;
    const candidates = ids.map((id) => ({
      id,
      distance: camera.position.distanceTo(discCentre(id, centre)),
    }));
    let opened: Opened | null = null;
    if (s.openedOn && s.openedReach !== null) {
      discCentre(s.openedOn, centre).project(camera);
      opened = {
        id: s.openedOn,
        reach: s.openedReach,
        onScreen:
          centre.z < 1 && Math.abs(centre.x) <= 1 && Math.abs(centre.y) <= 1,
        arrived: s.openedArrived,
      };
    }
    const choice = chooseOpen(candidates, sel, opened, {
      selected: OPEN_SELECTED,
      near: OPEN_NEAR,
    });
    const best = choice.open;
    // Framed: opened on purpose and kept, or open with the camera close
    // and looking at it.
    let framed: string | null = choice.kept ? best : null;
    if (best) {
      discCentre(best, centre);
      controls?.getTarget?.(look, false);
      const off = Math.hypot(look.x - centre.x, look.z - centre.z);
      if (
        camera.position.distanceTo(centre) <= OPEN_UP_DISTANCE * 1.4 &&
        off <= discRadius(best)
      )
        framed = best;
      openDisc.on = true;
      openDisc.x = centre.x;
      openDisc.y = centre.y;
      openDisc.z = centre.z;
      openDisc.r = discRadius(best);
    } else openDisc.on = false;
    if (best !== open) {
      setClosing(open);
      setOpen(best);
    }
    if (choice.arrived && !s.openedArrived)
      usePlayback.setState({ openedArrived: true });
    // Moved clearly away: no longer opened on purpose.
    if (choice.left)
      usePlayback.setState({ openedOn: null, openedArrived: false });
    if (best !== s.open || framed !== s.framed)
      usePlayback.setState({ open: best, framed });
  });
  useEffect(() => () => void (openDisc.on = false), []);

  return (
    <>
      {closing && closing !== open && (
        <OpenPart
          key={`closing:${closing}`}
          id={closing}
          closing={() => setClosing(null)}
        />
      )}
      {open && <OpenPart key={open} id={open} />}
    </>
  );
}

/** Whether `o` and every group above it are shown. */
const shownUp = (o: Object3D | null): boolean =>
  !o || (o.visible && shownUp(o.parent));

/**
 * The names and step lists under `root` shown now (a group whose
 * `userData.sized` names its place), each with the height of its font on
 * the window (px).
 */
function textSizes(root: Object3D | null, camera: Camera, height: number) {
  const out: { place: string; role: string; px: number }[] = [];
  if (!root || !(camera instanceof PerspectiveCamera)) return out;
  const at = new Vector3();
  const scale = new Vector3();
  root.traverse((g) => {
    const role = g.userData.role as string | undefined;
    if (!role || !shownUp(g)) return;
    let px = 0;
    g.traverse((o) => {
      const t = o as Object3D & { fontSize?: number; fillOpacity?: number };
      if (px || typeof t.fontSize !== "number" || !shownUp(o)) return;
      o.getWorldPosition(at);
      o.getWorldScale(scale);
      const d = at.distanceTo(camera.position);
      const tan = Math.tan(((camera.fov / 2) * Math.PI) / 180);
      px = ((t.fontSize * scale.y) / (2 * d * tan)) * height;
    });
    if (px) out.push({ place: g.userData.sized as string, role, px });
  });
  return out;
}

/**
 * Sets how opaque everything under `root` is, as a share `f` of its own
 * opacity: each material's, and each text's fill and outline.
 */
function fade(root: Object3D, f: number) {
  root.traverse((o) => {
    const text = o as Object3D & {
      fillOpacity?: number;
      outlineOpacity?: number;
    };
    if (typeof text.fillOpacity === "number") {
      const base = (o.userData.fade ??= {
        fill: text.fillOpacity,
        outline: text.outlineOpacity ?? 1,
      }) as { fill: number; outline: number };
      text.fillOpacity = base.fill * f;
      text.outlineOpacity = base.outline * f;
      return;
    }
    const m = (o as Mesh).material as Material | Material[] | undefined;
    if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) {
      const base = (mat.userData.fade ??= {
        opacity: mat.opacity,
        transparent: mat.transparent,
      }) as { opacity: number; transparent: boolean };
      mat.transparent = f < 1 || base.transparent;
      mat.opacity = base.opacity * f;
    }
  });
}

/**
 * A step name clicked on an open disc: time goes to that step's report by
 * this part (the last one by the playhead, else the first), and holds; its
 * line is lit in the list. The part stays selected and open.
 */
function goToStep(part: string, step: string) {
  const s = usePlayback.getState();
  const lines = allLines(playByPlayOf(world)).filter(
    (l) => l.step === step && l.reporter === part,
  );
  const line =
    lines.filter((l) => l.at <= s.time + 1e-6).at(-1) ?? lines[0] ?? null;
  if (!line) return;
  s.setTime(line.at + 0.02);
  s.pause();
  usePlayback.setState({
    listTo: { line: line.id, section: line.section, seq: Date.now() },
  });
}

/**
 * What acts on a disc now (`focusOf`), at three levels: the place whose
 * step is the line at the playhead (now), the places that reported a step
 * of the operation at the playhead up to it (took part), and the rest.
 */
interface Focus {
  /** The place whose step is the line at the playhead, when it is this part's. */
  acting: string | null;
  /** That step. */
  now: string | null;
  /** Each place that took part: the steps it reported in this operation so far, in order. */
  took: Map<string, string[]>;
  /** The line at the playhead. */
  line: PlayLine | null;
}

const NO_FOCUS: Focus = {
  acting: null,
  now: null,
  took: new Map(),
  line: null,
};

/** The play-by-play's lines in the order they happened, per world. */
const ordered = new WeakMap<object, PlayLine[]>();

/** What acts on a part's disc at shown time `t` (`Focus`). */
function focusOf(part: string, lay: InsideLayout, t: number): Focus {
  const sections = playByPlayOf(world);
  let lines = ordered.get(sections);
  if (!lines) ordered.set(sections, (lines = inOrder(allLines(sections))));
  let last: PlayLine | null = null;
  for (const l of lines) {
    if (l.at > t + 1e-6) break;
    last = l;
  }
  if (!last?.op) return { ...NO_FOCUS, line: last };
  const placeOf = (step: string) =>
    lay.sites.find((s) => s.step === step && s.place)?.place ?? null;
  const took = new Map<string, string[]>();
  for (const l of lines) {
    if (l.at > t + 1e-6) break;
    if (l.op !== last.op || l.reporter !== part || !l.step) continue;
    const p = placeOf(l.step);
    if (!p) continue;
    const list = took.get(p) ?? [];
    if (!list.includes(l.step)) list.push(l.step);
    took.set(p, list);
  }
  const mine = last.reporter === part && last.step ? last.step : null;
  return {
    acting: mine ? placeOf(mine) : null,
    now: mine,
    took,
    line: last,
  };
}

/**
 * A part's title on its disc: the name the play-by-play gives it (`who` in
 * the project's phrases), else its label; and, small beside it, its module
 * path and where it stands (its island, then its group).
 */
export function titleOf(part: string): { label: string; path: string } {
  const own = world.index.part.get(part)?.label ?? part;
  const label = world.presentation.phrases?.who?.[part] ?? own;
  const p = placementOf(part);
  const island = p?.island ? (world.index.part.get(p.island)?.label ?? "") : "";
  const group = groupFacts().groupOf.get(part);
  const where = [island, group && group.id !== part ? groupName(group) : ""]
    .filter(Boolean)
    .join(" › ");
  return {
    label,
    path: [label !== own ? own : "", where].filter(Boolean).join("  ·  "),
  };
}

/**
 * The disc's title: the part's own name, the largest text in the scene, on
 * the back of its rim; where it stands, small beside it.
 */
function Title({ part, radius }: { part: string; radius: number }) {
  const { label, path } = titleOf(part);
  const titleW = nameWidth(label, NAME_SIZE.title);
  const pathW = nameWidth(path, NAME_SIZE.path);
  const entry = (key: string, text: string): InsideName => ({
    key,
    place: null,
    kind: "export",
    text,
    priority: 100,
    far: OPEN_UP_DISTANCE * 2.5,
  });
  // Over the back of the rim: on the window, just above the disc.
  const { y, z } = titleAt(radius);
  return (
    <>
      <PlaceName
        name={`${part}|title`}
        entry={entry("title", label)}
        y={y}
        z={z}
        size={NAME_SIZE.title}
        bold
        color="#ffffff"
      />
      {path && (
        <PlaceName
          name={`${part}|path`}
          entry={entry("path", path)}
          x={titleW / 2 + 0.25 + pathW / 2}
          y={y}
          z={z}
          size={NAME_SIZE.path}
          color="#9aa6cc"
        />
      )}
    </>
  );
}

/** The open part was opened on purpose and is kept open (`openRule.ts`). */
const keptOpen = () => {
  const s = usePlayback.getState();
  return s.openedOn !== null && s.openedOn === s.open && s.framed === s.open;
};

/** Who sets the hover lines of a part's disc. */
const hoverKey = (part: string) => `inside:${part}`;

function OpenPart({
  id,
  closing,
}: {
  id: string;
  /** It has closed: it shrinks and fades away, then calls this. */
  closing?: () => void;
}) {
  // It can close under the pointer, which then gets no pointerout: the line
  // of the place it was on goes with it.
  useEffect(() => () => hoverGone(hoverKey(id)), [id]);
  const lay = layoutOf(id)!;
  const color = placementOf(id)?.color ?? "#9fc4ff";
  const at = useMemo(() => discCentre(id), [id]);
  // What has been reported, as it changes.
  const [lit, setLit] = useState<Map<string, number>>(() =>
    litAt(id, currentState().time),
  );
  const key = useRef("");
  useFrame(() => {
    const now = litAt(id, currentState().time);
    const k = [...now].map(([s, v]) => `${s}${v}`).join();
    if (k !== key.current) {
      key.current = k;
      setLit(now);
    }
  });
  const names = useMemo(() => insideNames(lay), [lay]);
  // During a story, the members it uses: the others stay quiet and unnamed.
  const story = useStory((s) => s.story);
  const skip = useStory((s) => s.skip);
  const version = usePlayback((s) => s.version);
  const used = useMemo(() => {
    void version;
    const span = story ? storySpan() : null;
    return span ? placesReporting(id, span[0], span[1]) : null;
  }, [id, story, skip, version]);
  // What acts now, in the operation at the playhead (`focusOf`).
  const [focus, setFocus] = useState<Focus>(NO_FOCUS);
  const focusKey = useRef("");
  useFrame(() => {
    const f = focusOf(id, lay, currentState().time);
    const k = `${f.line?.id}|${f.acting}|${f.now}|${[...f.took].map(([p, l]) => p + l.join()).join(";")}`;
    if (k !== focusKey.current) {
      focusKey.current = k;
      setFocus(f);
    }
  });
  // For scripted checks: each mark, whether it is lit, and the names shown.
  (globalThis as { explorerMarks?: unknown }).explorerMarks = () =>
    lay.sites.map((s) => ({
      step: s.step,
      place: s.place,
      lit: lit.has(s.id),
    }));
  // For scripted checks: each member's name and step list shown now, and
  // the height of a line of each on the window (px).
  const camera = useThree((s) => s.camera);
  const view = useThree((s) => s.size);
  if (!closing)
    (globalThis as { explorerTextSizes?: unknown }).explorerTextSizes = () =>
      textSizes(stage.current, camera, view.height);
  // It opens and closes as a move, not a cut: the disc grows and fades
  // in, or shrinks and fades out.
  const stage = useRef<Group>(null);
  const born = useRef<number | null>(null);
  const settled = useRef(false);
  // In a story the camera carries the eye from disc to disc: the disc it
  // goes to is there at full size from the first frame, fading in quickly,
  // and the disc it leaves stays until its centre is off the window.
  const inStory = useRef(useStory.getState().story !== null);
  useFrame(({ clock, camera }) => {
    const g = stage.current;
    if (!g || settled.current) return;
    born.current ??= clock.elapsedTime;
    const age = clock.elapsedTime - born.current;
    if (inStory.current) {
      if (closing) {
        const c = discCentre(id, new Vector3()).project(camera);
        const off = Math.abs(c.x) > 1 || Math.abs(c.y) > 1 || c.z > 1;
        // However the camera goes, not past a few seconds.
        if (!off && age < STORY_KEEP) return;
        fade(g, 0);
        settled.current = true;
        closing();
        return;
      }
      const k = Math.min(1, age / STORY_FADE);
      g.scale.setScalar(1);
      fade(g, k);
      g.userData.shown = k;
      if (k >= 1) settled.current = true;
      return;
    }
    // Opening, it waits a pass of the declutter (`Labels.tsx`, every
    // 0.15 s): the part's name on the map is gone before the disc shows.
    const wait = closing ? 0 : OPEN_WAIT;
    const k = Math.min(1, Math.max(0, age - wait) / OPENING);
    const e = 1 - (1 - k) ** 3;
    const shown = closing ? 1 - e : e;
    g.scale.setScalar(0.05 + 0.95 * shown);
    g.userData.shown = shown;
    fade(g, shown);
    if (k < 1) return;
    settled.current = true;
    closing?.();
  });
  return (
    <group position={at} ref={stage} scale={0.05}>
      {/* The disc. No stem: the part's body is hidden under it. */}
      <mesh
        rotation-x={-Math.PI / 2}
        // The disc takes the clicks and the pointer on it: nothing behind
        // it is hit through it, and a click on its empty surface does
        // nothing.
        onClick={(e) => e.stopPropagation()}
        onPointerMove={(e) => e.stopPropagation()}
      >
        <circleGeometry args={[lay.radius + MARGIN, 64]} />
        <meshBasicMaterial
          color={new Color(color).multiplyScalar(0.12)}
          transparent
          opacity={0.96}
          // Drawn over what is under it; a name that hangs below its
          // surface is not cut by it.
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.004} raycast={() => null}>
        <ringGeometry
          args={[lay.radius + MARGIN - 0.04, lay.radius + MARGIN, 96]}
        />
        <meshBasicMaterial
          color={new Color(color).multiplyScalar(1.1)}
          toneMapped={false}
        />
      </mesh>
      {/* In a story the title is a heading of the window (`Story.tsx`). */}
      {used === null && <Title part={id} radius={lay.radius} />}
      {lay.places
        // Types and re-exports are not named: they are not drawn.
        .filter((p) => p.shape !== "type" && p.shape !== "reexport")
        .map((p) => (
          <PlaceShape
            key={p.place.id}
            part={id}
            laid={p}
            color={color}
            names={names.filter((n) => n.place === p.place.id)}
            unused={used !== null && !used.has(p.place.id)}
            acting={focus.acting === p.place.id}
            took={focus.took.get(p.place.id) ?? null}
            now={focus.acting === p.place.id ? focus.now : null}
          />
        ))}
      {lay.holds
        // Its state is not named from where it is framed: Part 2 draws
        // what it holds, with values.
        .filter((h) => h.kind !== "state")
        .map((h, i) => (
          <HoldShape
            key={`${h.kind}:${h.name}:${i}`}
            part={id}
            hold={h}
            name={names.find((n) => n.key === `hold:${h.kind}:${h.name}`)}
          />
        ))}
      {used !== null && !closing && (
        <NowTag part={id} lay={lay} stage={stage} />
      )}
      <Marks part={id} lay={lay} lit={lit} took={focus.took} />
      <Held
        part={id}
        lay={lay}
        centre={at}
        radius={lay.radius + MARGIN}
        line={focus.line}
        placeOf={(step) => {
          const site = lay.sites.find((s) => s.step === step && s.place);
          const p = site && lay.places.find((x) => x.place.id === site.place);
          return p ? { x: p.x, z: p.z } : null;
        }}
        keep={keptOpen}
      />
    </group>
  );
}

/**
 * In a story, the member whose step is the line at the playhead, and that
 * step, in a tag of one size over its name. It is one element of the page
 * placed each frame, in the frame the disc is drawn: it never lags its
 * member. A member off the free rectangle (`freeRect`) has its tag where its
 * line to the holding it set enters the rectangle; with no such line, at
 * the rectangle's edge nearest the member.
 */
function NowTag({
  part,
  lay,
  stage,
}: {
  part: string;
  lay: InsideLayout;
  stage: React.RefObject<Group | null>;
}) {
  const el = useRef<HTMLDivElement | null>(null);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const div = document.createElement("div");
    div.className = "tag now-line now-tag";
    div.style.display = "none";
    document.body.appendChild(div);
    el.current = div;
    return () => {
      div.remove();
      el.current = null;
    };
  }, []);
  const v = useMemo(() => new Vector3(), []);
  const camera = useThree((s) => s.camera);
  useFrame(() => {
    const div = el.current;
    const g = stage.current;
    if (!div) return;
    // What acts now, read in this frame: a re-render of the disc can come
    // frames later.
    const focus = focusOf(part, lay, currentState().time);
    const laid = focus.acting
      ? (lay.places.find((p) => p.place.id === focus.acting) ?? null)
      : null;
    const text = laid && focus.now ? `${laid.place.name} › ${focus.now}` : "";
    if (div.textContent !== text) div.textContent = text;
    const r = freeRect();
    // Not before its member shows: the disc has opened.
    if (!laid || !text || !g || !r || (g.userData.shown ?? 0) < 1) {
      div.style.display = "none";
      return;
    }
    div.style.display = "";
    const box = gl.domElement.getBoundingClientRect();
    const px = (x: number, y: number, z: number): [number, number] => {
      v.set(x, y, z);
      g.localToWorld(v);
      v.project(camera);
      return [((v.x + 1) / 2) * box.width, ((1 - v.y) / 2) * box.height];
    };
    const w = div.offsetWidth / 2 + 4;
    const h = div.offsetHeight / 2 + 4;
    // The free rectangle, up to under the room's heading (`RoomSign`): the
    // tag stands over its member's name, which may be above the rectangle.
    const sign = document.querySelector(".room-sign")?.getBoundingClientRect();
    const top = sign?.height ? Math.min(r.top, sign.bottom - box.top + 6) : r.top;
    const inner = {
      left: r.left + w,
      right: r.right - w,
      top: top + h,
      bottom: r.bottom - h,
    };
    const inside = ([x, y]: [number, number]) =>
      x >= inner.left && x <= inner.right && y >= inner.top && y <= inner.bottom;
    const clamp = ([x, y]: [number, number]): [number, number] => [
      Math.min(Math.max(x, inner.left), inner.right),
      Math.min(Math.max(y, inner.top), inner.bottom),
    ];
    let at = px(laid.x, nameRise(laid.shape, laid.place.name) + 0.45, laid.z);
    const shape = px(laid.x, 0, laid.z);
    const seen =
      shape[0] >= r.left && shape[0] <= r.right && shape[1] >= r.top && shape[1] <= r.bottom;
    if (seen) at = clamp(at);
    else {
      // Along the member's line, from the member to the holding: where it
      // enters the rectangle.
      const line = (memberRoutes.get(part) ?? []).find(
        (m) =>
          Math.abs(m.to[0] - laid.x) < 1e-6 && Math.abs(m.to[1] - laid.z) < 1e-6,
      );
      const pts = line ? [...line.route].reverse().map(([x, z]) => px(x, 0.03, z)) : [];
      let entry: [number, number] | null = null;
      for (let i = 1; i < pts.length && !entry; i++) {
        const [a, b] = [pts[i - 1], pts[i]];
        if (!inside(b)) continue;
        // The segment's first point inside, by halving.
        let lo = 0;
        let hi = 1;
        for (let k = 0; k < 20; k++) {
          const m = (lo + hi) / 2;
          const p: [number, number] = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m];
          if (inside(p)) hi = m;
          else lo = m;
        }
        entry = inside(a)
          ? a
          : [a[0] + (b[0] - a[0]) * hi, a[1] + (b[1] - a[1]) * hi];
      }
      at = entry ?? clamp(at);
    }
    div.style.transform = `translate(${Math.round(box.left + at[0])}px, ${Math.round(box.top + at[1])}px) translate(-50%, -50%)`;
  });
  return null;
}

function PlaceShape({
  part,
  laid,
  color,
  names,
  unused,
  acting,
  took,
  now,
}: {
  part: string;
  laid: LaidPlace;
  color: string;
  names: InsideName[];
  /** A story is on and this member takes no part in it: quiet, no name. */
  unused: boolean;
  /** Its step is the line at the playhead. */
  acting: boolean;
  /** The steps it reported in the operation at the playhead so far, if it took part. */
  took: string[] | null;
  /** The step at the playhead, when it is this place's. */
  now: string | null;
}) {
  const { place, shape } = laid;
  const r = SHAPE_SIZE[shape];
  // Three levels: now, took part, the rest (quiet).
  const tint = acting
    ? new Color(LIT).multiplyScalar(1.6)
    : took
      ? new Color(color).lerp(LIT, 0.35).multiplyScalar(1.1)
      : new Color(color).multiplyScalar(0.45);
  const own = names.find((n) => n.kind !== "steps");
  const steps = names.find((n) => n.kind === "steps");
  // Every step it can report, in source order: kept for the hover, and
  // for the room the layout keeps beside it.
  const all = steps
    ? steps.text.split("\n").map((l) => l.slice(STEP_MARK.other.length))
    : [];
  const handlers = {
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hoverFrom(
        hoverKey(part),
        `${place.of ? `${place.of}.` : ""}${place.name} · ${place.kind}${
          place.summary ? ` — ${place.summary}` : ""
        }${all.length ? ` · can report: ${all.join(", ")}` : ""}`,
      );
    },
    onPointerOut: () => hoverGone(hoverKey(part)),
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      if (isDrag(e)) return;
      usePlayback.getState().select({ type: "part", id: part });
    },
  };
  const h = shapeHeight(shape);
  const size = placeNameSize(shape);
  // The latest of its steps in this operation, under "+n" for the earlier.
  const listed = took ? shownSteps(took) : null;
  const shown = listed ? stepList(listed, now) : null;
  return (
    <group position={[laid.x, 0, laid.z]}>
      <mesh position-y={h / 2} scale={acting ? 1.25 : 1} {...handlers}>
        {shape === "value" ? (
          <boxGeometry args={[r * 1.6, h, r * 1.6]} />
        ) : (
          <cylinderGeometry
            args={[r, r, h, shape === "class" ? 6 : shape === "type" ? 8 : 14]}
          />
        )}
        <meshBasicMaterial color={tint} toneMapped={false} />
      </mesh>
      {own && !unused && (
        <group userData={{ sized: place.name, role: "name" }}>
          <PlaceName
            name={`${part}|${own.key}`}
            entry={acting ? { ...own, priority: 99 } : own}
            y={nameRise(shape, place.name)}
            size={size}
            bold={acting || shape === "class"}
            quiet={!acting && !took}
            color={acting ? "#ffd166" : took ? "#ffffff" : "#8b94b6"}
          />
        </group>
      )}
      {shown && steps && took && (
        <group userData={{ sized: place.name, role: "steps" }}>
          <StepList
            name={`${part}|${steps.key}`}
            entry={{ ...steps, text: shown, priority: acting ? 98 : 56 }}
            box={stepsBox(shape, place.name, reserveList(all))}
            lines={shown.split("\n").map((text, i) => {
              const step = listed![i];
              const more = !took.includes(step);
              return {
                text,
                color: more ? "#8b94b6" : step === now ? "#ffd166" : "#ffe7b0",
                bold: step === now,
                pick: () => {
                  if (!more) goToStep(part, step);
                },
              };
            })}
          />
        </group>
      )}
    </group>
  );
}

/**
 * A place's step list beside it: one name to the declutter, its lines each
 * in its own colour, each a click that goes to that step.
 */
function StepList({
  name,
  entry,
  box,
  lines,
}: {
  name: string;
  entry: InsideName;
  box: ReturnType<typeof stepsBox>;
  lines: { text: string; color: string; bold: boolean; pick: () => void }[];
}) {
  const size = box.size;
  const group = useDeclutter(`inside:${name}`, {
    chars: Math.max(...lines.map((l) => l.text.length)),
    lines: lines.length,
    size,
    grow: { distance: 5, max: NAME_GROW },
    priority: entry.priority,
    hideFar: entry.far,
    keep: keptOpen,
    over: true,
  });
  // In font units (the list grows as one): its top, a line's height.
  const lineH = nameHeight("s", size) / NAME_GROW;
  const top = box.height / 2 / NAME_GROW;
  const left = -box.halfWidth / NAME_GROW;
  return (
    <group ref={group} position={[box.x, 0, box.z]}>
      <KeepSize distance={5} max={NAME_GROW}>
        <Billboard>
          {lines.map((l, i) => (
            <group
              key={l.text}
              position={[left, top - (i + 0.5) * lineH, 0]}
              onClick={(e: ThreeEvent<MouseEvent>) => {
                e.stopPropagation();
                if (!isDrag(e)) l.pick();
              }}
            >
              <Label
                fontSize={size}
                color={l.color}
                outlineWidth={size * 0.1}
                outlineColor="#03050a"
                weight={l.bold ? "bold" : "regular"}
                anchorX="left"
                anchorY="middle"
                renderOrder={1}
              >
                {l.text}
              </Label>
            </group>
          ))}
        </Billboard>
      </KeepSize>
    </group>
  );
}

function PlaceName({
  name,
  entry,
  x = 0,
  y,
  z = 0,
  size,
  color,
  bold = false,
  quiet = false,
  anchorX = "center",
  left = 0,
  onPick,
}: {
  name: string;
  entry: InsideName;
  /** A click on its line `i` (of its text's lines). */
  onPick?: (i: number) => void;
  x?: number;
  y: number;
  z?: number;
  size: number;
  color: string;
  bold?: boolean;
  /** Quiet: a lower-contrast fill, with a thin outline. */
  quiet?: boolean;
  /** Text set from its left edge, `left` from the middle of its box (in font units). */
  anchorX?: "center" | "left";
  left?: number;
}) {
  const group = useDeclutter(`inside:${name}`, {
    chars: Math.max(...entry.text.split("\n").map((l) => l.length)),
    lines: entry.text.split("\n").length,
    size,
    grow: { distance: 5, max: 1.8 },
    priority: entry.priority,
    hideFar: entry.far,
    // State is named only close in, however it was opened.
    keep: entry.kind === "state" ? undefined : keptOpen,
    over: true,
  });
  return (
    <group
      ref={group}
      position={[x, y, z]}
      onClick={
        onPick &&
        ((e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          if (isDrag(e)) return;
          // Which line: where the hit is down the text's box.
          const mesh = e.object as Mesh;
          const box = mesh.geometry.boundingBox;
          if (!box) return;
          const local = mesh.worldToLocal(e.point.clone());
          const lines = entry.text.split("\n").length;
          const down = (box.max.y - local.y) / (box.max.y - box.min.y || 1);
          onPick(Math.min(lines - 1, Math.max(0, Math.floor(down * lines))));
        })
      }
    >
      <KeepSize distance={5} max={1.8}>
        <Billboard>
          <Label
            fontSize={size}
            color={color}
            outlineWidth={size * (quiet ? 0.03 : 0.1)}
            outlineColor="#03050a"
            weight={bold || size >= 0.15 ? "bold" : "regular"}
            anchorX={anchorX}
            anchorY="middle"
            position={[left, 0, 0]}
            // After the disc: seen from aside, a name low on it is partly
            // under its surface; drawn before it, the disc would cover it.
            renderOrder={1}
          >
            {entry.text}
          </Label>
        </Billboard>
      </KeepSize>
    </group>
  );
}

function HoldShape({
  part,
  hold,
  name,
}: {
  part: string;
  hold: InsideLayout["holds"][number];
  name?: InsideName;
}) {
  const handlers = {
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hoverFrom(
        hoverKey(part),
        hold.kind === "key"
          ? `${hold.name} · a key it stores`
          : hold.kind === "lock"
            ? `a lock named after ${hold.name}`
            : `${hold.name} · state it keeps`,
      );
    },
    onPointerOut: () => hoverGone(hoverKey(part)),
  };
  if (hold.kind === "lock")
    return (
      <mesh
        position={[hold.x, 0.09, hold.z]}
        rotation-x={-Math.PI / 2}
        {...handlers}
      >
        <torusGeometry args={[0.17, 0.018, 8, 32]} />
        <meshBasicMaterial color="#ffb86b" toneMapped={false} />
      </mesh>
    );
  const key = hold.kind === "key";
  return (
    <group position={[hold.x, 0, hold.z]}>
      <mesh position-y={key ? 0.07 : 0.02} {...handlers}>
        <boxGeometry args={key ? [0.16, 0.14, 0.1] : [0.05, 0.04, 0.05]} />
        <meshBasicMaterial
          color={key ? "#9fe8d8" : "#5a6386"}
          toneMapped={false}
        />
      </mesh>
      {name && (
        <PlaceName
          name={`${part}|${name.key}`}
          entry={name}
          y={key ? KEY_NAME_RISE : 0.1}
          size={key ? 0.075 : 0.05}
          color={key ? "#c9fff2" : "#aab6d8"}
        />
      )}
    </group>
  );
}

/**
 * One arc segment per site on the ring around its place: warm once
 * reported (half-warm for a step that may be one of several), slate before,
 * flashing as it is reported while playing.
 */
function Marks({
  part,
  lay,
  lit: everLit,
  took,
}: {
  part: string;
  lay: InsideLayout;
  lit: Map<string, number>;
  /** The steps each place reported in the operation at the playhead: only those are lit. */
  took: Map<string, string[]>;
}) {
  const lit = useMemo(() => {
    const out = new Map<string, number>();
    for (const s of lay.sites)
      if (s.place && took.get(s.place)?.includes(s.step) && everLit.has(s.id))
        out.set(s.id, everLit.get(s.id)!);
    return out;
  }, [lay, took, everLit]);
  const glow = useRef<(Mesh | null)[]>([]);
  // Each site's ring, centre, angle and the arc it takes.
  const arcs = useMemo(() => {
    const at = new Map(lay.places.map((p) => [p.place.id, p]));
    const count = new Map<string | null, number>();
    for (const s of lay.sites)
      count.set(s.place, (count.get(s.place) ?? 0) + 1);
    // Marks of code it does not name (on the rim, or on a type) are not
    // drawn: nothing on the disc goes unnamed.
    const named = (s: (typeof lay.sites)[number]) => {
      const p = s.place ? at.get(s.place) : undefined;
      return p && p.shape !== "type" && p.shape !== "reexport";
    };
    return lay.sites.filter(named).map((s) => {
      const p = s.place ? at.get(s.place) : undefined;
      const cx = p?.x ?? 0;
      const cz = p?.z ?? 0;
      const radius = p ? p.ring : lay.radius + MARGIN * 0.45;
      const n = count.get(s.place) ?? 1;
      const angle = Math.atan2(s.z - cz, s.x - cx);
      const span = ((Math.PI * 2) / n) * (n === 1 ? 0.5 : 0.72);
      return { s, cx, cz, radius, angle, span };
    });
  }, [lay]);
  useFrame(() => {
    const { time: t } = currentState();
    const playing = usePlayback.getState().playing;
    const hits = doneBy(done(), part, t).hits;
    arcs.forEach(({ s }, i) => {
      const g = glow.current[i];
      if (!g) return;
      let f = 0;
      if (playing)
        for (const h of hits)
          if (h.sites.includes(s.id) && t - h.at < FLASH)
            f = Math.max(f, 1 - (t - h.at) / FLASH);
      g.visible = f > 0;
      g.scale.setScalar(1 + (1 - f) * 0.6);
      (g.material as MeshBasicMaterial).opacity = f;
    });
  });
  return (
    <>
      {arcs.map(({ s, cx, cz, radius, angle, span }, i) => {
        const k = lit.get(s.id) ?? 0;
        const color = DARK.clone()
          .lerp(LIT, k)
          .multiplyScalar(k ? 1.5 : 1);
        // A torus arc starts at angle 0 in its own plane; lying flat, its
        // plane's angle runs the other way round to the world's.
        const rot = -(angle - span / 2) - span;
        return (
          <group
            key={s.id}
            position={[cx, 0.03, cz]}
            rotation={[-Math.PI / 2, 0, rot]}
          >
            <mesh
              onPointerMove={(e) => {
                e.stopPropagation();
                hoverFrom(
                  hoverKey(part),
                  `${s.step} · ${k ? "reported" : "not reported yet"}, line ${
                    insideOf(part)?.sites.find((x) => x.id === s.id)?.line ??
                    "?"
                  }`,
                );
              }}
              onPointerOut={() => hoverGone(hoverKey(part))}
            >
              <torusGeometry args={[radius, k ? 0.04 : 0.028, 6, 12, span]} />
              <meshBasicMaterial color={color} toneMapped={false} />
            </mesh>
            <mesh
              ref={(m) => void (glow.current[i] = m)}
              visible={false}
              raycast={() => null}
            >
              <torusGeometry args={[radius, 0.09, 6, 12, span]} />
              <meshBasicMaterial
                color={LIT}
                transparent
                blending={AdditiveBlending}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
          </group>
        );
      })}
    </>
  );
}
