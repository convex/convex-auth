import type { ConvexReactClient } from "convex/react";
import type {
  IsAuthenticatedFn,
  RefreshResult,
  SlimTokenBundle,
  TokenBundle,
} from "../lib/types.ts";
import { KeyedStore, type SignInValuesReader } from "./keyedStore.ts";
import { runWithMutex } from "./mutex.ts";
import type {
  AmbientSignInClient,
  AuthSignInApi,
  ConvexMutationApi,
} from "./ambientSignInClient.ts";
import { retryOnNetworkError } from "./retry.ts";
import {
  JWT_STORAGE_KEY,
  NamespacedStorage,
  REFRESH_TOKEN_STORAGE_KEY,
  TokenStorage,
} from "./storage.ts";

/**
 * The refresh and sign-out API for a **SPA** client, where JS holds the
 * refresh token directly.
 *
 * Refreshing resolves to a {@link RefreshResult}: `rotated` carries the next
 * refresh token to persist, and `noSession` means the session is gone.
 */
export interface SpaAuthApi {
  refreshSession: (refreshToken: string) => Promise<RefreshResult>;
  signOut: (refreshToken: string) => Promise<void>;
}

/**
 * The refresh and sign-out API for an **SSR** client, where the refresh token
 * lives in an httpOnly cookie that JS can't read.
 *
 * Refreshing goes through an HTTP request to the SSR host, which carries the
 * refresh token in the cookie and replies with a {@link SlimTokenBundle}
 * containing a new access token, or `null` when the session is gone.
 */
export interface SsrAuthApi {
  refreshSession: () => Promise<SlimTokenBundle | null>;
  signOut: () => Promise<void>;
}

/** Config common to both session models. */
interface AuthClientConfigBase {
  /**
   * The app's Convex client.
   *
   * @internal
   */
  convex?: ConvexReactClient;
  /**
   * A reference to the app's `isAuthenticated` query. Subscribing to the
   * query signs the client out when the server revokes the session.
   *
   * @internal
   */
  isAuthenticatedQuery?: IsAuthenticatedFn;
  /**
   * The API for calling the sign-in functions of the sign-in methods.
   * Defaults to `ambientSignIns.signInApi`. Pass it when the config has no
   * `ambientSignIns` option. If both are undefined, every call through
   * {@link AuthClient.signInApi} throws.
   */
  signInApi?: AuthSignInApi;
  /** Where tokens are persisted. */
  storage: TokenStorage;
  /** Namespace for storage keys; typically the deployment URL. */
  storageNamespace: string;
  /**
   * An access token to store when the client starts, typically provided by an
   * SSR host. It replaces a persisted access token. See also
   * {@link AuthClient.setInitialAccessToken}.
   */
  initialAccessToken?: string | null;
  /**
   * Ambient sign-ins to set up while the client is constructed, along with
   * the clients handed to each setup. See {@link AmbientSignInClient}.
   */
  ambientSignIns?: {
    signIns: ReadonlyArray<AmbientSignInClient>;
    signInApi: AuthSignInApi;
    convex: ConvexMutationApi;
    /**
     * Replaces the page URL without navigating. Defaults to
     * `history.replaceState` with the current history state.
     */
    replaceUrl?: (url: string) => void;
  };
  /** Log refresh/lifecycle steps to the console. */
  verbose?: boolean;
}

/**
 * Configuration for the {@link AuthClient}, discriminated by session `mode`.
 *
 * The mode determines who holds the refresh token, and therefore the shape of
 * the auth API the client drives:
 *  - `"spa"`: JS holds the refresh token; the client passes it to a
 *    {@link SpaAuthApi}.
 *  - `"ssr"`: the refresh token is in an httpOnly cookie; a {@link SsrAuthApi}
 *    is called without one and reads the cookie server-side.
 */
export type AuthClientConfig =
  | (AuthClientConfigBase & { mode: "spa"; authApi: SpaAuthApi })
  | (AuthClientConfigBase & { mode: "ssr"; authApi: SsrAuthApi });

/** Auth state that can be subscribed to via {@link AuthClient.subscribe} */
export interface AuthState {
  isLoading: boolean;
  isAuthenticated: boolean;
  token: string | null;
}

