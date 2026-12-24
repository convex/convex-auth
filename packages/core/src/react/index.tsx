/**
 * React bindings for Convex Auth.
 *
 * 1. Create the auth client outside your components with
 *    {@link createAuthClient}.
 * 2. Wrap your app in {@link ConvexAuthProvider} in place of
 *    `ConvexProvider`.
 *
 * The auth client stores the session, refreshes the access token, and signs
 * out.
 *
 * Sign-in methods are deliberately not part of this core: each sign-in method
 * (password, OAuth, passkey, …) ships its own authentication API that returns a
 * {@link TokenBundle}. Hand that bundle to {@link useAuthActions}'s `setSession`
 * which allows the Convex client to authenticate with the backend.
 *
 * @module
 */
"use client";

import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import { type JSX, ReactNode, useContext, useMemo } from "react";
import type { AmbientSignInClient } from "../browser/ambientSignInClient.ts";
import {
  buildSpaAuthClient,
  type ConvexAuthClient,
} from "../browser/createAuthClient.ts";
import type { TokenStorage } from "../browser/storage.ts";
import { oauth } from "../methods/oauth/client.ts";
import type { ConvexAuthApi } from "../lib/types.ts";
import {
  AuthProvider,
  SessionWatcher,
  ConvexAuthActionsContext,
  ConvexAuthTokenContext,
  useAuth,
  useDisposeOnUnmount,
} from "./client.tsx";

export {
  createAuthClient,
  type ConvexAuthClient,
  type CreateAuthClientOptions,
} from "../browser/createAuthClient.ts";
export type { TokenStorage } from "../browser/storage.ts";
export type { ConvexAuthApi, TokenBundle } from "../lib/types.ts";
export type { ConvexAuthActionsContextType } from "./client.tsx";

/**
 * The props of {@link ConvexAuthProvider} when the app passes an auth client.
 *
 * @inline
 */
type AuthClientProps = {
  /**
   * An auth client that {@link createAuthClient} or
   * `createNextjsAuthClient` returns.
   */
  auth: ConvexAuthClient;
  /**
   * The access token that a Server Component read from the session cookie.
   * Pass it only with an auth client that `createNextjsAuthClient` returns.
   * On the first render in the browser, the provider hands the token to the
   * auth client, so the first queries run signed in. The provider ignores
   * later values.
   */
  initialToken?: string | null;
  client?: never;
  api?: never;
  storage?: never;
  storageNamespace?: never;
  ambientSignIns?: never;
  children: ReactNode;
};

/**
 * The props of {@link ConvexAuthProvider} when the provider creates the auth
 * client.
 *
 * @inline
 */
type ConvexClientProps = {
  auth?: never;
  initialToken?: never;
  /** Your [`ConvexReactClient`](https://docs.convex.dev/api/classes/react.ConvexReactClient). */
  client: ConvexReactClient;
  /** The app's `refreshSession` and `signOut` mutation references, and its
   * `isAuthenticated` query reference. The provider subscribes to
   * `isAuthenticated`, so a session revoked server-side signs the client out reactively. */
  api: ConvexAuthApi;
  /**
   * A custom {@link TokenStorage} implementation.
   *
   * If none is supplied, the system defaults to `localStorage` in the browser
   * and in-memory where there is no `localStorage` (SSR).
   *
   * Client runtimes with no `localStorage` like React Native are strongly
   * advised to provide an implementation, because the in-memory default will
   * cause users to get logged out each time the app closes.
   *
   * Here's an example of an implementation for Expo that could be passed in
   * here:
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
   * Namespace for storage keys, which determines whether tokens are shared.
   * Non-alphanumeric characters are ignored. Defaults to the deployment URL.
   */
  storageNamespace?: string;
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
  children: ReactNode;
};

type ConvexAuthProviderProps = AuthClientProps | ConvexClientProps;

/**
 * Replace your `ConvexProvider` with this to enable authentication.
 *
 * Create the auth client once, outside your components, and pass it as the
 * `auth` prop:
 *
 * ```tsx
 * import { ConvexAuthProvider, createAuthClient } from "@convex-dev/auth/react";
 * import { ConvexReactClient } from "convex/react";
 * import { api } from "../convex/_generated/api";
 *
 * const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);
 * const auth = createAuthClient({ convex, api: api.auth });
 *
 * function Root({ children }: { children: React.ReactNode }) {
 *   return <ConvexAuthProvider auth={auth}>{children}</ConvexAuthProvider>;
 * }
 * ```
 *
 * The provider starts the auth client from the `auth` prop. The auth client
 * keeps running when the provider unmounts, so a remounted provider shows the
 * session at once.
 */
export function ConvexAuthProvider(props: AuthClientProps): JSX.Element;
/**
 * Replace your `ConvexProvider` with this to enable authentication.
 *
 * With the `client` and `api` props, the provider creates its own auth client
 * and disposes it when the provider unmounts.
 */
export function ConvexAuthProvider(props: ConvexClientProps): JSX.Element;
export function ConvexAuthProvider(props: ConvexAuthProviderProps) {
  if (props.auth !== undefined && props.client !== undefined) {
    throw new Error(
      "[convex-auth] Pass ConvexAuthProvider either the auth prop or the " +
        "client and api props, not both.",
    );
  }
  const authClient = useMemo(() => {
    if (props.auth !== undefined) return props.auth;
    if (props.client === undefined) {
      throw new Error(
        "[convex-auth] ConvexAuthProvider needs an auth client. Create one " +
          "with createAuthClient and pass it as the auth prop.",
      );
    }
    return buildSpaAuthClient(
      {
        convex: props.client,
        api: props.api,
        storage: props.storage,
        storageNamespace: props.storageNamespace,
      },
      props.ambientSignIns ?? [oauth()],
    );
    // The identities of the `auth` and `client` props are what matter. The
    // other props are read once at construction and are not expected to
    // change.
  }, [props.auth, props.client]);
  useDisposeOnUnmount(props.auth === undefined ? authClient : null);
  if (props.initialToken !== undefined) {
    // This call runs during render instead of in an effect, because queries
    // can subscribe before effects run. The auth client ignores the token if
    // it runs on a server or has already started.
    authClient.setInitialAccessToken(props.initialToken);
  }

  return (
    <AuthProvider authClient={authClient}>
      <ConvexProviderWithAuth client={authClient.convex} useAuth={useAuth}>
        <SessionWatcher isAuthenticated={authClient.isAuthenticatedQuery} />
        {props.children}
      </ConvexProviderWithAuth>
    </AuthProvider>
  );
}

/**
 * Access the auth actions:
 *
 * ```ts
 * const { setSession, signOut } = useAuthActions();
 * ```
 *
 * - `setSession` adopts a {@link TokenBundle} produced by the sign-in of a
 *   method.
 * - `signOut` revokes and clears the session.
 */
export function useAuthActions() {
  const actions = useContext(ConvexAuthActionsContext);
  if (actions === undefined) {
    throw new Error(
      "useAuthActions must be used within a <ConvexAuthProvider>.",
    );
  }
  return actions;
}

/**
 * The current access token (a JWT), or null when signed out.
 *
 * Use it to authenticate requests to your Convex HTTP actions
 * (`Authorization: Bearer <token>`). Treat it as an ID token — do not send it
 * to other servers.
 */
export function useAuthToken() {
  return useContext(ConvexAuthTokenContext);
}
