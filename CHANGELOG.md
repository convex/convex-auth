# Changelog

## Unreleased

### Upgrading from 2.1.0

1. For each existing user, call the `markUserIdCreated({ userId })` function
   of the core once (for example, in a migration over the users table). Do
   this also for the users that the app creates or imports without the core.
   Until then, `createUser` cannot tell that such a user is not new.
2. Move the `tokenEndpoint`, `issuer`, and `userInfoEndpoints` of a custom
   OAuth catalog to the env of its component in `convex.config.ts`
   (`TOKEN_ENDPOINT`, `ISSUERS`, `USERINFO_ENDPOINTS`, `ACCOUNT_ID_FIELD`).

### Breaking changes

- Sessions now come only from authenticated-user attestations: short-lived
  JWTs that a component signs (with the key of the deployment) when it
  verifies a user.
  The code of the app can no longer sign a user in without such a component.
  - The core functions `_internal_dangerous_createUser` and
    `_internal_dangerous_signIn` are replaced by `createUser` (creates the
    user with no session, and returns a new-user attestation) and
    `createSession` (takes an authenticated-user attestation,
    `authenticatedUser`). The `ctx.convexAuth.completeSignIn` helper is
    replaced by `createSession`.
  - The components connect their data to a new user only with the new-user
    attestation of the core: `setPasswordForNewUser` (password),
    `challenge.signUp.start({ newUser })` and
    `challenge.custom.completeForNewUser({ newUser })` (email),
    `finishRegistrationForNewUser({ newUser })` (passkey),
    `createAnonymousAccount({ newUser })` (anonymous, which now creates the
    anonymous ID itself), and `linkAccount` (OAuth).
  - `setPasswordForExistingUser` (password),
    `challenge.addEmail.start` (email), and
    `startRegistrationForExistingUser` (passkey) take an authenticated-user
    attestation (`authenticatedUser`) instead of a user ID.
    `_internal_dangerous_setPassword` is removed.
  - The functions that change the data of the signed-in user take a
    session-user attestation (`sessionUser`), which the core makes from the
    access token of the session (`ctx.convexAuth.attestSessionUser()`):
    `challenge.addEmail.complete` and `challenge.changeEmail.complete`
    (email), and `finishRegistrationForExistingUser` (passkey, replaces
    `_internal_dangerous_finishRegistrationForExistingUser`).
    `challenge.changeEmail.start` takes a session-user attestation and an
    authenticated-user attestation, and throws when the two users are
    different.
  - The functions that verify a user return an authenticated-user attestation
    in their `authenticatedUser` field: `verifyPassword`,
    `setPasswordForNewUser`, `challenge.signUp.complete`,
    `challenge.custom.complete`, `challenge.custom.completeForNewUser`,
    `finishAuthentication`, `finishRegistrationForNewUser`,
    `createAnonymousAccount`, `redeemTicket`, and `linkAccount`.
  - The OAuth components redeem tickets themselves (`redeemTicket`), with a
    fixed rule for the account ID. `claimTicket` and
    `_internal_dangerous_createAccount` are removed.
  - The core keeps the IDs of the users that it created or signed in, and
    `createUser` refuses one of them. Thus the core never attests that an
    existing user is new.
- The custom OAuth component (`authOauth`) reads the token endpoint, the
  issuers, the userinfo endpoints, and the account ID field from its env, not
  from the `setupOauth` catalog.

## 2.1.0

### New

- Two new sign-in methods: **magic link** (one form to sign in or sign up with a
  link sent by email), and **Discord**.
- The OAuth components now expose a `deleteUser` function, similar to other auth
  components. It erases the data stored in the component for a single user. This
  method is useful when implementing user deletion flow.
- The password component can now verify "scrypt" hashes. This is helpful when
  migrating from systems that use scrypt, like legacy convex-auth.
- The Google profile has `hostedDomain`, from the `hd` claim of the ID token, so
  that the user callbacks can restrict sign-in to a Google Workspace domain.

### Improvements

- The passkey component now tolerates a trailing slash in the `origin`
  configuration setting.
- The `challenge.custom.start` function of the email component now sends the
  email to the address as its owner verified it (the spelling stored in
  `verifiedEmails`).

## 2.0.0

First stable release of v2. Breaking changes from 2.0.0-beta.0 — see the upgrade steps.

### Upgrading from beta.0

1. Upgrade `convex` to 1.48.0 or later.
2. Use `convexAuthProvider()` in `convex/auth.config.ts`. The deployment now
   issues the JWTs, so remove the `JWT_PRIVATE_KEY` and `JWKS` environment
   variables.
