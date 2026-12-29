/**
 * Shared logic for "my assignments" rows — used by the Home card and the
 * full-list screen so the two never drift apart.
 */
import {
  MeetingMove,
  MeetingSettingsVersion,
  MyAssignmentItem,
  SpecialEvent,
} from './api';
import { effectiveVersionFor } from './meeting-schedule';
import { SECTION_COLORS } from './section-colors';
import { addDays, formatDateISO, startOfWeekMonday } from './dates';
import { getPartLabel, resolveSubsection, SUBSECTIONS } from './parts';
import { readerTitle } from './reader-titles';
import { weekRules } from './week-rules';
import { groupInSentence } from './group-name';

type TFunc = (key: string, options?: any) => string;

export interface RefinedTask {
  item: MyAssignmentItem;
  dateISO: string;
  weekOnly: boolean;
  meetingTime?: string;
  /**
   * The meeting this part or duty belongs to is NOT held that week — and what
   * takes its place (a convention, the Memorial, an event flagged «обычной
   * встречи нет»). Kept rather than dropped (4 November 2026, review): a
   * wrongly entered event would otherwise make a real part vanish from every
   * screen the brother sees. «Мои назначения» shows it muted with the reason;
   * Home leaves it out, as it always did.
   */
  notHeldBy?: SpecialEvent | null;
  /** The meeting is moved for this week: its usual day and hour (5 November 2026). */
  movedFrom?: { date: string | null; time: string | null };
}

/**
 * Resolves each aggregator item to a concrete calendar date (and the meeting
 * time where the meeting settings know it), drops past items, sorts by date.
 */
export function refineMyTasks(
  items: MyAssignmentItem[],
  versions: MeetingSettingsVersion[],
  todayISO: string,
  /**
   * Special events of the weeks in question.
   *
   * Without them this worked out the day of a meeting from the settings alone
   * — so on a week the circuit overseer visits, a brother saw his part on the
   * ordinary Thursday while the meeting had moved to Tuesday. week-rules.ts
   * has always known better; it simply was not asked here.
   */
  events: SpecialEvent[] = [],
  /** One-week moves: a part goes with its meeting to the day it is moved to. */
  moves: MeetingMove[],
): RefinedTask[] {
  const refined: RefinedTask[] = [];
  for (const item of items) {
    let dateISO: string | null = null;
    let weekOnly = false;
    let meetingTime: string | undefined;
    let notHeldBy: SpecialEvent | null | undefined;
    let movedFrom: RefinedTask['movedFrom'];
    if (item.date) {
      dateISO = item.date;
      // The lunch bag is brought for the meeting: its hour is the meeting's.
      if (item.kind === 'guest_lunch') {
        const week = formatDateISO(
          startOfWeekMonday(new Date(`${item.date}T00:00:00`)),
        );
        meetingTime =
          weekRules({
            weekStartISO: week,
            version: effectiveVersionFor(versions, week),
            events,
            moves,
          }).timeOf('weekend') ?? undefined;
      }
    } else if (
      item.kind === 'field_service' &&
      item.weekStartDate &&
      item.dayOfWeek
    ) {
      dateISO = formatDateISO(
        addDays(new Date(`${item.weekStartDate}T00:00:00`), item.dayOfWeek - 1),
      );
    } else if (
      (item.kind === 'meeting' || item.kind === 'duty') &&
      item.weekStartDate &&
      (item.eventType === 'midweek' || item.eventType === 'weekend')
    ) {
      const v = effectiveVersionFor(versions, item.weekStartDate);
      // The same authority the rest of the app uses: it knows that a visit
      // moves the midweek meeting, and that a congress week has none at all.
      const rules = weekRules({
        weekStartISO: item.weekStartDate,
        version: v,
        events,
        moves,
      });
      const kind = item.eventType === 'midweek' ? 'midweek' : 'weekend';
      // One answer for the meeting (4 November 2026): its real day, its hour
      // (an event's changed hour included) and whether it is held at all. A
      // part in a convention week, or on the meeting the Memorial takes, used
      // to stand on the usual weekday as if nothing were different.
      const m = rules.meetingOf(kind);
      if (m.date) {
        dateISO = m.date;
        meetingTime = m.time ?? undefined;
        if (!m.held) notHeldBy = m.by;
        if (m.moved) movedFrom = m.moved.from;
      }
    }
    if (!dateISO) {
      dateISO = item.weekStartDate ?? item.sortDate;
      weekOnly = true;
    }
    // Drop items already in the past (week-scoped: past once the week ends).
    if (weekOnly) {
      const weekEnd = formatDateISO(
        addDays(new Date(`${dateISO}T00:00:00`), 6),
      );
      if (weekEnd < todayISO) continue;
    } else if (dateISO < todayISO) {
      continue;
    }
    refined.push({
      item,
      dateISO,
      weekOnly,
      meetingTime,
      ...(notHeldBy !== undefined ? { notHeldBy } : {}),
      ...(movedFrom ? { movedFrom } : {}),
    });
  }
  // By day, then by the hour of the day — a cart shift at 13:00 before a
  // meeting at 18:30, even when the meeting was moved to that day (seen on
  // the stand, 9 November 2026: the meeting came first) — then in the order
  // of the programme within one meeting.
  const hourOf = (r: RefinedTask) => {
    const h = r.meetingTime ?? r.item.time ?? '99:99';
    return /^\d:/.test(h) ? `0${h}` : h;
  };
  refined.sort(
    (a, b) =>
      a.dateISO.localeCompare(b.dateISO) ||
      hourOf(a).localeCompare(hourOf(b)) ||
      (a.item.partOrder ?? 999) - (b.item.partOrder ?? 999),
  );
  return refined;
}

