/**
 * React client for the X sign-in method, exported at
 * `@convex-dev/auth/methods/x/react`.
 *
 * {@link useSignInWithX} starts the sign-in. {@link useOauth} returns the
 * state that is shared by all the OAuth methods, for example the error of the
 * last flow.
 *
 * ```tsx
 * const { signIn } = useSignInWithX(api.auth);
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

/** What {@link useSignInWithX} returns. */
export type UseSignInWithXReturn = {
  /** Start X's OAuth flow. See {@link UseOauthSignInReturn.signIn}. */
  signIn: UseOauthSignInReturn["signIn"];
};

/**
 * Sign in with X. Pass the module exporting the functions of the method
 * (usually the generated `api.auth`), or an object mapping the canonical keys
 * to renamed exports.
 */
export function useSignInWithX(api: {
  startSignInWithX: OauthProviderApi["startSignIn"];
  completeSignInWithX: OauthProviderApi["completeSignIn"];
}): UseSignInWithXReturn {
  const { signIn } = useOauthSignIn({
    providerName: "x",
    startSignIn: api.startSignInWithX,
    completeSignIn: api.completeSignInWithX,
  });
  return { signIn };
}
