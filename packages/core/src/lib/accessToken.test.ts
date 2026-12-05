import type { SignJwtOptions } from "convex/server";
import { describe, expect, test } from "vitest";
import {
  accessTokenAudience,
  accessTokenSignArgs,
  type AccessTokenSignArgs,
  resolveAccessTokenAlgorithm,
  signAccessToken,
} from "./accessToken.ts";

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function jsonPart(value: unknown): string {
  return base64url(encoder.encode(JSON.stringify(value)));
}

/** A token with the given header. Nothing here checks its signature. */
function handMadeToken(header: unknown): string {
  const claims = {
    sub: "session-1",
    aud: "convex-auth",
    iss: "https://some-deployment.convex.cloud/components/auth",
  };
  const signature = base64url(new Uint8Array(64).fill(7));
  return `${jsonPart(header)}.${jsonPart(claims)}.${signature}`;
}

const ES256_HEADER = { alg: "ES256", kid: "key-1", typ: "JWT" };

/**
 * ML-DSA-44 keys, or `null` on a runtime whose WebCrypto has no ML-DSA.
 * Node.js has it from version 24.7.
 */
const mlDsaKeys = await crypto.subtle
  .generateKey({ name: "ML-DSA-44" }, false, ["sign", "verify"])
  .then(
    (keys) => keys as CryptoKeyPair,
    () => null,
  );

// Without this, a CI runtime that lost ML-DSA would skip the test that checks
// a real ML-DSA-44 signature and still pass. Skipping is for a developer's
// older Node.js.
test("in CI, the runtime has ML-DSA, so no test below is skipped", () => {
  if (process.env.CI) {
    expect(mlDsaKeys).not.toBeNull();
  }
});

/**
 * A stand-in for `ctx.auth` that records what `signJwt` gets.
 *
 * It signs as a deployment does. A backend that has the `algorithm` option
 * signs ML-DSA-44 when asked. A backend that predates the option ignores it
 * and signs ES256: the ES256 token here is hand-made, because nothing in this
 * file verifies an ES256 signature.
 */
function deployment(options: { signsMlDsa: boolean }) {
  const calls: SignJwtOptions[] = [];
  return {
    calls,
    signJwt: async (args: SignJwtOptions): Promise<string> => {
      calls.push(args);
      const { algorithm } = args as AccessTokenSignArgs;
      if (algorithm !== "ML-DSA-44" || !options.signsMlDsa) {
        return handMadeToken(ES256_HEADER);
      }
      if (mlDsaKeys === null) throw new Error("no ML-DSA in this runtime");
      const signed = `${jsonPart({ alg: "ML-DSA-44", kid: "key-2", typ: "JWT" })}.${jsonPart(args.claims)}`;
      const signature = await crypto.subtle.sign(
        { name: "ML-DSA-44" },
        mlDsaKeys.privateKey,
        encoder.encode(signed),
      );
      return `${signed}.${base64url(new Uint8Array(signature))}`;
    },
  };
}

/** A stand-in for `ctx.auth` whose `signJwt` returns the given token. */
function deploymentThatReturns(token: string) {
  return { signJwt: async () => token };
}

const SESSION = { sessionId: "session-1", ttlSeconds: 60 };

describe("resolveAccessTokenAlgorithm", () => {
  test("no option is ES256", () => {
    expect(resolveAccessTokenAlgorithm(undefined)).toBe("ES256");
  });

  test.each(["ES256", "ML-DSA-44"])("%s is accepted", (algorithm) => {
    expect(resolveAccessTokenAlgorithm(algorithm)).toBe(algorithm);
  });

  test.each([
    "ml-dsa-44",
    "es256",
    "ML-DSA-65",
    "ML-DSA-87",
    "RS256",
    "none",
    "",
    "toString",
    null,
    44,
    { algorithm: "ML-DSA-44" },
  ])("%j is refused", (algorithm) => {
    expect(() => resolveAccessTokenAlgorithm(algorithm)).toThrow(
      'The access-token algorithm must be "ES256" or "ML-DSA-44".',
    );
  });
});

describe("accessTokenAudience", () => {
  test("each algorithm has its own audience", () => {
    expect(accessTokenAudience("ES256")).toBe("convex-auth");
    expect(accessTokenAudience("ML-DSA-44")).toBe("convex-auth-ml-dsa-44");
  });
});

