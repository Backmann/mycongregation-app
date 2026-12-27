import { groupInSentence } from '../../../lib/group-name';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Stack, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { KeyboardScroll } from '../../../components/KeyboardScroll';
import { LoadFailure } from '../../../components/LoadFailure';
import { NoAccess } from '../../../components/NoAccess';
import { GiveDays, useGiveDays } from '../../../components/territories/GiveDays';
import { AssignmentSheet, type AssignmentAction } from '../../../components/territories/AssignmentSheet';
import { HandOver } from '../../../components/territories/HandOver';
import { HolderSheet } from '../../../components/territories/HolderSheet';
import { PrintMapSheet } from '../../../components/territories/PrintMapSheet';
import { HistoryFeed } from '../../../components/territories/HistoryFeed';
import { HeldActions, useEndNow } from '../../../components/territories/HeldActions';
import { TransferSheet } from '../../../components/territories/TransferSheet';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { failsScreen } from '../../../lib/screen-failure';
import {
  extractErrorMessage,
  territoriesApi,
  type TerritoryCategory,
  type TerritoryDesk,
  type TerritoryAssignmentRow,
  type TerritoryRow,
} from '../../../lib/api';
import {
  attentionOf,
  entriesOf,
  freeFor,
  nearFirst,
  searchDesk,
  takeBackOf,
  yearOf,
  type DeskEntry,
  type DeskOut,
} from '../../../lib/desk';
import { NEAR_KM, kmWords } from '../../../lib/whom-to-give';
import { daysBetween, formatDayShort } from '../../../lib/territory-view';
import { BRAND, INK, LINE, MUTED } from '../../../components/reports/ReportBits';

const LATE = '#c2410c';
const SOON = '#b45309';
const OK = '#15803d';
const BG = '#f1f5f9';

type Step =
  | { at: 'home' }
  | { at: 'person'; key: string }
  | { at: 'give'; key: string }
  | {
      at: 'handover';
      key: string;
      assignmentId: string;
      territoryId: string;
      number: string;
      dueOn: string | null;
    };

/**
 * «Выдача и приём» (13 November 2026; mockup approved with three decisions:
 * the «не посещать» addresses never travel by a link, a link lives two
 * months past the day, paper from a phone goes to a print queue).
 *
 * The territory servant's desk, from the person to the territories: who is
 * late or nearly due, what a person holds — worked, back, more time in one
 * touch, with «Отменить» for ten seconds instead of «are you sure» — what
 * to give him next (never worked, then longest ago; one he had is marked),
 * and how he gets the map: the app, a link, or paper.
 */
