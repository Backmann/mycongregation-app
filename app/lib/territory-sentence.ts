import { historyLine } from './territory-history';

/**
 * A territory's entry in the journal, in the words the territory desk
 * already says it with (R-03, step 2, 28 December 2026). The journal printed
 * the server's own keys — «holder: …», «correction: Да», «territoryId:
 * запись уже удалена» — because the check of its field names never read this
 * kind of call. What the desk keeps quiet about (links, a meeting's
 * territory, the re-cutting's drafts, an import) is said here.
 *
 * Pure but for the desk's words: scripts/check-journal-look.mjs runs it.
 */

type T = (key: string, opts?: Record<string, unknown>) => string;
type Facts = Record<string, unknown>;
export interface TerritorySaid {
  title: string;
  notes: string[];
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The step, as the server's historyKind names it (territory-history.ts there). */
function stepOf(action: string, d: Facts): string | null {
  if (action === 'DELETE') return 'removed';
  if (action === 'RESTORE') return 'restored';
  if (action === 'CREATE') {
    if ('campaign' in d) return 'campaign';
    if ('transferredFrom' in d) return 'transferred';
    return d.past === true ? 'past' : 'given';
  }
  if (d.correction === true || ('before' in d && 'after' in d)) return 'corrected';
  if ('link' in d || 'printed' in d || 'meeting' in d) return null;
  if ('completedOn' in d) return 'worked';
  if ('returnedOn' in d) return 'returned';
  return 'dueOn' in d ? 'extended' : null;
}

export function territorySentence(
  entityType: string,
  action: string,
  detail: Facts | null,
  /** Whoever holds it, when the entry is too old to say so itself. */
  holder: string | null,
  t: T,
  date: (iso: string) => string,
): TerritorySaid | null {
  const d = detail ?? {};
  const k = (key: string, opts?: Facts) => t(`journal.ground.${key}`, opts);
  const said = (title: string, ...notes: (string | null | false)[]): TerritorySaid => ({
    title,
    notes: notes.filter((n): n is string => !!n),
  });

  if (entityType === 'territory_assignment') {
    const step = stepOf(action, d);
    if (step) {
      const line = historyLine(
        {
          kind: step,
          entityType,
          holder: str(d.holder) ?? holder,
          fromHolder: str(d.fromHolder),
          forGroup: str(d.forGroup),
          detail: d,
        },
        t,
        date,
      );
      return said(line.title, line.meta);
    }
    if (d.link === 'created' || d.link === 'revoked') return said(k(d.link === 'created' ? 'linkMade' : 'linkEnded'));
    if ('meeting' in d) {
      const on = str(d.date) ? date(d.date as string) : null;
      return said(k('droppedFrom' in d ? 'meetingDropped' : 'meetingGiven'), on);
    }
    if ('printed' in d) return said(k('printed'));
    return said(t('territories.history.changed'));
  }

  if (entityType === 'territory_request') {
    return said(k(action === 'CREATE' ? 'asked' : action === 'DELETE' ? 'askedBack' : 'notNow'));
  }
  if (entityType === 'territory_import') {
    if (d.reset === true) return said(k('reset'));
    const lands = d.territories as Facts | undefined;
    const lines = d.assignments as Facts | undefined;
    if (lands && typeof lands === 'object') return said(k('imported'), k('importLands', { made: num(lands.created), changed: num(lands.updated) }));
    if (lines && typeof lines === 'object') return said(k('importedLines'), k('importLines', { saved: num(lines.saved), skipped: num(lines.skipped) }));
    const addresses = d.noCalls as Facts | undefined;
    if (addresses && typeof addresses === 'object') return said(k('importedNoCalls'), k('importNoCalls', { saved: num(addresses.saved) }));
    return said(k('imported'));
  }
  if (entityType === 'territory_settings') {
    return said(k(d.verified === false ? 'unverified' : 'verified'), typeof d.territories === 'number' && k('lands', { count: d.territories }));
  }
  if (entityType === 'territory_boundary') {
    return said(t('territories.history.boundary'), str(d.validFrom) && k('since', { date: date(d.validFrom as string) }));
  }

  if (entityType === 'territory' && typeof d.recut === 'string') {
    const names = list(d.territories);
    const which = names.length ? names.join(', ') : typeof d.territories === 'number' ? k('lands', { count: d.territories }) : null;
    if (d.recut === 'proposal') {
      const what = d.kind === 'merge' || d.kind === 'join' ? 'Join' : 'Cut';
      const act = action === 'DELETE' ? 'proposalGone' : action === 'RESTORE' ? 'proposalBack' : 'proposal';
      return said(k(`${act}${what}`), which);
    }
    if (d.recut === 'suggested') return said(k('suggested'), k('proposals', { count: num(d.made) }));
    if (d.recut === 'approved') return said(k('approved'), k('proposals', { count: num(d.proposals) }));
    if (d.recut === 'measure') return said(k('measure'));
    if (d.recut === 'figures') return said(k('figures'), which);
    if (d.recut === 'class') return said(k('class'));
  }
  if (entityType === 'territory' && (d.split === 'made' || d.split === 'again' || d.split === 'removed' || 'recut' in d)) {
    const line = historyLine({ kind: 'territory', entityType, holder: null, fromHolder: null, forGroup: null, detail: d }, t, date);
    return said(line.title, line.meta);
  }
  return null;
}
