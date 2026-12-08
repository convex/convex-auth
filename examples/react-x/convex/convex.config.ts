import { defineApp } from "convex/server";
import { v } from "convex/values";
import auth from "@convex-dev/auth/convex.config.js";
import authX from "@convex-dev/auth/components/x/convex.config.js";

const app = defineApp({
  env: {
    AUTH_X_CLIENT_ID: v.string(),
    AUTH_X_CLIENT_SECRET: v.string(),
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
// https://happy-animal-123.convex.site/oauth/x/callback
app.use(authX, {
  httpPrefix: "/oauth/x",
  env: {
    CLIENT_ID: app.env.AUTH_X_CLIENT_ID,
    CLIENT_SECRET: app.env.AUTH_X_CLIENT_SECRET,
  },
});

export default app;