3. Mount the core component as `auth`; the `componentName` option is gone.
4. Update the user callbacks (`createUser`, `onSignIn`): they receive
   `method: { name, profile }` instead of `provider: { name, profile }`, and no
   account ID. Method names are now `"usernamePassword"` and
   `"usernamePasskey"`. For OAuth, `profile.id` is the provider's account ID.
5. Migrate the data:
   - optionally, copy the OAuth rows of `auth/accounts` into the `accounts`
     table of their component (`authGoogle`, `authGithub`, `authApple`). An
     OAuth user without a copied row gets a new app user on their next sign-in.
   - clear `authAnonymous/accounts`, then delete `auth/accounts`.
   - clear `auth/sessions` and `auth/refreshTokens`, which signs every user out.

### Breaking changes

- Sessions are now stateful: a JWT is only valid while its session lives, and
  its `sub` is the session ID. Use `getAuthUserId` to get the user.
- Each OAuth component keeps its own `accounts` table and its own
  `getUserIdByAccount`. The core's `getUserIdByAccount` is removed.
- Renamed `completeSignUp`/`useCompleteSignUp` to
  `completeSignUpWithEmailPassword`/`useCompleteSignUpWithEmailPassword`,
  `*ProviderOptions` to `*Options`, and the test helpers `register*Provider`
  to `register*`.
- Renamed the refresh-token TTL option to `refreshInactivityTimeoutSeconds`,
  and added `sessionMaxLifetimeSeconds` (default 30 days).
- `setPassword` of the password component requires `minimumLength`.
- Component functions that trust their caller's arguments now have an
  `_internal_dangerous_` prefix (for example `auth.public.signIn`).
- Errors use consistent codes: `NOT_LOGGED_IN`, `INCORRECT_CODE`, and
  `OTHER_ERROR` for OAuth client errors.
- Removed the `npx @convex-dev/auth` CLI. The anonymous method, TOTP, and the
  API for custom OAuth providers are no longer exported.

### New

- Session revocation. Password recovery signs out all of the user's
  sessions, and clients sign out as soon as their session is revoked.
- `@convex-dev/auth/methods/username-passkey/react-custom` for React Native
  and other custom passkey integrations.
- The passkey origin can be an array.

### Improvements

- At most 100 sessions per user; the least recently refreshed one is evicted.
- Passwords imported from v1 with 8 or more characters still work; new
  passwords still need 10. More common passwords are rejected.
- Setup validates TTLs, email link URLs, and the OAuth `httpPrefix`.
  Usernames are capped at 100 characters, and email addresses that Resend
  can't deliver to are rejected.
- Next.js: works with Cache Components.

## 2.0.0-beta.0

Some API and schema breaking changes - see below

- added the email component and the EmailPassword method (sign-up with
  email validation, sign-in, password change/recovery, email change), with
  React hooks and the react-email-password example
- gave Google and GitHub their own OAuth components; OAuth now works under
  `ConvexAuthNextjsProvider`
- reworked session refresh for more reliable behavior; requires clearing the
  `auth/sessions` table due to a schema change
- renamed the React hooks and the `auth.ts` functions, reorganized
  import paths, replaced wildcard exports with explicit entries, prefixed
  component names with `auth`

## 2.0.0-alpha.2

- added passkey management support (add/remove/rename)
- added change password support
- added Apple OAuth support
- hardened refresh token reuse prevention
- switched to SimpleWebAuthn for passkeys

## 2.0.0-alpha.1

Initial v2 alpha

- no major dependencies
- supports password, passkey, google, github providers
- nextjs ssr support for password, passkey

## 0.0.95

- fix: a failed OTP/magic-link sign-in no longer consumes the verification code
  it rejected
- fix: `signIn` called with only a `code` now resolves with `{ tokens: null }`
  for every failure instead of rejecting for some

## 0.0.94

