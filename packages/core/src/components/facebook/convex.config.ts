import { defineComponent } from "convex/server";
import { v } from "convex/values";

/**
 * The Facebook oauth component. Install it once, with the `httpPrefix` its
 * callback is served under, and bind the Facebook app's App ID and App Secret:
 *
 * ```ts
 * app.use(authFacebook, {
 *   httpPrefix: "/oauth/facebook",
 *   env: {
 *     CLIENT_ID: app.env.AUTH_FACEBOOK_CLIENT_ID,
 *     CLIENT_SECRET: app.env.AUTH_FACEBOOK_CLIENT_SECRET,
 *   },
 * });
 * ```
 */
const component = defineComponent("authFacebook", {
  env: {
    CLIENT_ID: v.string(),
    CLIENT_SECRET: v.string(),
  },
});

export default component;
