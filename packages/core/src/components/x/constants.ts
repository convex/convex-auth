/**
 * Everything about X that never varies between apps. That is the endpoints,
 * the scopes, how the token endpoint authenticates the client, and the shape
 * its userinfo endpoint returns.
 *
 * This component serves X only, so these are constants rather than
 * configuration. The response types live here because the endpoint map is
 * keyed by them.
 *
 * @module
 */
import type { TokenEndpointAuthMethod } from "../../lib/oauth/callback.ts";

/** Where the browser is sent to sign in. */
export const AUTHORIZATION_ENDPOINT = "https://x.com/i/oauth2/authorize";

/** Where the authorization code is exchanged for tokens. */
export const TOKEN_ENDPOINT = "https://api.x.com/2/oauth2/token";

/**
 * X authenticates a confidential client ("Web app, automated app or bot")
 * only with an HTTP Basic header, and answers credentials in the body with
 * "Missing valid authorization header".
 */
export const TOKEN_ENDPOINT_AUTH_METHOD: TokenEndpointAuthMethod =
  "client_secret_basic";

/** The X `/2/users/me` fields the mapping reads. */
type XUser = {
  id: string;
  name: string;
  username: string;
  profile_image_url?: string;
  /**
   * The user's email. X sends it only when the `users.email` scope was
   * granted and the user has an email that X confirmed.
   */
  confirmed_email?: string;
};

/**
 * The responses the component's userinfo endpoints produce, keyed the way
 * {@link USER_INFO_ENDPOINTS} names them. X wraps the user in `data`. This is
 * what X is trusted to return; the responses are not validated against it at
 * runtime.
 */
export type XUserInfo = { user: { data?: XUser } };

/**
 * What the callback fetches with the access token, keyed by the name the
 * profile mapping reads each response under. X is plain OAuth and returns no
 * id_token, so this is where identity comes from. `/2/users/me` returns only
 * `id`, `name` and `username` unless `user.fields` asks for more.
 */
export const USER_INFO_ENDPOINTS: Record<keyof XUserInfo, string> = {
  user: "https://api.x.com/2/users/me?user.fields=profile_image_url,confirmed_email",
};

/**
 * What the sign-in asks for. `/2/users/me` needs `tweet.read` and
 * `users.read`, and `users.email` adds `confirmed_email`. `offline.access` is
 * left out: it only issues a refresh token, which sign-in never uses.
 */
export const SCOPES = ["tweet.read", "users.read", "users.email"];

/** The name this provider's accounts are namespaced under in the core. */
export const PROVIDER_NAME = "x";