describe("accessTokenSignArgs", () => {
  test("ES256 is the request from before the option existed", () => {
    const args = accessTokenSignArgs({ ...SESSION, algorithm: "ES256" });
    // The deployment gets the options as JSON, thus this is what it gets.
    expect(JSON.stringify(args)).toBe(
      '{"claims":{"sub":"session-1","aud":"convex-auth"},"expiresInSeconds":60}',
    );
    // An `algorithm: undefined` does not show in the JSON, but it is a key.
    expect(Object.keys(args)).toEqual(["claims", "expiresInSeconds"]);
  });

  test("ML-DSA-44 names the algorithm and its audience", () => {
    const args = accessTokenSignArgs({ ...SESSION, algorithm: "ML-DSA-44" });
    expect(JSON.stringify(args)).toBe(
      '{"claims":{"sub":"session-1","aud":"convex-auth-ml-dsa-44"},"expiresInSeconds":60,"algorithm":"ML-DSA-44"}',
    );
  });
});

describe("signAccessToken", () => {
  test("ES256: signJwt gets the options and its token is returned", async () => {
    const auth = deployment({ signsMlDsa: true });
    const token = await signAccessToken(auth, {
      ...SESSION,
      algorithm: "ES256",
    });
    expect(token).toBe(handMadeToken(ES256_HEADER));
    expect(auth.calls).toStrictEqual([
      {
        claims: { sub: "session-1", aud: "convex-auth" },
        expiresInSeconds: 60,
      },
    ]);
  });

  test.skipIf(mlDsaKeys === null)(
    "ML-DSA-44: the token is signed with ML-DSA-44 for the ML-DSA audience",
    async () => {
      const auth = deployment({ signsMlDsa: true });
      const token = await signAccessToken(auth, {
        ...SESSION,
        algorithm: "ML-DSA-44",
      });
      expect(auth.calls).toStrictEqual([
        {
          claims: { sub: "session-1", aud: "convex-auth-ml-dsa-44" },
          expiresInSeconds: 60,
          algorithm: "ML-DSA-44",
        },
      ]);

      const [header, claims, signature] = token.split(".");
      expect(JSON.parse(atob(header))).toMatchObject({ alg: "ML-DSA-44" });
      expect(JSON.parse(atob(claims))).toEqual({
        sub: "session-1",
        aud: "convex-auth-ml-dsa-44",
      });
      expect(fromBase64url(signature)).toHaveLength(2420);
      expect(
        await crypto.subtle.verify(
          { name: "ML-DSA-44" },
          mlDsaKeys!.publicKey,
          fromBase64url(signature),
          encoder.encode(`${header}.${claims}`),
        ),
      ).toBe(true);
    },
  );

  test("a backend that predates the option signs ES256, which is refused", async () => {
    const auth = deployment({ signsMlDsa: false });
    await expect(
      signAccessToken(auth, { ...SESSION, algorithm: "ML-DSA-44" }),
    ).rejects.toThrow(
      "This Convex backend cannot sign ML-DSA-44 tokens yet. Until it can, " +
        "remove `accessTokenAlgorithm` from `setupConvexAuth`, and list " +
        "`convexAuthProvider()` in `convex/auth.config.ts`.",
    );
    // It was asked for ML-DSA-44: the refusal is about the answer.
    expect(auth.calls).toHaveLength(1);
    expect(auth.calls[0]).toHaveProperty("algorithm", "ML-DSA-44");
  });

  test("an ML-DSA-44 token is refused when ES256 was asked for", async () => {
    const auth = deploymentThatReturns(
      handMadeToken({ alg: "ML-DSA-44", kid: "key-2", typ: "JWT" }),
    );
    await expect(
      signAccessToken(auth, { ...SESSION, algorithm: "ES256" }),
    ).rejects.toThrow(
      "The deployment did not sign the access token with ES256.",
    );
  });

  test.each([
    ["a lowercase name", handMadeToken({ alg: "ml-dsa-44" })],
    ["another parameter set", handMadeToken({ alg: "ML-DSA-65" })],
    ["no algorithm", handMadeToken({ kid: "key-2" })],
    ["an algorithm that is not a string", handMadeToken({ alg: 44 })],
    ["a header that is not an object", handMadeToken("ML-DSA-44")],
    ["a header that is not JSON", `${base64url(encoder.encode("{"))}.e30.AA`],
    ["a header that is not base64url", "*.e30.AA"],
    ["an empty string", ""],
  ])("%s is refused", async (_name, token) => {
    await expect(
      signAccessToken(deploymentThatReturns(token), {
        ...SESSION,
        algorithm: "ML-DSA-44",
      }),
    ).rejects.toThrow(
      "The deployment did not sign the access token with ML-DSA-44.",
    );
  });

  test("an error of signJwt is passed on as it is", async () => {
    const auth = {
      signJwt: async (): Promise<string> => {
        throw new Error("This backend cannot sign ML-DSA tokens yet.");
      },
    };
    await expect(
      signAccessToken(auth, { ...SESSION, algorithm: "ML-DSA-44" }),
    ).rejects.toThrow(/^This backend cannot sign ML-DSA tokens yet\.$/);
  });
});
