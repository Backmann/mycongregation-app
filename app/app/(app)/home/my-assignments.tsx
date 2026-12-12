import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useState } from 'react';
import { capitalizeFirst } from '../../../lib/relative-time';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import {
  meApi,
  meetingSettingsApi,
  MyAssignmentItem,
  specialEventsApi,
} from '../../../lib/api';
import {
  myPartLine,
  RefinedTask,
  refineMyTasks,
  taskMeta,
  taskSubsectionLabel,
  taskTitle,
  taskVisual,
} from '../../../lib/my-tasks';
import { addDays, formatDateISO, startOfWeekMonday } from '../../../lib/dates';
import { formatDayRange } from '../../../lib/date-range';
import { WindowsPlanDialog } from '../../../components/WindowsPlan';
import { FieldNotice } from '../../../components/FieldNotice';
import { KeptNotice, LoadFailed } from '../../../components/ConnectionState';
import { sessionVerdict } from '../../../lib/session-verdict';
import { useMeetingMoves } from '../../../lib/useMeetingMoves';
import { MovedMark } from '../../../components/MovedMark';
import { ChangeMark } from '../../../components/ChangeMark';

function weekHeaderLabel(weekStartISO: string, locale: string): string {
  // As the language writes a span (lib/date-range.ts): «19–OCTOBER 25» was
  // the Russian order in English (walk, 23 October 2026).
  const end = formatDateISO(addDays(new Date(`${weekStartISO}T00:00:00`), 6));
  return formatDayRange(weekStartISO, end, locale, { year: 'never' });
}

/** One "meeting card": tasks sharing a date + event/kind, in program order. */
interface TaskGroup {
  key: string;
  rows: RefinedTask[];
}

/** A whole week: its Monday ISO plus the meeting/cleaning cards within it. */
interface WeekBlock {
  weekISO: string;
  groups: TaskGroup[];
}

/**
 * Build week blocks, and within each week group consecutive tasks into cards
 * by date + eventType/kind (meeting parts and their duties land in the same
 * card; cleaning gets its own). `refined` is already sorted by date then
 * partOrder, so a simple run-length grouping preserves order.
 */
function buildWeeks(refined: RefinedTask[]): WeekBlock[] {
  const weeks: WeekBlock[] = [];
  for (const r of refined) {
    const weekISO = formatDateISO(
      startOfWeekMonday(new Date(`${r.dateISO}T00:00:00`)),
    );
    const groupKey = `${r.dateISO}|${r.item.eventType ?? r.item.kind}`;

    let week = weeks[weeks.length - 1];
    if (!week || week.weekISO !== weekISO) {
      week = { weekISO, groups: [] };
      weeks.push(week);
    }
    const lastGroup = week.groups[week.groups.length - 1];
    if (lastGroup && lastGroup.key === groupKey) {
      lastGroup.rows.push(r);
    } else {
      week.groups.push({ key: groupKey, rows: [r] });
    }
  }
  return weeks;
}

