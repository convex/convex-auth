import { mutation, MutationCtx, QueryCtx } from "./_generated/server.ts";
import { Doc } from "./_generated/dataModel.ts";
import { components } from "./_generated/api.ts";
import { Infer, v } from "convex/values";
import { RateLimiter, MINUTE } from "@convex-dev/rate-limiter";
import {
  hashPassword,
  verifyPassword as verifyPasswordHash,
} from "password-hash-wasm/argon2id";
import { verifyPassword as verifyScryptHash } from "password-hash-wasm/scrypt";
import {
  dangerouslyAttestUser,
  verifyNewUser,
  verifyAuthenticatedUser,
} from "../custom.ts";
import {
  validatePasswordInputFormat,
  validateNewPassword,
  normalizePassword,
  setPasswordUserError,
  verifyPasswordUserError,
  MIN_PASSWORD_LENGTH,
} from "./validation.ts";

// Throttle for password verification attempts.
//
// This implementation follows Pilcrow’s recommendations (https://auth.pilcrowonpaper.com/passwords).
//
// In particular:
// - The maximum rate is 1 attempt per minute, which caps attackers at ~500k attempts per year.
// - We use a token bucket with a capacity of 5, so that legitimate users
//   shouldn’t be affected by the rate limit in most cases.
// - The rate limit is for each particular user ID. We do not base the rate limits on IP addresses,
//   following recommendations from OWASP, because IP rate limits can hurt legitimate users
//   and can trivially be bypassed by attackers using proxies.
//
// Note that the rate limit can be abused by malicious users to prevent a legitimate user
// from logging in. Applications should allow users to log in through other means,
// for instance through the “reset password” flow, in order to avoid this issue.
const rateLimiter = new RateLimiter(components.rateLimiter, {
  verifyPassword: {
    kind: "token bucket",
    rate: 1,
    period: MINUTE,
    capacity: 5,
  },
});

const setPasswordResult = v.union(
  v.object({ success: v.literal(true) }),
  v.object({ success: v.literal(false), userError: setPasswordUserError }),
);
type SetPasswordResult = Infer<typeof setPasswordResult>;

const setPasswordForNewUserResult = v.union(
  v.object({ success: v.literal(true), authenticatedUser: v.string() }),
  v.object({ success: v.literal(false), userError: setPasswordUserError }),
);
type SetPasswordForNewUserResult = Infer<typeof setPasswordForNewUserResult>;

/**
 * Set the password of a user that the core just created, and attest the
 * user.
 *
 * `newUser` is the new-user attestation that the core's `createUser` returns.
 * On success, the result has an authenticated-user attestation, which the
 * sign-in method exchanges for a session.
 *
 * `minimumLength` is the minimum length of the new password. Each caller must
 * set it, so that the caller decides the minimum and does not get the minimum
 * of the component by accident. The password methods give
 * `DEFAULT_MIN_PASSWORD_LENGTH`.
 *
 * @throws If `newUser` is not a valid new-user attestation of the core, or if
 * the user already has a password. Also if `minimumLength` is less than
 * {@link MIN_PASSWORD_LENGTH} or more than `MAX_PASSWORD_LENGTH`.
 */
export const setPasswordForNewUser = mutation({
  args: {
    newUser: v.string(),
    password: v.string(),
    minimumLength: v.number(),
  },
  returns: setPasswordForNewUserResult,
  handler: async (
    ctx,
    { newUser, password, minimumLength },
  ): Promise<SetPasswordForNewUserResult> => {
    const { userId } = await verifyNewUser(newUser);
    const userError = validateNewPassword(password, minimumLength);
    if (userError !== null) {
      return { success: false, userError };
    }
    if ((await passwordByUserId(ctx, userId)) !== null) {
      throw new Error(
        `Invariant violation: the new user ${userId} already has a password.`,
      );
    }
    const passwordHashPHC = await hashPassword(normalizePassword(password));
    await ctx.db.insert("passwords", { userId, passwordHashPHC });
    return {
      success: true,
      authenticatedUser: await dangerouslyAttestUser(ctx, {
        authenticatedUserId: userId,
      }),
    };
  },
});

/**
 * Write the password hash of a user: replace the password of a user that has
 * one, or add one.
 */
async function storePassword(
  ctx: MutationCtx,
  userId: string,
  password: string,
): Promise<void> {
  const passwordHashPHC = await hashPassword(normalizePassword(password));
  const existing = await passwordByUserId(ctx, userId);
  if (existing !== null) {
    await ctx.db.patch("passwords", existing._id, { passwordHashPHC });
  } else {
    await ctx.db.insert("passwords", { userId, passwordHashPHC });
  }
}

/**
 * Set (or replace) the password of an existing user.
 *
 * `authenticatedUser` is an authenticated-user attestation: a component
 * verified the user just before (for example `verifyPassword` with the
 * current password, or the email component with a password-recovery link).
 * The function replaces the password of the user, or adds one when the user
 * has no password.
 *
 * `minimumLength` is the minimum length of the new password. Each caller must
 * set it, so that the caller decides the minimum and does not get the minimum
 * of the component by accident. The password methods give
 * `DEFAULT_MIN_PASSWORD_LENGTH`.
 *
 * @throws If `authenticatedUser` is not a valid authenticated-user
 * attestation. Also if `minimumLength` is less than
 * {@link MIN_PASSWORD_LENGTH} or more than `MAX_PASSWORD_LENGTH`. These are
 * errors of the caller, not of the user.
 */
