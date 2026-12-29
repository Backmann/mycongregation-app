/**
 * THE MEETING BEGINS BY ITSELF (R-84, Lionel 29 December 2026: «чтобы
 * собрание начиналось автоматически… даже если брат забыл включить вовремя»).
 *
 * NOTHING IS WRITTEN WHEN IT BEGINS. Every screen works it out for itself
 * from the programme's hour (lib/week-rules.ts: held, moved, a changed hour),
 * and so:
 *  - it begins with no signal too, and on every screen in the same second;
 *  - nobody becomes «the one who runs it» by having the screen open — only a
 *    tap does that, and it takes the start with it;
 *  - a meeting nobody tapped through leaves no result and no run behind.
 *
 * Until the first tap the stage goes by the programme: «до 19:26», no
 * countdown and no red, for nobody has said what is really on. The one who
 * comes late says it (jumpTo); what nobody timed stays «не измерено» (R-85).
 *
 * No runtime imports: scripts/check-conduct-auto.mjs loads this file with
 * lib/conduct-run-record.ts only.
 */
import { EMPTY_RUN, inCounsel, snapshot, type RunState } from './conduct-run-record';

/** A run from before this long ahead of the start is a try-out (isTryOut). */
export const PRESTART_MS = 15 * 60_000;
/** «Ещё не начинаем» holds this long past the start, then the programme goes on. */
export const HOLD_MS = 15 * 60_000;
/** «Ещё не начинаем» is offered this long before the start. */
export const HOLD_FROM_MS = 60 * 60_000;
/** An evening that runs over: the late keeper is still asked, this long past the end. */
export const OVERRUN_MS = 15 * 60_000;
/** The first step stays on a screen that was open, this long over its time. */
export const FIRST_STEP_GRACE_MS = 3 * 60_000;

/**
 * The programme's start on THIS device's clock. `offsetMs` = server clock −
 * local clock: a phone two minutes fast must not begin two minutes early.
 * Null: no hour, no day — nothing begins by itself.
 */
export function programmeStartMs(hhmm: string | null, dayISO: string | null, offsetMs: number): number | null {
  const t = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '');
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayISO ?? '');
  if (!t || !d) return null;
  const at = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]), 0, 0).getTime();
  return at - (Number.isFinite(offsetMs) ? offsetMs : 0);
}

/** Each step by the programme's own minutes — the hours on the printed sheet. */
export function programmeSteps(minutes: readonly number[], startMs: number): { startMs: number; endMs: number }[] {
  let at = startMs;
  return minutes.map((m) => {
    const from = at;
    at += m * 60_000;
    return { startMs: from, endMs: at };
  });
}

/** The step the programme is at. Null before the start and after the end. */
export function programmeAt(steps: readonly { startMs: number; endMs: number }[], nowMs: number): number | null {
  const i = steps.findIndex((s) => nowMs >= s.startMs && nowMs < s.endMs);
  return i === -1 ? null : i;
}

export type AutoPhase =
  /** Nothing of this kind here: another day, a rehearsal, a run under way. */
  | 'none'
  /** The day has come, the hour has not. */
  | 'before'
  /** «Ещё не начинаем». */
  | 'held'
  /** Begun by itself; the first step is on, the first tap awaited. */
  | 'first'
  /** The one who may run it came late: «Что сейчас идёт?». */
  | 'ask'
  /** Whoever only watches: by the programme. */
  | 'programme'
  /** Its hour is over and nobody ran it. */
  | 'ended';

export function autoPhase(input: {
  steps: readonly { startMs: number; endMs: number }[] | null;
  nowMs: number;
  /** When this screen was opened. */
  openedAtMs: number;
  /** A run is under way or finished. */
  started: boolean;
  heldFromMs: number | null;
  watching: boolean;
}): AutoPhase {
  const { steps, nowMs } = input;
  if (!steps || steps.length === 0 || input.started) return 'none';
  const start = steps[0].startMs;
  if (input.heldFromMs !== null && nowMs < Math.max(start, input.heldFromMs) + HOLD_MS) return 'held';
  if (nowMs < start) return 'before';
  const end = steps[steps.length - 1].endMs;
  if (nowMs >= end + (input.watching ? 0 : OVERRUN_MS)) return 'ended';
  if (input.watching) return 'programme';
  // Whoever had the screen open is waiting for the prayer to end: he is not
  // asked what is on the moment the programme's five minutes are up.
  const firstDue = steps[0].endMs;
  return nowMs < firstDue + (input.openedAtMs < firstDue ? FIRST_STEP_GRACE_MS : 0) ? 'first' : 'ask';
}

