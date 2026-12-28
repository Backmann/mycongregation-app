import dayjs from 'dayjs';
import type { JournalEntry } from './api';
import { formatDay } from './date-range';
import { fieldLabel, HANDLED_DETAIL, readValue } from './journal-words';
import { readerTitle } from './reader-titles';
import { territoryJournalLines } from './territory-journal';
import { territorySentence } from './territory-sentence';

/**
 * AN ENTRY AS IT IS READ (R-03, step 2, 28 December 2026).
 *
 * It used to begin with who and end with what: «Петров изменил · Расписание»,
 * and the answer — which part, who is on it now — stood four lines lower. Now
 * the title says what holds since then: «Чтение Библии: Вебер Анна», «Ланг
 * Тимо · Служебная группа: Север». Then what stood there before, when the
 * meeting is, and last who did it and what kind of act it was.
 *
 * Names stand in no sentence that would bend them: «Anna instead of Paula»
 * needs a case Russian gives a name and a journal cannot, so the former one
 * is «Раньше: …». «Изменено», not «изменил»: half of them are sisters.
 */

type T = (k: string, o?: Record<string, unknown>) => string;

export interface JournalLine {
  label: string;
  was: string | null;
  now: string | null;
  valuesKept: boolean;
}

export interface JournalSentence {
  title: string;
  /** What stood there before, when the title says one change. */
  was: string | null;
  /** The meeting and its day, or the item's own date. */
  when: string | null;
  lines: JournalLine[];
  /** Why refused, how many at once, whose data caused it. */
  notes: string[];
  /** «Обязанности · изменено». */
  act: string;
  /** Who did it; the app itself when nobody did. */
  by: string;
  /** Whom or what it is about, for a series' summary. */
  about: string;
}

/** Kinds that ARE somebody's: the person comes first, the item after. */
const OF_A_PERSON = new Set([
  'publisher',
  'user',
  'service_report',
  'absence',
  'auxiliary_pioneer',
  'aux_application',
  'responsibility',
]);

/** The field that says who or how much: named by its value, not its label. */
const MAIN_FIELD: Record<string, string> = {
  assignment: 'publisherId',
  duty: 'publisherId',
  cleaning: 'serviceGroupId',
  meeting_attendance: 'count',
};

/** What a person is to the item, where one word says it better than «about». */
const PERSON_IS: Record<string, string> = {
  assignment: 'publisherId',
  duty: 'publisherId',
  field_service_meeting: 'conductorPublisherId',
  local_need: 'speakerPublisherId',
  co_visit_item: 'assigneePublisherId',
};

/** What was looked at, in the nominative. */
const LOOKED: Record<string, string> = {
  'S-21': 's21',
  'member-homes': 'memberHomes',
  'territory-homes': 'territoryHomes',
  'territory-near': 'territoryNear',
  'home-near': 'homeNear',
};

/** The one fact an entry is written for: it belongs in the title. */
const NEWS = new Set([
  'visitProgramme',
  'contactsConfirmed',
  'notSameAs',
  'invitation',
  'approved',
  'reordered',
  'letGoUnread',
  'suggestionDeclined',
  'riskSeen',
  'monthState',
]);

const HIDDEN = '•••';
/** A value long enough to be a text of its own does not fit a title. */
const TITLE_VALUE = 48;

