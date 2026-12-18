// The background loops that erase expired sessions. `refresh` refuses an
// expired session on its own, so the loops don't enforce expiry: they simply
// clean up sessions that have expired and can no longer be refreshed.
//
// A session expires at the sooner of two deadlines: one inactivity timeout
// after its newest issued token was issued, or one max lifetime after it was
// created. The inactivity loop erases sessions that haven't refreshed recently
// enough. The max-lifetime loop erases sessions once they reach their max
// lifetime.
//
// The lifetimes are set by the app and the loops see updated values any time
// a session is created or refreshed (see `recordTtlConfig`).
//
// A loop stays in the batch worker's running state while there is a session:
// once nothing is expired, it sleeps until the oldest row expires. A sign-in
// pings a running loop at the cost of one read. The loop goes idle when no row
// is left, and the next sign-in starts it again.
//
// The loops are tuned to be conservative in batch size and throughput.
// Typically they process few sessions at a time, but when many expire at once
// (e.g. after a lifetime is lowered), each erased session schedules the
// erasure of its tokens, so the loops pace themselves to work through the
// backlog without swamping the scheduler (see `BATCH_INTERVAL_MS`).

import { v } from "convex/values";
import { defineBatchWorkerValidators, ping } from "@convex-dev/batch-worker";
import { components, internal } from "./_generated/api.ts";
import { internalMutation, internalQuery } from "./_generated/server.ts";
import type { MutationCtx } from "./_generated/server.ts";
import {
  refreshTokenInactivityExpiresAt,
  sessionMaxLifetimeExpiresAt,
  storedTtlConfig,
} from "./expiry.ts";
import { deleteSession, newestIssuedToken } from "./sessions.ts";

// The names of the batch worker loops that erase expired sessions.
export const INACTIVITY_WORKER_NAME = "inactiveSessions";
export const MAX_LIFETIME_WORKER_NAME = "maxLifetimeSessions";

// How many expired rows one worker mutation handles. If there are many sessions
// to clean up, this keeps the operations within the transaction limits.
export const BATCH_SIZE = 100;

// How long a loop waits after a full batch before it handles the next one.
// Cleanup is not an urgent task and this delay helps avoid racing to complete
// when there is a backlog of work.
export const BATCH_INTERVAL_MS = 2_000;

/**
 * What a worker mutation returns to the batch worker: the cursor to move back
 * to when resuming, if it found a row now unexpired, and how long the loop
 * waits before its next run. That is a short wait after a full batch, or else
 * the time until the oldest row left expires. With neither, the loop runs
 * again right away.
 */
function workerResult(
  batchLength: number,
  resumeAtTimestamp: number | undefined,
  nextExpiresAt: number | undefined,
): { cursor?: number; debounceMs?: number } | null {
  let debounceMs: number | undefined;
  if (batchLength >= BATCH_SIZE) {
    debounceMs = BATCH_INTERVAL_MS;
  } else if (resumeAtTimestamp === undefined && nextExpiresAt !== undefined) {
    // (A row that was kept expires before `nextExpiresAt`, thus the next run
    // looks for the oldest row again.)
    debounceMs = sleepMs(nextExpiresAt - Date.now());
  }
  if (resumeAtTimestamp === undefined && debounceMs === undefined) {
    return null;
  }
  return {
    ...(resumeAtTimestamp !== undefined && { cursor: resumeAtTimestamp }),
    ...(debounceMs !== undefined && { debounceMs }),
  };
}

// The longest a loop sleeps between checks.
const MAX_SLEEP_MS = 24 * 60 * 60 * 1000;

// How long past an expiry a loop sleeps, so that the row has expired when the
// loop looks.
const EXPIRY_MARGIN_MS = 60 * 1000;

/**
 * Make sure that both background cleanup loops run.
 *
 * Call this function after a session starts, and after the stored lifetimes
 * change. Pass the lifetimes that are stored now.
 *
 * A loop that is idle starts, and runs first when the new session expires. A
 * loop that is running is left alone, unless its lifetime got shorter: the
 * batch worker then pulls the loop's next run earlier, to at most one new
 * lifetime from now.
 */
export async function scheduleSessionCleanup(
  ctx: MutationCtx,
  opts: {
    refreshInactivityTimeoutSeconds: number;
    sessionMaxLifetimeSeconds: number;
  },
) {
  await ping(ctx, components.batchWorker, {
    name: INACTIVITY_WORKER_NAME,
    workQuery: internal.cleanup.getExpiredTokens,
    workerMutation: internal.cleanup.deleteExpiredTokens,
    config: {
      debounceMs: sleepMs(opts.refreshInactivityTimeoutSeconds * 1000),
    },
  });
  await ping(ctx, components.batchWorker, {
    name: MAX_LIFETIME_WORKER_NAME,
    workQuery: internal.cleanup.getSessionsPastMaxLifetime,
    workerMutation: internal.cleanup.deleteSessionsPastMaxLifetime,
    config: { debounceMs: sleepMs(opts.sessionMaxLifetimeSeconds * 1000) },
  });
}

