// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { Activity, type ComponentProps, StrictMode } from "react";
import { describe, expect, test, vi } from "vitest";
import type {
  AmbientSignInClient,
  AuthSignInApi,
} from "../browser/ambientSignInClient.ts";
import { useOauth } from "../methods/oauth/react.ts";
import type { AuthClient } from "../browser/sessionManager.ts";
import {
  InMemoryStorage,
  JWT_STORAGE_KEY,
  REFRESH_TOKEN_STORAGE_KEY,
} from "../browser/storage.ts";
import type { TokenBundle } from "../lib/types.ts";
import { createNextjsAuthClient } from "../ssr/nextjs/createNextjsAuthClient.ts";
import { useAuthClient } from "./client.tsx";
import {
  ConvexAuthProvider,
  createAuthClient,
  useAuthToken,
} from "./index.tsx";
import { useAmbientSignInValue } from "./methods.ts";

const API = {
  refreshSession: makeFunctionReference<"mutation">("auth:refreshSession"),
  signOut: makeFunctionReference<"mutation">("auth:signOut"),
  isAuthenticated: makeFunctionReference<"query">("auth:isAuthenticated"),
};

/**
 * A WebSocket that never connects. Convex opens a socket when a test signs in.
 * A real one would connect to the network, and in jsdom a socket that opens
 * throws an uncaught error that fails the run.
 */
class OfflineWebSocket {}

/** A real Convex client against a fake deployment URL. It never connects. */
function makeConvexClient() {
  return new ConvexReactClient("https://happy-animal-123.convex.cloud", {
    webSocketConstructor: OfflineWebSocket as unknown as typeof WebSocket,
  });
}

// The storage keys that NamespacedStorage builds for the deployment URL in
// makeConvexClient.
const JWT_KEY = `${JWT_STORAGE_KEY}_httpshappyanimal123convexcloud`;
const REFRESH_KEY = `${REFRESH_TOKEN_STORAGE_KEY}_httpshappyanimal123convexcloud`;

/**
 * Returns an unsigned access token whose `sub` claim is the session id. A
 * different `version` makes a different token for the same session, as a
 * refresh does.
 */
function jwt(sessionId: string, version = 1): string {
  const payload = btoa(JSON.stringify({ sub: sessionId, version }))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `header.${payload}.signature`;
}

/**
 * Returns a Convex client that records the token each `setAuth` call gets.
 * Like Convex, it asks for the token as soon as `setAuth` is called.
 */
function makeRecordingConvexClient() {
  const client = makeConvexClient();
  const authTokens: Array<string | null | undefined> = [];
  vi.spyOn(client, "setAuth").mockImplementation((fetchToken) => {
    void fetchToken({ forceRefreshToken: false }).then((token) =>
      authTokens.push(token),
    );
  });
  vi.spyOn(client, "clearAuth").mockImplementation(() => {});
  return { client, authTokens };
}

const BUNDLE: TokenBundle = {
  accessToken: "access-1",
  refreshToken: "refresh-1",
  refreshTokenExpiresAt: 0,
  userId: "user-1",
};

/** Dispatches the storage event of another tab that cleared the JWT key. */
function signOutInAnotherTab(storage: InMemoryStorage) {
  act(() => {
    window.dispatchEvent(
      Object.assign(new Event("storage"), {
        storageArea: storage,
        key: JWT_KEY,
        newValue: null,
      }),
    );
  });
}

/** Renders the value a probe setup publishes under its scoped `status` key. */
function ProbeStatus() {
  const status = useAmbientSignInValue<string>("probe", "status");
  return <div>{status ?? "missing"}</div>;
}

/**
 * Renders the flow error from the default oauth setup. The hook throws when
 * oauth() was never registered, so rendering this at all is the assertion.
 */
function OauthFlowError() {
  return <div>{String(useOauth().flowError)}</div>;
}

