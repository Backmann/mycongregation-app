/**
 * Small words shared by the application's screens (29 October 2026).
 *
 * The months of an application are «YYYY-MM»; a month is said the reader's
 * way, «ноябрь 2026», and a list of them run by run — «ноябрь–декабрь 2026,
 * март 2027» — because that is how a person reads «which months».
 */

export function monthName(ym: string, lang: string, withYear = true): string {
  const d = new Date(`${ym}-15T12:00:00Z`);
  return d.toLocaleDateString(lang, {
    month: 'long',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

export function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Months grouped by their year, in order: the tiles are laid out a year at a time. */
export function byYear(months: string[]): { year: string; months: string[] }[] {
  const out: { year: string; months: string[] }[] = [];
  for (const m of months) {
    const y = m.slice(0, 4);
    const last = out[out.length - 1];
    if (last && last.year === y) last.months.push(m);
    else out.push({ year: y, months: [m] });
  }
  return out;
}

/** «YYYY-MM» plus n months. */
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Months one after another, as runs. */
export function runsOf(months: string[]): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  for (const m of [...new Set(months)].sort()) {
    const last = out[out.length - 1];
    if (last && addMonths(last.end, 1) === m) last.end = m;
    else out.push({ start: m, end: m });
  }
  return out;
}

/** «ноябрь–декабрь 2026, март 2027». */
export function monthsLabel(months: string[], lang: string): string {
  return runsOf(months)
    .map((r) => {
      if (r.start === r.end) return monthName(r.start, lang);
      const sameYear = r.start.slice(0, 4) === r.end.slice(0, 4);
      return `${monthName(r.start, lang, !sameYear)}–${monthName(r.end, lang)}`;
    })
    .join(', ');
}

/** Each month with its goal: «ноябрь 2026 · 30 ч». */
export function monthGoals(
  months: string[],
  reduced: string[],
  lang: string,
): { month: string; label: string; hours: 15 | 30 }[] {
  return [...months].sort().map((m) => ({
    month: m,
    label: capitalize(monthName(m, lang)),
    hours: reduced.includes(m) ? 15 : 30,
  }));
}

/**
 * The reason a month tile names when 15 hours may do (2 December 2026) —
 * when there are several, the most particular: the Memorial before the
 * circuit overseer's visit, a campaign, or the spring months.
 */
const REASON_ORDER = ['memorial', 'co_visit', 'campaign', 'march_april'] as const;
export function mainReason(reasons: readonly string[]): string {
  return REASON_ORDER.find((r) => reasons.includes(r)) ?? reasons[0];
}

/** One month of his auxiliary history as his own page draws it. */
export type MyAuxTone = 'reached' | 'below' | 'running' | 'due' | 'none';
export interface MyAuxCellLike {
  month: string;
  goal: 15 | 30;
  hours: number | null;
  state: 'reported' | 'awaiting' | 'ahead' | 'pending';
  untilCancelled: boolean;
}

/**
 * «Моё подсобное служение» from his own years (2 December 2026), as one pure
 * step so its states can be tested:
 * - `fixed`: the months ahead with a set end, each with its goal;
 * - `openFrom`: the month an «until cancelled» ahead begins, if any —
 *   apart from the fixed ones, which may come first;
 * - `history`: by service year, each month with its tone. «due» (amber) is
 *   only the month whose report is still open to him — the last one, before
 *   the 20th, the day the month closes; an older month without hours is
 *   «none» (neutral): he cannot change it any more, so it asks nothing of
 *   him.
 */
export function myAuxPlan(
  years: readonly { year: number; hours: number; cells: readonly MyAuxCellLike[] }[],
  today: string, // YYYY-MM-DD, the congregation's or the device's
): {
  fixed: MyAuxCellLike[];
  openFrom: string | null;
  history: { year: number; hours: number; cells: { cell: MyAuxCellLike; tone: MyAuxTone }[] }[];
} {
  const thisMonth = today.slice(0, 7);
  const lastMonth = addMonths(thisMonth, -1);
  // The server closes the month ON the 20th (src/common/report-month-window:
  // «20 August -> July, the deadline has passed»).
  const stillOpen = Number(today.slice(8, 10)) < 20;
  const ahead = years
    .flatMap((y) => y.cells)
    .filter((c) => c.state === 'ahead')
    .sort((a, b) => a.month.localeCompare(b.month));
  const open = ahead.find((c) => c.untilCancelled);
  const toneOf = (c: MyAuxCellLike): MyAuxTone =>
    c.hours !== null
      ? c.hours >= c.goal
        ? 'reached'
        : 'below'
      : c.month >= thisMonth
        ? 'running'
        : c.month === lastMonth && stillOpen
          ? 'due'
          : 'none';
  return {
    fixed: ahead.filter((c) => !c.untilCancelled),
    openFrom: open ? open.month : null,
    history: years
      .map((y) => ({
        year: y.year,
        hours: y.hours,
        cells: y.cells
          .filter((c) => c.state === 'reported' || c.state === 'awaiting')
          .sort((a, b) => a.month.localeCompare(b.month))
          .map((cell) => ({ cell, tone: toneOf(cell) })),
      }))
      .filter((y) => y.cells.length > 0),
  };
}
