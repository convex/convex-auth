/**
 * Tests the helpers `setupConvexAuth`'s `bindMethod` injects on
 * `ctx.convexAuth` for the handlers of a method.
 *
 * Runs as an app with the core component installed (the same harness shape as
 * `methods/oauth/componentBoundary.test.ts`): the real `setupConvexAuth` binds a
 * test method, whose `authMutation` exposes the helper under test as an
 * app function the suite can call with a chosen identity.
 *
 * @module
 */
import { convexTest } from "convex-test";
import {
  componentsGeneric,
  internalMutationGeneric,
  makeFunctionReference,
  type FunctionReference,
  type GenericDataModel,
  type GenericMutationCtx,
} from "convex/server";
import { v } from "convex/values";
import { describe, expect, test } from "vitest";
import type { ComponentApi } from "../component/_generated/component.ts";
import type { CreateUserFn, TokenBundle } from "../lib/types.ts";
import { registerCore, sessionIdentity, withSession } from "../testing/core.ts";
import { decodeJwt } from "jose";
import { setupConvexAuth } from "./setup.ts";
import { registerAttestationSigner } from "../lib/attestationSigner.fixture.ts";
import {
  SESSION_USER_ATTESTATION,
  AUTHENTICATED_USER_ATTESTATION,
} from "../lib/attestationKinds.ts";

const components = componentsGeneric() as unknown as {
  auth: ComponentApi<"auth">;
  authTest: {
    signer: {
      sign: FunctionReference<
        "mutation",
        "internal",
        { claims: unknown; expiresInSeconds: number },
        string
      >;
    };
  };
};

/**
 * Attest `userId` with the test signer at `authTest`, which stands for the
 * component of a sign-in method. The sessions record its path.
 */
async function attest(
  ctx: GenericMutationCtx<GenericDataModel>,
  userId: string,
) {
  return await ctx.runMutation(components.authTest.signer.sign, {
    claims: { aud: AUTHENTICATED_USER_ATTESTATION.audience, userId },
    expiresInSeconds: 1,
  });
}

/**
 * Stand-in for the app's user-creating callback. Like a minimal real app it
 * owns no users table, and just echoes the `id` of the profile back as the app
 * user id, so a test chooses the user id of a sign-up.
 */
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

const core = setupConvexAuth({ component: components.auth });

const { authMutation } = core.bindMethod({
  name: "testMethod",
  // The runtime value `bindMethod` needs is a reference it can turn into a
  // function handle; the cast supplies the type-level contract the app's
  // codegen would.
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
    return await ctx.convexAuth.createSession({
      authenticatedUser: await attest(ctx, userId),
      profile: { id: accountId },
    });
  },
});

// The fixture's createUser returns the `id` of the profile as the user id.
const signIn = authMutation({
  args: { accountId: v.string() },
  returns: v.any(),
  handler: async (ctx, { accountId }) =>
    await ctx.convexAuth.createSession({
      authenticatedUser: await attest(ctx, accountId),
      profile: {},
    }),
});

const revokeOtherSessions = authMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ctx.convexAuth.revokeOtherSessions();
    return null;
  },
});

// For testing only: never expose a function like this publicly. It lets any
// caller sign out any user, since `revokeAllSessions` does no authorization.
// A real flow proves ownership of the account first (see
// `completePasswordRecovery`).
const revokeAllSessions = authMutation({
  args: { userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await ctx.convexAuth.revokeAllSessions(userId);
    return null;
  },
});

const attestSessionUser = authMutation({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => await ctx.convexAuth.attestSessionUser(),
});

const testApp = {
  createUser,
  attestSessionUser,
  signUp,
  signIn,
  revokeOtherSessions,
  revokeAllSessions,
  // The core's own registered functions, exercised as an app would export them.
  isAuthenticated: core.isAuthenticated,
  signOut: core.signOut,
};

/**
 * The app's modules. convex-test takes the root directory from the first path
 * that contains `_generated`, so the `_generated/api.ts` entry only has to
 * exist.
 */
const modules = {
  "./_generated/api.ts": async () => ({}),
  "./testApp.ts": async () => testApp,
};

