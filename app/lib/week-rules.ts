/**
 * Что на самом деле происходит на этой неделе.
 *
 * Правила недели раньше жили внутри экрана «Расписание», а лента на главной
 * вычисляла встречи сама — и знала только часть из них. Поэтому на главной
 * оставались встречи на неделе конгресса и не переезжала встреча в будний день
 * во время визита районного. Теперь свод один, и спрашивают его оба экрана.
 *
 * Правила, по порядку важности:
 *  1. Конгресс или областной конгресс на неделе ⇒ собрание не встречается
 *     вовсе: ни в будний день, ни в выходной, и обязанности с уборкой тоже
 *     снимаются. Встречи для проповеди при этом остаются — они могут быть.
 *  2. Визит районного надзирателя ⇒ встреча в будний день переезжает; день
 *     хранится на самом событии (coMidweekDow, по умолчанию вторник).
 *  3. Вечеря ⇒ уступает ОДНА встреча, по РОДУ ДНЯ: в будний день уступает
 *     будняя, в выходной — выходная. Не «встреча того же дня»: Вечеря во
 *     вторник при встрече в четверг уносит именно четверговую.
 *  4. Событие с replacesMeeting, НАКРЫВАЮЩЕЕ ДЕНЬ встречи, встаёт на её место.
 *     Именно накрывающее день, а не «выходные вообще»: особая речь в субботу —
 *     событие субботы, и воскресную встречу она не заменяет.
 *
 * Правила 1–4 — то же самое и в том же порядке, что на сервере
 * (common/week-rules.ts). События заводятся в одном разделе, все виды подряд,
 * поэтому и разбирать их обе стороны должны одинаково.
 *
 * Модуль чистый: ни i18n, ни React, ни запросов — только даты и правила.
 */
import { MeetingMove, MeetingSettingsVersion, SpecialEvent } from './api';
import { addDays, formatDateISO } from './dates';

/**
 * The weekday a circuit visit holds the midweek meeting on, when the visit
 * does not say: Tuesday. ONE place for it (5 November 2026) — the rules, the
 * event's page and its form all read it here; the server keeps the same in
 * common/week-rules.ts.
 */
export const VISIT_MIDWEEK_DOW_DEFAULT = 2;

/** The midweek weekday of a visit (1=Mon…7=Sun). */
export function visitMidweekDowOf(e: Pick<SpecialEvent, 'coMidweekDow'>): number {
  return e.coMidweekDow ?? VISIT_MIDWEEK_DOW_DEFAULT;
}

export type MeetingKind = 'midweek' | 'weekend';

/**
 * The kind of event a branch visit's special meeting is (special-events
 * R-12) — the server keeps the same word in src/common/week-rules.ts.
 */
export const SPECIAL_MEETING_TYPE = 'special_meeting';

export interface WeekRules {
  /** Monday of the week these rules describe. */
  weekStartISO: string;
  /** The circuit-overseer visit covering this week, if any. */
  coVisit: SpecialEvent | null;
  /** A convention or circuit assembly this week — then no meetings are held. */
  congress: SpecialEvent | null;
  /** False during a convention week: the congregation does not meet at all. */
  meetingsHeld: boolean;
  /**
   * The one-week move of this meeting, if there is one and it counts — never
   * against a visit, which sets the midweek day itself. The server's `moveOf`.
   */
  moveOf: (kind: MeetingKind) => MeetingMove | null;
  /** Actual weekday of a meeting (1=Mon..7=Sun), the CO-visit shift and a move included. */
  dowOf: (kind: MeetingKind) => number | undefined;
  /** Actual calendar date of a meeting, or null when it has no day. */
  dateOf: (kind: MeetingKind) => string | null;
  /** The Memorial falling inside this week, if any. */
  memorial: SpecialEvent | null;
  /** Which meeting the Memorial takes, or null when there is no Memorial. */
  memorialTakes: MeetingKind | null;
  /**
   * A branch visit's special meeting inside this week (R-12), or null — none
   * in a convention week. A gathering of its own, as the Memorial is.
   */
  special: SpecialEvent | null;
  /** The meeting of the week the special meeting stands in for, if any. */
  specialTakes: MeetingKind | null;
  /** The event standing in for a meeting, if one covers its day. */
  replacedBy: (kind: MeetingKind) => SpecialEvent | undefined;
  /** True when this meeting is not held at all — for any of the reasons. */
  isTakenAway: (kind: MeetingKind) => boolean;
  /**
   * The hour it begins (HH:mm): an event keeping it «with changes» on its day
   * at another hour, else the settings version. Null when none is recorded.
   * The same answer as the server's `timeOf` (4 November 2026).
   */
  timeOf: (kind: MeetingKind) => string | null;
  /** Where it is held: the event's address on a day «with changes», else the settings'. */
  placeOf: (kind: MeetingKind) => string | null;
  /**
   * Everything a screen needs about one meeting, in one answer — ask THIS
   * rather than assembling day, hour and «is it held» from the parts.
   */
  meetingOf: (kind: MeetingKind) => WeekMeeting;
}