export default function DeskScreen() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const qc = useQueryClient();
  const accessQ = useQuery({
    queryKey: ['territories', 'access'],
    queryFn: () => territoriesApi.access(),
    throwOnError: failsScreen,
  });
  const a = accessQ.data;
  const open = !!a?.keeps && !!a?.verified;
  const deskQ = useQuery({
    queryKey: ['territories', 'desk'],
    queryFn: () => territoriesApi.desk(),
    enabled: open,
    throwOnError: failsScreen,
  });
  const listQ = useQuery({
    queryKey: ['territories', 'list'],
    queryFn: () => territoriesApi.list(),
    enabled: open,
    throwOnError: failsScreen,
  });
  const [step, setStep] = useState<Step>({ at: 'home' });
  // Where the list of free territories stood before one was chosen.
  const scroller = useRef<ScrollView>(null);
  const scrolled = useRef(0);
  const listAt = useRef(0);
  // «Нужно сделать» or «Что происходит» (17 November 2026; mockup board 6).
  const [tab, setTab] = useState<'todo' | 'feed'>('todo');
  const [query, setQuery] = useState('');
  // The sheet for a line out: extend, or the end on another day — preset
  // to worked or back; also «Изменить» from the strip, for a line just ended.
  const [acting, setActing] = useState<{
    action: AssignmentAction;
    assignment: Pick<
      TerritoryAssignmentRow,
      'id' | 'assignedOn' | 'dueOn' | 'completedOn' | 'returnedOn' | 'method' | 'extended'
    >;
    awaitsRecut: boolean;
    mayKeep?: boolean;
    endKind?: 'completed' | 'returned';
  } | null>(null);
  const actOn = (action: AssignmentAction, o: DeskOut, endKind?: 'completed' | 'returned') =>
    setActing({
      action,
      assignment: {
        id: o.assignmentId,
        assignedOn: o.assignedOn,
        dueOn: o.dueOn,
        completedOn: null,
        returnedOn: null,
        method: null,
        extended: o.extended,
      },
      awaitsRecut: !!o.awaitsRecut,
      mayKeep: !!o.publisherId && !o.holderState,
      endKind,
    });
  const [error, setError] = useState<string | null>(null);
  // «Исправить дату выдачи или запись» and «Передать другому…» (4 December
  // 2026): the same sheets as on the territory's card, with every line of
  // the territory to check against.
  const [opened, setOpened] = useState<{ out: DeskOut; what: 'fix' | 'transfer' } | null>(null);
  const fixing = opened?.out ?? null;
  const fixingTerritoryId = fixing?.territoryId ?? '';
  const fixQ = useQuery({
    queryKey: ['territories', 'detail', fixingTerritoryId],
    queryFn: () => territoriesApi.detail(fixingTerritoryId),
    enabled: !!fixing,
  });
  const fixRow = fixing ? (fixQ.data?.assignments.find((x) => x.id === fixing.assignmentId) ?? null) : null;
  // Not loaded, or the line is gone meanwhile: said, not a press that does
  // nothing (review, 4 December 2026).
  useEffect(() => {
    if (!fixing) return;
    if (fixQ.isError) {
      setError(extractErrorMessage(fixQ.error));
      setOpened(null);
    } else if (fixQ.data && !fixRow) {
      setError(t('territories.desk.fixGone'));
      setOpened(null);
    }
  }, [fixing, fixQ.isError, fixQ.error, fixQ.data, fixRow, t]);
  const [printIds, setPrintIds] = useState<string[] | null>(null);

  const desk = deskQ.data;
  const today = desk?.today ?? '';
  const entries = useMemo(
    () => (desk ? entriesOf(desk.people, desk.out, desk.today) : []),
    [desk],
  );
  const refresh = () => qc.invalidateQueries({ queryKey: ['territories'] });
  // «Обработан» and «Вернуть» at once, with «Изменить» and «Отменить».
  const endNow = useEndNow((e) =>
    setActing({
      action: 'end',
      assignment: e.row,
      awaitsRecut: e.awaitsRecut,
      mayKeep: e.mayKeep,
      endKind: e.kind,
    }),
  );
  // What the sheet after a tap may offer: not «оставить у него» for someone
  // who left or is not given new territories (independent review).
  const target = (o: DeskOut) => ({
    assignmentId: o.assignmentId,
    number: o.number,
    awaitsRecut: !!o.awaitsRecut,
    mayKeep: !!o.publisherId && !o.holderState,
  });

  if (accessQ.isLoading || (open && (deskQ.isLoading || listQ.isLoading))) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={BRAND} />
      </View>
    );
  }
  if (accessQ.error) return <LoadFailure error={accessQ.error} onRetry={() => accessQ.refetch()} />;
  if (!a || !open) return <NoAccess />;
  if (deskQ.error || !desk) return <LoadFailure error={deskQ.error} onRetry={() => deskQ.refetch()} />;
  if (listQ.error || !listQ.data) return <LoadFailure error={listQ.error} onRetry={() => listQ.refetch()} />;

  const entry = step.at !== 'home' ? entries.find((e) => e.key === step.key) ?? null : null;
  const groupOf = (id: string | null) => desk.groups.find((g) => g.id === id)?.name ?? null;
  const title =
    step.at === 'home'
      ? t('territories.desk.title')
      : step.at === 'give'
        ? t('territories.desk.giveTo', { name: entry?.name ?? '' })
        : entry?.name ?? t('territories.desk.title');

  return (
    <View style={{ flex: 1, backgroundColor: BG }}>
      <Stack.Screen options={{ title }} />
      <KeyboardScroll
        ref={scroller}
        style={{ flex: 1 }}
        contentContainerStyle={s.content}
        onScroll={(e) => {
          scrolled.current = e.nativeEvent.contentOffset.y;
        }}
      >
        {step.at !== 'home' ? (
          <Pressable
            onPress={() =>
              setStep(step.at === 'give' || step.at === 'handover' ? { at: 'person', key: step.key } : { at: 'home' })
            }
            style={s.backRow}
            accessibilityRole="button"
          >
            <Ionicons name="chevron-back" size={18} color={BRAND} />
            <Text style={s.backText}>
              {step.at === 'person' ? t('territories.desk.title') : entry?.name ?? ''}
            </Text>
          </Pressable>
        ) : null}

        {step.at === 'home' ? (
          <SegmentedControl<'todo' | 'feed'>
            segments={[
              { key: 'todo', label: t('territories.history.tabTodo') },
              { key: 'feed', label: t('territories.history.tabFeed') },
            ]}
            value={tab}
            onChange={setTab}
          />
        ) : null}

        {step.at === 'home' && tab === 'todo' && desk.namesGo ? (
          <View style={[s.card, s.namesGo]}>
            <Ionicons name="time-outline" size={18} color="#b45309" style={{ marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={s.namesGoTitle}>
                {t('territories.history.namesGoTitle', {
                  date: formatDayShort(desk.namesGo.on, lang),
                  count: desk.namesGo.count,
                })}
              </Text>
              <Text style={s.small}>{t('territories.history.namesGoHint')}</Text>
            </View>
          </View>
        ) : null}

        {step.at === 'home' && tab === 'feed' ? (
          <HistoryFeed filters={['given', 'back', 'fixes']} />
        ) : null}

        {step.at === 'home' && tab === 'todo' ? (
          <Home
            entries={entries}
            desk={desk}
            today={today}
            query={query}
            setQuery={setQuery}
            groupOf={groupOf}
            onOpen={(key) => {
              setError(null);
              endNow.clearError();
              setStep({ at: 'person', key });
            }}
            busy={endNow.busy}
            onTakeBack={(o) => endNow.back(target(o))}
          />
        ) : null}

        {step.at === 'person' && entry ? (
          <Person
            entry={entry}
            desk={desk}
            today={today}
            lang={lang}
            groupOf={groupOf}
            busy={endNow.busy}
            onWorked={(o) => endNow.worked(target(o))}
            onBack={(o) => endNow.back(target(o))}
            onAct={actOn}
            onFix={(o) => setOpened({ out: o, what: 'fix' })}
            onTransfer={(o) => setOpened({ out: o, what: 'transfer' })}
            onGive={() => setStep({ at: 'give', key: entry.key })}
          />
        ) : null}

        {step.at === 'give' && entry ? (
          <Give
            key={entry.key}
            seesHomes={a?.homes === true}
            onFold={() => {
              listAt.current = scrolled.current;
              scroller.current?.scrollTo({ y: 0, animated: false });
            }}
            onUnfold={() => {
              const y = listAt.current;
              setTimeout(() => scroller.current?.scrollTo({ y, animated: false }), 60);
            }}
            entry={entry}
            desk={desk}
            rows={listQ.data}
            today={today}
            lang={lang}
            onGiven={(r, row) =>
              setStep({
                at: 'handover',
                key: entry.key,
                assignmentId: r.id,
                territoryId: row.id,
                number: row.number,
                dueOn: r.dueOn,
              })
            }
          />
        ) : null}

        {step.at === 'handover' && entry ? (
          <View style={s.card}>
            <HandOver
              assignmentId={step.assignmentId}
              number={step.number}
              holderName={entry.name}
              dueOn={step.dueOn}
              hasApp={entry.hasApp}
              noCalls={desk.noCalls[step.territoryId] ?? 0}
              onDone={() => {
                void refresh();
                setStep({ at: 'person', key: entry.key });
              }}
              onPrintNow={Platform.OS === 'web' ? () => setPrintIds([step.territoryId]) : undefined}
            />
          </View>
        ) : null}

        {step.at !== 'home' && !entry ? (
          <Text style={s.muted}>{t('territories.desk.gone')}</Text>
        ) : null}
        {error || endNow.error ? <Text style={s.error}>{error ?? endNow.error}</Text> : null}
      </KeyboardScroll>

      {endNow.toast}

      <AssignmentSheet
        action={acting?.action ?? null}
        assignment={acting?.assignment ?? null}
        keeps
        awaitsRecut={!!acting?.awaitsRecut}
        mayKeep={acting?.mayKeep !== false}
        endKind={acting?.endKind}
        onClose={() => {
          setActing(null);
          void refresh();
        }}
      />
      {opened?.what === 'fix' && fixing && fixQ.data && fixRow ? (
        <HolderSheet
          mode="edit"
          territoryId={fixing.territoryId}
          number={fixing.number}
          rows={fixQ.data.assignments}
          row={fixRow}
          onClose={() => {
            setOpened(null);
            void refresh();
          }}
        />
      ) : null}
      {opened?.what === 'transfer' && fixing && fixQ.data && fixRow ? (
        <TransferSheet
          territoryId={fixing.territoryId}
          number={fixing.number}
          current={fixRow}
          noCalls={fixQ.data.noCalls.length}
          onClose={() => {
            setOpened(null);
            void refresh();
          }}
          onPrint={Platform.OS === 'web' ? () => setPrintIds([fixing.territoryId]) : undefined}
        />
      ) : null}
      {printIds ? (
        <PrintMapSheet
          targets={listQ.data.filter((r) => printIds.includes(r.id))}
          all={listQ.data}
          visible
          onClose={() => setPrintIds(null)}
        />
      ) : null}
    </View>
  );
}

/** Initials for the round badge: «Петров Иван» → «ПИ». */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

const TINTS = ['#0e7490', '#7c3aed', '#c2410c', '#15803d', '#0369a1', '#be185d'];
function tint(key: string): string {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
}

function Avatar({ entry, size = 38 }: { entry: DeskEntry; size?: number }) {
  return (
    <View
      style={[
        s.avatar,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: tint(entry.key) },
      ]}
    >
      <Text style={[s.avatarText, { fontSize: size * 0.34 }]}>{initials(entry.name)}</Text>
    </View>
  );
}

