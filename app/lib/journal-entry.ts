import dayjs from 'dayjs';
import type { JournalEntry } from './api';
import { formatDay } from './date-range';
import { fieldLabel, HANDLED_DETAIL, readValue } from './journal-words';
import { readerTitle } from './reader-titles';
import { territoryJournalLines } from './territory-journal';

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

/** What was looked at, in the nominative. */
const LOOKED: Record<string, string> = {
  'S-21': 's21',
  'member-homes': 'memberHomes',
  'territory-homes': 'territoryHomes',
  'territory-near': 'territoryNear',
  'home-near': 'homeNear',
};

const HIDDEN = '•••';
/** A value long enough to be a text of its own does not fit a title. */
const TITLE_VALUE = 48;

export function journalSentence(
  entry: JournalEntry,
  names: Record<string, string>,
  t: T,
  language: string,
): JournalSentence {
  const { entityType, action, context: ctx, detail, before } = entry;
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
            defaultValue: entityType === 'elder_task' ? t(`tasks.calendar.${ctx.kind}`, { defaultValue: '' }) : '',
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
  const number =
    entityType.startsWith('territory') && typeof detail?.number === 'string' ? `№ ${detail.number}` : '';
  const ofPerson = OF_A_PERSON.has(entityType);
  const about = (ofPerson ? person : item || number) || section;

  // ---- when
  const bits: string[] = [];
  if (ctx?.eventType) {
    const kind = t(`journal.meetings.${ctx.eventType}`, { defaultValue: t('journal.meetings.other') });
    bits.push(
      ctx.day
        ? `${kind} ${formatDay(ctx.day, language, { weekday: 'short' })}`
        : ctx.date
          ? // Not its Monday: a day already, or a week nothing is known of.
            `${kind} ${formatDay(ctx.date, language)}`
          : kind,
    );
  } else if (ctx?.date) bits.push(formatDay(ctx.date, language));
  if (ctx?.month) bits.push(dayjs(`${ctx.month}-01`).locale(language).format('MMMM YYYY'));
  if (ofPerson && item && item !== person) bits.push(item);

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
      if (isCreate && (said(field, v) || v === false || v === null || v === '')) continue;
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
    const facts = entry.changedFields.length === 0 ? detail : null;
    const ground = facts
      ? territoryJournalLines(entityType, facts, t, (iso) => dayjs(iso).locale(language).format('D MMMM YYYY'))
      : null;
    if (ground) {
      for (const l of ground) if (`№ ${l.now}` !== about) lines.push({ ...l, valuesKept: true });
    } else if (facts) {
      for (const [key, value] of Object.entries(facts)) {
        if (HANDLED_DETAIL.has(key) || key === 'document' || said(key, value)) continue;
        if (key === 'number' && number) continue;
        // Clearing the overseer's wife out of a week keeps the ids of the
        // rows, to find them again; a reader is told how many (18 November).
        const told = (key === 'removed' || key === 'unjoined') && Array.isArray(value) ? value.length : value;
        const shown = read(key, told);
        if (shown === null || shown === none || shown === HIDDEN) continue;
        lines.push({
          label: t(`journal.fieldNames.${key}`, { defaultValue: key }),
          was: null,
          now: shown,
          valuesKept: true,
        });
      }
    }
  }

  // ---- the title
  let title = about;
  let was: string | null = null;
  const looked = action === 'VIEW' && typeof detail?.document === 'string' ? LOOKED[detail.document] : undefined;
  if (looked) {
    const what = t(`journal.looked.${looked}`);
    title = about === section ? what : `${what}: ${about}`;
    // The year of the card, the territory's number: said, or not needed.
    lines.splice(0, lines.length, ...lines.filter((l) => l.now && !title.includes(l.now)));
  } else if (mainSaid) {
    title = `${about}: ${mainNow ?? t('journal.nobody')}`;
    was = mainWas;
  } else if (!ofPerson && person && !isCreate && entityType !== 'field_service_meeting' && action !== 'UPDATE') {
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
  const notes: string[] = [];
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
  if (computed && entry.actor?.name) notes.push(t('journal.computedAfter', { name: entry.actor.name }));
  if (entry.redacted) notes.push(t('journal.redacted'));

  const did = computed ? t('journal.done.computed') : t(`journal.done.${action}`, { defaultValue: action });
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