type Listener = () => void;

/** The state a fresh client reports until it has loaded the persisted
 * session. Exported so framework bindings can use it as their pre-hydration
 * snapshot. */
export const INITIAL_AUTH_STATE: AuthState = Object.freeze({
  isLoading: true,
  isAuthenticated: false,
  token: null,
});

/**
 * Whether a session carries the refresh token, i.e. is a full
 * {@link TokenBundle} rather than an access-only {@link SlimTokenBundle}.
 *
 * A type predicate rather than an inline check so callers can both branch on it
 * and narrow with it: TypeScript won't narrow a union through a plain boolean
 * held in a variable, and narrowing here is what keeps a cast out of the one
 * path that decides whether a refresh token gets persisted.
 */
function hasRefreshToken(
  session: TokenBundle | SlimTokenBundle,
): session is TokenBundle {
  return "refreshToken" in session;
}

/**
 * A refresh outcome in the terms this client persists it, normalized across the
 * two session models:
 *
 *  - `rotated`: a session to store whole. A full {@link TokenBundle} under SPA or
 *    an access-only {@link SlimTokenBundle} under SSR where the host moved the
 *    refresh token into the cookie.
 *  - `noSession`: the session is gone; clear it.
 */
type RefreshOutcome =
  | { kind: "rotated"; session: TokenBundle | SlimTokenBundle }
  | { kind: "noSession" };

/**
 * Returns the global `window` object when it supports DOM event listeners,
 * otherwise `null`.
 *
 * It will be `null` on platforms like React Native.
 */
function domEventTarget(): Pick<
  Window,
  "addEventListener" | "removeEventListener"
> | null {
  if (typeof window === "undefined") return null;
  if (
    typeof window.addEventListener !== "function" ||
    typeof window.removeEventListener !== "function"
  ) {
    return null;
  }
  return window;
}

/**
 * Replaces the page URL and keeps the current history state, because routers
 * like React Router store their own state there.
 */
function replaceUrlKeepingState(url: string): void {
  window.history.replaceState(window.history.state, "", url);
}

/**
 * Returns the configured sign-in API, or `ambientSignIns.signInApi` when there
 * is none. If both are undefined, every call to the returned API throws.
 */
function signInApiFor(config: AuthClientConfig): AuthSignInApi {
  const configured = config.signInApi ?? config.ambientSignIns?.signInApi;
  if (configured !== undefined) return configured;
  const missing = (): never => {
    throw new Error(
      "[convex-auth] This auth client can't call sign-in functions because " +
        "its config has no signInApi option.",
    );
  };
  return { mutation: missing, action: missing };
}

/**
 * Returns the session id of an access token. The token's `sub` claim holds the
 * session id. Returns `""` when the token has no readable `sub` claim.
 *
 * It decodes the token without a check of its signature, because Convex
 * checks the signature. The id only tells one session from another.
 */
export function sessionIdOf(accessToken: string): string {
  try {
    const payload = accessToken.split(".")[1] ?? "";
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const { sub } = JSON.parse(atob(padded)) as { sub?: unknown };
    return typeof sub === "string" ? sub : "";
  } catch {
    return "";
  }
}

/**
 * Framework-agnostic owner of the auth session on the client.
 *
 * It persists the {@link TokenBundle} from a sign-in, hands out the access
 * token via {@link AuthClient.fetchAccessToken} (refreshing under a cross-tab
 * lock when forced), keeps in sync across tabs, and exposes a
 * subscribe/snapshot API so any UI framework can render its state. It
 * establishes sessions from the authentication results of the sign-in methods.
 * Methods authenticate and sign-in users and call {@link AuthClient.setSession} with
 * a token bundle.
 */
export class AuthClient {
  /** Refresh the session, resolving to one of the {@link RefreshOutcome} arms. */
  readonly #refresh: () => Promise<RefreshOutcome>;
  /** Revoke the session on the server. */
  readonly #signOutInternal: () => Promise<void>;
  readonly #storage: NamespacedStorage;
  readonly #verbose: boolean;
  readonly #lockKey: string;
  #initialAccessToken: string | null;
  /**
   * Which side owns the refresh token: this client (SPA) or an httpOnly cookie
   * (SSR). Enforced in {@link AuthClient.#storeFullTokenResult}.
   */
  readonly #mode: "spa" | "ssr";