/** Why a meeting is not held that week. */
export type NotHeldReason = 'congress' | 'memorial' | 'replaced';

export interface WeekMeeting {
  kind: MeetingKind;
  /** Its real day, or null when the settings name none. */
  date: string | null;
  time: string | null;
  place: string | null;
  held: boolean;
  /** Set when it is not held. */
  notHeld: NotHeldReason | null;
  /** The event standing in for it (convention, Memorial, flagged event). */
  by: SpecialEvent | null;
  /** Moved for this one week — and from where (the usual day and hour). */
  moved: { from: { date: string | null; time: string | null }; move: MeetingMove } | null;
}

/**
 * The event keeping the meeting «with changes» on this day, if any — what
 * gives it another hour or place. The server's `meetingTimeOn` reads the same.
 */
function changedOn(
  events: SpecialEvent[],
  dateISO: string,
  field: 'meetingTime' | 'meetingAddress',
): SpecialEvent | undefined {
  return events.find(
    (e) =>
      e.meetingMode === 'changed' &&
      !!e[field]?.trim() &&
      e.date <= dateISO &&
      (e.endDate ?? e.date) >= dateISO,
  );
}

/** A convention or a circuit assembly — both cancel the week's meetings. */
export function isCongressEvent(e: SpecialEvent): boolean {
  return e.type === 'regional_convention' || e.type === 'circuit_assembly';
}

/** The events touching a given week, from a longer list. */
export function eventsOfWeek(
  events: SpecialEvent[],
  weekStartISO: string,
): SpecialEvent[] {
  const nextWeekISO = formatDateISO(
    addDays(new Date(`${weekStartISO}T00:00:00`), 7),
  );
  return events.filter(
    (e) => e.date < nextWeekISO && (e.endDate ?? e.date) >= weekStartISO,
  );
}

