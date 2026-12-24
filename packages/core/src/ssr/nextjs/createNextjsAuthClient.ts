/**
 * The factories for an auth client on Next.js, where an httpOnly cookie holds
 * the refresh token.
 *
 * @module
 */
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
   * A reference to the app's `isAuthenticated` query. Most apps pass
   * `api.auth`.
   */
  api: Pick<ConvexAuthApi, "isAuthenticated">;
  /**
   * The storage for the access token. Defaults to `localStorage`, or to
   * memory where there is no `localStorage`. The refresh token stays in the
   * httpOnly cookie.
   */
  storage?: TokenStorage;
  /**
   * The namespace for storage keys. Two clients with the same namespace
   * share a session. Non-alphanumeric characters are ignored. Defaults to
   * the deployment URL.
   */
  storageNamespace?: string;
  /**
   * The route of the auth proxy, which runs the sign-in functions of the
   * sign-in methods. Defaults to `/auth/signin`.
   */
  signInRoute?: string;
  /** The route that refreshes the session. Defaults to `/auth/refresh`. */
  refreshRoute?: string;
  /** The route that signs out. Defaults to `/auth/signout`. */
  signOutRoute?: string;
};

/**
 * Returns an auth client for the `auth` prop of `ConvexAuthProvider` in a
 * Next.js app.
 *
 * The client refreshes the session and signs out through the app's auth
 * routes, which keep the refresh token in an httpOnly cookie.
 *
 * Create the auth client once, outside your components, in the file of the
 * Client Component that renders `ConvexAuthProvider`:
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
 * `convexAuthNextjsAccessToken` and pass it as the `initialToken` prop, so
 * the app's first queries run signed in.
 *
 * The client starts when `ConvexAuthProvider` mounts in the browser.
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
 * Replaces the page URL in a way that Next's router keeps.
 *
 * Next's router keeps its own copy of the URL and writes it back on its next
 * update. Next patches `replaceState` to update the router, but the patch
 * skips calls that carry Next's history state. On first mount, Next also
 * installs the patch after this code runs. So this function replaces the URL
 * right away, then calls `replaceState` again with null state on the next
 * tick.
 */
function replaceNextjsUrl(url: string): void {
  window.history.replaceState(window.history.state, "", url);
  setTimeout(() => {
    window.history.replaceState(null, "", window.location.href);
  });
}