export default function MyAssignmentsScreen() {
  const { t, i18n } = useTranslation();
  const todayISO = formatDateISO(new Date());
  // Окна недели для модалки плана зала (открывается из строки уборки).
  const [planWindows, setPlanWindows] = useState<number[] | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['meeting-settings'],
    queryFn: () => meetingSettingsApi.getOverview(),
    staleTime: 5 * 60 * 1000,
  });
  const versions = overviewQuery.data?.versions ?? [];

  // Needed to place a meeting on the day it is actually held: a circuit visit
  // moves the midweek one, and a convention week has none.
  const moves = useMeetingMoves();
  const eventsQuery = useQuery({
    queryKey: ['special-events'],
    queryFn: () => specialEventsApi.fromThisWeek(),
    staleTime: 5 * 60 * 1000,
  });

  const tasksQuery = useQuery({
    queryKey: ['me', 'assignments'],
    queryFn: () => meApi.assignments(),
    retry: false,
    staleTime: 60 * 1000,
  });

  // The events decide which meetings are held; without them a convention week
  // would show its parts as ordinary for a moment.
  const isLoading =
    tasksQuery.isLoading || overviewQuery.isLoading || eventsQuery.isLoading;
  const refreshing = tasksQuery.isRefetching || overviewQuery.isRefetching;
  const onRefresh = () => {
    tasksQuery.refetch();
    overviewQuery.refetch();
    eventsQuery.refetch();
  };
  // NOTHING CAME, AND NOTHING IS KEPT (8 October 2026). This screen used to
  // read «Назначений на ближайшие недели нет» whenever the list failed to
  // load — in a hall with no signal, to a brother who was the chairman that
  // evening. A failure is now said as one.
  const failedQuery = [tasksQuery, overviewQuery].find((q) => q.isError && q.data === undefined);

  const refined = refineMyTasks(
    tasksQuery.data?.items ?? [],
    versions,
    todayISO,
    eventsQuery.data ?? [],
    moves,
  );
  const weeks = buildWeeks(refined);

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        <KeptNotice
          queries={[tasksQuery, overviewQuery, eventsQuery]}
          onRetry={onRefresh}
          style={{ marginHorizontal: 0, marginTop: 0, marginBottom: 12 }}
        />
        {isLoading ? (
          <ActivityIndicator size="large" style={{ marginTop: 32 }} />
        ) : failedQuery ? (
          <LoadFailed
            style={{ marginHorizontal: 0 }}
            onRetry={onRefresh}
            unreachable={sessionVerdict(failedQuery.error) === 'unreachable'}
          />
        ) : refined.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons
              name="checkmark-done-circle-outline"
              size={40}
              color="#94a3b8"
            />
            <Text style={styles.emptyText}>
              {t('home.myTasksScreen.empty')}
            </Text>
          </View>
        ) : (
          weeks.map((w) => (
            <View key={w.weekISO} style={styles.weekBlock}>
              <Text style={styles.weekHeader}>
                {weekHeaderLabel(w.weekISO, i18n.language)}
              </Text>
              {w.groups.map((g) => {
                const head = g.rows[0];
                const v = taskVisual(head.item);
                return (
                  <View
                    key={g.key}
                    style={[styles.card, { borderLeftColor: v.color }]}
                  >
                    <View style={[styles.cardHead, { backgroundColor: v.bg }]}>
                      <Ionicons
                        name={v.icon as never}
                        size={15}
                        color={v.color}
                        style={{ marginRight: 8 }}
                      />
                      {/* Whole, never cut: in German the date, the hour and
                          the meeting's name did not fit one line on a phone
                          (CI screen check, 10 November). */}
                      <Text style={[styles.cardHeadText, { color: v.color }]}>
                        {taskMeta(head, t, i18n.language)}
                      </Text>
                    </View>
                    {head.movedFrom?.date ? (
                      <View style={styles.movedWrap}>
                        <MovedMark
                          mode="from"
                          dateISO={head.movedFrom.date}
                          time={head.movedFrom.time}
                          compact
                        />
                      </View>
                    ) : null}
                    {g.rows.map((r, idx) => (
                      <View
                        key={`${r.item.kind}-${idx}-${r.dateISO}`}
                        style={[
                          styles.partRow,
                          idx > 0 && styles.rowBorder,
                          r.notHeldBy !== undefined && styles.notHeldRow,
                        ]}
                      >
                        {/* The meeting is not held (a convention, the
                            Memorial, an event that replaces it): the part
                            stays, muted, with the reason — so a wrongly
                            entered event is seen, not silently obeyed. */}
                        {r.notHeldBy !== undefined ? (
                          <Text style={styles.notHeldNote}>
                            {r.notHeldBy
                              ? t('home.notHeld.withEvent', { event: r.notHeldBy.title })
                              : t('home.notHeld.plain')}
                          </Text>
                        ) : null}
                        {taskSubsectionLabel(r.item, t) ? (
                          <Text style={styles.subsection}>
                            {taskSubsectionLabel(r.item, t)}
                          </Text>
                        ) : r.item.kind === 'duty' ? (
                          <Text style={[styles.subsection, styles.dutyLabel]}>
                            {t('home.rowKind.duty')}
                          </Text>
                        ) : null}
                        {/* Named as on the Home card: the whole name of the
                            reader's part, «— помощник», the pair on its own
                            line — «в паре: …» needs no case to agree. */}
                        <Text style={styles.title}>
                          {r.item.kind === 'meeting'
                            ? myPartLine(r.item, t).label
                            : taskTitle(r.item, t)}
                        </Text>
                        {r.item.kind === 'meeting' && myPartLine(r.item, t).topic ? (
                          <Text style={styles.topic}>
                            «{myPartLine(r.item, t).topic}»
                          </Text>
                        ) : null}
                        {r.item.kind === 'meeting' && myPartLine(r.item, t).note ? (
                          <Text style={styles.note}>{myPartLine(r.item, t).note}</Text>
                        ) : null}
                        {r.item.kind === 'meeting' && r.item.partnerName ? (
                          <Text style={styles.pair}>
                            {t('home.next.pair', { name: r.item.partnerName })}
                          </Text>
                        ) : null}
                        {/* With whom is a fact; agreeing on preparing in the
                            app is gone (Lionel, 19 November 2026: unused,
                            and its «не получится» read as refusing a part). */}
                        {/* When and where — shown for a visit because that is
                            what a man needs before setting off, and the screen
                            gave neither. Only where the server sends them, so
                            nothing else gains an empty line. */}
                        {r.item.kind === 'field_service' &&
                        (r.item.time || r.item.location) ? (
                          <Text style={styles.whereWhen}>
                            {[r.item.time, r.item.location]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        ) : null}
                        {r.item.kind === 'field_service' ? (
                          <FieldNotice text={r.item.notice} />
                        ) : null}
                        <ChangeMark ids={[r.item.agendaId]} />
                        {r.item.kind === 'cleaning' ? (
                          <CleaningRowExtras
                            item={r.item}
                            locale={i18n.language}
                            onShowPlan={(w) => setPlanWindows(w)}
                          />
                        ) : null}
                      </View>
                    ))}
                  </View>
                );
              })}
            </View>
          ))
        )}
      </ScrollView>

      <WindowsPlanDialog windows={planWindows} onClose={() => setPlanWindows(null)} />
    </View>
  );
}