/** How long a loop sleeps for a row that expires `msUntilExpiry` from now. */
function sleepMs(msUntilExpiry: number): number {
  return Math.min(MAX_SLEEP_MS, Math.max(0, msUntilExpiry) + EXPIRY_MARGIN_MS);
}

// --- The inactivity loop ---------------------------------------------------

const vTokenEvents = v.array(v.object({ id: v.id("refreshTokens") }));

const inactivityValidators = defineBatchWorkerValidators({
  batch: {
    events: vTokenEvents,
    // When the oldest token that is not expired yet expires. Not set with a
    // full batch.
    nextExpiresAt: v.optional(v.number()),
  },
  // The cursor is the `_creationTime` of the last issued token that the loop
  // handled. Every issued token below it is gone (see `deleteExpiredTokens`),
  // thus the next scan starts at it and does not read their tombstones.
  //
  // The batch worker docs warn that `_creationTime` is assigned when a mutation
  // starts, so a slow mutation can insert a row behind the cursor. The scan
  // only reads tokens older than one inactivity timeout, and no mutation runs
  // that long, thus no token can land behind it.
  cursor: v.number(),
});

/**
 * Find the next batch of `issued` refresh tokens that are past the inactivity
 * timeout.
 *
 * Scanning `issued` tokens oldest first finds inactive sessions in the order
 * in which they expired.
 *
 * Unless the batch is full, it also says when the oldest token left expires,
 * and the loop sleeps until then (or for `MAX_SLEEP_MS`, if sooner). The loop
 * goes idle when no token is left.
 */
export const getExpiredTokens = internalQuery({
  args: inactivityValidators.vQueryArgs,
  returns: inactivityValidators.vQueryReturns,
  handler: async (ctx, args) => {
    const stored = await storedTtlConfig(ctx);
    // No sign-in or refresh has stored the lifetimes yet, and those are what
    // ping the loop, thus this is only reachable through a manual start.
    if (stored === null) {
      return { kind: "idle" as const };
    }
    const timeoutSeconds = stored.refreshInactivityTimeoutSeconds;
    const now = Date.now();
    const expiredUpTo = now - timeoutSeconds * 1000;
    const expired = await ctx.db
      .query("refreshTokens")
      .withIndex("by_state", (q) =>
        q
          .eq("state", "issued")
          .eq("retiredAt", undefined)
          .gte("_creationTime", args.cursor ?? 0)
          .lte("_creationTime", expiredUpTo),
      )
      .take(BATCH_SIZE);
    // After a full batch the loop comes back for more. Otherwise it sleeps
    // until the oldest token left expires.
    const next =
      expired.length < BATCH_SIZE
        ? await ctx.db
            .query("refreshTokens")
            .withIndex("by_state", (q) =>
              q
                .eq("state", "issued")
                .eq("retiredAt", undefined)
                .gt("_creationTime", expiredUpTo),
            )
            .first()
        : null;
    if (expired.length === 0 && next === null) {
      return { kind: "idle" as const };
    }
    return {
      kind: "work" as const,
      batch: {
        events: expired.map((row) => ({ id: row._id })),
        ...(next !== null && {
          nextExpiresAt: refreshTokenInactivityExpiresAt(next, timeoutSeconds),
        }),
      },
      ...(expired.length > 0 && {
        cursor: expired[expired.length - 1]._creationTime,
      }),
    };
  },
});

/**
 * Erase one batch of inactive sessions.
 *
 * The query ran on a snapshot that takes no read dependencies, thus each token
 * is checked again here. A token that was redeemed or retired since is no
 * longer this loop's to handle. A token that the stored inactivity timeout no
 * longer expires (it was raised in between) is kept, and the cursor is moved
 * back to it so that a later scan finds it again.
 */
export const deleteExpiredTokens = internalMutation({
  args: inactivityValidators.vMutationArgs,
  returns: inactivityValidators.vMutationReturns,
  handler: async (ctx, { events, nextExpiresAt }) => {
    const stored = await storedTtlConfig(ctx);
    if (stored === null) {
      throw new Error(
        "Invariant violation: the inactivity cleanup loop ran with no " +
          "stored lifetimes",
      );
    }
    const timeoutSeconds = stored.refreshInactivityTimeoutSeconds;
    const now = Date.now();
    let resumeAtTimestamp: number | undefined;
    for (const { id } of events) {
      const token = await ctx.db.get("refreshTokens", id);
      if (token === null || token.state !== "issued") continue;
      if (refreshTokenInactivityExpiresAt(token, timeoutSeconds) > now) {
        resumeAtTimestamp = Math.min(
          resumeAtTimestamp ?? Infinity,
          token._creationTime,
        );
        continue;
      }
      // A token can have no session if the session was removed another way
      // (e.g. logout). Erasing it here too keeps the rule of the cursor.
      const session = await ctx.db.get("sessions", token.sessionId);
      if (
        session !== null &&
        (await newestIssuedToken(ctx, token.sessionId))?._id === token._id
      ) {
        await deleteSession(ctx, token.sessionId);
      } else {
        await ctx.db.delete("refreshTokens", token._id);
      }
    }
    return workerResult(events.length, resumeAtTimestamp, nextExpiresAt);
  },
});

