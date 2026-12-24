/**
 * The factory for an {@link AuthClient} in SSR mode, where an httpOnly cookie
 * holds the refresh token.
 *
 * @module
 */
import { ConvexHttpClient } from "convex/browser";
import type { ConvexReactClient } from "convex/react";
import type { AuthSessionResponse, IsAuthenticatedFn } from "../lib/types.ts";
import type {
  AmbientSignInClient,
  AuthSignInApi,
} from "./ambientSignInClient.ts";
import type { ConvexAuthClient } from "./createAuthClient.ts";
import { AuthClient } from "./sessionManager.ts";
import { defaultStorage, type TokenStorage } from "./storage.ts";

/** @internal */
export type SsrAuthClientOptions = {
  /** The app's `ConvexReactClient`. */
  convex: ConvexReactClient;
  /** A reference to the app's `isAuthenticated` query. */
  isAuthenticatedQuery: IsAuthenticatedFn;
  /**
   * The storage for the access token. Defaults to `localStorage`, or to
   * memory where there is no `localStorage`.
   */
  storage?: TokenStorage;
  /** The namespace for storage keys. Defaults to the deployment URL. */
  storageNamespace?: string;
  /** The route of the auth proxy. Defaults to `/auth/signin`. */
  signInRoute?: string;
  /** The route that refreshes the session. Defaults to `/auth/refresh`. */
  refreshRoute?: string;
  /** The route that signs out. Defaults to `/auth/signout`. */
  signOutRoute?: string;
  /** The access token to store when the client starts. */
  initialAccessToken?: string | null;
  /** The ambient sign-ins to set up. */
  ambientSignIns: ReadonlyArray<AmbientSignInClient>;
  /** Replaces the page URL without navigating. */
  replaceUrl?: (url: string) => void;
};

/**
 * Returns the access-only bundle from a POST to a given refresh or sign-out
 * route.
 *
 * The refresh and sign-out routes have their own handlers instead of going
 * through the auth proxy, because the refresh token they need is in the
 * cookie, not in an argument from the client. Both routes reply with an
 * {@link AuthSessionResponse} on failure too, so this function reads the body
 * for any status. For example, a dead session gets a 401 with `tokens: null`.
 * A response without a JSON body gives `tokens: null`.
 */
async function postAuth(route: string): Promise<AuthSessionResponse> {
  const res = await fetch(route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return (await res
    .json()
    .catch(() => ({ tokens: null }))) as AuthSessionResponse;
}

/** @internal */
export function buildSsrAuthClient(
  options: SsrAuthClientOptions,
): ConvexAuthClient {
  const {
    convex,
    signInRoute = "/auth/signin",
    refreshRoute = "/auth/refresh",
    signOutRoute = "/auth/signout",
  } = options;
  // Sign-in goes to the auth proxy so the minted refresh token can be
  // moved into an httpOnly cookie server-side. The proxy accepts the
  // `ConvexHttpClient` wire format, so a `ConvexHttpClient` aimed at the SSR
  // host can call it. Args and errors keep their Convex encoding. This client
  // skips the deployment URL check because the address is relative.
  // Same-origin fetch sends the auth cookies. The trailing `?path=` puts the endpoint that the client
  // appends into the query string, so `signInRoute` can be a static route
  // instead of a catch-all.
  const proxy = new ConvexHttpClient(`${signInRoute}?path=`, {
    skipConvexDeploymentUrlCheck: true,
    logger: convex.logger,
  });
  // Each call carries the current access token, if there is one, because a
  // sign-in function may use the signed-in user, for example to link an
  // account. `authClient` is assigned after `signInApi` because each one
  // references the other. `signInApi` reads the client's token, and the
  // client passes `signInApi` to its ambient setups. Those setups run inside
  // the constructor, so `withAuth` reads `authClient` only at call time.
  // TODO(erquhart) Untangle `authClient` and `signInApi` with OAuth
  // simplification.
  // eslint-disable-next-line prefer-const -- `withAuth` references it before it is assigned
  let authClient: AuthClient;
  const withAuth = () => {
    const token = authClient.getAccessToken();
    if (token !== null) proxy.setAuth(token);
    else proxy.clearAuth();
    return proxy;
  };
  const signInApi: AuthSignInApi = {
    mutation: (fn, args) => withAuth().mutation(fn, args),
    action: (fn, args) => withAuth().action(fn, args),
  };
  authClient = new AuthClient({
    mode: "ssr",
    convex,
    isAuthenticatedQuery: options.isAuthenticatedQuery,
    signInApi,
    authApi: {
      // The SSR host reads the refresh token from the httpOnly cookie.
      refreshSession: async () => (await postAuth(refreshRoute)).tokens,
      signOut: async () => {
        await postAuth(signOutRoute);
      },
    },
    storage: options.storage ?? defaultStorage(),
    storageNamespace: options.storageNamespace ?? convex.url,
    // The initial access token is the freshest one, because the SSR host may
    // have refreshed the session.
    initialAccessToken: options.initialAccessToken,
    ambientSignIns: {
      signIns: options.ambientSignIns,
      signInApi,
      // Mutations that don't return a sign-in envelope, like the one that
      // starts an OAuth flow, go to the deployment because the proxy refuses
      // them.
      convex: { mutation: (fn, args) => convex.mutation(fn, args) },
      replaceUrl: options.replaceUrl,
    },
  });
  // The cast is safe because the config sets `convex` and
  // `isAuthenticatedQuery` from required options.
  return authClient as ConvexAuthClient;
}