/** The run as it began by itself. The first tap turns it into a real one. */
export function autoRun(startMs: number, keys: readonly string[]): RunState {
  return { ...EMPTY_RUN, startedAt: startMs, meetingStartedAt: startMs, starts: [startMs], keys: [...keys] };
}

/**
 * A RUN OF THIS DAY THAT IS NOT THE MEETING: tried out at noon and ended, or
 * left lying. From a quarter of an hour before the start it no longer stands
 * in the meeting's way. `hanging` — lib/conduct-live.ts runLeftHanging.
 */
export function isTryOut(input: {
  run: Pick<RunState, 'meetingStartedAt' | 'finishedAt' | 'index'>;
  /** Its last recorded moment (lastMoment). */
  lastMs: number | null;
  hanging: boolean;
  startMs: number | null;
  nowMs: number;
}): boolean {
  const { run, startMs, nowMs } = input;
  if (startMs === null || run.meetingStartedAt === null || nowMs < startMs - PRESTART_MS) return false;
  if (run.finishedAt !== null) return run.finishedAt < startMs;
  // The opening song does not last a quarter of an hour.
  if (run.index === 0 && run.meetingStartedAt < startMs - PRESTART_MS) return true;
  return input.hanging && input.lastMs !== null && input.lastMs < startMs;
}

/** «Началась позже? Исправить»: the first step, and the meeting, from `at`. */
export function moveStart(s: RunState, at: number): RunState {
  if (s.index !== 0 || s.startedAt === null || s.meetingStartedAt === null) return s;
  return { ...s, meetingStartedAt: at, startedAt: at, starts: [at] };
}

export type BeganKind = 'programme' | 'now' | 'two' | 'five';

/**
 * When the step he points at may have begun. Never before the step under way
 * (or the meeting itself) did, never in the future.
 */
export function beganChoices(input: {
  index: number;
  steps: readonly { startMs: number; endMs: number }[];
  run: Pick<RunState, 'index' | 'startedAt' | 'counselFrom' | 'enteringFrom' | 'meetingStartedAt'> | null;
  nowMs: number;
}): { kind: BeganKind; atMs: number }[] {
  const { run, nowMs } = input;
  const started = !!run && run.meetingStartedAt !== null;
  const floor = started
    ? Math.max(run.meetingStartedAt ?? 0, run.startedAt ?? 0, run.counselFrom ?? 0, run.enteringFrom ?? 0)
    : (input.steps[0]?.startMs ?? 0);
  const all: { kind: BeganKind; atMs: number }[] = [
    ...(input.steps[input.index] ? [{ kind: 'programme' as const, atMs: input.steps[input.index].startMs }] : []),
    { kind: 'now', atMs: nowMs },
    { kind: 'two', atMs: nowMs - 2 * 60_000 },
    { kind: 'five', atMs: nowMs - 5 * 60_000 },
  ];
  return all.filter((c) => c.atMs <= nowMs && c.atMs >= floor);
}

/**
 * «ЧТО СЕЙЧАС ИДЁТ?» answered: the run stands at `index`, begun at `atMs`.
 * What was timed before stays; the steps passed over, and the one whose end
 * nobody tapped, are `missed` — they stand at the programme's length so that
 * the sums hold, and the result says «не измерено». So does the step he
 * points at, unless it began this moment: a talk begun «about five minutes
 * ago» gives a brother a time that is not his.
 */
