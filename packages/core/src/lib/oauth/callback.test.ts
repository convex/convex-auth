import { afterEach, describe, expect, test, vi } from "vitest";
import { OAUTH_CODE_PARAM } from "../oauthParams.ts";
import {
  exchangeCode,
  runCallback,
  type ClaimedRequest,
  type TokenEndpointAuthMethod,
} from "./callback.ts";

const TOKEN_ENDPOINT = "https://provider.example/token";
const USER_INFO_ENDPOINT = "https://provider.example/me";

const exchangeArgs = {
  tokenEndpoint: TOKEN_ENDPOINT,
  code: "auth-code-1",
  callbackUrl: "https://test.convex.site/oauth/test/callback",
  codeVerifier: "verifier-1",
  clientId: "test-client-id",
  clientSecret: "test-client-secret",
};

/**
 * Stub global `fetch` so the token endpoint answers with an access token and
 * the userinfo endpoint with a profile. Returns the recorded token requests.
 */
function stubTokenEndpoint(): { headers: Headers; body: URLSearchParams }[] {
  const tokenRequests: { headers: Headers; body: URLSearchParams }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = input.toString();
      if (url === TOKEN_ENDPOINT) {
        tokenRequests.push({
          headers: new Headers(init?.headers),
          body: new URLSearchParams(init?.body as URLSearchParams),
        });
        return Response.json({ access_token: "access-token-1" });
      }
      if (url === USER_INFO_ENDPOINT) {
        return Response.json({ id: "user-1" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );
  return tokenRequests;
}

/** Decode an HTTP Basic header into "<id>:<secret>", each still form-urlencoded. */
function decodedBasicHeader(headers: Headers): string {
  const header = headers.get("Authorization");
  expect(header).toMatch(/^Basic /);
  return atob(header!.slice("Basic ".length));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("exchangeCode", () => {
  test.each([undefined, "client_secret_post"] as const)(
    "sends the credentials in the body for %s",
    async (tokenEndpointAuthMethod) => {
      const [request] = await exchangeAndRecord(tokenEndpointAuthMethod);

      expect(request.headers.has("Authorization")).toBe(false);
      // The same body, in the same order, as before the option existed.
      expect([...request.body]).toEqual([
        ["grant_type", "authorization_code"],
        ["code", "auth-code-1"],
        ["client_id", "test-client-id"],
        ["client_secret", "test-client-secret"],
        ["redirect_uri", "https://test.convex.site/oauth/test/callback"],
        ["code_verifier", "verifier-1"],
      ]);
    },
  );

  test("sends the credentials in a Basic header for client_secret_basic", async () => {
    const [request] = await exchangeAndRecord("client_secret_basic");

    expect(decodedBasicHeader(request.headers)).toBe(
      "test-client-id:test-client-secret",
    );
    expect(request.body.has("client_id")).toBe(false);
    expect(request.body.has("client_secret")).toBe(false);
  });

  test("keeps the rest of the body the same under client_secret_basic", async () => {
    const [request] = await exchangeAndRecord("client_secret_basic");

    expect(Object.fromEntries(request.body)).toEqual({
      grant_type: "authorization_code",
      code: "auth-code-1",
      redirect_uri: "https://test.convex.site/oauth/test/callback",
      code_verifier: "verifier-1",
    });
    expect(request.headers.get("Content-Type")).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(request.headers.get("Accept")).toBe("application/json");
  });

  test("form-urlencodes the id and secret before joining them", async () => {
    // A colon in the id would otherwise split the pair in the wrong place,
    // which is why RFC 6749 section 2.3.1 has both encoded.
    const tokenRequests = stubTokenEndpoint();
    await exchangeCode({
      ...exchangeArgs,
      clientId: "id:with colon",
      clientSecret: "s3cr+t/%~",
      tokenEndpointAuthMethod: "client_secret_basic",
    });

    expect(decodedBasicHeader(tokenRequests[0].headers)).toBe(
      "id%3Awith+colon:s3cr%2Bt%2F%25%7E",
    );
  });

  test("leaves letters, digits and -._ as they are under client_secret_basic", async () => {
    const tokenRequests = stubTokenEndpoint();
    await exchangeCode({
      ...exchangeArgs,
      clientId: "Abc-123_x.y",
      clientSecret: "Zz9-_.",
      tokenEndpointAuthMethod: "client_secret_basic",
    });

    expect(decodedBasicHeader(tokenRequests[0].headers)).toBe(
      "Abc-123_x.y:Zz9-_.",
    );
  });
});

describe("runCallback", () => {
  test("passes the provider's token endpoint auth method to the exchange", async () => {
    const tokenRequests = stubTokenEndpoint();
    const request: ClaimedRequest = {
      stateHash: "state-hash",
      redirectTo: "https://app.example.com/after",
      callbackUrl: exchangeArgs.callbackUrl,
      codeVerifier: exchangeArgs.codeVerifier,
    };

    const response = await runCallback({
      path: "/oauth/test/callback",
      params: {
        state: "state-1",
        code: exchangeArgs.code,
        error: null,
        errorDescription: null,
      },
      claim: async () => ({ expired: false, ...request }),
      mintTicket: async () => null,
      exchangeConfig: () => ({
        providerName: "test",
        tokenEndpoint: TOKEN_ENDPOINT,
        clientId: exchangeArgs.clientId,
        clientSecret: () => exchangeArgs.clientSecret,
        tokenEndpointAuthMethod: "client_secret_basic",
        userInfoEndpoints: { profile: USER_INFO_ENDPOINT },
      }),
      redirectStatus: 302,
    });

    const location = new URL(response.headers.get("Location")!);
    expect(location.searchParams.has(OAUTH_CODE_PARAM)).toBe(true);
    expect(decodedBasicHeader(tokenRequests[0].headers)).toBe(
      "test-client-id:test-client-secret",
    );
    expect(tokenRequests[0].body.has("client_secret")).toBe(false);
  });
});

async function exchangeAndRecord(
  tokenEndpointAuthMethod: TokenEndpointAuthMethod | undefined,
) {
  const tokenRequests = stubTokenEndpoint();
  await exchangeCode({ ...exchangeArgs, tokenEndpointAuthMethod });
  expect(tokenRequests).toHaveLength(1);
  return tokenRequests;
}