/** Song parts keep their full label (the song name is the content). */
const SONG_TASK_KEYS = new Set<string>([
  'mid_song',
  'weekend_song',
  'weekend_opening_song',
]);

/**
 * Prayer parts: show the clean part name only. Their imported partTitle
 * often carries an adjacent part/song joined with " | ", which would
 * confuse the assigned person — they just need "opening/closing prayer".
 */
const PRAYER_TASK_KEYS = new Set<string>([
  'midweek_opening_prayer',
  'midweek_closing_prayer',
  'weekend_opening_prayer',
  'weekend_closing_prayer',
]);

/**
 * Section label for a meeting task (e.g. "Сокровища из Слова Бога",
 * "Изучение Сторожевой Башни"), shown as a small subheading. Returns null
 * for non-meeting tasks and for parts that belong to no labeled section
 * (chairman, prayers, opening/closing songs).
 */
export function taskSubsectionLabel(
  item: MyAssignmentItem,
  t: TFunc,
): string | null {
  if (item.kind === 'cleaning') {
    if (item.label === 'thorough' && item.windows?.length) {
      return t('home.cleaning.windows', {
        list: item.windows.join(', '),
      });
    }
    return null;
  }
  if (item.kind !== 'meeting' || !item.partKey) return null;
  const sub = resolveSubsection(item.partKey);
  // 'opening' (chairman/prayers/opening song) and 'closing' (closing prayer)
  // carry no section heading.
  if (sub === 'opening' || sub === 'closing') return null;
  const meta = SUBSECTIONS[sub];
  return meta ? t(meta.i18nKey) : null;
}


/**
 * Premium category accents for tasks: each kind gets a color, a tinted
 * background and an icon, so the eye can separate weekend meetings, midweek
 * meetings, duties, cleaning, field service and the rest at a glance.
 */
export interface TaskVisual {
  color: string;
  bg: string;
  icon: string;
}

export function taskVisual(
  item: Pick<MyAssignmentItem, 'kind' | 'eventType'> & { label?: string },
): TaskVisual {
  // Colour by WHAT the task is, never by which meeting it sits in: a duty at
  // the midweek meeting used to come out in the meeting's colour, which made
  // the home screen disagree with the schedule. The icon still varies.
  const meeting = SECTION_COLORS.meeting;
  switch (item.kind) {
    case 'duty':
      return {
        color: SECTION_COLORS.duty.color,
        bg: SECTION_COLORS.duty.soft,
        icon: 'construct-outline',
      };
    case 'cleaning':
      // Each kind of cleaning its own mark (27 September): the cleaning after
      // the meetings and the weekly one are two jobs, and both wore the same
      // sparkles and the same words. Darker than the section's sky blue for
      // the weekly and the general cleaning: the three read apart, and each
      // still reads on white.
      return {
        color:
          item.label === 'thorough'
            ? '#0369a1'
            : item.label === 'general'
              ? '#1e40af'
              : SECTION_COLORS.cleaning.color,
        bg: SECTION_COLORS.cleaning.soft,
        icon:
          item.label === 'thorough'
            ? 'grid-outline'
            : item.label === 'general'
              ? 'home-outline'
              : 'sparkles-outline',
      };
    case 'field_service':
      return {
        color: SECTION_COLORS.field_service.color,
        bg: SECTION_COLORS.field_service.soft,
        icon: 'walk-outline',
      };
    case 'cart':
      return {
        color: SECTION_COLORS.field_service.color,
        bg: SECTION_COLORS.field_service.soft,
        icon: 'cart-outline',
      };
    case 'outgoing_talk':
      // A talk given at another congregation is still a meeting part.
      return { color: meeting.color, bg: meeting.soft, icon: 'mic-outline' };
    case 'co_lunch':
      // Hospitality around the visit — its own hue, outside the four sections.
      return { color: '#7c3aed', bg: '#f5f3ff', icon: 'restaurant-outline' };
    case 'guest_lunch':
      // The guest speaker's lunch bag: the same hue as the visit's lunches.
      return { color: '#7c3aed', bg: '#f5f3ff', icon: 'bag-handle-outline' };
    case 'pioneer_meeting':
      // The pioneers' own colour — the cyan of their hours and their year.
      return { color: '#0e7490', bg: '#ecfeff', icon: 'people-circle-outline' };
    case 'pioneer_school':
      // A duty at the pioneers' school: a duty's red, as at a meeting.
      return { color: SECTION_COLORS.duty.color, bg: SECTION_COLORS.duty.soft, icon: 'school-outline' };
    default:
      return {
        color: meeting.color,
        bg: meeting.soft,
        icon:
          item.eventType === 'weekend' ? 'people-outline' : 'book-outline',
      };
  }
}

