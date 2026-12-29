// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import { useConvexAuth, useQuery_experimental } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SpaAuthApi, AuthClient } from "../browser/sessionManager.ts";
import {
  InMemoryStorage,
  JWT_STORAGE_KEY,
  REFRESH_TOKEN_STORAGE_KEY,
} from "../browser/storage.ts";
import type { TokenBundle } from "../lib/types.ts";
import { AuthProvider, SessionWatcher, useAuth } from "./client.tsx";
import { useAuthActions, useAuthToken } from "./index.tsx";

// `SessionWatcher` subscribes through convex/react's `useQuery_experimental`
// and gates on its `useConvexAuth`, which need a live Convex client; the suite
// stubs just those hooks (everything else stays real) and scripts the server's
// answers per test.
vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery_experimental: vi.fn(),
  useConvexAuth: vi.fn(),
}));

const NAMESPACE = "https://happy-animal-123.convex.cloud";
// Matches NamespacedStorage's `replace(/[^a-zA-Z0-9]/g, "")`.
const SUFFIX = "httpshappyanimal123convexcloud";

function bundle(n: number): TokenBundle {
  return {
    accessToken: `access-${n}`,
    refreshToken: `refresh-${n}`,
    refreshTokenExpiresAt: 0,
    userId: "user-1",
  };
}

function makeClient(
  authApi: Partial<SpaAuthApi> = {},
  storage = new InMemoryStorage(),
) {
  const client = new AuthClient({
    mode: "spa",
    authApi: {
      refreshSession: async () => ({ kind: "noSession" as const }),
      signOut: async () => {},
      ...authApi,
    },
    storage,
    storageNamespace: NAMESPACE,
  });
  return { client, storage };
}

/** Render the provider around a hook and expose every auth hook's value. */
function renderAuth(client: AuthClient) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AuthProvider authClient={client}>{children}</AuthProvider>
  );
  return renderHook(
    () => ({
      auth: useAuth(),
      token: useAuthToken(),
      actions: useAuthActions(),
    }),
    { wrapper },
  );
}

