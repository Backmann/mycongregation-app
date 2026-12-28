import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { extractErrorMessage, journalApi } from '../../lib/api';
import { ariaPressed } from '../../lib/aria';
import { formatDayRange } from '../../lib/date-range';
import { JOURNAL_SECTIONS, SECTION_TONE, type JournalSection } from '../../lib/journal-words';
import { KeyboardScroll } from '../KeyboardScroll';
import { MonthCalendar } from '../MonthCalendar';
import { SegmentedControl } from '../SegmentedControl';
import { Sheet } from '../Sheet';

export interface Named {
  id: string;
  name: string;
  /** No longer in the congregation. */
  left?: boolean;
}
export interface JournalQuery {
  person: Named | null;
  /** What the person did, instead of what was done about him. */
  byHim: boolean;
  section: JournalSection | null;
  author: Named | null;
  /** Local days, both included; `to` still empty: the first day alone. */
  from: string | null;
  to: string | null;
  restorable: boolean;
}
export const EMPTY_QUERY: JournalQuery = {
  person: null,
  byHim: false,
  section: null,
  author: null,
  from: null,
  to: null,
  restorable: false,
};

type Open = 'person' | 'section' | 'author' | 'when' | null;
const SECTIONS = Object.keys(JOURNAL_SECTIONS) as JournalSection[];

/**
 * A journal is opened with a question — who put him there, what changed last
 * week — so it is asked for by person, section, author and day (R-03, step 2).
 * The server knew most of it; the screen offered one row of sections.
 */
