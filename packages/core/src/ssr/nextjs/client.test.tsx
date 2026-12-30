// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { AuthClient } from "../../browser/sessionManager.ts";
import { InMemoryStorage, JWT_STORAGE_KEY } from "../../browser/storage.ts";
import { useAuthClient } from "../../react/client.tsx";
import { useAuthToken } from "../../react/index.tsx";
import { ConvexAuthNextjsProvider } from "./client.tsx";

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

/**
 * Mocks the auth and query calls of the Convex client that the provider
 * creates. The mocked backend accepts every access token, and the app's
 * `isAuthenticated` query returns `hasLiveSession`.
 */
function mockConvexBackend({ hasLiveSession }: { hasLiveSession: boolean }) {
  const setAuth = vi
    .spyOn(ConvexReactClient.prototype, "setAuth")
    .mockImplementation((_fetchToken, onChange) => onChange?.(true));
  vi.spyOn(ConvexReactClient.prototype, "clearAuth").mockImplementation(
    () => {},
  );
  vi.spyOn(ConvexReactClient.prototype, "watchQuery").mockImplementation(
    (...[query]) =>
      ({
        onUpdate: () => () => {},
        localQueryResult: () =>
          getFunctionName(query) === "auth:isAuthenticated"
            ? hasLiveSession
            : undefined,
        localQueryLogs: () => undefined,
        journal: () => undefined,
      }) as unknown as ReturnType<ConvexReactClient["watchQuery"]>,
  );
  return { setAuth };
}

function stubFetch(body: unknown) {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function TokenProbe({ tokens }: { tokens: Array<string | null> }) {
  tokens.push(useAuthToken());
  return null;
}

describe("ConvexAuthNextjsProvider", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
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

  describe("with only the props that ConvexAuthNextjsServerProvider passes", () => {
    test("a refresh posts to the default route and stores the access token in localStorage", async () => {
      const fetchMock = stubFetch({
        tokens: { accessToken: "access-2", userId: "user-1" },
      });
      const { setAuth } = mockConvexBackend({ hasLiveSession: true });
      render(
        <ConvexAuthNextjsProvider
          convexUrl={NAMESPACE}
          initialToken="access-ssr"
          isAuthenticatedFunctionName="auth:isAuthenticated"
        >
          {null}
        </ConvexAuthNextjsProvider>,
      );
      await waitFor(() =>
        expect(window.localStorage.getItem(JWT_KEY)).toBe("access-ssr"),
      );
      const [fetchToken] = setAuth.mock.lastCall!;

      const token = await act(() => fetchToken({ forceRefreshToken: true }));

      expect(token).toBe("access-2");
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        "/auth/refresh",
        expect.objectContaining({ method: "POST" }),
      );
      expect(window.localStorage.getItem(JWT_KEY)).toBe("access-2");
    });

    test("signs out through the default route if the session is revoked", async () => {
      const fetchMock = stubFetch({ tokens: null });
      mockConvexBackend({ hasLiveSession: false });
      const tokens: Array<string | null> = [];

      render(
        <ConvexAuthNextjsProvider
          convexUrl={NAMESPACE}
          initialToken="access-ssr"
          isAuthenticatedFunctionName="auth:isAuthenticated"
        >
          <TokenProbe tokens={tokens} />
        </ConvexAuthNextjsProvider>,
      );

      await waitFor(() => expect(tokens).toContain("access-ssr"));
      await waitFor(() => expect(tokens.at(-1)).toBeNull());
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        "/auth/signout",
        expect.objectContaining({ method: "POST" }),
      );
      expect(window.localStorage.getItem(JWT_KEY)).toBeNull();
    });
  });
});
