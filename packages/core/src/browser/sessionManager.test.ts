import { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import type {
  IsAuthenticatedFn,
  RefreshResult,
  SlimTokenBundle,
  TokenBundle,
} from "../lib/types.ts";
import type {
  AmbientSignInClient,
  AuthSignInApi,
} from "./ambientSignInClient.ts";
import {
  AuthClient,
  INITIAL_AUTH_STATE,
  SpaAuthApi,
  SsrAuthApi,
} from "./sessionManager.ts";
import {
  InMemoryStorage,
  JWT_STORAGE_KEY,
  NamespacedStorage,
  REFRESH_TOKEN_STORAGE_KEY,
  type TokenStorage,
} from "./storage.ts";
import { accessToken, testConvexClient } from "./testConvexClient.fixture.ts";

const NAMESPACE = "https://happy-animal-123.convex.cloud";
// Matches NamespacedStorage's `replace(/[^a-zA-Z0-9]/g, "")`.
const SUFFIX = "httpshappyanimal123convexcloud";

// Tests below swap in a stub `window` to simulate other runtimes. The
// edge-runtime environment these tests run in supplies its own (`window ===
// globalThis`, with working DOM event APIs), so we put that back afterwards.
const ORIGINAL_WINDOW = Object.getOwnPropertyDescriptor(globalThis, "window");

function restoreWindow(): void {
  if (ORIGINAL_WINDOW === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    Object.defineProperty(globalThis, "window", ORIGINAL_WINDOW);
  }
}

function bundle(n: number): TokenBundle {
  return {
    accessToken: `access-${n}`,
    refreshToken: `refresh-${n}`,
    refreshTokenExpiresAt: 0,
    userId: "user-1",
  };
}

/** A `rotated` refresh outcome carrying `bundle(n)`. */
function rotated(n: number): RefreshResult {
  return { kind: "rotated", tokens: bundle(n) };
}

// `storage` is typed as the interface rather than the concrete default so the
// async-store tests below can pass their own implementation.
function makeClient(
  authApi: Partial<SpaAuthApi> = {},
  storage: TokenStorage = new InMemoryStorage(),
) {
  const client = new AuthClient({
    mode: "spa",
    authApi: {
      refreshSession: async () => ({ kind: "noSession" }),
      signOut: async () => {},
      ...authApi,
    },
    storage,
    storageNamespace: NAMESPACE,
  });
  return { client, storage };
}

function makeSsrClient(
  authApi: Partial<SsrAuthApi> = {},
  storage = new InMemoryStorage(),
  extra: { initialAccessToken?: string | null } = {},
) {
  const client = new AuthClient({
    mode: "ssr",
    authApi: {
      refreshSession: async () => null,
      signOut: async () => {},
      ...authApi,
    },
    storage,
    storageNamespace: NAMESPACE,
    ...extra,
  });
  return { client, storage };
}

/**
 * Creates a store that counts how many times the access token was read, so a
 * test can check how often the client loads the session.
 */
function countingStorage(entries: Record<string, string> = {}) {
  const storage = new InMemoryStorage();
  for (const [key, value] of Object.entries(entries)) {
    storage.setItem(key, value);
  }
  let jwtReads = 0;
  const tokenStorage: TokenStorage = {
    getItem: (key) => {
      if (key === `${JWT_STORAGE_KEY}_${SUFFIX}`) jwtReads++;
      return storage.getItem(key);
    },
    setItem: (key, value) => storage.setItem(key, value),
    removeItem: (key) => storage.removeItem(key),
  };
  return { tokenStorage, storage, reads: () => jwtReads };
}

describe("AuthClient", () => {
  afterEach(restoreWindow);

  test("starts unauthenticated with an empty store", async () => {
    const { client } = makeClient();
    expect(client.getSnapshot()).toMatchObject({ isLoading: true });
    await client.init();
    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: false,
      token: null,
    });
  });

  test("setSession authenticates and persists under namespaced keys", async () => {
    const { client, storage } = makeClient();
    await client.init();
    await client.setSession(bundle(1));

    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: true,
      token: "access-1",
    });
    expect(client.getAccessToken()).toBe("access-1");
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBe("access-1");
    expect(storage.getItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`)).toBe(
      "refresh-1",
    );
  });

  test("hydrates a persisted session on init", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    storage.setItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");
    const { client } = makeClient({}, storage);
    await client.init();
    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: true,
      token: "access-1",
    });
  });

  test("fetchAccessToken returns the cached token without forcing", async () => {
    const refreshSession = vi.fn(async () => rotated(2));
    const { client } = makeClient({ refreshSession });
    await client.init();
    await client.setSession(bundle(1));

    const token = await client.fetchAccessToken({ forceRefreshToken: false });
    expect(token).toBe("access-1");
    expect(refreshSession).not.toHaveBeenCalled();
  });

  test("forced fetch rotates the session via refreshSession", async () => {
    const refreshSession = vi.fn(async (rt: string) => {
      expect(rt).toBe("refresh-1");
      return rotated(2);
    });
    const { client, storage } = makeClient({ refreshSession });
    await client.init();
    await client.setSession(bundle(1));

    const token = await client.fetchAccessToken({ forceRefreshToken: true });
    expect(token).toBe("access-2");
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(storage.getItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`)).toBe(
      "refresh-2",
    );
  });

  test("a refresh that fails keeps the stored refresh token for the next try", async () => {
    // The server leaves the presented token valid until its successor is used,
    // so a refresh whose response never arrives is retried with the same token.
    const refreshSession = vi
      .fn<(rt: string) => Promise<RefreshResult>>()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValueOnce(rotated(2));
    const { client, storage } = makeClient({ refreshSession });
    await client.init();
    await client.setSession(bundle(1));

    await expect(
      client.fetchAccessToken({ forceRefreshToken: true }),
    ).rejects.toThrow("response lost");
    expect(storage.getItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`)).toBe(
      "refresh-1",
    );

    expect(await client.fetchAccessToken({ forceRefreshToken: true })).toBe(
      "access-2",
    );
    expect(refreshSession).toHaveBeenNthCalledWith(2, "refresh-1");
    expect(storage.getItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`)).toBe(
      "refresh-2",
    );
  });

  test("a noSession refresh result clears the session", async () => {
    const { client, storage } = makeClient({
      refreshSession: async () => ({ kind: "noSession" }),
    });
    await client.init();
    await client.setSession(bundle(1));

    const token = await client.fetchAccessToken({ forceRefreshToken: true });
    expect(token).toBeNull();
    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: false,
      token: null,
    });
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBeNull();
  });

  test("concurrent forced fetches collapse to a single refresh", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const refreshSession = vi.fn(async () => {
      await promise;
      return rotated(2);
    });
    const { client } = makeClient({ refreshSession });
    await client.init();
    await client.setSession(bundle(1));

    const pending = [
      client.fetchAccessToken({ forceRefreshToken: true }),
      client.fetchAccessToken({ forceRefreshToken: true }),
      client.fetchAccessToken({ forceRefreshToken: true }),
    ];
    resolve();
    const results = await Promise.all(pending);

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(results).toEqual(["access-2", "access-2", "access-2"]);
  });

  test("signOut revokes on the server and clears locally", async () => {
    const signOut = vi.fn(async (rt: string) => {
      expect(rt).toBe("refresh-1");
    });
    const { client } = makeClient({ signOut });
    await client.init();
    await client.setSession(bundle(1));

    await client.signOut();
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: false,
      token: null,
    });
  });

  test("syncs sign-out from another tab via storage events", async () => {
    const listeners: Array<(event: StorageEvent) => void> = [];
    const storage = new InMemoryStorage();
    (globalThis as { window?: unknown }).window = {
      addEventListener: (_type: string, l: (event: StorageEvent) => void) =>
        listeners.push(l),
      removeEventListener: () => {},
    };

    const { client } = makeClient({}, storage);
    await client.init();
    await client.setSession(bundle(1));
    expect(client.getSnapshot().isAuthenticated).toBe(true);

    // Another tab cleared the JWT key.
    listeners.forEach((l) =>
      l({
        storageArea: storage,
        key: `${JWT_STORAGE_KEY}_${SUFFIX}`,
        newValue: null,
      } as unknown as StorageEvent),
    );

    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: false,
      token: null,
    });
  });

  test("works where `window` exists without DOM event APIs (React Native)", async () => {
    // React Native's global object *is* `window`, but it has no
    // addEventListener/removeEventListener. Cross-tab sync is skipped rather
    // than throwing when the provider mounts.
    (globalThis as { window?: unknown }).window = { navigator: {} };

    const { client } = makeClient();
    await expect(client.init()).resolves.toBeUndefined();
    await client.setSession(bundle(1));
    expect(client.getSnapshot().isAuthenticated).toBe(true);
    expect(() => client.dispose()).not.toThrow();
  });

  test("works where there is no `window` at all (server runtime)", async () => {
    delete (globalThis as { window?: unknown }).window;

    const { client } = makeClient();
    await expect(client.init()).resolves.toBeUndefined();
    await client.setSession(bundle(1));
    expect(client.getSnapshot().isAuthenticated).toBe(true);
    expect(() => client.dispose()).not.toThrow();
  });

  test("withSignInPending turns loading on while its call is pending", async () => {
    const { client } = makeClient();
    await client.init();
    expect(client.getSnapshot().isLoading).toBe(false);

    const { promise, resolve } = Promise.withResolvers<string>();
    const pending = client.withSignInPending(() => promise);
    expect(client.getSnapshot().isLoading).toBe(true);

    resolve("done");
    await expect(pending).resolves.toBe("done");
    expect(client.getSnapshot().isLoading).toBe(false);
  });

  test("withSignInPending clears loading when the completion throws", async () => {
    const { client } = makeClient();
    await client.init();

    await expect(
      client.withSignInPending(async () => {
        throw new Error("redemption failed");
      }),
    ).rejects.toThrow("redemption failed");
    expect(client.getSnapshot().isLoading).toBe(false);
  });

  test("overlapping completions keep loading until the last settles", async () => {
    const { client } = makeClient();
    await client.init();

    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const pending = [
      client.withSignInPending(() => first.promise),
      client.withSignInPending(() => second.promise),
    ];

    first.resolve();
    await pending[0];
    expect(client.getSnapshot().isLoading).toBe(true);

    second.resolve();
    await pending[1];
    expect(client.getSnapshot().isLoading).toBe(false);
  });

  test("the first subscribe call starts the client and loads the session once", async () => {
    const { tokenStorage, reads } = countingStorage({
      [`${JWT_STORAGE_KEY}_${SUFFIX}`]: "access-1",
      [`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`]: "refresh-1",
    });
    const { client } = makeClient({}, tokenStorage);
    const listener = vi.fn();

    client.subscribe(listener);
    client.subscribe(() => {});
    await vi.waitFor(() =>
      expect(client.getSnapshot()).toEqual({
        isLoading: false,
        isAuthenticated: true,
        token: "access-1",
      }),
    );

    expect(listener).toHaveBeenCalled();
    expect(reads()).toBe(1);
  });

  test("init and subscribe calls together load the session once", async () => {
    const { tokenStorage, reads } = countingStorage();
    const { client } = makeClient({}, tokenStorage);

    client.subscribe(() => {});
    await Promise.all([client.init(), client.init()]);
    client.dispose();
    client.dispose();
    client.subscribe(() => {});
    await client.init();

    expect(reads()).toBe(1);
  });

  test("a start after a failed load reads storage again", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    let failNextRead = true;
    const tokenStorage: TokenStorage = {
      getItem: (key) => {
        if (failNextRead) {
          failNextRead = false;
          throw new Error("read failed");
        }
        return storage.getItem(key);
      },
      setItem: (key, value) => storage.setItem(key, value),
      removeItem: (key) => storage.removeItem(key),
    };
    const { client } = makeClient({}, tokenStorage);

    await expect(client.init()).rejects.toThrow("read failed");
    expect(client.getSnapshot()).toEqual(INITIAL_AUTH_STATE);

    await client.init();
    expect(client.getSnapshot()).toMatchObject({
      isLoading: false,
      token: "access-1",
    });
  });

  test("starting the client after dispose attaches the storage listener without reading storage", async () => {
    const listeners = new Set<(event: StorageEvent) => void>();
    (globalThis as { window?: unknown }).window = {
      addEventListener: (_type: string, l: (event: StorageEvent) => void) =>
        listeners.add(l),
      removeEventListener: (_type: string, l: (event: StorageEvent) => void) =>
        listeners.delete(l),
    };
    const { tokenStorage, storage, reads } = countingStorage();
    const { client } = makeClient({}, tokenStorage);
    await client.init();
    await client.setSession(bundle(1));

    client.dispose();
    expect(listeners.size).toBe(0);
    // Another tab signed in as someone else while the client was disposed.
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-2");
    await client.init();

    expect(listeners.size).toBe(1);
    expect(reads()).toBe(1);
    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: true,
      token: "access-1",
    });

    // Another tab cleared the JWT key.
    listeners.forEach((l) =>
      l({
        storageArea: tokenStorage,
        key: `${JWT_STORAGE_KEY}_${SUFFIX}`,
        newValue: null,
      } as unknown as StorageEvent),
    );
    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: false,
      token: null,
    });
  });

  test("a subscribe call after dispose attaches the storage listener again", async () => {
    const listeners = new Set<(event: StorageEvent) => void>();
    (globalThis as { window?: unknown }).window = {
      addEventListener: (_type: string, l: (event: StorageEvent) => void) =>
        listeners.add(l),
      removeEventListener: (_type: string, l: (event: StorageEvent) => void) =>
        listeners.delete(l),
    };
    const { client } = makeClient();
    await client.init();
    client.dispose();

    client.subscribe(() => {});

    expect(listeners.size).toBe(1);
  });

  test("the signInApi property throws without a signInApi option", () => {
    const { client } = makeClient();
    expect(() => client.signInApi.mutation(SIGN_IN_REF, {})).toThrow(
      /no signInApi option/,
    );
  });
});

