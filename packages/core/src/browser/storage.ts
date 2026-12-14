/**
 * A framework-agnostic storage abstraction for auth tokens (and any other
 * client-side secrets a client library needs to persist).
 *
 * In browsers, both `localStorage` and `sessionStorage` satisfy
 * {@link TokenStorage} directly. `sessionStorage` gives each tab its own
 * session; `localStorage` shares one across tabs. In React Native, wrap
 * something like `expo-secure-store`.
 *
 * Nothing here depends on React or Convex, so other client libraries can build
 * on it.
 */

/**
 * Read/write/delete string values by key. Every method may be synchronous or
 * return a promise, so async stores (e.g. React Native secure storage) work
 * without ceremony.
 */
export interface TokenStorage {
  /** Read a value. */
  getItem: (
    key: string,
  ) => string | undefined | null | Promise<string | undefined | null>;
  /** Write a value. */
  setItem: (key: string, value: string) => void | Promise<void>;
  /** Remove a value. */
  removeItem: (key: string) => void | Promise<void>;
}

/** Storage key for the current access token (a JWT). */
export const JWT_STORAGE_KEY = "__convexAuthJWT";
/** Storage key for the current (rotating) refresh token. */
export const REFRESH_TOKEN_STORAGE_KEY = "__convexAuthRefreshToken";

/**
 * An in-memory {@link TokenStorage}, used as a fallback when no persistent
 * storage is available (SSR, or a non-browser runtime). Sessions stored here do
 * not survive a reload.
 */
export class InMemoryStorage implements TokenStorage {
  private store: Record<string, string> = {};
  getItem(key: string) {
    return this.store[key] ?? null;
  }
  setItem(key: string, value: string) {
    this.store[key] = value;
  }
  removeItem(key: string) {
    delete this.store[key];
  }
}

/** The key that {@link defaultStorage} writes to check that storage works. */
const STORAGE_TEST_KEY = "__convexAuthStorageTest";

let warnedAboutInMemoryFallback = false;

/** Exposed for tests; the warning is otherwise once per process. */
export function resetInMemoryFallbackWarning(): void {
  warnedAboutInMemoryFallback = false;
}

/**
 * The default storage: the browser's `localStorage` when available, otherwise
 * an {@link InMemoryStorage}. Callers that need cross-tab sessions, React
 * Native, or per-tab sessions should pass their own storage instead.
 *
 * Pass the client's storage namespace as `namespace`. If `localStorage` is
 * full and holds no session for that namespace, the session is kept in memory
 * so that a sign-in still works. If `namespace` is undefined, a full
 * `localStorage` stays in use.
 */
export function defaultStorage(namespace?: string): TokenStorage {
  if (typeof window !== "undefined") {
    let storage: Storage | undefined;
    try {
      // If the browser blocks site data, reading this property throws.
      storage = window.localStorage;
      if (storage) {
        // The storage can still refuse a write, like when it is full.
        storage.setItem(STORAGE_TEST_KEY, "1");
        storage.removeItem(STORAGE_TEST_KEY);
        return storage;
      }
    } catch (error) {
      // What a full storage holds can still be read, so keep using it if it
      // holds the client's session. If it holds none, a sign-in could not be
      // stored in it. If `namespace` is undefined, this cannot be checked.
      if (
        isQuotaExceededError(error) &&
        storage &&
        (namespace === undefined || holdsSession(storage, namespace))
      ) {
        return storage;
      }
      if (!warnedAboutInMemoryFallback) {
        warnedAboutInMemoryFallback = true;
        console.warn(
          "[convex-auth] This page cannot write to `localStorage`, so the " +
            "session is being kept in memory and will not survive a page " +
            "reload.",
        );
      }
      return new InMemoryStorage();
    }
    // React Native has a window with no `localStorage`. Warn once here that
    // in-memory storage will be used until another storage implementation is
    // supplied.
    if (!warnedAboutInMemoryFallback) {
      warnedAboutInMemoryFallback = true;
      console.warn(
        "[convex-auth] This runtime has no `localStorage`, so the session is " +
          "being kept in memory and will not survive an app restart. Pass a " +
          "`storage` implementation to your auth provider to persist it. " +
          "For React Native, that would be one backed by something like " +
          "`expo-secure-store`.",
      );
    }
  }
  return new InMemoryStorage();
}

// `DOMException` does not extend `Error` in every runtime, so check the name.
function isQuotaExceededError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "QuotaExceededError"
  );
}

/**
 * Whether `storage` holds a session for `namespace`. A session always has an
 * access token in storage. Under SSR it has no refresh token there.
 */
function holdsSession(storage: Storage, namespace: string): boolean {
  const key = new NamespacedStorage(storage, namespace).key(JWT_STORAGE_KEY);
  return storage.getItem(key) !== null;
}

/**
 * A read/write view over a {@link NamespacedStorage} for one ambient sign-in,
 * with every key prefixed by that sign-in's id. The shape handed to an
 * ambient sign-in's setup.
 *
 * Keys are stored as-is, so use only characters in `[A-Za-z0-9._-]` to stay
 * compatible with React Native storage backends like Expo SecureStore.
 */
export type SignInStorage = {
  /** Read a value. */
  get(key: string): ReturnType<TokenStorage["getItem"]>;
  /** Write a value. */
  set(key: string, value: string): ReturnType<TokenStorage["setItem"]>;
  /** Remove a value. */
  remove(key: string): ReturnType<TokenStorage["removeItem"]>;
};

/**
 * A view over a {@link TokenStorage} that suffixes every key with a sanitized
 * namespace. Keying by (e.g.) the deployment URL keeps tokens for different
 * deployments from colliding when they share one origin's `localStorage` (the
 * classic dev-vs-prod-on-localhost case). Two clients sharing a namespace share
 * a session; distinct namespaces isolate them.
 *
 * The sanitized suffix is best effort. Namespaces with the same alphanumeric
 * characters map to the same keys.
 */
export class NamespacedStorage {
  /** The wrapped storage. Exposed so callers can compare a `StorageEvent`'s
   * `storageArea` against it for cross-tab sync. */
  readonly storage: TokenStorage;
  private readonly suffix: string;

  constructor(storage: TokenStorage, namespace: string) {
    this.storage = storage;
    // Non-alphanumeric characters are stripped for React Native compatibility.
    this.suffix = namespace.replace(/[^a-zA-Z0-9]/g, "");
  }

  /** The fully-qualified (namespaced) key for a logical key. */
  key(key: string): string {
    return `${key}_${this.suffix}`;
  }

  get(key: string) {
    return this.storage.getItem(this.key(key));
  }
  set(key: string, value: string) {
    return this.storage.setItem(this.key(key), value);
  }
  remove(key: string) {
    return this.storage.removeItem(this.key(key));
  }

  /**
   * A {@link SignInStorage} for the ambient sign-in registered under `id`,
   * mapping `key` to `__convexAuthProvider_<id>_<key>` before the namespace
   * suffix. A sign-in's keys can then never collide with the core token keys
   * or another sign-in's.
   */
  forSignIn(id: string): SignInStorage {
    const prefix = `__convexAuthProvider_${id}_`;
    return {
      get: (key) => this.get(`${prefix}${key}`),
      set: (key, value) => this.set(`${prefix}${key}`, value),
      remove: (key) => this.remove(`${prefix}${key}`),
    };
  }
}
