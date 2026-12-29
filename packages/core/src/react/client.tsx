"use client";

import { useConvexAuth, useQuery_experimental } from "convex/react";
import {
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import type { AuthSignInApi } from "../browser/ambientSignInClient.ts";
import {
  INITIAL_AUTH_STATE,
  sessionIdOf,
  type AuthClient,
} from "../browser/sessionManager.ts";
import type {
  IsAuthenticatedFn,
  SlimTokenBundle,
  TokenBundle,
} from "../lib/types.ts";

export type { AuthSignInApi };

/**
 * Returns the {@link AuthClient} of the surrounding auth provider. Throws when
 * used outside an auth provider.
 */
export function useAuthClient(): AuthClient {
  const authClient = useContext(AuthClientContext);
  if (authClient === undefined) {
    throw new Error(
      "Convex Auth hooks must be used within a <ConvexAuthProvider> (or, " +
        "under Next.js, a <ConvexAuthNextjsProvider>).",
    );
  }
  return authClient;
}

// React calls this during SSR and initial hydration — before `init()` has read
// storage — so it always reports the loading state. It lives here rather than
// on the core client because server rendering is a React-specific concern.
const getServerSnapshot = () => INITIAL_AUTH_STATE;

/** The value exposed by {@link useAuthActions}. */
export type ConvexAuthActionsContextType = {
  /**
   * Initialize or refresh a session.
   *
   * A SPA client will receive a full {@link TokenBundle} so it can access the
   * refresh token for direct session refreshing. An SSR client will receive a
   * {@link SlimTokenBundle} which doesn't include the refresh token (that
   * value is in an httpOnly cookie, not reachable by client JS code).
   */
  setSession: (session: TokenBundle | SlimTokenBundle) => Promise<void>;
  /** Sign out: revoke the session on the server and clear it locally. */
  signOut: () => Promise<void>;
};

export const ConvexAuthActionsContext = createContext<
  ConvexAuthActionsContextType | undefined
>(undefined);

/**
 * The {@link AuthClient} of the auth provider. Read it with
 * {@link useAuthClient}.
 */
export const AuthClientContext = createContext<AuthClient | undefined>(
  undefined,
);

/** The current access token (a JWT), or null when signed out. */
export const ConvexAuthTokenContext = createContext<string | null>(null);

/**
 * The auth state consumed by Convex's `ConvexProviderWithAuth`. Provided by
 * {@link AuthProvider} and read by the module-level {@link useAuth}.
 */
const ConvexAuthInternalContext = createContext<
  | {
      isLoading: boolean;
      isAuthenticated: boolean;
      fetchAccessToken: (args: {
        forceRefreshToken: boolean;
      }) => Promise<string | null>;
    }
  | undefined
>(undefined);

/**
 * The `useAuth` hook passed to `ConvexProviderWithAuth`. It is a stable
 * module-level function (Convex re-runs the auth handshake if this identity
 * changes) that just reads the context {@link AuthProvider} populates.
 */
export function useAuth() {
  const auth = useContext(ConvexAuthInternalContext);
  if (auth === undefined) {
    throw new Error("useAuth must be used within a <ConvexAuthProvider>.");
  }
  return auth;
}

/**
 * Watches the app's `isAuthenticated` query and signs the client out when its
 * session is revoked server-side.
 *
 * The subscription (only active once the client itself authenticates) makes
 * revocation reactive: when a session is deleted, the query re-runs, the
 * result flips to `false`, and the local session is cleared without waiting
 * for the access token to expire.
 *
 * Upon `false`, it triggers a full `signOut`. In addition to clearing client
 * signed-in state, under SSR it clears the cookies holding the dead tokens.
 * On an already-revoked session the Convex `signOut` call is a no-op.
 *
 * Subscribes via `useQuery_experimental` rather than `useQuery` so a query
 * error is returned as `{ status: "error", error }` and logged instead of
 * throwing during render and taking down the tree above route-level error
 * boundaries. Meant to be rendered inside `ConvexProviderWithAuth` by both
 * the SPA and the Next.js providers.
 */
export function SessionWatcher({
  isAuthenticated,
}: {
  isAuthenticated: IsAuthenticatedFn;
}) {
  const authClient = useContext(AuthClientContext);
  if (authClient === undefined) {
    throw new Error("SessionWatcher must be rendered under AuthProvider.");
  }
  const { isAuthenticated: isClientAuthenticated } = useConvexAuth();
  const result = useQuery_experimental({
    query: isAuthenticated,
    args: isClientAuthenticated ? {} : "skip",
  });
  const revoked = result.status === "success" && result.data === false;
  useEffect(() => {
    if (revoked) void authClient.signOut();
  }, [revoked, authClient]);
  const error = result.status === "error" ? result.error : undefined;
  useEffect(() => {
    if (error) {
      console.error("[convex-auth] The isAuthenticated query failed:", error);
    }
  }, [error]);
  return null;
}

/**
 * Disposes the auth client that the calling provider created, when the
 * provider unmounts. Pass `null` for a client that the app created, because
 * the app owns its lifecycle.
 */
export function useDisposeOnUnmount(authClient: AuthClient | null): void {
  useEffect(() => {
    if (authClient === null) return;
    // StrictMode (dev) runs this cleanup and then mounts again with the same
    // client. On that mount, AuthProvider subscribes again, and subscribing
    // attaches the cross-tab listener again.
    return () => authClient.dispose();
  }, [authClient]);
}

/**
 * Binds an {@link AuthClient} to React and provides the auth, actions, and
 * token contexts. Rendered by `ConvexAuthProvider` around
 * `ConvexProviderWithAuth`.
 *
 * Subscribing starts the client. The provider never disposes the client,
 * because the code that created the client owns its lifecycle.
 */
export function AuthProvider({
  authClient,
  children,
}: {
  authClient: AuthClient;
  children: ReactNode;
}) {
  const state = useSyncExternalStore(
    authClient.subscribe,
    authClient.getSnapshot,
    getServerSnapshot,
  );

  // A new session gets a new function, because ConvexProviderWithAuth sets
  // the auth of the Convex client again only when this function or
  // isAuthenticated changes. A refresh keeps the session, so it keeps the
  // function.
  const sessionId = state.token === null ? null : sessionIdOf(state.token);
  const fetchAccessToken = useCallback(
    (args: { forceRefreshToken: boolean }) => authClient.fetchAccessToken(args),
    [authClient, sessionId],
  );

  const authState = useMemo(
    () => ({
      isLoading: state.isLoading,
      isAuthenticated: state.isAuthenticated,
      fetchAccessToken,
    }),
    [state.isLoading, state.isAuthenticated, fetchAccessToken],
  );

  const actions = useMemo<ConvexAuthActionsContextType>(
    () => ({
      setSession: authClient.setSession,
      signOut: authClient.signOut,
    }),
    [authClient],
  );

  return (
    <AuthClientContext.Provider value={authClient}>
      <ConvexAuthInternalContext.Provider value={authState}>
        <ConvexAuthActionsContext.Provider value={actions}>
          <ConvexAuthTokenContext.Provider value={state.token}>
            {children}
          </ConvexAuthTokenContext.Provider>
        </ConvexAuthActionsContext.Provider>
      </ConvexAuthInternalContext.Provider>
    </AuthClientContext.Provider>
  );
}
