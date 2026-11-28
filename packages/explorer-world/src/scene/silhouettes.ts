/**
 * The silhouettes of the map: what each shape a kind of part picks is
 * drawn as, in the scene (its body and its lit core) and as a small icon
 * (for the legend). A kind picks its shape in the presentation (`kinds`
 * in the project's or the preset's JSON), so this table knows shapes, not
 * kinds: {@link silhouetteOf} reads a kind's. Anything that draws a part
 * (the map, an opened part) takes its silhouette from here.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  OctahedronGeometry,
  SphereGeometry,
  TetrahedronGeometry,
  TorusGeometry,
} from "three";
import type { KindLook, Profile, Shape } from "../presentation.ts";
import { world } from "../store.ts";

/** A kind's look (its shape, noun and colour), from the presentation. */
export const silhouetteOf = (kind: string): KindLook | undefined =>
  world.presentation.kinds?.[kind];

const SIDES: Record<Profile, number> = { round: 20, hex: 6, square: 4, tri: 3 };

export interface ShapeGeometry {
  body: BufferGeometry;
  core: BufferGeometry;
}

const cache = new Map<string, ShapeGeometry>();

export function geometryOf(
  shape: Shape,
  profile: Profile | undefined,
): ShapeGeometry {
  const key = `${shape}|${profile ?? ""}`;
  const known = cache.get(key);
  if (known) return known;
  let g: ShapeGeometry;
  switch (shape) {
    case "pillar": {
      const n = SIDES[profile ?? "round"];
      g = {
        body: new CylinderGeometry(0.58, 0.72, 2.2, n).translate(0, 1.1, 0),
        core: new CylinderGeometry(0.5, 0.5, 0.12, n).translate(0, 2.26, 0),
      };
      if (n === 4) {
        g.body.rotateY(Math.PI / 4);
        g.core.rotateY(Math.PI / 4);
      }
      break;
    }
    case "vault":
      g = {
        body: new BoxGeometry(3.6, 0.5, 2.6).translate(0, 0.25, 0),
        core: new BoxGeometry(3.3, 0.04, 2.3).translate(0, 0.52, 0),
      };
      break;
    case "obelisk":
      g = {
        body: new CylinderGeometry(0.18, 0.75, 3.2, 4).translate(0, 1.6, 0),
        core: new OctahedronGeometry(0.34).translate(0, 3.55, 0),
      };
      break;
    case "gate":
      g = {
        body: new TorusGeometry(1.0, 0.16, 8, 24, Math.PI),
        core: new TorusGeometry(1.0, 0.05, 6, 32)
          .rotateX(Math.PI / 2)
          .translate(0, 0.04, 0),
      };
      break;
    case "post":
      g = {
        body: new CylinderGeometry(0.08, 0.12, 1.4, 6).translate(0, 0.7, 0),
        core: new SphereGeometry(0.22, 12, 8).translate(0, 1.5, 0),
      };
      break;
    case "shard":
      g = {
        body: new OctahedronGeometry(0.5).scale(1, 1.7, 1).translate(0, 1.4, 0),
        core: new CylinderGeometry(0.5, 0.5, 0.04, 16).translate(0, 0.02, 0),
      };
      break;
    case "cone":
      g = {
        body: new ConeGeometry(0.42, 1.2, 14).translate(0, 0.6, 0),
        core: new CylinderGeometry(0.5, 0.5, 0.04, 16).translate(0, 0.02, 0),
      };
      break;
    case "key":
      g = {
        body: new BoxGeometry(1.5, 0.22, 0.42).translate(0.35, 0.3, 0),
        core: new TorusGeometry(0.42, 0.12, 8, 24)
          .rotateX(Math.PI / 2)
          .translate(-0.75, 0.3, 0),
      };
      break;
    case "disc":
      g = {
        body: new CylinderGeometry(1.0, 1.0, 0.3, 28).translate(0, 0.15, 0),
        core: new CylinderGeometry(0.7, 0.7, 0.04, 28).translate(0, 0.32, 0),
      };
      break;
    case "capsule":
      g = {
        body: new CapsuleGeometry(0.5, 1.2, 6, 16).translate(0, 1.1, 0),
        core: new CylinderGeometry(0.5, 0.5, 0.04, 16).translate(0, 0.02, 0),
      };
      break;
    case "peak":
      g = {
        body: new TorusGeometry(1.0, 0.16, 6, 2, Math.PI),
        core: new TorusGeometry(1.0, 0.05, 6, 32)
          .rotateX(Math.PI / 2)
          .translate(0, 0.04, 0),
      };
      break;
    case "tetra":
      g = {
        body: new TetrahedronGeometry(0.8).translate(0, 0.75, 0),
        core: new CylinderGeometry(0.55, 0.55, 0.04, 16).translate(0, 0.02, 0),
      };
      break;
    case "tablet":
      g = {
        body: new BoxGeometry(0.9, 1.2, 0.14).translate(0, 0.7, 0),
        core: new BoxGeometry(0.6, 0.06, 0.16).translate(0, 1.36, 0),
      };
      break;
    case "beacon":
      g = {
        body: new CylinderGeometry(1.3, 2.3, 8, 8).translate(0, 4, 0),
        core: new CylinderGeometry(0.22, 0.22, 16, 8).translate(0, 16, 0),
      };
      break;
    default:
      g = {
        body: new SphereGeometry(0.45, 12, 8).translate(0, 0.5, 0),
        core: new CylinderGeometry(0.55, 0.55, 0.04, 16).translate(0, 0.02, 0),
      };
  }
  cache.set(key, g);
  return g;
}

/**
 * Each shape as a side view on a 24 by 24 box (SVG path data), filled in
 * the kind's colour: the legend's icons.
 */
export const ICON: Record<Shape, string> = {
  island:
    "M2 15a10 4 0 1 0 20 0a10 4 0 1 0 -20 0zM5 15a7 2.4 0 1 1 14 0a7 2.4 0 1 1 -14 0z",
  pillar: "M8 20l1-13h6l1 13zM8.5 5h7v1.5h-7z",
  vault: "M3 14h18v5H3zM4 12.5h16v1H4z",
  obelisk: "M9 20l2.2-13h1.6L15 20zM12 2l2 2.5-2 2.5-2-2.5z",
  gate: "M5 20v-6a7 7 0 0 1 14 0v6h-2.5v-6a4.5 4.5 0 0 0 -9 0v6z",
  post: "M11.3 20V9h1.4v11zM12 4a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 1 0 0-4.8z",
  shard: "M12 3l4 8-4 9-4-9z",
  cone: "M12 4l5.5 16h-11z",
  key: "M3 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0zM4.6 12a1.4 1.4 0 1 1 2.8 0a1.4 1.4 0 1 1 -2.8 0zM8.5 11h12v2h-1.5v2.5h-2V13h-2v2h-2v-2H8.5z",
  disc: "M3 13a9 3 0 0 1 18 0v2a9 3 0 0 1 -18 0z",
  capsule: "M9 9a3 3 0 0 1 6 0v8a3 3 0 0 1 -6 0z",
  peak: "M3 20L12 5l9 15h-3L12 10l-6 10z",
  tetra: "M12 4l8 15H4z",
  tablet: "M8 6h8v13H8zM9.5 7.5h5v1h-5z",
  beacon: "M7 21l2-12h6l2 12zM11 2h2v7h-2z",
  marker: "M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10z",
  state:
    "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM12 7a5 5 0 1 1 0 10a5 5 0 1 1 0-10z",
};
