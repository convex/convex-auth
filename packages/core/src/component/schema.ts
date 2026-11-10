import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // The IDs of the app users that the core created, signed in, or that the app
  // marked as created (`markUserIdCreated`). `createUser` refuses these IDs,
  // thus the core never attests that an existing user is new.
  createdUserIds: defineTable({
    userId: v.string(),
  }).index("by_userId", ["userId"]),

  // One row per live session. Its refresh tokens live in `refreshTokens`.
  // Sign-out, revocation, and refresh-token reuse detection delete the row
  // right away; an expired session's row is deleted by a background loop in
  // cleanup.ts shortly after it expires. A session expires once it goes
  // `refreshInactivityTimeoutSeconds` without a refresh, or at the latest
  // `sessionMaxLifetimeSeconds` after its `_creationTime`, under the values
  // configured when it is checked.
  // The row is only written when the session is created or deleted, so a query
  // reading it (e.g. to check session liveness) is not invalidated by token
  // refreshes.
  sessions: defineTable({
    userId: v.string(),
    // The path of the component that attested the user when the session was
    // created (`createSession`), for example `"authPassword"`.
    component: v.string(),
  }).index("by_user", ["userId"]),

  // Every refresh token a session has handed out and still remembers, by its
  // SHA-256 hash. The raw refresh token is never stored.
  //
  // A token's `state` is one of:
  //
  //  - `issued`: handed to a client, but not yet redeemed. Sign-in issues the
  //    session's first token, and each refresh issues another.
  //  - `redeemed`: presented once, so its holder evidently received it.
  //    Presenting it again issues another token and leaves it redeemed, which
  //    is what lets a client whose refresh response was lost (a device
  //    sleeping mid-request) retry with the token it still holds.
  //  - `spent`: a redeemed token, replaced when a later issued token was
  //    redeemed. Its holder has moved on.
  //  - `dropped`: an issued token discarded when a sibling was redeemed.
  //    Whoever holds it forked from the holder of the redeemed one.
  //
  // Presenting an issued token redeems it, spends the session's previous
  // redeemed token, and drops the other issued ones, so a session has at most
  // one redeemed token (none before its first refresh), and every issued token
  // descends from it. Presenting a spent or dropped token means the session's
  // holders have diverged, which revokes the session. Spent and dropped rows
  // are kept for `SPENT_TOKEN_HORIZON_MS` after `retiredAt`, then pruned.
  //
  // Each refresh inserts a row, so a session's freshness (when it last
  // refreshed) can be derived from the `_creationTime` of its newest row via
  // the `by_session_state` index; the session row itself stores no timestamp.
  //
  // A token stores no expiry: it expires `refreshInactivityTimeoutSeconds`
  // after its `_creationTime`, under the timeout configured when it is checked
  // (and with its session, at the session's max lifetime). A changed timeout
  // thus applies to every outstanding token, not just the ones issued after the
  // change. The `by_state` index lets the inactivity cleanup loop scan the
  // issued tokens of every session oldest first, which finds the sessions that
  // expired under the current timeout.
  refreshTokens: defineTable({
    hash: v.string(),
    sessionId: v.id("sessions"),
    state: v.union(
      v.literal("issued"),
      v.literal("redeemed"),
      v.literal("spent"),
      v.literal("dropped"),
    ),
    // When the token became spent or dropped.
    retiredAt: v.optional(v.number()),
  })
    .index("by_hash", ["hash"])
    .index("by_session_state", ["sessionId", "state", "retiredAt"])
    .index("by_state", ["state", "retiredAt"]),

  // The session lifetimes the app last passed in, so that the cleanup loops,
  // which run with no caller to pass them, know when a session expires. At
  // most one row. The functions that take the lifetimes as args (sign-in and
  // refresh) write it when the values they get differ from the stored ones,
  // which is rare, thus reading it on every refresh stays cheap.
  ttlConfig: defineTable({
    refreshInactivityTimeoutSeconds: v.number(),
    sessionMaxLifetimeSeconds: v.number(),
  }),
});