export const setPasswordForExistingUser = mutation({
  args: {
    authenticatedUser: v.string(),
    password: v.string(),
    minimumLength: v.number(),
  },
  returns: setPasswordResult,
  handler: async (
    ctx,
    { authenticatedUser, password, minimumLength },
  ): Promise<SetPasswordResult> => {
    const { userId } = await verifyAuthenticatedUser(authenticatedUser);
    const userError = validateNewPassword(password, minimumLength);
    if (userError !== null) {
      return { success: false, userError };
    }
    await storePassword(ctx, userId, password);
    return { success: true };
  },
});

/**
 * Set (or replace) a user's password, with no proof of the user. Use
 * {@link setPasswordForExistingUser} instead, which takes an
 * authenticated-user attestation. This function will be removed.
 *
 * `minimumLength` is the minimum length of the new password. Each caller must
 * set it, so that the caller decides the minimum and does not get the minimum
 * of the component by accident. The password methods give
 * `DEFAULT_MIN_PASSWORD_LENGTH`.
 *
 * @throws If `minimumLength` is less than {@link MIN_PASSWORD_LENGTH} or more
 * than `MAX_PASSWORD_LENGTH`. This is an error of the caller, not of the
 * user.
 *
 * DANGER: This replaces the password of any `userId`, with no proof. The
 * name says so because app code must not call it: only the password methods
 * of this package do, for a user they just created or verified.
 */
export const _internal_dangerous_setPassword = mutation({
  args: { userId: v.string(), password: v.string(), minimumLength: v.number() },
  returns: setPasswordResult,
  handler: async (
    ctx,
    { userId, password, minimumLength },
  ): Promise<SetPasswordResult> => {
    const userError = validateNewPassword(password, minimumLength);
    if (userError !== null) {
      return { success: false, userError };
    }
    await storePassword(ctx, userId, password);
    return { success: true };
  },
});

const verifyPasswordResult = v.union(
  v.object({ success: v.literal(true), authenticatedUser: v.string() }),
  v.object({ success: v.literal(false), userError: verifyPasswordUserError }),
);
type VerifyPasswordResult = Infer<typeof verifyPasswordResult>;

/**
 * Verify a user's password.
 *
 * On success, the result has an authenticated-user attestation for the user,
 * which the sign-in method exchanges for a session, or gives to
 * `setPasswordForExistingUser`.
 *
 * This enforces a rate limit (see `rateLimiter` above).
 *
 * The stored hash is an argon2id hash or a scrypt hash. A scrypt hash comes
 * from another system that wrote it in the table, for example the migration
 * from Convex Auth v1, which hashes with lucia `Scrypt`.
 */
export const verifyPassword = mutation({
  args: { userId: v.string(), password: v.string() },
  returns: verifyPasswordResult,
  handler: async (ctx, { userId, password }): Promise<VerifyPasswordResult> => {
    const status = await rateLimiter.limit(ctx, "verifyPassword", {
      key: userId,
    });
    if (!status.ok) {
      return {
        success: false,
        userError: { error: "RATE_LIMITED", retryAfterMs: status.retryAfter },
      };
    }

    // We validate the input string before validating the password.
    // This helps us to provide more user-friendly error messages
    // (e.g. we can warn them than the password they’re trying
    // is too short so it can’t be the right one), and is also
    // useful from a security perspective (we avoid resource
    // exhaustion attacks where an attacker makes us compute
    // hashes of really long passwords).
    //
    // Note that if we ever change the default password validation rules,
    // we need to make sure we edit the code so that validation here
    // still accepts older passwords.
    const userError = validatePasswordInputFormat(
      password,
      MIN_PASSWORD_LENGTH,
    );
    if (userError !== null) {
      return { success: false, userError };
    }

    const row = await passwordByUserId(ctx, userId);
    if (row === null) {
      // The app owns the user ↔ userId mapping, so an unknown userId is an
      // unrecoverable programming error rather than a user-facing condition.
      throw new Error(`No password stored for userId ${userId}.`);
    }
    const matches = row.passwordHashPHC.startsWith("$scrypt$")
      ? // lucia `Scrypt` (Convex Auth v1) hashes the NFKC form of the
        // password. `normalizePassword` gives NFC, which keeps the
        // compatibility characters, so it does not give the same bytes.
        await verifyScryptHash(password.normalize("NFKC"), row.passwordHashPHC)
      : await verifyPasswordHash(
          normalizePassword(password),
          row.passwordHashPHC,
        );
    if (!matches) {
      return { success: false, userError: { error: "INVALID_CREDENTIALS" } };
    }
    return {
      success: true,
      authenticatedUser: await dangerouslyAttestUser(ctx, {
        authenticatedUserId: userId,
      }),
    };
  },
});

function passwordByUserId(
  ctx: QueryCtx,
  userId: string,
): Promise<Doc<"passwords"> | null> {
  return ctx.db
    .query("passwords")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
}