/** ISO day of week: 1 = Monday … 7 = Sunday. */
function isoDowOf(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export function weekRules(input: {
  weekStartISO: string;
  version: MeetingSettingsVersion | null | undefined;
  /** All known events; filtered to this week internally. */
  events: SpecialEvent[];
  /**
   * One-week moves of meetings, any weeks (4 November 2026). REQUIRED on
   * purpose: a screen that forgot them would show a moved meeting on its old
   * day, and the compiler is what finds every such screen.
   */
  moves: MeetingMove[];
}): WeekRules {
  const { weekStartISO, version } = input;
  const weekStart = new Date(`${weekStartISO}T00:00:00`);
  const events = eventsOfWeek(input.events, weekStartISO);

  const coVisit =
    events.find((e) => e.type === 'circuit_overseer_visit') ?? null;
  const congress = events.find(isCongressEvent) ?? null;

  const weekLastISO = formatDateISO(addDays(weekStart, 6));
  // A move counts only inside its own week and never against a visit — the
  // same rule as the server's.
  const moveOf = (kind: MeetingKind): MeetingMove | null => {
    if (kind === 'midweek' && coVisit) return null;
    return (
      input.moves.find(
        (m) =>
          m.eventType === kind &&
          m.weekStartDate === weekStartISO &&
          m.date >= weekStartISO &&
          m.date <= weekLastISO,
      ) ?? null
    );
  };

  /** The weekday WITHOUT a move — what a move is «from». */
  const usualDowOf = (kind: MeetingKind): number | undefined => {
    if (kind === 'weekend') return version?.weekendDow ?? undefined;
    // During a visit the midweek meeting commonly moves to Tuesday.
    if (coVisit) return visitMidweekDowOf(coVisit);
    return version?.midweekDow ?? undefined;
  };

  const dowOf = (kind: MeetingKind): number | undefined => {
    const move = moveOf(kind);
    if (move) return isoDowOf(move.date);
    return usualDowOf(kind);
  };

  const dateOf = (kind: MeetingKind): string | null => {
    const dow = dowOf(kind);
    return dow ? formatDateISO(addDays(weekStart, dow - 1)) : null;
  };

  // The Memorial takes ONE meeting, chosen by the KIND OF DAY it falls on —
  // the same rule the server applies, word for word. It lives here because the
  // events screen enters every kind side by side, so both sides must read them
  // the same way.
  //
  // This was missing for a few hours today and it cost something real: the
  // flag rule below learned to leave the Memorial alone (correctly — it does
  // not go by the covered day), but nothing took its place, so a Memorial week
  // showed the meeting as ordinary while the server had already stopped
  // counting it.
  const weekEndISO = formatDateISO(addDays(weekStart, 6));
  const memorial =
    events.find(
      (e) =>
        e.type === 'memorial' && e.date >= weekStartISO && e.date <= weekEndISO,
    ) ?? null;
  const memorialTakes: MeetingKind | null = memorial
    ? isoDowOf(memorial.date) >= 6
      ? 'weekend'
      : 'midweek'
    : null;

  // A special meeting (R-12) — the server's rule word for word: inside the
  // week, none in a convention week; it takes a meeting only when it says so.
  const special = congress
    ? null
    : (events.find(
        (e) =>
          e.type === SPECIAL_MEETING_TYPE &&
          e.date >= weekStartISO &&
          e.date <= weekEndISO,
      ) ?? null);
  const specialTakes: MeetingKind | null =
    special?.replacesKind === 'midweek' || special?.replacesKind === 'weekend'
      ? special.replacesKind
      : null;

  const replacedBy = (kind: MeetingKind): SpecialEvent | undefined => {
    if (!version) return undefined;
    // The Memorial stands in for the meeting it takes — the home timeline and
    // the schedule already draw whatever this returns IN PLACE OF the meeting,
    // which is exactly right for it. Only the choice of WHICH meeting differs:
    // by the kind of day, not by the day it covers, so it is answered above
    // and returned here.
    if (memorialTakes === kind) return memorial ?? undefined;
    // The special meeting stands in for the meeting it names, wherever in
    // the week it falls.
    if (specialTakes === kind) return special ?? undefined;
    const dateISO = dateOf(kind);
    if (!dateISO) return undefined;
    // BY THE COVERED DAY, for both kinds alike. The weekend used to be judged
    // by whether the event touched the Saturday-Sunday pair at all, which is
    // right for the Memorial and wrong for everything else: a special talk on
    // a Saturday is an event of that Saturday, not of "the weekend in
    // general", and it cannot stand in for a Sunday meeting.
    //
    // The Memorial is deliberately NOT handled here. It replaces a meeting by
    // the KIND OF DAY it falls on, and it is becoming a section of its own —
    // see [[mycongregation]]. Until then it simply is not one of these.
    return events.find((e) => {
      if (!e.replacesMeeting && !isCongressEvent(e)) return false;
      if (e.type === 'memorial') return false;
      if (e.type === SPECIAL_MEETING_TYPE) return false;
      // A visit MOVES the midweek meeting and never takes one away — the
      // server leaves it out of this rule too. An old visit row still carrying
      // the flag took both of the week's meetings here and none there.
      if (e.type === 'circuit_overseer_visit') return false;
      const end = e.endDate ?? e.date;
      return e.date <= dateISO && end >= dateISO;
    });
  };

  // One question, one answer: "is this meeting held this week at all". Every
  // caller that skips a meeting should ask THIS rather than assemble its own
  // combination of congress + memorial + flag, which is how they drifted apart
  // in the first place.
  const isTakenAway = (kind: MeetingKind): boolean =>
    !!congress || !!replacedBy(kind);

  /** The hour on a day without a move: an event's changed hour, else the settings'. */
  const hourOn = (dateISO: string, kind: MeetingKind): string | null => {
    const changed = changedOn(events, dateISO, 'meetingTime');
    if (changed?.meetingTime) return changed.meetingTime.slice(0, 5);
    const t = kind === 'midweek' ? version?.midweekTime : version?.weekendTime;
    return t ? t.slice(0, 5) : null;
  };

  const timeOf = (kind: MeetingKind): string | null => {
    const move = moveOf(kind);
    if (move) return move.time.slice(0, 5);
    const dateISO = dateOf(kind);
    return dateISO ? hourOn(dateISO, kind) : null;
  };

  const placeOf = (kind: MeetingKind): string | null => {
    const move = moveOf(kind);
    if (move) return move.address?.trim() || version?.address?.trim() || null;
    const dateISO = dateOf(kind);
    if (!dateISO) return null;
    const changed = changedOn(events, dateISO, 'meetingAddress');
    if (changed?.meetingAddress?.trim()) return changed.meetingAddress.trim();
    return version?.address?.trim() || null;
  };

  const meetingOf = (kind: MeetingKind): WeekMeeting => {
    const date = dateOf(kind);
    const move = moveOf(kind);
    const usualDow = usualDowOf(kind);
    const replaced = replacedBy(kind);
    const notHeld: NotHeldReason | null = congress
      ? 'congress'
      : memorialTakes === kind
        ? 'memorial'
        : replaced
          ? 'replaced'
          : null;
    return {
      kind,
      date,
      time: timeOf(kind),
      place: placeOf(kind),
      held: !!date && notHeld === null,
      notHeld,
      by: congress ?? replaced ?? null,
      moved: move
        ? {
            move,
            from: {
              date: usualDow
                ? formatDateISO(addDays(weekStart, usualDow - 1))
                : null,
              time: usualDow
                ? hourOn(formatDateISO(addDays(weekStart, usualDow - 1)), kind)
                : null,
            },
          }
        : null,
    };
  };

  return {
    weekStartISO,
    coVisit,
    congress,
    memorial,
    memorialTakes,
    special,
    specialTakes,
    meetingsHeld: !congress,
    moveOf,
    dowOf,
    dateOf,
    replacedBy,
    isTakenAway,
    timeOf,
    placeOf,
    meetingOf,
  };
}
