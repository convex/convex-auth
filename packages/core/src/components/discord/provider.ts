import type { Doc } from "./_generated/dataModel.ts";
import { env, internalMutation, mutation, query } from "./_generated/server.ts";
import { buildProviderFunctions } from "../../lib/oauth/providerFunctions.ts";
import { userInfoFieldAccountId } from "../../lib/oauth/dbHelpers.ts";

export const {
  _internal_dangerous_createAuthorizationRequest,
  claimAuthorizationRequest,
  createTicket,
  redeemTicket,
  linkAccount,
  getUserIdByAccount,
  deleteUser,
} = buildProviderFunctions<
  Doc<"authorizationRequests">,
  Doc<"tickets">,
  Doc<"accounts">
>({
  query,
  mutation,
  internalMutation,
  clientId: () => env.CLIENT_ID,
  accountId: userInfoFieldAccountId("user", "id"),
});