function setup() {
  const t = convexTest(undefined, modules);
  registerCore(t);
  registerAttestationSigner(t, "authTest");
  return t;
}

const signUpRef = makeFunctionReference<
  "mutation",
  { accountId: string },
  TokenBundle
>("testApp:signUp");

const signInRef = makeFunctionReference<
  "mutation",
  { accountId: string },
  TokenBundle
>("testApp:signIn");

const revokeOtherSessionsRef = makeFunctionReference<
  "mutation",
  Record<string, never>,
  null
>("testApp:revokeOtherSessions");

const revokeAllSessionsRef = makeFunctionReference<
  "mutation",
  { userId: string },
  null
>("testApp:revokeAllSessions");

/** The ids of the user's sessions, as the core lists them. */
async function sessionIdsOf(t: ReturnType<typeof setup>, userId: string) {
  const sessions = await t.run(
    async (ctx) =>
      await ctx.runQuery(components.auth.public.listSessions, { userId }),
  );
  return sessions.map((s) => s.sessionId);
}

const isAuthenticatedRef = makeFunctionReference<
  "query",
  Record<string, never>,
  boolean
>("testApp:isAuthenticated");

const signOutRef = makeFunctionReference<
  "mutation",
  { refreshToken: string },
  null
>("testApp:signOut");
const attestCurrentUserRef = makeFunctionReference<
  "mutation",
  Record<string, never>,
  string | null
>("testApp:attestSessionUser");

describe("ctx.convexAuth.attestSessionUser", () => {
  test("attests the user of the session of the real access token", async () => {
    const t = setup();
    const tokens = await t.mutation(signUpRef, { accountId: "alice" });
    const attestation = await withSession(t, tokens).mutation(
      attestCurrentUserRef,
      {},
    );
    expect(decodeJwt(attestation!)).toMatchObject({
      aud: SESSION_USER_ATTESTATION.audience,
      iss: `${process.env.CONVEX_CLOUD_URL}/components/auth`,
      userId: "alice",
    });
  });

  test("returns null for a session that no longer exists", async () => {
    const t = setup();
    const tokens = await t.mutation(signUpRef, { accountId: "alice" });
    await t.mutation(signOutRef, { refreshToken: tokens.refreshToken });
    expect(
      await withSession(t, tokens).mutation(attestCurrentUserRef, {}),
    ).toBeNull();
  });

  test("returns null with no auth token", async () => {
    const t = setup();
    expect(await t.mutation(attestCurrentUserRef, {})).toBeNull();
  });

  test("returns null for a token that the deployment did not sign", async () => {
    const t = setup();
    const tokens = await t.mutation(signUpRef, { accountId: "alice" });
    // convex-test does not sign the token of `withIdentity`.
    expect(
      await t
        .withIdentity(sessionIdentity(tokens))
        .mutation(attestCurrentUserRef, {}),
    ).toBeNull();
  });
});

describe("ctx.convexAuth.revokeOtherSessions", () => {
  test("revokes every session of the user but the caller's", async () => {
    const t = setup();
    const bundle = await t.mutation(signUpRef, { accountId: "alice" });
    await t.mutation(signInRef, { accountId: "alice" });
    await t.mutation(signInRef, { accountId: "alice" });

    await t
      .withIdentity(sessionIdentity(bundle))
      .mutation(revokeOtherSessionsRef, {});
    expect(await sessionIdsOf(t, bundle.userId)).toEqual([
      sessionIdentity(bundle).subject,
    ]);
  });

  test("leaves the sessions of other users alone", async () => {
    const t = setup();
    const bundle = await t.mutation(signUpRef, { accountId: "alice" });
    await t.mutation(signInRef, { accountId: "alice" });
    const bobBundle = await t.mutation(signUpRef, { accountId: "bob" });
    const bobOther = await t.mutation(signInRef, { accountId: "bob" });

    await t
      .withIdentity(sessionIdentity(bundle))
      .mutation(revokeOtherSessionsRef, {});
    expect(await sessionIdsOf(t, bundle.userId)).toEqual([
      sessionIdentity(bundle).subject,
    ]);
    expect((await sessionIdsOf(t, bobBundle.userId)).sort()).toEqual(
      [
        sessionIdentity(bobBundle).subject,
        sessionIdentity(bobOther).subject,
      ].sort(),
    );
  });

  test("revokes nothing when the caller is not signed in", async () => {
    const t = setup();
    const bundle = await t.mutation(signUpRef, { accountId: "alice" });
    const other = await t.mutation(signInRef, { accountId: "alice" });

    await t.mutation(revokeOtherSessionsRef, {});
    expect((await sessionIdsOf(t, bundle.userId)).sort()).toEqual(
      [sessionIdentity(bundle).subject, sessionIdentity(other).subject].sort(),
    );
  });

  test("revokes nothing for a subject that is no session", async () => {
    const t = setup();
    const bundle = await t.mutation(signUpRef, { accountId: "alice" });
    const other = await t.mutation(signInRef, { accountId: "alice" });

    await t
      .withIdentity({ subject: bundle.userId })
      .mutation(revokeOtherSessionsRef, {});
    expect((await sessionIdsOf(t, bundle.userId)).sort()).toEqual(
      [sessionIdentity(bundle).subject, sessionIdentity(other).subject].sort(),
    );
  });
});

