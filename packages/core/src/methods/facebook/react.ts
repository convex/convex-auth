/**
 * React client for the Facebook sign-in method, exported at
 * `@convex-dev/auth/methods/facebook/react`.
 *
 * {@link useSignInWithFacebook} starts the sign-in. {@link useOauth} returns the
 * state that is shared by all the OAuth methods, for example the error of the
 * last flow.
 *
 * ```tsx
 * const { signIn } = useSignInWithFacebook(api.auth);
 * const { flowError } = useOauth();
 * ```
 *
 * @module
 */
"use client";

import type { OauthProviderApi } from "../oauth/client.ts";
import { useOauthSignIn, type UseOauthSignInReturn } from "../oauth/react.ts";

export { useOauth, type UseOauthReturn } from "../oauth/react.ts";
export type {
  OauthCompleteResult,
  OauthFlowError,
  OauthStartResult,
  SignInOptions,
} from "../oauth/client.ts";

/** What {@link useSignInWithFacebook} returns. */
export type UseSignInWithFacebookReturn = {
  /** Start Facebook's OAuth flow. See {@link UseOauthSignInReturn.signIn}. */
  signIn: UseOauthSignInReturn["signIn"];
};

/**
 * Sign in with Facebook. Pass the module exporting the functions of the method
 * (usually the generated `api.auth`), or an object mapping the canonical keys
 * to renamed exports.
 */
export function useSignInWithFacebook(api: {
  startSignInWithFacebook: OauthProviderApi["startSignIn"];
  completeSignInWithFacebook: OauthProviderApi["completeSignIn"];
}): UseSignInWithFacebookReturn {
  const { signIn } = useOauthSignIn({
    providerName: "facebook",
    startSignIn: api.startSignInWithFacebook,
    completeSignIn: api.completeSignInWithFacebook,
  });
  return { signIn };
}
