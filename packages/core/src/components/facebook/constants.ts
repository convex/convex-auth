/**
 * Everything about Facebook that never varies between apps. That is the
 * endpoints, the scopes, and the shape its userinfo endpoint returns.
 *
 * This component serves Facebook only, so these are constants rather than
 * configuration. The response types live here because the endpoint map is
 * keyed by them.
 *
 * @module
 */

/**
 * The Graph API version every endpoint is pinned to. Facebook retires a
 * version about two years after its release and then serves requests for it
 * with the oldest version still available, so an outdated pin changes
 * behavior rather than failing.
 */
const GRAPH_API_VERSION = "v27.0";

/** Where the browser is sent to sign in. */
export const AUTHORIZATION_ENDPOINT = `https://www.facebook.com/${GRAPH_API_VERSION}/dialog/oauth`;

/** Where the authorization code is exchanged for tokens. */
export const TOKEN_ENDPOINT = `https://graph.facebook.com/${GRAPH_API_VERSION}/oauth/access_token`;

/** The Graph API `/me` fields the mapping reads. */
type FacebookUser = {
  id: string;
  name?: string;
  email?: string;
  picture?: { data?: { url?: string } };
};

/**
 * The responses the component's userinfo endpoints produce, keyed the way
 * {@link USER_INFO_ENDPOINTS} names them. This is what Facebook is trusted to
 * return; the responses are not validated against it at runtime.
 */
export type FacebookUserInfo = { user: FacebookUser };

/**
 * What the callback fetches with the access token, keyed by the name the
 * profile mapping reads each response under. Facebook Login is plain OAuth
 * here (an id_token is only issued for the `openid` scope, which is not
 * requested), so this is where identity comes from. The Graph API returns
 * only the `id` and `name` unless the fields are listed.
 */
export const USER_INFO_ENDPOINTS: Record<keyof FacebookUserInfo, string> = {
  user: `https://graph.facebook.com/${GRAPH_API_VERSION}/me?fields=id,name,email,picture`,
};

/**
 * What the sign-in asks for. `public_profile` is the name and picture, and
 * `email` adds the email address.
 */
export const SCOPES = ["public_profile", "email"];

/** The name this provider's accounts are namespaced under in the core. */
export const PROVIDER_NAME = "facebook";
