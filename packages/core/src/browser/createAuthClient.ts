/**
 * The factory for an {@link AuthClient} in SPA mode, where the client holds
 * the refresh token.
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

/** @internal */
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
  // Refresh and sign-out use their own HTTP client. The websocket client
  // pauses while it waits for a token, so a refresh sent over it would
  // deadlock.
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
