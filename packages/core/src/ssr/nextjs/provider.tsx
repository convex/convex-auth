/**
 * Client bindings for Convex Auth on Next.js (App Router). This module is not
 * an entry point: the `ConvexAuthNextjsServerProvider` of
 * `@convex-dev/auth/ssr/nextjs` renders its provider, and Client Components
 * import the hooks from `@convex-dev/auth/react`.
 *
 * When running under SSR, authentication is performed for two parties:
 *
 *  1. The Convex client (for all of the reactive/transactional client-side
 *     goodness)
 *  2. The browser itself (for authenticated requests to the SSR host)
 *
 * Under SSR the refresh token lives only in a server-only httpOnly cookie, so
 * client JS can only read the access token. {@link ConvexAuthNextjsProvider}
 * configures the core {@link AuthClient} in that mode: it refreshes and signs
 * out by POSTing to the SSR host's auth routes (which read the cookie) rather
 * than talking to Convex directly.
 *
 * Sign-in likewise runs on the server, but methods need no SSR-specific hook
 * for it. {@link ConvexAuthNextjsProvider} supplies an {@link AuthSignInApi} backed
 * by a `ConvexHttpClient` aimed at the SSR host's auth proxy, so the
 * normal client hook of a method works unchanged: the proxy mints the session, stashes the
 * refresh token in the cookie, and returns an access-only
 * {@link SlimTokenBundle} for the client to authenticate to Convex with.
 *
 * @module
 */
"use client";

import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { ReactNode, useMemo } from "react";
import type { AmbientSignInClient } from "../../browser/ambientSignInClient.ts";
import type { TokenStorage } from "../../browser/storage.ts";
import type { IsAuthenticatedFn } from "../../lib/types.ts";
import { oauth } from "../../methods/oauth/client.ts";
import {
  AuthProvider,
  SessionWatcher,
  useAuth,
  useDisposeOnUnmount,
} from "../../react/client.tsx";
import { buildNextjsAuthClient } from "./createNextjsAuthClient.ts";

/**
 * Wrap your app in this (in a Client Component, typically rendered by the
 * server-side `ConvexAuthNextjsServerProvider`) to enable authentication under
 * SSR.
 *
 * It holds the {@link ConvexReactClient} and wraps it with {@link
 * ConvexProviderWithAuth} so it is properly configured for the SSR auth
 * environment.
 */
export function ConvexAuthNextjsProvider({
  client,
  convexUrl,
  initialToken = null,
  refreshRoute,
  signOutRoute,
  signInRoute,
  storage,
  ambientSignIns,
  isAuthenticatedFunctionName,
  children,
}: {
  /** An existing `ConvexReactClient`. If omitted, one is created from
   * `convexUrl` (or `NEXT_PUBLIC_CONVEX_URL`). */
  client?: ConvexReactClient;
  /** The Convex deployment URL. Defaults to `NEXT_PUBLIC_CONVEX_URL`. */
  convexUrl?: string;
  /** The access token from SSR host, if available, so the Convex client
   * hydrates ready to authenticate. */
  initialToken?: string | null;
  /** Route that refreshes the access token from the httpOnly cookie. */
  refreshRoute?: string;
  /** Route that revokes the session and clears cookies. */
  signOutRoute?: string;
  /** Route the auth proxy is mounted at, i.e. the single route file exporting
   * `auth.convexProxyHandler`. The sign-in calls of the methods go here. */
  signInRoute?: string;
  /** A custom {@link TokenStorage}. Defaults to `localStorage` in the browser.
   * Under SSR, it only stores the access token. */
  storage?: TokenStorage;
  /**
   * Advanced. Ambient sign-ins run initialization for sign-in methods that can
   * take action outside of a user activated sign in flow, such as reading an
   * oauth code from a url query param.
   *
   * Setting this replaces the default (`[oauth()]`) entirely rather than adding
   * to it. Pass `[]` to register nothing, or include `oauth()` (from
   * `@convex-dev/auth/methods/oauth/react`) yourself to keep it alongside
   * other sign-ins. Read once when the client is created and not expected to
   * change.
   */
  ambientSignIns?: AmbientSignInClient[];
  /**
   * The name of the app's `isAuthenticated` query (the server provider passes
   * `getFunctionName(config.isAuthenticated)`; a reference itself does not survive
   * the server→client boundary). The provider subscribes to it, so a session
   * revoked server-side signs the browser out reactively.
   */
  isAuthenticatedFunctionName: string;
  children: ReactNode;
}) {
  const authClient = useMemo(
    () =>
      buildNextjsAuthClient(
        {
          convex:
            client ??
            new ConvexReactClient(
              convexUrl ?? process.env.NEXT_PUBLIC_CONVEX_URL!,
            ),
          api: {
            isAuthenticated: makeFunctionReference(
              isAuthenticatedFunctionName,
            ) as IsAuthenticatedFn,
          },
          storage,
          signInRoute,
          refreshRoute,
          signOutRoute,
        },
        ambientSignIns ?? [oauth()],
      ),
    // `client`/`convexUrl` identity is what matters; other props are read once.
    [client, convexUrl],
  );
  useDisposeOnUnmount(authClient);
  // This call runs during render instead of in an effect, because queries can
  // subscribe before effects run. The auth client ignores the token if it runs
  // on a server or has already started.
  authClient.setInitialAccessToken(initialToken);

  return (
    <AuthProvider authClient={authClient}>
      <ConvexProviderWithAuth client={authClient.convex} useAuth={useAuth}>
        <SessionWatcher isAuthenticated={authClient.isAuthenticatedQuery} />
        {children}
      </ConvexProviderWithAuth>
    </AuthProvider>
  );
}
