import type { AuthProvider } from "convex/server";
import {
  type AccessTokenAlgorithm,
  accessTokenAudience,
  resolveAccessTokenAlgorithm,
} from "../lib/accessToken.ts";
import { CORE_COMPONENT_PATH } from "../lib/coreComponent.ts";

/**
 * The provider that accepts the ML-DSA-44 access tokens of Convex Auth, as
 * {@link convexAuthProvider} returns it.
 *
 * It is an `AuthProvider` of every `convex` release whose `customJwt`
 * providers have the `"ML-DSA-44"` algorithm.
 */
export type ConvexAuthMlDsa44Provider = {
  type: "customJwt";
  applicationID: string;
  issuer: string;
  jwks: string;
  algorithm: "ML-DSA-44";
};

/**
 * The provider that the app lists in `convex/auth.config.ts` to accept the
 * access tokens of Convex Auth.
 *
 * Access tokens are signed with the deployment's key: the auth component
 * mints them via `ctx.auth.signJwt`, so their issuer is the component's path
 * under the deployment, and the public keys are the deployment's JWKS.
 *
 * ```ts
 * // convex/auth.config.ts
 * import type { AuthConfig } from "convex/server";
 * import { convexAuthProvider } from "@convex-dev/auth/server";
 *
 * export default {
 *   providers: [convexAuthProvider()],
 * } satisfies AuthConfig;
 * ```
 *
 * The app must mount the auth component as `auth` (`app.use(auth)` in
 * `convex.config.ts`), which is the default name.
 *
 * With no option, the provider accepts ES256 access tokens. With
 * `algorithm: "ML-DSA-44"` it accepts the ML-DSA-44 access tokens that the
 * component mints when the app passes `accessTokenAlgorithm: "ML-DSA-44"` to
 * `setupConvexAuth`. The two providers have the same issuer and different
 * audiences, thus an app can list both while it moves from one algorithm to
 * the other:
 *
 * ```ts
 * const providers = [
 *   convexAuthProvider(),
 *   convexAuthProvider({ algorithm: "ML-DSA-44" }),
 * ];
 * ```
 *
 * The ML-DSA-44 provider satisfies `AuthConfig` in the releases of `convex`
 * whose `customJwt` providers have the `"ML-DSA-44"` algorithm.
 *
 * The deployment publishes its ML-DSA-44 key at
 * `${CONVEX_CLOUD_URL}/.well-known/jwks.json?alg=ML-DSA-44`. The key set at
 * `/.well-known/jwks.json` holds the ES256 key only.
 */
export function convexAuthProvider(options?: {
  algorithm?: "ES256";
}): AuthProvider;
export function convexAuthProvider(options: {
  algorithm: "ML-DSA-44";
}): ConvexAuthMlDsa44Provider;
export function convexAuthProvider(options: {
  algorithm?: AccessTokenAlgorithm;
}): AuthProvider | ConvexAuthMlDsa44Provider;
export function convexAuthProvider(
  options: { algorithm?: AccessTokenAlgorithm } = {},
): AuthProvider | ConvexAuthMlDsa44Provider {
  const algorithm = resolveAccessTokenAlgorithm(options.algorithm);
  const cloudUrl = process.env.CONVEX_CLOUD_URL;
  if (!cloudUrl) {
    throw new Error(
      "convexAuthProvider: the CONVEX_CLOUD_URL environment variable is not set",
    );
  }
  const provider = {
    type: "customJwt" as const,
    // The `aud` claim that the auth component sets on the tokens.
    applicationID: accessTokenAudience(algorithm),
    issuer: `${cloudUrl}/components/${CORE_COMPONENT_PATH}`,
  };
  if (algorithm === "ES256") {
    return {
      ...provider,
      jwks: `${cloudUrl}/.well-known/jwks.json`,
      algorithm,
    };
  }
  return {
    ...provider,
    jwks: `${cloudUrl}/.well-known/jwks.json?alg=${algorithm}`,
    algorithm,
  };
}
