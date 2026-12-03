/**
 * The `facebook` sign-in method, exported at
 * `@convex-dev/auth/methods/facebook/server`.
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
} from "../../lib/oauth/redemption.ts";
import type { ComponentApi } from "../../components/facebook/_generated/component.ts";
import {
  AUTHORIZATION_ENDPOINT,
  PROVIDER_NAME,
  SCOPES,
  type FacebookUserInfo,
} from "../../components/facebook/constants.ts";

/** The name of this sign-in method. The app's user callbacks get it as `method.name`. */
const METHOD_NAME = "facebook";

export type { FacebookUserInfo };

/**
 * The account profile that the `facebook` method produces. Facebook Login is
 * plain OAuth here (no id_token), so identity comes from the Graph API. This
 * is the exact shape the mapping emits, so the app can validate against it
 * precisely.
 */
export const vFacebookProfile = v.object({
  /**
   * Facebook's app-scoped user id, the stable provider account id. The same
   * person has a different id in every Facebook app.
   */
  id: v.string(),
  name: v.optional(v.string()),
  /**
   * The primary email address of the account. Facebook leaves it out when the
   * account has none (an account can be created with a phone number alone) or
   * when the user declined the `email` permission. Facebook does not say
   * whether the address is verified, so don't trust it for account linking.
   */
  email: v.optional(v.string()),
  /**
   * The profile picture. The URL expires, so copy the image into your own
   * storage if you need to keep it.
   */
  avatarUrl: v.optional(v.string()),
});

export type FacebookProfile = Infer<typeof vFacebookProfile>;

/** Map Facebook's userinfo response to {@link FacebookProfile}. */
export function normalizeFacebookProfile(
  userInfoResponses: FacebookUserInfo | undefined,
): FacebookProfile {
  const user = userInfoResponses?.user;
  if (user === undefined) {
    throw new Error("Facebook userinfo response is missing the `user` entry");
  }
  // The response is untrusted JSON, and a missing or empty id must not become
  // an account id that every affected user shares.
  if (typeof user.id !== "string" || user.id === "") {
    throw new Error("Facebook userinfo `user` entry is missing an id");
  }
  // `||` rather than `??`, so an empty value counts as no value.
  return {
    id: user.id,
    name: user.name || undefined,
    email: user.email || undefined,
    avatarUrl: user.picture?.data?.url || undefined,
  };
}

/** App-defined config for setting up the `facebook` method. */
export type FacebookOptions = {
  /** The Facebook oauth component instance, i.e. `components.authFacebook`. */
  component: ComponentApi;
  /**
   * Origins `redirectTo` may point at, e.g. `["https://app.example.com"]`
   * for open-redirect prevention.
   */
  allowedRedirectOrigins: string[];
};

/**
 * Built-in sign-in method for Facebook. Wire it up with the Facebook oauth component:
 *
 * ```ts
 * const auth = setupConvexAuth({ component: components.auth });
 * export const { signOut, refreshSession, isAuthenticated } = auth;
 *
 * export const { startSignInWithFacebook, completeSignInWithFacebook } = setupFacebook(auth, {
 *   component: components.authFacebook,
 *   allowedRedirectOrigins: ["https://app.example.com", "http://localhost:5173"],
 * }).attachUserCallbacks({ createUser: internal.users.createUserFacebook });
 * ```
 *
 * Setup:
 *
 * 1. Install the component in convex.config.ts under
 *    `httpPrefix: "/oauth/facebook"`, binding the Facebook app's App ID as
 *    `CLIENT_ID` and its App Secret as `CLIENT_SECRET`.
 * 2. Add `<site-url>/oauth/facebook/callback` to the Valid OAuth Redirect
 *    URIs of the app's Facebook Login settings in the Meta developer
 *    dashboard.
 * 3. Leave Require App Secret switched off in the app's advanced settings.
 *    With it on, Facebook expects an `appsecret_proof` on every API call.
 *    The callback does not send one, so the profile request fails.
 *
 * The `httpPrefix` alone determines the callback URL.
 */
export function setupFacebook<UsersTable extends string>(
  core: AuthCore<UsersTable>,
  options: FacebookOptions,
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
      callbacks: UserCallbacks<typeof METHOD_NAME, FacebookProfile, UsersTable>,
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
        FacebookProfile,
        { userInfoResponses?: FacebookUserInfo }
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
        profile: (payload) =>
          normalizeFacebookProfile(payload.userInfoResponses),
      });

      return {
        startSignInWithFacebook: startSignIn,
        completeSignInWithFacebook: completeSignIn,
      };
    },
  };
}