/** Row title: part title, translated duty/cleaning, "you conduct" etc. */
/**
 * A meeting part's own name, without «помощник» or the pair — Home's card
 * lays those out in pieces of their own (26 September). `taskTitle` builds
 * its one-line form on it, so the two can never name a part differently.
 */
export function meetingPartLabel(item: MyAssignmentItem): string {
  // Prayers: clean name only, ignore the joined imported title.
  if (item.partKey && PRAYER_TASK_KEYS.has(item.partKey)) {
    return getPartLabel(item.partKey);
  }
  let raw = item.label;
  if (item.partKey && !SONG_TASK_KEYS.has(item.partKey)) {
    const idx = raw.indexOf(': ');
    if (idx > 0) raw = raw.slice(0, idx);
  }
  // The workbook's fixed names in the reader's language: «Председатель»
  // stood in the English «My assignments» (23 October 2026).
  return readerTitle(getPartLabel(raw));
}

/**
 * Parts whose programme title is a TOPIC, not a role: the role is said, and
 * the topic goes under it (the public talk, the studies' conductors).
 */
export const ROLE_PARTS = new Set([
  'watchtower_conductor',
  'public_talk_speaker',
  'cbs_conductor',
]);

/**
 * How a part of mine is named when it stands on its own — on the Home card
 * and in «Мои назначения» alike (28 September: the two said «Чтец на
 * изучении Библии в собрании» and a bare «Чтец» for the same part, and
 * «с Гаврилюк Роман» in the wrong case). The pair goes on its own line as
 * «в паре: …», never glued to the title.
 */
export function myPartLine(
  it: MyAssignmentItem,
  t: TFunc,
): { label: string; topic: string | null; note: string | null } {
  if (it.kind !== 'meeting') return { label: taskTitle(it, t), topic: null, note: null };
  const plain = meetingPartLabel(it);
  const label =
    it.partKey === 'cbs_reader'
      ? t('home.parts.cbsReader')
      : it.partKey === 'cbs_conductor'
        ? t('home.parts.cbsConductor')
        : it.partKey && ROLE_PARTS.has(it.partKey)
          ? t(`parts.${it.partKey}`)
          : plain;
  const topic =
    it.partKey && ROLE_PARTS.has(it.partKey) && plain !== t(`parts.${it.partKey}`)
      ? plain
      : null;
  return {
    label: it.asAssistant ? `${label} — ${t('home.meeting.asAssistant')}` : label,
    topic,
    note: closingPrayerNote(it, t) ?? partNote(it),
  };
}

/**
 * What the workbook says the part is — «ПРОПОВЕДЬ ПО ДОМАМ. Предложи
 * изучение Библии (lmd урок 3, пункт 3)», «Иер 52:6—20 (th урок 5)»: the
 * note the import keeps after the part's name. Both halves of a pair read
 * the same words, so they prepare the same scene (9 November 2026). Songs
 * and prayers carry a neighbour's text there, not their own, so not theirs.
 */
export function partNote(it: MyAssignmentItem): string | null {
  if (it.kind !== 'meeting' || !it.partKey) return null;
  if (SONG_TASK_KEYS.has(it.partKey) || PRAYER_TASK_KEYS.has(it.partKey)) return null;
  // The whole text, where the title keeps only its beginning (23 November 2026).
  if (it.text?.trim()) return it.text.trim();
  const idx = it.label.indexOf(': ');
  if (idx <= 0) return null;
  return it.label.slice(idx + 2).trim() || null;
}

