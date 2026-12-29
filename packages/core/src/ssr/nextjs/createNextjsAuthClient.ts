import type { ConvexReactClient } from "convex/react";
import type { AmbientSignInClient } from "../../browser/ambientSignInClient.ts";
import type { ConvexAuthClient } from "../../browser/createAuthClient.ts";
import { buildSsrAuthClient } from "../../browser/ssrAuthClient.ts";
import type { TokenStorage } from "../../browser/storage.ts";
import type { ConvexAuthApi } from "../../lib/types.ts";
import { oauth } from "../../methods/oauth/client.ts";

/** Options for {@link createNextjsAuthClient}. */
export type CreateNextjsAuthClientOptions = {
  /** The app's `ConvexReactClient`. */
  convex: ConvexReactClient;
  /**
   * An object with a reference to the app's `isAuthenticated` query. Most apps
   * pass `api.auth`.
   */
  api: Pick<ConvexAuthApi, "isAuthenticated">;
  /**
   * The storage for the access token. Defaults to `localStorage`, or to
   * memory where there is no `localStorage`.
   */
  storage?: TokenStorage;
  /**
   * The namespace for storage keys. Two clients with the same namespace
   * share a session. Non-alphanumeric characters are ignored. Defaults to
   * the deployment URL.
   */
  storageNamespace?: string;
  /** The route that runs sign-in functions. Defaults to `/auth/signin`. */
  signInRoute?: string;
  /** The route that refreshes the session. Defaults to `/auth/refresh`. */
  refreshRoute?: string;
  /** The route that signs out. Defaults to `/auth/signout`. */
  signOutRoute?: string;
};

/**
 * Returns an auth client for a Next.js app. Pass the auth client as the `auth`
 * prop of `ConvexAuthProvider`.
 *
 * The client uses the app's auth routes to sign in, refresh the session, and
 * sign out. Those routes keep the refresh token in an httpOnly cookie.
 *
 * Create the auth client once, outside your components:
 *
 * ```tsx
 * "use client";
 * import { ConvexAuthProvider } from "@convex-dev/auth/react";
 * import { createNextjsAuthClient } from "@convex-dev/auth/ssr/nextjs/client";
 * import { ConvexReactClient } from "convex/react";
 * import type { ReactNode } from "react";
 * import { api } from "@/convex/_generated/api";
 *
 * const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
 * const auth = createNextjsAuthClient({ convex, api: api.auth });
 *
 * export function ConvexClientProvider({
 *   initialToken,
 *   children,
 * }: {
 *   initialToken: string | null;
 *   children: ReactNode;
 * }) {
 *   return (
 *     <ConvexAuthProvider auth={auth} initialToken={initialToken}>
 *       {children}
 *     </ConvexAuthProvider>
 *   );
 * }
 * ```
 *
 * In a Server Component, read the access token with
 * `convexAuthNextjsAccessToken`. Pass the token as the `initialToken` prop so
 * that the app's first queries run signed in.
 */
export function createNextjsAuthClient(
  options: CreateNextjsAuthClientOptions,
): ConvexAuthClient {
  return buildNextjsAuthClient(options, [oauth()]);
}

/** @internal */
export function buildNextjsAuthClient(
  options: CreateNextjsAuthClientOptions,
  ambientSignIns: ReadonlyArray<AmbientSignInClient>,
): ConvexAuthClient {
  return buildSsrAuthClient({
    convex: options.convex,
    isAuthenticatedQuery: options.api.isAuthenticated,
    storage: options.storage,
    storageNamespace: options.storageNamespace,
    signInRoute: options.signInRoute,
    refreshRoute: options.refreshRoute,
    signOutRoute: options.signOutRoute,
    ambientSignIns,
    replaceUrl: replaceNextjsUrl,
  });
}

/**
 * Replaces the page URL in the browser and in Next's router. If only the
 * browser's URL changes, the router writes the old URL back on its next
 * update.
 */
function replaceNextjsUrl(url: string): void {
  window.history.replaceState(window.history.state, "", url);
  // Next patches `replaceState` to update its router. The patch skips calls
  // that pass Next's own history state, so this call passes null. On the first
  // mount, Next installs the patch after this function runs, so this call
  // waits for the next tick.
  setTimeout(() => {
    window.history.replaceState(null, "", window.location.href);
  });
}
