/**
 * Everything about Claude that never varies between apps. This component
 * serves Claude only, so these are constants rather than configuration.
 *
 * @module
 */

/** Where the browser is sent to sign in. */
export const AUTHORIZATION_ENDPOINT = "https://auth.claude.com/oauth/authorize";

/** Where the authorization code is exchanged for tokens. */
export const TOKEN_ENDPOINT = "https://auth.claude.com/v1/oauth/token";

/**
 * Accepted `iss` values for Claude's callback parameter (RFC 9207) and
 * id_tokens.
 */
export const ISSUERS = ["https://identity.anthropic.com/users"];

/**
 * What the sign-in asks for. `openid` is what makes Claude return the id_token
 * the profile is built from.
 */
export const SCOPES = ["openid", "email", "profile"];

/** The name this provider's accounts are namespaced under in the core. */
export const PROVIDER_NAME = "claude";
