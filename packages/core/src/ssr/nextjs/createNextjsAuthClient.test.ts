import { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import type {
  AmbientSignInClient,
  AmbientSignInContext,
} from "../../browser/ambientSignInClient.ts";
import { InMemoryStorage, JWT_STORAGE_KEY } from "../../browser/storage.ts";
import { buildNextjsAuthClient } from "./createNextjsAuthClient.ts";

const URL = "https://happy-animal-123.convex.cloud";
// The suffix that NamespacedStorage adds to storage keys if the namespace is
// the URL constant.
const SUFFIX = "httpshappyanimal123convexcloud";

const API = {
  isAuthenticated: makeFunctionReference<"query">("auth:isAuthenticated"),
};

function stubConvex() {
  const convex = new ConvexReactClient(URL);
  const mutation = vi
    .spyOn(convex, "mutation")
    .mockResolvedValue("mutation-result" as never);
  return { convex, mutation };
}

function stubFetch(body: unknown) {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function captureContext(contexts: AmbientSignInContext[]): AmbientSignInClient {
  return {
    id: "probe",
    setup: (ctx) => {
      contexts.push(ctx);
    },
  };
}

describe("buildNextjsAuthClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  test("a refresh posts to the route in the refreshRoute option and stores the access token", async () => {
    const fetchMock = stubFetch({
      tokens: { accessToken: "access-2", userId: "user-1" },
    });
    const storage = new InMemoryStorage();
    const auth = buildNextjsAuthClient(
      {
        convex: stubConvex().convex,
        api: API,
        storage,
        refreshRoute: "/custom/refresh",
      },
      [],
    );
    await auth.init();

    const token = await auth.fetchAccessToken({ forceRefreshToken: true });

    expect(token).toBe("access-2");
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/custom/refresh",
      expect.objectContaining({ method: "POST" }),
    );
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBe("access-2");
  });

  test("a refresh response without a JSON body clears the session", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Bad Gateway", { status: 502 })),
    );
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const auth = buildNextjsAuthClient(
      { convex: stubConvex().convex, api: API, storage },
      [],
    );
    await auth.init();

    const token = await auth.fetchAccessToken({ forceRefreshToken: true });

    expect(token).toBeNull();
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBeNull();
  });

  test("sign-out posts to the route in the signOutRoute option and clears the session", async () => {
    const fetchMock = stubFetch({ tokens: null });
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const auth = buildNextjsAuthClient(
      {
        convex: stubConvex().convex,
        api: API,
        storage,
        signOutRoute: "/custom/signout",
      },
      [],
    );
    await auth.init();

    await auth.signOut();

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/custom/signout",
      expect.objectContaining({ method: "POST" }),
    );
    expect(auth.getAccessToken()).toBeNull();
    expect(storage.getItem(`${JWT_STORAGE_KEY}_${SUFFIX}`)).toBeNull();
  });

  test("a sign-in call posts to the route in the signInRoute option and sends the access token", async () => {
    const fetchMock = stubFetch({
      status: "success",
      value: "proxy-result",
      logLines: [],
    });
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const { convex, mutation } = stubConvex();
    const auth = buildNextjsAuthClient(
      { convex, api: API, storage, signInRoute: "/custom/signin" },
      [],
    );
    await auth.init();
    const signIn = makeFunctionReference<"mutation">("auth:signIn");

    const result = await auth.signInApi.mutation(signIn, {});

    expect(result).toBe("proxy-result");
    expect(mutation).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/custom/signin?path=/api/mutation");
    expect(new Headers(init.headers).get("Authorization")).toBe(
      "Bearer access-1",
    );
  });

  test("a sign-in action posts to the route in the signInRoute option", async () => {
    const fetchMock = stubFetch({
      status: "success",
      value: "proxy-result",
      logLines: [],
    });
    const auth = buildNextjsAuthClient(
      {
        convex: stubConvex().convex,
        api: API,
        storage: new InMemoryStorage(),
        signInRoute: "/custom/signin",
      },
      [],
    );
    const signIn = makeFunctionReference<"action">("auth:signIn");

    const result = await auth.signInApi.action(signIn, {});

    expect(result).toBe("proxy-result");
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/custom/signin?path=/api/action",
      expect.objectContaining({ method: "POST" }),
    );
  });

  test("a sign-in call after sign-out sends no access token", async () => {
    const fetchMock = stubFetch({
      status: "success",
      value: "proxy-result",
      logLines: [],
    });
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const auth = buildNextjsAuthClient(
      { convex: stubConvex().convex, api: API, storage },
      [],
    );
    await auth.init();
    const signIn = makeFunctionReference<"mutation">("auth:signIn");

    await auth.signInApi.mutation(signIn, {});
    await auth.signOut();
    await auth.signInApi.mutation(signIn, {});

    const authHeaders = fetchMock.mock.calls
      .filter(([url]) => url.startsWith("/auth/signin"))
      .map(([, init]) => new Headers(init.headers).get("Authorization"));
    expect(authHeaders).toEqual(["Bearer access-1", null]);
  });

  test("ambient sign-ins use the Convex client to call mutations that aren't sign-in functions", async () => {
    const { convex, mutation } = stubConvex();
    const contexts: AmbientSignInContext[] = [];
    buildNextjsAuthClient(
      { convex, api: API, storage: new InMemoryStorage() },
      [captureContext(contexts)],
    );
    const start = makeFunctionReference<"mutation">("auth:start");

    await contexts[0]!.convex.mutation(start, {});

    expect(mutation).toHaveBeenCalledExactlyOnceWith(start, {});
  });

  test("the replaceUrl function replaces the URL in the browser and in Next's router", () => {
    vi.useFakeTimers();
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      history: { state: { next: true }, replaceState },
      location: { href: "https://app.test/after" },
    });
    const contexts: AmbientSignInContext[] = [];
    buildNextjsAuthClient(
      { convex: stubConvex().convex, api: API, storage: new InMemoryStorage() },
      [captureContext(contexts)],
    );

    contexts[0]!.replaceUrl("/after");
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(
      { next: true },
      "",
      "/after",
    );
    vi.runAllTimers();
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      "https://app.test/after",
    );
  });

  test("keys the session by the deployment URL if the storageNamespace option is not given", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_${SUFFIX}`, "access-1");
    const auth = buildNextjsAuthClient(
      { convex: stubConvex().convex, api: API, storage },
      [],
    );

    await auth.init();

    expect(auth.getAccessToken()).toBe("access-1");
  });

  test("keys the session by the storageNamespace option if it is given", async () => {
    const storage = new InMemoryStorage();
    storage.setItem(`${JWT_STORAGE_KEY}_appone`, "access-1");
    const auth = buildNextjsAuthClient(
      {
        convex: stubConvex().convex,
        api: API,
        storage,
        storageNamespace: "app-one",
      },
      [],
    );

    await auth.init();

    expect(auth.getAccessToken()).toBe("access-1");
  });

  test("sets the convex and isAuthenticatedQuery properties from the options", () => {
    const { convex } = stubConvex();
    const auth = buildNextjsAuthClient(
      { convex, api: API, storage: new InMemoryStorage() },
      [],
    );

    expect(auth.convex).toBe(convex);
    expect(auth.isAuthenticatedQuery).toBe(API.isAuthenticated);
  });
});
