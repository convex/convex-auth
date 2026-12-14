/**
 * These tests cover the behavior of the `defaultStorage` function under
 * different environments. The default is what is used when no distinct
 * `storage` is passed in when configuring client-side Convex Auth.
 *
 * @module
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  InMemoryStorage,
  defaultStorage,
  resetInMemoryFallbackWarning,
} from "./storage.ts";

// The edge-runtime environment supplies its own `window` (=== globalThis), and
// we keep a reference to it here to restore it after each test (some of which
// set a new value for `window`).
const ORIGINAL_WINDOW = Object.getOwnPropertyDescriptor(globalThis, "window");

function setWindow(value: unknown): void {
  (globalThis as { window?: unknown }).window = value;
}

const NAMESPACE = "https://app.example";
// The key that a client with this namespace stores its access token under.
const ACCESS_TOKEN_KEY = "__convexAuthJWT_httpsappexample";

/** A `localStorage` that holds `entries` and throws `error` on every write. */
function refusingStorage(entries: Record<string, string>, error: Error) {
  return {
    getItem: (key: string) => entries[key] ?? null,
    setItem: () => {
      throw error;
    },
    removeItem: () => {},
  };
}

describe("defaultStorage", () => {
  beforeEach(() => {
    resetInMemoryFallbackWarning();
  });

  afterEach(() => {
    if (ORIGINAL_WINDOW === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, "window", ORIGINAL_WINDOW);
    }
    vi.restoreAllMocks();
  });

  test("uses localStorage in a browser", () => {
    const localStorage = new InMemoryStorage();
    setWindow({ localStorage });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(defaultStorage()).toBe(localStorage);
    expect(warn).not.toHaveBeenCalled();
  });

  test("falls back to memory if reading localStorage throws", () => {
    // A browser that blocks site data throws a SecurityError here.
    setWindow({
      get localStorage(): Storage {
        throw new DOMException("Access is denied.", "SecurityError");
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(defaultStorage()).toBeInstanceOf(InMemoryStorage);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/cannot write/);

    defaultStorage();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test("falls back to memory if localStorage refuses a write", () => {
    const localStorage = refusingStorage(
      { [ACCESS_TOKEN_KEY]: "token" },
      new DOMException("Access is denied.", "SecurityError"),
    );
    setWindow({ localStorage });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(defaultStorage(NAMESPACE)).toBeInstanceOf(InMemoryStorage);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test("uses a full localStorage if it holds the namespace's session", () => {
    const localStorage = refusingStorage(
      { [ACCESS_TOKEN_KEY]: "token" },
      new DOMException("The quota is full.", "QuotaExceededError"),
    );
    setWindow({ localStorage });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(defaultStorage(NAMESPACE)).toBe(localStorage);
    expect(warn).not.toHaveBeenCalled();
  });

  test("falls back to memory if a full localStorage holds only another namespace's session", () => {
    // The storage has no room for a sign-in's tokens.
    const localStorage = refusingStorage(
      {
        __convexAuthJWT_httpsotherexample: "token",
        __convexAuthRefreshToken_httpsotherexample: "token",
      },
      new DOMException("The quota is full.", "QuotaExceededError"),
    );
    setWindow({ localStorage });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(defaultStorage(NAMESPACE)).toBeInstanceOf(InMemoryStorage);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test("uses a full localStorage if no namespace is passed", () => {
    // A full storage refuses a write, but what it holds can still be read.
    const localStorage = new InMemoryStorage();
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("The quota is full.", "QuotaExceededError");
    });
    setWindow({ localStorage });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(defaultStorage()).toBe(localStorage);
    expect(warn).not.toHaveBeenCalled();
  });

  test("falls back to memory silently on a server", () => {
    delete (globalThis as { window?: unknown }).window;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    // In-memory is the right answer for a single server render, so this path
    // must stay quiet — otherwise every SSR request logs a warning.
    expect(defaultStorage()).toBeInstanceOf(InMemoryStorage);
    expect(warn).not.toHaveBeenCalled();
  });

  test("warns once when a runtime has `window` but no localStorage", () => {
    // React Native's shape: sessions would silently vanish on app restart.
    setWindow({ navigator: {} });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(defaultStorage()).toBeInstanceOf(InMemoryStorage);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/storage/);

    // A provider remount must not turn the hint into a repeating log.
    defaultStorage();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
