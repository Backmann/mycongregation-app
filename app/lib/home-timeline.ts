/**
 * Единая хронологическая лента главного экрана.
 *
 * Сегодня одно и то же время описано пятью блоками (мои задания, визит РН,
 * встречи, события, отсутствия) — чтобы представить свою неделю, человек читает
 * пять списков и складывает в уме. Ядро ленты сливает ТРИ из них — задания,
 * встречи и события — в один поток по времени. Личное тянет на себя, фон идёт
 * тихо. Отсутствия и визит РН пока живут отдельными блоками (вводятся слоями).
 *
 * Две зоны:
 *   • «ближайшее» — следующие 14 дней, всё вперемешку, сгруппировано по дням;
 *   • «дальше» — только мои задания до 8 недель, свёрнуто (доклад через три
 *     недели — новость; встреча через три недели — нет).
 *
 * Дедупликация здесь честнее, чем в старых блоках: пункты встречи и обязанности
 * показываются ВНУТРИ строки встречи (а не второй раз отдельным заданием);
 * конгресс, отменяющий встречу, — один раз (как отменённая встреча), а не и
 * встречей, и событием.
 */
import { takesMeetingMode } from './event-meeting';
import {
  arrangeFieldDay,
  audienceOf,
  noteForPlace,
  type FieldNote,
  type FieldPlace,
} from './field-audience';
import {
  FieldServiceMeeting,
  MeetingSettingsVersion,
  MyAssignmentItem,
  Publisher,
  SpecialEvent,
  Absence,
  MyCoVisit,
  MyCoVisitItem,
  CoVisitFieldServiceWeek,
  MeetingMove,
} from './api';
import { effectiveVersionFor } from './meeting-schedule';
import { addDays, formatDateISO, startOfWeekMonday } from './dates';
import { movedFromShown } from './field-moves';
import { isCongressEvent, weekRules } from './week-rules';
import { refineMyTasks, RefinedTask } from './my-tasks';

export type MeetingKind = 'midweek' | 'weekend' | 'field_service';

/** One nested "this part is yours" line inside a meeting row. */
export interface MyPartLine {
  section: string | null;
  /** The whole line as older screens print it (with «помощник», «с …»). */
  title: string;
  /**
   * The same part in pieces, for Home's card (26 September): the part's own
   * name, whether he only helps, and with whom. Optional — a field-service
   * line has only `title`.
   */
  label?: string;
  asAssistant?: boolean;
  partnerName?: string | null;
  /** A duty (microphone, attendant…) rather than a part of the programme. */
  isDuty?: boolean;
  /** The part's key, for the few whose name is a role and not a topic. */
  partKey?: string;
  /**
   * The topic of a part named by its role — the article of the Watchtower
   * study, the theme of a public talk. «Доверяйте Иегове» alone did not say
   * that he conducts the study.
   */
  topic?: string | null;
  /** What the workbook says the part is (lib/my-tasks partNote). */
  note?: string | null;
  /**
   * The server's `part:<id>` of this line — «Договориться о подготовке»
   * finds the pair by it (10 November 2026).
   */
  agendaId?: string;
  /**
   * Minutes from the start of the meeting to this part, as the schedule
   * sheet counts them (lib/run-order.ts) — the card writes the clock from
   * it and the meeting's own hour (28 September). Null for a duty, which
   * runs the whole meeting, and wherever the programme is not loaded.
   */
  offsetMin?: number | null;
}

/**
 * THE ORDER OF A MEETING, by part key.
 *
 * «Ваше ближайшее» listed his parts by the stored `partOrder`, and that
 * number is not the order of the meeting: a week from the workbook import
 * gives the Bible study 13 and the closing prayer 15, while the reader added
 * from the template keeps 21 — so «чтец» came after «заключительная
 * молитва». What the meeting does first is fixed; it is written here once
 * (28 September). A key not in the list falls back to its stored order,
 * after the known ones.
 */
export const PROGRAMME_SEQUENCE: readonly string[] = [
  // Midweek
  'midweek_chairman',
  'midweek_opening_prayer',
  'treasures_talk',
  'spiritual_gems',
  'bible_reading',
  'apply_yourself_1',
  'apply_yourself_2',
  'apply_yourself_3',
  'apply_yourself_4',
  'living_christians_1',
  'living_christians_2',
  'living_christians_3',
  'co_service_talk',
  'cbs_conductor',
  'cbs_reader',
  'midweek_closing_prayer',
  // Weekend
  'weekend_chairman',
  'weekend_opening_prayer',
  'public_talk_speaker',
  'watchtower_conductor',
  'watchtower_reader',
  'co_concluding_talk',
  'weekend_closing_prayer',
];

function programmeRank(it: { partKey?: string; partOrder?: number }): number {
  const i = it.partKey ? PROGRAMME_SEQUENCE.indexOf(it.partKey) : -1;
  return i >= 0 ? i : PROGRAMME_SEQUENCE.length + (it.partOrder ?? 999);
}

/**
 * His lines of one meeting in the order the meeting runs: the parts by the
 * sequence above, the duties (microphone, attendant…) after them — they run
 * the whole meeting and carry no place in it.
 */
export function byProgramme(
  a: { kind: string; partKey?: string; partOrder?: number },
  b: { kind: string; partKey?: string; partOrder?: number },
): number {
  return (
    Number(a.kind === 'duty') - Number(b.kind === 'duty') ||
    programmeRank(a) - programmeRank(b)
  );
}

