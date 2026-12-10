/**
 * The users screen, release 2 (R-25, 10 December 2026) — the rules behind
 * its numbers, kept apart from the screen so scripts/check-users-screen.mjs
 * can hold every case.
 *
 * A wrong rule here is silent: a number that looks right and is not, a
 * warning that never comes, a filter that drops somebody. The mockup's first
 * draft did exactly that — «Нужна помощь · 1» and «only one administrator»
 * against a live site with 0 and 3 of 3.
 */

const DAY = 24 * 60 * 60 * 1000;

/** «Давно не заходил»: no sign of him for this long. */
export const LONG_AWAY_DAYS = 30;
/** «За неделю»: seen within this many days. */
export const WEEK_DAYS = 7;
/** The administrators' warning looks this far back. */
export const ADMIN_SEEN_DAYS = 30;

export interface ScreenUser {
  id: string;
  role: string;
  isActive: boolean;
  email: string | null;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  online?: boolean;
  lastClient?: { kind: 'app' | 'browser' } | null;
}

/** When he was last there: activity first, the last entry if none. */
export function lastThere(u: ScreenUser): number | null {
  const at = u.lastSeenAt ?? u.lastLoginAt;
  return at ? Date.parse(at) : null;
}

/** The people on the list — the screen on the stage is not a person. */
export function people<T extends ScreenUser>(users: T[]): T[] {
  return users.filter((u) => u.role !== 'stage');
}

export interface Summary {
  /** Sign-ins of people, switched off ones included: each is a sign-in. */
  logins: number;
  /** Of those switched on, seen within a week (or online now). */
  thisWeek: number;
  noEmail: number;
  longAway: number;
  browserOnly: number;
}

export function summary(users: ScreenUser[], now: number = Date.now()): Summary {
  const list = people(users);
  const on = list.filter((u) => u.isActive);
  return {
    logins: list.length,
    thisWeek: on.filter((u) => seenWithin(u, WEEK_DAYS, now)).length,
    noEmail: on.filter(noEmail).length,
    longAway: on.filter((u) => longAway(u, now)).length,
    browserOnly: on.filter(browserOnly).length,
  };
}

export function seenWithin(u: ScreenUser, days: number, now: number): boolean {
  if (u.online) return true;
  const at = lastThere(u);
  return at !== null && now - at <= days * DAY;
}

/** No address: a forgotten password cannot be restored by himself. */
export function noEmail(u: ScreenUser): boolean {
  return !u.email?.trim();
}

/**
 * Was in once, and not for a month. Somebody who has never been in is not
 * «away» — «Нужна помощь» speaks of him, with the reason.
 */
export function longAway(u: ScreenUser, now: number): boolean {
  const at = lastThere(u);
  return at !== null && !u.online && now - at > LONG_AWAY_DAYS * DAY;
}

/** Last seen in a browser: no build to update, and on an iPhone no notifications. */
export function browserOnly(u: ScreenUser): boolean {
  return u.lastClient?.kind === 'browser';
}

export type Filter = 'noEmail' | 'longAway' | 'browserOnly';

export function passes(u: ScreenUser, f: Filter | null, now: number): boolean {
  if (!f) return true;
  if (!u.isActive) return false;
  if (f === 'noEmail') return noEmail(u);
  if (f === 'longAway') return longAway(u, now);
  return browserOnly(u);
}

/**
 * The administrators' warning — only when it is true (R-25): of the active
 * administrators, at most one was seen within thirty days. With one alone
 * left, losing his phone locks the congregation out of its own settings.
 */
export function adminWarning(
  users: ScreenUser[],
  now: number = Date.now(),
): { seen: number; total: number } | null {
  const admins = users.filter((u) => u.role === 'admin' && u.isActive);
  if (admins.length === 0) return null;
  const seen = admins.filter((u) => seenWithin(u, ADMIN_SEEN_DAYS, now)).length;
  return seen <= 1 ? { seen, total: admins.length } : null;
}

/** «Ершова Дарья» → «ЕД». */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

const AVATAR_COLORS = [
  '#0e7490',
  '#be185d',
  '#7c3aed',
  '#b45309',
  '#15803d',
  '#0369a1',
  '#334155',
  '#9f1239',
];

/** The same person, the same colour — on the phone and on the computer. */
export function avatarColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

export type BellState = 'ok' | 'blocked' | 'off';

/**
 * The bell on a row: notifications reach him, cannot, or were never switched
 * on. From «Кого достигают уведомления» — one source, two screens.
 */
export function bellState(
  row: { receives: boolean; reason: string | null } | undefined,
): BellState | null {
  if (!row) return null;
  if (row.receives) return 'ok';
  return row.reason === 'off' ? 'off' : 'blocked';
}
