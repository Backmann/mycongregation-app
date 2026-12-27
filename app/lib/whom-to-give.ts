/**
 * «Кому выдать» (R-76, 27 December 2026): the people of the giving-out
 * window in the order the territory servant weighs them, not by alphabet.
 *
 *  1. asks — he asked for a territory; the longest-waiting first;
 *  2. near — lives within 3 km of it and holds none; the nearest first. A
 *     group of its own, so that whoever's home is not known is not pushed
 *     down for it: he stands where he would without any distances;
 *  3. free — had one within the records and holds none now; the longest first;
 *  4. none — no record at all. By name, folded: the app does not know why,
 *     and must not make it look like a fault;
 *  5. has — holds one already.
 *
 * Everybody is in one group only. No imports: the gate runs this file on its
 * own (scripts/check-whom-to-give.mjs).
 */

/** «Рядом»: kilometres from his home to the territory's edge. */
export const NEAR_KM = 3;
/** How many of a group stand open; the rest behind «Показать ещё». */
export const OPEN_ROWS: Record<WhomGroupKey, number> = { asks: 9, near: 3, free: 3, none: 0, has: 0 };

export type WhomGroupKey = 'asks' | 'near' | 'free' | 'none' | 'has';

export interface WhomPerson {
  publisherId: string;
  name: string;
  holds: string[];
  lastEndedOn?: string | null;
  askedOn?: string | null;
}

export interface WhomGroup<P> {
  key: WhomGroupKey;
  people: P[];
}

export function whomGroups<P extends WhomPerson>(
  people: P[],
  /** By person; whoever is not in it has no known home. Null — not for this reader. */
  km: ReadonlyMap<string, number> | null,
): WhomGroup<P>[] {
  const by: Record<WhomGroupKey, P[]> = { asks: [], near: [], free: [], none: [], has: [] };
  const far = (p: P) => km?.get(p.publisherId) ?? Infinity;
  for (const p of people) {
    if (p.askedOn) by.asks.push(p);
    else if (p.holds.length) by.has.push(p);
    else if (far(p) <= NEAR_KM) by.near.push(p);
    else if (p.lastEndedOn) by.free.push(p);
    else by.none.push(p);
  }
  // The server's own order (by surname) decides between equals: sort is stable.
  const day = (a?: string | null, b?: string | null) => (a! < b! ? -1 : a! > b! ? 1 : 0);
  by.asks.sort((a, b) => day(a.askedOn, b.askedOn));
  by.near.sort((a, b) => far(a) - far(b));
  by.free.sort((a, b) => day(a.lastEndedOn, b.lastEndedOn));
  return (['asks', 'near', 'free', 'none', 'has'] as const)
    .map((key) => ({ key, people: by[key] }))
    .filter((g) => g.people.length > 0);
}

/** Whole months from one day to another; 0 — less than a month. */
export function wholeMonths(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0));
}

/** «1,4» under five kilometres, whole ones beyond: a straight line is no finer. */
export function kmWords(km: number, lang: string): string {
  const shown = km < 5 ? Math.round(km * 10) / 10 : Math.round(km);
  const s = String(shown);
  return lang.startsWith('en') ? s : s.replace('.', ',');
}