export function JournalFilters({
  query,
  onChange,
  wide,
}: {
  query: JournalQuery;
  onChange: (q: JournalQuery) => void;
  wide: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<Open>(null);
  const set = (part: Partial<JournalQuery>) => onChange({ ...query, ...part });
  const pick = (part: Partial<JournalQuery>) => {
    set(part);
    setOpen(null);
  };
  // Not the congregation's list: it leaves out those who left, and theirs is
  // the history most often asked for.
  const roster = useQuery({
    queryKey: ['journal', 'people'],
    queryFn: () => journalApi.people(),
    enabled: open === 'person',
    staleTime: 5 * 60 * 1000,
  });
  const authors = useQuery({
    queryKey: ['journal', 'authors'],
    queryFn: () => journalApi.authors(),
    enabled: open === 'author',
    staleTime: 5 * 60 * 1000,
  });
  const people = useMemo<Named[]>(
    () => (roster.data ?? []).map((p) => ({ id: p.id, name: p.name, left: p.left })),
    [roster.data],
  );
  const today = dayjs().format('YYYY-MM-DD');
  const ago = (days: number) => dayjs().subtract(days, 'day').format('YYYY-MM-DD');
  const when = query.from ? formatDayRange(query.from, query.to ?? query.from, i18n.language, { month: 'short' }) : null;
  const variant = wide ? 'centered' : 'bottom';

  return (
    <View style={s.wrap}>
      <View style={s.person}>
        <Pressable
          onPress={() => setOpen('person')}
          style={({ pressed }) => [s.personPress, pressed && s.pressed]}
          accessibilityRole="button"
          accessibilityLabel={query.person?.name ?? t('journal.filters.person')}
          testID="journal-person"
        >
          <Ionicons name="search" size={18} color="#64748b" />
          <Text style={[s.personText, query.person && s.personChosen]} numberOfLines={1}>
            {query.person?.name ?? t('journal.filters.person')}
          </Text>
        </Pressable>
        {query.person ? (
          <Clear label={t('journal.filters.clearOne', { what: query.person.name })} onPress={() => set({ person: null, byHim: false })} />
        ) : null}
      </View>
      {query.person ? (
        <SegmentedControl
          segments={[
            { key: 'about', label: t('journal.filters.aboutPerson') },
            { key: 'by', label: t('journal.filters.byPerson') },
          ]}
          value={query.byHim ? 'by' : 'about'}
          // His own changes leave no room for another author.
          onChange={(k) => set({ byHim: k === 'by', author: k === 'by' ? null : query.author })}
        />
      ) : null}
      <View style={s.chips}>
        <Chip
          label={query.section ? t(`journal.groups.${query.section}`) : t('journal.filters.section')}
          on={!!query.section}
          onPress={() => setOpen('section')}
          onClear={() => set({ section: null })}
        />
        {query.byHim ? null : (
          <Chip
            label={query.author?.name ?? t('journal.filters.author')}
            on={!!query.author}
            onPress={() => setOpen('author')}
            onClear={() => set({ author: null })}
          />
        )}
        <Chip
          label={when ?? t('journal.filters.when')}
          on={!!when}
          onPress={() => setOpen('when')}
          onClear={() => set({ from: null, to: null })}
        />
        <Pressable
          onPress={() => set({ restorable: !query.restorable })}
          style={({ pressed }) => [s.chip, query.restorable && s.chipOn, pressed && s.pressed]}
          accessibilityRole="switch"
          accessibilityState={{ checked: query.restorable }}
          aria-checked={query.restorable}
        >
          <Ionicons name="arrow-undo-outline" size={16} color={query.restorable ? '#0e7490' : '#475569'} />
          <Text style={[s.chipText, query.restorable && s.chipTextOn]}>{t('journal.filterRestorable')}</Text>
        </Pressable>
      </View>

      <Sheet
        visible={open === 'person'}
        onClose={() => setOpen(null)}
        title={t('journal.filters.person')}
        variant={wide ? 'centered' : 'full'}
        fills
      >
        <KeyboardScroll style={s.scroll} contentContainerStyle={s.scrollIn}>
          <NameList
            people={people}
            loading={roster.isLoading}
            error={roster.error}
            chosen={query.person?.id}
            onPick={(p) => pick({ person: { id: p.id, name: p.name }, byHim: false })}
          />
        </KeyboardScroll>
      </Sheet>
      <Sheet visible={open === 'author'} onClose={() => setOpen(null)} title={t('journal.filters.author')} variant={variant}>
        <NameList
          people={(authors.data ?? []).map((p) => ({ id: p.id, name: p.name ?? '' }))}
          loading={authors.isLoading}
          error={authors.error}
          chosen={query.author?.id}
          onPick={(author) => pick({ author })}
        />
      </Sheet>
      <Sheet visible={open === 'section'} onClose={() => setOpen(null)} title={t('journal.filters.section')} variant={variant}>
        <View style={s.list}>
          {SECTIONS.map((key) => (
            <Choice
              key={key}
              label={t(`journal.groups.${key}`)}
              dot={SECTION_TONE[JOURNAL_SECTIONS[key][0]] ?? '#64748b'}
              on={query.section === key}
              onPress={() => pick({ section: key })}
            />
          ))}
        </View>
      </Sheet>
      <Sheet visible={open === 'when'} onClose={() => setOpen(null)} title={t('journal.filters.when')} variant={variant}>
        <View style={s.presets}>
          {(
            [
              ['today', today, today],
              ['week', ago(6), today],
              ['month', ago(29), today],
              ['ever', null, null],
            ] as const
          ).map(([key, from, to]) => {
            const on = query.from === from && query.to === to;
            return (
              <Pressable
                key={key}
                onPress={() => pick({ from, to })}
                style={({ pressed }) => [s.chip, on && s.chipOn, pressed && s.pressed]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                {...ariaPressed(on)}
              >
                <Text style={[s.chipText, on && s.chipTextOn]}>{t(`journal.filters.presets.${key}`)}</Text>
              </Pressable>
            );
          })}
        </View>
        <MonthCalendar
          mode="range"
          compact
          hidePresets
          start={query.from}
          end={query.to}
          locale={i18n.language}
          // The second end stays open until it is chosen: with both set, the
          // next tap began a new span and no span could be picked at all.
          onChange={({ start, end }) => set({ from: start, to: end })}
        />
      </Sheet>
    </View>
  );
}

function Chip({ label, on, onPress, onClear }: { label: string; on: boolean; onPress: () => void; onClear: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={[s.chip, on && s.chipOn, on && s.chipWithClear]}>
      <Pressable onPress={onPress} style={({ pressed }) => [s.chipPress, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel={label}>
        <Text style={[s.chipText, on && s.chipTextOn]} numberOfLines={1}>
          {label}
        </Text>
        {on ? null : <Ionicons name="chevron-down" size={15} color="#475569" />}
      </Pressable>
      {on ? <Clear label={t('journal.filters.clearOne', { what: label })} onPress={onClear} /> : null}
    </View>
  );
}

function Clear({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={s.clear} hitSlop={6} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name="close" size={17} color="#0e7490" />
    </Pressable>
  );
}

function Choice({ label, on, dot, onPress }: { label: string; on: boolean; dot?: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.choice, on && s.choiceOn, pressed && s.pressed]}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
    >
      {dot ? <View style={[s.dot, { backgroundColor: dot }]} /> : null}
      <Text style={s.choiceText}>{label}</Text>
      {on ? <Ionicons name="checkmark-circle" size={21} color="#0e7490" /> : null}
    </Pressable>
  );
}

function NameList({
  people,
  loading,
  error,
  chosen,
  onPick,
}: {
  people: Named[];
  loading: boolean;
  error: unknown;
  chosen?: string;
  onPick: (p: Named) => void;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState('');
  const needle = typed.trim().toLowerCase();
  const found = needle ? people.filter((p) => needle.split(/\s+/).every((w) => p.name.toLowerCase().includes(w))) : people;
  return (
    <View>
      <View style={s.search}>
        <Ionicons name="search" size={17} color="#64748b" />
        <TextInput
          value={typed}
          onChangeText={setTyped}
          placeholder={t('journal.filters.find')}
          placeholderTextColor="#64748b"
          style={s.searchInput}
          accessibilityLabel={t('journal.filters.find')}
          autoCorrect={false}
        />
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginVertical: 24 }} />
      ) : error ? (
        <Text style={s.empty}>{extractErrorMessage(error)}</Text>
      ) : found.length === 0 ? (
        <Text style={s.empty}>{t('journal.filters.nobody')}</Text>
      ) : (
        <View style={s.list}>
          {found.map((p) => (
            <Choice key={p.id} label={p.left ? `${p.name} · ${t('journal.filters.left')}` : p.name} on={p.id === chosen} onPress={() => onPick(p)} />
          ))}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { paddingHorizontal: 12, paddingTop: 12, gap: 10 },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 12,
    minHeight: 46,
    paddingRight: 6,
  },
  personPress: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 13, minHeight: 44 },
  personText: { flex: 1, minWidth: 0, fontFamily: 'Manrope_500Medium', fontSize: 15, color: '#64748b' },
  personChosen: { color: '#0f172a', fontFamily: 'Manrope_700Bold' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    maxWidth: '100%',
    paddingHorizontal: 13,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#fff',
  },
  chipOn: { borderColor: '#0e7490', backgroundColor: '#ecfeff' },
  chipWithClear: { paddingRight: 5 },
  chipPress: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 38, flexShrink: 1 },
  chipText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: '#334155', flexShrink: 1 },
  chipTextOn: { color: '#0e7490' },
  clear: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.65 },
  scroll: { flex: 1 },
  scrollIn: { padding: 16, paddingBottom: 28 },
  list: { gap: 6, marginTop: 4 },
  choice: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#fff',
  },
  choiceOn: { borderColor: '#0e7490', backgroundColor: '#ecfeff' },
  choiceText: { flex: 1, minWidth: 0, fontFamily: 'Manrope_600SemiBold', fontSize: 14.5, color: '#0f172a' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 12,
    paddingHorizontal: 12,
    marginBottom: 10,
    backgroundColor: '#fff',
  },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 6, fontFamily: 'Manrope_500Medium', fontSize: 15, color: '#0f172a' },
  empty: { fontFamily: 'Manrope_500Medium', fontSize: 14, color: '#64748b', textAlign: 'center', marginVertical: 24 },
});
