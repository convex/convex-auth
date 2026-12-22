/**
 * React client for the Claude sign-in method, exported at
 * `@convex-dev/auth/methods/claude/react`.
 *
 * {@link useSignInWithClaude} starts the sign-in. {@link useOauth} returns the
 * state that is shared by all the OAuth methods, for example the error of the
 * last flow.
 *
 * ```tsx
 * const { signIn } = useSignInWithClaude(api.auth);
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

/** What {@link useSignInWithClaude} returns. */
export type UseSignInWithClaudeReturn = {
  /** Start Claude's OAuth flow. See {@link UseOauthSignInReturn.signIn}. */
  signIn: UseOauthSignInReturn["signIn"];
};

/**
 * Sign in with Claude. Pass the module exporting the functions of the method
 * (usually the generated `api.auth`), or an object mapping the canonical keys
 * to renamed exports.
 */
export function useSignInWithClaude(api: {
  startSignInWithClaude: OauthProviderApi["startSignIn"];
  completeSignInWithClaude: OauthProviderApi["completeSignIn"];
}): UseSignInWithClaudeReturn {
  const { signIn } = useOauthSignIn({
    providerName: "claude",
    startSignIn: api.startSignInWithClaude,
    completeSignIn: api.completeSignInWithClaude,
  });
  return { signIn };
}
