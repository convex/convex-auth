import {
  vSignInComplete,
  type SignInComplete,
  type UserCallbacks,
} from "../../lib/types.ts";
import type { AuthCore } from "../../server/setup.ts";
import { ComponentApi } from "../../components/anonymous/_generated/component.ts";

/** The name of this sign-in method. The app's user callbacks get it as `method.name`. */
const METHOD_NAME = "anonymous";

/**
 * A sign-in method for anonymous accounts.
 *
 * Useful to establish an authenticated session without requiring a user
 * to provide any credentials.
 *
 * There is no support for allowing a user to return with a previously issued
 * anonymous account.
 *
 * ```ts skip-check
 * const auth = setupConvexAuth({ component: components.auth });
 * export const { signOut, refreshSession, isAuthenticated } = auth;
 *
 * export const { signInAnonymously } = setupAnonymous(auth, {
 *   component: components.authAnonymous,
 * }).attachUserCallbacks({ createUser: internal.users.createUserAnonymous });
 * ```
 *
 * @internal Not public until the anonymous sign-in method is ready.
 */
export function setupAnonymous<UsersTable extends string>(
  core: AuthCore<UsersTable>,
  options: {
    /** The mounted anonymous component (`components.authAnonymous`). */
    component: ComponentApi;
  },
) {
  const { component } = options;

  return {
    /**
     * Supply the app's user callbacks (see {@link UserCallbacks} for how their
     * args must be declared) and get the functions of this method to export.
     *
     * Every anonymous sign-in establishes a new account, so `createUser` runs
     * every time. An `onSignIn` is still worth attaching for work an app does
     * on every sign-in whatever the method, since it runs right afterwards.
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
        // Anonymous sign-in cannot fail per-user, so this only ever produces
        // the complete arm. It still returns the shared envelope rather than a
        // bare bundle: that is the shape the SSR auth proxy recognizes (and
        // validates before moving the refresh token into its cookie), and it
        // leaves room for a `userError` arm later without another breaking
        // change.
        signInAnonymously: authMutation({
          args: {},
          returns: vSignInComplete,
          handler: async (ctx): Promise<SignInComplete> => {
            // Every anonymous sign-in is a new identity, so there is nothing
            // to look up. Create the user without a session, let the
            // component record its account, and only then sign in, so that
            // the app's `onSignIn` sees the account on the first sign-in too.
            const { newUser } = await ctx.convexAuth.createUser({
              profile: {},
            });
            const { authenticatedUser } = await ctx.runMutation(
              component.provider.createAnonymousAccount,
              { newUser },
            );
            const tokens = await ctx.convexAuth.createSession({
              authenticatedUser,
              profile: {},
            });
            return { status: "complete", tokens };
          },
        }),
      };
    },
  };
}
