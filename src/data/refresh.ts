/**
 * Refresh scheduling: leading-edge throttle, in-flight sharing and a bounded
 * fallback interval.
 *
 * Policy (documented constants below):
 *  - `THROTTLE_WINDOW_MS` — the first trigger runs immediately; any trigger
 *    inside the window that follows is dropped, so two triggers inside one
 *    window produce exactly one client call. The fallback interval catches up
 *    on anything dropped; there is no trailing call per trigger, which is what
 *    keeps event storms from turning into request storms.
 *  - `FALLBACK_INTERVAL_MS` — a self-rescheduling timer bounds staleness when
 *    no event arrives (or every event was throttled away).
 *  - `run()` shares one in-flight promise: concurrent callers get the same
 *    promise object and therefore make one client call.
 *  - `CLIENT_TIMEOUT_MS` — every client call is raced against this bound so a
 *    hung host cannot wedge the store. On expiry the section records a
 *    `"timeout"` error and the store stays usable.
 *
 * `run()` is an ungoverned explicit trigger: a caller who asks for a refresh
 * gets one immediately, bypassing `THROTTLE_WINDOW_MS`. Only event and timer
 * triggers (`request()`) are throttled.
 *
 * The clock and the scheduler are injected so tests never sleep and never rely
 * on wall-clock time. Scheduler contract: `schedule(fn, ms)` MUST invoke `fn`
 * asynchronously (a timer, never a synchronous call) and returns a cancel
 * function; a synchronous `fn` would re-enter the engine mid-refresh. `task`
 * must absorb its own section errors; this module only guarantees that a
 * throwing task cannot reject out of `run()`.
 */

/** Leading-edge throttle window for event-driven refreshes. */
export const THROTTLE_WINDOW_MS = 250

/** Upper bound on staleness when no event arrives. */
export const FALLBACK_INTERVAL_MS = 15_000

/** Bound on a single client call; a hung host fails its section, not the store. */
export const CLIENT_TIMEOUT_MS = 10_000

/** Error message recorded for a section whose client call never settled. */
export const TIMEOUT_MESSAGE = "timeout"

export type RefreshClock = () => number
export type RefreshScheduler = (fn: () => void, ms: number) => () => void

export type RefreshEngine = {
  /** Throttled, fire-and-forget trigger (events, fallback timer). */
  request(): void
  /** Coalesced refresh; concurrent callers share one in-flight promise. */
  run(): Promise<void>
  /** Cancel the fallback timer and refuse further work. Idempotent. */
  dispose(): void
}

export function createRefreshEngine(input: {
  now: RefreshClock
  schedule: RefreshScheduler
  task: () => Promise<void>
  onError?: (error: unknown) => void
}): RefreshEngine {
  let disposed = false
  let inFlight: Promise<void> | null = null
  let lastStartedAt = Number.NEGATIVE_INFINITY
  let cancelFallback: (() => void) | null = null

  function startTask(): Promise<void> {
    try {
      return Promise.resolve(input.task())
    } catch (error) {
      input.onError?.(error)
      return Promise.resolve()
    }
  }

  function run(): Promise<void> {
    if (disposed) return Promise.resolve()
    if (inFlight) return inFlight
    lastStartedAt = input.now()
    const promise: Promise<void> = startTask().then(
      () => {
        if (inFlight === promise) inFlight = null
      },
      (error: unknown) => {
        if (inFlight === promise) inFlight = null
        input.onError?.(error)
      },
    )
    inFlight = promise
    return promise
  }

  function request(): void {
    if (disposed) return
    if (input.now() - lastStartedAt < THROTTLE_WINDOW_MS) return
    void run()
  }

  function armFallback(): void {
    if (disposed) return
    cancelFallback = input.schedule(() => {
      cancelFallback = null
      if (disposed) return
      // Re-arm first so one slow task cannot stop the cadence.
      armFallback()
      request()
    }, FALLBACK_INTERVAL_MS)
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    if (cancelFallback) {
      try {
        cancelFallback()
      } catch {
        // A hostile scheduler must not make dispose throw.
      }
      cancelFallback = null
    }
    inFlight = null
  }

  armFallback()

  return { request, run, dispose }
}