  #accessToken: string | null = null;
  /**
   * If the client code is running in SSR mode, this value will always be
   * `null`.
   */
  #refreshToken: string | null = null;
  #isLoading = true;
  #pendingSignIns = 0;
  /** The session load, or null before the client starts. */
  #firstLoad: Promise<void> | null = null;
  /**
   * Counts changes to the tokens in memory, so a load or a second read can
   * tell when a change happened during its storage read.
   */
  #tokenVersion = 0;
  /**
   * Counts token writes in progress. A write sets the tokens in memory before
   * it writes them to storage, so storage is older than memory until the write
   * ends.
   */
  #pendingWrites = 0;

  #snapshot: AuthState = INITIAL_AUTH_STATE;
  readonly #listeners = new Set<Listener>();
  #storageListener: ((event: StorageEvent) => void) | null = null;

  constructor(config: AuthClientConfig) {
    this.convex = config.convex;
    this.isAuthenticatedQuery = config.isAuthenticatedQuery;
    this.signInApi = signInApiFor(config);
    this.#storage = new NamespacedStorage(
      config.storage,
      config.storageNamespace,
    );
    this.#verbose = config.verbose ?? false;
    this.#lockKey = this.#storage.key(REFRESH_TOKEN_STORAGE_KEY);
    this.#initialAccessToken = config.initialAccessToken ?? null;
    this.#mode = config.mode;