export function journalSentence(
  entry: JournalEntry,
  names: Record<string, string>,
  t: T,
  language: string,
): JournalSentence {
  const { entityType, action, detail, before } = entry;
  const ctx = entry.context ?? fromFacts(entry);
  // Worked out by the app from what somebody entered: his name says what
  // caused it and never that he chose it.
  const computed = entry.source === 'computed';
  const none = t('journal.noValue');
  const section = t(`journal.sections.${entityType}`, { defaultValue: entityType });
  const read = (field: string, v: unknown) =>
    readValue(v, names, t, language, { entityType, field });

  // ---- which item
  const kindName = ctx?.kind
    ? t(`parts.${ctx.kind}`, {
        defaultValue: t(`duties.types.${ctx.kind}`, {
          defaultValue: t(`cleaning.slots.${ctx.kind}`, {
            defaultValue: 
              entityType === 'elder_task'
                ? t(`tasks.calendar.${ctx.kind}`, { defaultValue: '' })
                : entityType === 'co_visit_item'
                  ? capital(t(`journal.words.coVisitKind.${ctx.kind}`, { defaultValue: '' }))
                  : '',
          }),
        }),
      })
    : '';
  // A sheet kept as sent, by the period it covers: «2025/26», «август 2026».
  const sheetName =
    entityType === 'annual_report' && ctx?.title
      ? `${ctx.title}/${String(Number(ctx.title) + 1).slice(2)}`
      : entityType === 'monthly_report' && ctx?.title
        ? dayjs(`${ctx.title}-01`).locale(language).format('MMMM YYYY')
        : '';
  // A publish is of the whole meeting: the part it is filed under is no part
  // of the news (R-16, 22 November 2026).
  const item = action === 'PUBLISH' ? '' : sheetName || readerTitle(ctx?.title) || kindName;
  const person = entry.subject ? (entry.subject.name ?? t('journal.goneRecord')) : '';
  const land = entityType.startsWith('territory');
  // A correction keeps the number among what it was and became.
  const plot = detail?.number ?? (detail?.after as { number?: unknown } | undefined)?.number;
  const number = land && typeof plot === 'string' ? `№ ${plot}` : '';
  const ofPerson = OF_A_PERSON.has(entityType);
  // A place is where a meeting for field service is, not what it is.
  const about = (ofPerson ? person : entityType === 'field_service_meeting' ? '' : item || number) || section;

  // ---- when
  const bits: string[] = [];
  if (ctx?.eventType) {
    const kind = t(`journal.meetings.${ctx.eventType}`, { defaultValue: t('journal.meetings.other') });
    bits.push(
      ctx.day
        ? `${kind} ${formatDay(ctx.day, language, { weekday: 'short' })}`
        : ctx.date
          ? // A week's Monday nothing more is known of, or the day itself.
            dayjs(ctx.date).day() === 1
            ? `${kind}, ${t('journal.weekOf', { date: formatDay(ctx.date, language) })}`
            : `${kind} ${formatDay(ctx.date, language)}`
          : kind,
    );
  } else if (ctx?.day) bits.push(formatDay(ctx.day, language, { weekday: 'short' }));
  else if (ctx?.date) {
    // A week's own Monday, when the entry is of the whole week.
    const day = formatDay(ctx.date, language);
    bits.push(detail?.weekStartDate === ctx.date && dayjs(ctx.date).day() === 1 ? t('journal.weekOf', { date: day }) : day);
  }
  if (ctx?.month) bits.push(dayjs(`${ctx.month}-01`).locale(language).format('MMMM YYYY'));
  if (item && item !== person && (ofPerson || entityType === 'field_service_meeting')) bits.push(item);

  const ground =
    land && action !== 'VIEW' && !entry.redacted && entry.changedFields.length === 0
      ? territorySentence(entityType, action, detail, entry.subject?.name ?? null, t, (iso) =>
          dayjs(iso).locale(language).format('D MMMM YYYY'),
        )
      : null;
  const looked = action === 'VIEW' && typeof detail?.document === 'string' ? LOOKED[detail.document] : undefined;

  // ---- the changed fields
  // Said once: a creation or a deletion lists what it was given, and the
  // date, the name and the person already stand above. An end that falls on
  // the beginning is news of its own: one day, one month.
  const above = new Set<unknown>([ctx?.date, ctx?.eventType, ctx?.kind, ctx?.title].filter(Boolean));
  const said = (field: string, v: unknown) =>
    !field.startsWith('end') &&
    (above.has(v) ||
      // Only as «the person»: as the host or the assistant he is news.
      ((field === 'publisherId' || field === 'userId') && !!v && v === entry.subject?.id && ofPerson) ||
      (!!ctx?.month && typeof v === 'string' && v.slice(0, 7) === ctx.month));

  const isCreate = action === 'CREATE';
  const main = MAIN_FIELD[entityType];
  let mainNow: string | null = null;
  let mainWas: string | null = null;
  let mainSaid = false;
  let news: string | null = null;
  const lines: JournalLine[] = [];
  if (!entry.redacted) {
    for (const field of entry.changedFields) {
      const v = detail?.[field];
      const now = read(field, v);
      const was = isCreate ? null : read(field, before?.[field]);
      if (field === main) {
        mainSaid = true;
        mainNow = now === none ? null : now;
        mainWas = was === none ? null : was;
        continue;
      }
      // What a creation was given, not what it was left at: «Нет» four times
      // under every meeting's figure said nothing.
      // An account made closed is the exception: that «no» is the news.
      if (isCreate && (said(field, v) || (v === false && field !== 'isActive') || v === null || v === '')) continue;
      const kept = (before !== null && field in before) || (detail !== null && field in detail);
      const secret = now === HIDDEN || was === HIDDEN;
      lines.push({
        label: fieldLabel(entityType, field, t, language),
        was: secret ? null : was,
        now: secret ? null : now,
        valuesKept: kept && !secret,
      });
    }

    // An event has no changed fields, but carries the facts of the time:
    // which talk, for which date. The territory section says its facts in
    // its own words (12 November 2026).
    const facts = entry.changedFields.length === 0 && !ground ? detail : null;
    const groundLines = facts
      ? territoryJournalLines(entityType, facts, t, (iso) => dayjs(iso).locale(language).format('D MMMM YYYY'))
      : null;
    if (groundLines) {
      for (const l of groundLines) if (`№ ${l.now}` !== about) lines.push({ ...l, valuesKept: true });
    } else if (facts) {
      for (const [key, value] of Object.entries(facts)) {
        if (HANDLED_DETAIL.has(key) || key === 'document' || said(key, value)) continue;
        if (key === 'number' && number) continue;
        // A month's figures: the month stands above.
        if ((key === 'year' || key === 'month' || key === 'dates') && ctx?.month) continue;
        // «Нет» and nought say what did not happen; an id nobody can name,
        // nothing at all; and who it is about is said already.
        if (value === false || value === 0 || value === person) continue;
        if (typeof value === 'string' && /Id$/.test(key) && !names[value]) continue;
        // Clearing the overseer's wife out of a week keeps the ids of the
        // rows, to find them again; a reader is told how many (18 November).
        const told = (key === 'removed' || key === 'unjoined') && Array.isArray(value) ? value.length : value;
        const shown = key === 'bytes' ? megabytes(told, language) : read(key, told);
        if (shown === null || shown === none || shown === HIDDEN) continue;
        // «Время начала: 09:00–11:00» named one hour and said two.
        const label =
          key === 'time' && shown.includes('–')
            ? t('journal.fieldNames.timeSpan')
            : fieldLabel(entityType, key, t, language);
        if (NEWS.has(key)) {
          news = value === true ? label : `${label}: ${shown}`;
          continue;
        }
        lines.push({
          label,
          was: null,
          // «Записался сам: Да» — the word alone says it.
          now: value === true ? null : shown,
          valuesKept: value !== true,
        });
      }
    }
  }

  // ---- the title
  let title = about;
  let was: string | null = null;
  const notes: string[] = [];
  if (ground) {
    title = about === section ? ground.title : `${about} · ${ground.title}`;
    notes.push(...ground.notes);
    lines.length = 0;
  } else if (looked) {
    const what = t(`journal.looked.${looked}`);
    title = about === section ? what : `${what}: ${about}`;
    // The year of the card, the territory's number: said, or not needed.
    lines.splice(0, lines.length, ...lines.filter((l) => l.now && !title.includes(l.now)));
  } else if (news) {
    title = about === section ? news : `${about} · ${news}`;
  } else if (mainSaid) {
    // A figure taken back is no figure, not «nobody».
    title = `${about}: ${mainNow ?? (entityType === 'meeting_attendance' ? none : t('journal.nobody'))}`;
    was = mainWas;
  } else if (main === 'publisherId' && person && !isCreate && action !== 'UPDATE') {
    // A part taken away with its brother on it.
    title = `${about}: ${person}`;
  } else if (action === 'UPDATE' && lines.length === 1) {
    const [only] = lines;
    if (!only.valuesKept) {
      title = `${about} · ${only.label}`;
      lines.length = 0;
    } else if (only.now && only.now.length <= TITLE_VALUE) {
      title = `${about} · ${only.label}: ${only.now}`;
      was = only.was === none ? null : only.was;
      lines.length = 0;
    }
  }

  // ---- the notes
  if (action === 'DENY' && typeof detail?.reason === 'string') {
    notes.push(t(`journal.denyReason.${detail.reason}`, { defaultValue: detail.reason }));
  }
  // A place the application took away (R-44, 17 December 2026), said why, so
  // it does not read as somebody's hand on the bin.
  if (action === 'DELETE' && detail?.reason === 'left_by_removed_meeting') {
    notes.push(t(detail?.cause === 'new' ? 'journal.leftByRemovedMeetingNew' : 'journal.leftByRemovedMeeting'));
  }
  if (action === 'DOWNLOAD' && typeof detail?.file === 'string') notes.push(detail.file);
  if (typeof detail?.count === 'number' && entry.changedFields.length === 0) {
    notes.push(t('journal.bulk', { count: detail.count }));
  }
  // A status follows from the reports; the rest, from another change.
  const ofReports = computed && entityType === 'publisher';
  if (computed && entry.actor?.name) {
    notes.push(t(ofReports ? 'journal.computedAfter' : 'journal.followed', { name: entry.actor.name }));
  }
  if (entry.redacted) notes.push(t('journal.redacted'));

  // Whoever it is about is named, always: a part's length changed under a
  // brother, a meeting for service cancelled, a shift signed up for (review,
  // 28 December 2026).
  const whom = entry.redacted ? null : entry.subject?.name;
  if (whom && ![title, was, ...bits, ...notes, ...lines.flatMap((l) => [l.was, l.now])].some((x) => x?.includes(whom))) {
    lines.unshift({
      label: PERSON_IS[entityType] ? fieldLabel(entityType, PERSON_IS[entityType], t, language) : t('journal.whom'),
      was: null,
      now: whom,
      valuesKept: true,
    });
  }

  const done = t(`journal.done.${action}`, { defaultValue: action });
  const did = ofReports ? t('journal.done.computed') : computed ? t('journal.byItself', { done }) : done;
  return {
    title,
    was,
    when: bits.join(' · ') || null,
    lines,
    notes,
    act: title.startsWith(section) ? did : `${section} · ${did}`,
    by: computed || entry.source === 'system' ? t('journal.system') : (entry.actor?.name ?? t('journal.someone')),
    about,
  };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function megabytes(v: unknown, language: string): string | null {
  if (typeof v !== 'number') return null;
  const mb = (Math.round(v / 100000) / 10).toFixed(1);
  return `${language.startsWith('en') ? mb : mb.replace('.', ',')} MB`;
}

/**
 * Which item, by the facts kept with the entry — for one that is gone since:
 * a part of the programme removed with its meeting, a month prepared.
 */
function fromFacts(entry: JournalEntry): JournalEntry['context'] {
  const d = entry.changedFields.length === 0 ? entry.detail : null;
  if (!d) return null;
  const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const ctx = {
    date: text(d.weekStartDate),
    eventType: text(d.weekStartDate) ? text(d.eventType) : undefined,
    kind: text(d.partKey),
    title: entry.entityType === 'duty' ? text(d.label) : text(d.title),
    month:
      typeof d.year === 'number' && typeof d.month === 'number'
        ? `${d.year}-${String(d.month).padStart(2, '0')}`
        : undefined,
  };
  return Object.values(ctx).some(Boolean) ? ctx : null;
}