describe("ConvexAuthProvider ambient sign-ins", () => {
  test("published setup values are readable on the first render", () => {
    const client = makeConvexClient();
    const probe: AmbientSignInClient = {
      id: "probe",
      setup: (ctx) => {
        ctx.values.set("status", "registered");
      },
    };
    render(
      <ConvexAuthProvider client={client} api={API} ambientSignIns={[probe]}>
        <ProbeStatus />
      </ConvexAuthProvider>,
    );
    expect(screen.getByText("registered")).toBeDefined();
  });

  test("onInit runs once per client under StrictMode", () => {
    const client = makeConvexClient();
    const onInit = vi.fn();
    render(
      <StrictMode>
        <ConvexAuthProvider
          client={client}
          api={API}
          ambientSignIns={[{ id: "probe", setup: () => ({ onInit }) }]}
        >
          <div />
        </ConvexAuthProvider>
      </StrictMode>,
    );
    expect(onInit).toHaveBeenCalledTimes(1);
  });

  test("setups and hooks receive the same sign-in api", () => {
    const client = makeConvexClient();
    const fromSetup: AuthSignInApi[] = [];
    const fromHook: AuthSignInApi[] = [];
    function Capture() {
      fromHook.push(useAuthClient().signInApi);
      return null;
    }
    render(
      <ConvexAuthProvider
        client={client}
        api={API}
        ambientSignIns={[
          {
            id: "probe",
            setup: (ctx) => {
              fromSetup.push(ctx.signInApi);
            },
          },
        ]}
      >
        <Capture />
      </ConvexAuthProvider>,
    );
    expect(fromHook[0]).toBe(fromSetup[0]);
  });

  test("the sign-in api routes through the Convex client", async () => {
    const client = makeConvexClient();
    const mutationSpy = vi
      .spyOn(client, "mutation")
      .mockResolvedValue("result" as never);
    const signIn = makeFunctionReference<"mutation">("auth:signInProbe");
    const captured: AuthSignInApi[] = [];
    function Capture() {
      captured.push(useAuthClient().signInApi);
      return null;
    }
    render(
      <ConvexAuthProvider client={client} api={API}>
        <Capture />
      </ConvexAuthProvider>,
    );
    await expect(captured[0].mutation(signIn, {})).resolves.toBe("result");
    expect(mutationSpy).toHaveBeenCalledWith(signIn, {});
  });

  test("unmounting the provider disposes the auth client it created", () => {
    const captured: AuthClient[] = [];
    function Capture() {
      captured.push(useAuthClient());
      return null;
    }
    const { unmount } = render(
      <ConvexAuthProvider client={makeConvexClient()} api={API}>
        <Capture />
      </ConvexAuthProvider>,
    );
    const dispose = vi.spyOn(captured[0]!, "dispose");

    unmount();

    expect(dispose).toHaveBeenCalledOnce();
  });

  test("an auth client the provider created follows other tabs under StrictMode", async () => {
    const storage = new InMemoryStorage();
    const tokens: Array<string | null> = [];
    const clients: AuthClient[] = [];
    function Capture() {
      tokens.push(useAuthToken());
      clients.push(useAuthClient());
      return null;
    }
    render(
      <StrictMode>
        <ConvexAuthProvider
          client={makeConvexClient()}
          api={API}
          storage={storage}
        >
          <Capture />
        </ConvexAuthProvider>
      </StrictMode>,
    );
    await act(async () => {
      await clients.at(-1)!.setSession(BUNDLE);
    });
    expect(tokens.at(-1)).toBe("access-1");

    signOutInAnotherTab(storage);

    expect(tokens.at(-1)).toBeNull();
  });

  test("setAuth is called again for a new session, not for a refresh", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(JWT_KEY, jwt("session-1"));
    storage.setItem(REFRESH_KEY, "refresh-1");
    const { client, authTokens } = makeRecordingConvexClient();
    const clients: AuthClient[] = [];
    function Capture() {
      clients.push(useAuthClient());
      return null;
    }
    render(
      <ConvexAuthProvider client={client} api={API} storage={storage}>
        <Capture />
      </ConvexAuthProvider>,
    );
    await waitFor(() => expect(authTokens).toEqual([jwt("session-1")]));

    // A refresh keeps the session.
    await act(async () => {
      await clients.at(-1)!.setSession({
        ...BUNDLE,
        accessToken: jwt("session-1", 2),
      });
    });
    expect(client.setAuth).toHaveBeenCalledTimes(1);

    // A sign-in as someone else starts a new session.
    await act(async () => {
      await clients.at(-1)!.setSession({
        ...BUNDLE,
        accessToken: jwt("session-2"),
      });
    });
    await waitFor(() => expect(authTokens.at(-1)).toBe(jwt("session-2")));
  });

  test("a provider that <Activity> shows again gives Convex the token of the session that another tab stored", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(JWT_KEY, jwt("session-1"));
    storage.setItem(REFRESH_KEY, "refresh-1");
    const { client, authTokens } = makeRecordingConvexClient();
    function App({ mode }: { mode: "visible" | "hidden" }) {
      return (
        <Activity mode={mode}>
          <ConvexAuthProvider client={client} api={API} storage={storage}>
            <div />
          </ConvexAuthProvider>
        </Activity>
      );
    }
    const { rerender } = render(<App mode="visible" />);
    await waitFor(() => expect(authTokens).toEqual([jwt("session-1")]));

    rerender(<App mode="hidden" />);
    // Another tab signed out and signed in again while the provider was
    // hidden. Its storage events reached no listener.
    storage.setItem(JWT_KEY, jwt("session-2"));
    storage.setItem(REFRESH_KEY, "refresh-2");
    rerender(<App mode="visible" />);

    await waitFor(() => expect(authTokens.at(-1)).toBe(jwt("session-2")));
  });

  test("oauth() is registered when no ambient sign-ins are given", () => {
    const client = makeConvexClient();
    render(
      <ConvexAuthProvider client={client} api={API}>
        <OauthFlowError />
      </ConvexAuthProvider>,
    );
    expect(screen.getByText("null")).toBeDefined();
  });
});

