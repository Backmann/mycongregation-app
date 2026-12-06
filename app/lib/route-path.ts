import type { Href } from 'expo-router';

/**
 * A path in this app, as a string the type checker knows (6 December 2026).
 *
 * `Href` also takes the object form; a path that is also handed to
 * `mayOpen`, kept in the history or compared as text must be the string.
 * Typing where a path is written — a door, a helper, a fallback — makes the
 * checker test every literal against the screens that exist, where `as any`
 * let a renamed screen pass everything and fail in someone's hands.
 */
export type RoutePath = Extract<Href, string>;

/**
 * A path only known while the app runs — the history, a link from a
 * notification, a return path after sign-in. The checker cannot see it; this
 * is the one place where that is said.
 */
export function runtimePath(path: string): RoutePath {
  return path as RoutePath;
}