/** What the weekend's closing prayer asks of him, under his line (R-87). */
export function closingPrayerNote(it: MyAssignmentItem, t: TFunc): string | null {
  if (it.closingPrayer === 'second') return t('closingPrayer.mineSecond');
  if (it.closingPrayer === 'free') return t('closingPrayer.mineFree');
  if (it.closingPrayer === 'too') return t('closingPrayer.mineToo');
  return null;
}

export function taskTitle(item: MyAssignmentItem, t: TFunc): string {
  if (item.kind === 'duty') {
    const label = t(`home.dutyTypes.${item.label}`, item.label);
    // Microphones are numbered on the schedule; keep the home card as precise.
    if (item.label === 'microphone' && item.slotIndex !== undefined) {
      return `${label} ${item.slotIndex + 1}`;
    }
    return label;
  }
  if (item.kind === 'cleaning') {
    // Cleaning is group work, not a personal assignment — frame it as a
    // heads-up for the whole service group rather than a task card title.
    if (item.label === 'thorough') {
      return t('home.cleaning.thoroughGroup');
    }
    if (item.label === 'after_meeting') {
      return t('home.cleaning.afterMeetingGroup');
    }
    if (item.label === 'general') {
      return t('home.cleaning.generalTitle');
    }
    return t(`home.cleaningSlots.${item.label}`, item.label);
  }
  if (item.kind === 'meeting') {
    // label is either a human part title (from EPUB) or a raw partKey
    // (e.g. weekend_chairman); getPartLabel translates known keys and
    // returns the input unchanged for anything not in the registry.
    // Brief titles: show only the topic (drop the enriched note after
    // ": "), to match the schedule's clean look. Songs keep their full
    // label (the song name IS the content); everything else is trimmed.
    // Prayers: clean name only, ignore the joined imported title.
    const own = meetingPartLabel(item);
    const label = item.closingPrayer === 'second' ? t('closingPrayer.partSecond') : own;
    // Who the pair is, not merely that there is one. «Оттачиваем навыки
    // (напарник)» left the brother to guess whom he is helping, and the pair
    // is half of what he needs to know before the meeting.
    const withWhom = item.partnerName
      ? ` · ${t('home.meeting.withPartner', { name: item.partnerName })}`
      : '';
    return (
      label +
      (item.asAssistant ? ` (${t('home.meeting.asAssistant')})` : '') +
      withWhom
    );
  }
  if (item.kind === 'field_service') {
    // The assistant is not leading it, and telling him he is would be worse
    // than telling him nothing: he would arrive expecting to conduct.
    // A visit is named as a visit, whoever is reading it. «Встреча для
    // проповеди — вы ведёте» described the mechanics and hid the occasion;
    // the overseer and his assistant are going to the same thing, and one
    // thing deserves one name.
    const base = item.serviceOverseerVisit
      ? t('home.fieldService.overseerVisitTitle')
      : t('home.fieldService.leading');
    // WHOSE group, and WITH WHOM. «Провожу встречу для проповеди» left both
    // unanswered, and a visit is to a particular group with a particular
    // brother — neither should have to be asked of somebody else.
    const parts = [base];
    if (item.groupName) {
      parts.push(t('home.fieldService.forGroup', { name: groupInSentence(item.groupName) }));
    }
    if (item.visitWithName) {
      parts.push(t('home.fieldService.withWhom', { name: item.visitWithName }));
    }
    return parts.join(' · ');
  }
  // A day at the pioneer school: his duties are the title, as a duty at a
  // meeting is (19 November 2026).
  if (item.kind === 'pioneer_school') {
    const names = (item.schoolDuties ?? []).map((d) =>
      d.label
        ? d.label
        : d.type === 'microphone'
          ? t('pioneerSchool.roles.microphone', { number: d.slot ?? '' }).trim()
          : t(`pioneerSchool.roles.${d.type}`, { defaultValue: d.type }),
    );
    return names.length ? [...new Set(names)].join(', ') : t('home.pioneerSchool.title');
  }
  // The annual meeting with the pioneers: his part in it is the title.
  if (item.kind === 'pioneer_meeting') {
    return item.label === 'conduct'
      ? t('home.pioneerMeeting.conduct')
      : t('home.pioneerMeeting.invited');
  }
  // Whom it is for, in the title: Home often shows only the title, inside
  // the meeting of that day (26 October 2026).
  if (item.kind === 'guest_lunch') {
    return item.label
      ? t('home.guestLunch.titleFor', { name: item.label })
      : t('home.guestLunch.title');
  }
  if (item.kind === 'co_lunch') {
    // A lunch and a lunch box are two different things to organise; the server
    // sends which one in `label`.
    return item.label === 'lunch_box'
      ? t('home.coLunch.lunchBox')
      : t('home.coLunch.lunch');
  }
  return item.label;
}