function Home({
  entries,
  desk,
  today,
  query,
  setQuery,
  groupOf,
  onOpen,
  busy,
  onTakeBack,
}: {
  entries: DeskEntry[];
  desk: TerritoryDesk;
  today: string;
  query: string;
  setQuery: (q: string) => void;
  groupOf: (id: string | null) => string | null;
  onOpen: (key: string) => void;
  busy: boolean;
  onTakeBack: (o: DeskOut) => void;
}) {
  const { t, i18n } = useTranslation();
  // «Заберите участок» (4 December 2026): what is still on someone who left.
  const takeBack = takeBackOf(desk.out);
  // «Сверить перенесённые»: lines from paper with the day passed or none.
  const toReconcile = desk.out.filter((o) => o.imported && (!o.dueOn || o.dueOn < today)).length;
  const qc = useQueryClient();
  // On a phone the days go under the name: beside it they cut the name short.
  const narrow = useWindowDimensions().width < 520;
  const found = searchDesk(entries, query);
  const { late, soon } = attentionOf(entries);
  // «Просят участок» (17 November 2026): the keepers answer — give one (his
  // card opens with «Выдать») or «Пока нет свободных».
  const asks = (desk.requests ?? [])
    .map((r) => ({ r, e: entries.find((x) => x.publisherId === r.publisherId) }))
    .filter((x): x is { r: (typeof x)['r']; e: DeskEntry } => !!x.e);
  const notNow = useMutation({
    mutationFn: (id: string) => territoriesApi.notNow(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['territories'] }),
  });
  // How far his overdue territories are worked, by the «street walked» marks.
  const worked = (e: DeskEntry) => {
    const pcts = e.holds
      .map((h) => desk.progress?.[h.territoryId])
      .filter((p): p is number => typeof p === 'number');
    return pcts.length ? Math.max(...pcts) : null;
  };
  const cov = desk.coverage?.residential;
  const pill = (e: DeskEntry, tone: 'late' | 'soon' | null) =>
    tone === 'late' ? (
      <Text style={[s.pill, s.pillLate]}>{t('territories.desk.lateDays', { count: e.late })}</Text>
    ) : tone === 'soon' ? (
      <Text style={[s.pill, s.pillSoon]}>{t('territories.desk.leftDays', { count: e.left ?? 0 })}</Text>
    ) : !e.publisherId ? (
      <Text style={[s.pill, s.pillMuted]}>{t('territories.desk.noCard')}</Text>
    ) : null;
  const line = (e: DeskEntry, tone: 'late' | 'soon' | null) => (
    <Pressable
      key={e.key}
      onPress={() => onOpen(e.key)}
      style={({ pressed }) => [s.person, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
    >
      <Avatar entry={e} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.name} numberOfLines={1}>
          {e.name}
        </Text>
        <Text style={s.sub} numberOfLines={1}>
          {[
            e.holds.length ? e.holds.map((h) => h.number).join(', ') : null,
            !e.holds.length ? groupOf(e.serviceGroupId) : null,
            !e.holds.length ? t('territories.desk.holdsNone') : null,
            // Not «неактивен»: that is for the elders (4 December 2026).
            e.state === 'paused' ? t('territories.desk.paused') : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {tone === 'late' && worked(e) !== null ? (
          <Text style={s.sub}>{t('territories.desk.workedPct', { pct: worked(e) })}</Text>
        ) : null}
        {narrow && pill(e, tone) ? <View style={s.pills}>{pill(e, tone)}</View> : null}
      </View>
      {narrow ? null : pill(e, tone)}
      <Ionicons name="chevron-forward" size={16} color={MUTED} />
    </Pressable>
  );
  return (
    <>
      <View style={s.search}>
        <Ionicons name="search" size={17} color={MUTED} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('territories.desk.search')}
          placeholderTextColor="#94a3b8"
          style={s.searchInput}
          autoCorrect={false}
          accessibilityLabel={t('territories.desk.search')}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button">
            <Ionicons name="close-circle" size={17} color={MUTED} />
          </Pressable>
        ) : null}
      </View>
      {query.trim() ? (
        <View style={s.card}>
          {found.length ? found.slice(0, 30).map((e) => line(e, null)) : <Text style={s.muted}>{t('territories.desk.nobody')}</Text>}
        </View>
      ) : (
        <>
          {takeBack.length ? (
            <>
              <Text style={[s.section, { color: LATE }]}>{t('territories.desk.takeBack')}</Text>
              <View style={[s.card, s.takeCard]}>
                {takeBack.map((o) => (
                  <View key={o.assignmentId} style={s.takeRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={s.name} numberOfLines={1}>
                        {o.number} · {o.holderName}
                      </Text>
                      <Text style={s.sub}>
                        {o.leftOn
                          ? t('territories.desk.takeBackLine', { date: formatDayShort(o.leftOn, i18n.language) })
                          : t('territories.desk.takeBackNoDay')}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => onTakeBack(o)}
                      disabled={busy}
                      style={({ pressed }) => [s.takeGo, (pressed || busy) && { opacity: 0.7 }]}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('territories.desk.takeBackGo')} ${o.number}`}
                    >
                      <Text style={s.takeGoText}>{t('territories.desk.takeBackGo')}</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            </>
          ) : null}
          {toReconcile ? (
            <Pressable
              onPress={() => router.push('/cart/territory-reconcile')}
              style={({ pressed }) => [s.card, s.recRow, pressed && { opacity: 0.7 }]}
              accessibilityRole="link"
            >
              <View style={s.recIcon}>
                <Ionicons name="document-text-outline" size={18} color={BRAND} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.name}>{t('territories.desk.reconcile')}</Text>
                <Text style={s.sub}>{t('territories.desk.reconcileCount', { count: toReconcile })}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={MUTED} />
            </Pressable>
          ) : null}
          {asks.length ? (
            <>
              <Text style={s.section}>{t('territories.desk.asks', { count: asks.length })}</Text>
              <View style={s.card}>
                {asks.map(({ r, e }) => (
                  <View key={r.id} style={s.askRow}>
                    <Pressable
                      onPress={() => onOpen(e.key)}
                      style={({ pressed }) => [s.person, pressed && { opacity: 0.6 }]}
                      accessibilityRole="button"
                    >
                      <Avatar entry={e} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={s.name} numberOfLines={1}>
                          {e.name}
                        </Text>
                        <Text style={s.sub}>
                          {(() => {
                            const days = Math.max(0, daysBetween(r.askedOn ?? r.createdAt.slice(0, 10), today));
                            return days === 0
                              ? t('territories.desk.askToday')
                              : t('territories.desk.askSince', { count: days });
                          })()}
                          {' · '}
                          {e.holds.length
                            ? e.holds.map((h) => h.number).join(', ')
                            : t('territories.desk.holdsNone')}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={MUTED} />
                    </Pressable>
                    <View style={s.askActions}>
                      <Pressable
                        onPress={() => onOpen(e.key)}
                        style={({ pressed }) => [s.askGive, pressed && { opacity: 0.7 }]}
                        accessibilityRole="button"
                      >
                        <Text style={s.askGiveText}>{t('territories.desk.askGive')}</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => notNow.mutate(r.id)}
                        disabled={notNow.isPending}
                        style={({ pressed }) => [s.askNo, pressed && { opacity: 0.7 }]}
                        accessibilityRole="button"
                      >
                        <Text style={s.askNoText}>{t('territories.desk.askNotNow')}</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            </>
          ) : null}
          <Text style={s.section}>{t('territories.desk.late', { count: late.length })}</Text>
          <View style={s.card}>
            {late.length ? late.map((e) => line(e, 'late')) : <Text style={s.muted}>{t('territories.desk.lateNone')}</Text>}
          </View>
          <Text style={s.section}>{t('territories.desk.soon', { count: soon.length })}</Text>
          <View style={s.card}>
            {soon.length ? soon.map((e) => line(e, 'soon')) : <Text style={s.muted}>{t('territories.desk.soonNone')}</Text>}
          </View>
          {cov && cov.total > 0 ? (
            <>
              <Text style={s.section}>{t('territories.coverage.title')}</Text>
              <View style={[s.card, s.coverCard]}>
                <Text style={s.coverBig}>
                  {t('territories.coverage.within', { done: cov.within12, total: cov.total })}
                </Text>
                <View style={s.bar}>
                  <View
                    style={[s.barFill, { width: `${Math.round((cov.within12 * 100) / cov.total)}%` }]}
                  />
                </View>
                <View style={s.coverStats}>
                  <Text style={s.coverStat}>
                    {t('territories.coverage.oneToTwo', { count: cov.oneToTwo })}
                  </Text>
                  <Text style={[s.coverStat, cov.overTwo > 0 && s.coverWarn]}>
                    {t('territories.coverage.overTwo', { count: cov.overTwo })}
                  </Text>
                  {(cov.noRecord ?? 0) > 0 ? (
                    <Text style={s.coverStat}>
                      {t('territories.coverage.noRecord', { count: cov.noRecord })}
                    </Text>
                  ) : null}
                  <Text style={s.coverStat}>
                    {t('territories.coverage.sinceYear', { count: cov.sinceYear })}
                  </Text>
                </View>
                <Text style={s.small}>{t('territories.coverage.rule')}</Text>
                <Pressable
                  onPress={() => router.push('/cart/territory-coverage')}
                  accessibilityRole="link"
                  style={{ paddingVertical: 8 }}
                >
                  <Text style={s.coverLink}>{t('territories.coverage.longLink')} ›</Text>
                </Pressable>
              </View>
            </>
          ) : null}
          <Text style={s.small}>{t('territories.desk.homeHint')}</Text>
        </>
      )}
    </>
  );
}

function Person({
  entry,
  desk,
  today,
  lang,
  groupOf,
  busy,
  onWorked,
  onBack,
  onAct,
  onFix,
  onTransfer,
  onGive,
}: {
  entry: DeskEntry;
  desk: TerritoryDesk;
  today: string;
  lang: string;
  groupOf: (id: string | null) => string | null;
  busy: boolean;
  onWorked: (o: DeskOut) => void;
  onBack: (o: DeskOut) => void;
  onAct: (a: AssignmentAction, o: DeskOut, endKind?: 'completed' | 'returned') => void;
  onFix: (o: DeskOut) => void;
  onTransfer: (o: DeskOut) => void;
  onGive: () => void;
}) {
  const { t } = useTranslation();
  const year = entry.publisherId ? yearOf(desk.history, entry.publisherId, today) : null;
  return (
    <>
      <View style={s.hero}>
        <Avatar entry={entry} size={54} />
        <View style={{ flex: 1 }}>
          <Text style={s.heroName}>{entry.name}</Text>
          <Text style={s.sub}>
            {[groupOf(entry.serviceGroupId), entry.pioneer ? t('territories.desk.pioneer') : null]
              .filter(Boolean)
              .join(' · ') || ' '}
          </Text>
          <View style={s.pills}>
            {/* Someone not on the list of people one gives to: whether he
                has the app is not known here, so nothing is said of it. */}
            {entry.state === 'left' ? (
              <Text style={[s.pill, s.pillLate]}>
                {entry.holds[0]?.leftOn
                  ? t('territories.desk.leftOn', { date: formatDayShort(entry.holds[0].leftOn, lang) })
                  : t('territories.desk.leftShort')}
              </Text>
            ) : entry.state === 'paused' ? null : !entry.publisherId ? (
              <Text style={[s.pill, s.pillMuted]}>{t('territories.desk.noCard')}</Text>
            ) : entry.hasApp ? (
              <Text style={[s.pill, s.pillApp]}>{t('territories.desk.hasApp')}</Text>
            ) : (
              <Text style={[s.pill, s.pillMuted]}>{t('territories.desk.noApp')}</Text>
            )}
          </View>
        </View>
      </View>

      {entry.holds.length === 0 ? (
        <View style={s.card}>
          <Text style={s.muted}>{t('territories.desk.holdsNone')}</Text>
        </View>
      ) : (
        entry.holds.map((o) => {
          const days = o.dueOn ? Math.round((Date.parse(o.dueOn) - Date.parse(today)) / 86400000) : null;
          const late = days !== null && days < 0;
          const color = late ? LATE : days !== null && days <= 14 ? SOON : OK;
          return (
            <View key={o.assignmentId} style={s.hold}>
              <View style={s.holdHead}>
                <View style={[s.ring, { borderColor: color }]}>
                  <Text style={[s.ringText, { color }]}>
                    {days === null ? '—' : late ? `+${-days}` : String(days)}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.number}>{o.number}</Text>
                  <Text style={s.sub}>
                    {[
                      o.forGroupName ? t('territories.desk.forGroup', { group: groupInSentence(o.forGroupName) }) : o.locality,
                      t('territories.desk.since', { date: formatDayShort(o.assignedOn, lang) }),
                      o.dueOn
                        ? t(late ? 'territories.desk.wasDue' : 'territories.desk.due', {
                            date: formatDayShort(o.dueOn, lang),
                          })
                        : null,
                      late && days !== null ? t('territories.desk.lateDays', { count: -days }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
              </View>
              <HeldActions
                busy={busy}
                onWorked={() => onWorked(o)}
                onBack={() => onBack(o)}
                onExtend={() => onAct('extend', o)}
                onTransfer={() => onTransfer(o)}
                onOtherDay={(k) => onAct('end', o, k)}
                onFix={() => onFix(o)}
              />
            </View>
          );
        })
      )}

      {year ? (
        <>
          <Text style={s.section}>{t('territories.desk.year')}</Text>
          <View style={s.card}>
            <Text style={s.sub}>
              {t('territories.desk.yearLine', { worked: year.worked, back: year.returned })}
              {year.avgDays !== null ? ` · ${t('territories.desk.avgDays', { count: year.avgDays })}` : ''}
            </Text>
          </View>
        </>
      ) : null}

      {entry.state === 'paused' ? (
        <View style={[s.card, s.pausedCard]}>
          <Ionicons name="pause-circle-outline" size={18} color={MUTED} />
          <Text style={[s.sub, { flex: 1 }]}>{t('territories.desk.pausedGive')}</Text>
        </View>
      ) : entry.state === 'left' ? (
        <Text style={s.small}>{t('territories.desk.leftGive')}</Text>
      ) : entry.publisherId ? (
        <Pressable
          onPress={onGive}
          style={({ pressed }) => [s.cta, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
        >
          <Ionicons name="add-circle-outline" size={19} color="#fff" />
          <Text style={s.ctaText}>{t('territories.desk.give', { name: entry.name })}</Text>
        </Pressable>
      ) : (
        <Text style={s.small}>{t('territories.desk.noCardGive')}</Text>
      )}
    </>
  );
}

/** How many near his home stand open; the rest behind «Показать ещё». */
const NEAR_ROWS = 3;

function Give({
  entry,
  desk,
  rows,
  today,
  lang,
  seesHomes,
  onFold,
  onUnfold,
  onGiven,
}: {
  entry: DeskEntry;
  desk: TerritoryDesk;
  rows: TerritoryRow[];
  today: string;
  lang: string;
  /** May see where people live — and so how far that is. */
  seesHomes: boolean;
  /** The list gives way to the chosen one: up to it — and back to where one was. */
  onFold: () => void;
  onUnfold: () => void;
  onGiven: (r: { id: string; dueOn: string | null }, row: TerritoryRow) => void;
}) {
  const { t } = useTranslation();
  const [category, setCategory] = useState<TerritoryCategory>('residential');
  const [place, setPlace] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<TerritoryRow | null>(null);
  const [forGroup, setForGroup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const led = desk.groups.find((g) => g.overseerPublisherId === entry.publisherId) ?? null;
  // Since when and until when (R-50): the earliest day of the chosen
  // territory comes with the desk, so the form says it before «Выдать».
  const giveFrom = chosen
    ? (desk.giveFromById?.[chosen.id] ?? (desk.giveFrom ? { on: desk.giveFrom, why: 'kept' as const } : null))
    : null;
  const days = useGiveDays(today, giveFrom);
  const hasBusiness = rows.some((r) => r.category === 'business' && !r.holder);
  const all = freeFor(rows, {
    publisherId: entry.publisherId,
    history: desk.history,
    houses: desk.houses,
    noCalls: desk.noCalls,
    today,
    category,
  });
  // Somebody else may have got it meanwhile: said, and not given (the server refuses it too).
  const stillFree = chosen ? all.find((c) => c.row.id === chosen.id) : undefined;
  const ready = !!stillFree && !!days.assignedOn && !!days.dueOn && !days.problem;
  const places = [...new Set(all.map((c) => c.row.locality).filter((x): x is string => !!x))]
    .map((p) => ({ p, n: all.filter((c) => c.row.locality === p).length }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);
  const q = query.trim().toLowerCase();
  const shown = all.filter(
    (c) =>
      (!place || c.row.locality === place) &&
      (!q || c.row.number.toLowerCase().includes(q) || (c.row.locality ?? '').toLowerCase().includes(q)),
  );
  // How far they are from his home (R-77): only for the readers of «Где
  // живут»; the assistant gives out by the same form without it. Asked anew
  // each time and not kept, as the homes are not; the list waits for it, so
  // that no row moves under a finger. A failure takes only the distances.
  const nearQ = useQuery({
    queryKey: ['territories', 'near-home', entry.publisherId],
    queryFn: () => territoriesApi.nearHome(entry.publisherId!),
    enabled: seesHomes && !!entry.publisherId,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    meta: { inlineError: true },
  });
  // Taken once, when they have come: a later reading (every change of a
  // territory asks for all of them again) must neither put the spinner in the
  // list's place nor move its rows (review, 27 December).
  const asks = seesHomes && !!entry.publisherId;
  const [distances, setDistances] = useState<{
    km: ReadonlyMap<string, number> | null;
    said: 'failed' | 'unknown' | null;
  } | null>(null);
  useEffect(() => {
    if (distances || !asks || nearQ.isFetching) return;
    if (nearQ.data) {
      const at = nearQ.data.territories;
      setDistances({
        km: at.length ? new Map(at.map((x) => [x.territoryId, x.km])) : null,
        said: at.length ? null : 'unknown',
      });
    } else if (nearQ.isError) setDistances({ km: null, said: 'failed' });
  }, [distances, asks, nearQ.isFetching, nearQ.data, nearQ.isError]);
  const waiting = asks && !distances;
  const km = distances?.km ?? null;
  const { near, rest } = nearFirst(shown, km, NEAR_KM);
  const [nearAll, setNearAll] = useState(false);
  const rowOf = (c: (typeof all)[number]) => {
    const on = chosen?.id === c.row.id;
    return (
      <Pressable
        key={c.row.id}
        onPress={() => {
          setError(null);
          setChosen(on ? null : c.row);
          if (on) onUnfold();
          else onFold();
        }}
        style={({ pressed }) => [s.terr, on && s.terrOn, pressed && { opacity: 0.7 }]}
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        aria-checked={on}
      >
        <View style={[s.tile, on && { backgroundColor: BRAND }]}>
          <Ionicons name="home-outline" size={15} color={on ? '#fff' : BRAND} />
          <Text style={[s.tileText, on && { color: '#fff' }]}>{c.houses ?? '—'}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{c.row.number}</Text>
          <Text style={s.sub}>
            {[
              c.row.locality,
              c.row.lastCompletedOn
                ? t('territories.desk.workedOn', {
                    // «2025 г.» does not break before its last letter.
                    date: formatDayShort(c.row.lastCompletedOn, lang).replace(/ (?=г\.$)/, '\u00a0'),
                  })
                : t('territories.desk.neverWorked'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <View style={s.pills}>
            {c.longAgo ? <Text style={[s.pill, s.pillLate]}>{t('territories.desk.longAgo')}</Text> : null}
            {c.hadOn ? (
              <Text style={[s.pill, s.pillSoon]}>
                {t('territories.desk.hadOn', { date: formatDayShort(c.hadOn, lang) })}
              </Text>
            ) : null}
            {c.noCalls ? (
              <Text style={[s.pill, s.pillMuted]}>{t('territories.desk.noCalls', { count: c.noCalls })}</Text>
            ) : null}
          </View>
        </View>
        {km?.has(c.row.id) ? (
          <Text style={s.km}>
            {km.get(c.row.id) === 0
              ? t('territories.desk.livesHere')
              : t('territories.assign.km', { km: kmWords(km.get(c.row.id)!, lang) })}
          </Text>
        ) : null}
      </Pressable>
    );
  };
  const give = useMutation({
    mutationFn: () =>
      territoriesApi.assign(chosen!.id, {
        publisherId: entry.publisherId!,
        dueOn: days.dueOn,
        // An earlier day (R-50); today is the server's own default.
        ...(days.earlier ? { assignedOn: days.earlier } : {}),
        ...(forGroup && led ? { forGroupId: led.id } : {}),
      }),
    onSuccess: (r) => onGiven({ id: r.id, dueOn: r.dueOn }, chosen!),
    onError: (e) => setError(extractErrorMessage(e)),
  });

  return (
    <>
      {entry.holds.length >= 2 ? (
        <View style={s.warn}>
          <Ionicons name="alert-circle-outline" size={16} color={SOON} />
          <Text style={s.warnText}>{t('territories.desk.holdsMany', { count: entry.holds.length })}</Text>
        </View>
      ) : null}
      {hasBusiness ? (
        <View style={s.chips}>
          {(['residential', 'business'] as TerritoryCategory[]).map((c) => (
            <Pressable
              key={c}
              onPress={() => {
                setCategory(c);
                setPlace(null);
                setChosen(null);
              }}
              style={[s.chip, category === c && s.chipOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: category === c }}
              aria-checked={category === c}
            >
              <Text style={[s.chipText, category === c && s.chipTextOn]}>{t(`territories.category.${c}`)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {/* Once a territory is chosen the list gives way to it: the days and
          the button used to stand under forty rows. */}
      {chosen ? (
        <View style={s.card}>
          {rowOf(
            stillFree ?? { row: chosen, houses: null, noCalls: 0, hadOn: null, longAgo: false },
          )}
          {stillFree ? null : <Text style={s.error}>{t('territories.desk.taken')}</Text>}
          <Pressable
            onPress={() => {
              setError(null);
              setChosen(null);
              onUnfold();
            }}
            style={({ pressed }) => [s.moreRow, pressed && { opacity: 0.7 }]}
            accessibilityRole="button"
          >
            <Text style={s.moreRowText}>{t('territories.desk.another')}</Text>
          </Pressable>
        </View>
      ) : (
        <>
      <View style={s.search}>
        <Ionicons name="search" size={17} color={MUTED} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('territories.desk.findTerritory')}
          placeholderTextColor="#94a3b8"
          style={s.searchInput}
          autoCorrect={false}
          accessibilityLabel={t('territories.desk.findTerritory')}
        />
      </View>
      {places.length > 1 ? (
        <View style={s.chips}>
          <Pressable
            onPress={() => setPlace(null)}
            style={[s.chip, !place && s.chipOn]}
            accessibilityRole="radio"
            accessibilityState={{ checked: !place }}
            aria-checked={!place}
          >
            <Text style={[s.chipText, !place && s.chipTextOn]}>{t('territories.desk.allFree', { count: all.length })}</Text>
          </Pressable>
          {places.map(({ p, n }) => (
            <Pressable
              key={p}
              onPress={() => setPlace(place === p ? null : p)}
              style={[s.chip, place === p && s.chipOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: place === p }}
              aria-checked={place === p}
            >
              <Text style={[s.chipText, place === p && s.chipTextOn]}>{`${p} · ${n}`}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
          {waiting ? (
            <ActivityIndicator color={BRAND} style={{ marginVertical: 28 }} />
          ) : (
            <>
              {distances?.said === 'failed' ? (
                <Text style={s.small}>{t('territories.desk.nearFailed')}</Text>
              ) : distances?.said === 'unknown' ? (
                <Text style={s.small}>{t('territories.desk.homeUnknown')}</Text>
              ) : null}
              {near.length ? (
                <>
                  <Text style={s.section}>{t('territories.desk.nearTitle')}</Text>
                  <Text style={s.nearHint}>{t('territories.desk.nearHint', { km: NEAR_KM })}</Text>
                  <View style={s.card}>
                    {near.slice(0, nearAll || q ? near.length : NEAR_ROWS).map(rowOf)}
                    {!nearAll && !q && near.length > NEAR_ROWS ? (
                      <Pressable
                        onPress={() => setNearAll(true)}
                        style={({ pressed }) => [s.moreRow, pressed && { opacity: 0.7 }]}
                        accessibilityRole="button"
                      >
                        <Text style={s.moreRowText}>
                          {t('territories.desk.more', { count: near.length - NEAR_ROWS })}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </>
              ) : null}
              {rest.length || !near.length ? (
                <>
                  <Text style={s.section}>
                    {t(near.length ? 'territories.desk.restTitle' : 'territories.desk.freeTitle')}
                  </Text>
                  <View style={s.card}>
                    {rest.length === 0 ? <Text style={s.muted}>{t('territories.desk.freeNone')}</Text> : null}
                    {rest.slice(0, 40).map(rowOf)}
                  </View>
                </>
              ) : null}
            </>
          )}
        </>
      )}

      {chosen ? (
        <View style={s.confirm}>
          <Text style={s.confirmTitle}>{t('territories.desk.confirm', { number: chosen.number, name: entry.name })}</Text>
          <GiveDays days={days} today={today} giveFrom={giveFrom} dueLabel={t('territories.desk.dueLabel')} />
          {led ? (
            <Pressable
              onPress={() => setForGroup((v) => !v)}
              style={s.groupRow}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: forGroup }}
              aria-checked={forGroup}
            >
              <Ionicons name={forGroup ? 'checkbox' : 'square-outline'} size={20} color={forGroup ? BRAND : '#94a3b8'} />
              <Text style={s.groupText}>{t('territories.desk.forGroupToggle', { group: groupInSentence(led.name) })}</Text>
            </Pressable>
          ) : null}
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Pressable
            onPress={() => give.mutate()}
            disabled={give.isPending || !ready}
            style={({ pressed }) => [s.cta, (pressed || give.isPending) && { opacity: 0.8 }, !ready && { opacity: 0.45 }]}
            accessibilityRole="button"
          >
            {give.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={s.ctaText}>{t('territories.desk.giveNow', { number: chosen.number })}</Text>
            )}
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

const shadow = {
  shadowColor: '#0f172a',
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
};

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingBottom: 110, gap: 10, width: '100%', maxWidth: 640, alignSelf: 'center' },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingVertical: 4 },
  backText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: BRAND },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: Platform.OS === 'web' ? 11 : 6,
    ...shadow,
  },
  searchInput: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 15, color: INK, paddingVertical: 4 },
  section: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 11.5,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: MUTED,
    marginTop: 8,
    marginLeft: 4,
  },
  card: { backgroundColor: '#fff', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 6, ...shadow },
  askRow: { paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  askActions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', paddingLeft: 4 },
  askGive: { backgroundColor: BRAND, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9 },
  askGiveText: { fontFamily: 'Manrope_700Bold', fontSize: 13.5, color: '#fff' },
  askNo: { borderWidth: 1, borderColor: LINE, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9 },
  askNoText: { fontFamily: 'Manrope_700Bold', fontSize: 13.5, color: INK },
  coverCard: { paddingVertical: 12, gap: 8 },
  coverBig: { fontFamily: 'Manrope_800ExtraBold', fontSize: 17, color: INK },
  bar: { height: 8, borderRadius: 999, backgroundColor: '#e2e8f0', overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: '#16a34a' },
  coverStats: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  coverStat: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: INK },
  coverWarn: { color: '#b91c1c' },
  coverLink: { fontFamily: 'Manrope_800ExtraBold', fontSize: 13.5, color: BRAND },
  person: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 10 },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: 'Manrope_800ExtraBold', color: '#fff' },
  name: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: INK },
  sub: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, lineHeight: 17 },
  muted: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: MUTED, paddingVertical: 10 },
  namesGo: { flexDirection: 'row', gap: 10, paddingVertical: 12, borderLeftWidth: 4, borderLeftColor: '#f59e0b' },
  namesGoTitle: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: INK, lineHeight: 19, marginBottom: 4 },
  small: { fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED, lineHeight: 17, marginHorizontal: 4 },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c', marginTop: 4 },
  pill: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 11.5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  pillLate: { backgroundColor: '#fff4ed', color: LATE },
  pillSoon: { backgroundColor: '#fffbeb', color: SOON },
  pillApp: { backgroundColor: '#ecfeff', color: BRAND },
  pillMuted: { backgroundColor: '#f1f5f9', color: MUTED },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 4 },
  heroName: { fontFamily: 'Manrope_800ExtraBold', fontSize: 18, color: INK },
  hold: { backgroundColor: '#fff', borderRadius: 18, padding: 14, ...shadow },
  holdHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ring: { width: 44, height: 44, borderRadius: 22, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  ringText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 12 },
  number: { fontFamily: 'Manrope_800ExtraBold', fontSize: 17, color: INK },
  takeCard: { borderLeftWidth: 4, borderLeftColor: LATE },
  takeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  takeGo: { borderWidth: 1, borderColor: LATE, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  takeGoText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 13, color: LATE },
  recRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  recIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: '#ecfeff', alignItems: 'center', justifyContent: 'center' },
  pausedCard: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  cta: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: BRAND,
    borderRadius: 16,
    paddingVertical: 15,
    marginTop: 8,
    ...shadow,
  },
  ctaText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: '#fff' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#fff', ...shadow },
  chipOn: { backgroundColor: INK },
  chipText: { fontFamily: 'Manrope_700Bold', fontSize: 12.5, color: MUTED },
  chipTextOn: { color: '#fff' },
  km: { maxWidth: 66, textAlign: 'right', fontFamily: 'Manrope_700Bold', fontSize: 13.5, color: '#0b6075' },
  nearHint: { fontFamily: 'Manrope_500Medium', fontSize: 13, lineHeight: 18, color: '#526074', marginTop: -4, marginBottom: 8, marginLeft: 4 },
  moreRow: { minHeight: 46, alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: '#e9eef3', marginTop: 4 },
  moreRowText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: BRAND },
  terr: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderRadius: 14 },
  terrOn: { backgroundColor: '#ecfeff', marginHorizontal: -8, paddingHorizontal: 8 },
  tile: { width: 46, height: 46, borderRadius: 13, backgroundColor: '#ecfeff', alignItems: 'center', justifyContent: 'center' },
  tileText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 11, color: BRAND, marginTop: 1 },
  warn: { flexDirection: 'row', gap: 8, backgroundColor: '#fffbeb', borderRadius: 12, padding: 10, alignItems: 'center' },
  warnText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: SOON },
  confirm: { backgroundColor: '#fff', borderRadius: 20, padding: 16, gap: 10, borderWidth: 2, borderColor: BRAND, ...shadow },
  confirmTitle: { fontFamily: 'Manrope_800ExtraBold', fontSize: 16, color: INK },
  groupRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  groupText: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: INK },
});
