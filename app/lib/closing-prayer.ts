/**
 * WHO SAYS THE CLOSING PRAYER AT THE WEEKEND (R-87, 29 December 2026) — the
 * app's side of the server's common/closing-prayer.ts, the same rule on the
 * same rows:
 *
 * the guest who gives the public talk, always — his name is read off the
 * talk's line; the brother on the prayer's own line is the SECOND one, for
 * when the guest leaves before the end. Our own speaker prays himself, and
 * his line may stay empty. Silent where the line says otherwise: another
 * brother beside our own speaker, a name typed on the prayer, the circuit
 * overseer's visit, a week without a speaker, the weeks before the rule.
 */
export const CLOSING_PRAYER_PART = 'weekend_closing_prayer';
export const CLOSING_PRAYER_FROM = '2026-12-28';

export interface PrayerRow {
  partKey: string;
  status: string;
  weekStartDate: string;
  publisherId: string | null;
  speakerName: string | null;
  speakerCongregation?: string | null;
  talkExchangeId?: string | null;
  visitingSpeakerId?: string | null;
  /** Absent from a server before the rule. */
  speakerStays?: boolean | null;
  speakerStaysFor?: string | null;
  deletedAt?: string | null;
}

export type ClosingPrayer =
  | {
      who: 'guest';
      guest: string;
      from: string | null;
      secondId: string | null;
      /** Said on the day: he stays, he leaves; null — nobody has said. */
      stays: boolean | null;
      /** Which guest it is: an answer is given about him and no other. */
      about: string;
    }
  | { who: 'ours'; speakerId: string };

const lives = (r: PrayerRow) => !r.deletedAt && r.status !== 'cancelled';

/** From the rows of one week; the midweek ones do no harm. */
export function closingPrayerOf(rows: readonly PrayerRow[]): ClosingPrayer | null {
  const of = (key: string) => rows.find((r) => r.partKey === key && lives(r));
  const prayer = of(CLOSING_PRAYER_PART);
  const talk = of('public_talk_speaker');
  if (!prayer || !talk || of('co_concluding_talk')) return null;
  if (prayer.speakerName?.trim()) return null;
  if (prayer.weekStartDate.slice(0, 10) < CLOSING_PRAYER_FROM) return null;
  if (talk.publisherId) return prayer.publisherId ? null : { who: 'ours', speakerId: talk.publisherId };
  const guest = talk.speakerName?.trim();
  if (!guest) return null;
  const about = `${talk.talkExchangeId ?? ''}:${talk.visitingSpeakerId ?? ''}`;
  return {
    who: 'guest',
    guest,
    from: talk.speakerCongregation?.trim() || null,
    secondId: prayer.publisherId ?? null,
    stays: typeof prayer.speakerStays === 'boolean' && prayer.speakerStaysFor === about ? prayer.speakerStays : null,
    about,
  };
}

/** Who is read out first, and who stands ready behind him. */
export interface PrayerPeople {
  name: string | null;
  from: string | null;
  /** The card of the one read out first, when he is ours. */
  id: string | null;
  second: { id: string; name: string | null } | null;
}

export function prayerPeople(c: ClosingPrayer, nameOf: (id: string) => string | null | undefined): PrayerPeople {
  if (c.who === 'ours') return { name: nameOf(c.speakerId) ?? null, from: null, id: c.speakerId, second: null };
  const second = c.secondId ? { id: c.secondId, name: nameOf(c.secondId) ?? null } : null;
  if (c.stays === false) return { name: second?.name ?? null, from: null, id: second?.id ?? null, second: null };
  return { name: c.guest, from: c.from, id: null, second: c.stays === true ? null : second };
}

/** On one line: «Шнайдер Виктор, если уедет — Вольф Бен». */
export function prayerLine(
  c: ClosingPrayer,
  nameOf: (id: string) => string | null | undefined,
  t: (key: string, o?: Record<string, string>) => string,
): string | null {
  const p = prayerPeople(c, nameOf);
  if (!p.name) return c.who === 'guest' && c.stays === false ? t('closingPrayer.nobody') : null;
  return p.second?.name ? t('closingPrayer.either', { guest: p.name, second: p.second.name }) : p.name;
}
