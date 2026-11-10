import { v } from "convex/values";
import { mutation } from "./_generated/server.ts";
import { dangerouslyAttestUser, verifyNewUser } from "../custom.ts";

/**
 * Create the account of an anonymous app user that the core just created, and
 * attest the user.
 *
 * `newUser` is the new-user attestation that the core's `createUser` returned.
 * The result has an authenticated-user attestation, which the sign-in method
 * exchanges for a session.
 *
 * Throws when `newUser` is not a valid new-user attestation of the core.
 */
export const createAnonymousAccount = mutation({
  args: { newUser: v.string() },
  returns: v.object({ authenticatedUser: v.string() }),
  handler: async (ctx, { newUser }) => {
    const { userId } = await verifyNewUser(newUser);
    await ctx.db.insert("accounts", { userId });
    return {
      authenticatedUser: await dangerouslyAttestUser(ctx, {
        authenticatedUserId: userId,
      }),
    };
  },
});
