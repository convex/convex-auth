/**
 * The mark of the selected part: a thin, steady outline on the ground
 * around its foot, in a cool white that does not glow. It is told apart from
 * the mark of a part acting now (`Halo` in `Browser.tsx`), a ring in the
 * part's own colour that faces the camera and ripples with each step.
 * While the part is open, its disc says what it is: the outline gives way.
 * While a story's camera moves, it is not drawn.
 */
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import type { Mesh, MeshBasicMaterial } from "three";
import { usePlayback } from "../store.ts";
import { focus, storyMove } from "./focus.ts";
import { placementOf } from "./look.ts";

export function SelectedMark() {
  const id = usePlayback((s) =>
    s.selected?.type === "part" ? s.selected.id : null,
  );
  const p = id ? placementOf(id) : undefined;
  const mesh = useRef<Mesh>(null);
  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const k =
      focus.id === id && usePlayback.getState().open === id ? focus.k : 0;
    (m.material as MeshBasicMaterial).opacity = 0.8 * (1 - k);
    // Nor while a story's camera moves: the eye follows the discs.
    m.visible = k < 0.99 && !storyMove.on;
  });
  if (!p || p.shape === "island") return null;
  const r = p.radius * 1.35 + 0.25;
  const [x, y, z] = p.position;
  return (
    <mesh
      ref={mesh}
      position={[x, y + 0.03, z]}
      rotation={[-Math.PI / 2, 0, 0]}
      raycast={() => null}
      renderOrder={3}
    >
      <ringGeometry args={[r - Math.max(0.05, r * 0.05), r, 64]} />
      <meshBasicMaterial
        color="#cfdcf5"
        transparent
        opacity={0.8}
        depthWrite={false}
      />
    </mesh>
  );
}
