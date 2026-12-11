// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { StrictMode } from "react";
import { describe, expect, test, vi } from "vitest";
import type {
  AmbientSignInClient,
  AuthSignInApi,
} from "../browser/ambientSignInClient.ts";
import { useOauth } from "../methods/oauth/react.ts";
import type { AuthClient } from "../browser/sessionManager.ts";
import { InMemoryStorage, JWT_STORAGE_KEY } from "../browser/storage.ts";
import type { TokenBundle } from "../lib/types.ts";
import { useAuthClient } from "./client.tsx";
import { ConvexAuthProvider, useAuthToken } from "./index.tsx";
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

// Matches NamespacedStorage's `replace(/[^a-zA-Z0-9]/g, "")`.
const JWT_KEY = `${JWT_STORAGE_KEY}_httpshappyanimal123convexcloud`;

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
