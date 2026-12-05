/**
 * Tests that `setupConvexAuth` passes its `accessTokenAlgorithm` to the core
 * component on a sign-in and on a refresh.
 *
 * Runs as an app with the core component installed, like `setup.test.ts`.
 * convex-test stands in for the deployment, and the release that this package
 * tests against cannot sign ML-DSA-44. Thus a core that asks for ML-DSA-44 is
 * refused, and the refusal is the proof that the option arrived. See
 * `component/accessTokenAlgorithm.test.ts`.
 *
 * @module
 */
import { convexTest } from "convex-test";
import {
  componentsGeneric,
  internalMutationGeneric,
  makeFunctionReference,
} from "convex/server";
import { v } from "convex/values";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { describe, expect, test } from "vitest";
import type { ComponentApi } from "../component/_generated/component.ts";
import type { CreateUserFn, RefreshResult, TokenBundle } from "../lib/types.ts";
import { registerCore } from "../testing/core.ts";
import { setupConvexAuth } from "./setup.ts";

const components = componentsGeneric() as unknown as {
  auth: ComponentApi<"auth">;
};

const authenticatedBy = (componentsGeneric() as unknown as { authTest: object })
  .authTest;

/** Echoes the `id` of the profile back as the app user id. */
const createUser = internalMutationGeneric({
  args: {
    method: v.object({
      name: v.string(),
      profile: v.any(),
    }),
  },
  returns: v.string(),
  handler: async (_ctx, args) => args.method.profile.id,
});

/**
 * The functions of an app that sets up the core with the given options: a
 * sign-up, and the `refreshSession` that the app exports.
 */
function appFunctions(options: {
  accessTokenAlgorithm?: "ES256" | "ML-DSA-44";
}) {
  const core = setupConvexAuth({ component: components.auth, ...options });
  const { authMutation } = core.bindMethod({
    name: "testMethod",
    createUser: makeFunctionReference<"mutation">(
      "testApp:createUser",
    ) as unknown as CreateUserFn<"testMethod", unknown, "users">,
  });
  const signUp = authMutation({
    args: { accountId: v.string() },
    returns: v.any(),
    handler: async (ctx, { accountId }) => {
      const { userId } = await ctx.convexAuth.createUser({
        profile: { id: accountId },
      });
      return await ctx.convexAuth.completeSignIn({
        userId,
        profile: { id: accountId },
        authenticatedBy,
      });
    },
  });
  return { signUp, refreshSession: core.refreshSession };
}

// The same app at three deploys: before the option, with ES256 named, and
// with ML-DSA-44. They share the component, thus one sees the sessions of
// another.
const byDefault = appFunctions({});
const es256 = appFunctions({ accessTokenAlgorithm: "ES256" });
const mlDsa = appFunctions({ accessTokenAlgorithm: "ML-DSA-44" });

const testApp = {
  createUser,
  signUpByDefault: byDefault.signUp,
  refreshByDefault: byDefault.refreshSession,
  signUpEs256: es256.signUp,
  refreshEs256: es256.refreshSession,
  signUpMlDsa: mlDsa.signUp,
  refreshMlDsa: mlDsa.refreshSession,
};

const modules = {
  "./_generated/api.ts": async () => ({}),
  "./testApp.ts": async () => testApp,
};

function setup() {
  const t = convexTest(undefined, modules);
  registerCore(t);
  return t;
}

const signUpRef = (name: "ByDefault" | "Es256" | "MlDsa") =>
  makeFunctionReference<"mutation", { accountId: string }, TokenBundle>(
    `testApp:signUp${name}`,
  );

const refreshRef = (name: "ByDefault" | "Es256" | "MlDsa") =>
  makeFunctionReference<"mutation", { refreshToken: string }, RefreshResult>(
    `testApp:refresh${name}`,
  );

/** What a deployment that cannot sign ML-DSA-44 says, in either wording. */
const CANNOT_SIGN_ML_DSA = /cannot sign ML-DSA/;

function expectEs256AccessToken(token: string) {
  expect(decodeProtectedHeader(token).alg).toBe("ES256");
  expect(decodeJwt(token).aud).toBe("convex-auth");
}

describe("setupConvexAuth accessTokenAlgorithm", () => {
  test.each(["ml-dsa-44", "ML-DSA-65", "RS256", null])(
    "%j fails when the app's modules load",
    (algorithm) => {
      expect(() =>
        setupConvexAuth({
          component: components.auth,
          accessTokenAlgorithm: algorithm as unknown as "ML-DSA-44",
        }),
      ).toThrow('The access-token algorithm must be "ES256" or "ML-DSA-44".');
    },
  );

  test.each(["ByDefault", "Es256"] as const)(
    "%s: a sign-in and a refresh mint ES256 tokens",
    async (name) => {
      const t = setup();
      const tokens = await t.mutation(signUpRef(name), { accountId: "alice" });
      expectEs256AccessToken(tokens.accessToken);

      const result = await t.mutation(refreshRef(name), {
        refreshToken: tokens.refreshToken,
      });
      if (result.kind !== "rotated")
        throw new Error("the refresh did not rotate");
      expectEs256AccessToken(result.tokens.accessToken);
    },
  );

  test("ML-DSA-44 reaches the component on a sign-in", async () => {
    const t = setup();
    await expect(
      t.mutation(signUpRef("MlDsa"), { accountId: "alice" }),
    ).rejects.toThrow(CANNOT_SIGN_ML_DSA);
  });

  test("ML-DSA-44 reaches the component on a refresh", async () => {
    const t = setup();
    // The session is from before the app moved to ML-DSA-44.
    const tokens = await t.mutation(signUpRef("ByDefault"), {
      accountId: "alice",
    });
    await expect(
      t.mutation(refreshRef("MlDsa"), { refreshToken: tokens.refreshToken }),
    ).rejects.toThrow(CANNOT_SIGN_ML_DSA);

    // The refused refresh did not redeem the token.
    const result = await t.mutation(refreshRef("ByDefault"), {
      refreshToken: tokens.refreshToken,
    });
    expect(result.kind).toBe("rotated");
  });
});
