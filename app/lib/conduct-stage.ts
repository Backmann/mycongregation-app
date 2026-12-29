/**
 * THE CHAIRMAN'S SCREEN AT THE LECTERN (18 October 2026) — the rules it draws
 * by, kept apart from the screen so scripts/check-conduct-stage.mjs can pin
 * them. Pure: no imports.
 *
 * Decided by Lionel on 18 October: the timekeeper taps, the chairman only
 * looks; a laptop (later perhaps a tablet) lies by the lectern, and only the
 * chairman sees it. During the counsel the screen shows no numbers.
 */

/**
 * When the countdown turns amber: one minute before the end on a part of five
 * minutes or more (a talk, the Treasures, the study), thirty seconds on a
 * short one (a student's three or four minutes). On a long part thirty
 * seconds is too late to round a thought off; on a three-minute part a whole
 * amber minute is a third of it and stops meaning anything.
 */
export function warnSecFor(partMin: number): number {
  return partMin >= 5 ? 60 : 30;
}

export type StageTone = 'calm' | 'soon' | 'over';

/** The colour of a countdown with `leftSec` to go on a part of `partMin`. */
export function stageTone(leftSec: number, partMin: number): StageTone {
  if (leftSec < 0) return 'over';
  return leftSec <= warnSecFor(partMin) ? 'soon' : 'calm';
}

/** Before the first tap: how long until the programme's start (negative — late). */
export function untilStartSec(startHHMM: string | null, meetingDayISO: string | null, nowMs: number): number | null {
  const at = momentOf(startHHMM, meetingDayISO);
  return at === null ? null : Math.round((at - nowMs) / 1000);
}

/** A wall-clock moment of the meeting day, «19:00» on «2026-10-21». */
function momentOf(hhmm: string | null, dayISO: string | null): number | null {
  if (!hhmm || !dayISO) return null;
  const t = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayISO);
  if (!t || !d) return null;
  return new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]), 0, 0).getTime();
}

/**
 * How far behind (positive) or ahead the meeting will end against the
 * programme's own end — so a late START counts too (Lionel, 18 October: «the
 * meeting must begin and end on time»). The old figure summed the parts only
 * and called a meeting begun ten minutes late «по плану».
 *
 * Only on the meeting's own day and within three hours of the programme's
 * end; anywhere else (a test on another day, a wrong setting) the parts-only
 * figure stands.
 */
export const DRIFT_SANE_SEC = 3 * 3600;
export function endDriftSec(
  endsAtMs: number,
  plannedEndHHMM: string | null,
  meetingDayISO: string | null,
  partsOnlySec: number,
): number {
  const planned = momentOf(plannedEndHHMM, meetingDayISO);
  if (planned === null) return partsOnlySec;
  const d = Math.round((endsAtMs - planned) / 1000);
  return Math.abs(d) > DRIFT_SANE_SEC ? partsOnlySec : d;
}

/**
 * Before the first tap, the big countdown («через 2:43») shows only within
 * this long of the start; earlier the screen shows the start time itself.
 */
export const COUNTDOWN_FROM_SEC = 3600;

/**
 * «ПРОВЕРИТЬ ЭКРАН»: the week's own programme run through quickly, on this
 * device only — nothing goes to the server, nothing is saved. Each part shows
 * every state the real screen has: calm, amber, over time, and the counsel
 * after a student part. About two minutes for a whole midweek meeting.
 */
export const DEMO_CALM_MS = 3000;
export const DEMO_WARN_MS = 2500;
export const DEMO_OVER_MS = 1500;
export const DEMO_COUNSEL_MS = 2000;
/** How far over time the demo goes before the next part. */
export const DEMO_OVER_SEC = 12;
/** Where the calm stretch ends, above the amber line. */
const DEMO_CALM_END_ABOVE_WARN_SEC = 8;

export interface DemoSegment {
  partMin: number;
  counselMin: number;
}

export type DemoFrame =
  | { phase: 'part'; index: number; leftSec: number }
  | { phase: 'counsel'; index: number }
  | { phase: 'done' };

function segmentMs(s: DemoSegment): number {
  return DEMO_CALM_MS + DEMO_WARN_MS + DEMO_OVER_MS + (s.counselMin > 0 ? DEMO_COUNSEL_MS : 0);
}

