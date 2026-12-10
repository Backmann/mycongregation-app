/**
 * How a new card's person came to the congregation (R-41, 10 December 2026).
 *
 * The form used to answer for the secretary: «только что — в этом месяце»
 * was chosen in advance, so a new unbaptized publisher whose first report
 * was for the month before got «with us since» this month — and that report,
 * and she herself, dropped out of the S-1 for her first month. Now nothing
 * is chosen in advance, and each answer says what it sets.
 *
 * - `new` — started to serve here: his ministry begins with the month of his
 *   first report; «with us since» stays empty — he came from nowhere.
 * - `moved` — came from another congregation: «with us since» that month;
 *   the months before were the other congregation's.
 * - `long` — here long ago, the card typed in from paper: no month at all.
 */
export type Arrival = 'new' | 'moved' | 'long';

export const ARRIVALS: readonly Arrival[] = ['new', 'moved', 'long'];

/** YYYY-MM, `n` months from `ym`. */
export function addMonth(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The months offered as chips: two before this one, and this one. */
export function arrivalMonths(thisMonth: string): string[] {
  return [addMonth(thisMonth, -2), addMonth(thisMonth, -1), thisMonth];
}

/**
 * What the answer sets on the new card. `month` is YYYY-MM (a chip or the
 * month of a typed date); `ministryStart` is what the date field holds.
 * A student is asked nothing: no month (he does not report).
 */
export function arrivalFields(input: {
  student: boolean;
  arrival: Arrival | null;
  month: string | null;
  ministryStart: string;
}): { memberSince: string | null; ministryStartDate: string } | null {
  if (input.student)
    return { memberSince: null, ministryStartDate: input.ministryStart };
  if (!input.arrival) return null;
  if (input.arrival === 'long')
    return { memberSince: null, ministryStartDate: input.ministryStart };
  if (!input.month || !/^\d{4}-\d{2}$/.test(input.month)) return null;
  if (input.arrival === 'new')
    return { memberSince: null, ministryStartDate: `${input.month}-01` };
  return {
    memberSince: `${input.month}-01`,
    ministryStartDate: input.ministryStart,
  };
}

/**
 * The report screen's fix «с нами с <месяца>»: «with us since» moves back to
 * the report's month — true for a new publisher and for one who came that
 * month alike, and it lets the report count.
 */
export function memberSinceFix(reportMonth: string): string {
  return `${reportMonth.slice(0, 7)}-01`;
}
