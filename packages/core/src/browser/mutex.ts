/**
 * A cross-context mutex used to serialize token refreshes so that concurrent
 * callers (multiple tabs, or several components racing on mount) collapse to a
 * single refresh instead of each rotating the refresh token and fighting over
 * the result.
 *
 * When the browser exposes the Web Locks API (`navigator.locks`) it is a true
 * cross-tab lock.
 *
 * Otherwise we fall back to an in-process queue, which still serializes
 * callers within a single JS realm (enough for tests and runtimes without Web
 * Locks). That doesn't serialize across tabs, so there is a race condition,
 * although it is narrowed by the grace window and shared token storage. This
 * is currently accepted since every major browser has Web Locks.
 *
 * If the browser blocks site data, it denies Web Locks too, and we use the
 * in-process queue. Tabs then share no storage (see `defaultStorage`), so
 * there is nothing to serialize across tabs.
 */

// TODO: update client refresh code to use compare-and-swap to avoid concurrent
// refreshes overwriting each other.

/**
 * Run `callback` while holding the lock named `key`, resolving to its result.
 * Only one callback per key runs at a time.
 */
export async function runWithMutex<T>(
  key: string,
  callback: () => Promise<T>,
): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks === undefined) return await manualMutex(key, callback);
  let started = false;
  try {
    return await locks.request(key, () => {
      started = true;
      return callback();
    });
  } catch (error) {
    // A browser that denies the lock throws before it runs the callback. An
    // error from the callback itself is rethrown, so it never runs twice.
    if (started || !isSecurityError(error)) throw error;
    return await manualMutex(key, callback);
  }
}

// `DOMException` does not extend `Error` in every runtime, so check the name.
function isSecurityError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "SecurityError"
  );
}

type MutexState = {
  currentlyRunning: Promise<void> | null;
  waiting: Array<() => Promise<void>>;
};

const mutexes = new Map<string, MutexState>();

function manualMutex<T>(key: string, callback: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    enqueue(key, () => callback().then(resolve, reject));
  });
}

function enqueue(key: string, callback: () => Promise<void>) {
  const mutex = getMutex(key);
  if (mutex.currentlyRunning === null) {
    mutex.currentlyRunning = callback().finally(() => {
      mutex.currentlyRunning = null;
      const next = mutex.waiting.shift();
      if (next !== undefined) {
        enqueue(key, next);
      }
    });
  } else {
    mutex.waiting.push(callback);
  }
}

function getMutex(key: string): MutexState {
  let mutex = mutexes.get(key);
  if (mutex === undefined) {
    mutex = { currentlyRunning: null, waiting: [] };
    mutexes.set(key, mutex);
  }
  return mutex;
}
