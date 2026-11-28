import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { STEP_REPORT_PREFIX } from "../lib/steps.ts";
import {
  InMemoryStorage,
  JWT_STORAGE_KEY,
  NamespacedStorage,
  type TokenStorage,
} from "./storage.ts";
import {
  CLIENT_STEP_REPORTS_GLOBAL,
  resetClientOpsForTests,
  startClientOp,
} from "./steps.ts";

let consoleLines: string[] = [];

function reports(): Array<Record<string, unknown>> {
  return consoleLines
    .filter((line) => line.startsWith(STEP_REPORT_PREFIX))
    .map((line) => JSON.parse(line.slice(STEP_REPORT_PREFIX.length)));
}

/** Storage whose calls answer only when `answer` is called. */
function heldStorage() {
  const store = new InMemoryStorage();
  const held: Array<() => void> = [];
  const later = <T>(value: () => T) =>
    new Promise<T>((resolve) => held.push(() => resolve(value())));
  const storage: TokenStorage = {
    getItem: (key) => later(() => store.getItem(key)),
    setItem: (key, value) => later(() => store.setItem(key, value)),
    removeItem: (key) => later(() => store.removeItem(key)),
  };
  const answer = async () => {
    held.splice(0).forEach((resolve) => resolve());
    await Promise.resolve();
  };
  return { storage, store, answer };
}

beforeEach(() => {
  resetClientOpsForTests();
  consoleLines = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    consoleLines.push(args.map(String).join(" "));
  });
  (globalThis as Record<string, unknown>)[CLIENT_STEP_REPORTS_GLOBAL] = true;
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[CLIENT_STEP_REPORTS_GLOBAL];
  vi.restoreAllMocks();
});

describe("storage call reports", () => {
  test("report a call that answers at once as asked, then answered, in the same tick", () => {
    const storage = new NamespacedStorage(new InMemoryStorage(), "ns");
    const op = startClientOp("init");
    storage.set(JWT_STORAGE_KEY, "access-1", op);
    expect(storage.get(JWT_STORAGE_KEY, op)).toBe("access-1");
    storage.remove(JWT_STORAGE_KEY, op);

    expect(reports()).toEqual([
      expect.objectContaining({
        step: "storage.write",
        key: JWT_STORAGE_KEY,
        call: 1,
        tokens: 1,
        op: 1,
      }),
      expect.objectContaining({ step: "storage.write.done", call: 1, op: 1 }),
      expect.objectContaining({ step: "storage.read.asked", call: 2, op: 1 }),
      expect.objectContaining({
        step: "storage.read",
        call: 2,
        found: true,
        tokens: 1,
        op: 1,
      }),
      expect.objectContaining({ step: "storage.remove", call: 3, op: 1 }),
      expect.objectContaining({ step: "storage.remove.done", call: 3, op: 1 }),
    ]);
  });

  test("report a call that is out and not yet answered, then its answer", async () => {
    const { storage: slow, store, answer } = heldStorage();
    store.setItem(`${JWT_STORAGE_KEY}_ns`, "access-1");
    const storage = new NamespacedStorage(slow, "ns");
    const op = startClientOp("init");

    const read = storage.get(JWT_STORAGE_KEY, op);
    const write = storage.set(JWT_STORAGE_KEY, "access-2", op);
    expect(reports().map((r) => [r.step, r.call, r.tokens])).toEqual([
      ["storage.read.asked", 1, undefined],
      ["storage.write", 2, 1],
    ]);

    await answer();
    await Promise.all([read, write]);
    expect(await read).toBe("access-1");
    expect(reports().map((r) => [r.step, r.call, r.found, r.tokens])).toEqual([
      ["storage.read.asked", 1, undefined, undefined],
      ["storage.write", 2, undefined, 1],
      // The read answers with what it saw, before the write.
      ["storage.read", 1, true, 2],
      ["storage.write.done", 2, undefined, undefined],
    ]);
    expect(reports().every((r) => r.op === 1)).toBe(true);
  });

  test("report an empty read as found false and tokens none", () => {
    const storage = new NamespacedStorage(new InMemoryStorage(), "ns");
    storage.get(JWT_STORAGE_KEY);
    expect(reports()[1]).toMatchObject({
      step: "storage.read",
      found: false,
      tokens: "none",
    });
  });

  test("give no tokens label for a key other than the two token keys", () => {
    const storage = new NamespacedStorage(new InMemoryStorage(), "ns");
    storage.set("other", "value");
    storage.get("other");
    for (const report of reports()) {
      expect(report).not.toHaveProperty("tokens");
    }
  });

  test("report a call that throws or rejects as failed, and pass the error on", async () => {
    const error = new Error("storage is full");
    const storage = new NamespacedStorage(
      {
        getItem: () => Promise.reject(error),
        setItem: () => {
          throw error;
        },
        removeItem: () => {},
      },
      "ns",
    );
    await expect(storage.get(JWT_STORAGE_KEY)).rejects.toBe(error);
    expect(() => storage.set(JWT_STORAGE_KEY, "access-1")).toThrow(error);
    expect(reports().map((r) => [r.step, r.call, r.failed, r.found])).toEqual([
      ["storage.read.asked", 1, undefined, undefined],
      ["storage.read", 1, true, undefined],
      ["storage.write", 2, undefined, undefined],
      ["storage.write.done", 2, true, undefined],
    ]);
  });

  test("report nothing and return the call's own result when the reports are off", () => {
    delete (globalThis as Record<string, unknown>)[CLIENT_STEP_REPORTS_GLOBAL];
    const answer = Promise.resolve("access-1");
    const storage = new NamespacedStorage(
      { getItem: () => answer, setItem: () => {}, removeItem: () => {} },
      "ns",
    );
    expect(storage.get(JWT_STORAGE_KEY)).toBe(answer);
    expect(consoleLines).toEqual([]);
  });
});
