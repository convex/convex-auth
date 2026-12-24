/**
 * The factory for an auth client on Next.js, where an httpOnly cookie holds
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

/** @internal */
export function buildNextjsAuthClient(
  options: {
    convex: ConvexReactClient;
    api: Pick<ConvexAuthApi, "isAuthenticated">;
    storage?: TokenStorage;
    storageNamespace?: string;
    signInRoute?: string;
    refreshRoute?: string;
    signOutRoute?: string;
    initialAccessToken?: string | null;
  },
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
    initialAccessToken: options.initialAccessToken,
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