/** What the demo shows `elapsedMs` after it began. */
export function demoFrame(segments: DemoSegment[], elapsedMs: number): DemoFrame {
  let t = Math.max(0, elapsedMs);
  for (let index = 0; index < segments.length; index++) {
    const s = segments[index];
    const total = segmentMs(s);
    if (t >= total) {
      t -= total;
      continue;
    }
    const full = s.partMin * 60;
    const warn = warnSecFor(s.partMin);
    const calmEnd = Math.min(full, warn + DEMO_CALM_END_ABOVE_WARN_SEC);
    if (t < DEMO_CALM_MS) {
      const k = t / DEMO_CALM_MS;
      return { phase: 'part', index, leftSec: Math.round(full - (full - calmEnd) * k) };
    }
    t -= DEMO_CALM_MS;
    if (t < DEMO_WARN_MS) {
      const k = t / DEMO_WARN_MS;
      return { phase: 'part', index, leftSec: Math.round(Math.min(calmEnd, warn) * (1 - k)) };
    }
    t -= DEMO_WARN_MS;
    if (t < DEMO_OVER_MS) {
      const k = t / DEMO_OVER_MS;
      return { phase: 'part', index, leftSec: -Math.max(1, Math.round(DEMO_OVER_SEC * k)) };
    }
    return { phase: 'counsel', index };
  }
  return { phase: 'done' };
}

/** How long the demo of these segments runs, ms. */
export function demoLengthMs(segments: DemoSegment[]): number {
  return segments.reduce((sum, s) => sum + segmentMs(s), 0);
}

/**
 * A REHEARSAL RUNS AS IF THE MEETING WERE NOW (R-73, Lionel 22 November 2026):
 * its «по программе» is its own start plus the programme, not the meeting's
 * hour on its day — on the stand the forecast said «окончание ≈ 18:07 …
 * с опережением» against the real 20:45. The start, rounded to the minute,
 * and its day, in the device's time — what momentOf reads.
 */
