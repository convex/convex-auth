/**
 * The `claude` sign-in method, exported at
 * `@convex-dev/auth/methods/claude/server`.
 *
 * @module
 */
import { Infer, v } from "convex/values";
import type { UserCallbacks } from "../../lib/types.ts";
import type { AuthCore } from "../../server/setup.ts";
import { buildStartSignIn } from "../../lib/oauth/authorize.ts";
import {
  buildCompleteSignIn,
  validateAllowedRedirectOrigins,
  type OidcClaims,
} from "../../lib/oauth/redemption.ts";
import type { ComponentApi } from "../../components/claude/_generated/component.ts";
import {
  AUTHORIZATION_ENDPOINT,
  PROVIDER_NAME,
  SCOPES,
} from "../../components/claude/constants.ts";

/** The name of this sign-in method. The app's user callbacks get it as `method.name`. */
const METHOD_NAME = "claude";

/**
 * The account profile that the `claude` method produces. Claude is OIDC, so
 * identity comes from validated id_token claims. This is the exact shape the
 * mapping emits, so the app can validate against it precisely.
 */
export const vClaudeProfile = v.object({
  /** Claude's `sub` claim, the stable provider account id for this OAuth app. */
  id: v.string(),
  email: v.optional(v.string()),
  /**
   * True when Claude attested the email as verified (the `email_verified`
   * claim). False means unverified or the claim was absent, so don't trust
   * the email for account linking.
   */
  emailVerified: v.boolean(),
  name: v.optional(v.string()),
});

export type ClaudeProfile = Infer<typeof vClaudeProfile>;

/**
 * Map validated Claude id_token claims to {@link ClaudeProfile}. Claude
 * returns an id_token, so `claims` is always present here. A missing one is
 * a bug.
 */
export function normalizeClaudeProfile(
  claims: OidcClaims | undefined,
): ClaudeProfile {
  if (claims === undefined) {
    throw new Error("Claude returned no id_token to build a profile from");
  }
  return {
    id: claims.sub,
    email: claims.email,
    emailVerified: claims.email_verified === true,
    name: claims.name,
  };
}

/** App-defined config for setting up the `claude` method. */
export type ClaudeOptions = {
  /** The Claude oauth component instance, i.e. `components.authClaude`. */
  component: ComponentApi;
  /**
   * Origins `redirectTo` may point at, e.g. `["https://app.example.com"]`
   * for open-redirect prevention.
   */
  allowedRedirectOrigins: string[];
};

/**
 * Built-in sign-in method for Claude. Wire it up with the Claude oauth component:
 *
 * ```ts
 * const auth = setupConvexAuth({ component: components.auth });
 * export const { signOut, refreshSession, isAuthenticated } = auth;
 *
 * export const { startSignInWithClaude, completeSignInWithClaude } = setupClaude(auth, {
 *   component: components.authClaude,
 *   allowedRedirectOrigins: ["https://app.example.com", "http://localhost:5173"],
 * }).attachUserCallbacks({ createUser: internal.users.createUserClaude });
 * ```
 *
 * Setup:
 *
 * 1. Install the component in convex.config.ts under
 *    `httpPrefix: "/oauth/claude"`, binding Claude's `CLIENT_ID` and
 *    `CLIENT_SECRET`.
 * 2. Register `<site-url>/oauth/claude/callback` as the redirect URI with
 *    your confidential OAuth app in the Claude Console.
 *
 * The `httpPrefix` alone determines the callback URL.
 */
export function setupClaude<UsersTable extends string>(
  core: AuthCore<UsersTable>,
  options: ClaudeOptions,
) {
  // Validate the app-supplied options up front so mistakes fail at deploy
  // time, not on the first sign-in.
  const allowedOrigins = validateAllowedRedirectOrigins(
    options.allowedRedirectOrigins,
  );

  return {
    /**
     * Supply the app's user callbacks (see {@link UserCallbacks} for how their
     * args must be declared) and get the functions of this method to export.
     */
    attachUserCallbacks(
      callbacks: UserCallbacks<typeof METHOD_NAME, ClaudeProfile, UsersTable>,
    ) {
      const { authMutation } = core.bindMethod({
        name: METHOD_NAME,
        createUser: callbacks.createUser,
        onSignIn: callbacks.onSignIn,
      });

      const startSignIn = buildStartSignIn({
        providerName: PROVIDER_NAME,
        allowedOrigins,
        authorizationEndpoint: AUTHORIZATION_ENDPOINT,
        scopes: SCOPES,
        createAuthorizationRequest:
          options.component.provider
            ._internal_dangerous_createAuthorizationRequest,
      });

      const completeSignIn = buildCompleteSignIn<
        ClaudeProfile,
        { claims?: OidcClaims }
      >({
        providerName: PROVIDER_NAME,
        authMutation,
        component: options.component,
        claimTicket: (ctx, args) =>
          ctx.runMutation(options.component.provider.claimTicket, args),
        getUserIdByAccount: (ctx, args) =>
          ctx.runQuery(options.component.provider.getUserIdByAccount, args),
        createAccount: (ctx, args) =>
          ctx.runMutation(
            options.component.provider._internal_dangerous_createAccount,
            args,
          ),
        profile: (payload) => normalizeClaudeProfile(payload.claims),
      });

      return {
        startSignInWithClaude: startSignIn,
        completeSignInWithClaude: completeSignIn,
      };
    },
  };
}