    // Bind the mode-specific refresh/sign-out behavior.
    if (config.mode === "spa") {
      const { authApi } = config;
      this.#refresh = async () => {
        const refreshToken = await this.#currentRefreshToken();
        // No token means there's no session to refresh — don't call the API.
        if (refreshToken === null) return { kind: "noSession" };
        const result = await authApi.refreshSession(refreshToken);
        switch (result.kind) {
          case "rotated":
            return { kind: "rotated", session: result.tokens };
          case "noSession":
            return { kind: "noSession" };
        }
      };
      this.#signOutInternal = async () => {
        const refreshToken = await this.#currentRefreshToken();
        if (refreshToken !== null) await authApi.signOut(refreshToken);
      };
    } else {
      const { authApi } = config;
      // The refresh token is in an httpOnly cookie that the API reads
      // server-side, so it isn't passed directly. The host has already written
      // the rotated refresh token into that cookie.
      this.#refresh = async () => {
        const session = await authApi.refreshSession();
        return session === null
          ? { kind: "noSession" }
          : { kind: "rotated", session };
      };
      this.#signOutInternal = () => authApi.signOut();
    }

    // Runs last so setups see a fully initialized client.
    this.#registerAmbientSignIns(config.ambientSignIns);
  }

  // --- Observable store API ------------------------------------------------
  // A minimal subscribe/snapshot store any UI framework can consume (React via
  // useSyncExternalStore, others via their own reactivity).

  /**
   * Subscribe to be notified when the {@link AuthState} changes.
   *
   * Subscribers should call {@link getSnapshot} when notified of a change.
   *
   * Subscribing starts the client, the same as {@link init}, so a framework
   * binding needs no separate call. Subscribe only in the browser, for the
   * reason {@link init} gives.
   */
  subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    this.#start().catch((error) => {
      console.error("[convex-auth] Loading the session failed:", error);
    });
    return () => this.#listeners.delete(listener);
  };

  /**
   * Returns the latest {@link AuthState} snapshot.
   */
  getSnapshot = (): AuthState => this.#snapshot;

  /** The current access token, or null. */
  getAccessToken(): string | null {
    return this.#accessToken;
  }

  /**
   * The app's Convex client.
   *
   * @internal
   */
  readonly convex: ConvexReactClient | undefined;

  /**
   * A reference to the app's `isAuthenticated` query. Subscribing to the query
   * signs the client out when the server revokes the session.
   *
   * @internal
   */
  readonly isAuthenticatedQuery: IsAuthenticatedFn | undefined;

  /**
   * The API for calling the sign-in functions of the sign-in methods. It works
   * for both SPA and SSR. See {@link AuthSignInApi}.
   */
  readonly signInApi: AuthSignInApi;

  /** @internal */
  get storage(): NamespacedStorage {
    return this.#storage;
  }

  // --- Ambient sign-in surface ----------------------------------------------

  /**
   * What ambient sign-ins publish, keyed by sign-in id. A setup writes
   * through the scoped view it is handed, and hooks read it back through
   * {@link ambientSignInValues}.
   */
  readonly #ambientValues = new KeyedStore();

  /**
   * A read-only view of the values published under an ambient sign-in's id,
   * for hooks and other bindings to read and subscribe to. Only the sign-in
   * itself can write.
   */
  ambientSignInValues(id: string): SignInValuesReader {
    return this.#ambientValues.forSignInReader(id);
  }

  /** Ambient sign-in onInit callbacks, run when the client first starts. */
  readonly #initCallbacks: Array<{ id: string; callback: () => void }> = [];

  /**
   * Run the configured ambient sign-in setups, handing each its scoped
   * views, and collect their onInit callbacks for the first start to run.
   * Throws when a sign-in id is invalid or registered twice.
   */
  #registerAmbientSignIns(
    ambientSignIns: AuthClientConfig["ambientSignIns"],
  ): void {
    if (ambientSignIns === undefined) return;
    const seen = new Set<string>();
    for (const { id, setup } of ambientSignIns.signIns) {
      if (!/^[a-zA-Z0-9]+$/.test(id)) {
        throw new Error(
          `Ambient sign-in id "${id}" is invalid; ids must be alphanumeric`,
        );
      }
      if (seen.has(id)) {
        throw new Error(
          `Ambient sign-in id "${id}" is registered twice; each auth ` +
            `method registers once per ConvexAuthProvider`,
        );
      }
      seen.add(id);
      const registration = setup({
        client: this,
        values: this.#ambientValues.forSignIn(id),
        storage: this.#storage.forSignIn(id),
        signInApi: this.signInApi,
        convex: ambientSignIns.convex,
        replaceUrl: ambientSignIns.replaceUrl ?? replaceUrlKeepingState,
      });
      if (registration?.onInit !== undefined) {
        this.#initCallbacks.push({ id, callback: registration.onInit });
      }
    }
  }

  // --- Lifecycle -----------------------------------------------------------

  /**
   * Starts the client and returns a promise that resolves once the persisted
   * session has loaded. Until then, the client reports `isLoading`.
   *
   * Starting attaches the cross-tab storage listener. The first start also
   * runs the `onInit` callbacks of the ambient sign-ins, stores the
   * `initialAccessToken` option, and loads the session from storage. Later
   * starts return the first load's promise. A start after {@link dispose}
   * also reads storage again in the background.
   *
   * The first {@link subscribe} call starts the client too, so most apps
   * never call `init`.
   *
   * Call it only in the browser, because it can store a user's token and a
   * server can share one auth client across all requests.
   */
  init(): Promise<void> {
    return this.#start();
  }

  /**
   * Hands the client an access token that a server read from the session
   * cookie, so the app's first queries run signed in. Call it in the browser
   * before the client starts, for example during the first render or in a
   * router's hydrate step.
   *
   * The client stores the token when it starts, the same as the
   * `initialAccessToken` option. The call also sets the auth of the app's
   * Convex client right away, because queries can subscribe before the client
   * starts.
   *
   * The call does nothing after the client has started, or on a server, where
   * one auth client can serve many users. It also does nothing when the token
   * is `null` or `undefined`.
   *
   * Throws for a client in SPA mode, where the server can't read the session.
   */
  setInitialAccessToken(token: string | null | undefined): void {
    if (this.#mode === "spa") {
      throw new Error(
        "[convex-auth] Only an SSR auth client takes an initial access " +
          "token. A SPA client keeps its session in its own storage.",
      );
    }
    if (token == null || typeof window === "undefined") return;
    if (this.#firstLoad !== null || token === this.#accessToken) return;
    this.#initialAccessToken = token;
    this.#tokenVersion++;
    this.#accessToken = token;
    this.convex?.setAuth(this.fetchAccessToken);
  }

  /**
   * Returns the session load's promise, and attaches the storage listener. If
   * the client starts again after {@link dispose}, it also reads storage again
   * once the load is done.
   */
  #start(): Promise<void> {
    const attached = this.#attachStorageListener();
    if (this.#firstLoad === null) {
      // The load runs the onInit callbacks before it returns its promise. So
      // this sets the promise first, and a callback that starts the client
      // gets this load instead of starting another one.
      let resolveFirstLoad!: (load: Promise<void>) => void;
      this.#firstLoad = new Promise<void>(
        (resolve) => (resolveFirstLoad = resolve),
      );
      resolveFirstLoad(this.#load());
    } else if (attached) {
      // Other tabs may have changed the tokens while the listener was
      // detached. The caller of the load reports a failed load.
      this.#firstLoad
        .then(
          () => this.#reread(),
          // Keeps a failed first load out of the catch below.
          () => {},
        )
        .catch((error) => {
          console.error(
            "[convex-auth] Reading the session again failed:",
            error,
          );
        });
    }
    return this.#firstLoad;
  }

  /** Runs the onInit callbacks, then loads the session from storage. */
  async #load(): Promise<void> {
    // Run ambient sign-in onInit callbacks before anything observable
    // happens, so a withSignInPending call inside one marks loading before
    // the session loads. A callback that throws is logged and skipped, so the
    // others still run and the session still loads.
    for (const { id, callback } of this.#initCallbacks) {
      try {
        callback();
      } catch (error) {
        console.error(
          `[convex-auth] onInit for ambient sign-in "${id}" threw:`,
          error,
        );
      }
    }
    // Read the token version before the write below, so that a session set
    // during the write is kept.
    const versionBeforeRead = this.#tokenVersion;
    // An initially provided token is considered to be the freshest value, so
    // persist it before the load below reads it back (and so other tabs see
    // it).
    if (this.#initialAccessToken !== null) {
      await this.#storage.set(JWT_STORAGE_KEY, this.#initialAccessToken);
    }
    const [accessToken, refreshToken] = await Promise.all([
      this.#storage.get(JWT_STORAGE_KEY),
      this.#storage.get(REFRESH_TOKEN_STORAGE_KEY),
    ]);
    // Keep a change made during the read, because it is newer than the stored
    // tokens.
    if (this.#tokenVersion === versionBeforeRead) {
      this.#accessToken = accessToken ?? null;
      this.#refreshToken = refreshToken ?? null;
    }
    this.#log(`load: token is null: ${this.#accessToken === null}`);
    this.#isLoading = false;
    this.#notify();
  }

  /**
   * Reads the tokens from storage again and adopts them, the same way the
   * storage listener adopts a change from another tab. The client keeps
   * reporting its session in memory until the read ends, so it shows no
   * loading state.
   */
  async #reread(): Promise<void> {
    // A write in progress holds newer tokens than storage does.
    if (this.#pendingWrites > 0) return;
    const versionBeforeRead = this.#tokenVersion;
    const [accessToken, refreshToken] = await Promise.all([
      this.#storage.get(JWT_STORAGE_KEY),
      this.#storage.get(REFRESH_TOKEN_STORAGE_KEY),
    ]);
    // Keep a change made during the read, because it is newer than the stored
    // tokens.
    if (this.#tokenVersion !== versionBeforeRead) return;
    this.#refreshToken = refreshToken ?? null;
    if ((accessToken ?? null) === this.#accessToken) return;
    this.#tokenVersion++;
    this.#accessToken = accessToken ?? null;
    this.#log(`reread: token is null: ${this.#accessToken === null}`);
    this.#notify();
  }

  /**
   * Detaches the cross-tab storage listener. Only the code that created the
   * client should call it, when tearing the client down.
   *
   * The session and the store subscribers stay, so a disposed client can
   * start again. A later {@link init} or {@link subscribe} call attaches the
   * listener again and then reads storage, in case another tab changed the
   * tokens in the meantime.
   */
  dispose(): void {
    const target = domEventTarget();
    if (this.#storageListener !== null && target !== null) {
      target.removeEventListener("storage", this.#storageListener);
    }
    this.#storageListener = null;
  }

  // --- Public actions ------------------------------------------------------

  /**
   * Adopt the session a method just established. Methods call this after
   * their own sign-in flow returns a session: a full {@link TokenBundle} when
   * the client holds the refresh token (SPA), or an access-only {@link
   * SlimTokenBundle} when the refresh token is in a cookie (SSR).
   */
  setSession = async (
    session: TokenBundle | SlimTokenBundle,
  ): Promise<void> => {
    await this.#storeFullTokenResult(session);
  };

  /**
   * Run a sign-in completion while reporting `isLoading`. Use it for work
   * that establishes a session without a user action in the current page,
   * like redeeming an OAuth callback code after a redirect, so the UI shows
   * a loading state instead of flashing unauthenticated. The wrapped
   * function should include its {@link setSession} call, so the loading
   * state holds until the client is authenticated.
   */
  withSignInPending = async <T>(fn: () => Promise<T>): Promise<T> => {
    this.#pendingSignIns++;
    this.#notify();
    try {
      return await fn();
    } finally {
      this.#pendingSignIns--;
      this.#notify();
    }
  };

  /**
   * Revoke the current session on the server and clear it locally.
   */
  signOut = async (): Promise<void> => {
    try {
      await this.#signOutInternal();
    } catch {
      // Usually means we were already signed out, which is fine.
    }
    this.#log("signed out, erasing tokens");
    await this.#storeTokens(null);
  };

  /**
   * The function handed to Convex's `ConvexProviderWithAuth`.
   *
   * Returns a cached access token, or fetches a new token if
   * `forceRefreshToken` is `true`.
   */
  fetchAccessToken = async ({
    forceRefreshToken,
  }: {
    forceRefreshToken: boolean;
  }): Promise<string | null> => {
    if (!forceRefreshToken) {
      return this.#accessToken;
    }
    const tokenBeforeLock = this.#accessToken;
    return await runWithMutex(this.#lockKey, async () => {
      // Another tab may have refreshed while we waited for the lock; if so,
      // use its result rather than rotating again.
      if (this.#accessToken !== tokenBeforeLock) {
        this.#log(`using token refreshed by another tab`);
        return this.#accessToken;
      }
      const result = await retryOnNetworkError(
        () => this.#refresh(),
        (message) => this.#log(`refresh: ${message}`),
      );
      await this.#handleRefresh(result);
      return this.#accessToken;
    });
  };

  // --- Internals -----------------------------------------------------------

  /** The authoritative refresh token: storage (shared across tabs) then memory. */
  async #currentRefreshToken(): Promise<string | null> {
    return (
      (await this.#storage.get(REFRESH_TOKEN_STORAGE_KEY)) ?? this.#refreshToken
    );
  }

  /**
   * Persist the outcome of a refresh.
   *
   * This either extends/updates the signed in state via new tokens or
   * transitions the client to signed out.
   */
  async #handleRefresh(result: RefreshOutcome): Promise<void> {
    switch (result.kind) {
      case "noSession":
        await this.#storeTokens(null);
        return;
      case "rotated":
        await this.#storeFullTokenResult(result.session);
        return;
    }
  }

  /**
   * Store the tokens for a sign-in or refresh result, persisting it by its shape:
   *  - a full {@link TokenBundle} stores both refresh and access tokens
   *  - a {@link SlimTokenBundle} stores just the access token
   *  - `null` clears the session
   */
  async #storeFullTokenResult(
    result: TokenBundle | SlimTokenBundle | null,
  ): Promise<void> {
    if (result === null) {
      await this.#storeTokens(null);
      return;
    }
    // Which shape arrives is a property of the session model, so a mismatch is
    // a wiring bug. Both directions fail loudly rather than degrading, because
    // both degrade in ways that are hard to trace back here.
    if (hasRefreshToken(result)) {
      // Storing this would put a long-lived credential in browser storage,
      // which is the thing the SSR model exists to prevent.
      if (this.#mode === "ssr") {
        throw new Error(
          "[convex-auth] Received a refresh token in an SSR response. The " +
            "auth proxy did not move it into the httpOnly cookie; refusing " +
            "to persist it in browser storage.",
        );
      }
      await this.#storeTokens(result);
    } else {
      // Nothing could rotate the session, so it would die at the first
      // access-token expiry and log the user out with no explanation.
      if (this.#mode === "spa") {
        throw new Error(
          "[convex-auth] Received a session with no refresh token in SPA " +
            "mode. Without one the session cannot be rotated and would " +
            "expire silently.",
        );
      }
      await this.#storeAccessOnly(result);
    }
  }

  /**
   * Stores (or clears in the case of a `null` bundle) the access and refresh
   * tokens.
   */
  async #storeTokens(bundle: TokenBundle | null): Promise<void> {
    this.#tokenVersion++;
    this.#pendingWrites++;
    try {
      if (bundle === null) {
        this.#accessToken = null;
        this.#refreshToken = null;
        await this.#storage.remove(JWT_STORAGE_KEY);
        await this.#storage.remove(REFRESH_TOKEN_STORAGE_KEY);
      } else {
        this.#accessToken = bundle.accessToken;
        this.#refreshToken = bundle.refreshToken;
        await this.#storage.set(JWT_STORAGE_KEY, bundle.accessToken);
        await this.#storage.set(REFRESH_TOKEN_STORAGE_KEY, bundle.refreshToken);
      }
    } finally {
      this.#pendingWrites--;
    }
    this.#isLoading = false;
    this.#notify();
  }

  /**
   * Stores just the access token and notifies subscribers. Only SSR gets here:
   * the refresh token lives in the host's httpOnly cookie.
   */
  async #storeAccessOnly(session: { accessToken: string }): Promise<void> {
    // Null out/remove any existing refresh token. It shouldn't be set unless
    // this was somehow a client instance configured for SPA use being
    // "upgraded" to SSR use.
    this.#tokenVersion++;
    this.#pendingWrites++;
    try {
      this.#refreshToken = null;
      await this.#storage.remove(REFRESH_TOKEN_STORAGE_KEY);

      this.#accessToken = session.accessToken;
      await this.#storage.set(JWT_STORAGE_KEY, session.accessToken);
    } finally {
      this.#pendingWrites--;
    }
    this.#isLoading = false;
    this.#notify();
  }

  /** Attaches the storage listener. Returns whether it attached one. */
  #attachStorageListener(): boolean {
    const target = domEventTarget();
    // This null check guards React Native, where cross-tab storage isn't a thing.
    if (target === null) return false;
    if (this.#storageListener !== null) return false;
    const jwtKey = this.#storage.key(JWT_STORAGE_KEY);
    const refreshKey = this.#storage.key(REFRESH_TOKEN_STORAGE_KEY);
    const listener = (event: StorageEvent) => {
      // Only react to our own storage area (e.g. ignore sessionStorage events
      // when we use localStorage). Keys arrive as separate events, so we handle
      // the JWT and refresh keys independently and never write back here (that
      // would loop).
      if (event.storageArea !== this.#storage.storage) return;
      if (event.key === jwtKey) {
        this.#tokenVersion++;
        this.#accessToken = event.newValue;
        this.#log(`synced access token, is null: ${event.newValue === null}`);
        this.#isLoading = false;
        this.#notify();
      } else if (event.key === refreshKey) {
        this.#tokenVersion++;
        this.#refreshToken = event.newValue;
      }
    };
    target.addEventListener("storage", listener);
    this.#storageListener = listener;
    return true;
  }

  #notify(): void {
    this.#snapshot = {
      // Loading until the persisted session has been read, and again while a
      // sign-in completion is pending (see withSignInPending).
      isLoading: this.#isLoading || this.#pendingSignIns > 0,
      isAuthenticated: this.#accessToken !== null,
      token: this.#accessToken,
    };
    for (const listener of this.#listeners) listener();
  }

  #log(message: string): void {
    if (this.#verbose) {
      console.debug(`${new Date().toISOString()} [convex-auth] ${message}`);
    }
  }
}
