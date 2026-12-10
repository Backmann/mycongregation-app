import type { MemorialItem, SpecialEvent } from './api';

/**
 * A branch visit's special meeting (special-events R-12, 10 December 2026):
 * the words and the arithmetic every screen of it shares — the feed, the
 * visit's page, the editor, Home — so that two screens cannot show two
 * different hours for the same talk.
 *
 * The programme is the Memorial's sheet (`memorial_items`) with a length on
 * each line; the server keeps the same part keys in
 * src/memorial/memorial-template.ts.
 */
export const SPECIAL_PART = {
  CHAIRMAN: 'chairman',
  SONG_OPENING: 'song_opening',
  PRAYER_OPENING: 'prayer_opening',
  TALK: 'talk',
  INTERPRETER: 'interpreter',
  ANNOUNCEMENTS: 'announcements',
  SONG_CLOSING: 'song_closing',
  PRAYER_CLOSING: 'prayer_closing',
} as const;

export const SPECIAL_SONG_PARTS = new Set<string>([
  SPECIAL_PART.SONG_OPENING,
  SPECIAL_PART.SONG_CLOSING,
]);

/** The languages offered as chips; anything else is written by hand. */
export const SPECIAL_LANGS = ['de', 'ru', 'en'] as const;

export function isSpecialMeeting(e: Pick<SpecialEvent, 'type'> | null | undefined): boolean {
  return e?.type === 'special_meeting';
}

const toMin = (hhmm: string): number => {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  return h * 60 + (m || 0);
};
const toHHMM = (min: number): string => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export interface LineTime {
  start: string;
  end: string;
  /** Minutes the line itself runs; null for the chairman, who runs it all. */
  minutes: number | null;
}

/**
 * When each line of the programme begins and ends, from the meeting's hour.
 *
 * The chairman presides over the whole meeting: he starts at its start and
 * ends at its end, and moves nothing. The interpreter stands beside the
 * speaker: his line runs exactly as the line before it (the talk) does.
 * Every other line follows the one before by its own minutes.
 */
export function lineTimes(
  lines: Pick<MemorialItem, 'id' | 'partKey' | 'durationMinutes'>[],
  start: string | null,
): Map<string, LineTime> {
  const out = new Map<string, LineTime>();
  if (!start || !/^\d{1,2}:\d{2}/.test(start)) return out;
  const begin = toMin(start);
  let cursor = begin;
  let previous: LineTime | null = null;
  const chairs: string[] = [];
  for (const l of lines) {
    if (l.partKey === SPECIAL_PART.CHAIRMAN) {
      chairs.push(l.id);
      continue;
    }
    if (l.partKey === SPECIAL_PART.INTERPRETER && previous) {
      out.set(l.id, { ...previous, minutes: previous.minutes });
      continue;
    }
    const minutes = l.durationMinutes ?? 0;
    const t: LineTime = { start: toHHMM(cursor), end: toHHMM(cursor + minutes), minutes };
    out.set(l.id, t);
    previous = t;
    cursor += minutes;
  }
  for (const id of chairs) {
    out.set(id, { start: toHHMM(begin), end: toHHMM(cursor), minutes: null });
  }
  return out;
}

/**
 * When the meeting ends by its programme — the server's `programmeMinutes`:
 * every line's minutes but the chairman's and the interpreter's.
 */
export function programmeEnd(
  lines: Pick<MemorialItem, 'partKey' | 'durationMinutes'>[],
  start: string | null,
): string | null {
  if (!start || !/^\d{1,2}:\d{2}/.test(start)) return null;
  const total = lines
    .filter((l) => l.partKey !== SPECIAL_PART.INTERPRETER && l.partKey !== SPECIAL_PART.CHAIRMAN)
    .reduce((sum, l) => sum + (l.durationMinutes ?? 0), 0);
  return toHHMM(toMin(start) + (total || 60));
}

/** The language of the interpretation in the reader's words: a code from the chips, else as written. */
export function langName(
  code: string | null | undefined,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string | null {
  const c = code?.trim();
  if (!c) return null;
  return (SPECIAL_LANGS as readonly string[]).includes(c) ? t(`specialMeeting.lang.${c}`) : c;
}
