import dayjs from 'dayjs';
// Locales are opt-in per file in dayjs: without these the dates come out in
// English however the app is set, which is exactly what happened here.
import 'dayjs/locale/ru';
import 'dayjs/locale/de';
import { formatDayRange } from './date-range';

/**
 * The journal's words: what a recorded value, a field and a section are
 * called. Moved out of the screen (R-03, step 2, 28 December 2026) so the
 * sentence an entry makes (lib/journal-entry.ts) and the screen read one set.
 */

/** Sections whose colour matches the rest of the app's language. */
export const SECTION_TONE: Record<string, string> = {
  assignment: '#f97316',
  duty: '#ef4444',
  cleaning: '#0ea5e9',
  publisher: '#8b5cf6',
  service_report: '#14b8a6',
  // Field service is green in the app's colour language, everywhere.
  field_service_meeting: '#22c55e',
  talk_exchange: '#eab308',
  visiting_speaker: '#eab308',
  external_congregation: '#eab308',
  responsibility: '#8b5cf6',
  auxiliary_pioneer: '#22c55e',
  service_group: '#8b5cf6',
  absence: '#64748b',
  hall: '#64748b',
  circuit_overseer: '#f97316',
  special_event: '#f97316',
  local_need: '#f97316',
  cart_location: '#22c55e',
  congregation: '#64748b',
  backup: '#64748b',
  user: '#64748b',
  elder_task: '#64748b',
  elders_meeting: '#64748b',
  agenda_item: '#64748b',
  meeting_settings: '#64748b',
  meeting_move: '#c2410c',
  annual_report: '#0e7490',
  monthly_report: '#0e7490',
  territory: '#15803d',
};

export const SECTION_ICON: Record<string, string> = {
  assignment: 'calendar-outline',
  duty: 'people-outline',
  cleaning: 'sparkles-outline',
  publisher: 'person-outline',
  service_report: 'document-text-outline',
  field_service_meeting: 'walk-outline',
  talk_exchange: 'mic-outline',
  visiting_speaker: 'person-circle-outline',
  external_congregation: 'business-outline',
  responsibility: 'ribbon-outline',
  auxiliary_pioneer: 'infinite-outline',
  service_group: 'people-circle-outline',
  absence: 'airplane-outline',
  hall: 'home-outline',
  circuit_overseer: 'star-outline',
  special_event: 'calendar-number-outline',
  local_need: 'bulb-outline',
  cart_location: 'location-outline',
  congregation: 'settings-outline',
  backup: 'shield-checkmark-outline',
  user: 'key-outline',
  elder_task: 'checkbox-outline',
  elders_meeting: 'people-outline',
  agenda_item: 'list-outline',
  meeting_settings: 'time-outline',
  meeting_move: 'swap-horizontal',
  annual_report: 'lock-closed-outline',
  monthly_report: 'lock-closed-outline',
  territory: 'map-outline',
};

/**
 * The sections the journal is searched by: every kind the server writes in
 * exactly one of them (scripts/check-journal-fields.mjs). The chips were one
 * per kind, and 24 of the 50 kinds had none.
 */
export const JOURNAL_SECTIONS = {
  programme: [
    'assignment',
    'meeting_move',
    'not_held_clearance',
    'local_need',
    'meeting_announcement',
    'announcement_template',
    'song',
  ],
  duties: ['duty', 'duty_places'],
  cleaning: ['cleaning'],
  talks: ['talk_exchange', 'visiting_speaker', 'external_congregation', 'public_talk_catalog'],
  events: ['special_event', 'memorial_item', 'circuit_overseer', 'co_visit_item'],
  people: ['publisher', 'service_group', 'responsibility'],
  absences: ['absence'],
  accounts: ['user'],
  reports: ['service_report', 'report_month', 'monthly_report', 'annual_report', 'meeting_attendance'],
  pioneers: [
    'auxiliary_pioneer',
    'aux_application',
    'pioneer_meeting',
    'pioneer_school',
    'pioneer_school_duty',
    'pioneer_school_helper',
  ],
  fieldService: ['field_service_meeting', 'field_service_template', 'field_service_settings', 'field_service_theme'],
  cart: ['cart_location', 'cart_day', 'cart_assignment', 'cart_request', 'cart_week', 'cart_slot', 'cart_settings'],
  territories: [
    'territory',
    'territory_assignment',
    'territory_request',
    'territory_no_call',
    'territory_boundary',
    'territory_import',
    'territory_settings',
  ],
  elders: ['elder_task', 'elders_meeting', 'agenda_item'],
  settings: ['congregation', 'hall', 'meeting_settings', 'backup'],
} as const;

export type JournalSection = keyof typeof JOURNAL_SECTIONS;

