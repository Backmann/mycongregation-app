import type { SpecialEvent } from './api';

/**
 * The general cleaning that covers a week (cleaning R-11, 5 December 2026):
 * it covers every week it touches, from its first day to its last — the same
 * rule as the server's (src/cleaning/general-cover.ts). In such a week the
 * group's weekly cleaning is part of the general one.
 */
export function generalCovering(
  events: SpecialEvent[] | undefined,
  weekStartISO: string,
): SpecialEvent | null {
  const d = new Date(`${weekStartISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 6);
  const sunday = d.toISOString().slice(0, 10);
  return (
    (events ?? []).find(
      (e) =>
        e.type === 'general_cleaning' &&
        !e.deletedAt &&
        e.date.slice(0, 10) <= sunday &&
        (e.endDate ?? e.date).slice(0, 10) >= weekStartISO,
    ) ?? null
  );
}
