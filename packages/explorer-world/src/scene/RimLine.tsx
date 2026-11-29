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
 * disc's words, the "now" tag, the heading or another rim tag
 * (`model/rimTag.ts`). Where nothing fits it is not shown. An operation
 * waiting at the rim is named the same way ({@link useRimTag}).
 */
import { useFrame, useThree } from "@react-three/fiber";
import { Vector3 } from "three";
import { useEffect, useRef } from "react";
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

/** Each tag at the rim as last placed, for scripts: its words, box and what it keeps clear of. */
const placed = new Map<
  HTMLDivElement,
  {
    text: string;
    at: Px | null;
    half: Px;
    keep: Rect[];
    rim: Px | null;
    room: Rect;
  }
>();
(window as unknown as { explorerRimTags: () => unknown[] }).explorerRimTags =
  () => [...placed.values()];

const v = new Vector3();

/**
 * A tag at the open disc's rim, as one element of the page: `place` puts
 * it beside the rim point `rim` (world), by {@link rimTagAt}, clear of
 * the disc's words, the "now" tag, the heading and every other rim tag,
 * and whole in the free rectangle; where nothing fits it is hidden.
 */
export function useRimTag(className = "tag rim-line") {
  const el = useRef<HTMLDivElement | null>(null);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const div = document.createElement("div");
    div.className = `${className} rim-tag`;
    div.style.display = "none";
    document.body.appendChild(div);
    el.current = div;
    return () => {
      placed.delete(div);
      div.remove();
      el.current = null;
    };
  }, [className]);
  const hide = () => {
    const div = el.current;
    if (!div) return;
    div.style.display = "none";
    placed.delete(div);
  };
  const place = (text: string, color: string, rim: Vector3, open: string) => {
    const div = el.current;
    const rect = freeRect();
    if (!div || !rect || storyMove.on) return hide();
    if (div.textContent !== text) div.textContent = text;
    div.style.color = color;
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
    const others = [
      ...document.querySelectorAll(".now-tag, .room-sign, .rim-tag"),
    ].filter((e) => e !== div && (e as HTMLElement).style.display !== "none");
    for (const e of others) {
      const r = e.getBoundingClientRect();
      if (r.width && r.height)
        keep.push({
          left: r.left - box.left,
          right: r.right - box.left,
          top: r.top - box.top,
          bottom: r.bottom - box.top,
        });
    }
    const point = px(rim);
    const at = rimTagAt(point, px(discCentre(open)), rect, half, keep);
    if (!at) {
      hide();
      placed.set(div, { text, at, half, keep, rim: point, room: rect });
      return;
    }
    div.style.transform = `translate(${Math.round(box.left + at[0])}px, ${Math.round(box.top + at[1])}px) translate(-50%, -50%)`;
    div.style.visibility = "";
    placed.set(div, { text, at, half, keep, rim: point, room: rect });
  };
  return { place, hide };
}

export function RimLine() {
  const tag = useRimTag();
  useFrame(() => {
    const open = usePlayback.getState().open;
    const line = open ? playheadLine() : null;
    const who = line?.reporter;
    const p = who ? placementOf(who) : null;
    if (!open || !line || !who || !p || who === open || line.mark === "op")
      return tag.hide();
    tag.place(
      `${line.who} · ${line.text}`,
      p.color,
      rimToward(open, who),
      open,
    );
  });
  return null;
}