const SECTION_OF = new Map<string, JournalSection>(
  (Object.entries(JOURNAL_SECTIONS) as [JournalSection, readonly string[]][]).flatMap(([s, kinds]) =>
    kinds.map((k) => [k, s] as [string, JournalSection]),
  ),
);
export const sectionOf = (entityType: string): JournalSection => SECTION_OF.get(entityType) ?? 'settings';

/** A section's own colour, by its first kind. */
export const toneOf = (entityType: string): string =>
  SECTION_TONE[entityType] ?? SECTION_TONE[JOURNAL_SECTIONS[sectionOf(entityType)][0]] ?? '#64748b';
export const iconOf = (entityType: string): string =>
  SECTION_ICON[entityType] ?? SECTION_ICON[JOURNAL_SECTIONS[sectionOf(entityType)][0]] ?? 'ellipse-outline';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Detail keys the tail already speaks; listing them again would stutter. */
export const HANDLED_DETAIL = new Set([
  'reason',
  'cause',
  'document',
  'file',
  'count',
  'bulk',
  'weeks',
]);

/**
 * A recorded value as a person should read it: an id becomes the name it
 * belongs to, an empty value says "empty" rather than showing nothing, and a
 * date or number is left as it is.
 */
export function readValue(
  v: unknown,
  names: Record<string, string>,
  t: (k: string, o?: Record<string, unknown>) => string,
  language: string,
  at?: { entityType: string; field: string },
): string | null {
  // Which visit it was says nothing here, and one removed since read «record
  // deleted», as if the talk itself were lost: only whether.
  if (at?.field === 'setAsideBy') return v ? t('common.yes') : t('common.no');
  if (v === null || v === undefined || v === '') return t('journal.noValue');
  // A list (the brothers a task is given to, a speaker's talk numbers) is
  // each of its values, read the same way. It used to be dropped as «no
  // value» — 30 September, when tasks joined the journal.
  if (Array.isArray(v)) {
    if (v.length === 0) return t('journal.noValue');
    return v
      .map((x) => readValue(x, names, t, language, at))
      .filter((x): x is string => !!x)
      .join(', ');
  }
  const own = at ? fieldWord(at.entityType, at.field, v, t, language) : '';
  if (own) return own;
  if (typeof v === 'string') {
    // A value the journal keeps hidden (a phone number): older rows say it
    // in Russian, newer ones with a mark; both read as the mark.
    // «<redacted>» stands for a password the journal never sees.
    if (/^<.+>$/.test(v) || v === '•••') return '•••';
    // A name first, then a known code word — "incoming" and "confirmed" are
    // for the machine, not for whoever opens the journal.
    if (names[v]) return names[v];
    const word = t(`journal.values.${v}`, { defaultValue: '' });
    if (word) return word;
    // The kinds of special event are already named for the screens that show
    // them; the journal was printing the raw `circuit_overseer_visit` beside
    // them. One dictionary, read from both places, rather than a second copy
    // that drifts.
    const eventKind = t(`specialEvents.types.${v}`, { defaultValue: '' });
    if (eventKind) return eventKind;
    // A part of the programme by its code («treasures_talk») — the same
    // names the schedule prints.
    const part = t(`parts.${v}`, { defaultValue: '' });
    if (part) return part;
    // An id the server could not name is a record since deleted (a talk of
    // a replaced catalogue, a removed guest). The bare uuid told a reader
    // nothing — the Android pass of 28 September.
    if (UUID_RE.test(v)) return t('journal.goneRecord');
    // A bare ISO date reads better as a date.
    // Dates were coming out in English — «4 August 2026» in a Russian
    // journal — because this one call never got the language the rest of the
    // screen already uses.
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      return dayjs(v).locale(language).format('D MMMM YYYY');
    }
    // A moment — «published at» — reads as its day and time, not as
    // «2026-10-09T19:29:43.072Z» (the language pass of 20 October 2026).
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
      return dayjs(v).locale(language).format('D MMMM YYYY, HH:mm');
    }
    // A whole structure kept as JSON (a template's meetings, the list a
    // month was published with) is no sentence for a person: it changed.
    if (/^[[{]/.test(v.trim())) return t('journal.structured');
    // 'HH:MM:SS' from a time column: the seconds are noise.
    if (/^\d{2}:\d{2}(:\d{2})?$/.test(v)) return v.slice(0, 5);
    return v;
  }
  if (typeof v === 'boolean') return v ? t('common.yes') : t('common.no');
  if (typeof v === 'number') return String(v);
  return null;
}

