/**
 * Failure isolation for a single sidebar section.
 *
 * The data layer already keeps every fetch failure inside its own section. What
 * is left is a section *constructing* badly: a malformed snapshot, an unexpected
 * shape, a bug in one formatter. Every claim renders through `safeRender`, so a
 * throw during element construction becomes one muted error row while the
 * sibling sections keep drawing.
 *
 * Scope limit, stated plainly: this guards construction, not later reactive
 * updates. A throw from inside a Solid accessor runs in the host's own update
 * effect, outside this call stack, and no wrapper here can catch it. Sections
 * therefore keep their accessors total (hostile input degrades, never throws),
 * and this is the second line of defence, not the first.
 *
 * Kept free of JSX and of `solid-js` so it is unit-testable under `node --test`;
 * `src/tui.tsx` supplies the element for the error row.
 */

import { truncate } from "../derive/text.ts"

/** Muted foreground shared with the sections. */
export const ERROR_MUTED = "#8b8b8b"

/** One-line description of a thrown value, never longer than `width`. */
export function errorLine(id: string, error: unknown, width: number): string {
  let message: string
  try {
    if (error instanceof Error && typeof error.message === "string" && error.message.length > 0) {
      message = error.message
    } else if (typeof error === "string" && error.length > 0) {
      message = error
    } else {
      message = "failed"
    }
  } catch {
    // A hostile `message` getter is not worth a second failure.
    message = "failed"
  }

  const limit = typeof width === "number" && Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0
  if (limit === 0) return ""
  return truncate(`! ${id}: ${message}`, limit)
}

/**
 * Run `render`; on a throw, return `onError` instead.
 *
 * The only rule is that neither branch may throw out of here — if `onError`
 * itself fails, the fallback is a plain error line rather than a crash.
 */
export function safeRender<T>(render: () => T, onError: (error: unknown) => T, id = "section", width = 0): T {
  try {
    return render()
  } catch (error) {
    try {
      return onError(error)
    } catch {
      return errorLine(id, "render failed", width) as unknown as T
    }
  }
}

/**
 * Guard one reactive derivation that produces text.
 *
 * A Solid accessor runs inside the host's update effect, where a wrapper around
 * element construction cannot catch anything. Sections therefore wrap their own
 * derivations in this helper, so a bug in a formatter degrades to that section's
 * error row instead of unwinding the sidebar.
 */
export function safeText(compute: () => string, id: string, width: number): string {
  return safeRender(compute, (error) => errorLine(id, error, width), id, width)
}

/** Guard a derivation that produces several lines. */
export function safeLines(compute: () => string[], id: string, width: number): string[] {
  return safeRender(compute, (error) => [errorLine(id, error, width)], id, width)
}