describe("React bindings", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test("useAuth throws when used outside a provider", () => {
    expect(() => renderHook(() => useAuth())).toThrow(
      /useAuth must be used within a <ConvexAuthProvider>/,
    );
  });

  test("useAuthActions throws when used outside a provider", () => {
    expect(() => renderHook(() => useAuthActions())).toThrow(
      /useAuthActions must be used within a <ConvexAuthProvider>/,
    );
  });

  test("useAuthToken returns null when used outside a provider", () => {
    // The token context has a null default rather than throwing.
    const { result } = renderHook(() => useAuthToken());
    expect(result.current).toBeNull();
  });

  test("AuthProvider starts the client on mount and doesn't dispose it on unmount", async () => {
    const { client } = makeClient();
    const dispose = vi.spyOn(client, "dispose");

    const { unmount } = render(
      <AuthProvider authClient={client}>hi</AuthProvider>,
    );
    await waitFor(() => expect(client.getSnapshot().isLoading).toBe(false));

    unmount();
    expect(dispose).not.toHaveBeenCalled();
  });

  test("a remounted provider shows the session at once without reading storage", async () => {
    const { client, storage } = makeClient();
    const { result, unmount } = renderAuth(client);
    await waitFor(() => expect(result.current.auth.isLoading).toBe(false));
    await act(async () => {
      await result.current.actions.setSession(bundle(1));
    });
    unmount();
    const getItem = vi.spyOn(storage, "getItem");
    const states: Array<{ isLoading: boolean; token: string | null }> = [];
    function Capture() {
      states.push({ isLoading: useAuth().isLoading, token: useAuthToken() });
      return null;
    }

    render(
      <AuthProvider authClient={client}>
        <Capture />
      </AuthProvider>,
    );

    expect(states[0]).toEqual({ isLoading: false, token: "access-1" });
    expect(getItem).not.toHaveBeenCalled();
  });

  test("reports loading then unauthenticated for an empty store", async () => {
    const { client } = makeClient();
    const { result } = renderAuth(client);

    expect(result.current.auth.isLoading).toBe(true);

    await waitFor(() => expect(result.current.auth.isLoading).toBe(false));
    expect(result.current.auth.isAuthenticated).toBe(false);
    expect(result.current.token).toBeNull();
  });

  test("hydrates a persisted session and exposes the token", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    storage.setItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");
    const { client } = makeClient({}, storage);

    const { result } = renderAuth(client);

    await waitFor(() => expect(result.current.auth.isAuthenticated).toBe(true));
    expect(result.current.auth.isLoading).toBe(false);
    expect(result.current.token).toBe("access-1");
  });

  test("setSession authenticates and re-renders consumers", async () => {
    const { client } = makeClient();
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.auth.isLoading).toBe(false));

    await act(async () => {
      await result.current.actions.setSession(bundle(1));
    });

    expect(result.current.auth.isAuthenticated).toBe(true);
    expect(result.current.token).toBe("access-1");
  });

  test("fetchAccessToken from the auth context returns the current token", async () => {
    const { client } = makeClient();
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.auth.isLoading).toBe(false));
    await act(async () => {
      await result.current.actions.setSession(bundle(1));
    });

    const token = await result.current.auth.fetchAccessToken({
      forceRefreshToken: false,
    });
    expect(token).toBe("access-1");
  });

  test("signOut revokes on the server and clears consumers", async () => {
    const signOut = vi.fn(async (rt: string) => {
      expect(rt).toBe("refresh-1");
    });
    const { client } = makeClient({ signOut });
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.auth.isLoading).toBe(false));
    await act(async () => {
      await result.current.actions.setSession(bundle(1));
    });
    expect(result.current.auth.isAuthenticated).toBe(true);

    await act(async () => {
      await result.current.actions.signOut();
    });

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(result.current.auth.isAuthenticated).toBe(false);
    expect(result.current.token).toBeNull();
  });

  test("propagates a cross-tab sign-out after the provider remounts", async () => {
    const storage = new InMemoryStorage();
    const { client } = makeClient({}, storage);

    // Remounting the same client — React StrictMode's mount → unmount → mount in
    // dev, or an ordinary route change — disposes then re-inits it. Cross-tab
    // sign-out must still work afterward, which only holds if the re-init
    // re-attaches the window storage listener the dispose removed.
    render(<AuthProvider authClient={client}>hi</AuthProvider>).unmount();

    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.auth.isLoading).toBe(false));
    await act(async () => {
      await result.current.actions.setSession(bundle(1));
    });
    expect(result.current.auth.isAuthenticated).toBe(true);

    // Another tab cleared the JWT key: dispatch the storage event to the window
    // listener the re-init should have re-attached.
    const event = Object.assign(new Event("storage"), {
      storageArea: storage,
      key: `${JWT_STORAGE_KEY}_${SUFFIX}`,
      newValue: null,
    });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(result.current.auth.isAuthenticated).toBe(false);
    expect(result.current.token).toBeNull();
  });
});

