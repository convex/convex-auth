import { describe, expect, test } from "vitest";
import { normalizeClaudeProfile } from "./server.ts";

describe("normalizeClaudeProfile", () => {
  test("maps validated id_token claims to the profile", () => {
    const profile = normalizeClaudeProfile({
      sub: "user_01ABC",
      email: "user@example.com",
      email_verified: true,
      name: "A User",
    });
    expect(profile).toEqual({
      id: "user_01ABC",
      email: "user@example.com",
      emailVerified: true,
      name: "A User",
    });
  });

  test("treats an absent or false email_verified claim as unverified", () => {
    expect(
      normalizeClaudeProfile({
        sub: "user_01ABC",
        email: "user@example.com",
      }).emailVerified,
    ).toBe(false);
    expect(
      normalizeClaudeProfile({
        sub: "user_01ABC",
        email: "user@example.com",
        email_verified: false,
      }).emailVerified,
    ).toBe(false);
  });

  test("omits optional email and name when absent", () => {
    expect(normalizeClaudeProfile({ sub: "user_01ABC" })).toEqual({
      id: "user_01ABC",
      email: undefined,
      emailVerified: false,
      name: undefined,
    });
  });

  test("throws when there is no id_token to map", () => {
    expect(() => normalizeClaudeProfile(undefined)).toThrow(/no id_token/);
  });
});
