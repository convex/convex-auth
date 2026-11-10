import { Infer, v } from "convex/values";
import { getAuthUserId } from "../../server/userId.ts";
import {
  vSignInComplete,
  vSignInError,
  type UserCallbacks,
} from "../../lib/types.ts";
import type { AuthCore } from "../../server/setup.ts";
import type { ComponentApi } from "../../components/password/_generated/component.ts";
import type { ComponentApi as UsernameComponentApi } from "../../components/username/_generated/component.ts";
import {
  setUsernameUserError,
  validateUsernameFormat,
} from "../../components/username/validation.ts";
import {
  validateNewPassword,
  setPasswordUserError,
  verifyPasswordUserError,
} from "../../components/password/validation.ts";
import { DEFAULT_MIN_PASSWORD_LENGTH } from "../../lib/password.ts";

/** The name of this sign-in method. The app's user callbacks get it as `method.name`. */
const METHOD_NAME = "usernamePassword";

/**
 * Options for {@link setupUsernamePassword}.
 */
export type UsernamePasswordOptions = {
  /**
   * The mounted password component (`components.authPassword`). The recipe
   * drives its `setPasswordForNewUser`, `setPasswordForExistingUser`, and
   * `verifyPassword` mutations.
   */
  component: ComponentApi;
  /**
   * The mounted username component (`components.authUsername`). The recipe
   * uses it to map a username onto the app user id: it stores the username
   * at sign-up and reads it back at sign-in.
   */
  usernameComponent: UsernameComponentApi;
};

const signInResult = v.union(
  vSignInComplete,
  vSignInError(
    v.union(
      verifyPasswordUserError,
      v.object({ error: v.literal("USER_NOT_FOUND") }),
    ),
  ),
);

/**
 * The result of `signInWithUsernamePassword`.
 *
 * When complete the minted session tokens, otherwise a user-facing `userError`.
 */
export type SignInResult = Infer<typeof signInResult>;

const signUpResult = v.union(
  vSignInComplete,
  vSignInError(v.union(setPasswordUserError, setUsernameUserError)),
);

/**
 * The result of `signUpWithUsernamePassword`.
 *
 * When complete the minted session tokens, otherwise a user-facing `userError`.
 */
export type SignUpResult = Infer<typeof signUpResult>;

const changePasswordResult = v.union(
  v.object({ success: v.literal(true) }),
  v.object({
    success: v.literal(false),
    userError: v.union(
      v.object({ error: v.literal("NOT_LOGGED_IN") }),
      v.object({ error: v.literal("INVALID_CREDENTIALS") }),
      v.object({ error: v.literal("RATE_LIMITED"), retryAfterMs: v.number() }),
      setPasswordUserError,
    ),
  }),
);

/**
 * The result of `changePassword`.
 *
 * `INVALID_CREDENTIALS` and `RATE_LIMITED` are about the current password.
 * The other errors are about the new password.
 */
export type ChangePasswordResult = Infer<typeof changePasswordResult>;

/**
 * The simplest password recipe: every account is a `(username, password)` pair,
 * with no email or email verification. Wire it up in `convex/auth.ts`:
 *
 * ```ts
 * const auth = setupConvexAuth({ component: components.auth });
 * export const { signOut, refreshSession, isAuthenticated } = auth;
 *
 * export const { signUpWithUsernamePassword, signInWithUsernamePassword, changePassword } =
 *   setupUsernamePassword(auth, {
 *     component: components.authPassword,
 *     usernameComponent: components.authUsername,
 *   }).attachUserCallbacks({ createUser: internal.users.createUserPassword });
 * ```
 *
 * The app re-exports the returned `signUpWithUsernamePassword` / `signInWithUsernamePassword`
 * / `changePassword` mutations so its clients can call them.
 *
 * Account resolution (username → app user id) is owned by the username
 * component: the method stores the username there at sign-up, and reads the
 * user id back from it at sign-in. The password component itself stores only
 * `{ userId, passwordHash }` and knows nothing about usernames.
 */