/** The mutation stub behind {@link SIGN_IN_API}. */
const SIGN_IN_MUTATION = vi.fn();

/** A stub sign-in api handed to every setup below. */
const SIGN_IN_API = {
  mutation: SIGN_IN_MUTATION,
  action: vi.fn(),
} as unknown as AuthSignInApi;

/** A reference to hand the stub. Its path is never resolved. */
const SIGN_IN_REF = makeFunctionReference<"mutation">("auth:probeSignIn");

/** An {@link AuthClient} constructed with the given ambient sign-ins. */
function makeClientWithSignIns(
  signIns: ReadonlyArray<AmbientSignInClient>,
  storage: TokenStorage = new InMemoryStorage(),
) {
  const client = new AuthClient({
    mode: "spa",
    authApi: {
      refreshSession: async () => ({ kind: "noSession" }),
      signOut: async () => {},
    },
    storage,
    storageNamespace: NAMESPACE,
    ambientSignIns: {
      signIns,
      signInApi: SIGN_IN_API,
      convex: { mutation: vi.fn() },
    },
  });
  return { client, storage };
}

describe("AuthClient ambient sign-ins", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("throws when two sign-ins share an id", () => {
    expect(() =>
      makeClientWithSignIns([
        { id: "oauth", setup: () => {} },
        { id: "oauth", setup: () => {} },
      ]),
    ).toThrow(/"oauth" is registered twice/);
  });

  test("throws when a sign-in id is not alphanumeric", () => {
    expect(() =>
      makeClientWithSignIns([{ id: "pass-key", setup: () => {} }]),
    ).toThrow(/"pass-key" is invalid/);
  });

  test("scoped value writes land under the sign-in id", () => {
    const { client } = makeClientWithSignIns([
      {
        id: "oauth",
        setup: (ctx) => {
          ctx.values.set("actions", "registered");
        },
      },
    ]);
    expect(client.ambientSignInValues("oauth").get<string>("actions")).toBe(
      "registered",
    );
  });

  test("scoped storage writes land under the sign-in prefix", () => {
    const storage = new InMemoryStorage();
    makeClientWithSignIns(
      [
        {
          id: "oauth",
          setup: (ctx) => {
            void ctx.storage.set("verifier", "v1");
          },
        },
      ],
      storage,
    );
    // Provider prefix first, then the client's deployment namespacing.
    expect(
      storage.getItem(
        new NamespacedStorage(storage, NAMESPACE).key(
          "__convexAuthProvider_oauth_verifier",
        ),
      ),
    ).toBe("v1");
  });

  test("the signInApi property defaults to the sign-in API of the ambientSignIns option", () => {
    const { client } = makeClientWithSignIns([]);
    expect(client.signInApi).toBe(SIGN_IN_API);
  });

  test("setups receive the signInApi option over the sign-in API of ambientSignIns", () => {
    const signInApi = {
      mutation: vi.fn(),
      action: vi.fn(),
    } as unknown as AuthSignInApi;
    const received: AuthSignInApi[] = [];
    new AuthClient({
      mode: "spa",
      authApi: {
        refreshSession: async () => ({ kind: "noSession" }),
        signOut: async () => {},
      },
      storage: new InMemoryStorage(),
      storageNamespace: NAMESPACE,
      signInApi,
      ambientSignIns: {
        signIns: [
          { id: "a", setup: (ctx) => void received.push(ctx.signInApi) },
        ],
        signInApi: SIGN_IN_API,
        convex: { mutation: vi.fn() },
      },
    });
    expect(received).toEqual([signInApi]);
  });

  test("every setup receives the same sign-in api and client", () => {
    const received: Array<{ signInApi: AuthSignInApi; client: AuthClient }> =
      [];
    const { client } = makeClientWithSignIns([
      {
        id: "a",
        setup: (ctx) => {
          received.push({ signInApi: ctx.signInApi, client: ctx.client });
        },
      },
      {
        id: "b",
        setup: (ctx) => {
          received.push({ signInApi: ctx.signInApi, client: ctx.client });
        },
      },
    ]);
    expect(received[0].signInApi).toBe(SIGN_IN_API);
    expect(received[1].signInApi).toBe(SIGN_IN_API);
    expect(received[0].client).toBe(client);
    expect(received[1].client).toBe(client);
  });

  test("onInit callbacks run during init in registration order, before the session loads", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const order: string[] = [];
    const { client } = makeClientWithSignIns(
      [
        {
          id: "a",
          setup: (ctx) => ({
            // The persisted token isn't visible yet, proving the callback
            // runs before the session loads.
            onInit: () => order.push(`a:${ctx.client.getAccessToken()}`),
          }),
        },
        { id: "b", setup: () => {} },
        { id: "c", setup: () => ({ onInit: () => order.push("c") }) },
      ],
      storage,
    );
    expect(order).toEqual([]);
    await client.init();
    expect(order).toEqual(["a:null", "c"]);
    expect(client.getAccessToken()).toBe("access-1");
  });

  test("a second init after dispose does not re-run onInit callbacks", async () => {
    const onInit = vi.fn();
    const { client } = makeClientWithSignIns([
      { id: "probe", setup: () => ({ onInit }) },
    ]);
    await client.init();
    client.dispose();
    await client.init();
    expect(onInit).toHaveBeenCalledTimes(1);
  });

  test("a start after a failed load does not re-run onInit callbacks", async () => {
    const onInit = vi.fn();
    let failNextRead = true;
    const storage = new InMemoryStorage();
    const tokenStorage: TokenStorage = {
      getItem: (key) => {
        if (failNextRead) {
          failNextRead = false;
          throw new Error("read failed");
        }
        return storage.getItem(key);
      },
      setItem: (key, value) => storage.setItem(key, value),
      removeItem: (key) => storage.removeItem(key),
    };
    const { client } = makeClientWithSignIns(
      [{ id: "probe", setup: () => ({ onInit }) }],
      tokenStorage,
    );

    await expect(client.init()).rejects.toThrow("read failed");
    await client.init();

    expect(onInit).toHaveBeenCalledTimes(1);
  });

  test("a withSignInPending call in onInit holds loading past the session load", async () => {
    // What every ambient sign-in does: onInit starts a sign-in whose network
    // call has not finished by the time init finishes loading the session.
    // Without the withSignInPending wrapper the client would report signed out
    // until the call finished, sending the user to a sign-in screen while they
    // are signing in.
    const signIn = Promise.withResolvers<void>();
    // onInit returns nothing, so the promise it starts is saved here for the
    // test to await.
    const pending: Promise<void>[] = [];
    const { client } = makeClientWithSignIns([
      {
        id: "probe",
        setup: (ctx) => ({
          onInit: () => {
            pending.push(
              ctx.client.withSignInPending(async () => {
                await ctx.signInApi.mutation(SIGN_IN_REF, {});
                await ctx.client.setSession(bundle(1));
              }),
            );
          },
        }),
      },
    ]);
    SIGN_IN_MUTATION.mockReturnValueOnce(signIn.promise);

    await client.init();
    expect(client.getSnapshot().isLoading).toBe(true);

    signIn.resolve();
    await Promise.all(pending);
    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: true,
      token: "access-1",
    });
  });

  test("a throwing onInit callback is logged and doesn't block the rest", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const order: string[] = [];
    const { client } = makeClientWithSignIns(
      [
        {
          id: "broken",
          setup: () => ({
            onInit: () => {
              throw new Error("boom");
            },
          }),
        },
        { id: "ok", setup: () => ({ onInit: () => order.push("ok") }) },
      ],
      storage,
    );

    await client.init();
    expect(order).toEqual(["ok"]);
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0][0]).toContain('"broken"');
    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: true,
      token: "access-1",
    });
  });
});