describe("SessionWatcher", () => {
  const isAuthenticatedRef = makeFunctionReference<"query">(
    "auth:isAuthenticated",
  );

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /**
   * Script the mocked hooks: `useConvexAuth` reports whether the backend has
   * accepted the token, and `useQuery_experimental` behaves like the real one,
   * `"skip"` or `undefined` yielding `{ status: "pending" }`, an `Error`
   * yielding `{ status: "error", error }`, and a boolean yielding
   * `{ status: "success", data }`.
   */
  function serve({
    convexAuthenticated,
    hasLiveSession,
  }: {
    convexAuthenticated: boolean;
    hasLiveSession: boolean | Error | undefined;
  }) {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: convexAuthenticated,
      isRefreshing: false,
    } as ReturnType<typeof useConvexAuth>);
    vi.mocked(useQuery_experimental).mockImplementation(((options: {
      args: unknown;
    }) => {
      if (options.args === "skip" || hasLiveSession === undefined) {
        return { status: "pending" };
      }
      if (hasLiveSession instanceof Error) {
        return { status: "error", error: hasLiveSession };
      }
      return { status: "success", data: hasLiveSession };
    }) as unknown as typeof useQuery_experimental);
  }

  /** A client hydrated as signed-in, with a spy on the server sign-out. */
  function makeAuthenticatedClient() {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    storage.setItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");
    const signOut = vi.fn(async () => {});
    const { client } = makeClient({ signOut }, storage);
    return { client, signOut };
  }

  function renderWatcher(client: AuthClient) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider authClient={client}>
        <SessionWatcher isAuthenticated={isAuthenticatedRef} />
        {children}
      </AuthProvider>
    );
    return renderHook(() => useAuth(), { wrapper });
  }

  test("signs out when the server reports the session is gone", async () => {
    const { client, signOut } = makeAuthenticatedClient();
    serve({ convexAuthenticated: true, hasLiveSession: true });

    const { result, rerender } = renderWatcher(client);
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    // The session is revoked server-side: the subscription's next answer is
    // `false`, which clears the local session.
    serve({ convexAuthenticated: true, hasLiveSession: false });
    rerender();

    await waitFor(() => expect(result.current.isAuthenticated).toBe(false));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  test("stays signed in while the server reports the session live", async () => {
    const { client, signOut } = makeAuthenticatedClient();
    serve({ convexAuthenticated: true, hasLiveSession: true });

    const { result } = renderWatcher(client);
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
    expect(vi.mocked(useQuery_experimental)).toHaveBeenLastCalledWith({
      query: isAuthenticatedRef,
      args: {},
    });

    expect(signOut).not.toHaveBeenCalled();
    expect(result.current.isAuthenticated).toBe(true);
  });

  test("does not subscribe until the backend accepts the token", async () => {
    // Signed in locally, but the Convex connection has no accepted token (the
    // handshake is pending, or the client gave up on auth). A query run now
    // would see no identity and answer `false` without the session being
    // gone, so the watcher must not ask.
    const { client, signOut } = makeAuthenticatedClient();
    serve({ convexAuthenticated: false, hasLiveSession: false });

    const { result } = renderWatcher(client);
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    expect(vi.mocked(useQuery_experimental)).toHaveBeenLastCalledWith({
      query: isAuthenticatedRef,
      args: "skip",
    });
    expect(signOut).not.toHaveBeenCalled();
    expect(result.current.isAuthenticated).toBe(true);
  });

  test("stops subscribing when the backend drops the token", async () => {
    const { client, signOut } = makeAuthenticatedClient();
    serve({ convexAuthenticated: true, hasLiveSession: true });

    const { result, rerender } = renderWatcher(client);
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    // The Convex client cleared its auth (say, a refresh failed on the
    // network): the gate closes, so the no-identity re-run is never read.
    serve({ convexAuthenticated: false, hasLiveSession: false });
    rerender();

    expect(vi.mocked(useQuery_experimental)).toHaveBeenLastCalledWith({
      query: isAuthenticatedRef,
      args: "skip",
    });
    expect(signOut).not.toHaveBeenCalled();
    expect(result.current.isAuthenticated).toBe(true);
  });

  test("logs a query error without throwing or signing out, and recovers", async () => {
    const { client, signOut } = makeAuthenticatedClient();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    serve({ convexAuthenticated: true, hasLiveSession: true });

    const { result, rerender } = renderWatcher(client);
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    const queryError = new Error("transient outage");
    serve({ convexAuthenticated: true, hasLiveSession: queryError });
    rerender();
    // A fresh `{ status: "error", error }` object on rerender with the same
    // error reference should not log again.
    rerender();

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      "[convex-auth] The isAuthenticated query failed:",
      queryError,
    );
    expect(signOut).not.toHaveBeenCalled();
    expect(result.current.isAuthenticated).toBe(true);

    serve({ convexAuthenticated: true, hasLiveSession: false });
    rerender();

    await waitFor(() => expect(result.current.isAuthenticated).toBe(false));
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