// --- The max-lifetime loop -------------------------------------------------

const vSessionEvents = v.array(v.object({ id: v.id("sessions") }));

const maxLifetimeValidators = defineBatchWorkerValidators({
  batch: {
    events: vSessionEvents,
    // When the oldest session that is not expired yet expires. Not set with a
    // full batch.
    nextExpiresAt: v.optional(v.number()),
  },
  // The cursor is the `_creationTime` of the last session that the loop
  // handled. Every session older than it is gone (see
  // `deleteSessionsPastMaxLifetime`), thus the next scan starts at it and
  // does not read their tombstones.
  //
  // The batch worker docs warn that `_creationTime` is assigned when a mutation
  // starts, so a slow mutation can insert a row behind the cursor. In the case of
  // sessions, they are created well ahead of expiration so there's no chance of
  // new records racing in behind `_creationTime`.
  cursor: v.number(),
});

/**
 * Find the next batch of sessions that are past the max lifetime.
 *
 * Scanning the sessions oldest first finds them in the order in which they
 * reach it. Unless the batch is full, it also says when the oldest session
 * left reaches it, and the loop sleeps until then (or for `MAX_SLEEP_MS`, if
 * sooner). That session may since have been erased otherwise, in which case
 * the wake-up finds nothing and sleeps until the next one. The loop goes idle
 * when no session is left.
 */
export const getSessionsPastMaxLifetime = internalQuery({
  args: maxLifetimeValidators.vQueryArgs,
  returns: maxLifetimeValidators.vQueryReturns,
  handler: async (ctx, args) => {
    const stored = await storedTtlConfig(ctx);
    // See `getExpiredTokens`: only reachable through a manual start.
    if (stored === null) {
      return { kind: "idle" as const };
    }
    const maxLifetimeSeconds = stored.sessionMaxLifetimeSeconds;
    const now = Date.now();
    const expiredUpTo = now - maxLifetimeSeconds * 1000;
    const expired = await ctx.db
      .query("sessions")
      .withIndex("by_creation_time", (q) =>
        q
          .gte("_creationTime", args.cursor ?? 0)
          .lte("_creationTime", expiredUpTo),
      )
      .take(BATCH_SIZE);
    // After a full batch the loop comes back for more. Otherwise it sleeps
    // until the oldest session left expires.
    const next =
      expired.length < BATCH_SIZE
        ? await ctx.db
            .query("sessions")
            .withIndex("by_creation_time", (q) =>
              q.gt("_creationTime", expiredUpTo),
            )
            .first()
        : null;
    if (expired.length === 0 && next === null) {
      return { kind: "idle" as const };
    }
    return {
      kind: "work" as const,
      batch: {
        events: expired.map((row) => ({ id: row._id })),
        ...(next !== null && {
          nextExpiresAt: sessionMaxLifetimeExpiresAt(next, maxLifetimeSeconds),
        }),
      },
      ...(expired.length > 0 && {
        cursor: expired[expired.length - 1]._creationTime,
      }),
    };
  },
});

/**
 * Erase one batch of sessions past the max lifetime.
 *
 * The query ran on a snapshot that takes no read dependencies, thus each
 * session is checked again here. A session that is gone already was erased
 * otherwise. A session that the stored max lifetime no longer expires (it was
 * raised in between) is kept, and the cursor is moved back to it so that a
 * later scan finds it again.
 */
export const deleteSessionsPastMaxLifetime = internalMutation({
  args: maxLifetimeValidators.vMutationArgs,
  returns: maxLifetimeValidators.vMutationReturns,
  handler: async (ctx, { events, nextExpiresAt }) => {
    const stored = await storedTtlConfig(ctx);
    if (stored === null) {
      throw new Error(
        "Invariant violation: the max-lifetime session cleanup loop ran " +
          "with no stored lifetimes",
      );
    }
    const now = Date.now();
    let resumeAtTimestamp: number | undefined;
    for (const { id } of events) {
      const session = await ctx.db.get("sessions", id);
      if (session === null) continue;
      if (
        sessionMaxLifetimeExpiresAt(session, stored.sessionMaxLifetimeSeconds) >
        now
      ) {
        resumeAtTimestamp = Math.min(
          resumeAtTimestamp ?? Infinity,
          session._creationTime,
        );
        continue;
      }
      await deleteSession(ctx, session._id);
    }
    return workerResult(events.length, resumeAtTimestamp, nextExpiresAt);
  },
});
