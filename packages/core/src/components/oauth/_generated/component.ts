/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    provider: {
      _internal_dangerous_createAccount: FunctionReference<
        "mutation",
        "internal",
        { providerAccountId: string; userId: string },
        null,
        Name
      >;
      _internal_dangerous_createAuthorizationRequest: FunctionReference<
        "mutation",
        "internal",
        {
          codeVerifier: string;
          providerName: string;
          redirectTo: string;
          stateHash: string;
        },
        { callbackUrl: string; clientId: string },
        Name
      >;
      claimTicket: FunctionReference<
        "mutation",
        "internal",
        { providerName: string; stateHash: string; ticketCodeHash: string },
        null | { encryptedPayload: string },
        Name
      >;
      deleteUser: FunctionReference<
        "mutation",
        "internal",
        { userId: string },
        { deleted: number },
        Name
      >;
      getUserIdByAccount: FunctionReference<
        "query",
        "internal",
        { providerAccountId: string },
        string | null,
        Name
      >;
      linkAccount: FunctionReference<
        "mutation",
        "internal",
        { newUser: string; ticketCode: string },
        { authenticatedUser: string },
        Name
      >;
      redeemTicket: FunctionReference<
        "mutation",
        "internal",
        { providerName: string; state: string; ticketCode: string },
        | null
        | {
            authenticatedUser: string;
            kind: "existing";
            payload: string;
            providerAccountId: string;
          }
        | { kind: "new"; payload: string; providerAccountId: string },
        Name
      >;
    };
  };
