import { useEffect, useMemo, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import 'dayjs/locale/ru';
import 'dayjs/locale/de';
import { JournalEntry, journalApi } from '../../../lib/api';
import { groupJournal, lastSeriesOpen } from '../../../lib/journal-groups';
import { JOURNAL_SECTIONS, sectionOf } from '../../../lib/journal-words';
import { EMPTY_QUERY, JournalFilters, type JournalQuery } from '../../../components/journal/JournalFilters';
import { JournalRow, JournalSeries } from '../../../components/journal/JournalRow';
import { RevertSheet } from '../../../components/journal/RevertSheet';
import { useAuth } from '../../../lib/auth';
import { failsScreen } from '../../../lib/screen-failure';

const PAGE = 100;
/** Pages asked for by themselves while a series goes on: five hundred lines. */
const MOST_BY_ITSELF = 5;

/**
 * The change journal, for administrators.
 *
 * It is read with a question in mind — "who put Peter on the microphone",
 * "what changed last week" — so the question stands on top (JournalFilters)
 * and each line begins with its answer (lib/journal-entry.ts). A run of
 * changes by one hand is one line that opens (lib/journal-groups.ts).
 *
 * The words are put together here, not on the server: the app speaks three
 * languages and this screen must not be the one that only speaks Russian.
 */
export default function JournalScreen() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const wide = useWindowDimensions().width >= 768;
  const mayRevert = user?.role === 'admin';
  const [revertFor, setRevertFor] = useState<JournalEntry | null>(null);
  // One person's entries, from «Вся история» on the users screen (R-25).
  const params = useLocalSearchParams<{ person?: string; personName?: string }>();
  const [ask, setAsk] = useState<JournalQuery>(() => ({
    ...EMPTY_QUERY,
    person:
      typeof params.person === 'string' && params.person
        ? { id: params.person, name: typeof params.personName === 'string' ? params.personName : '' }
        : null,
  }));

  const query = useInfiniteQuery({
    throwOnError: failsScreen,
    queryKey: ['journal', 'list', ask],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      journalApi.list({
        limit: PAGE,
        before: pageParam,
        entityType: ask.section ? JOURNAL_SECTIONS[ask.section].join(',') : undefined,
        restorable: ask.restorable ? '1' : undefined,
        personId: ask.person && !ask.byHim ? ask.person.id : undefined,
        doneBy: ask.person && ask.byHim ? ask.person.id : ask.author?.id,
        from: ask.from ? dayjs(ask.from).startOf('day').toISOString() : undefined,
        to: ask.from ? dayjs(ask.to ?? ask.from).add(1, 'day').startOf('day').toISOString() : undefined,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: mayRevert,
  });

  const entries = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  // Names arrive per page; merged, an entry of page 3 can still name a
  // person first seen on page 1.
  const names = useMemo(
    () => Object.assign({}, ...(query.data?.pages ?? []).map((p) => p.names ?? {})) as Record<string, string>,
    [query.data],
  );
  const days = useMemo(
    // What can be put back is looked for one by one, by its button.
    () => groupJournal(entries, (iso) => dayjs(iso).format('YYYY-MM-DD'), sectionOf, ask.restorable),
    [entries, ask.restorable],
  );

  const pages = query.data?.pages.length ?? 0;
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage || isFetchNextPageError) return;
    if (ask.restorable) return;
    if (pages % MOST_BY_ITSELF !== 0 && lastSeriesOpen(entries, sectionOf)) void fetchNextPage();
  }, [ask.restorable, entries, pages, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  const dayLabel = (key: string) => {
    const day = dayjs(key);
    const today = dayjs().startOf('day');
    if (day.isSame(today, 'day')) return t('journal.today');
    if (day.isSame(today.subtract(1, 'day'), 'day')) return t('journal.yesterday');
    return day.locale(i18n.language).format(i18n.language.startsWith('de') ? 'dddd, D. MMMM YYYY' : 'dddd, D MMMM YYYY');
  };
  const asked = Object.values(ask).some(Boolean);
  const shared = { names, mayRevert, onRevert: setRevertFor };

  return (
    // keyboard-ok: the only field, a name to look for, is in a sheet of its own
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <JournalFilters query={ask} onChange={setAsk} wide={wide} />

      {query.isLoading ? (
        <ActivityIndicator style={{ marginTop: 32 }} />
      ) : query.isError && !query.data ? (
        <Text style={styles.nothing}>{t('journal.loadFailed')}</Text>
      ) : days.length === 0 ? (
        <Text style={styles.nothing}>
          {t(
            ask.restorable
              ? 'journal.emptyRestorable'
              : asked
                ? 'journal.emptyAsked'
                : 'journal.empty',
          )}
        </Text>
      ) : (
        days.map(({ day, items }) => (
          <View key={day} style={styles.day}>
            <Text style={styles.dayLabel} accessibilityRole="header">
              {dayLabel(day)}
            </Text>
            <View style={styles.card}>
              {items.map((item, index) =>
                item.type === 'one' ? (
                  <JournalRow key={item.key} entry={item.entry} first={index === 0} {...shared} />
                ) : (
                  <JournalSeries
                    key={item.key}
                    entries={item.entries}
                    looks={item.type === 'looks'}
                    first={index === 0}
                    {...shared}
                  />
                ),
              )}
            </View>
          </View>
        ))
      )}

      {revertFor ? <RevertSheet entry={revertFor} names={names} onClose={() => setRevertFor(null)} /> : null}

      {hasNextPage ? (
        <Pressable
          style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}
          onPress={() => void fetchNextPage()}
          disabled={isFetchingNextPage}
          accessibilityRole="button"
        >
          {isFetchingNextPage ? <ActivityIndicator /> : <Text style={styles.moreText}>{t('journal.loadMore')}</Text>}
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f1f5f9' },
  content: { paddingBottom: 40 },
  nothing: {
    fontFamily: 'Manrope_400Regular',
    color: '#64748b',
    fontSize: 14.5,
    textAlign: 'center',
    marginTop: 40,
    paddingHorizontal: 24,
  },
  day: { marginTop: 18 },
  dayLabel: { fontSize: 14, color: '#475569', fontFamily: 'Manrope_700Bold', marginLeft: 16, marginBottom: 7 },
  card: { backgroundColor: '#fff', marginHorizontal: 12, borderRadius: 14, paddingHorizontal: 13 },
  more: {
    marginTop: 16,
    marginHorizontal: 12,
    minHeight: 46,
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    alignItems: 'center',
  },
  moreText: { color: '#0e7490', fontFamily: 'Manrope_700Bold', fontSize: 14.5 },
});
