import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import type { JournalEntry } from '../../lib/api';
import { formatDayList, formatDayRange } from '../../lib/date-range';
import { journalSentence, type JournalLine } from '../../lib/journal-entry';
import { iconOf, sectionOf, toneOf } from '../../lib/journal-words';
import { restoreRefusalText } from './RevertSheet';

type Glyph = keyof typeof Ionicons.glyphMap;
/** Lines shown before «Ещё N»: a guest speaker's entry carries eleven. */
const OPEN_LINES = 3;
/** Days named one by one in a series; more are said as a span. */
const DAYS_LISTED = 4;

interface Shared {
  names: Record<string, string>;
  mayRevert: boolean;
  onRevert: (entry: JournalEntry) => void;
}

const time = (iso: string, language: string) => dayjs(iso).locale(language).format('HH:mm');

/** One change: what holds now, what stood before, when, and by whom. */
export function JournalRow({
  entry,
  names,
  mayRevert,
  onRevert,
  first,
  inside,
}: Shared & { entry: JournalEntry; first: boolean; /** Within an opened series. */ inside?: boolean }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const s = journalSentence(entry, names, t, i18n.language);
  const shown = all || s.lines.length <= OPEN_LINES + 1 ? s.lines : s.lines.slice(0, OPEN_LINES);
  const notable = entry.action === 'DENY' || entry.action === 'DOWNLOAD';

  return (
    <View style={[st.row, !first && st.divided]} testID="journal-row">
      {inside ? null : <Mark entityType={entry.entityType} />}
      <View style={st.body}>
        <View style={st.head}>
          <Text style={[st.title, inside && st.titleInside]}>{s.title}</Text>
          <Text style={st.time}>{time(entry.occurredAt, i18n.language)}</Text>
        </View>
        {s.was ? <Text style={st.sub}>{t('journal.earlier', { value: s.was })}</Text> : null}
        {s.when ? <Text style={st.sub}>{s.when}</Text> : null}
        {shown.map((l) => (
          <Line key={l.label} line={l} />
        ))}
        {shown.length < s.lines.length ? (
          <Pressable onPress={() => setAll(true)} style={st.link} hitSlop={8} accessibilityRole="button">
            <Text style={st.linkText}>{t('journal.moreLines', { count: s.lines.length - shown.length })}</Text>
          </Pressable>
        ) : null}
        {s.notes.map((n) => (
          <Text key={n} style={[st.sub, notable && st.notable]}>
            {n}
          </Text>
        ))}
        <Text style={st.by}>{inside ? s.act : `${s.by} · ${s.act}`}</Text>
        {entry.action === 'DELETE' && entry.restoredAt ? (
          <Text style={st.restored}>
            {t('journal.restoredOn', {
              date: dayjs(entry.restoredAt)
                .locale(i18n.language)
                .format(i18n.language.startsWith('de') ? 'D. MMMM, HH:mm' : 'D MMMM, HH:mm'),
            })}
          </Text>
        ) : null}
        {mayRevert && entry.restoreRefusal ? (
          <Text style={st.sub}>{restoreRefusalText(entry.restoreRefusal, t)}</Text>
        ) : null}
        {/* The server says this entry can be put back; the app never guesses. */}
        {mayRevert && entry.canRevert ? (
          <Pressable onPress={() => onRevert(entry)} hitSlop={8} style={st.link} accessibilityRole="button">
            <Ionicons name="arrow-undo-outline" size={15} color="#0369a1" />
            <Text style={st.linkText}>{t(entry.action === 'DELETE' ? 'journal.restore' : 'journal.revert')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** Many changes by one hand in one go: said once, opened by a tap. */
export function JournalSeries({
  entries,
  looks,
  first,
  ...shared
}: Shared & { entries: JournalEntry[]; /** Looks, not changes. */ looks?: boolean; first: boolean }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const newest = entries[0];
  const said = entries.map((e) => journalSentence(e, shared.names, t, i18n.language));
  const kinds = new Set(entries.map((e) => e.entityType));
  const word =
    kinds.size === 1
      ? t(`journal.sections.${newest.entityType}`, { defaultValue: newest.entityType })
      : t(`journal.groups.${sectionOf(newest.entityType)}`);
  const count = entries.length;

  // Which meetings; where there are none, whom it was about.
  const meetings = [
    ...new Set(entries.map((e) => (e.context?.eventType ? e.context.day : undefined)).filter((d): d is string => !!d)),
  ].sort();
  const people = [...new Set(said.map((x) => x.about))];
  const summary = looks
    ? null
    : meetings.length
      ? t(meetings.length === 1 ? 'journal.seriesMeeting' : 'journal.seriesMeetings', {
          days:
            meetings.length <= DAYS_LISTED
              ? formatDayList(meetings, i18n.language)
              : formatDayRange(meetings[0], meetings[meetings.length - 1], i18n.language),
        })
      : people.length > 1 || people[0] !== word
        ? people.slice(0, 3).join(', ') +
          (people.length > 3 ? ` ${t('journal.andMore', { count: people.length - 3 })}` : '')
        : null;
  const who = [...new Set(said.map((x) => x.by))];
  const from = time(entries[count - 1].occurredAt, i18n.language);
  const to = time(newest.occurredAt, i18n.language);
  // Taken away or published: said by that name, never as «changes».
  const title = looks
    ? t('journal.looks', { count })
    : newest.action === 'DELETE' || newest.action === 'PUBLISH'
      ? `${word} · ${t(`journal.done.${newest.action}`)}: ${count}`
      : t('journal.series', { count, section: word });
  const span = from !== to ? `${from}–${to}` : to;

  return (
    <View style={!first && st.divided} testID={looks ? 'journal-looks' : 'journal-series'}>
      <Pressable
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [st.row, pressed && st.pressed]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        accessibilityLabel={[title, summary, who.join(', '), span].filter(Boolean).join('. ')}
      >
        {looks ? <Mark icon="eye-outline" tone="#64748b" /> : <Mark entityType={newest.entityType} />}
        <View style={st.body}>
          <View style={st.head}>
            <Text style={st.title}>{title}</Text>
            <Text style={st.time}>{to}</Text>
          </View>
          {summary ? <Text style={st.sub}>{summary}</Text> : null}
          <Text style={st.by}>
            {who.join(', ')}
            {from !== to ? ` · ${from}–${to}` : ''}
          </Text>
          <View style={st.link}>
            <Text style={st.linkText}>{open ? t('journal.fold') : t('journal.unfold')}</Text>
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color="#0369a1" />
          </View>
        </View>
      </Pressable>
      {open ? (
        <View style={st.inside}>
          {entries.map((e, i) => (
            <JournalRow key={e.id} entry={e} first={i === 0} inside={!looks || who.length === 1} {...shared} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Line({ line }: { line: JournalLine }) {
  const { t } = useTranslation();
  const none = t('journal.noValue');
  const yesNo = line.was === t('common.yes') || line.was === t('common.no');
  return (
    <Text style={st.sub}>
      {line.label}
      {line.valuesKept && line.now !== null ? (
        <>
          {': '}
          <Text style={st.now}>{line.now}</Text>
          {line.was !== null && line.was !== none && !yesNo ? ` (${t('journal.earlierInline', { value: line.was })})` : ''}
        </>
      ) : null}
    </Text>
  );
}

function Mark({ entityType, icon, tone }: { entityType?: string; icon?: Glyph; tone?: string }) {
  const colour = tone ?? toneOf(entityType ?? '');
  return (
    <View style={[st.mark, { backgroundColor: `${colour}1f` }]}>
      <Ionicons name={icon ?? (iconOf(entityType ?? '') as Glyph)} size={17} color={colour} />
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 13 },
  divided: { borderTopWidth: 1, borderTopColor: '#e8edf3' },
  pressed: { opacity: 0.65 },
  mark: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  title: { flex: 1, minWidth: 0, fontFamily: 'Manrope_700Bold', fontSize: 15, lineHeight: 21, color: '#0f172a' },
  titleInside: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, lineHeight: 20 },
  time: { fontFamily: 'Manrope_600SemiBold', fontSize: 12.5, lineHeight: 21, color: '#64748b' },
  sub: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, lineHeight: 19, color: '#475569', marginTop: 2 },
  now: { fontFamily: 'Manrope_600SemiBold', color: '#0f172a' },
  // A refusal, a database leaving the server: the reason this screen exists.
  notable: { color: '#b45309', fontFamily: 'Manrope_600SemiBold' },
  by: { fontFamily: 'Manrope_500Medium', fontSize: 13, lineHeight: 18, color: '#64748b', marginTop: 4 },
  restored: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#15803d', marginTop: 4 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', marginTop: 7, minHeight: 24 },
  linkText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: '#0369a1' },
  inside: { marginLeft: 15, paddingLeft: 14, borderLeftWidth: 2, borderLeftColor: '#e2e8f0', marginBottom: 12 },
});
