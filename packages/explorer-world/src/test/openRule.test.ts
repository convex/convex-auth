/**
 * Which part is open (`scene/openRule.ts`): one opened on purpose stays
 * open through small moves, and is let go when moved clearly away from.
 */
import { describe, expect, test } from "vitest";
import {
  chooseOpen,
  KEEP_OPEN,
  selectionKeepsOpened,
  type Opened,
} from "../scene/openRule.ts";

const reach = { selected: 16, near: 8 };
const at = (session: number, storage = 30) => [
  { id: "session", distance: session },
  { id: "storage", distance: storage },
];
/** Opened at a story's stop, framed from 14.9 m, and reached. */
const opened = (o: Partial<Opened> = {}): Opened => ({
  id: "session",
  reach: 14.9,
  onScreen: true,
  arrived: true,
  ...o,
});

describe("a part opened on purpose", () => {
  test("stays open and framed when zoomed in, or out a little", () => {
    for (const d of [6, 14.9, 18])
      expect(chooseOpen(at(d), "session", opened(), reach)).toMatchObject({
        open: "session",
        kept: true,
        left: false,
      });
  });

  test("stays open farther than a selected part would open from", () => {
    expect(14.9 * KEEP_OPEN).toBeGreaterThan(reach.selected);
    expect(chooseOpen(at(17.5), "session", opened(), reach).open).toBe(
      "session",
    );
    // Not opened on purpose, the same distance closes it.
    expect(chooseOpen(at(17.5), "session", null, reach).open).toBeNull();
  });

  test("is let go when moved clearly away, or off the window", () => {
    const far = chooseOpen(at(14.9 * 1.3), "session", opened(), reach);
    expect(far).toMatchObject({ open: null, kept: false, left: true });
    const off = chooseOpen(
      at(12),
      "session",
      opened({ onScreen: false }),
      reach,
    );
    // Off the window it is no longer kept; still in reach of the selected.
    expect(off).toMatchObject({ open: "session", kept: false, left: true });
  });

  test("is kept through a story's own move, however far the camera starts", () => {
    // A first visit: the whole part from 21 m, then the change from 9 m.
    const o = opened({ reach: 9.2, moving: true });
    expect(chooseOpen(at(21), "session", o, reach)).toMatchObject({
      open: "session",
      kept: true,
      left: false,
    });
    expect(
      chooseOpen(at(21), "session", { ...o, moving: false }, reach).left,
    ).toBe(true);
  });

  test("is open while the camera is still flying there", () => {
    const flying = chooseOpen(
      at(60),
      "session",
      opened({ arrived: false, onScreen: false }),
      reach,
    );
    expect(flying).toMatchObject({
      open: "session",
      kept: false,
      arrived: false,
      left: false,
    });
    const there = chooseOpen(
      at(15),
      "session",
      opened({ arrived: false }),
      reach,
    );
    expect(there).toMatchObject({ open: "session", arrived: true });
  });
});

describe("with nothing opened on purpose", () => {
  test("the selected part opens from nearer than its reach", () => {
    expect(chooseOpen(at(12, 5), "session", null, reach).open).toBe("session");
  });

  test("else the nearest within reach", () => {
    expect(chooseOpen(at(7, 5), null, null, reach).open).toBe("storage");
    expect(chooseOpen(at(9, 12), null, null, reach).open).toBeNull();
  });
});

describe("a selection made while a part is opened on purpose", () => {
  const partsOf = (s: { id: string }) =>
    ({
      session: ["session"],
      init: ["session", "storage"],
      signIn: ["page", "server"],
    })[s.id] ?? [];
  test("keeps it open when it is the part or inside it", () => {
    expect(selectionKeepsOpened({ id: "session" }, "session", partsOf)).toBe(
      true,
    );
    // An operation the part took part in: a click on its step names.
    expect(selectionKeepsOpened({ id: "init" }, "session", partsOf)).toBe(true);
  });
  test("closes it for anything outside it, or nothing", () => {
    expect(selectionKeepsOpened({ id: "signIn" }, "session", partsOf)).toBe(
      false,
    );
    expect(selectionKeepsOpened(null, "session", partsOf)).toBe(false);
  });
});