/** Date part of the subtitle ("сб, 13 июня" or "Неделя с 15 июня"). */
export function taskDateLabel(
  r: RefinedTask,
  t: TFunc,
  locale: string,
): string {
  const d = new Date(`${r.dateISO}T00:00:00`);
  if (r.weekOnly) {
    return t('home.weekOf', {
      date: d.toLocaleDateString(locale, {
        day: 'numeric',
        month: 'long',
      }),
    });
  }
  return d.toLocaleDateString(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  });
}

/** Full subtitle: date · time · meeting type/kind · address. */
export function taskMeta(r: RefinedTask, t: TFunc, locale: string): string {
  const bits: string[] = [taskDateLabel(r, t, locale)];
  const time = r.item.time ?? r.meetingTime;
  if (time) {
    bits.push(r.item.endTime ? `${time}\u2013${r.item.endTime}` : time);
  }
  if (
    (r.item.kind === 'meeting' || r.item.kind === 'duty') &&
    (r.item.eventType === 'midweek' ||
      r.item.eventType === 'weekend' ||
      r.item.eventType === 'memorial' ||
      r.item.eventType === 'special')
  ) {
    bits.push(t(`home.eventTypes.${r.item.eventType}`));
  } else if (r.item.kind === 'pioneer_school') {
    // Which school, and where.
    bits.push(r.item.label || t('home.pioneerSchool.title'));
    if (r.item.location) bits.push(r.item.location);
  } else if (r.item.kind === 'pioneer_meeting') {
    // Where, and — for the invited — who conducts it.
    if (r.item.location) bits.push(r.item.location);
    // Two may conduct it (9 November 2026): the invited read both, a
    // conductor reads the other one.
    const names = r.item.partnerNames ?? (r.item.partnerName ? [r.item.partnerName] : []);
    if (r.item.label === 'conduct') {
      if (r.item.partnerNames?.[0]) {
        bits.push(t('home.pioneerMeeting.with', { name: r.item.partnerNames[0] }));
      }
    } else if (names.length > 1) {
      bits.push(t('home.pioneerMeeting.byTwo', { a: names[0], b: names[1] }));
    } else if (names[0]) {
      bits.push(t('home.pioneerMeeting.by', { name: names[0] }));
    }
  } else if (r.item.kind === 'guest_lunch') {
    // Where he comes from, and where to bring it.
    if (r.item.congregationName) {
      bits.push(t('home.guestLunch.from', { cong: r.item.congregationName }));
    }
    bits.push(t('home.guestLunch.where'));
  } else if (r.item.kind === 'co_lunch') {
    bits.push(
      r.item.label === 'lunch_box'
        ? t('home.kinds.co_lunch_box')
        : t('home.kinds.co_lunch'),
    );
  } else if (r.item.kind === 'cleaning') {
    // Who cleans — the kind is already the title.
    bits.push(
      r.item.label === 'general'
        ? t('home.cleaning.wholeCongregation')
        : t('home.cleaning.yourGroup'),
    );
  } else {
    bits.push(t(`home.kinds.${r.item.kind}`));
  }
  if (r.item.kind === 'field_service' && r.item.location) {
    bits.push(r.item.location);
  }
  if (r.item.kind === 'outgoing_talk') {
    if (r.item.congregationName) bits.push(r.item.congregationName);
    if (r.item.location) bits.push(r.item.location);
  }
  // The Memorial names WHERE. It is the one meeting that may be held outside
  // the Kingdom Hall — a rented room, sometimes shared with another
  // congregation — so «the usual place» is not a safe thing to assume.
  if ((r.item.eventType === 'memorial' || r.item.eventType === 'special') && r.item.location) {
    bits.push(r.item.location);
  }
  if (r.item.kind === 'co_lunch' && r.item.note) {
    bits.push(r.item.note);
  }
  // Weekly cleaning: once the group has picked a day/time, show it here so the
  // home card answers "when" without opening the schedule.
  if (
    r.item.kind === 'cleaning' &&
    r.item.label === 'thorough' &&
    r.item.thoroughPlannedAt
  ) {
    const planned = new Date(r.item.thoroughPlannedAt);
    bits.push(
      `${planned.toLocaleDateString(locale, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      })}, ${planned.toLocaleTimeString(locale, {
        hour: '2-digit', hour12: false,
        minute: '2-digit',
      })}`,
    );
  }
  return bits.join(' \u00b7 ');
}
