import { GenericId, Infer, v } from "convex/values";
import { ActionCtx, MutationCtx } from "../types.js";
import * as Provider from "../provider.js";
import { getAccountOrThrow, upsertUserAndAccount } from "../users.js";
import { getAuthSessionId } from "../sessions.js";
import { LOG_LEVELS, logWithLevel, sha256 } from "../utils.js";

export const createVerificationCodeArgs = v.object({
  accountId: v.optional(v.id("authAccounts")),
  provider: v.string(),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  code: v.string(),
  expirationTime: v.number(),
  allowExtraProviders: v.boolean(),
});

type ReturnType = string;

export async function createVerificationCodeImpl(
  ctx: MutationCtx,
  args: Infer<typeof createVerificationCodeArgs>,
  getProviderOrThrow: Provider.GetProviderOrThrowFunc,
  config: Provider.Config,
): Promise<ReturnType> {
  logWithLevel(LOG_LEVELS.DEBUG, "createVerificationCodeImpl args:", {
    ...args,
    code: "<redacted>",
  });
  const {
    email,
    phone,
    code,
    expirationTime,
    provider: providerId,
    accountId: existingAccountId,
    allowExtraProviders,
  } = args;
  const provider = getProviderOrThrow(providerId, allowExtraProviders);
  if (provider.type !== "email" && provider.type !== "phone") {
    throw new Error(
      `Provider "${providerId}" does not send verification codes`,
    );
  }
  const identifier = provider.type === "email" ? email : phone;
  if (identifier === undefined) {
    throw new Error(
      `Missing \`${provider.type}\` param for provider "${providerId}"`,
    );
  }
  const existingAccount =
    existingAccountId !== undefined
      ? await getAccountOrThrow(ctx, existingAccountId)
      : await ctx.db
          .query("authAccounts")
          .withIndex("providerAndAccountId", (q) =>
            q.eq("provider", providerId).eq("providerAccountId", identifier),
          )
          .unique();

  const { accountId } = await upsertUserAndAccount(
    ctx,
    await getAuthSessionId(ctx),
    existingAccount !== null
      ? { existingAccount }
      : { providerAccountId: identifier },
    provider.type === "email"
      ? { type: "email", provider, profile: { email: identifier } }
      : { type: "phone", provider, profile: { phone: identifier } },
    config,
  );
  await generateUniqueVerificationCode(
    ctx,
    accountId,
    providerId,
    code,
    expirationTime,
    provider.type === "email" ? { email: identifier } : { phone: identifier },
  );
  return identifier;
}

export const callCreateVerificationCode = async (
  ctx: ActionCtx,
  args: Infer<typeof createVerificationCodeArgs>,
): Promise<ReturnType> => {
  return ctx.runMutation("auth:store" as any, {
    args: {
      type: "createVerificationCode",
      ...args,
    },
  });
};

async function generateUniqueVerificationCode(
  ctx: MutationCtx,
  accountId: GenericId<"authAccounts">,
  provider: string,
  code: string,
  expirationTime: number,
  { email, phone }: { email?: string; phone?: string },
) {
  const existingCode = await ctx.db
    .query("authVerificationCodes")
    .withIndex("accountId", (q) => q.eq("accountId", accountId))
    .unique();
  if (existingCode !== null) {
    await ctx.db.delete(existingCode._id);
  }
  await ctx.db.insert("authVerificationCodes", {
    accountId,
    provider,
    code: await sha256(code),
    expirationTime,
    emailVerified: email,
    phoneVerified: phone,
  });
}