/** «19:00» plus 36 minutes → «19:36». Null when the hour is not a clock. */
export function clockPlus(
  time: string | null | undefined,
  minutes: number,
): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? '');
  if (!m) return null;
  const total = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + minutes;
  const h = Math.floor(total / 60) % 24;
  return `${String(h).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** A meeting (midweek/weekend/field service) — background unless it is mine. */
export interface MeetingEntry {
  type: 'meeting';
  key: string;
  dateISO: string;
  time: string;
  kind: MeetingKind;
  address: string | null;
  conductorName: string | null;
  unassignedConductor: boolean;
  topic: string | null;
  /** Field service: the notice for everyone — «зал на ремонте…». */
  notice?: string | null;
  /**
   * Field service: called off (13 October 2026). Still listed, crossed out
   * with its reason; never the «next» card, nobody's part.
   */
  cancelled?: boolean;
  cancelReason?: string | null;
  /** Field service: moved here from that day (ISO), while it is to come — lib/field-moves.ts. */
  movedFrom?: string | null;
  /** Field service: the stand-in on a moved meeting's old day — where it went (ISO). */
  movedTo?: string | null;
  /**
   * A congregation meeting moved for one week (5 November 2026): the hour it
   * would have had — beside `movedFrom`, its usual day. On the stand-in,
   * `movedToTime` is the new hour.
   */
  movedFromTime?: string | null;
  movedToTime?: string | null;
  /**
   * The Memorial still without its hour, or held elsewhere without its
   * address (27 November 2026): «время уточняется», «место уточняется» —
   * never the hall's address in its stead.
   */
  timeLater?: boolean;
  placeLater?: boolean;
  /**
   * Field service: whose group, and whether the service overseer is coming.
   *
   * The home timeline is the THIRD place a field-service meeting is drawn —
   * after the meetings screen and the schedule — and it was the one still
   * silent about the visit. A visit shown in two places out of three reads as
   * a visit that did not save.
   */
  groupName?: string | null;
  serviceOverseerVisit?: boolean;
  /** Why this meeting is not the viewer's this time, if it is not (lib/field-audience). */
  /**
   * On a visit: the overseer and his assistant, whoever of them is not the
   * conductor already named. The group is waiting for the overseer; with the
   * assistant conducting, the row named only the assistant.
   */
  visitPeople?: { overseer: string | null; assistant: string | null };
  fieldNote?: {
    kind: NonNullable<FieldNote>['kind'];
    /** The group the note names, if it names one. */
    groupName: string;
    /**
     * `awayOnVisit`: the hour of the person's own visit that day, so the row
     * can say «у вас в этот день посещение … в 11:00» and the reader can see
     * for himself whether the two clash (10 November 2026).
     */
    visitTime?: string | null;
  } | null;
  sourceUrl: string | null;
  /** When a convention/assembly cancels this meeting, the event that did it. */
  replacedBy: SpecialEvent | null;
  /**
   * The Memorial, when it is THIS row's meeting — it takes one of the two and
   * stands in its place. Set here so the row can carry the evening's own day,
   * hour and address instead of the settings', and lead where its programme
   * is read.
   */
  memorial?: SpecialEvent | null;
  /**
   * A branch visit's special meeting (R-12), when it is THIS row's meeting:
   * a meeting of its own, on its own day and hour, beside the week's two or
   * in the place of the one it stands in for.
   */
  special?: SpecialEvent | null;
  /** Monday of the row's week, for opening the schedule at it. */
  weekStartISO?: string;
  /** My parts/duties in this meeting; non-empty ⇒ the row is mine. */
  myParts: MyPartLine[];
  /**
   * I have a part here and an away-period of mine covers the day — one no
   * talk elsewhere explains (22 October 2026). Said on the row itself: until
   * now only the top card warned, and only when it was the next thing.
   */
  awayConflict?: Absence | null;
  /**
   * What the meeting is about, as the Programme feed names it (26
   * September): the weekend by its public talk and speaker, the weekday by
   * its first talk. Null when the programme is not published or not loaded.
   */
  title?: string | null;
  speaker?: string | null;
  /** The speaker is the signed-in person. */
  speakerIsMine?: boolean;
  /** The part the title comes from, and whether it is the person's own. */
  titlePartKey?: string | null;
  titleIsMine?: boolean;
  /** The public talk is a special talk: its theme is the title. */
  specialTalk?: boolean;
  /**
   * What else the meeting holds, as an announcement (27 September, Lionel):
   * on a weekday the second part and every part of «Христианская жизнь»,
   * those added by hand included; at the weekend the Watchtower article.
   * The person's own part is lit inside it rather than said again below.
   */
  agenda?: AgendaLine[];
  /**
   * An event held AS this meeting — a special talk, a branch visit — on the
   * same day and at the same hour. Drawn inside the meeting's row: shown
   * beside it, the special talk repeated the theme and the hall.
   */
  occasion?: SpecialEvent | null;
  /**
   * The occasion changes the meeting (27 September): the hour and the place
   * above are already the changed ones; this is what else changes, in words.
   */
  meetingChanged?: boolean;
  meetingChangeNote?: string | null;
  /**
   * Held at the congregation's own hall — the address in the settings. Home
   * says the address only when it is somewhere else: the same «Bunsenstr. 46»
   * four times in two weeks was the biggest line of every card and told
   * nobody anything.
   */
  atHall?: boolean;
  /**
   * Field service: how the signed-in person takes part, if at all — conducts
   * it, or goes to the visit as the overseer or his assistant.
   */
  myRole?: 'conduct' | 'overseer' | 'assistant' | null;
  /**
   * Field service on a visit day: the meetings of that day this person does
   * not go to, folded into one line under the visit (26 September). Home is
   * what is the person's own; the feed still lists them all.
   */
  folded?: { kind: 'groupOnVisit'; count: number } | null;
  /**
   * The signed-in person's own assignments drawn in this row, by their
   * agenda id — the parts and duties, the cleaning after it, the field
   * service he conducts — so «изменено» finds its row (lib/home-changes.ts).
   */
  agendaIds?: string[];
  /** My service group cleans the hall after this meeting. */
  weeklyCleaning: boolean;
  /** A combined field-service meeting for the whole congregation. */
  isGeneral: boolean;
}

/** One line of a meeting's announcement. */
export interface AgendaLine {
  partKey: string;
  /** The part's number in the programme, if it has one. */
  n: number | null;
  text: string;
  /**
   * The part's own name when `text` is what it is about instead (the gems'
   * question, the study's source) — said before it where only the person's
   * own lines are shown (9 November 2026).
   */
  label?: string | null;
  mine: boolean;
  /**
   * The first line of «Христианская жизнь» carries the section's name, as
   * the programme heads it (28 September).
   */
  opensSection?: 'christian_life' | null;
}

/** What a meeting is about, as the caller reads it from the programme. */
export interface MeetingAbout {
  title: string | null;
  speaker: string | null;
  speakerIsMine?: boolean;
  /** The part the title is taken from (the first talk, the public talk). */
  titlePartKey?: string | null;
  titleIsMine?: boolean;
  specialTalk?: boolean;
  agenda?: AgendaLine[];
  /** Minutes from the start to each part, by part key (see offsetMin). */
  partStarts?: Record<string, number>;
}

/** A special event shown as background (never one that replaced a meeting). */
/**
 * The body's own meeting, for the elders it concerns.
 *
 * Only once the agenda is APPROVED: before that it is still being put
 * together, and a date that may still move has no business taking room on
 * anybody's home screen. Only the day, the hour and the place travel here —
 * the questions live behind the sign-in, as they do in every notification.
 */
export interface EldersMeetingEntry {
  type: 'elders_meeting';
  key: string;
  dateISO: string;
  time: string | null;
  place: string | null;
}

export interface EventEntry {
  type: 'event';
  key: string;
  dateISO: string;
  event: SpecialEvent;
}

/** A personal assignment that is NOT a meeting part (cleaning, cart, …). */
export interface TaskEntry {
  type: 'task';
  key: string;
  dateISO: string;
  task: RefinedTask;
  /**
   * A service overseer's visit to another group: the congregation's other
   * field-service meetings of that day — his own group's, the combined one —
   * so that a row beyond the two weeks still says what else happens then
   * (10 November 2026: «они тоже должны внятно и чётко отображаться»).
   */
  alsoThatDay?: AlsoThatDay[];
  /**
   * Pioneer school (19 November 2026): every day this person serves at the
   * same school, and whether this row is the first of them — said in full
   * there, in one line on his other days.
   */
  schoolDays?: string[];
  schoolFirst?: boolean;
  /**
   * The school he is invited to on the day of this assignment of his
   * (19 November 2026): the row says so — a fact, nothing to press.
   */
  awayConflict?: Absence | null;
}

/** One field-service meeting of a visit day, for the visit's row. */
export interface AlsoThatDay {
  time: string;
  audience: 'group' | 'general' | 'open';
  /** The group's name, for `group`. */
  groupName: string;
  /** The person's own group. */
  own: boolean;
}

/**
 * A talk given in another congregation. The trip, the absence it causes and
 * the home meeting being missed are ONE fact, so they are one row: the absence
 * is folded in here and the home congregation's meeting that day is dropped.
 */
export interface OutgoingTalkEntry {
  type: 'outgoing_talk';
  key: string;
  dateISO: string;
  /** The first talk of the day — what the time and the sort go by. */
  task: RefinedTask;
  /**
   * Every talk elsewhere that day, by the hour (22 October 2026): two talks on
   * one Sunday are one day away from home, not two rows — Home showed the
   * first and left the second out of «Ваше ближайшее» altogether.
   */
  talks: RefinedTask[];
  /** The away-period this trip explains, if one covers the day. */
  absence: Absence | null;
  /** Every away-period covering the day — none of them is news on it. */
  absences: Absence[];
}

/** «Тебя нет» — an away-period of the signed-in person, quiet context. */
export interface AbsenceEntry {
  type: 'absence';
  key: string;
  dateISO: string;
  absence: Absence;
}

/**
 * The circuit-overseer visit — a whole special week, shown as a distinctive
 * banner at its first day in the window rather than a generic event row.
 */
export interface VisitEntry {
  type: 'visit';
  key: string;
  dateISO: string;
  event: SpecialEvent;
}

/** One of my own items during a CO visit (hospitality, service with the CO…). */
export interface CoVisitItemEntry {
  type: 'co_visit';
  key: string;
  dateISO: string;
  item: MyCoVisitItem;
}

export type TimelineEntry =
  | MeetingEntry
  | EventEntry
  | TaskEntry
  | AbsenceEntry
  | VisitEntry
  | CoVisitItemEntry
  | EldersMeetingEntry
  | OutgoingTalkEntry;

export interface DayGroup {
  dateISO: string;
  entries: TimelineEntry[];
}

export interface Timeline {
  /** Next `nearDays` days, everything mixed, grouped by day. */
  near: DayGroup[];
  /**
   * Everything of MINE beyond that window, grouped by day exactly the same
   * way — same rows, same detail. There is no upper cut: a talk arranged
   * months ahead is precisely what this zone exists to show.
   */
  far: DayGroup[];
}

export interface BuildTimelineInput {
  versions: MeetingSettingsVersion[];
  fieldServiceMeetings: FieldServiceMeeting[];
  publishersById: Map<string, Publisher>;
  /** Service-group names, so a visit can say whose group it is. */
  groupNameById?: Map<string, string>;
  /**
   * The signed-in person's service group and card. On a day the service
   * overseer visits their group they go to the visit only, and other groups'
   * meetings are not theirs to read (lib/field-audience.ts).
   */
  myServiceGroupId?: string | null;
  myPublisherId?: string | null;
  events: SpecialEvent[];
  /** One-week meeting moves — required, like the events (lib/week-rules.ts). */
  moves: MeetingMove[];
  /** Approved meetings of the body; empty for anybody who is not an elder. */
  eldersMeetings?: {
    id: string;
    date: string;
    startTime: string | null;
    placeText: string | null;
    approvedAt: string | null;
  }[];
  /** The signed-in person's own away-periods. */
  absences: Absence[];
  /** The signed-in person's own CO-visit items (and their visits). */
  coVisits?: MyCoVisit[];
  /** Field-service meetings planned inside a visit — background, for everyone. */
  coFieldService?: CoVisitFieldServiceWeek[];
  myItems: MyAssignmentItem[];
  todayISO: string;
  /** Text for a field-service meeting the signed-in person conducts. */
  youConductLabel: string;
  /**
   * Text for a service overseer's visit the person goes to without
   * conducting it — as the overseer (his assistant conducts) or as the
   * assistant. Without it the visit was not marked as theirs at all.
   */
  youVisitLabels?: { overseer: string; assistant: string };
  /**
   * Resolves one of my meeting parts/duties to its display title and section
   * heading. Supplied by the caller (which has i18n) so this builder stays
   * free of translation concerns.
   */
  resolvePart: (item: MyAssignmentItem) => MyPartLine;
  /**
   * What each meeting is about, keyed `${weekMonday}|${midweek|weekend}` —
   * built by the caller from the published programme (it has the
   * translations the builder does not).
   */
  meetingTitles?: Map<string, MeetingAbout>;
  nearDays?: number;
}

/** Meeting/duty tasks are shown inside their meeting row, not as own rows. */
const NESTED_IN_MEETING = new Set<MyAssignmentItem['kind']>([
  'meeting',
  'duty',
]);
/** A field-service day I conduct is shown inside its field-service row. */
const OWN_ROW_TASK_KINDS = new Set<MyAssignmentItem['kind']>([
  'cleaning',
  'cart',
  'outgoing_talk',
  'co_lunch',
  'guest_lunch',
  // The annual meeting with the pioneers — invited, or conducting it.
  'pioneer_meeting',
  // A day he serves at the pioneer school (19 November 2026).
  'pioneer_school',
  // A field-service meeting speaks inside its own background row — but that
  // row exists only for the three weeks the home screen loads. Beyond them a
  // meeting the person is recorded in fell between two rules: no background
  // row to speak inside, and no right to a row of its own. A visit planned for
  // September was invisible while its data was perfectly correct, which is
  // what made it look, four times over, like a saving fault.
  //
  // Within those three weeks the background row still speaks it, and the guard
  // below keeps the same meeting from being stated twice.
  'field_service',
]);

/**
 * Placement date for windowing/grouping. A week-scoped task (weekOnly) belongs
 * to its whole week: if that week is current, it sits under "today" so a still-
 * relevant weekly chore is not pushed before the visible window; a future week
 * sits under its Monday.
 */
export function placementDate(r: RefinedTask, todayISO: string): string {
  return r.weekOnly && r.dateISO < todayISO ? todayISO : r.dateISO;
}

/** Does a special event's date range touch a given day? */
function eventCoversDay(e: SpecialEvent, dayISO: string): boolean {
  const end = e.endDate ?? e.date;
  return e.date <= dayISO && dayISO <= end;
}

/**
 * Where a task sits in the stream. The weekly cleaning is the exception: once
 * the group has picked a day and time it belongs on THAT day, not on the
 * Monday of its week, which read as "Monday is the cleaning day". Exported so
 * the collapsed «Дальше» zone groups items by exactly the same date.
 */
export function taskPlacementDate(r: RefinedTask, todayISO: string): string {
  // Any cleaning with a chosen day — not only «thorough»: its hour was taken
  // from the chosen day while it sat on the Monday (review, 18 November 2026).
  return r.item.kind === 'cleaning' &&
    r.item.thoroughPlannedAt
    ? // The server sends an instant (UTC); the day is the one on this
      // clock — cut from the string, a cleaning planned for 00:30 fell on
      // the day before.
      formatDateISO(new Date(r.item.thoroughPlannedAt))
    : placementDate(r, todayISO);
}

export function buildTimeline(input: BuildTimelineInput): Timeline {
  const {
    versions,
    fieldServiceMeetings,
    publishersById,
    groupNameById,
    myServiceGroupId = null,
    myPublisherId = null,
    events,
    moves,
    eldersMeetings = [],
    absences = [],
    coVisits = [],
    coFieldService = [],
    myItems,
    todayISO,
    youConductLabel,
    youVisitLabels,
    resolvePart,
    meetingTitles,
    nearDays = 14,
  } = input;

  const nearEndISO = formatDateISO(
    addDays(new Date(`${todayISO}T00:00:00`), nearDays),
  );

  const inNear = (iso: string) => iso >= todayISO && iso <= nearEndISO;

  // The Mondays whose weeks the near window touches — meeting settings and
  // field-service meetings are keyed by week start.
  const weekMondays: string[] = [];
  {
    let cursor = startOfWeekMonday(new Date(`${todayISO}T00:00:00`));
    const guard = nearDays / 7 + 2;
    for (let i = 0; i < guard; i++) {
      const iso = formatDateISO(cursor);
      weekMondays.push(iso);
      if (iso > nearEndISO) break;
      cursor = addDays(cursor, 7);
    }
  }

  const entries: TimelineEntry[] = [];
  const farEntries: TimelineEntry[] = [];
  /** Field-service meetings already drawn as background rows. */
  const spokenFieldService = new Set<string>();
  /**
   * Background (meetings, events) only ever belongs to the near window. My own
   * items go wherever their date falls — near if inside the window, otherwise
   * into the far zone, which has no far edge.
   */
  const pushMine = (en: TimelineEntry) => {
    if (en.dateISO < todayISO) return;
    (en.dateISO <= nearEndISO ? entries : farEntries).push(en);
  };
  // Events already shown as a meeting's replacement are not repeated as their
  // own background row.
  const replacedEventIds = new Set<string>();

  // ---- My own items, resolved up front: the meetings loop needs to know
  // which days I am away giving a talk and which weeks my group cleans ----
  // Cleaning AFTER the meetings has nothing to follow in a convention week.
  // The weekly and the general cleaning stay (Lionel, 25 August 2026 — they
  // were dropped with it). Field service (cart) stays too.
  const droppedByCongress = (r: RefinedTask): boolean => {
    if (r.item.kind !== 'cleaning' || r.item.label !== 'after_meeting') {
      return false;
    }
    const monISO = formatDateISO(
      startOfWeekMonday(new Date(`${placementDate(r, todayISO)}T00:00:00`)),
    );
    const v = effectiveVersionFor(versions, monISO);
    return !!weekRules({ weekStartISO: monISO, version: v, events, moves }).congress;
  };
  // Events go in so a visit week places a part on the day the meeting was
  // actually moved to, rather than on the weekday the settings name.
  // A part of a meeting that is not held stays out of Home, as before; «Мои
  // назначения» shows it muted with the reason.
  // A lunch of the circuit overseer's visit comes twice: as an item of
  // /me/assignments (`co_lunch`, agenda id `co_visit:<id>`) and as the
  // person's own visit item. The visit item says more (the visit, the place,
  // the hour), so it is the one shown; «Изменено» finds it by the same id
  // (lib/home-changes.ts). Two rows «Ланч-бокс» on one day (review, 19
  // November 2026).
  const visitItemIds = new Set(
    coVisits.flatMap((v) => v.items).map((it) => `co_visit:${it.id}`),
  );
  const refined = refineMyTasks(myItems, versions, todayISO, events, moves).filter(
    (r) =>
      !droppedByCongress(r) &&
      r.notHeldBy === undefined &&
      !(r.item.kind === 'co_lunch' && !!r.item.agendaId && visitItemIds.has(r.item.agendaId)),
  );

  const taskPlacement = (r: RefinedTask): string =>
    taskPlacementDate(r, todayISO);

  const outgoingTalkDates = new Set(
    refined
      .filter((r) => r.item.kind === 'outgoing_talk')
      .map((r) => taskPlacement(r)),
  );
  // Weeks where my group cleans after the meetings — shown inside the meeting
  // rows rather than as a day of its own.
  const cleanAfterMeetingWeeks = new Set(
    refined
      .filter(
        (r) => r.item.kind === 'cleaning' && r.item.label === 'after_meeting',
      )
      .map(
        (r) =>
          r.item.weekStartDate ??
          formatDateISO(
            startOfWeekMonday(new Date(`${taskPlacement(r)}T00:00:00`)),
          ),
      ),
  );
  // The same cleanings by their agenda id — «изменено» on the meeting rows.
  const cleanAfterMeetingAgendaIds = new Map<string, string[]>();
  for (const r of refined) {
    if (r.item.kind !== 'cleaning' || r.item.label !== 'after_meeting') continue;
    if (!r.item.agendaId) continue;
    const wk =
      r.item.weekStartDate ??
      formatDateISO(startOfWeekMonday(new Date(`${taskPlacement(r)}T00:00:00`)));
    cleanAfterMeetingAgendaIds.set(wk, [
      ...(cleanAfterMeetingAgendaIds.get(wk) ?? []),
      r.item.agendaId,
    ]);
  }

  // ---- Regular meetings (midweek / weekend), per the week's rules ----
  // Weeks with a convention hold no congregation meetings at all — the rules
  // module is the single authority, shared with the schedule screen.
  for (const weekISO of weekMondays) {
    const v = effectiveVersionFor(versions, weekISO);
    const rules = weekRules({ weekStartISO: weekISO, version: v, events, moves });
    if (rules.congress) continue;
    if (!v) continue;
    for (const kind of ['midweek', 'weekend'] as const) {
      const dow = rules.dowOf(kind);
      if (!dow) continue;
      const settingsDateISO = rules.dateOf(kind);
      if (!settingsDateISO) continue;
      // The Memorial takes this meeting and is held on ITS OWN day, which the
      // settings know nothing about: the evening is fixed by the calendar, the
      // meeting by the congregation. Mixing the two put the Memorial's hour
      // and address on the weekday of a meeting that is not taking place.
      const memorial = rules.memorialTakes === kind ? rules.memorial : null;
      const dateISO = memorial ? memorial.date : settingsDateISO;
      // The hour and place the rules give: an event «with changes» may set
      // another hour or address for that day — and next, a meeting moved for
      // one week will (4 November 2026).
      const time = memorial ? (memorial.time ?? '') : (rules.timeOf(kind) ?? '');
      // Elsewhere with no address yet: no place at all, «место уточняется».
      const placeLater = !!memorial && !memorial.address?.trim() && !!memorial.elsewhere;
      const place = memorial
        ? (memorial.address?.trim() || (placeLater ? null : v.address))
        : (rules.placeOf(kind) ?? v.address);
      // Moved for this one week: the old day keeps a crossed-out line that
      // says where the meeting went — whoever looks at Wednesday must not
      // read an empty evening as «no meeting» (5 November 2026). Never the
      // «next» card, nobody's part: the stand-in of a moved field meeting.
      const moved = memorial ? null : rules.meetingOf(kind).moved;
      if (moved?.from.date && moved.from.date !== dateISO && inNear(moved.from.date)) {
        entries.push({
          type: 'meeting',
          key: `${kind}-${moved.from.date}-moved`,
          dateISO: moved.from.date,
          time: moved.from.time ?? '',
          kind,
          address: null,
          atHall: true,
          title: null,
          speaker: null,
          speakerIsMine: false,
          titlePartKey: null,
          titleIsMine: false,
          specialTalk: false,
          agenda: [],
          memorial: null,
          weekStartISO: weekISO,
          conductorName: null,
          unassignedConductor: false,
          topic: null,
          sourceUrl: null,
          replacedBy: null,
          myParts: [],
          weeklyCleaning: false,
          isGeneral: false,
          cancelled: true,
          movedTo: dateISO,
          movedToTime: time || null,
        });
      }
      if (!inNear(dateISO)) continue;

      /**
       * Поездка скрывает встречу — но только ту, в которой у него ничего нет.
       *
       * Замысел был верный: показывать встречу, на которой его не будет, и
       * правда сбивало. Но правило оказалось грубее жизни. У брата в один день
       * бывает и речь у себя, и поездка в другое собрание — в программе это
       * законное сочетание, а главная показывала только выезд, и своя часть
       * пропадала с экрана целиком.
       *
       * Поэтому судим не по дню, а по тому, есть ли у него СВОЯ часть: если
       * есть, встреча остаётся, и в ленте видны оба дела.
       */
      const myEventTypeForDay =
        rules.memorialTakes === kind ? 'memorial' : kind;
      const hasMyPartHere = myItems.some(
        (it) =>
          (it.kind === 'meeting' || it.kind === 'duty') &&
          it.weekStartDate === weekISO &&
          it.eventType === myEventTypeForDay,
      );
      if (outgoingTalkDates.has(dateISO) && !hasMyPartHere) continue;

      const replacedBy = rules.replacedBy(kind) ?? null;
      if (replacedBy) replacedEventIds.add(replacedBy.id);

      // On a Memorial week MY part is a part of the Memorial: gathering by
      // midweek/weekend only left the brother saying a prayer, and the brother
      // on the parking, with nothing on the home screen at all.
      const myEventType = memorial ? 'memorial' : kind;
      const about = memorial ? null : meetingTitles?.get(`${weekISO}|${kind}`);
      // A meeting another event replaces is not held: a part still standing
      // on it is not his to prepare, and must not make the row his — it
      // reached «Ваше ближайшее» (review, 18 November 2026). «Нужно
      // сделать» says such a leftover where it can be fixed.
      const myParts: MyPartLine[] = myItems
        .filter(
          (it) =>
            !(replacedBy && !memorial) &&
            (it.kind === 'meeting' || it.kind === 'duty') &&
            it.weekStartDate === weekISO &&
            it.eventType === myEventType,
        )
        // In the order the meeting runs, duties last (20 and 28 September).
        .sort(byProgramme)
        .map((it) => ({
          ...resolvePart(it),
          agendaId: it.agendaId,
          isDuty: it.kind === 'duty',
          offsetMin:
            it.kind === 'duty' || !it.partKey
              ? null
              : (about?.partStarts?.[it.partKey] ?? null),
        }));

      entries.push({
        type: 'meeting',
        key: `${kind}-${dateISO}`,
        dateISO,
        time,
        kind,
        address: place,
        atHall: !placeLater && (!place || place.trim() === (v.address ?? '').trim()),
        timeLater: !!memorial && !memorial.time,
        placeLater,
        title: about?.title ?? null,
        speaker: about?.speaker ?? null,
        speakerIsMine: !!about?.speakerIsMine,
        titlePartKey: about?.titlePartKey ?? null,
        titleIsMine: !!about?.titleIsMine,
        specialTalk: !!about?.specialTalk,
        agenda: about?.agenda ?? [],
        memorial,
        weekStartISO: weekISO,
        conductorName: null,
        unassignedConductor: false,
        topic: null,
        sourceUrl: null,
        replacedBy,
        myParts,
        weeklyCleaning: cleanAfterMeetingWeeks.has(weekISO),
        agendaIds: [
          ...myItems
            .filter(
              (it) =>
                (it.kind === 'meeting' || it.kind === 'duty') &&
                it.weekStartDate === weekISO &&
                it.eventType === myEventType,
            )
            .map((it) => it.agendaId),
          ...(cleanAfterMeetingAgendaIds.get(weekISO) ?? []),
        ].filter((x): x is string => !!x),
        isGeneral: false,
        movedFrom: moved?.from.date ?? null,
        movedFromTime: moved?.from.time ?? null,
      });
    }

    // A branch visit's special meeting (R-12): its own row, at its own day
    // and hour — the person's lines of it under it, as at any meeting.
    const sp = rules.special;
    if (sp && inNear(sp.date)) {
      const mineHere = myItems.filter(
        (it) =>
          (it.kind === 'meeting' || it.kind === 'duty') &&
          it.weekStartDate === weekISO &&
          it.eventType === 'special',
      );
      const placeLater = !!sp.elsewhere && !sp.address?.trim();
      entries.push({
        type: 'meeting',
        key: `special-${sp.date}`,
        dateISO: sp.date,
        time: sp.time ?? '',
        // Its colour and words are its own; the kind only where it stands in.
        kind: rules.specialTakes ?? (new Date(`${sp.date}T00:00:00`).getDay() % 6 === 0 ? 'weekend' : 'midweek'),
        address: sp.elsewhere ? (sp.address?.trim() || null) : v.address,
        atHall: !sp.elsewhere,
        timeLater: !sp.time,
        placeLater,
        title: null,
        speaker: null,
        speakerIsMine: false,
        titlePartKey: null,
        titleIsMine: false,
        specialTalk: false,
        agenda: [],
        memorial: null,
        special: sp,
        weekStartISO: weekISO,
        conductorName: null,
        unassignedConductor: false,
        topic: null,
        sourceUrl: null,
        replacedBy: null,
        myParts: [...mineHere].sort(byProgramme).map((it) => ({
          ...resolvePart(it),
          agendaId: it.agendaId,
          isDuty: it.kind === 'duty',
          offsetMin: null,
        })),
        // The week's group cleans after it too, unless it was switched off
        // (R-12) — said on its row, as after any meeting.
        weeklyCleaning: cleanAfterMeetingWeeks.has(weekISO) && sp.cleaningAfter !== false,
        agendaIds: mineHere.map((it) => it.agendaId).filter((x): x is string => !!x),
        isGeneral: false,
      });
    }
  }

  // ---- Field-service meetings ----
  // Who each meeting is for, per day — the same rule as the Programme feed.
  // Other groups' own meetings and visits are left out: Home is what is
  // mine, and the feed still lists them under «ещё N встреч».
  const fieldPlaces = new Map<string, FieldPlace>();
  const hiddenField = new Set<string>();
  {
    const byDay = new Map<string, FieldServiceMeeting[]>();
    for (const m of fieldServiceMeetings) {
      const k = `${m.weekStartDate}|${m.dayOfWeek}`;
      byDay.set(k, [...(byDay.get(k) ?? []), m]);
    }
    for (const day of byDay.values()) {
      const a = arrangeFieldDay(day, myServiceGroupId, myPublisherId);
      for (const p of a.shown) fieldPlaces.set(p.meeting.id, p);
      for (const p of a.others) hiddenField.add(p.meeting.id);
    }
  }
  /**
   * The other field-service meetings of a day that are for this person on an
   * ordinary day — his group's own, the combined one, an open one — not
   * called off and not moved away. Said under a visit he goes to elsewhere.
   */
  const alsoOn = (dateISO: string): AlsoThatDay[] =>
    [...fieldPlaces.values()]
      .filter(
        (p) =>
          formatDateISO(
            addDays(
              new Date(`${p.meeting.weekStartDate}T00:00:00`),
              p.meeting.dayOfWeek - 1,
            ),
          ) === dateISO &&
          p.audience !== 'visit' &&
          !p.mine &&
          !p.meeting.cancelledAt &&
          !p.meeting.movedTo,
      )
      .sort((a, b) => a.meeting.startTime.localeCompare(b.meeting.startTime))
      .map((p) => ({
        time: p.meeting.startTime,
        audience: p.audience as AlsoThatDay['audience'],
        groupName: p.meeting.serviceGroupId
          ? (groupNameById?.get(p.meeting.serviceGroupId) ?? '')
          : '',
        own: p.own,
      }));

  for (const m of fieldServiceMeetings) {
    if (hiddenField.has(m.id)) continue;
    const dateISO = formatDateISO(
      addDays(new Date(`${m.weekStartDate}T00:00:00`), m.dayOfWeek - 1),
    );
    if (!inNear(dateISO)) continue;
    const conductor = m.conductorPublisherId
      ? publishersById.get(m.conductorPublisherId) ?? null
      : null;
    const off = !!m.cancelledAt;
    // Remembered so the personal loop below does not repeat what this row
    // already says. A cancelled row says nothing of the reader's part.
    if (!off) spokenFieldService.add(`${m.weekStartDate}|${m.dayOfWeek}`);
    const iConduct =
      !off &&
      ((!!myPublisherId && m.conductorPublisherId === myPublisherId) ||
      myItems.some(
        (it) =>
          it.kind === 'field_service' &&
          !it.serviceOverseerVisit &&
          it.weekStartDate === m.weekStartDate &&
          it.dayOfWeek === m.dayOfWeek &&
          (!it.time || it.time === m.startTime),
      ));
    const onVisitAs =
      off || iConduct || !m.serviceOverseerVisit || !myPublisherId
        ? null
        : m.serviceOverseerAssistantId === myPublisherId
          ? 'assistant'
          : m.serviceOverseerPublisherId === myPublisherId
            ? 'overseer'
            : null;
    const myFieldLine = iConduct
      ? youConductLabel
      : onVisitAs && youVisitLabels
        ? youVisitLabels[onVisitAs]
        : null;
    entries.push({
      type: 'meeting',
      key: m.movedTo ? `fs-${m.id}-moved` : `fs-${m.id}`,
      dateISO,
      time: m.startTime,
      kind: 'field_service',
      address: m.address,
      conductorName: conductor ? conductor.displayName : null,
      // «Встреча по группам» is each group on its own: nobody conducts it
      // as a whole, so no conductor there is not a gap to announce.
      unassignedConductor: !off && !conductor && audienceOf(m) !== 'open',
      topic: m.topic,
      notice: m.notice ?? null,
      cancelled: off,
      cancelReason: m.cancelReason ?? null,
      movedTo: m.movedTo ?? null,
      movedFrom: movedFromShown(m, todayISO),
      sourceUrl: m.sourceUrl,
      replacedBy: null,
      groupName: m.serviceGroupId
        ? (groupNameById?.get(m.serviceGroupId) ?? null)
        : null,
      serviceOverseerVisit: !!m.serviceOverseerVisit,
      weekStartISO: m.weekStartDate,
      myRole: iConduct ? 'conduct' : onVisitAs,
      // The server's agenda names a field-service meeting by its own id; the
      // old day's stand-in of a moved one is not where it happens.
      agendaIds:
        (iConduct || onVisitAs) && !m.movedTo ? [`field_service:${m.id}`] : [],
      visitPeople: m.serviceOverseerVisit
        ? {
            overseer:
              m.serviceOverseerPublisherId &&
              m.serviceOverseerPublisherId !== m.conductorPublisherId
                ? (publishersById.get(m.serviceOverseerPublisherId)
                    ?.displayName ?? null)
                : null,
            assistant:
              m.serviceOverseerAssistantId &&
              m.serviceOverseerAssistantId !== m.conductorPublisherId
                ? (publishersById.get(m.serviceOverseerAssistantId)
                    ?.displayName ?? null)
                : null,
          }
        : undefined,
      fieldNote: (() => {
        const place = fieldPlaces.get(m.id);
        const n = place ? noteForPlace(place, myServiceGroupId) : null;
        if (!n) return null;
        return {
          kind: n.kind,
          groupName:
            n.kind === 'notForYourGroup'
              ? ''
              : (groupNameById?.get(n.groupId) ?? ''),
          visitTime:
            n.kind === 'awayOnVisit'
              ? (fieldServiceMeetings.find(
                  (v) =>
                    v.weekStartDate === m.weekStartDate &&
                    v.dayOfWeek === m.dayOfWeek &&
                    v.serviceOverseerVisit &&
                    v.serviceGroupId === n.groupId &&
                    !v.cancelledAt,
                )?.startTime ?? null)
              : null,
        };
      })(),
      myParts: myFieldLine ? [{ section: null, title: myFieldLine }] : [],
      weeklyCleaning: false,
      isGeneral: !!m.isGeneral,
    });
  }

  // ---- Field-service meetings planned inside a circuit-overseer visit ----
  // During a visit that week's field service is planned in the visit
  // schedule, not the regular section, so without these the week looked
  // empty. They are ordinary background rows like any other field service.
  // One that is also MY own item is left to the personal row below, so the
  // same meeting is never stated twice.
  const myCoVisitItemIds = new Set(
    coVisits.flatMap((v) => v.items).map((it) => it.id),
  );
  for (const week of coFieldService) {
    for (const m of week.meetings) {
      if (myCoVisitItemIds.has(m.id)) continue;
      if (!inNear(m.itemDate)) continue;
      entries.push({
        type: 'meeting',
        key: `covfs-${m.id}`,
        dateISO: m.itemDate,
        time: m.startTime ?? '',
        kind: 'field_service',
        address: m.place,
        // A visit item names the brother going out WITH the overseer, not a
        // conductor. Saying «Ведущий: …» there stated something untrue, and
        // «не назначен» would be just as wrong — so the line is left off.
        conductorName: null,
        unassignedConductor: false,
        topic: null,
        sourceUrl: null,
        replacedBy: null,
        myParts: [],
        weeklyCleaning: false,
        isGeneral: false,
      });
    }
  }

  // ---- Background events (not the ones that replaced a meeting) ----
  // The body's own meeting, and only once its agenda is settled.
  for (const m of eldersMeetings) {
    if (!m.approvedAt) continue;
    if (m.date < todayISO) continue;
    entries.push({
      type: 'elders_meeting',
      key: `em-${m.id}`,
      dateISO: m.date,
      time: m.startTime,
      place: m.placeText,
    });
  }

  // An event held as one of the meetings — the same day, the same hour, or a
  // special talk with no hour of its own on a day with a meeting — goes into
  // that meeting's row. At another hour or place it is something else, and
  // keeps its own row.
  const heldAsMeeting = (e: SpecialEvent): MeetingEntry | null => {
    if (e.type === 'circuit_overseer_visit' || e.type === 'memorial' || isCongressEvent(e)) return null;
    if (e.replacesMeeting) return null;
    if (e.endDate && e.endDate !== e.date) return null;
    return (
      (entries.find(
        (en): en is MeetingEntry =>
          en.type === 'meeting' &&
          en.kind !== 'field_service' &&
          !en.replacedBy &&
          !en.memorial &&
          !en.special &&
          en.dateISO === e.date &&
          (e.time ? e.time === en.time : e.type === 'special_talk'),
      ) as MeetingEntry | undefined) ?? null
    );
  };

  for (const e of events) {
    if (replacedEventIds.has(e.id)) continue;
    // A visit's special meeting has its own meeting row (above).
    if (e.type === 'special_meeting') continue;
    // An event that CHANGES the meeting of its day — a branch
    // representative's visit, most often — belongs in that meeting's row
    // whatever its own hour: the row shows the meeting at its new hour and
    // place, and says that it goes ahead differently.
    if (e.meetingMode === 'changed' && takesMeetingMode(e.type)) {
      const hosts = entries.filter(
        (en): en is MeetingEntry =>
          en.type === 'meeting' &&
          en.kind !== 'field_service' &&
          !en.replacedBy &&
          !en.memorial &&
          !en.special &&
          eventCoversDay(e, en.dateISO),
      );
      for (const h of hosts) {
        h.occasion = e;
        h.meetingChanged = true;
        h.meetingChangeNote = e.meetingNote?.trim() || null;
        if (e.meetingTime) h.time = e.meetingTime;
        if (e.meetingAddress?.trim()) {
          h.address = e.meetingAddress.trim();
          h.atHall = false;
        }
      }
      if (hosts.length > 0) continue;
    }
    const host = heldAsMeeting(e);
    if (host) {
      host.occasion = e;
      continue;
    }
    // Place the event on the first day of its range that falls in the window.
    let placed: string | null = null;
    for (let i = 0; i <= nearDays; i++) {
      const dayISO = formatDateISO(
        addDays(new Date(`${todayISO}T00:00:00`), i),
      );
      if (eventCoversDay(e, dayISO)) {
        placed = dayISO;
        break;
      }
    }
    if (!placed) continue;
    // A circuit-overseer visit and a convention are whole special WEEKS, not
    // points in time: each gets a banner carrying its full range, placed on
    // the first day of the range. A convention used to be folded into the
    // weekend meeting's slot, which collapsed Fri–Sun onto the Sunday.
    if (e.type === 'circuit_overseer_visit' || isCongressEvent(e)) {
      entries.push({ type: 'visit', key: `visit-${e.id}`, dateISO: placed, event: e });
    } else {
      entries.push({ type: 'event', key: `ev-${e.id}`, dateISO: placed, event: e });
    }
  }

  // ---- My own non-meeting tasks (cleaning, cart, outgoing talk, co-lunch) ----
  const cleaningSpokenWeeks = new Set(
    entries
      .filter((en): en is MeetingEntry => en.type === 'meeting' && en.weeklyCleaning)
      .map((en) => en.weekStartISO ?? ''),
  );
  const consumedAbsenceIds = new Set<string>();
  const talkDays = new Map<string, OutgoingTalkEntry>();
  for (const r of refined) {
    if (!OWN_ROW_TASK_KINDS.has(r.item.kind)) continue;
    // Said already by the meeting's own row — one thing, one line.
    if (
      r.item.kind === 'field_service' &&
      spokenFieldService.has(`${r.item.weekStartDate}|${r.item.dayOfWeek}`)
    ) {
      continue;
    }
    // The cleaning done after the meetings is spoken inside the meeting rows
    // — where there are such rows. Beyond the two weeks there are none, and
    // the week's cleaning was simply lost: «ещё 2» on a list of five.
    if (r.item.kind === 'cleaning' && r.item.label === 'after_meeting') {
      const week =
        r.item.weekStartDate ??
        formatDateISO(startOfWeekMonday(new Date(`${taskPlacement(r)}T00:00:00`)));
      if (cleaningSpokenWeeks.has(week)) continue;
    }
    const dateISO = taskPlacement(r);

    if (r.item.kind === 'outgoing_talk') {
      // Fold in the away-periods this trip explains, so the day carries one
      // row instead of «тебя нет» plus a talk plus a meeting he will not
      // attend. ALL of them: each talk may have written its own, and the one
      // left over used to stand as a second row — and made Home warn that he
      // was away on the day of his own talk (22 October 2026).
      const covering = absences.filter(
        (a) => a.startDate <= dateISO && (a.endDate ?? a.startDate) >= dateISO,
      );
      // Folded in: what the trips wrote, or else a day the person marked for
      // this one day by hand. A longer away-period of his own («24–25») is a
      // fact of its own and keeps its row.
      const madeByTrips = covering.filter((a) => !!a.talkExchangeId);
      const folded = madeByTrips.length
        ? madeByTrips
        : covering.filter(
            (a) => a.startDate === dateISO && (a.endDate ?? a.startDate) === dateISO,
          );
      for (const a of folded) consumedAbsenceIds.add(a.id);
      const sameDay = talkDays.get(dateISO);
      if (sameDay) {
        sameDay.talks.push(r);
        sameDay.talks.sort((x, y) =>
          (x.item.time ?? '99:99').localeCompare(y.item.time ?? '99:99'),
        );
        sameDay.task = sameDay.talks[0];
        continue;
      }
      const entry: OutgoingTalkEntry = {
        type: 'outgoing_talk',
        key: `talk-${dateISO}`,
        dateISO,
        task: r,
        talks: [r],
        absence: folded[0] ?? covering[0] ?? null,
        absences: covering,
      };
      talkDays.set(dateISO, entry);
      pushMine(entry);
      continue;
    }

    pushMine({
      type: 'task',
      key: `task-${r.item.kind}-${dateISO}-${r.item.partKey ?? r.item.label}`,
      dateISO,
      task: r,
      ...(r.item.kind === 'field_service' && r.item.serviceOverseerVisit
        ? { alsoThatDay: alsoOn(dateISO) }
        : {}),
    });
  }

  // ---- The pioneer school's own absence: the school row says it ----
  // The school writes an absence for each day a brother serves there, so
  // pickers see him busy. On Home it read «В отъезде» while he was at the
  // school; his school row says that day (19 November 2026).
  {
    const schoolDays = new Set(
      refined.filter((r) => r.item.kind === 'pioneer_school').map((r) => r.dateISO),
    );
    for (const a of absences)
      if (a.pioneerSchoolDutyId && schoolDays.has(a.startDate)) consumedAbsenceIds.add(a.id);
  }

  // ---- The Kingdom Ministry School's absence: the school's row says it ----
  // Each invited brother is away on its days (19 November 2026); his Home
  // has the school itself, not a second «В отъезде» row for it.
  for (const a of absences) if (a.specialEventId) consumedAbsenceIds.add(a.id);

  // ---- A part of mine on a day I am away ----
  // The school's absence is spoken by its row, but a part of his on its day
  // is still a clash, and the part's row says it.
  const clashOn = (dateISO: string) =>
    absences.find(
      (a) =>
        (!consumedAbsenceIds.has(a.id) || !!a.specialEventId) &&
        a.startDate <= dateISO &&
        (a.endDate ?? a.startDate) >= dateISO,
    ) ?? null;
  for (const en of [...entries, ...farEntries]) {
    if (en.type === 'task' && !en.task.weekOnly) {
      const a = clashOn(en.dateISO);
      en.awayConflict = a?.specialEventId ? a : null;
      continue;
    }
    if (en.type !== 'meeting' || en.myParts.length === 0) continue;
    en.awayConflict = clashOn(en.dateISO);
  }

  // ---- My away-periods (quiet context, "тебя нет") ----
  /**
   * One row per away-period, however many records describe it.
   *
   * The pioneer school wrote an absence per DUTY, so a brother holding two on
   * the same evening had two records for one fact — and his home screen said
   * «Тебя нет» twice under the same date. The source now writes one; this is
   * the belt to that pair of braces, and it also covers a person who entered
   * the same days twice by hand.
   */
  const seenAway = new Set<string>();
  for (const a of absences) {
    if (consumedAbsenceIds.has(a.id)) continue; // spoken by the talk row
    const end = a.endDate ?? a.startDate;
    if (end < todayISO) continue; // already over
    const sameFact = `${a.startDate}|${end}|${a.note ?? ''}`;
    if (seenAway.has(sameFact)) continue;
    seenAway.add(sameFact);
    // An away-period already under way is pinned to today so it is not pushed
    // out of sight; a future one sits on its first day.
    const placed = a.startDate < todayISO ? todayISO : a.startDate;
    pushMine({ type: 'absence', key: `abs-${a.id}`, dateISO: placed, absence: a });
  }

  // ---- My own CO-visit items (personal, breathing) ----
  const coVisitItems: MyCoVisitItem[] = coVisits.flatMap((v) => v.items);
  for (const it of coVisitItems) {
    pushMine({
      type: 'co_visit',
      key: `cov-${it.id}`,
      dateISO: it.itemDate,
      item: it,
    });
  }

  // ---- My meeting parts beyond the two weeks ----
  // The meetings loop above only walks the weeks of the list, so a part
  // further out had no row anywhere: «Дальше» never held a single part, and
  // «Все мои назначения · ещё N» would have counted nothing. One row per
  // meeting, its lines in the same order as a near one.
  {
    const byMeeting = new Map<string, RefinedTask[]>();
    for (const r of refined) {
      if (!NESTED_IN_MEETING.has(r.item.kind)) continue;
      if (r.dateISO <= nearEndISO) continue;
      const k = `${r.item.weekStartDate ?? r.dateISO}|${r.item.eventType ?? ''}`;
      byMeeting.set(k, [...(byMeeting.get(k) ?? []), r]);
    }
    for (const [k, rs] of byMeeting) {
      const first = rs[0];
      const kind: MeetingKind =
        first.item.eventType === 'midweek' ? 'midweek' : 'weekend';
      // The Memorial further out is the Memorial, not «a weekend meeting»
      // (review, 18 November 2026): its event, found by the same rule as the
      // near weeks use (lib/week-rules.ts — type and date in the week).
      const wk = first.item.weekStartDate ?? null;
      const farSpecial =
        first.item.eventType === 'special' && wk
          ? (events.find(
              (e) =>
                e.type === 'special_meeting' &&
                e.date >= wk &&
                e.date <= formatDateISO(addDays(new Date(`${wk}T00:00:00`), 6)),
            ) ?? null)
          : null;
      const farMemorial =
        first.item.eventType === 'memorial' && wk
          ? (events.find(
              (e) =>
                e.type === 'memorial' &&
                e.date >= wk &&
                e.date <= formatDateISO(addDays(new Date(`${wk}T00:00:00`), 6)),
            ) ?? null)
          : null;
      farEntries.push({
        type: 'meeting',
        key: `far-${k}`,
        dateISO: first.dateISO,
        time: first.meetingTime ?? first.item.time ?? '',
        kind,
        address: null,
        atHall: true,
        weekStartISO: first.item.weekStartDate,
        conductorName: null,
        unassignedConductor: false,
        topic: null,
        sourceUrl: null,
        replacedBy: null,
        memorial: farMemorial,
        special: farSpecial,
        // His hour further out as near, where the week's programme is loaded
        // (eight weeks); beyond it the part has no hour (19 November 2026).
        myParts: rs
          .map((r) => r.item)
          .sort(byProgramme)
          .map((it) => ({
            ...resolvePart(it),
            agendaId: it.agendaId,
            isDuty: it.kind === 'duty',
            offsetMin:
              it.kind === 'duty' || !it.partKey || farMemorial || farSpecial
                ? null
                : (meetingTitles?.get(`${wk}|${kind}`)?.partStarts?.[it.partKey] ?? null),
          })),
        weeklyCleaning: false,
        agendaIds: rs
          .map((r) => r.item.agendaId)
          .filter((x): x is string => !!x),
        isGeneral: false,
      });
    }
  }

  // ---- The cleaning after the meetings, beyond the two weeks ----
  // Near, it is spoken inside the week's meeting rows (Р-21); further out it
  // stood alone on the Monday, read as «Monday is cleaning day» (review,
  // 18 November 2026). Where his own meeting rows of that week exist, it
  // goes into them — the weekday and the weekend alike, as near (Lionel,
  // 18 November 2026); where none, it stays a row of the week.
  {
    const farWeeks = new Set(
      farEntries
        .filter((m): m is MeetingEntry => m.type === 'meeting' && m.kind !== 'field_service')
        .map((m) => m.weekStartISO ?? ''),
    );
    for (let i = farEntries.length - 1; i >= 0; i--) {
      const en = farEntries[i];
      if (
        en.type !== 'task' ||
        en.task.item.kind !== 'cleaning' ||
        en.task.item.label !== 'after_meeting'
      )
        continue;
      const wk = en.task.item.weekStartDate ?? '';
      if (!wk || !farWeeks.has(wk)) continue;
      farEntries.splice(i, 1);
      for (const m of farEntries)
        if (m.type === 'meeting' && m.kind !== 'field_service' && m.weekStartISO === wk)
          m.weeklyCleaning = true;
    }
  }

  // ---- Field service on a visit day: fold what the person does not go to ----
  // «В этот день группа идёт только на посещение» (Lionel, 26 September).
  // The group's other meetings are taken out and counted under the visit
  // they go to instead. Without a visit row to
  // stand under (it should not happen: the note exists because of one) they
  // stay as they were rather than vanish.
  {
    // Only the group's members: the one who goes to ANOTHER group's visit —
    // the overseer, his assistant, its conductor — sees the day's other
    // meetings in full, each saying the hour of his visit (10 November
    // 2026). They may not clash at all, and he should know where the
    // congregation goes.
    const isFoldable = (en: TimelineEntry): en is MeetingEntry =>
      en.type === 'meeting' &&
      en.kind === 'field_service' &&
      en.fieldNote?.kind === 'notForYourGroup';
    const byDate = new Map<string, MeetingEntry[]>();
    for (const en of entries) {
      if (!isFoldable(en)) continue;
      byDate.set(en.dateISO, [...(byDate.get(en.dateISO) ?? []), en]);
    }
    for (const [dateISO, list] of byDate) {
      const host = entries.find(
        (en): en is MeetingEntry =>
          en.type === 'meeting' &&
          en.kind === 'field_service' &&
          en.dateISO === dateISO &&
          !!en.serviceOverseerVisit &&
          !isFoldable(en),
      );
      if (!host) continue;
      host.folded = { kind: 'groupOnVisit', count: list.length };
      for (const en of list) entries.splice(entries.indexOf(en), 1);
    }
  }

  // ---- Group the near window by day, ordered by date then time ----
  // The visit banner and absences carry no time and read as all-day context,
  // so they sort to the top of their day, ahead of timed rows.
  const timeOf = (en: TimelineEntry): string =>
    en.type === 'meeting'
      ? en.time
      : en.type === 'event'
        ? en.event.time ?? '00:00'
        : en.type === 'absence' || en.type === 'visit'
          ? '00:00'
          : en.type === 'co_visit'
            ? en.item.startTime ?? '99:99'
            : en.type === 'outgoing_talk'
              ? en.task.item.time ?? '99:99'
              : en.type === 'elders_meeting'
                ? en.time ?? '99:99'
                : en.task.item.time ?? en.task.meetingTime ?? '99:99';

  const byDay = (list: TimelineEntry[]): DayGroup[] => {
    list.sort(
      (a, b) =>
        a.dateISO.localeCompare(b.dateISO) ||
        timeOf(a).localeCompare(timeOf(b)),
    );
    const groups: DayGroup[] = [];
    for (const en of list) {
      const last = groups[groups.length - 1];
      if (last && last.dateISO === en.dateISO) last.entries.push(en);
      else groups.push({ dateISO: en.dateISO, entries: [en] });
    }
    return groups;
  };

  // ---- Pioneer school: his days at one school, said in full once ----
  // The school sends a row per day he serves (agenda id
  // pioneer_school:<school>:<day>); six identical rows filled the screen
  // (Lionel's phone, 19 November 2026). Each day keeps its row — and its
  // change mark — but only the first says it all.
  {
    const bySchool = new Map<string, TaskEntry[]>();
    for (const en of [...entries, ...farEntries]) {
      if (en.type !== 'task' || en.task.item.kind !== 'pioneer_school') continue;
      const school = (en.task.item.agendaId ?? '').split(':')[1] ?? '';
      bySchool.set(school, [...(bySchool.get(school) ?? []), en]);
    }
    for (const list of bySchool.values()) {
      list.sort((a, b) => a.dateISO.localeCompare(b.dateISO));
      const days = list.map((en) => en.dateISO);
      list.forEach((en, i) => {
        en.schoolDays = days;
        en.schoolFirst = i === 0;
      });
    }
  }

  return { near: byDay(entries), far: byDay(farEntries) };
}