describe("ConvexAuthProvider with an auth client", () => {
  function makeAuthClient(storage = new InMemoryStorage()) {
    return createAuthClient({ convex: makeConvexClient(), api: API, storage });
  }

  test("unmounting the provider leaves the auth client following other tabs", async () => {
    const storage = new InMemoryStorage();
    const auth = makeAuthClient(storage);
    const dispose = vi.spyOn(auth, "dispose");
    const { unmount } = render(
      <ConvexAuthProvider auth={auth}>
        <div />
      </ConvexAuthProvider>,
    );
    await auth.init();
    await auth.setSession(BUNDLE);

    unmount();
    signOutInAnotherTab(storage);

    expect(dispose).not.toHaveBeenCalled();
    expect(auth.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: false,
      token: null,
    });
  });

  test("a remounted provider shows the session at once without reading storage", async () => {
    const storage = new InMemoryStorage();
    const auth = makeAuthClient(storage);
    const tokens: Array<string | null> = [];
    function Capture() {
      tokens.push(useAuthToken());
      return null;
    }
    render(
      <ConvexAuthProvider auth={auth}>
        <div />
      </ConvexAuthProvider>,
    ).unmount();
    await auth.init();
    await auth.setSession(BUNDLE);
    const getItem = vi.spyOn(storage, "getItem");

    render(
      <ConvexAuthProvider auth={auth}>
        <Capture />
      </ConvexAuthProvider>,
    );

    expect(tokens[0]).toBe("access-1");
    expect(getItem).not.toHaveBeenCalled();
    await waitFor(() => expect(auth.getSnapshot().isLoading).toBe(false));
  });

  test("the useAuthClient hook returns the auth client of the auth prop", () => {
    const auth = makeAuthClient();
    const fromHook: unknown[] = [];
    function Capture() {
      fromHook.push(useAuthClient());
      return null;
    }
    render(
      <ConvexAuthProvider auth={auth}>
        <Capture />
      </ConvexAuthProvider>,
    );
    expect(fromHook[0]).toBe(auth);
  });

  test("a new auth prop replaces the auth client", () => {
    const first = makeAuthClient();
    const second = makeAuthClient();
    const fromHook: unknown[] = [];
    function Capture() {
      fromHook.push(useAuthClient());
      return null;
    }
    const { rerender } = render(
      <ConvexAuthProvider auth={first}>
        <Capture />
      </ConvexAuthProvider>,
    );

    rerender(
      <ConvexAuthProvider auth={second}>
        <Capture />
      </ConvexAuthProvider>,
    );

    expect(fromHook.at(-1)).toBe(second);
  });

  test("the provider sets the Convex client's auth from the initialToken prop before the children render", async () => {
    const { client, authTokens } = makeRecordingConvexClient();
    const storage = new InMemoryStorage();
    const auth = createNextjsAuthClient({ convex: client, api: API, storage });
    const setAuthCalls: number[] = [];
    function Probe() {
      setAuthCalls.push(vi.mocked(client.setAuth).mock.calls.length);
      return null;
    }

    render(
      <ConvexAuthProvider auth={auth} initialToken={jwt("session-1")}>
        <Probe />
      </ConvexAuthProvider>,
    );

    expect(setAuthCalls[0]).toBe(1);
    await waitFor(() => expect(authTokens[0]).toBe(jwt("session-1")));
    await waitFor(() =>
      expect(auth.getSnapshot().token).toBe(jwt("session-1")),
    );
    expect(storage.getItem(JWT_KEY)).toBe(jwt("session-1"));
  });

  test("throws if the app passes the initialToken prop with an auth client from the createAuthClient function", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(
        <ConvexAuthProvider auth={makeAuthClient()} initialToken={null}>
          <div />
        </ConvexAuthProvider>,
      ),
    ).toThrow(/This auth client can't take an initial access token/);
  });

  test("passing neither the auth nor the client prop throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const props = { children: <div /> } as unknown as ComponentProps<
      typeof ConvexAuthProvider
    >;
    expect(() => render(<ConvexAuthProvider {...props} />)).toThrow(
      /needs an auth client/,
    );
  });

  test("passing the auth and client props together throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const props = {
      auth: makeAuthClient(),
      client: makeConvexClient(),
      api: API,
      children: <div />,
    } as unknown as ComponentProps<typeof ConvexAuthProvider>;
    expect(() => render(<ConvexAuthProvider {...props} />)).toThrow(
      /either the auth prop or the client and api props, not both/,
    );
  });
});
