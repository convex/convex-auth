/**
 * A part's opened disc with what it holds: the held slots and the pairs
 * that should agree, from the project's holdings table and the changes of
 * one or more recordings, laid out by `insideLayout.ts`. With several
 * recordings each slot is as wide as the widest value any of them gives
 * it. The map keeps this much room around the part, so the disc it opens
 * to has room.
 */
import { NOT_KNOWN, type Holdings, type HoldingsTable } from "./holdings.ts";
import type { PartInside } from "./inside.ts";
import {
  heldSlots,
  layInside,
  type HeldSlot,
  type InsideLayout,
} from "./insideLayout.ts";

export function openedLayout(
  part: string,
  inside: PartInside,
  table: HoldingsTable | undefined,
  held: Holdings[],
  isPart: (id: string) => boolean,
): InsideLayout {
  const defs = table?.holders[part] ?? [];
  const each = (held.length ? held : [null]).map((h) =>
    heldSlots(
      defs,
      h ? h.pages(part).flatMap((page) => h.changes(part, page)) : [],
      NOT_KNOWN,
      isPart,
    ),
  );
  const slots: HeldSlot[] = each[0].map((slot, i) => ({
    ...slot,
    values: [...new Set(each.flatMap((s) => s[i].values))],
    notes: [...new Set(each.flatMap((s) => s[i].notes))],
  }));
  const pairs = (table?.agree ?? [])
    .map((a) => a.pair.map((r) => r.split("#")) as [string[], string[]])
    .filter(([a, b]) => a[0] === part && b[0] === part)
    .map(([a, b]): [string, string] => [a[1], b[1]]);
  return layInside(inside, slots, pairs);
}
