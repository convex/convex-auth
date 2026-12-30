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
