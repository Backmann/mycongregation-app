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
}

/** The highest outline number the server accepts. */
export const MAX_TALK_NUMBER = 300;

export interface TalkSearch {
  /** Talks the query names, in catalogue order (by number). */
  talks: CatalogueTalk[];
  /**
   * Numbers typed that the catalogue does not hold: said aloud, never dropped
   * in silence. A number above MAX_TALK_NUMBER is here too.
   */
  unknown: number[];
  /** True when the query was a list of numbers («12, 48 103»). */
  numbers: boolean;
}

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
  const q = query.trim();
  if (!q) return { talks: [], unknown: [], numbers: false };
  const byNumber = new Map(catalogue.map((t) => [t.number, t]));
  if (/^[\d\s,;.№#-]+$/.test(q)) {
    const typed = [
      ...new Set(
        (q.match(/\d+/g) ?? []).map((d) => parseInt(d, 10)).filter((n) => n > 0),
      ),
    ];
    return {
      talks: typed
        .map((n) => byNumber.get(n))
        .filter((t): t is CatalogueTalk => !!t)
        .sort((a, b) => a.number - b.number),
      unknown: typed.filter((n) => !byNumber.has(n)).sort((a, b) => a - b),
      numbers: true,
    };
  }
  const words = q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return {
    talks: catalogue
      .filter((t) => {
        const title = t.title.toLocaleLowerCase();
        return words.every((w) => title.includes(w));
      })
      .sort((a, b) => a.number - b.number)
      .slice(0, limit),
    unknown: [],
    numbers: false,
  };
}

/** What the journal says of one talk of this brother. */
export interface TalkHistory {
  /** Times given (here or on a trip), in the past. */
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
        unknown: !talk,
      };
    });
}

/**
 * Talks the journal shows him giving (or going to give) that the repertoire
 * does not list — offered in one tap, so the first filling is mostly done.
 */
export function missingFromJournal(
  numbers: readonly number[],
  history: ReadonlyMap<number, TalkHistory>,
): number[] {
  const have = new Set(numbers);
  return [...history.keys()].filter((n) => !have.has(n)).sort((a, b) => a - b);
}

/** How many rows a card shows before «ещё N». */
export const REPERTOIRE_FOLD = 8;
