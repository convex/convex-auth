import { convexTest } from "convex-test";
import { makeFunctionReference, queryGeneric } from "convex/server";
import { describe, expect, test } from "vitest";
import {
  normalizeFacebookProfile,
  vFacebookProfile,
  type FacebookProfile,
} from "./server.ts";

type FacebookUserInfo = NonNullable<
  Parameters<typeof normalizeFacebookProfile>[0]
>;

/** An app-scoped user id, which Facebook returns as a numeric string. */
const ID = "10223456789012345";

const PICTURE_URL =
  "https://platform-lookaside.fbsbx.com/platform/profilepic/?asid=10223456789012345&height=50&width=50";

/**
 * Call `normalizeFacebookProfile` with a fake `/me` response. The cast lets
 * tests feed loose and partial responses to exercise the defensive paths.
 */
function normalize(user: Record<string, unknown>) {
  return normalizeFacebookProfile({ user } as FacebookUserInfo);
}

/**
 * A query that takes the profile under `vFacebookProfile`, the way an app's
 * user callback declares it. convex-test validates the arguments, so a profile
 * the validator rejects fails the call.
 */
const testApp = {
  acceptProfile: queryGeneric({
    args: { profile: vFacebookProfile },
    handler: async () => null,
  }),
};

const acceptProfile = makeFunctionReference<
  "query",
  { profile: FacebookProfile },
  null
>("testApp:acceptProfile");

function acceptedProfile(profile: FacebookProfile) {
  // convex-test takes the root directory from the first path that contains
  // `_generated`, so the `_generated/api.ts` entry only has to exist.
  const t = convexTest(undefined, {
    "./_generated/api.ts": async () => ({}),
    "./testApp.ts": async () => testApp,
  });
  return t.query(acceptProfile, { profile });
}

describe("normalizeFacebookProfile", () => {
  test("maps the id, name, email and picture", () => {
    const profile = normalize({
      id: ID,
      name: "Nelly Example",
      email: "nelly@example.com",
      picture: {
        data: {
          height: 50,
          is_silhouette: false,
          url: PICTURE_URL,
          width: 50,
        },
      },
    });
    expect(profile).toEqual({
      id: ID,
      name: "Nelly Example",
      email: "nelly@example.com",
      avatarUrl: PICTURE_URL,
    });
  });

  test("leaves the email out when Facebook returns none", () => {
    for (const email of [undefined, null, ""]) {
      const profile = normalize({ id: ID, name: "Nelly Example", email });
      expect(profile.email).toBeUndefined();
    }
  });

  test("leaves the name out when Facebook returns none", () => {
    for (const name of [undefined, null, ""]) {
      const profile = normalize({ id: ID, name });
      expect(profile.name).toBeUndefined();
    }
  });

  test("leaves the avatar out when the picture is missing or partial", () => {
    for (const picture of [
      undefined,
      null,
      {},
      { data: null },
      { data: {} },
      { data: { url: "" } },
    ]) {
      const profile = normalize({ id: ID, picture });
      expect(profile.avatarUrl).toBeUndefined();
    }
  });

  test("throws when the user response is missing", () => {
    expect(() => normalizeFacebookProfile({} as FacebookUserInfo)).toThrow(
      /missing the `user` entry/,
    );
    expect(() => normalizeFacebookProfile(undefined)).toThrow(
      /missing the `user` entry/,
    );
  });

  test("throws when the id is missing or empty", () => {
    for (const id of [undefined, null, ""]) {
      expect(() => normalize({ id, name: "Nelly Example" })).toThrow(
        /missing an id/,
      );
    }
  });

  test("throws when the id is not a string", () => {
    expect(() => normalize({ id: 42, name: "Nelly Example" })).toThrow(
      /missing an id/,
    );
  });

  test("produces a profile that passes vFacebookProfile", async () => {
    const profiles = [
      normalize({ id: ID }),
      normalize({
        id: ID,
        name: "Nelly Example",
        email: "nelly@example.com",
        picture: { data: { url: PICTURE_URL } },
      }),
    ];
    for (const profile of profiles) {
      await expect(acceptedProfile(profile)).resolves.toBeNull();
    }
  });
});
