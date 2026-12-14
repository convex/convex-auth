// @vitest-environment jsdom
/**
 * These tests cover both providers with a full `localStorage`. Each provider
 * passes its storage namespace to `defaultStorage`, so a session that the
 * storage already holds is still read, and a new session is kept in memory.
 *
 * @module
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { resetInMemoryFallbackWarning } from "../browser/storage.ts";
import { ConvexAuthNextjsProvider } from "../ssr/nextjs/client.tsx";
import { ConvexAuthProvider, useAuthActions, useAuthToken } from "./index.tsx";

const DEPLOYMENT_URL = "https://happy-animal-123.convex.cloud";
// The keys that a client of this deployment stores its tokens under.
const ACCESS_TOKEN_KEY = "__convexAuthJWT_httpshappyanimal123convexcloud";
const REFRESH_TOKEN_KEY =
  "__convexAuthRefreshToken_httpshappyanimal123convexcloud";

const API = {
  refreshSession: makeFunctionReference<"mutation">("auth:refreshSession"),
  signOut: makeFunctionReference<"mutation">("auth:signOut"),
  isAuthenticated: makeFunctionReference<"query">("auth:isAuthenticated"),
};

/**
 * A real Convex client with mocked calls, so it never opens a socket.
 * `watchQuery` (used by the `SessionWatcher` subscription of the Next.js
 * provider) is inert: it reports no result and never updates.
 */
function makeConvexClient() {
  const client = new ConvexReactClient(DEPLOYMENT_URL);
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

/** Make every later write to `localStorage` fail the way a full one does. */
function fillLocalStorage() {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("The quota is full.", "QuotaExceededError");
  });
}

function Token() {
  return <div>{useAuthToken() ?? "signed out"}</div>;
}

describe("a full localStorage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetInMemoryFallbackWarning();
  });

  test("ConvexAuthProvider reads the session that the storage holds", async () => {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, "stored-access-token");
    window.localStorage.setItem(REFRESH_TOKEN_KEY, "stored-refresh-token");
    fillLocalStorage();

    render(
      <ConvexAuthProvider client={makeConvexClient()} api={API}>
        <Token />
      </ConvexAuthProvider>,
    );

    expect(await screen.findByText("stored-access-token")).toBeDefined();
  });

  test("ConvexAuthProvider keeps a new session in memory", async () => {
    fillLocalStorage();
    const actions: ReturnType<typeof useAuthActions>[] = [];
    function Capture() {
      actions.push(useAuthActions());
      return null;
    }

    render(
      <ConvexAuthProvider client={makeConvexClient()} api={API}>
        <Capture />
        <Token />
      </ConvexAuthProvider>,
    );
    await act(async () => {
      await actions[0].setSession({
        accessToken: "new-access-token",
        refreshToken: "new-refresh-token",
        refreshTokenExpiresAt: 0,
        userId: "user-1",
      });
    });

    expect(screen.getByText("new-access-token")).toBeDefined();
  });

  test("ConvexAuthNextjsProvider reads the session that the storage holds", async () => {
    // Under SSR the storage holds only the access token.
    window.localStorage.setItem(ACCESS_TOKEN_KEY, "stored-access-token");
    fillLocalStorage();

    render(
      <ConvexAuthNextjsProvider
        client={makeConvexClient()}
        isAuthenticatedFunctionName="auth:isAuthenticated"
      >
        <Token />
      </ConvexAuthNextjsProvider>,
    );

    expect(await screen.findByText("stored-access-token")).toBeDefined();
  });

  test("ConvexAuthNextjsProvider keeps the server's token in memory", async () => {
    fillLocalStorage();

    render(
      <ConvexAuthNextjsProvider
        client={makeConvexClient()}
        isAuthenticatedFunctionName="auth:isAuthenticated"
        initialToken="server-access-token"
      >
        <Token />
      </ConvexAuthNextjsProvider>,
    );

    expect(await screen.findByText("server-access-token")).toBeDefined();
  });
});