/** `entity.field` (or `*.field`) → where the screens keep the words for its values. */
const ENUM_WORDS: Record<string, string> = {
  'publisher.status': 'publishers.status.',
  'assignment.status': 'assignments.status.',
  'user.role': 'profile.roles.',
  'user.uiLanguage': 'language',
  'responsibility.type': 'responsibilities.types.',
  'circuit_overseer.role': 'assignments.form.coRole.',
  'field_service_settings.prepareLead': 'fieldService.template.auto.lead.',
  'field_service_settings.unpublishedPolicy': 'fieldService.template.auto.policy.',
  // ISO weekday, 1 = Monday … 7 = Sunday: a bare «6 → 4» said nothing.
  'field_service_meeting.dayOfWeek': 'iso-weekday',
  'external_congregation.meetingDow': 'iso-weekday',
  // A month stored as its first day: «1 сентября 2026» named a day nobody chose.
  '*.startMonth': 'month',
  '*.reportMonth': 'month',
  'agenda_item.area': 'tasks.areas.',
  'publisher.loginNotNeeded': 'admin.users.noLogin.reason.',
  '*.endMonth': 'month',
};

/** A language by its own name — the way the language switch shows it. */
// cyrillic-ok: a language named in its own language
const LANGUAGE_NAMES: Record<string, string> = { ru: 'Русский', en: 'English', de: 'Deutsch' };

/**
 * Words that only mean something next to their own field.
 *
 * `other`, `people`, `done` are too common to go into the shared
 * `journal.values` dictionary, which is read for EVERY value of every
 * section: «done» there would rename whatever else happens to say done. So a
 * task's values are translated here, by field, from the task screens' own
 * dictionary — one set of words for both places.
 */
/**
 * A changed field's name. A pioneer school's duty carries its day and role IN
 * the name — «2026-11-25 · microphone 2» — written by the server so the line
 * needs no lookup; here it becomes «25 ноября · Микрофон 2».
 */
export function fieldLabel(
  entityType: string,
  field: string,
  t: (k: string, o?: Record<string, unknown>) => string,
  language: string,
): string {
  if (entityType === 'pioneer_school_duty') {
    const m = /^(\d{4}-\d{2}-\d{2}) · ([a-z_]+)(?: (\d+))?$/.exec(field);
    if (m) {
      const role = t(`duties.types.${m[2]}`, { defaultValue: m[2] });
      return `${dayjs(m[1]).locale(language).format('D MMMM')} · ${role}${m[3] ? ` ${m[3]}` : ''}`;
    }
    const d = /^(\d{4}-\d{2}-\d{2}) · (.+)$/.exec(field);
    if (d) return `${dayjs(d[1]).locale(language).format('D MMMM')} · ${d[2]}`;
  }
  // Two weeks' talks changed places: from which week, not from what source.
  if (entityType === 'assignment' && field === 'from') return t('journal.fieldNames.weekFrom');
  // A helper of the school, by his name.
  if (entityType.startsWith('pioneer_school') && field === 'name') return t('journal.fieldNames.helper');
  // The day talks were retired from — not «where from», as elsewhere.
  if (entityType === 'public_talk_catalog' && field === 'from') return t('journal.fieldNames.sinceDay');
  return t(`journal.fieldNames.${field}`, { defaultValue: field });
}

