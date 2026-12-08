/**
 * The `x` sign-in method, exported at
 * `@convex-dev/auth/methods/x/server`.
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
import type { ComponentApi } from "../../components/x/_generated/component.ts";
import {
  AUTHORIZATION_ENDPOINT,
  PROVIDER_NAME,
  SCOPES,
  type XUserInfo,
} from "../../components/x/constants.ts";

/** The name of this sign-in method. The app's user callbacks get it as `method.name`. */
const METHOD_NAME = "x";

export type { XUserInfo };

/**
 * The account profile that the `x` method produces. X is plain OAuth (no
 * id_token), so identity comes from its userinfo endpoint. This is the exact
 * shape the mapping emits, so the app can validate against it precisely.
 */
export const vXProfile = v.object({
  /** X's numeric user id (a string), the stable provider account id. */
  id: v.string(),
  /** The @handle, without the @. Users can change it: only `id` is stable. */
  username: v.string(),
  /** The display name, or the username when it is unset. */
  name: v.string(),
  /**
   * The email, when the user has one that X confirmed. X leaves it out
   * otherwise, so many accounts have none.
   */
  email: v.optional(v.string()),
  /**
   * True when there is an email: X only returns one it has confirmed. Don't
   * trust it alone for account linking.
   */
  emailVerified: v.boolean(),
  /** The profile picture, at X's small default size. */
  avatarUrl: v.optional(v.string()),
});

export type XProfile = Infer<typeof vXProfile>;

/** Map X's userinfo response to {@link XProfile}. */
export function normalizeXProfile(
  userInfoResponses: XUserInfo | undefined,
): XProfile {
  const user = userInfoResponses?.user?.data;
  if (user === undefined) {
    throw new Error("X userinfo response is missing the `user.data` entry");
  }
  // The response is untrusted JSON. A missing id must not become a shared
  // account id, so the id has to be a string of decimal digits. A missing
  // `username` needs no such check: it fails the profile validator instead
  // of corrupting anything.
  if (typeof user.id !== "string" || !/^[0-9]+$/.test(user.id)) {
    throw new Error("X userinfo `user.data` entry is missing a valid id");
  }
  // `||` rather than `??`, so an empty value counts as no value.
  const email = user.confirmed_email || undefined;
  return {
    id: user.id,
    username: user.username,
    name: user.name || user.username,
    email,
    emailVerified: email !== undefined,
    avatarUrl: user.profile_image_url || undefined,
  };
}

/** App-defined config for setting up the `x` method. */
export type XOptions = {
  /** The X oauth component instance, i.e. `components.authX`. */
  component: ComponentApi;
  /**
   * Origins `redirectTo` may point at, e.g. `["https://app.example.com"]`
   * for open-redirect prevention.
   */
  allowedRedirectOrigins: string[];
};

/**
 * Built-in sign-in method for X. Wire it up with the X oauth component:
 *
 * ```ts
 * const auth = setupConvexAuth({ component: components.auth });
 * export const { signOut, refreshSession, isAuthenticated } = auth;
 *
 * export const { startSignInWithX, completeSignInWithX } = setupX(auth, {
 *   component: components.authX,
 *   allowedRedirectOrigins: ["https://app.example.com", "http://localhost:5173"],
 * }).attachUserCallbacks({ createUser: internal.users.createUserX });
 * ```
 *
 * Setup:
 *
 * 1. Install the component in convex.config.ts under
 *    `httpPrefix: "/oauth/x"`, binding X's `CLIENT_ID` and
 *    `CLIENT_SECRET`.
 * 2. In the X Developer Console, set up the app's User authentication
 *    settings with the "Web App" type, and register
 *    `<site-url>/oauth/x/callback` as its callback URI.
 *
 * The `httpPrefix` alone determines the callback URL.
 */
export function setupX<UsersTable extends string>(
  core: AuthCore<UsersTable>,
  options: XOptions,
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
      callbacks: UserCallbacks<typeof METHOD_NAME, XProfile, UsersTable>,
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
        XProfile,
        { userInfoResponses?: XUserInfo }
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
        profile: (payload) => normalizeXProfile(payload.userInfoResponses),
      });

      return {
        startSignInWithX: startSignIn,
        completeSignInWithX: completeSignIn,
      };
    },
  };
}
