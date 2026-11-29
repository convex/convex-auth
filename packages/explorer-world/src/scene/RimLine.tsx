/**
 * Words at the open disc's rim for the line at the playhead when another
 * part reported it: that part's name and the line's phrase, as the list
 * words them ("React provider · unmounts and stops the client"), on the
 * side of the rim toward that part. Such a line changes nothing inside
 * the open part, and sends nothing to it; without these words the viewer
 * would see nothing happen. They stand only while the line is at the
 * playhead. An operation's own line is left to its traveller, which is
 * named at the rim already (`Operations.tsx`).
 *
 * The tag is one element of the page placed each frame (like the "now"
 * tag, `Inside.tsx`), whole in the free rectangle and never over the
 * disc's words, the "now" tag or the heading (`model/rimTag.ts`). Where
 * nothing fits it is not shown.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { Vector3 } from "three";
import { useEffect, useMemo, useRef } from "react";
import { usePlayback } from "../store.ts";
import { placementOf } from "./look.ts";
import { storyMove } from "./focus.ts";
import { discCentre } from "./Inside.tsx";
import type { Rect } from "./homeFrame.ts";
import { rimTagAt } from "../model/rimTag.ts";
import type { Px } from "../model/nowTag.ts";
import {
  discWordRects,
  freeRect,
  playheadLine,
  rimToward,
} from "./storyFocus.ts";

/** The tag as last placed, for scripts: its words, box and what it keeps clear of. */
let placed: { text: string; at: Px; half: Px; keep: Rect[] } | null = null;
(window as unknown as { explorerRimTag: () => typeof placed }).explorerRimTag =
  () => placed;

export function RimLine() {
  const el = useRef<HTMLDivElement | null>(null);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const v = useMemo(() => new Vector3(), []);
  useEffect(() => {
    const div = document.createElement("div");
    div.className = "tag rim-line";
    div.style.display = "none";
    document.body.appendChild(div);
    el.current = div;
    return () => {
      div.remove();
      el.current = null;
    };
  }, []);
  useFrame(() => {
    const div = el.current;
    if (!div) return;
    const hide = () => {
      div.style.display = "none";
      placed = null;
    };
    const open = usePlayback.getState().open;
    const line = open ? playheadLine() : null;
    const who = line?.reporter;
    const p = who ? placementOf(who) : null;
    const rect = freeRect();
    if (
      !open ||
      !line ||
      !who ||
      !p ||
      who === open ||
      line.mark === "op" ||
      !rect ||
      storyMove.on
    )
      return hide();
    const text = `${line.who} · ${line.text}`;
    if (div.textContent !== text) div.textContent = text;
    div.style.color = p.color;
    // Measured where it stands, hidden until placed.
    div.style.visibility = "hidden";
    div.style.display = "";
    const half: Px = [div.offsetWidth / 2, div.offsetHeight / 2];
    const box = gl.domElement.getBoundingClientRect();
    const px = (at: Vector3): Px | null => {
      v.copy(at).project(camera);
      if (v.z > 1) return null;
      return [((v.x + 1) / 2) * box.width, ((1 - v.y) / 2) * box.height];
    };
    const keep: Rect[] = discWordRects(open, camera, box.width, box.height);
    for (const sel of [".now-tag", ".room-sign"]) {
      const r = document.querySelector(sel)?.getBoundingClientRect();
      if (r && r.width && r.height)
        keep.push({
          left: r.left - box.left,
          right: r.right - box.left,
          top: r.top - box.top,
          bottom: r.bottom - box.top,
        });
    }
    const at = rimTagAt(
      px(rimToward(open, who)),
      px(discCentre(open)),
      rect,
      half,
      keep,
    );
    if (!at) return hide();
    div.style.transform = `translate(${Math.round(box.left + at[0])}px, ${Math.round(box.top + at[1])}px) translate(-50%, -50%)`;
    div.style.visibility = "";
    placed = { text, at, half, keep };
  });
  return null;
}