export function rehearsalAnchor(meetingStartedAtMs: number | null): { time: string; day: string } | null {
  if (meetingStartedAtMs === null || !Number.isFinite(meetingStartedAtMs)) return null;
  const d = new Date(Math.round(meetingStartedAtMs / 60_000) * 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return {
    time: `${two(d.getHours())}:${two(d.getMinutes())}`,
    day: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
  };
}

/** How long after the programme's start «Начать встречу» still asks (R-78). */
export const START_QUESTION_SEC = 180;

/**
 * «ВСТРЕЧА НАЧАЛАСЬ В 19:00?» (R-78, Lionel 22 November 2026). On 18.11 and
 * 22.11 both meetings «began» at :01 and the first step was about a minute
 * shorter than the song and the prayer: «Начать» is tapped after the song
 * has begun, and the screen showed a lateness that was not there. Tapped up
 * to three minutes after the start by the programme, on the meeting's day,
 * the screen asks; the moment returned is that start. Later than that — a
 * real late start, shown as such (18 October 2026). Before it, at it, on
 * another day, or with no hour: null, nothing to ask.
 */
export function startQuestionAt(tapMs: number, meetingTime: string | null, meetingDay: string | null): number | null {
  const planned = momentOf(meetingTime, meetingDay);
  if (planned === null) return null;
  const late = tapMs - planned;
  return late > 0 && late <= START_QUESTION_SEC * 1000 ? planned : null;
}

/** Until the congregation has its own (R-76): a prayer, the lead-in of a middle song. */
export const DEFAULT_PRAYER_SEC = 90;
export const DEFAULT_SONG_LEAD_SEC = 20;
/** A song with no known length: the median of the recordings (R-77). */
export const MEDIAN_SONG_SEC = 151;

const WITH_PRAYER = new Set(['midweek_opening_prayer', 'midweek_closing_prayer', 'weekend_opening_prayer', 'weekend_closing_prayer']);
const MIDDLE_SONG = new Set(['mid_song', 'weekend_song']);

/**
 * HOW LONG A SONG STEP WILL TAKE (R-77, 22 November 2026): the song's own
 * recording, plus the prayer after it — or, for the middle song, its lead-in.
 * The programme gives a song with its prayer five or six minutes; on 18.11
 * they took 2:52–4:57. The congregation's own numbers when it has them
 * (R-76), else 1:30 for a prayer (Lionel: «от 1 до 2 минут») and 0:20 for a
 * lead-in. Null for a step that is not a song: the programme's minutes stand.
 */
export function songStepSec(
  key: string,
  songSec: number | null,
  averages: { prayer: number | null; songLead: number | null } | null,
): number | null {
  if (!WITH_PRAYER.has(key) && !MIDDLE_SONG.has(key)) return null;
  const song = songSec ?? MEDIAN_SONG_SEC;
  if (MIDDLE_SONG.has(key)) return song + (averages?.songLead ?? DEFAULT_SONG_LEAD_SEC);
  return song + (averages?.prayer ?? DEFAULT_PRAYER_SEC);
}

/** Until the congregation has its own (R-76): the walk up, the counsel with it. */
export const DEFAULT_WALK_SEC = 20;
export const DEFAULT_COUNSEL_SEC = 80;
/** The counsel itself, by the guidelines. */
export const COUNSEL_MINUTE_SEC = 60;

/**
 * THE MEETING'S OWN TIME BETWEEN THE PARTS (R-81, 29 December 2026). The
 * programme has no minute for a brother walking up, and one for a counsel
 * that takes a minute and a half with the chairman's own walk. They were
 * measured (R-76) and not counted: a meeting run exactly to the programme
 * began «five minutes ahead» and lost them all the way to the end — «копится
 * отставание», with nobody late. Counted in, it reads the same from the
 * first part to the last.
 */
export function betweenSec(averages: { walk: number | null; counsel: number | null } | null): {
  walk: number;
  counsel: number;
} {
  return { walk: averages?.walk ?? DEFAULT_WALK_SEC, counsel: averages?.counsel ?? DEFAULT_COUNSEL_SEC };
}

/**
 * The counsel's bar: first the chairman comes up, then his minute. How much
 * of each has gone, 0…1; past the minute the bar is full and amber.
 */
export function counselShares(elapsedSec: number, walkSec: number): { walk: number; minute: number; long: boolean } {
  const walk = walkSec > 0 ? Math.min(1, Math.max(0, elapsedSec / walkSec)) : 1;
  const m = (elapsedSec - walkSec) / COUNSEL_MINUTE_SEC;
  return { walk, minute: Math.min(1, Math.max(0, m)), long: m > 1 };
}

/**
 * When the step under way must be over (its counsel included), by what is
 * known of it — before any correction. Null when it is not running.
 */
export function stepDueMs(
  step: { soft?: boolean; counselMin: number; partMin: number },
  run: { startedAt: number | null; carried: number; counselFrom: number | null; enteringFrom?: number | null },
  lenSec: number,
  counselSec: number,
  entranceAutoMs: number,
): number | null {
  if (run.counselFrom !== null && run.startedAt === null) return run.counselFrom + counselSec * 1000;
  if (typeof run.enteringFrom === 'number' && run.startedAt === null) return run.enteringFrom + entranceAutoMs + lenSec * 1000;
  if (run.startedAt === null) return null;
  return run.startedAt + (lenSec - run.carried) * 1000;
}

/**
 * The clock everything is worked out by. With the link lost it stops at the
 * moment the known step had to be over: going on, that step would seem to run
 * over more and more — red at a brother who has long sat down — and the lag
 * made of it would shorten every part ahead, so that the forecast ran away
 * (review, 29 December 2026: a study shown over eight minutes early).
 */
export function workingClock(nowMs: number, lost: boolean, dueMs: number | null): number {
  return lost && dueMs !== null ? Math.min(nowMs, dueMs) : nowMs;
}

/**
 * WITH THE LINK LOST and the step's own time up, where the meeting must be by
 * now: from the end of the last known step on, each as long as it is forecast
 * to be, the walk before it included. Null while the known step still has
 * time. Past the last one it stays there (`over`): nothing more is known.
 */
export function projectRun(
  steps: readonly { walkSec: number; lenSec: number }[],
  index: number,
  endsAtMs: number,
  nowMs: number,
): { index: number; endsAtMs: number; over: boolean } | null {
  if (nowMs < endsAtMs) return null;
  let end = endsAtMs;
  for (let i = index + 1; i < steps.length; i++) {
    end += (steps[i].walkSec + steps[i].lenSec) * 1000;
    if (nowMs < end) return { index: i, endsAtMs: end, over: false };
  }
  return { index: steps.length - 1, endsAtMs: end, over: true };
}

/**
 * Whether the programme's song is the one sung at this step. In the week of
 * the circuit overseer's visit he chooses the closing song (run-order), so the
 * programme's number there says nothing of its length: the median is used.
 */
export function songIsProgrammes(key: string, keys: readonly string[]): boolean {
  const closing = key === 'midweek_closing_prayer' || key === 'weekend_closing_prayer';
  return !(closing && keys.some((k) => k === 'co_service_talk' || k === 'co_concluding_talk'));
}

/** A student part's setting as the screens name it: «Проповедь по домам». */
export function settingLabel(t: (key: string) => string, setting: string | null | undefined): string | null {
  if (setting !== 'house' && setting !== 'informal' && setting !== 'public') return null;
  return t(`conduct.setting.${setting}`);
}

/**
 * «Name» — unless the name already is one quotation: 16 of 164 song titles in
 * the catalog are («„…“» would be right, ««…»» is what showed, live
 * 23 November 2026). «A» и «B» is not one quotation and gets its own quotes.
 */
export function quoteOnce(t: (key: string, o: { text: string }) => string, text: string): string {
  const s = text.trim();
  const whole = /^[«"„“]/.test(s) && /[»"“”]$/.test(s) && !/[»"“”]/.test(s.slice(1, -1));
  return whole ? s : t('common.quoted', { text });
}

/** «Name» · 2:56 — the length beside the quoted name, not inside its quotes. */
export function quotedSong(
  t: (key: string, o: { text: string }) => string,
  name: string,
  len: string | null | undefined,
): string {
  const q = quoteOnce(t, name);
  return len ? `${q} · ${len}` : q;
}

/** «2:56». */
export function songLength(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
}

/**
 * TIME WITH A CORRECTION (R-74, Lionel 21 November 2026: «Давай попробуем»).
 *
 * Hard parts keep the programme's minutes: the student parts, the Bible
 * reading, the public talk, the songs, the overseer's talks. The flexible
 * ones take the meeting's lag — a late start included — in proportion to
 * their length, none more than FLEX_CAP of its own: the talk of the week,
 * the spiritual gems, the parts of «Христианская жизнь», the congregation
 * Bible study, the chairman's words and the Watchtower study. Minutes are
 * never added past the programme. What the cap leaves over is said as such.
 */
export const FLEX_CAP = 0.15;
/** A lag shorter than this is not corrected. */
export const FLEX_FROM_SEC = 60;

export function isFlexible(seg: { key: string; chairmanWords?: boolean }): boolean {
  return (
    !!seg.chairmanWords ||
    seg.key === 'treasures_talk' ||
    seg.key === 'spiritual_gems' ||
    /^living_christians_\d+$/.test(seg.key) ||
    seg.key === 'cbs_conductor' ||
    seg.key === 'watchtower_conductor'
  );
}

/** A short word for a flexible step's kind, for the line that says where the lag is taken. */
export function flexKindOf(seg: { key: string; chairmanWords?: boolean }): 'talk' | 'gems' | 'living' | 'study' | 'words' | 'watchtower' {
  if (seg.chairmanWords) return 'words';
  if (seg.key === 'treasures_talk') return 'talk';
  if (seg.key === 'spiritual_gems') return 'gems';
  if (seg.key === 'cbs_conductor') return 'study';
  if (seg.key === 'watchtower_conductor') return 'watchtower';
  return 'living';
}

export interface FlexPlan {
  /** Seconds taken off each flexible step still ahead (by index), the current one included. */
  cut: Map<number, number>;
  /** The lag the cap could not take. */
  uncoveredSec: number;
}

/**
 * Lays `lagSec` over the flexible steps from `from` on. The step at `from`
 * may be under way: `currentLeftSec` is what it has left of its own minutes,
 * and it cannot give more than that. Cuts are whole multiples of 10 s, and a
 * lag under FLEX_FROM_SEC is left alone: seconds are not worth a correction
 * (stand, 23 November 2026: 34 s behind gave «−0:05» three times).
 */
export function flexPlan(
  segments: readonly { key: string; partMin: number; chairmanWords?: boolean }[],
  from: number,
  currentLeftSec: number | null,
  lagSec: number,
): FlexPlan {
  const cut = new Map<number, number>();
  if (!(lagSec >= FLEX_FROM_SEC)) return { cut, uncoveredSec: 0 };
  const room = new Map<number, { len: number; max: number }>();
  for (let i = Math.max(0, from); i < segments.length; i++) {
    const s = segments[i];
    if (!isFlexible(s) || s.partMin <= 0) continue;
    const len = s.partMin * 60;
    let max = len * FLEX_CAP;
    if (i === from && currentLeftSec !== null) max = Math.min(max, Math.max(0, currentLeftSec));
    if (max > 0) room.set(i, { len, max });
  }
  // Proportional to length; what a capped step cannot take goes to the rest.
  let left = lagSec;
  let open = new Set(room.keys());
  const raw = new Map<number, number>();
  while (left > 0.5 && open.size > 0) {
    const total = [...open].reduce((a, i) => a + room.get(i)!.len, 0);
    const next = new Set<number>();
    let given = 0;
    for (const i of open) {
      const r = room.get(i)!;
      const had = raw.get(i) ?? 0;
      const want = had + (left * r.len) / total;
      const got = Math.min(want, r.max);
      raw.set(i, got);
      given += got - had;
      if (got < r.max) next.add(i);
    }
    left -= given;
    if (next.size === open.size) break;
    open = next;
  }
  let sum = 0;
  for (const [i, v] of raw) {
    const c = Math.floor(v / 10) * 10;
    if (c > 0) {
      cut.set(i, c);
      sum += c;
    }
  }
  return { cut, uncoveredSec: Math.max(0, Math.round(lagSec - sum)) };
}

export interface Correction {
  /** The lag the correction works with now (0 when not running or not ready). */
  lagSec: number;
  /** The cut of the step under way — one number for the whole step. */
  curCut: number;
  /** Cuts of the steps after it. */
  rest: FlexPlan;
  futureCut: number;
  /** What of curCut is still ahead of the step's clock. */
  curCutLeft: number;
  hasCuts: boolean;
}

/**
 * The seconds of the step under way that are its own and not the programme's
 * (R-74): its overtime, and the pauses inside it — wall time since it began
 * (`starts`, which a pause does not move) less the time on its clock. Taken
 * off the end's lag, they give the lag as it stood when the step began.
 * beganMs null (a run kept before `starts`): overtime only.
 */
export function ownSecOf(partMin: number, elapsedSec: number, beganMs: number | null, nowMs: number): number {
  const over = Math.max(0, elapsedSec - partMin * 60);
  const paused = beganMs === null ? 0 : Math.max(0, (nowMs - beganMs) / 1000 - elapsedSec);
  return over + paused;
}

/**
 * The end's lag as it stood when the step under way began: the end forecast
 * now, less the step's own seconds (ownSecOf), from the UNROUNDED moment —
 * inside the step that moment is its start plus the programme from there on,
 * so the rounded lag does not wobble by a second (a cut on a 10 s edge would
 * blink). partsOnlyRaw is the parts-only drift, unrounded, for when the
 * programme's end is not known.
 */
export function startLagSec(
  nowMs: number,
  remainingSec: number,
  ownSec: number,
  plannedEndHHMM: string | null,
  meetingDayISO: string | null,
  partsOnlyRaw: number,
): number {
  return endDriftSec(nowMs + (remainingSec - ownSec) * 1000, plannedEndHHMM, meetingDayISO, Math.round(partsOnlyRaw - ownSec));
}

/**
 * The correction at this second (R-74). lagNowSec is the end's lag as things
 * go now; lagAtStartSec the lag as it stood when the step under way began
 * (the end forecast less ownSecOf — the caller computes it from the unrounded
 * end, so it does not wobble by a second). Both null while there is nothing
 * to correct: not running, or the song lengths and averages not in yet (the
 * forecast would jump under the cuts). The step under way gets its cut from
 * lagAtStartSec — one number for the whole step, through its overtime and
 * its pauses, after a reload too; what it adds goes to the steps after it.
 */
export function correctionOf(
  segments: readonly { key: string; partMin: number; chairmanWords?: boolean }[],
  index: number,
  curFlex: boolean,
  curElapsedSec: number,
  lagNowSec: number | null,
  lagAtStartSec: number | null,
): Correction {
  const cur = segments[index];
  const lagSec = lagNowSec === null ? 0 : Math.max(0, lagNowSec);
  const lagAtStart = lagNowSec === null || lagAtStartSec === null ? 0 : Math.max(0, lagAtStartSec);
  const curCut = curFlex ? (flexPlan(segments, index, null, lagAtStart).cut.get(index) ?? 0) : 0;
  const rest = flexPlan(segments, index + 1, null, Math.max(0, lagSec - curCut));
  const futureCut = [...rest.cut.values()].reduce((a, b) => a + b, 0);
  const curCutLeft = curFlex && cur ? Math.min(curCut, Math.max(0, cur.partMin * 60 - curElapsedSec)) : 0;
  return { lagSec, curCut, rest, futureCut, curCutLeft, hasCuts: curCut + futureCut > 0 };
}

/**
 * «нагоняем 1:47» on the stage only while the cuts do cover the lag: with
 * cuts kept the end is less than a minute late. Otherwise the plain drift.
 */
export function stageCatchingUp(c: Correction, shownDriftSec: number): boolean {
  return c.hasCuts && c.lagSec >= FLEX_FROM_SEC && shownDriftSec < 60;
}

/** «29», «14:30» — a step's minutes after its cut. */
export function minutesAfterCut(partMin: number, cutSec: number): string {
  const sec = partMin * 60 - cutSec;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return s === 0 ? String(m) : `${m}:${String(s).padStart(2, '0')}`;
}