function fieldWord(
  entityType: string,
  field: string,
  v: unknown,
  t: (k: string, o?: Record<string, unknown>) => string,
  language: string,
): string {
  // A stored code word for which a screen already has its words: the same
  // dictionary, read from here too (the language pass of 20 October 2026).
  // No screen keeps words for these yet — the journal keeps its own.
  if (typeof v === 'string') {
    if (entityType === 'co_visit_item' && field === 'kind') {
      return t(`journal.words.coVisitKind.${v}`, { defaultValue: '' });
    }
    if (entityType === 'cart_location' && field === 'kind') {
      return t(`journal.words.cartKind.${v}`, { defaultValue: '' });
    }
    if (field === 'visitProgramme') return t(`journal.words.visitProgramme.${v}`, { defaultValue: '' });
    if (field === 'invitation') return t(`journal.words.invitation.${v}`, { defaultValue: '' });
    if (entityType === 'co_visit_item' && field === 'placeKind') {
      return t(
        v === 'kingdom_hall' ? 'coVisit.kingdomHall' : v === 'cart_location' ? 'journal.fieldNames.cartLocationId' : 'coVisit.placeOther',
      );
    }
    if (field === 'monthState') return t(`journal.words.monthState.${v}`, { defaultValue: '' });
    if (field === 'riskSeen') return t(`journal.words.riskSeen.${v}`, { defaultValue: '' });
    if (entityType === 'memorial_item' && field === 'section') {
      return t(`journal.words.memorialSection.${v}`, { defaultValue: '' });
    }
  }
  const dict = ENUM_WORDS[`${entityType}.${field}`] ?? ENUM_WORDS[`*.${field}`];
  if (dict && (typeof v === 'string' || typeof v === 'number')) {
    if (dict === 'iso-weekday') {
      const n = Number(v);
      return n >= 1 && n <= 7 ? dayjs().locale(language).day(n % 7).format('dddd') : '';
    }
    if (dict === 'language') return LANGUAGE_NAMES[String(v)] ?? '';
    if (dict === 'month') {
      return /^\d{4}-\d{2}(-\d{2})?$/.test(String(v))
        ? dayjs(`${String(v).slice(0, 7)}-01`).locale(language).format('MMMM YYYY')
        : '';
    }
    // Each entry ends in a dot, so the families stay visible to
    // scripts/check-i18n-unused.mjs.
    return t(`${dict}${v}`, { defaultValue: '' });
  }
  // A yes/no on a card or a kept sheet: «true» is the machine's word.
  if (typeof v === 'boolean') {
    if (
      field === 'confirmed' ||
      field === 'isDeaf' ||
      field === 'isBlind' ||
      field === 'isImprisoned' ||
      field === 'homeOffMap' ||
      // A programme part corrected after it became the record (13 October 2026).
      field === 'retroactive'
    ) {
      return v ? t('common.yes') : t('common.no');
    }
  }
  if (entityType === 'publisher' && typeof v === 'string') {
    // What the card's own screens call these — one dictionary, two readers.
    if (field === 'appointment') {
      return t(`publishers.appointment.${v}`, { defaultValue: '' });
    }
    if (field === 'pioneerType') {
      return t(`publishers.pioneer.options.${v}`, { defaultValue: '' });
    }
    if (field === 'removalReason') {
      return t(`publishers.removal.${v}`, { defaultValue: '' });
    }
    // A stretch of the pioneer history (30 October 2026), written by the
    // server as «regular 1995-09–1999-08»: said as the card says it.
    if (field === 'pioneerHistory') {
      const m = /^(\w+) (\d{4}-\d{2})–(\d{4}-\d{2})?$/.exec(v);
      if (!m) return '';
      const month = (ym: string) => dayjs(`${ym}-01`).locale(language).format('MMMM YYYY');
      return `${t(`publishers.pioneer.detail.${m[1]}`, { defaultValue: m[1] })} · ${month(m[2])} – ${
        m[3] ? month(m[3]) : '…'
      }`;
    }
    // Point 9 (30 October 2026): «2027-01-18–» or «2027-01-18–2028-03-02».
    if (field === 'pioneerNoQuota') {
      const m = /^(\d{4}-\d{2}-\d{2})–(\d{4}-\d{2}-\d{2})?$/.exec(v);
      if (!m) return '';
      return m[2]
        ? formatDayRange(m[1], m[2], language, { year: 'always' })
        : t('noQuota.from', { from: dayjs(m[1]).locale(language).format('D MMMM YYYY') });
    }
    // Journaled from 30 October 2026 — the form's own words.
    if (field === 'spiritualStatus') {
      const key = { other_sheep: 'otherSheep', anointed: 'anointed', unknown: 'unknown' }[v];
      return key ? t(`publishers.spiritualStatus.${key}`) : '';
    }
    return '';
  }
  if (entityType === 'meeting_settings') {
    // ISO weekday, 1 = Monday … 7 = Sunday, as the schedule stores it. A bare
    // «3» next to «День будней» says nothing.
    if ((field === 'midweekDow' || field === 'weekendDow') && typeof v === 'number') {
      return dayjs().locale(language).day(v % 7).format('dddd');
    }
    return '';
  }
  // An agenda item's outcome was printed as the machine's word —
  // «reviewed» — beside a label left in English (5 October).
  if (entityType === 'agenda_item') {
    return field === 'outcome' && typeof v === 'string'
      ? t(`agenda.items.outcome.${v}`, { defaultValue: '' })
      : '';
  }
  if (entityType !== 'elder_task' || typeof v !== 'string') return '';
  switch (field) {
    case 'kind':
      return t(`tasks.calendar.${v}`, { defaultValue: '' });
    case 'area':
      return t(`tasks.areas.${v}`, { defaultValue: '' });
    case 'assigneeKind':
      if (v === 'people') return t('tasks.form.assigneePeople');
      if (v === 'service_committee') return t('tasks.assignee.serviceCommittee');
      if (v === 'body_of_elders') return t('tasks.assignee.bodyOfElders');
      return '';
    case 'status':
      return t(`journal.taskStatus.${v}`, { defaultValue: '' });
    default:
      return '';
  }
}
