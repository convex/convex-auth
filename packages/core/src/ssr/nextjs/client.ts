/**
 * Auth client for Next.js apps that use the App Router. Use this entry point
 * if your app creates its own `ConvexReactClient`. If not, use the
 * `ConvexAuthNextjsServerProvider` component that `setupConvexAuthNextjs`
 * returns.
 *
 * 1. Create the auth client outside your components with
 *    {@link createNextjsAuthClient}.
 * 2. Pass the auth client as the `auth` prop of `ConvexAuthProvider` from
 *    `@convex-dev/auth/react`.
 * 3. Read the access token in a Server Component with
 *    `convexAuthNextjsAccessToken`.
 * 4. Pass the access token as the `initialToken` prop of `ConvexAuthProvider`.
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
