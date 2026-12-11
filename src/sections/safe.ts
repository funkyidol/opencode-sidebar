/**
 * Failure isolation for a single sidebar section.
 *
 * The data layer already keeps every fetch failure inside its own section. What
 * is left is a section *rendering* badly: a malformed snapshot, an unexpected
 * shape, a bug in one formatter. A section must not be able to take the whole
 * sidebar down with it, so every claim renders through `safeRender` and a throw
 * becomes one muted error row while the sibling sections keep drawing.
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
