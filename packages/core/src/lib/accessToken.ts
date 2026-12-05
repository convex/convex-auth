import type { SignJwtOptions } from "convex/server";
import { v } from "convex/values";

/**
 * The signature algorithm of the access tokens.
 *
 * `"ES256"` is the default. `"ML-DSA-44"` is a post-quantum algorithm
 * ([RFC 9964](https://www.rfc-editor.org/rfc/rfc9964)). Its signature is 2,420
 * bytes where an ES256 signature is 64, thus an access token is about 3,600
 * characters instead of about 450.
 */
export type AccessTokenAlgorithm = "ES256" | "ML-DSA-44";

export const DEFAULT_ACCESS_TOKEN_ALGORITHM: AccessTokenAlgorithm = "ES256";

/**
 * The argument validator of an `AccessTokenAlgorithm`, for the component
 * functions.
 */
export const vAccessTokenAlgorithm = v.union(
  v.literal("ES256"),
  v.literal("ML-DSA-44"),
);

/**
 * Produces the `AccessTokenAlgorithm` from the app's option. No option gives
 * the default.
 *
 * Throws when given any other value. The names are compared exactly.
 */
export function resolveAccessTokenAlgorithm(
  algorithm: unknown,
): AccessTokenAlgorithm {
  if (algorithm === undefined) return DEFAULT_ACCESS_TOKEN_ALGORITHM;
  if (algorithm === "ES256" || algorithm === "ML-DSA-44") return algorithm;
  throw new Error('The access-token algorithm must be "ES256" or "ML-DSA-44".');
}

/**
 * The `aud` claim of the access tokens of an algorithm, which is the
 * `applicationID` of the provider in the app's auth.config.ts.
 *
 * Each algorithm has its own audience. Convex takes the first provider whose
 * issuer and audience match a token, and verifies the token with the algorithm
 * of that provider only. With one audience per algorithm, an app can list a
 * provider for each, and the tokens of both verify while the app moves from
 * one algorithm to the other.
 */
export function accessTokenAudience(algorithm: AccessTokenAlgorithm): string {
  return algorithm === "ES256" ? "convex-auth" : "convex-auth-ml-dsa-44";
}

/**
 * The options of `ctx.auth.signJwt`, with the `algorithm` option. Releases of
 * `convex` that predate the option don't have it in `SignJwtOptions`, but
 * they pass it to the deployment all the same.
 */
export type AccessTokenSignArgs = SignJwtOptions & { algorithm?: "ML-DSA-44" };

/**
 * Build the options that `ctx.auth.signJwt` gets for an access token.
 *
 * The subject is the session id, not the user id: the app resolves the user
 * through the session (see `getSession`), so a revoked session stops
 * resolving to a user before its tokens expire.
 *
 * For ES256 there is no `algorithm` key at all, thus a deployment gets exactly
 * the request it got before the option existed.
 */
export function accessTokenSignArgs(args: {
  sessionId: string;
  ttlSeconds: number;
  algorithm: AccessTokenAlgorithm;
}): AccessTokenSignArgs {
  const options = {
    claims: {
      sub: args.sessionId,
      aud: accessTokenAudience(args.algorithm),
    },
    expiresInSeconds: args.ttlSeconds,
  };
  if (args.algorithm === "ES256") return options;
  return { ...options, algorithm: args.algorithm };
}

/**
 * Sign an access token with the deployment's key, and check that the
 * deployment signed it with the algorithm that was asked for.
 *
 * A backend that predates the `algorithm` option ignores it and signs with
 * ES256. No provider in the app's auth.config.ts accepts such a token: its
 * audience is the ML-DSA one, and that provider verifies ML-DSA only. The
 * check turns this into an error at sign-in, instead of a token that signs
 * nobody in.
 */
export async function signAccessToken(
  auth: { signJwt: (options: SignJwtOptions) => Promise<string> },
  args: {
    sessionId: string;
    ttlSeconds: number;
    algorithm: AccessTokenAlgorithm;
  },
): Promise<string> {
  const token = await auth.signJwt(accessTokenSignArgs(args));
  assertSignedWith(token, args.algorithm);
  return token;
}

/**
 * Throw when the header of a token names a different algorithm than the one
 * given.
 */
export function assertSignedWith(
  token: string,
  algorithm: AccessTokenAlgorithm,
): void {
  const signedWith = headerAlgorithmOf(token);
  if (signedWith === algorithm) return;
  if (algorithm === "ML-DSA-44" && signedWith === "ES256") {
    throw new Error(
      "This Convex backend cannot sign ML-DSA-44 tokens yet. Until it can, " +
        "remove `accessTokenAlgorithm` from `setupConvexAuth`, and list " +
        "`convexAuthProvider()` in `convex/auth.config.ts`.",
    );
  }
  throw new Error(
    `The deployment did not sign the access token with ${algorithm}.`,
  );
}

/**
 * Read the `alg` of the header of a JWT without a check of its signature.
 * Returns `undefined` when the header cannot be read.
 */
function headerAlgorithmOf(token: string): unknown {
  const header = token.split(".")[0] ?? "";
  const base64 = header.replace(/-/g, "+").replace(/_/g, "/");
  try {
    const parsed: unknown = JSON.parse(
      atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")),
    );
    if (typeof parsed !== "object" || parsed === null) return undefined;
    return (parsed as { alg?: unknown }).alg;
  } catch {
    return undefined;
  }
}
