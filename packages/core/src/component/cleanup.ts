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
// A loop stays in the batch worker's running state for as long as it has a
// row to watch: after it erases what expired, it sleeps until the oldest row
// left is due (see `ACCUMULATE_MS`), for the delay that its worker mutation
// returns. A sign-in pings a running loop at the cost of one read. A loop only
// goes idle once it has no row left, thus a deployment with no sessions runs
// no function.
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

// The longest a loop sleeps between checks.
const MAX_SLEEP_MS = 24 * 60 * 60 * 1000;

// How long a loop waits past a row's expiry before it erases the row, so that
// one run erases every row that expired in the meantime.
export const ACCUMULATE_MS = 60 * 60 * 1000;

/** How long a loop sleeps before it erases a row that expires at `expiresAt`. */
function sleepMsUntilDue(expiresAt: number): number {
  return Math.min(
    MAX_SLEEP_MS,
    Math.max(0, expiresAt + ACCUMULATE_MS - Date.now()),
  );
}

/**
 * What a worker mutation returns to the batch worker: the cursor to move back
 * to when resuming, if it found a row now unexpired, and how long the loop
 * waits before its next run.
 *
 * After a full batch, the loop waits a moment and handles the next one.
 * Otherwise it sleeps until the oldest row left is due, which expires at
 * `nextExpiresAt`. When no row is left (`nextExpiresAt` is `undefined`), it
 * runs again right away, finds nothing, and goes idle.
 */
function workerResult(
  batchLength: number,
  resumeAtTimestamp: number | undefined,
  nextExpiresAt: number | undefined,
): { cursor?: number; debounceMs?: number } | null {
  let debounceMs: number | undefined;
  if (batchLength >= BATCH_SIZE) {
    debounceMs = BATCH_INTERVAL_MS;
  } else if (nextExpiresAt !== undefined) {
    debounceMs = sleepMsUntilDue(nextExpiresAt);
  }
  if (resumeAtTimestamp === undefined && debounceMs === undefined) {
    return null;
  }
  return {
    ...(resumeAtTimestamp !== undefined && { cursor: resumeAtTimestamp }),
    ...(debounceMs !== undefined && { debounceMs }),
  };
}

/**
 * Make sure that both background cleanup loops run.
 *
 * Call this function after a session starts, and after the stored lifetimes
 * change. Pass the lifetimes that are stored now, and whether the stored
 * lifetimes just changed.
 *
 * When the lifetimes haven't changed, a loop that runs already is left alone:
 * it wakes in time for every row that is there. An idle loop has no row, thus
 * it sleeps until the new session is due.
 *
 * If the lifetimes have changed, the loops run right away, so they erase the
 * sessions that the new lifetimes expire, and sleep until the next one is due
 * under them.
 */
export async function scheduleSessionCleanup(
  ctx: MutationCtx,
  opts: {
    refreshInactivityTimeoutSeconds: number;
    sessionMaxLifetimeSeconds: number;
    lifetimesChanged: boolean;
  },
) {
  const { lifetimesChanged } = opts;
  await pingLoop(
    opts.refreshInactivityTimeoutSeconds,
    lifetimesChanged,
    (debounceMs) =>
      ping(ctx, components.batchWorker, {
        name: INACTIVITY_WORKER_NAME,
        workQuery: internal.cleanup.getExpiredTokens,
        workerMutation: internal.cleanup.deleteExpiredTokens,
        config: { debounceMs },
      }),
  );
  await pingLoop(
    opts.sessionMaxLifetimeSeconds,
    lifetimesChanged,
    (debounceMs) =>
      ping(ctx, components.batchWorker, {
        name: MAX_LIFETIME_WORKER_NAME,
        workQuery: internal.cleanup.getSessionsPastMaxLifetime,
        workerMutation: internal.cleanup.deleteSessionsPastMaxLifetime,
        config: { debounceMs },
      }),
  );
}

/**
 * Ping one loop, whose rows expire `lifetimeSeconds` after they are created.
 * `pingWith` pings it with the given `debounceMs`.
 */
async function pingLoop(
  lifetimeSeconds: number,
  lifetimesChanged: boolean,
  pingWith: (debounceMs: number) => Promise<void>,
) {
  if (lifetimesChanged) {
    // A ping with a shorter `debounceMs` than the last ping's pulls the loop's
    // pending run earlier, even while the loop is running.
    await pingWith(0);
  }
  // How long an idle loop sleeps before its first run: until the session that
  // woke it is due. The value only depends on the lifetime, so that a ping
  // with unchanged lifetimes writes nothing. This ping also follows the one
  // above, so that the ping of the next change is shorter than the last one
  // again.
  await pingWith(
    Math.min(MAX_SLEEP_MS, lifetimeSeconds * 1000 + ACCUMULATE_MS),
  );
}

// --- The inactivity loop ---------------------------------------------------

const vTokenEvents = v.array(v.object({ id: v.id("refreshTokens") }));

const inactivityValidators = defineBatchWorkerValidators({
  batch: {
    events: vTokenEvents,
    // The oldest issued token that isn't expired yet, if the scan got to it.
    // The loop sleeps until it is due.
    next: v.optional(v.id("refreshTokens")),
  },
  // The cursor is the `_creationTime` of the last issued token that the loop
  // handled. Every issued token below it is gone (see `deleteExpiredTokens`),
  // thus the next scan starts at it and does not read their tombstones.
  //
  // The batch worker docs warn that `_creationTime` is assigned when a mutation
  // starts, so a slow mutation can insert a row behind the cursor. The cursor
  // only moves to tokens older than one inactivity timeout, and no mutation
  // runs that long, thus no token can land behind it.
  cursor: v.number(),
});

