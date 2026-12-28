/**
 * The journal's lines gathered into what happened (R-03, step 2, 28 December
 * 2026). 1594 of 2490 live entries lay in runs — one brother filling a
 * month's duties wrote up to 112 in a row — and a reader looking for one
 * change scrolled past them all.
 *
 *  - series: three or more by one hand in one section, each within a quarter
 *    of an hour of the next, on one day. What others did in between does not
 *    break it; the series stands where its newest entry stood. Deletions
 *    and publications make series of their own, said by name: three rows
 *    taken away are never «3 changes»;
 *  - what the journal is opened for stands by itself: a refusal, a copy
 *    leaving the server, somebody's card or account taken away, a role, a
 *    right or an access changed, cards merged;
 *  - looks (a card opened, a map viewed): one line at the end of the day,
 *    never dropped — a granted right to see is answered for here.
 *
 * Nothing is left out: every entry is in exactly one item. No imports: the
 * gate runs this file on its own (scripts/check-journal-look.mjs).
 */

export const SERIES_GAP_MS = 15 * 60 * 1000;
export const SERIES_MIN = 3;

export interface GroupInput {
  id: string;
  occurredAt: string;
  action: string;
  source: string;
  actor: { id: string } | null;
  entityType: string;
  changedFields: string[];
  detail?: Record<string, unknown> | null;
}

/** A change of who may do or see what, or of who is who. */
const WEIGHTY = new Set([
  'role',
  'isActive',
  'canViewPrivateData',
  // Whoever changes these could come in under the person's name.
  'email',
  'passwordHash',
  'appointment',
  'mergedFrom',
  'mergedWith',
  'mergeFinal',
]);

/** What an entry may be gathered with; null: with nothing. */
function runKey(e: GroupInput, sectionOf: (entityType: string) => string): string | null {
  if (e.action === 'DENY' || e.action === 'DOWNLOAD' || e.action === 'RESTORE') return null;
  if (e.action === 'DELETE' && (e.entityType === 'publisher' || e.entityType === 'user')) return null;
  if (e.changedFields.some((f) => WEIGHTY.has(f))) return null;
  // A whole week arranged for a visit is the heading of what follows it; a
  // month of reports closed or opened again is what the journal is asked for.
  if (e.detail && ('visitProgramme' in e.detail || 'monthState' in e.detail)) return null;
  const by = e.source === 'user' ? (e.actor?.id ?? '') : e.source;
  const what = e.action === 'DELETE' || e.action === 'PUBLISH' ? e.action : 'change';
  return `${by}|${sectionOf(e.entityType)}|${what}`;
}

export type JournalItem<E> =
  | { type: 'one'; key: string; entry: E }
  | { type: 'series'; key: string; entries: E[] }
  | { type: 'looks'; key: string; entries: E[] };

export interface JournalDay<E> {
  day: string;
  items: JournalItem<E>[];
}

export function groupJournal<E extends GroupInput>(
  /** Newest first, as the server sends them. */
  entries: E[],
  dayOf: (iso: string) => string,
  sectionOf: (entityType: string) => string,
  /** Each by itself: no series at all. */
  oneByOne = false,
): JournalDay<E>[] {
  const days: { day: string; runs: E[][]; looks: E[]; open: Map<string, E[]> }[] = [];
  for (const e of entries) {
    const day = dayOf(e.occurredAt);
    let d = days[days.length - 1];
    if (!d || d.day !== day) {
      d = { day, runs: [], looks: [], open: new Map() };
      days.push(d);
    }
    if (e.action === 'VIEW') {
      d.looks.push(e);
      continue;
    }
    const key = oneByOne ? null : runKey(e, sectionOf);
    const run = key === null ? undefined : d.open.get(key);
    const last = run?.[run.length - 1];
    if (run && last && +new Date(last.occurredAt) - +new Date(e.occurredAt) <= SERIES_GAP_MS) {
      run.push(e);
      continue;
    }
    const fresh = [e];
    d.runs.push(fresh);
    if (key !== null) d.open.set(key, fresh);
  }
  return days.map(({ day, runs, looks }) => {
    const items: { at: number; item: JournalItem<E> }[] = [];
    for (const run of runs) {
      if (run.length >= SERIES_MIN) {
        // Known by its newest entry: loading more adds older ones, and a key
        // that changed would close a series the reader has just opened.
        items.push({ at: entries.indexOf(run[0]), item: { type: 'series', key: `s-${run[0].id}`, entries: run } });
      } else {
        for (const e of run) items.push({ at: entries.indexOf(e), item: { type: 'one', key: e.id, entry: e } });
      }
    }
    items.sort((a, b) => a.at - b.at);
    const out = items.map((x) => x.item);
    if (looks.length) out.push({ type: 'looks', key: `v-${day}`, entries: looks });
    return { day, items: out };
  });
}

/**
 * Whether the last entry loaded could still belong to a series: the next
 * page is then asked for at once, so «12 changes» does not turn into «57»
 * under the reader's eyes.
 */
export function lastSeriesOpen<E extends GroupInput>(
  entries: E[],
  sectionOf: (entityType: string) => string,
): boolean {
  const last = entries[entries.length - 1];
  if (!last || last.action === 'VIEW') return !!last && entries.slice(-SERIES_MIN).every((e) => e.action === 'VIEW');
  const key = runKey(last, sectionOf);
  if (key === null) return false;
  const tail = entries.slice(-SERIES_MIN);
  return (
    tail.length === SERIES_MIN &&
    tail.every(
      (e, i) =>
        runKey(e, sectionOf) === key &&
        (i === 0 || +new Date(tail[i - 1].occurredAt) - +new Date(e.occurredAt) <= SERIES_GAP_MS),
    )
  );
}
