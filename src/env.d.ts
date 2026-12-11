/**
 * Ambient type shims for the P01 skeleton.
 *
 * The plugin runs inside the OpenCode host, which shares its `solid-js` and
 * `@opentui/*` instances with plugins. Nothing is installed locally, so there
 * are no vendor type declarations for JSX intrinsics or for the Solid
 * primitives the sections use. These minimal shims keep `tsc` honest without
 * pulling a second Solid instance into `node_modules`.
 *
 * Widen this file when a section needs another intrinsic or primitive; the
 * plan documents that upgrade path (install `solid-js` + `@opentui/solid` as
 * devDependencies and restore `jsxImportSource`).
 */

declare namespace JSX {
  type Element = unknown

  interface IntrinsicElements {
    text: Record<string, unknown>
    box: Record<string, unknown>
    span: Record<string, unknown>
  }
}

declare module "solid-js" {
  export interface Accessor<T> {
    (): T
  }

  export type Setter<T> = (value: T | ((previous: T) => T)) => T

  export function createSignal<T>(value: T): [Accessor<T>, Setter<T>]
  export function createMemo<T>(compute: () => T): Accessor<T>
  export function createEffect(effect: () => void): void
  export function onCleanup(cleanup: () => void): void
}
