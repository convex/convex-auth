// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { AuthClient } from "../../browser/sessionManager.ts";
import { InMemoryStorage, JWT_STORAGE_KEY } from "../../browser/storage.ts";
import { useAuthClient } from "../../react/client.tsx";
import { useAuthToken } from "../../react/index.tsx";
import { ConvexAuthNextjsProvider } from "./provider.tsx";

const NAMESPACE = "https://happy-animal-123.convex.cloud";
// Matches NamespacedStorage's `replace(/[^a-zA-Z0-9]/g, "")`.
const JWT_KEY = `${JWT_STORAGE_KEY}_httpshappyanimal123convexcloud`;

/**
 * A real Convex client with its auth and query calls mocked, so it never opens
 * a socket.
 */
function makeConvexClient() {
  const client = new ConvexReactClient(NAMESPACE);
  vi.spyOn(client, "setAuth").mockImplementation(() => {});
  vi.spyOn(client, "clearAuth").mockImplementation(() => {});
  vi.spyOn(client, "watchQuery").mockReturnValue({
    onUpdate: () => () => {},
    localQueryResult: () => undefined,
    localQueryLogs: () => undefined,
    journal: () => undefined,
  } as unknown as ReturnType<ConvexReactClient["watchQuery"]>);
  return client;
}

function TokenProbe({ tokens }: { tokens: Array<string | null> }) {
  tokens.push(useAuthToken());
  return null;
}

describe("ConvexAuthNextjsProvider", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test("the initialToken prop replaces a persisted token and is stored", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(JWT_KEY, "stale-access");
    const tokens: Array<string | null> = [];

    render(
      <ConvexAuthNextjsProvider
        client={makeConvexClient()}
        initialToken="access-ssr"
        storage={storage}
        ambientSignIns={[]}
        isAuthenticatedFunctionName="auth:isAuthenticated"
      >
        <TokenProbe tokens={tokens} />
      </ConvexAuthNextjsProvider>,
    );

    await waitFor(() => expect(tokens.at(-1)).toBe("access-ssr"));
    expect(tokens).not.toContain("stale-access");
    expect(storage.getItem(JWT_KEY)).toBe("access-ssr");
  });

  test("the provider sets the Convex client's auth from the initialToken prop before the children render", async () => {
    const client = makeConvexClient();
    const setAuthCalls: number[] = [];
    function Probe() {
      setAuthCalls.push(vi.mocked(client.setAuth).mock.calls.length);
      return null;
    }

    render(
      <ConvexAuthNextjsProvider
        client={client}
        initialToken="access-ssr"
        storage={new InMemoryStorage()}
        ambientSignIns={[]}
        isAuthenticatedFunctionName="auth:isAuthenticated"
      >
        <Probe />
      </ConvexAuthNextjsProvider>,
    );

    expect(setAuthCalls[0]).toBe(1);
    const [fetchToken] = vi.mocked(client.setAuth).mock.calls[0]!;
    expect(await fetchToken({ forceRefreshToken: false })).toBe("access-ssr");
  });

  test("unmounting the provider disposes its auth client", () => {
    const captured: AuthClient[] = [];
    function Capture() {
      captured.push(useAuthClient());
      return null;
    }
    const { unmount } = render(
      <ConvexAuthNextjsProvider
        client={makeConvexClient()}
        storage={new InMemoryStorage()}
        ambientSignIns={[]}
        isAuthenticatedFunctionName="auth:isAuthenticated"
      >
        <Capture />
      </ConvexAuthNextjsProvider>,
    );
    const dispose = vi.spyOn(captured[0]!, "dispose");

    unmount();

    expect(dispose).toHaveBeenCalledOnce();
  });
});
