/**
 * The auth client for Next.js apps (App Router) that create their own
 * `ConvexReactClient`.
 *
 * 1. Create the auth client outside your components with
 *    {@link createNextjsAuthClient}.
 * 2. Pass the auth client as the `auth` prop of `ConvexAuthProvider` from
 *    `@convex-dev/auth/react`.
 * 3. Pass the access token that a Server Component reads with
 *    `convexAuthNextjsAccessToken` as the `initialToken` prop.
 *
 * @module
 */
export {
  createNextjsAuthClient,
  type CreateNextjsAuthClientOptions,
} from "./createNextjsAuthClient.ts";
export type { ConvexAuthClient } from "../../browser/createAuthClient.ts";
export type { TokenStorage } from "../../browser/storage.ts";
export type { ConvexAuthApi } from "../../lib/types.ts";
