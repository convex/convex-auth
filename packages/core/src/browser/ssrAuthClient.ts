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
  convex: ConvexReactClient;
  isAuthenticatedQuery: IsAuthenticatedFn;
  storage?: TokenStorage;
  storageNamespace?: string;
  signInRoute?: string;
  refreshRoute?: string;
  signOutRoute?: string;
  initialAccessToken?: string | null;
  ambientSignIns: ReadonlyArray<AmbientSignInClient>;
  replaceUrl?: (url: string) => void;
};

/**
 * POST to the refresh or sign-out route and read back the access-only bundle.
 *
 * These two have their own handlers rather than going through the auth proxy,
 * because the refresh token they need is in the cookie rather than in any
 * argument the client could pass. Both reply with an
 * {@link AuthSessionResponse} on failure as on success (a dead session is a 401
 * carrying `tokens: null`), so the body is parsed regardless of status. Anything
 * without a JSON body degrades to `tokens: null`.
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
  // moved into an httpOnly cookie server-side. The proxy speaks the
  // `ConvexHttpClient` wire format, so this is a real Convex client pointed at
  // the SSR host: no bespoke request shape, and args and errors keep their
  // encoding. The address is relative, hence skipping the URL check, and
  // same-origin fetch sends the auth cookies automatically. The trailing
  // `?path=` puts the endpoint the client appends into the query string, so
  // `signInRoute` can be a static route rather than a catch-all.
  const proxy = new ConvexHttpClient(`${signInRoute}?path=`, {
    skipConvexDeploymentUrlCheck: true,
    logger: convex.logger,
  });
  // Attach the current access token per call: a sign-in typically runs
  // unauthenticated, but a function may want the existing identity (e.g. to
  // link an account to the signed-in user). `signInApi` and `authClient`
  // reference each other, so `authClient` is assigned last.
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
      // The refresh token is read from the httpOnly cookie when it reaches the SSR host.
      refreshSession: async () => (await postAuth(refreshRoute)).tokens,
      signOut: async () => {
        await postAuth(signOutRoute);
      },
    },
    storage: options.storage ?? defaultStorage(),
    storageNamespace: options.storageNamespace ?? convex.url,
    initialAccessToken: options.initialAccessToken,
    ambientSignIns: {
      signIns: options.ambientSignIns,
      signInApi,
      // The auth proxy refuses mutations that don't return a sign-in result,
      // so those mutations go to the deployment.
      convex: { mutation: (fn, args) => convex.mutation(fn, args) },
      replaceUrl: options.replaceUrl,
    },
  });
  // The cast is safe because the config sets `convex` and
  // `isAuthenticatedQuery` from required options.
  return authClient as ConvexAuthClient;
}