- chore: bump `@auth/core` peer dependency (#320) @eden881

## 0.0.93

- fix: downgrade log levels for expected auth flows (#336) @Hades32

## 0.0.92

- feat: expose useAuth (#326) @Hades32
- fix: shorten test provider id to fix deploy-blocking env var name (#300)

## 0.0.91

- feat: add `jwt.customClaims` hook for custom JWT claims (#298) @Hades32
- feat: add `beforeSessionCreation` callback hook (#296) @focus-stefano
- fix: password reset code not validated against email (#285)
- fix: restore isLoading guard during URL code sign-in (#288)
- fix: window is undefined bug (#277) @nyoung697
- fix: use shx for cross-platform build scripts (#290)
- fix: remove clean git tree requirement from setup CLI (#297)
- docs: update nextjsMiddlewareRedirect (#244) @johncmunson
- docs: update server.mdx createAccount() (#247) @CodeZeno

## 0.0.90

- fix negative `shouldHandleCode` logic for client

## 0.0.89

- Accept `shouldHandleCode` as a boolean or function, and support async function
  in middleware.

## 0.0.88

- Add new cli options `--allow-dirty-git-state` and `--web-server-url <url>` to
  enable running non-interactively.

## 0.0.87

- Add missing `shouldHandleCode` prop to Next.js server provider

## 0.0.86

- Fix RN enviornment checks for Expo 53+ for real

## 0.0.85

- Fix RN enviornment checks for Expo 53+

## 0.0.84

- Accept `shouldHandleCode` in ConvexAuthProvider

## 0.0.83

- Fix auth error messages not propagating from backend to client for Next.js

## 0.0.82

- Add `shouldHandleCode` prop to React/Next.js clients and Next.js middleware to
  allow for custom code handling.

## 0.0.81

- Retry token fetch on network errors
- Update the CLI script to work in non-interactive terminals

## 0.0.80

- Fix a race when quickly refreshing a page or using redirects that refresh the
  page.

## 0.0.79

- Expose function reference types `SignInAction` and `SignOutAction` for the
  benefit of other client implementations (Svelte, Solid, etc.). As with all
  APIs in the library these are not stable and may change until this library
  reaches 1.0.

- Add a platform check in the recommended `ConvexAuthProvider` use for React
  Native in docs.

- Fix auth refresh silent failure for React Native. This has been a slippery
  issue, if you use Convex Auth in a React Native app please let us know if this
  fixes for you.

## 0.0.78

- Add support for
  [custom OAuth callback and sign-in URLs](https://labs.convex.dev/auth/advanced#custom-callback-and-sign-in-urls)

- Next.js middleware function `isAuthenticated` fails more loudly; previously it
  returned false in the case of a Convex backend that didn't expose an endpoint
  called `auth:isAuthenticated`, now it throws an error. This should help people
  with the migration required for 0.0.76.

## 0.0.77

- Fix syntax of an import to work with convex-test.

## 0.0.76

- BREAKING: A change in the logic for isAuthenticated for Next.js: it now
  involves a server-side check. Update your auth.ts file by adding a new
  `isAuthenticated` endpoint to the list of exported Convex functions, like

  ```
  export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth(...
  ```

  If you're not using Next.js, you should still add this named export as it's
  the new suggested set of publicly exposed endpoints, but nothing should break
  if you don't.

- Potentially breaking: For NextJS, switched to `path-to-regexp` 6.3.0 to avoid
  ReDoS vulnerability. That version, while protected from the vulnerability, has
  less expressive RegEx pattern support. If you are using `createRouteMatcher`
  in middleware, it might not match some patterns that were previously available
  in the 0.7.x series. See the docs for supported patterns:
  https://www.npmjs.com/package/path-to-regexp/v/6.3.0.
- Upgraded to `@auth/core` 0.37.3. You may need upgrade @auth/core to "~0.37.3".
- Updated OAuth integration docs for supported providers (available at
  https://labs.convex.dev/auth/config/oauth).

## 0.0.75

- BREAKING: `convexAuthNextjsToken()` and `isAuthenticatedNextjs()` now return
  promises so must be `await`ed.
- Support for Next.js 15.
- Update convex peer dependency to ^1.17.0

## 0.0.74

- Fix to header propagation in Next.js middleware
- Update Password provider to separate password requirement validation from
  custom profile information
  - **Breaking** If using Password with a custom profile to enforce password
    requirements, you must now implement `validatePasswordRequirements`

## 0.0.73

- Update implementation of refresh tokens reuse **Note:** After upgrading to
  this version, downgrading will require migrating the `authRefreshTokens` table
  to drop the `parentRefreshTokenId` field.
- Add configuration for cookie age in Next.js middleware

## 0.0.72

- Upgrade + pin `@auth/core` to 0.36.0 to avoid issues with mismatched types

## 0.0.71

- Fix bug with setting auth cookies on Next.js response

## 0.0.70

- Improve error handling when calling Convex auth functions from Next.js

## 0.0.69

- Add a 10s reuse window for refresh tokens

**Note:** After upgrading to this version, downgrading will require migrating
the `authRefreshTokens` table to drop the `firstUsedTime` field.

- Fix exported type for `signIn` from `convexAuth`

## 0.0.68

- [Next.js] Propagate auth cookies in middleware follow up
- Introduce `convexAuth.isAuthenticated()` and `convexAuth.getToken()` in favor
  of `isAuthenticatedNextJs()` and `convexAuthNextJsToken()` for middleware.

## 0.0.67

- [Next.js] Propagate auth cookies in middleware

## 0.0.66

- [Next.js] Match auth routes to proxy to Convex with and without trailing slash

## 0.0.65

- Add verbose logging to Next.js middleware

## 0.0.64

- Fix issue with re-entrant `fetchAccessToken` with a mutex

---

Previous versions are documented in git history.
