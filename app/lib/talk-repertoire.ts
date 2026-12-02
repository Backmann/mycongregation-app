/**
 * A speaker's repertoire: the talks he gives, by number and title
 * (1 December 2026).
 *
 * Until now the repertoire was numbers only — «№12» — and for our own
 * brothers there was none to keep at all: the card shows what the journal has
 * recorded since May (one to six talks a brother on the live site), not the
 * talks he has prepared. The coordinator now keeps it, and it reads the same
 * everywhere: the number, the title from the catalogue, and what it means for
 * this brother.
 *
 * Pure functions here; the screens draw them (components/RepertoireList,
 * components/RepertoirePicker). Guarded by scripts/check-talk-repertoire.mjs.
 */

/** What the catalogue says of one outline. */
export interface CatalogueTalk {
  number: number;
  title: string;
  /** False when the talk is withdrawn from the catalogue (for now or for good). */
  isActive: boolean;
  /** Withdrawn only until this day (YYYY-MM-DD): paused, not gone. */
  retiredUntil?: string | null;
}

/** The highest outline number the catalogue (and so a repertoire) takes. */
export const MAX_TALK_NUMBER = 999;

export interface TalkSearch {
  /** Talks the query names, in catalogue order (by number). */
  talks: CatalogueTalk[];
  /**
   * Numbers typed that the catalogue does not hold (1..MAX_TALK_NUMBER):
   * said aloud, never dropped in silence; they may still be added.
   */
  unknown: number[];
  /** Numbers no talk can have (above MAX_TALK_NUMBER): said, not offered. */
  impossible: number[];
  /** True when the query was a list of numbers («12, 48 103», «12-14»). */
  numbers: boolean;
  /** Talks the words found beyond those shown. */
  more: number;
}

/** Case and «ё» folded: «ее счастье» finds «её счастье». */
// cyrillic-ok: the letter «ё» read as «е» in a search, not text shown.
const fold = (x: string) => x.toLocaleLowerCase().replace(/ё/g, "е");

/**
 * Reads what the coordinator typed: several numbers at once («12, 48, 103»
 * or «12 48 103» — a repertoire is typed from a list, not one by one), or
 * words of a title («семь», «семья счастье»): every word must be in the
 * title, in any order, upper or lower case.
 */
