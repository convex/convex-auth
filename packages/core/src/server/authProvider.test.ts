import { afterEach, describe, expect, test, vi } from "vitest";
import type { AccessTokenAlgorithm } from "../lib/accessToken.ts";
import { convexAuthProvider } from "./authProvider.ts";

describe("convexAuthProvider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("trusts the tokens the auth component mints", () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "https://happy-otter-123.convex.cloud");
    expect(convexAuthProvider()).toEqual({
      type: "customJwt",
      applicationID: "convex-auth",
      issuer: "https://happy-otter-123.convex.cloud/components/auth",
      jwks: "https://happy-otter-123.convex.cloud/.well-known/jwks.json",
      algorithm: "ES256",
    });
  });

  test("throws without CONVEX_CLOUD_URL", () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "");
    expect(() => convexAuthProvider()).toThrow("CONVEX_CLOUD_URL");
  });

  test.each([[{}], [{ algorithm: "ES256" as const }]])(
    "%j is the provider of before the option",
    (options) => {
      vi.stubEnv("CONVEX_CLOUD_URL", "https://happy-otter-123.convex.cloud");
      expect(convexAuthProvider(options)).toStrictEqual(convexAuthProvider());
    },
  );

  test("ML-DSA-44 has its own audience and its own key set", () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "https://happy-otter-123.convex.cloud");
    expect(convexAuthProvider({ algorithm: "ML-DSA-44" })).toStrictEqual({
      type: "customJwt",
      applicationID: "convex-auth-ml-dsa-44",
      issuer: "https://happy-otter-123.convex.cloud/components/auth",
      jwks: "https://happy-otter-123.convex.cloud/.well-known/jwks.json?alg=ML-DSA-44",
      algorithm: "ML-DSA-44",
    });
  });

  test("an app can list both: one issuer, two audiences", () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "https://happy-otter-123.convex.cloud");
    const es256 = convexAuthProvider();
    const mlDsa = convexAuthProvider({ algorithm: "ML-DSA-44" });
    if (!("issuer" in es256)) throw new Error("not a customJwt provider");
    expect(mlDsa.issuer).toBe(es256.issuer);
    expect(mlDsa.applicationID).not.toBe(es256.applicationID);
    expect(mlDsa.jwks).not.toBe(es256.jwks);
  });

  test("the algorithm can come from a variable", () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "https://happy-otter-123.convex.cloud");
    const algorithms: AccessTokenAlgorithm[] = ["ES256", "ML-DSA-44"];
    expect(
      algorithms.map((algorithm) => convexAuthProvider({ algorithm })),
    ).toMatchObject([{ algorithm: "ES256" }, { algorithm: "ML-DSA-44" }]);
  });

  test.each(["ml-dsa-44", "ML-DSA-65", "RS256"])("%j is refused", (name) => {
    vi.stubEnv("CONVEX_CLOUD_URL", "https://happy-otter-123.convex.cloud");
    expect(() =>
      convexAuthProvider({ algorithm: name as unknown as "ML-DSA-44" }),
    ).toThrow('The access-token algorithm must be "ES256" or "ML-DSA-44".');
  });
});