/**
 * Action links under a cleaning row: the illustrated guide opened on the
 * matching frequency, the hall plan with this week's windows (weekly slot),
 * and the planned date/time of the general cleaning.
 */
function CleaningRowExtras({
  item,
  locale,
  onShowPlan,
}: {
  item: MyAssignmentItem;
  locale: string;
  onShowPlan: (windows: number[]) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const freq =
    item.label === 'after_meeting'
      ? 'zsk'
      : item.label === 'general'
        ? 'yearly'
        : 'weekly';
  const planned = item.thoroughPlannedAt;

  return (
    <View style={styles.cleaningExtras}>
      {/* Marked «Убрано» — said here as on the card (12 December 2026). */}
      {item.doneAt ? (
        <Text style={styles.cleaningDone}>{t('cleaningHall.doneMark')}</Text>
      ) : null}
      {item.label === 'general' && planned ? (
        <Text style={styles.cleaningPlanned}>
          {/* Первая буква, а не каждое слово: месяц стоит не первым. */}
          {capitalizeFirst(
            new Date(planned).toLocaleDateString(locale, {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
            }),
          )}
          {', '}
          {new Date(planned).toLocaleTimeString(locale, {
            hour: '2-digit', hour12: false,
            minute: '2-digit',
          })}
        </Text>
      ) : null}
      <View style={styles.cleaningLinks}>
        <Pressable
          style={styles.cleaningLink}
          onPress={() => router.push(`/cleaning/guide?freq=${freq}`)}
          hitSlop={6}
        >
          <Ionicons name="book-outline" size={13} color="#0369a1" />
          <Text style={styles.cleaningLinkText}>
            {t(`cleaning.guideLinks.${freq}`)}
          </Text>
        </Pressable>
        {item.label === 'thorough' && item.windows?.length ? (
          <Pressable
            style={styles.cleaningLink}
            onPress={() => onShowPlan(item.windows!)}
            hitSlop={6}
          >
            <Ionicons name="map-outline" size={13} color="#0369a1" />
            <Text style={styles.cleaningLinkText}>
              {t('cleaning.windows.map')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f1f5f9' },
  cleaningExtras: { marginTop: 6, gap: 6 },
  cleaningDone: {
    alignSelf: 'flex-start',
    fontSize: 12,
    lineHeight: 18,
    fontFamily: 'Manrope_700Bold',
    color: '#166534',
    backgroundColor: '#dcfce7',
    borderRadius: 999,
    paddingHorizontal: 9,
    overflow: 'hidden',
  },
  cleaningPlanned: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    color: '#0f172a',
  },
  cleaningLinks: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  cleaningLink: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  cleaningLinkText: { fontSize: 12.5, fontFamily: 'Manrope_600SemiBold', color: '#0369a1' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 16,
    gap: 10,
    maxWidth: 460,
    width: '100%',
    alignSelf: 'center',
  },
  modalTitle: { fontSize: 16, fontFamily: 'Manrope_800ExtraBold', color: '#0f172a' },
  modalClose: {
    alignSelf: 'flex-end',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
  },
  modalCloseText: { fontSize: 13.5, fontFamily: 'Manrope_700Bold', color: '#334155' },
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  weekBlock: { marginBottom: 18 },
  weekHeader: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    marginBottom: 10,
    overflow: 'hidden',
    borderLeftWidth: 4,
    borderLeftColor: '#0ea5e9',
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  cardHeadText: {
    flex: 1,
    fontSize: 12.5,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#0369a1',
  },
  partRow: {
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  dutyLabel: { color: '#0d9488' },
  subsection: {
    fontSize: 11,
    fontFamily: 'Manrope_700Bold',
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 2,
  },
  whereWhen: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 13,
    color: '#475569',
    marginTop: 2,
  },
  title: { fontSize: 15, fontFamily: 'Manrope_600SemiBold', color: '#0f172a' },
  notHeldRow: { opacity: 0.6 },
  movedWrap: { paddingHorizontal: 14 },
  notHeldNote: {
    fontSize: 12,
    fontFamily: 'Manrope_600SemiBold',
    color: '#b45309',
    marginBottom: 2,
  },
  topic: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#475569', marginTop: 2, lineHeight: 19 },
  note: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: '#334155', marginTop: 3, lineHeight: 19 },
  pair: {
    fontFamily: 'Manrope_400Regular',
    alignSelf: 'flex-start',
    marginTop: 6,
    fontSize: 12.5,
    color: '#1d4ed8',
    backgroundColor: '#eff6ff',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  emptyBox: { alignItems: 'center', marginTop: 48, gap: 10 },
  emptyText: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#64748b', textAlign: 'center' },
});
