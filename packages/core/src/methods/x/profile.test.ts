import { convexTest } from "convex-test";
import { makeFunctionReference, queryGeneric } from "convex/server";
import { describe, expect, test } from "vitest";
import { normalizeXProfile, vXProfile, type XProfile } from "./server.ts";

type XUserInfo = NonNullable<Parameters<typeof normalizeXProfile>[0]>;

const ID = "1460283925";
const AVATAR = "https://pbs.twimg.com/profile_images/1/abc_normal.jpg";

/**
 * Call `normalizeXProfile` with a fake `/2/users/me` response, which X wraps
 * in `data`. The cast lets tests feed loose and partial responses to exercise
 * the defensive paths.
 */
function normalize(data: Record<string, unknown>) {
  return normalizeXProfile({ user: { data } } as XUserInfo);
}

/**
 * A query that takes the profile under `vXProfile`, the way an app's user
 * callback declares it. convex-test validates the arguments, so a profile the
 * validator rejects fails the call.
 */
const testApp = {
  acceptProfile: queryGeneric({
    args: { profile: vXProfile },
    handler: async () => null,
  }),
};

const acceptProfile = makeFunctionReference<
  "query",
  { profile: XProfile },
  null
>("testApp:acceptProfile");

function acceptedProfile(profile: XProfile) {
  // convex-test takes the root directory from the first path that contains
  // `_generated`, so the `_generated/api.ts` entry only has to exist.
  const t = convexTest(undefined, {
    "./_generated/api.ts": async () => ({}),
    "./testApp.ts": async () => testApp,
  });
  return t.query(acceptProfile, { profile });
}

describe("normalizeXProfile", () => {
  test("maps every field X returns", () => {
    expect(
      normalize({
        id: ID,
        username: "nelly",
        name: "Nelly",
        profile_image_url: AVATAR,
        confirmed_email: "nelly@example.com",
      }),
    ).toEqual({
      id: ID,
      username: "nelly",
      name: "Nelly",
      email: "nelly@example.com",
      emailVerified: true,
      avatarUrl: AVATAR,
    });
  });

  test("falls back to the username when the name is empty", () => {
    expect(normalize({ id: ID, username: "nelly", name: "" }).name).toBe(
      "nelly",
    );
  });

  test("leaves the email out when X sends none", () => {
    const profile = normalize({ id: ID, username: "nelly", name: "Nelly" });
    expect(profile.email).toBeUndefined();
    expect(profile.emailVerified).toBe(false);
  });

  test("treats an empty email as no email", () => {
    const profile = normalize({
      id: ID,
      username: "nelly",
      name: "Nelly",
      confirmed_email: "",
    });
    expect(profile.email).toBeUndefined();
    expect(profile.emailVerified).toBe(false);
  });

  test("leaves the avatar out when X sends none", () => {
    expect(
      normalize({ id: ID, username: "nelly", name: "Nelly" }).avatarUrl,
    ).toBeUndefined();
  });

  test("ignores the response's own `verified` flag", () => {
    // On X, `verified` is the blue check, not a verified email.
    const profile = normalize({
      id: ID,
      username: "nelly",
      name: "Nelly",
      verified: true,
    });
    expect(profile.emailVerified).toBe(false);
  });

  test("throws when the user response is missing", () => {
    expect(() => normalizeXProfile(undefined)).toThrow(/user\.data/);
    expect(() => normalizeXProfile({} as XUserInfo)).toThrow(/user\.data/);
    expect(() => normalizeXProfile({ user: {} })).toThrow(/user\.data/);
  });

  test("throws when the id is missing", () => {
    expect(() => normalize({ username: "nelly" })).toThrow(
      /missing a valid id/,
    );
  });

  test("throws when the id is a number", () => {
    expect(() => normalize({ id: 1460283925, username: "nelly" })).toThrow(
      /missing a valid id/,
    );
  });

  test("throws when the id is not a string of digits", () => {
    for (const id of ["", "abc", "12a", "-1", " 1"]) {
      expect(() => normalize({ id, username: "nelly" })).toThrow(
        /missing a valid id/,
      );
    }
  });

  test("produces a profile that passes vXProfile", async () => {
    const profiles = [
      normalize({ id: ID, username: "nelly", name: "Nelly" }),
      normalize({
        id: ID,
        username: "nelly",
        name: "Nelly",
        profile_image_url: AVATAR,
        confirmed_email: "nelly@example.com",
      }),
    ];
    for (const profile of profiles) {
      await expect(acceptedProfile(profile)).resolves.toBeNull();
    }
  });

  test("produces a profile that fails vXProfile without a username", async () => {
    await expect(acceptedProfile(normalize({ id: ID }))).rejects.toThrow(
      /username/,
    );
  });
});