export function jumpTo(
  s: RunState,
  input: {
    index: number;
    atMs: number;
    kind: BeganKind;
    /** When the meeting itself began, if nobody ran it yet. */
    startMs: number;
    keys: readonly string[];
    plannedSec: readonly number[];
  },
): RunState {
  const { index, atMs, keys } = input;
  const fresh = s.meetingStartedAt === null;
  if (index < 0 || index >= keys.length || (!fresh && index < s.index)) return s;
  const base: RunState = fresh ? { ...EMPTY_RUN, meetingStartedAt: input.startMs } : s;
  const missed = new Set(fresh ? [] : s.missed);
  const spent = base.spent.slice(0, base.index);
  const counsel = base.counsel.slice(0, base.index);
  const starts = base.starts.slice(0, base.index);
  while (starts.length < base.index) starts.push(null);
  const sameStep = !fresh && index === base.index;
  for (let i = base.index; i < index; i++) {
    // In his counsel the student's own part was timed; the counsel was not.
    if (!fresh && i === base.index && inCounsel(base)) {
      spent.push(base.spent[i] ?? 0);
      // Straight on to the next part, begun this moment: the counsel ended
      // now, as with «Следующая». Otherwise nobody knows how long it was.
      counsel.push(
        index === i + 1 && input.kind === 'now' && base.counselFrom !== null ? Math.max(0, (atMs - base.counselFrom) / 1000) : null,
      );
      starts.push(base.starts[i] ?? null);
      continue;
    }
    missed.add(keys[i]);
    spent.push(input.plannedSec[i] ?? 0);
    counsel.push(null);
    starts.push(null);
  }
  // The opening song by the programme is the start itself (R-78): it counts.
  const known = input.kind === 'now' || (fresh && index === 0 && input.kind === 'programme');
  if (known) missed.delete(keys[index]);
  else missed.add(keys[index]);
  starts.push(atMs);
  return {
    ...base,
    index,
    spent,
    counsel,
    starts,
    startedAt: atMs,
    carried: 0,
    counselFrom: null,
    enteringFrom: null,
    pausedAt: null,
    pausedSec: sameStep || !fresh ? base.pausedSec : 0,
    finishedAt: null,
    saved: false,
    pending: null,
    heldFrom: null,
    releasedAt: null,
    keys: [...keys],
    missed: keys.filter((k) => missed.has(k)),
    prev: snapshot(s),
  };
}

/** How the running device's link did: stretches with no server, and their seconds. */
export interface LinkStats {
  n: number;
  sec: number;
}

/** A stretch shorter than this is one lost ask, not a lost link (LIVE_STALE_MS). */
export const DROP_FROM_MS = 12_000;
/** No more than this counts between two looks: the phone slept, or the tab was hidden. */
const TICK_CAP_MS = 2500;

/** A stretch under way: how long the link is known to have failed. */
export interface DropUnderWay {
  ms: number;
  lastMs: number;
}

/**
 * One look, once a second. `failing` — an ask has failed since the last good
 * answer, or the device says it is offline; an old answer alone is not that:
 * a phone asleep in a pocket asks nothing, and that says nothing of the Wi-Fi
 * (review, 29 December 2026). `over` — the stretch has just ended, with its
 * seconds, if it was long enough to count.
 */
export function tickDrop(
  cur: DropUnderWay | null,
  failing: boolean,
  nowMs: number,
): { cur: DropUnderWay | null; over: number | null } {
  const ms = cur ? cur.ms + Math.min(TICK_CAP_MS, Math.max(0, nowMs - cur.lastMs)) : 0;
  if (failing) return { cur: { ms, lastMs: nowMs }, over: null };
  return { cur: null, over: cur && ms >= DROP_FROM_MS ? Math.round(ms / 1000) : null };
}

/** One more stretch, over. */
export function addDrop(a: LinkStats | null | undefined, sec: number): LinkStats {
  return { n: (a?.n ?? 0) + 1, sec: (a?.sec ?? 0) + sec };
}

/**
 * With no signal, whether this brother keeps the time of the meeting whose
 * duties these are — the server's rule (common/timekeeper.ts, R-86): the one
 * named, and where nobody is, the one on the Zoom.
 */
export function keepsTime(
  duties: readonly { dutyType: string; publisherId: string | null }[],
  myPublisherId: string | null,
): boolean {
  if (!myPublisherId) return false;
  const at = (type: string) => duties.find((d) => d.dutyType === type && d.publisherId)?.publisherId ?? null;
  return (at('timekeeper') ?? at('zoom')) === myPublisherId;
}
