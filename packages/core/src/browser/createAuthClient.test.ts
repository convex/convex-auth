import { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { OAUTH_ACTIONS_KEY } from "../methods/oauth/client.ts";
import type {
  AmbientSignInClient,
  AmbientSignInContext,
} from "./ambientSignInClient.ts";
import { buildSpaAuthClient, createAuthClient } from "./createAuthClient.ts";
import {
  InMemoryStorage,
  JWT_STORAGE_KEY,
  REFRESH_TOKEN_STORAGE_KEY,
} from "./storage.ts";

const URL = "https://happy-animal-123.convex.cloud";
// The suffix that NamespacedStorage adds to storage keys for URL.
const SUFFIX = "httpshappyanimal123convexcloud";

const API = {
  refreshSession: makeFunctionReference<"mutation">("auth:refreshSession"),
  signOut: makeFunctionReference<"mutation">("auth:signOut"),
  isAuthenticated: makeFunctionReference<"query">("auth:isAuthenticated"),
};

/**
 * Returns a `ConvexReactClient` with stubs for its `mutation` and `action`
 * methods.
 */
function stubConvex(
  options?: ConstructorParameters<typeof ConvexReactClient>[1],
) {
  const convex = new ConvexReactClient(URL, options);
  const mutation = vi
    .spyOn(convex, "mutation")
    .mockResolvedValue("mutation-result" as never);
  const action = vi
    .spyOn(convex, "action")
    .mockResolvedValue("action-result" as never);
  return { convex, mutation, action };
}

/**
 * Replaces the global `fetch` with a mock and returns the mock. The mock
 * answers with a successful Convex response that holds the given value and
 * log lines.
 */
function stubDeployment(value: unknown, logLines: string[] = []) {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ status: "success", value, logLines }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/**
 * Returns an ambient sign-in whose setup saves its context to the given
 * array.
 */
function captureContext(contexts: AmbientSignInContext[]): AmbientSignInClient {
  return {
    id: "probe",
    setup: (ctx) => {
      contexts.push(ctx);
    },
  };
}

describe("buildSpaAuthClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("a refresh calls the refreshSession mutation over HTTP with the stored refresh token", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");
    const fetchMock = stubDeployment({ kind: "noSession" });
    const { convex, mutation } = stubConvex();
    const auth = buildSpaAuthClient({ convex, api: API, storage }, []);
    await auth.init();

    await auth.fetchAccessToken({ forceRefreshToken: true });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${URL}/api/mutation`);
    expect(JSON.parse(init.body as string)).toMatchObject({
      path: "auth:refreshSession",
      args: [{ refreshToken: "refresh-1" }],
    });
    expect(mutation).not.toHaveBeenCalled();
  });

  test("sign-out calls the signOut mutation over HTTP and clears the session", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    storage.setItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");
    const fetchMock = stubDeployment(null);
    const { convex, mutation } = stubConvex();
    const auth = buildSpaAuthClient({ convex, api: API, storage }, []);
    await auth.init();

    await auth.signOut();

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${URL}/api/mutation`);
    expect(JSON.parse(init.body as string)).toMatchObject({
      path: "auth:signOut",
      args: [{ refreshToken: "refresh-1" }],
    });
    expect(mutation).not.toHaveBeenCalled();
    expect(auth.getSnapshot().isAuthenticated).toBe(false);
  });

  test("the HTTP client logs through the logger of the Convex client", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${REFRESH_TOKEN_STORAGE_KEY}_${SUFFIX}`, "refresh-1");
    stubDeployment({ kind: "noSession" }, ["[LOG] 'refreshing'"]);
    const logger = {
      logVerbose: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const { convex } = stubConvex({ logger });
    const auth = buildSpaAuthClient({ convex, api: API, storage }, []);
    await auth.init();

    await auth.fetchAccessToken({ forceRefreshToken: true });

    expect(logger.log).toHaveBeenCalledWith(
      expect.stringContaining("auth:refreshSession"),
      expect.any(String),
      "'refreshing'",
    );
  });

  test("the signInApi property calls sign-in functions through the Convex client", async () => {
    const { convex, mutation, action } = stubConvex();
    const auth = buildSpaAuthClient(
      { convex, api: API, storage: new InMemoryStorage() },
      [],
    );
    const signInMutation = makeFunctionReference<"mutation">("auth:signIn");
    const signInAction = makeFunctionReference<"action">("auth:signInAction");

    await expect(
      auth.signInApi.mutation(signInMutation as never, { code: "1" } as never),
    ).resolves.toBe("mutation-result");
    await expect(
      auth.signInApi.action(signInAction as never, { code: "2" } as never),
    ).resolves.toBe("action-result");

    expect(mutation).toHaveBeenCalledWith(signInMutation, { code: "1" });
    expect(action).toHaveBeenCalledWith(signInAction, { code: "2" });
  });

  test("runs the setup of the given ambient sign-ins", () => {
    const contexts: AmbientSignInContext[] = [];
    buildSpaAuthClient(
      {
        convex: stubConvex().convex,
        api: API,
        storage: new InMemoryStorage(),
      },
      [captureContext(contexts)],
    );

    expect(contexts).toHaveLength(1);
  });

  test("ambient sign-ins call mutations other than sign-in functions through the Convex client", async () => {
    const contexts: AmbientSignInContext[] = [];
    const { convex, mutation } = stubConvex();
    buildSpaAuthClient({ convex, api: API, storage: new InMemoryStorage() }, [
      captureContext(contexts),
    ]);
    const verify = makeFunctionReference<"mutation">("auth:verify");

    await expect(
      contexts[0]!.convex.mutation(verify, { code: "1" }),
    ).resolves.toBe("mutation-result");

    expect(mutation).toHaveBeenCalledWith(verify, { code: "1" });
  });

  test("uses localStorage if the storage option is not given", async () => {
    const localStorage = new InMemoryStorage();
    localStorage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    vi.stubGlobal("window", { localStorage });
    const auth = buildSpaAuthClient(
      { convex: stubConvex().convex, api: API },
      [],
    );

    await auth.init();

    expect(auth.getAccessToken()).toBe("access-1");
  });

  test("keys the session by the deployment URL if the storageNamespace option is not given", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const auth = buildSpaAuthClient(
      { convex: stubConvex().convex, api: API, storage },
      [],
    );

    await auth.init();

    expect(auth.getAccessToken()).toBe("access-1");
  });

  test("keys the session by the storageNamespace option if it is given", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_custom`, "access-1");
    const auth = buildSpaAuthClient(
      {
        convex: stubConvex().convex,
        api: API,
        storage,
        storageNamespace: "custom",
      },
      [],
    );

    await auth.init();

    expect(auth.getAccessToken()).toBe("access-1");
  });

  test("sets the convex and isAuthenticatedQuery properties from the options", () => {
    const { convex } = stubConvex();
    const auth = buildSpaAuthClient(
      { convex, api: API, storage: new InMemoryStorage() },
      [],
    );

    expect(auth.convex).toBe(convex);
    expect(auth.isAuthenticatedQuery).toBe(API.isAuthenticated);
  });
});

describe("createAuthClient", () => {
  test("registers the oauth ambient sign-in", () => {
    const auth = createAuthClient({
      convex: stubConvex().convex,
      api: API,
      storage: new InMemoryStorage(),
    });

    expect(
      auth.ambientSignInValues("oauth").get(OAUTH_ACTIONS_KEY),
    ).toBeDefined();
  });
});
