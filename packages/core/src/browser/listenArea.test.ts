// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { STEP_REPORT_PREFIX } from "../lib/steps.ts";
import { AuthClient } from "./sessionManager.ts";
import { InMemoryStorage, type TokenStorage } from "./storage.ts";
import { CLIENT_STEP_REPORTS_GLOBAL, resetClientOpsForTests } from "./steps.ts";

let lines: string[] = [];

beforeEach(() => {
  resetClientOpsForTests();
  lines = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  });
  (globalThis as Record<string, unknown>)[CLIENT_STEP_REPORTS_GLOBAL] = true;
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[CLIENT_STEP_REPORTS_GLOBAL];
  vi.restoreAllMocks();
});

async function listenReport(storage: TokenStorage) {
  lines = [];
  const client = new AuthClient({
    mode: "spa",
    authApi: {
      refreshSession: async () => ({ kind: "noSession" }),
      signOut: async () => {},
    },
    storage,
    storageNamespace: "http://127.0.0.1:3210",
  });
  await client.init();
  client.dispose();
  return lines
    .filter((l) => l.startsWith(STEP_REPORT_PREFIX))
    .map((l) => JSON.parse(l.slice(STEP_REPORT_PREFIX.length)))
    .find((r) => r.step === "crossTab.listen");
}

test("the cross-tab listener names the storage area it hears, by label", async () => {
  expect(await listenReport(window.localStorage)).toMatchObject({
    area: "local",
    namespace: "http1270013210",
  });
  expect((await listenReport(window.sessionStorage)).area).toBe("session");
  expect((await listenReport(new InMemoryStorage())).area).toBe("other");
});
