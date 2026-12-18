import { defineApp } from "convex/server";
import { v } from "convex/values";
import auth from "@convex-dev/auth/convex.config.js";
import authFacebook from "@convex-dev/auth/components/facebook/convex.config.js";

const app = defineApp({
  env: {
    AUTH_FACEBOOK_CLIENT_ID: v.string(),
    AUTH_FACEBOOK_CLIENT_SECRET: v.string(),
    // Defaults in auth.ts.
    SITE_URL: v.optional(v.string()),
  },
});

app.use(auth);

// The `httpPrefix` below controls where the component's `callback` route is
// mounted. That gets combined with the `CONVEX_SITE_URL` to form the full
// redirect URI that needs to be set on the remote identity provider config.
//
// The full redirect URI will be something like:
//
// https://happy-animal-123.convex.site/oauth/facebook/callback
app.use(authFacebook, {
  httpPrefix: "/oauth/facebook",
  env: {
    CLIENT_ID: app.env.AUTH_FACEBOOK_CLIENT_ID,
    CLIENT_SECRET: app.env.AUTH_FACEBOOK_CLIENT_SECRET,
  },
});

export default app;
