/**
 * The factory for an {@link AuthClient} that keeps the session in the app's
 * own storage.
 *
 * @module
 */
import { ConvexHttpClient } from "convex/browser";
import type { ConvexReactClient } from "convex/react";
import type { ConvexAuthApi } from "../lib/types.ts";
import type {
  AmbientSignInClient,
  AuthSignInApi,
} from "./ambientSignInClient.ts";
import { AuthClient } from "./sessionManager.ts";
import { defaultStorage, type TokenStorage } from "./storage.ts";

/**
 * Returns an auth client that keeps the session in the app's own storage,
 * with the given ambient sign-ins.
 *
 * @internal
 */
export function buildSpaAuthClient(
  options: {
    convex: ConvexReactClient;
    api: ConvexAuthApi;
    storage?: TokenStorage;
    storageNamespace?: string;
  },
  ambientSignIns: ReadonlyArray<AmbientSignInClient>,
): AuthClient {
  const { api, convex } = options;
  const url = convex.url;
  // Refresh and sign-out go over a *separate* HTTP client, not the websocket
  // `convex` client. A refresh happens while `convex` is paused waiting for a
  // token, so calling it through `convex` would deadlock on the very handshake
  // the refresh is meant to satisfy.
  const httpClient = new ConvexHttpClient(url, { logger: convex.logger });
  // Sign-in functions can go through the websocket client because it is not
  // paused before the user signs in.
  const signInApi: AuthSignInApi = {
    mutation: (fn, args) => convex.mutation(fn, args),
    action: (fn, args) => convex.action(fn, args),
  };
  const authClient = new AuthClient({
    mode: "spa",
    signInApi,
    authApi: {
      refreshSession: (refreshToken) =>
        httpClient.mutation(api.refreshSession, { refreshToken }),
      signOut: async (refreshToken) => {
        await httpClient.mutation(api.signOut, { refreshToken });
      },
    },
    storage: options.storage ?? defaultStorage(),
    storageNamespace: options.storageNamespace ?? url,
    ambientSignIns: {
      signIns: ambientSignIns,
      signInApi,
      // Mutations that mint no session use the same websocket client.
      convex: { mutation: (fn, args) => convex.mutation(fn, args) },
    },
  });
  return authClient;
}