/**
 * Returns a {@link SlimTokenBundle} which is the typical auth response from
 * an SSR integration.
 */
function ssrAuthResult(n: number): SlimTokenBundle {
  return {
    accessToken: `access-${n}`,
    userId: "user-1",
  };
}

describe("AuthClient (SSR)", () => {
  afterEach(restoreWindow);

  test("setSession adopts an access-only session, storing no refresh token", async () => {
    const { client, storage } = makeSsrClient();
    await client.init();
    await client.setSession(ssrAuthResult(1));

    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: true,
      token: "access-1",
    });
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBe("access-1");
    // The refresh token lives in a server-only cookie — never in JS storage.
    expect(
      storage.getItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`),
    ).toBeNull();
  });

  test("hydrates a session from just the access token", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const { client } = makeSsrClient({}, storage);
    await client.init();
    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: true,
      token: "access-1",
    });
  });

  test("forced fetch refreshes via the token-less API call", async () => {
    const refreshSession = vi.fn(async () => ssrAuthResult(2));
    const { client, storage } = makeSsrClient({ refreshSession });
    await client.init();
    await client.setSession(ssrAuthResult(1));

    const token = await client.fetchAccessToken({ forceRefreshToken: true });
    expect(token).toBe("access-2");
    expect(refreshSession).toHaveBeenCalledTimes(1);
    // No refresh token in JS, so the API is called with no arguments (it reads
    // the cookie server-side).
    expect(refreshSession).toHaveBeenCalledWith();
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBe("access-2");
    expect(
      storage.getItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`),
    ).toBeNull();
  });

  test("a null refresh clears the session", async () => {
    const { client, storage } = makeSsrClient({
      refreshSession: async () => null,
    });
    await client.init();
    await client.setSession(ssrAuthResult(1));

    const token = await client.fetchAccessToken({ forceRefreshToken: true });
    expect(token).toBeNull();
    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: false,
      token: null,
    });
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBeNull();
  });

  test("signOut calls the API with no arguments and clears locally", async () => {
    const signOut = vi.fn(async () => {});
    const { client } = makeSsrClient({ signOut });
    await client.init();
    await client.setSession(ssrAuthResult(1));

    await client.signOut();
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith();
    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: false,
      token: null,
    });
  });

  test("initialAccessToken wins over a persisted token and is stored", async () => {
    // The SSR host may have refreshed on the client's behalf, so its token is
    // fresher than anything already in storage — it should win and persist.
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "stale-access");
    const { client } = makeSsrClient({}, storage, {
      initialAccessToken: "access-ssr",
    });
    await client.init();

    expect(client.getSnapshot()).toMatchObject({
      isAuthenticated: true,
      token: "access-ssr",
    });
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBe("access-ssr");
  });

  test("clears refresh token if present", async () => {
    const refreshSession = vi.fn(async () => ssrAuthResult(2));
    const storage = new InMemoryStorage();
    storage.setItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");
    const { client } = makeSsrClient({ refreshSession }, storage);
    await client.init();
    await client.fetchAccessToken({ forceRefreshToken: true });
    expect(storage.getItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`)).toBe(
      null,
    );
  });
});

/**
 * A {@link TokenStorage} whose every method returns a promise, like in React
 * Native.
 */
class AsyncTokenStorage implements TokenStorage {
  readonly entries = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    await Promise.resolve();
    return this.entries.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    await Promise.resolve();
    this.entries.set(key, value);
  }
  async removeItem(key: string): Promise<void> {
    await Promise.resolve();
    this.entries.delete(key);
  }
}

describe("AuthClient (async storage)", () => {
  afterEach(restoreWindow);

  test("hydrates a persisted session on init", async () => {
    // The case that matters on React Native: a session survives an app
    // restart, rather than the user landing on the sign-in screen every launch.
    const storage = new AsyncTokenStorage();
    storage.entries.set(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    storage.entries.set(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");

    const { client } = makeClient({}, storage);
    await client.init();

    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: true,
      token: "access-1",
    });
  });

  test("reports loading until the store resolves", async () => {
    const storage = new AsyncTokenStorage();
    storage.entries.set(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");

    const { client } = makeClient({}, storage);
    const initialized = client.init();
    // A store that answers asynchronously must not be reported as "signed out"
    // in the meantime — that flash would bounce the user to a sign-in screen.
    expect(client.getSnapshot()).toEqual(INITIAL_AUTH_STATE);

    await initialized;
    expect(client.getSnapshot()).toMatchObject({ isAuthenticated: true });
  });

  test("persists, rotates and clears through the async store", async () => {
    const refreshSession = vi.fn(async (rt: string) => {
      // The rotated token must be read back out of the async store, not just
      // held in memory.
      expect(rt).toBe("refresh-1");
      return rotated(2);
    });
    const storage = new AsyncTokenStorage();
    const { client } = makeClient({ refreshSession }, storage);
    await client.init();

    await client.setSession(bundle(1));
    expect(storage.entries.get(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBe(
      "access-1",
    );
    expect(storage.entries.get(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`)).toBe(
      "refresh-1",
    );

    expect(await client.fetchAccessToken({ forceRefreshToken: true })).toBe(
      "access-2",
    );
    expect(storage.entries.get(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`)).toBe(
      "refresh-2",
    );

    await client.signOut();
    expect(storage.entries.size).toBe(0);
  });
});

describe("AuthClient (a token change while init reads storage)", () => {
  afterEach(restoreWindow);

  const jwtKey = `${JWT_STORAGE_KEY}_${SUFFIX}`;
  const refreshKey = `${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`;

  /**
   * Creates a store that holds each access token read until `release` is
   * called. The read returns the value stored when it started.
   */
  function gatedStorage(entries: Record<string, string> = {}) {
    const gate = Promise.withResolvers<void>();
    const storage = new InMemoryStorage();
    for (const [key, value] of Object.entries(entries)) {
      storage.setItem(key, value);
    }
    const tokenStorage: TokenStorage = {
      getItem: async (key) => {
        const value = storage.getItem(key);
        if (key === jwtKey) await gate.promise;
        return value;
      },
      setItem: (key, value) => storage.setItem(key, value),
      removeItem: (key) => storage.removeItem(key),
    };
    return { tokenStorage, release: () => gate.resolve() };
  }

  test("keeps a session set during the read", async () => {
    const { tokenStorage, release } = gatedStorage();
    const { client } = makeClient({}, tokenStorage);

    const initialized = client.init();
    await client.setSession(bundle(1));
    release();
    await initialized;

    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: true,
      token: "access-1",
    });
  });

  test("keeps the user signed out after a sign-out during the read", async () => {
    const { tokenStorage, release } = gatedStorage({
      [jwtKey]: "access-1",
      [refreshKey]: "refresh-1",
    });
    const { client } = makeClient({}, tokenStorage);

    const initialized = client.init();
    await client.signOut();
    release();
    await initialized;

    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: false,
      token: null,
    });
  });

  test("every init call resolves after the session loads", async () => {
    const { tokenStorage, release } = gatedStorage({
      [jwtKey]: "access-1",
      [refreshKey]: "refresh-1",
    });
    const { client } = makeClient({}, tokenStorage);

    client.subscribe(() => {});
    const tokensAfterInit = [client.init(), client.init()].map((init) =>
      init.then(() => client.getAccessToken()),
    );
    release();

    expect(await Promise.all(tokensAfterInit)).toEqual([
      "access-1",
      "access-1",
    ]);
    await client.init();
    expect(client.getAccessToken()).toBe("access-1");
  });

  test("keeps a session set during the storage read when storing the session finishes after the read", async () => {
    const readGate = Promise.withResolvers<void>();
    const writeGate = Promise.withResolvers<void>();
    const storage = new InMemoryStorage();
    const tokenStorage: TokenStorage = {
      getItem: async (key) => {
        const value = storage.getItem(key);
        if (key === jwtKey) await readGate.promise;
        return value;
      },
      setItem: async (key, value) => {
        await writeGate.promise;
        storage.setItem(key, value);
      },
      removeItem: (key) => storage.removeItem(key),
    };
    const { client } = makeClient({}, tokenStorage);

    const initialized = client.init();
    const sessionSet = client.setSession(bundle(1));
    readGate.resolve();
    await initialized;
    writeGate.resolve();
    await sessionSet;

    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: true,
      token: "access-1",
    });
  });

  test("keeps a sign-out from another tab during the read", async () => {
    const listeners: Array<(event: StorageEvent) => void> = [];
    (globalThis as { window?: unknown }).window = {
      addEventListener: (_type: string, l: (event: StorageEvent) => void) =>
        listeners.push(l),
      removeEventListener: () => {},
    };
    const { tokenStorage, release } = gatedStorage({
      [jwtKey]: "access-1",
      [refreshKey]: "refresh-1",
    });
    const { client } = makeClient({}, tokenStorage);

    const initialized = client.init();
    // Another tab signed out after the read started.
    for (const key of [jwtKey, refreshKey]) {
      listeners.forEach((l) =>
        l({
          storageArea: tokenStorage,
          key,
          newValue: null,
        } as unknown as StorageEvent),
      );
    }
    release();
    await initialized;

    expect(client.getSnapshot()).toEqual({
      isLoading: false,
      isAuthenticated: false,
      token: null,
    });
  });
});

describe("AuthClient with a ConvexClient", () => {
  const IS_AUTHENTICATED = makeFunctionReference<"query">(
    "auth:isAuthenticated",
  ) as IsAuthenticatedFn;
  const convexClients: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(convexClients.splice(0).map((c) => c.close()));
  });

  /** Returns a full session for a given session id. */
  function session(sessionId: string, version = 1): TokenBundle {
    return {
      accessToken: accessToken(sessionId, version),
      refreshToken: `refresh-${sessionId}-${version}`,
      refreshTokenExpiresAt: 0,
      userId: "user-1",
    };
  }

  function makeClientWithConvex(
    authApi: Partial<SpaAuthApi> = {},
    storage: TokenStorage = new InMemoryStorage(),
  ) {
    const test = testConvexClient(NAMESPACE);
    convexClients.push(test.convex);
    const client = new AuthClient({
      mode: "spa",
      convex: test.convex,
      isAuthenticatedQuery: IS_AUTHENTICATED,
      authApi: {
        refreshSession: async () => ({ kind: "noSession" }),
        signOut: async () => {},
        ...authApi,
      },
      storage,
      storageNamespace: NAMESPACE,
    });
    return { client, ...test };
  }

  test("sets the Convex client's auth when a stored session loads", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, accessToken("session-1"));
    storage.setItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");
    const { client, convex } = makeClientWithConvex({}, storage);
    const setAuth = vi.spyOn(convex, "setAuth").mockImplementation(() => {});

    await client.init();

    expect(setAuth).toHaveBeenCalledOnce();
    expect(setAuth.mock.calls[0]![0]).toBe(client.fetchAccessToken);
  });

  test("leaves the Convex client's auth unset when there is no stored session", async () => {
    const { client, convex } = makeClientWithConvex();
    const setAuth = vi.spyOn(convex, "setAuth");
    const clearAuth = vi.spyOn(convex.client, "clearAuth");

    await client.init();

    expect(setAuth).not.toHaveBeenCalled();
    expect(clearAuth).not.toHaveBeenCalled();
  });

  test("sends the access token to the server on sign-in and clears it on sign-out", async () => {
    const { client, authMessages } = makeClientWithConvex();
    await client.init();

    await client.setSession(session("session-1"));
    await vi.waitFor(() =>
      expect(authMessages()).toEqual([`User:${accessToken("session-1")}`]),
    );

    await client.signOut();
    expect(authMessages()).toEqual([
      `User:${accessToken("session-1")}`,
      "None",
    ]);
  });

  test("keeps the Convex client's auth when a refresh rotates the session", async () => {
    const { client, convex } = makeClientWithConvex({
      refreshSession: async () => ({
        kind: "rotated",
        tokens: session("session-1", 2),
      }),
    });
    const setAuth = vi.spyOn(convex, "setAuth").mockImplementation(() => {});
    await client.init();
    await client.setSession(session("session-1"));

    await client.fetchAccessToken({ forceRefreshToken: true });

    expect(client.getAccessToken()).toBe(accessToken("session-1", 2));
    expect(setAuth).toHaveBeenCalledOnce();
  });

  test("sets the Convex client's auth again on a switch to another session", async () => {
    const { client, convex } = makeClientWithConvex();
    const setAuth = vi.spyOn(convex, "setAuth").mockImplementation(() => {});
    const clearAuth = vi.spyOn(convex.client, "clearAuth");
    await client.init();

    await client.setSession(session("session-1"));
    await client.setSession(session("session-2"));

    expect(setAuth).toHaveBeenCalledTimes(2);
    expect(clearAuth).not.toHaveBeenCalled();
  });

  test("signs out when the isAuthenticated query reports a revoked session", async () => {
    const signOut = vi.fn(async () => {});
    const { client, convex } = makeClientWithConvex({ signOut });
    const setAuth = vi.spyOn(convex, "setAuth").mockImplementation(() => {});
    const unsubscribe = vi.fn();
    const onUpdate = vi
      .spyOn(convex, "onUpdate")
      .mockReturnValue(unsubscribe as never);
    await client.init();
    await client.setSession(session("session-1"));
    expect(onUpdate).not.toHaveBeenCalled();

    // The server accepted the access token.
    setAuth.mock.calls[0]![1]!(true);
    expect(onUpdate).toHaveBeenCalledWith(
      IS_AUTHENTICATED,
      {},
      expect.any(Function),
      expect.any(Function),
    );
    onUpdate.mock.calls[0]![2](false);

    await vi.waitFor(() =>
      expect(client.getSnapshot().isAuthenticated).toBe(false),
    );
    expect(signOut).toHaveBeenCalledOnce();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  test("stops watching the session when the server rejects the access token", async () => {
    const { client, convex } = makeClientWithConvex();
    const setAuth = vi.spyOn(convex, "setAuth").mockImplementation(() => {});
    const unsubscribe = vi.fn();
    vi.spyOn(convex, "onUpdate").mockReturnValue(unsubscribe as never);
    await client.init();
    await client.setSession(session("session-1"));
    const onChange = setAuth.mock.calls[0]![1]!;

    onChange(true);
    onChange(false);

    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  test("ignores the server's report about an earlier session", async () => {
    const { client, convex } = makeClientWithConvex();
    const setAuth = vi.spyOn(convex, "setAuth").mockImplementation(() => {});
    const onUpdate = vi.spyOn(convex, "onUpdate");
    await client.init();
    await client.setSession(session("session-1"));
    await client.setSession(session("session-2"));

    setAuth.mock.calls[0]![1]!(true);

    expect(onUpdate).not.toHaveBeenCalled();
  });

  test("leaves the auth of a ConvexReactClient to the React providers", async () => {
    const convex = new ConvexReactClient(NAMESPACE);
    convexClients.push(convex);
    const setAuth = vi.spyOn(convex, "setAuth").mockImplementation(() => {});
    const clearAuth = vi
      .spyOn(convex, "clearAuth")
      .mockImplementation(() => {});
    const client = new AuthClient({
      mode: "spa",
      convex,
      isAuthenticatedQuery: IS_AUTHENTICATED,
      authApi: {
        refreshSession: async () => ({ kind: "noSession" }),
        signOut: async () => {},
      },
      storage: new InMemoryStorage(),
      storageNamespace: NAMESPACE,
    });
    await client.init();

    await client.setSession(session("session-1"));
    await client.signOut();

    expect(setAuth).not.toHaveBeenCalled();
    expect(clearAuth).not.toHaveBeenCalled();
  });
});
