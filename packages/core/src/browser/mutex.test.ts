import { afterEach, describe, expect, test, vi } from "vitest";
import { runWithMutex } from "./mutex.ts";

function denyWebLocks() {
  // A browser that blocks site data rejects every lock request like this.
  const request = vi.fn(() =>
    Promise.reject(
      new DOMException("The request was denied.", "SecurityError"),
    ),
  );
  vi.stubGlobal("navigator", { locks: { request } });
  return request;
}

describe("runWithMutex", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("runs the callback if the browser denies Web Locks", async () => {
    const request = denyWebLocks();

    await expect(runWithMutex("key", async () => "result")).resolves.toBe(
      "result",
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  test("runs one callback at a time if the browser denies Web Locks", async () => {
    denyWebLocks();
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = runWithMutex("key", async () => {
      events.push("first start");
      await firstHeld;
      events.push("first end");
    });
    const second = runWithMutex("key", async () => {
      events.push("second start");
    });
    await vi.waitFor(() => expect(events).toEqual(["first start"]));
    releaseFirst();
    await Promise.all([first, second]);

    expect(events).toEqual(["first start", "first end", "second start"]);
  });

  test("rethrows a SecurityError from the callback without running it again", async () => {
    vi.stubGlobal("navigator", {
      locks: {
        request: (_key: string, callback: () => Promise<unknown>) => callback(),
      },
    });
    const callback = vi.fn(() =>
      Promise.reject(new DOMException("Storage denied.", "SecurityError")),
    );

    await expect(runWithMutex("key", callback)).rejects.toThrow(
      "Storage denied.",
    );
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