export function searchTalks(
  query: string,
  catalogue: readonly CatalogueTalk[],
  limit = 8,
): TalkSearch {
  const none = { talks: [], unknown: [], impossible: [], numbers: false, more: 0 };
  const q = query.trim();
  if (!q) return none;
  const byNumber = new Map(catalogue.map((t) => [t.number, t]));
  if (/^[\d\s,;№#–-]+$/.test(q)) {
    // «12-14» is a range (up to fifty talks), not two numbers: №13 is not
    // dropped in silence (independent review, 1 December 2026).
    const typed: number[] = [];
    for (const part of q.split(/[\s,;]+/)) {
      const range = /^[№#]?(\d+)\s*[–-]\s*(\d+)$/.exec(part);
      if (range) {
        const a = parseInt(range[1], 10);
        const b = parseInt(range[2], 10);
        if (b >= a && b - a <= 50) {
          for (let n = a; n <= b; n++) typed.push(n);
          continue;
        }
      }
      for (const d of part.match(/\d+/g) ?? []) typed.push(parseInt(d, 10));
    }
    const all = [...new Set(typed.filter((n) => n > 0))];
    return {
      talks: all
        .map((n) => byNumber.get(n))
        .filter((t): t is CatalogueTalk => !!t)
        .sort((a, b) => a.number - b.number),
      unknown: all
        .filter((n) => !byNumber.has(n) && n <= MAX_TALK_NUMBER)
        .sort((a, b) => a - b),
      impossible: all.filter((n) => n > MAX_TALK_NUMBER).sort((a, b) => a - b),
      numbers: true,
      more: 0,
    };
  }
  const words = fold(q).split(/\s+/).filter(Boolean);
  const hits = catalogue
    .filter((t) => {
      const title = fold(t.title);
      return words.every((w) => title.includes(w));
    })
    .sort((a, b) => a.number - b.number);
  return {
    ...none,
    talks: hits.slice(0, limit),
    more: Math.max(0, hits.length - limit),
  };
}

/** What the journal says of one talk of this brother. */
export interface TalkHistory {
  /**
   * Times given (here or on a trip), in the past — CONFIRMED only: a trip
   * that stayed «предварительно» is not a talk given.
   */
  given: number;
  /** Times it stands ahead (a trip or a weekend to come). */
  planned: number;
  /** The nearest date ahead, YYYY-MM-DD, when planned. */
  nextDate?: string | null;
}

export type RepertoireState =
  | { kind: "given"; times: number }
  | { kind: "planned"; date: string | null }
  | { kind: "fresh" };

export interface RepertoireRow {
  number: number;
  /** The catalogue title; null when the catalogue does not hold the number. */
  title: string | null;
  state: RepertoireState;
  /** Withdrawn from the catalogue: kept, and said, so the coordinator decides. */
  retired: boolean;
  /** Withdrawn only until this day: paused, and said so with its date. */
  pausedUntil: string | null;
  /** Not in the catalogue at all. */
  unknown: boolean;
}

/**
 * The rows of a repertoire, by number: what he gives, and for each what it
 * means — given (how many times), planned (when), or not given yet. A talk
 * both given and planned reads as given: what he has already said weighs
 * more for whoever is about to ask him for it.
 */
export function repertoireRows(
  numbers: readonly number[],
  catalogue: readonly CatalogueTalk[],
  history: ReadonlyMap<number, TalkHistory>,
): RepertoireRow[] {
  const byNumber = new Map(catalogue.map((t) => [t.number, t]));
  return [...new Set(numbers)]
    .sort((a, b) => a - b)
    .map((n) => {
      const talk = byNumber.get(n);
      const h = history.get(n);
      const state: RepertoireState =
        h && h.given > 0
          ? { kind: "given", times: h.given }
          : h && h.planned > 0
            ? { kind: "planned", date: h.nextDate ?? null }
            : { kind: "fresh" };
      return {
        number: n,
        title: talk?.title ?? null,
        state,
        retired: !!talk && !talk.isActive,
        pausedUntil: talk && !talk.isActive ? (talk.retiredUntil ?? null) : null,
        unknown: !talk,
      };
    });
}

/**
 * Talks the journal holds that the repertoire does not list, offered in one
 * tap (independent review, 1 December 2026):
 *
 * - with nothing listed yet — everything the journal has, given or planned:
 *   the first filling is mostly done for the coordinator;
 * - once there is a list — only talks he is GOING to give and that the list
 *   lacks: a talk taken off on purpose is not offered back for ever, but a
 *   trip ahead with a talk not in his list is worth a word.
 */
export function journalOffer(
  numbers: readonly number[],
  history: ReadonlyMap<number, TalkHistory>,
): { kind: "first" | "planned"; numbers: number[] } | null {
  const have = new Set(numbers);
  const missing = [...history.entries()]
    .filter(([n, h]) =>
      have.has(n) ? false : numbers.length === 0 ? h.given > 0 || h.planned > 0 : h.planned > 0,
    )
    .map(([n]) => n)
    .sort((a, b) => a - b);
  if (missing.length === 0) return null;
  return { kind: numbers.length === 0 ? "first" : "planned", numbers: missing };
}

/**
 * A speaker's journal, talk by talk: given — past and confirmed; planned —
 * ahead (a trip still «предварительно» counts here: it is planned), with the
 * nearest date.
 */
export function historyOf(
  visits: readonly { talkNumber: number | null; date: string; tentative: boolean }[],
  todayISO: string,
): Map<number, TalkHistory> {
  const m = new Map<number, TalkHistory>();
  for (const v of [...visits].sort((a, b) => a.date.localeCompare(b.date))) {
    if (v.talkNumber == null) continue;
    const h = m.get(v.talkNumber) ?? { given: 0, planned: 0, nextDate: null };
    if (v.date >= todayISO) {
      h.planned += 1;
      h.nextDate = h.nextDate ?? v.date;
    } else if (!v.tentative) {
      h.given += 1;
    } else {
      continue;
    }
    m.set(v.talkNumber, h);
  }
  return m;
}

/** What the picker needs of a catalogue talk to order a speaker's list. */
export interface PickableTalk {
  number: number;
  isActive: boolean;
  lastGivenAt?: string | null;
  nextGivenAt?: string | null;
}

/**
 * A speaker's talks in the order worth choosing (the picker's «Его речи»):
 * still given before withdrawn; for a talk in OUR hall, those the three-year
 * rule would flag (`flagged`) after the ones it would not, then the longest
 * unheard here first (never heard first of all); by number when equal. For a
 * trip elsewhere our hall is only information: still given first, by number.
 */
export function orderHisTalks<T extends PickableTalk>(
  talks: readonly T[],
  ruleHere: boolean,
  flagged: (talk: T) => boolean,
): T[] {
  return [...talks].sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (ruleHere) {
      const fa = flagged(a) ? 1 : 0;
      const fb = flagged(b) ? 1 : 0;
      if (fa !== fb) return fa - fb;
      const la = a.lastGivenAt ?? "";
      const lb = b.lastGivenAt ?? "";
      if (la !== lb) return la.localeCompare(lb);
    }
    return a.number - b.number;
  });
}

/** How many rows a card shows before «ещё N». */
export const REPERTOIRE_FOLD = 8;

/**
 * The catalogue as the repertoire sheet lists it (2 December 2026): talks
 * that can be given, by number; the retired ones apart, in a folded group at
 * the end — 31 of 190 live talks are retired, and mixed in among the rest
 * they made the list longer without being anything one can choose.
 */
export function catalogueSections(catalogue: CatalogueTalk[]): {
  active: CatalogueTalk[];
  retired: CatalogueTalk[];
} {
  const sorted = [...catalogue].sort((a, b) => a.number - b.number);
  return {
    active: sorted.filter((c) => c.isActive),
    retired: sorted.filter((c) => !c.isActive),
  };
}
