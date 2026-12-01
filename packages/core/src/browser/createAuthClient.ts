/**
 * The factory for an {@link AuthClient} that keeps the session in the app's
 * own storage.
 *
 * @module
 */
import { ConvexHttpClient } from "convex/browser";
import type { ConvexReactClient } from "convex/react";
import type { ConvexAuthApi, IsAuthenticatedFn } from "../lib/types.ts";
import { oauth } from "../methods/oauth/client.ts";
import type {
  AmbientSignInClient,
  AuthSignInApi,
} from "./ambientSignInClient.ts";
import { AuthClient, type SupportedConvexClient } from "./sessionManager.ts";
import { defaultStorage, type TokenStorage } from "./storage.ts";

/** Options for {@link createAuthClient}. */
export type CreateAuthClientOptions<
  C extends SupportedConvexClient = SupportedConvexClient,
> = {
  /**
   * The app's `ConvexReactClient` or `ConvexClient`. The auth client uses this
   * to call sign-in functions.
   *
   * If it is a `ConvexClient`, the auth client also sets the Convex client's
   * auth when the user signs in, signs out, or switches to another session.
   */
  convex: C;
  /**
   * References to the app's `refreshSession` and `signOut` mutations and its
   * `isAuthenticated` query. Most apps pass `api.auth`.
   */
  api: ConvexAuthApi;
  /**
   * The storage for the session. Defaults to `localStorage`, or to memory
   * where there is no `localStorage`.
   *
   * The memory default signs the user out each time the app closes, so pass
   * a persistent storage where there is no `localStorage`. For example, with
   * Expo:
   *
   * ```ts
   * import * as SecureStore from "expo-secure-store";
   *
   * const secureStorage = {
   *   getItem: SecureStore.getItemAsync,
   *   setItem: SecureStore.setItemAsync,
   *   removeItem: SecureStore.deleteItemAsync,
   * };
   * ```
   */
  storage?: TokenStorage;
  /**
   * The namespace for storage keys. Two clients with the same namespace
   * share a session. Non-alphanumeric characters are ignored. Defaults to
   * the deployment URL.
   */
  storageNamespace?: string;
  /** Log refresh and lifecycle steps to the console. */
  verbose?: boolean;
} & (C extends ConvexReactClient
  ? { url?: never }
  : {
      /**
       * The Convex deployment URL. It is required because a `ConvexClient`
       * has no `url` property.
       */
      url: string;
    });

/**
 * An {@link AuthClient} whose `convex` and `isAuthenticatedQuery` properties
 * are always set.
 */
export type ConvexAuthClient<
  C extends SupportedConvexClient = SupportedConvexClient,
> = AuthClient<C> & {
  readonly convex: C;
  readonly isAuthenticatedQuery: IsAuthenticatedFn;
};

/**
 * Returns an auth client that keeps the session in the app's own storage.
 *
 * ```ts
 * import { createAuthClient } from "@convex-dev/auth/react";
 * import { ConvexReactClient } from "convex/react";
 * import { api } from "../convex/_generated/api";
 *
 * const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL!);
 * const auth = createAuthClient({ convex, api: api.auth });
 * ```
 *
 * The client starts on its first `subscribe` or `init` call. It loads the
 * session from storage once, then follows changes from other tabs until its
 * `dispose` method is called.
 *
 * Without React, pass a `ConvexClient` and the deployment URL:
 *
 * ```ts
 * import { createAuthClient } from "@convex-dev/auth/browser";
 * import { ConvexClient } from "convex/browser";
 * import { api } from "../convex/_generated/api";
 *
 * const url = import.meta.env.VITE_CONVEX_URL!;
 * const convex = new ConvexClient(url);
 * const auth = createAuthClient({ convex, url, api: api.auth });
 * await auth.init();
 * ```
 *
 * With a `ConvexClient`, the auth client sets the Convex client's auth when
 * the user signs in, signs out, or switches to another session. While the
 * server accepts the access token, the auth client also subscribes to the
 * `isAuthenticated` query, and signs out when the server revokes the session.
 */
export function createAuthClient<C extends SupportedConvexClient>(
  options: CreateAuthClientOptions<C>,
): ConvexAuthClient<C> {
  return buildSpaAuthClient(options, [oauth()]);
}

/**
 * Returns an auth client that keeps the session in the app's own storage,
 * with the given ambient sign-ins.
 *
 * @internal
 */
export function buildSpaAuthClient<C extends SupportedConvexClient>(
  options: CreateAuthClientOptions<C>,
  ambientSignIns: ReadonlyArray<AmbientSignInClient>,
): ConvexAuthClient<C> {
  const { api } = options;
  const convex: SupportedConvexClient = options.convex;
  // A `ConvexReactClient` has no `onUpdate` method.
  const isConvexClient = "onUpdate" in convex;
  const url = isConvexClient ? options.url : convex.url;
  if (url === undefined) {
    throw new Error(
      "[convex-auth] createAuthClient needs the url option with a ConvexClient.",
    );
  }
  // Refresh and sign-out use their own HTTP client. The app's websocket client
  // is paused while it waits for a token, so a refresh sent over it would
  // deadlock.
  const httpClient = new ConvexHttpClient(url, {
    logger: isConvexClient ? undefined : convex.logger,
  });
  // Sign-in functions can go through the websocket client because it is not
  // paused before the user signs in.
  const signInApi: AuthSignInApi = {
    mutation: (fn, args) => convex.mutation(fn, args),
    action: (fn, args) => convex.action(fn, args),
  };
  const authClient = new AuthClient<C>({
    mode: "spa",
    convex: options.convex,
    isAuthenticatedQuery: api.isAuthenticated,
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
      convex: { mutation: (fn, args) => convex.mutation(fn, args) },
    },
    verbose: options.verbose,
  });
  // The cast is safe because the config sets `convex` and
  // `isAuthenticatedQuery` from required options.
  return authClient as ConvexAuthClient<C>;
}
