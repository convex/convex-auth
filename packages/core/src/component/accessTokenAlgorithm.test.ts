/**
 * Tests that the core component signs its access tokens with the algorithm
 * that the app passes in.
 *
 * convex-test stands in for the deployment. The release that this package
 * tests against signs ES256 whatever it is asked, as a Convex backend that
 * predates the `algorithm` option of `ctx.auth.signJwt` does. Thus a request
 * for ML-DSA-44 is refused here, and the refusal is the proof that the
 * component asked for it. The ML-DSA-44 token itself is covered in
 * `lib/accessToken.test.ts`, with a signer that can sign it.
 *
 * @module
 */
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import {
  createLocalJWKSet,
  decodeJwt,
  decodeProtectedHeader,
  jwtVerify,
} from "jose";
import { api } from "./_generated/api.ts";
import schema from "./schema.ts";
import * as testApp from "./testApp.fixture.ts";
import { resolveTtlConfig } from "../lib/ttl.ts";

const modules = {
  ...import.meta.glob(["./**/*.ts", "!./**/*.fixture.ts"]),
  "./testApp.ts": async () => testApp,
};

const TTL = resolveTtlConfig({});
const CLAIMS = { method: "usernamePassword", profile: { name: "Alice" } };

/**
 * What a deployment that cannot sign ML-DSA-44 says. A backend that predates
 * the option makes the component say "This Convex backend cannot sign
 * ML-DSA-44 tokens yet". A backend that has the option, but not turned on,
 * says "This backend cannot sign ML-DSA tokens yet" itself.
 */
const CANNOT_SIGN_ML_DSA = /cannot sign ML-DSA/;

function setup() {
  return convexTest({ schema, modules });
}

type ConvexTestApi = ReturnType<typeof setup>;

async function createUser(t: ConvexTestApi) {
  const { userId } = await t.mutation(
    api.public._internal_dangerous_createUser,
    { claims: CLAIMS, createUserHandle: "testApp:createUser" },
  );
  return userId;
}

async function signIn(
  t: ConvexTestApi,
  userId: string,
  algorithm: { accessTokenAlgorithm?: "ES256" | "ML-DSA-44" },
) {
  return await t.mutation(api.public._internal_dangerous_signIn, {
    claims: CLAIMS,
    componentPath: "authPassword",
    userId,
    ...TTL,
    ...algorithm,
  });
}

async function refresh(
  t: ConvexTestApi,
  refreshToken: string,
  algorithm: { accessTokenAlgorithm?: "ES256" | "ML-DSA-44" },
) {
  return await t.mutation(api.public.refresh, {
    refreshToken,
    ...TTL,
    ...algorithm,
  });
}

async function rowCounts(t: ConvexTestApi) {
  return await t.run(async (ctx) => ({
    sessions: (await ctx.db.query("sessions").collect()).length,
    refreshTokens: (await ctx.db.query("refreshTokens").collect()).length,
  }));
}

/** Check that a token is the ES256 access token of before the option. */
async function expectEs256AccessToken(t: ConvexTestApi, token: string) {
  expect(decodeProtectedHeader(token).alg).toBe("ES256");
  expect(decodeJwt(token).aud).toBe("convex-auth");
  await jwtVerify(token, createLocalJWKSet(await t.jwks()), {
    audience: "convex-auth",
    algorithms: ["ES256"],
  });
}

describe("sign-in", () => {
  test.each([
    ["no algorithm", {}],
    ["ES256", { accessTokenAlgorithm: "ES256" as const }],
  ])("%s mints an ES256 token", async (_name, algorithm) => {
    const t = setup();
    const tokens = await signIn(t, await createUser(t), algorithm);
    await expectEs256AccessToken(t, tokens.accessToken);
  });

  test("ML-DSA-44 is asked of the deployment, and its refusal leaves no session", async () => {
    const t = setup();
    const userId = await createUser(t);
    await expect(
      signIn(t, userId, { accessTokenAlgorithm: "ML-DSA-44" }),
    ).rejects.toThrow(CANNOT_SIGN_ML_DSA);
    expect(await rowCounts(t)).toEqual({ sessions: 0, refreshTokens: 0 });
  });

  test("any other name is refused by the validator", async () => {
    const t = setup();
    const userId = await createUser(t);
    await expect(
      signIn(t, userId, {
        accessTokenAlgorithm: "ML-DSA-65" as unknown as "ML-DSA-44",
      }),
    ).rejects.toThrow(/Validator error/);
  });
});

describe("refresh", () => {
  test.each([
    ["no algorithm", {}],
    ["ES256", { accessTokenAlgorithm: "ES256" as const }],
  ])("%s mints an ES256 token", async (_name, algorithm) => {
    const t = setup();
    const { refreshToken } = await signIn(t, await createUser(t), {});
    const result = await refresh(t, refreshToken, algorithm);
    if (result.kind !== "rotated")
      throw new Error("the refresh did not rotate");
    await expectEs256AccessToken(t, result.tokens.accessToken);
  });

  test("ML-DSA-44 is asked of the deployment, and its refusal keeps the refresh token", async () => {
    const t = setup();
    const { refreshToken } = await signIn(t, await createUser(t), {});
    const before = await rowCounts(t);

    await expect(
      refresh(t, refreshToken, { accessTokenAlgorithm: "ML-DSA-44" }),
    ).rejects.toThrow(CANNOT_SIGN_ML_DSA);
    expect(await rowCounts(t)).toEqual(before);

    // The refused refresh did not redeem the token.
    const result = await refresh(t, refreshToken, {});
    expect(result.kind).toBe("rotated");
  });

  test("any other name is refused by the validator", async () => {
    const t = setup();
    const { refreshToken } = await signIn(t, await createUser(t), {});
    await expect(
      refresh(t, refreshToken, {
        accessTokenAlgorithm: "ml-dsa-44" as unknown as "ML-DSA-44",
      }),
    ).rejects.toThrow(/Validator error/);
  });
});