describe("ctx.convexAuth.revokeAllSessions", () => {
  test("revokes every session of the user, the caller's included", async () => {
    const t = setup();
    const bundle = await t.mutation(signUpRef, { accountId: "alice" });
    await t.mutation(signInRef, { accountId: "alice" });

    await t
      .withIdentity(sessionIdentity(bundle))
      .mutation(revokeAllSessionsRef, { userId: bundle.userId });
    expect(await sessionIdsOf(t, bundle.userId)).toEqual([]);
  });

  test("needs no signed-in caller", async () => {
    const t = setup();
    const bundle = await t.mutation(signUpRef, { accountId: "alice" });

    await t.mutation(revokeAllSessionsRef, { userId: bundle.userId });
    expect(await sessionIdsOf(t, bundle.userId)).toEqual([]);
  });

  test("leaves the sessions of other users alone", async () => {
    const t = setup();
    const alice = await t.mutation(signUpRef, { accountId: "alice" });
    const bob = await t.mutation(signUpRef, { accountId: "bob" });

    await t.mutation(revokeAllSessionsRef, { userId: alice.userId });
    expect(await sessionIdsOf(t, alice.userId)).toEqual([]);
    expect(await sessionIdsOf(t, bob.userId)).toEqual([
      sessionIdentity(bob).subject,
    ]);
  });

  test("does nothing for a user with no sessions", async () => {
    const t = setup();
    await t.mutation(revokeAllSessionsRef, { userId: "nobody" });
    expect(await sessionIdsOf(t, "nobody")).toEqual([]);
  });
});

describe("isAuthenticated", () => {
  test("is false for a caller with no identity", async () => {
    const t = setup();
    expect(await t.query(isAuthenticatedRef, {})).toBe(false);
  });

  test("is false for a subject that is no session", async () => {
    const t = setup();
    expect(
      await t
        .withIdentity({ subject: "not-a-session-id" })
        .query(isAuthenticatedRef, {}),
    ).toBe(false);
  });

  test("is true while the session is live, and false once it is revoked", async () => {
    const t = setup();
    const bundle = await t.mutation(signUpRef, { accountId: "alice" });
    const caller = t.withIdentity(sessionIdentity(bundle));
    expect(await caller.query(isAuthenticatedRef, {})).toBe(true);

    await t.mutation(signOutRef, { refreshToken: bundle.refreshToken });

    // The JWT is untouched and still verifies; the session is what died.
    expect(await caller.query(isAuthenticatedRef, {})).toBe(false);
  });
});

describe("setupConvexAuth", () => {
  test("rejects an invalid lifetime configuration when it is set up", () => {
    expect(() =>
      setupConvexAuth({
        component: components.auth,
        refreshInactivityTimeoutSeconds: 2 * 60 * 60,
        sessionMaxLifetimeSeconds: 60 * 60,
      }),
    ).toThrow(/at most the session max lifetime/i);
  });
});