/**
 * Find the next batch of `issued` refresh tokens that are past the inactivity
 * timeout.
 *
 * Scanning `issued` tokens oldest first finds inactive sessions in the order
 * in which they expired.
 *
 * A batch that isn't full ends the scan. It comes with the oldest token that
 * isn't expired yet (`next`), for the worker mutation to have the loop sleep
 * until that token is due. The loop only goes idle when there is no issued
 * token.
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
    const expired = await ctx.db
      .query("refreshTokens")
      .withIndex("by_state", (q) =>
        q
          .eq("state", "issued")
          .eq("retiredAt", undefined)
          .gte("_creationTime", args.cursor ?? 0)
          .lte("_creationTime", now - timeoutSeconds * 1000),
      )
      .take(BATCH_SIZE);
    const lastExpired = expired.at(-1);
    // Past the expired tokens, the oldest one left. The cursor doesn't move to
    // it: a mutation that started before it was issued can still insert a
    // token behind it.
    const next =
      expired.length < BATCH_SIZE
        ? await ctx.db
            .query("refreshTokens")
            .withIndex("by_state", (q) => {
              const issued = q.eq("state", "issued").eq("retiredAt", undefined);
              return lastExpired === undefined
                ? issued.gte("_creationTime", args.cursor ?? 0)
                : issued.gt("_creationTime", lastExpired._creationTime);
            })
            .first()
        : null;
    if (lastExpired === undefined && next === null) {
      return { kind: "idle" as const };
    }
    return {
      kind: "work" as const,
      batch: {
        events: expired.map((row) => ({ id: row._id })),
        ...(next !== null && { next: next._id }),
      },
      ...(lastExpired !== undefined && { cursor: lastExpired._creationTime }),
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
 *
 * Then the loop sleeps until the oldest token left is due: the oldest one
 * kept, or else `next`.
 */
export const deleteExpiredTokens = internalMutation({
  args: inactivityValidators.vMutationArgs,
  returns: inactivityValidators.vMutationReturns,
  handler: async (ctx, { events, next }) => {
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
    let oldestLeft: { _creationTime: number } | null = null;
    if (resumeAtTimestamp !== undefined) {
      oldestLeft = { _creationTime: resumeAtTimestamp };
    } else if (next !== undefined) {
      const token = await ctx.db.get("refreshTokens", next);
      if (token?.state === "issued") oldestLeft = token;
    }
    const nextExpiresAt =
      oldestLeft === null
        ? undefined
        : refreshTokenInactivityExpiresAt(oldestLeft, timeoutSeconds);
    return workerResult(events.length, resumeAtTimestamp, nextExpiresAt);
  },
});

// --- The max-lifetime loop -------------------------------------------------

const vSessionEvents = v.array(v.object({ id: v.id("sessions") }));

const maxLifetimeValidators = defineBatchWorkerValidators({
  batch: {
    events: vSessionEvents,
    // The oldest session that isn't past the max lifetime yet, if the scan got
    // to it. The loop sleeps until it is due.
    next: v.optional(v.id("sessions")),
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
 * reach it. A batch that isn't full ends the scan. It comes with the oldest
 * session that isn't past the max lifetime yet (`next`), for the worker
 * mutation to have the loop sleep until that session is due. That session may
 * since have been erased otherwise, in which case the wake-up sleeps until the
 * next one is. The loop only goes idle when there is no session.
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
    const expired = await ctx.db
      .query("sessions")
      .withIndex("by_creation_time", (q) =>
        q
          .gte("_creationTime", args.cursor ?? 0)
          .lte("_creationTime", now - maxLifetimeSeconds * 1000),
      )
      .take(BATCH_SIZE);
    const lastExpired = expired.at(-1);
    // Past the expired sessions, the oldest one left. The cursor doesn't move
    // to it: a mutation that started before it was created can still insert a
    // session behind it.
    const next =
      expired.length < BATCH_SIZE
        ? await ctx.db
            .query("sessions")
            .withIndex("by_creation_time", (q) =>
              lastExpired === undefined
                ? q.gte("_creationTime", args.cursor ?? 0)
                : q.gt("_creationTime", lastExpired._creationTime),
            )
            .first()
        : null;
    if (lastExpired === undefined && next === null) {
      return { kind: "idle" as const };
    }
    return {
      kind: "work" as const,
      batch: {
        events: expired.map((row) => ({ id: row._id })),
        ...(next !== null && { next: next._id }),
      },
      ...(lastExpired !== undefined && { cursor: lastExpired._creationTime }),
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
 *
 * Then the loop sleeps until the oldest session left is due: the oldest one
 * kept, or else `next`.
 */
export const deleteSessionsPastMaxLifetime = internalMutation({
  args: maxLifetimeValidators.vMutationArgs,
  returns: maxLifetimeValidators.vMutationReturns,
  handler: async (ctx, { events, next }) => {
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
    const oldestLeft =
      resumeAtTimestamp !== undefined
        ? { _creationTime: resumeAtTimestamp }
        : next !== undefined
          ? await ctx.db.get("sessions", next)
          : null;
    const nextExpiresAt =
      oldestLeft === null
        ? undefined
        : sessionMaxLifetimeExpiresAt(
            oldestLeft,
            stored.sessionMaxLifetimeSeconds,
          );
    return workerResult(events.length, resumeAtTimestamp, nextExpiresAt);
  },
});