export function setupUsernamePassword<UsersTable extends string>(
  core: AuthCore<UsersTable>,
  options: UsernamePasswordOptions,
) {
  const { component, usernameComponent } = options;

  return {
    /**
     * Supply the app's user callbacks (see {@link UserCallbacks} for how their
     * args must be declared) and get the functions of this method to export.
     */
    attachUserCallbacks({
      createUser,
      onSignIn,
    }: UserCallbacks<typeof METHOD_NAME, Record<string, never>, UsersTable>) {
      const { authMutation } = core.bindMethod({
        name: METHOD_NAME,
        createUser,
        onSignIn,
      });

      return {
        /**
         * Create a new account: reject a taken username or an invalid password,
         * otherwise create the user, store the username and the password, and
         * then mint the session. The app's `onSignIn` thus sees the username.
         */
        signUpWithUsernamePassword: authMutation({
          args: { username: v.string(), password: v.string() },
          returns: signUpResult,
          handler: async (
            ctx,
            { username, password },
          ): Promise<SignUpResult> => {
            // Validate the username and the password *before* creating
            // anything, so invalid input never mints a session.
            // (`setUsername` and `setPasswordForNewUser` do the same checks
            // again, but by then the account would already exist.)
            // TODO(nicolas) Make the first-party methods apply stronger validation rules by default
            const usernameError = validateUsernameFormat(username);
            if (usernameError !== null) {
              return { status: "error", userError: usernameError };
            }
            const userError = validateNewPassword(
              password,
              DEFAULT_MIN_PASSWORD_LENGTH,
            );
            if (userError !== null) {
              return { status: "error", userError };
            }

            const existing = await ctx.runQuery(
              usernameComponent.public.getUserIdByUsername,
              { username },
            );
            if (existing !== null) {
              return {
                status: "error",
                userError: { error: "USERNAME_TAKEN" },
              };
            }

            // Create the user without a session, store the username and the
            // password, and only then sign in, so that the app's `onSignIn`
            // can read them on the first sign-in too. The core attests that
            // the user is new, and the password component accepts only that
            // attestation to store the password of a new user.

            const { userId, newUser } = await ctx.convexAuth.createUser({
              profile: {},
            });

            const setUsernameResult = await ctx.runMutation(
              usernameComponent.public.setUsername,
              { userId, username },
            );
            if (!setUsernameResult.success) {
              // Unexpected: we validated the username above, and this handler
              // is a mutation, thus the check for a conflict above and this
              // call are in the same transaction.
              // Throwing so that the transaction doesn’t commit.
              throw new Error(
                "Unexpected error when setting the username: " +
                  setUsernameResult.userError.error,
                { cause: setUsernameResult.userError },
              );
            }

            const setResult = await ctx.runMutation(
              component.public.setPasswordForNewUser,
              {
                newUser,
                password,
                minimumLength: DEFAULT_MIN_PASSWORD_LENGTH,
              },
            );
            if (!setResult.success) {
              // Unexpected: we pre-validated the password above,
              // so this call should not fail.
              // Throwing so that the transaction doesn’t commit.
              throw new Error(
                "Unexpected error when setting the password: " +
                  setResult.userError.error,
                { cause: setResult.userError },
              );
            }

            // The password component attested the user, thus the core
            // creates the session.
            const tokens = await ctx.convexAuth.createSession({
              authenticatedUser: setResult.authenticatedUser,
              profile: {},
            });

            return { status: "complete", tokens };
          },
        }),

        /**
         * Verify an existing account's password and, on success, mint a session.
         * Returns `USER_NOT_FOUND` when the username has no account and
         * `INVALID_CREDENTIALS` when the password is wrong, so callers can tell
         * the two apart. (Account existence is already observable via sign-up's
         * `USERNAME_TAKEN`, so distinguishing them here leaks nothing new.)
         */
        signInWithUsernamePassword: authMutation({
          args: { username: v.string(), password: v.string() },
          returns: signInResult,
          handler: async (
            ctx,
            { username, password },
          ): Promise<SignInResult> => {
            const userId = await ctx.runQuery(
              usernameComponent.public.getUserIdByUsername,
              { username },
            );
            if (userId === null) {
              return {
                status: "error",
                userError: { error: "USER_NOT_FOUND" },
              };
            }

            const verifyResult = await ctx.runMutation(
              component.public.verifyPassword,
              { userId, password },
            );
            if (!verifyResult.success) {
              return { status: "error", userError: verifyResult.userError };
            }

            const tokens = await ctx.convexAuth.createSession({
              authenticatedUser: verifyResult.authenticatedUser,
              profile: {},
            });
            return { status: "complete", tokens };
          },
        }),

        /**
         * Change the password of the signed-in user. The user must re-authenticate
         * by giving their current password. Signs out the user's other sessions
         * if `signOutOtherSessions` is `true`.
         */
        changePassword: authMutation({
          args: {
            currentPassword: v.string(),
            newPassword: v.string(),
            signOutOtherSessions: v.optional(v.boolean()),
          },
          returns: changePasswordResult,
          handler: async (
            ctx,
            { currentPassword, newPassword, signOutOtherSessions = false },
          ): Promise<ChangePasswordResult> => {
            const userId = await getAuthUserId(ctx, core.component);
            if (userId === null) {
              return { success: false, userError: { error: "NOT_LOGGED_IN" } };
            }

            // Validate the new password before verifying the current one, so
            // that invalid new password are ignored by the rate limit.
            const newPasswordError = validateNewPassword(
              newPassword,
              DEFAULT_MIN_PASSWORD_LENGTH,
            );
            if (newPasswordError !== null) {
              return { success: false, userError: newPasswordError };
            }

            // TODO(nicolas) This does not compose with other sign-in
            // methods yet: we require users to reauthenticate with their
            // current password, so this doesn’t allow users who don’t have
            // a password at this point to add a password to their account.
            const verifyResult = await ctx.runMutation(
              component.public.verifyPassword,
              { userId, password: currentPassword },
            );
            if (!verifyResult.success) {
              if (verifyResult.userError.error === "RATE_LIMITED") {
                return { success: false, userError: verifyResult.userError };
              }
              // `verifyPassword` also reports format errors. Here we use
              // INVALID_CREDENTIALS for all current password formatting errors,
              // so that the user doesn’t think that there is an issue
              // in their new password.
              verifyResult.userError.error satisfies
                | "PASSWORD_TOO_SHORT"
                | "PASSWORD_TOO_LONG"
                | "PASSWORD_HAS_SURROUNDING_WHITESPACE"
                | "INVALID_CREDENTIALS";
              return {
                success: false,
                userError: { error: "INVALID_CREDENTIALS" },
              };
            }

            // `verifyPassword` attested the user with the current password,
            // thus the password component accepts the new password.
            const setResult = await ctx.runMutation(
              component.public.setPasswordForExistingUser,
              {
                authenticatedUser: verifyResult.authenticatedUser,
                password: newPassword,
                minimumLength: DEFAULT_MIN_PASSWORD_LENGTH,
              },
            );
            if (!setResult.success) {
              // Unexpected: we pre-validated the new password above.
              throw new Error(
                "Unexpected error when setting the password: " +
                  setResult.userError.error,
                { cause: setResult.userError },
              );
            }

            // The current password was just verified, so the caller owns this
            // session: sign out the user's other sessions if requested.
            if (signOutOtherSessions) {
              await ctx.convexAuth.revokeOtherSessions();
            }
            return { success: true };
          },
        }),
      };
    },
  };
}
