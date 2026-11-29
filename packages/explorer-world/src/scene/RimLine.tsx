/**
 * Words at the open disc's rim for the line at the playhead when another
 * part reported it: that part's name and the line's phrase, as the list
 * words them ("React provider · unmounts and stops the client"), on the
 * side of the rim toward that part. Such a line changes nothing inside
 * the open part, and sends nothing to it; without these words the viewer
 * would see nothing happen. They stand only while the line is at the
 * playhead. An operation's own line is left to its traveller, which is
 * named at the rim already (`Operations.tsx`).
 */
import { useFrame } from "@react-three/fiber";
import { useRef, useState } from "react";
import { usePlayback } from "../store.ts";
import { placementOf } from "./look.ts";
import { playheadLine, rimToward } from "./storyFocus.ts";
import { Tag } from "./Tag.tsx";

interface Shown {
  key: string;
  at: [number, number, number];
  text: string;
  color: string;
}

export function RimLine() {
  const [shown, setShown] = useState<Shown | null>(null);
  const last = useRef(0);
  useFrame(({ clock }) => {
    if (clock.elapsedTime - last.current < 0.1) return;
    last.current = clock.elapsedTime;
    const open = usePlayback.getState().open;
    const line = open ? playheadLine() : null;
    const who = line?.reporter;
    const p = who ? placementOf(who) : null;
    const next =
      open && line && who && p && who !== open && line.mark !== "op"
        ? {
            key: `${open}|${line.id}`,
            at: rimToward(open, who).toArray() as [number, number, number],
            text: `${line.who} · ${line.text}`,
            color: p.color,
          }
        : null;
    if (next?.key !== shown?.key) setShown(next);
  });
  if (!shown) return null;
  const [x, y, z] = shown.at;
  return (
    <Tag position={[x, y + 0.5, z]} color={shown.color} className="rim-line">
      {shown.text}
    </Tag>
  );
}
