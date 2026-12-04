import { groupInSentence } from '../../../lib/group-name';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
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
import { SegmentedControl } from '../../../components/SegmentedControl';
import { failsScreen } from '../../../lib/screen-failure';
import {
  extractErrorMessage,
  territoriesApi,
  type TerritoryCategory,
  type TerritoryDesk,
  type TerritoryRow,
} from '../../../lib/api';
import {
  attentionOf,
  entriesOf,
  freeFor,
  searchDesk,
  yearOf,
  type DeskEntry,
  type DeskOut,
} from '../../../lib/desk';
import { daysBetween, formatDayShort } from '../../../lib/territory-view';
import { BRAND, INK, LINE, MUTED } from '../../../components/reports/ReportBits';

const LATE = '#c2410c';
const SOON = '#b45309';
const OK = '#15803d';
const BG = '#f1f5f9';
const UNDO_MS = 10000;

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
  // «Нужно сделать» or «Что происходит» (17 November 2026; mockup board 6).
  const [tab, setTab] = useState<'todo' | 'feed'>('todo');
  const [query, setQuery] = useState('');
  const [acting, setActing] = useState<{ action: AssignmentAction; out: DeskOut } | null>(null);
  const [undo, setUndo] = useState<{ text: string; assignmentId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // «Исправить дату или запись» (4 December 2026): the same sheet as on the
  // territory's card, with every line of the territory to check against.
  const [fixing, setFixing] = useState<DeskOut | null>(null);
  const fixQ = useQuery({
    queryKey: ['territories', 'detail', fixing?.territoryId],
    queryFn: () => territoriesApi.detail(fixing!.territoryId),
    enabled: !!fixing,
  });
  const fixRow = fixing ? (fixQ.data?.assignments.find((x) => x.id === fixing.assignmentId) ?? null) : null;
  // Not loaded, or the line is gone meanwhile: said, not a press that does
  // nothing (review, 4 December 2026).
  useEffect(() => {
    if (!fixing) return;
    if (fixQ.isError) {
      setError(extractErrorMessage(fixQ.error));
      setFixing(null);
    } else if (fixQ.data && !fixRow) {
      setError(t('territories.desk.fixGone'));
      setFixing(null);
    }
  }, [fixing, fixQ.isError, fixQ.error, fixQ.data, fixRow, t]);
  const [printIds, setPrintIds] = useState<string[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const desk = deskQ.data;
  const today = desk?.today ?? '';
  const entries = useMemo(
    () => (desk ? entriesOf(desk.people, desk.out, desk.today) : []),
    [desk],
  );
  const refresh = () => qc.invalidateQueries({ queryKey: ['territories'] });

  const showUndo = (text: string, assignmentId: string) => {
    if (timer.current) clearTimeout(timer.current);
    setUndo({ text, assignmentId });
    timer.current = setTimeout(() => setUndo(null), UNDO_MS);
  };
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const worked = useMutation({
    mutationFn: (o: DeskOut) => territoriesApi.complete(o.assignmentId, {}),
    onSuccess: async (_r, o) => {
      setError(null);
      showUndo(t('territories.desk.workedToast', { number: o.number }), o.assignmentId);
      await refresh();
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });
  const back = useMutation({
    mutationFn: (o: DeskOut) => territoriesApi.giveBack(o.assignmentId, {}),
    onSuccess: async (_r, o) => {
      setError(null);
      showUndo(t('territories.desk.backToast', { number: o.number }), o.assignmentId);
      await refresh();
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });
  const reopen = useMutation({
    mutationFn: (assignmentId: string) => territoriesApi.editAssignment(assignmentId, { reopen: true }),
    onSuccess: async () => {
      setUndo(null);
      await refresh();
    },
    onError: (e) => setError(extractErrorMessage(e)),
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
      <KeyboardScroll style={{ flex: 1 }} contentContainerStyle={s.content}>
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
              setStep({ at: 'person', key });
            }}
          />
        ) : null}

        {step.at === 'person' && entry ? (
          <Person
            entry={entry}
            desk={desk}
            today={today}
            lang={lang}
            groupOf={groupOf}
            busy={worked.isPending || back.isPending}
            onWorked={(o) => worked.mutate(o)}
            onBack={(o) => back.mutate(o)}
            onAct={(action, o) => setActing({ action, out: o })}
            onFix={(o) => setFixing(o)}
            onGive={() => setStep({ at: 'give', key: entry.key })}
          />
        ) : null}

        {step.at === 'give' && entry ? (
          <Give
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
        {error ? <Text style={s.error}>{error}</Text> : null}
      </KeyboardScroll>

      {undo ? (
        <View style={s.toast} accessibilityLiveRegion="polite">
          <Text style={s.toastText}>{undo.text}</Text>
          <Pressable
            onPress={() => reopen.mutate(undo.assignmentId)}
            disabled={reopen.isPending}
            hitSlop={10}
            accessibilityRole="button"
          >
            <Text style={s.toastUndo}>{t('territories.desk.undo')}</Text>
          </Pressable>
        </View>
      ) : null}

      <AssignmentSheet
        action={acting?.action ?? null}
        assignment={
          acting
            ? {
                id: acting.out.assignmentId,
                assignedOn: acting.out.assignedOn,
                dueOn: acting.out.dueOn,
                completedOn: null,
                returnedOn: null,
                method: null,
                extended: acting.out.extended,
              }
            : null
        }
        keeps
        awaitsRecut={!!acting?.out.awaitsRecut}
        onClose={() => {
          setActing(null);
          void refresh();
        }}
      />
      {fixing && fixQ.data && fixRow ? (
        <HolderSheet
          mode="edit"
          territoryId={fixing.territoryId}
          number={fixing.number}
          rows={fixQ.data.assignments}
          row={fixRow}
          onClose={() => {
            setFixing(null);
            void refresh();
          }}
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
}: {
  entries: DeskEntry[];
  desk: TerritoryDesk;
  today: string;
  query: string;
  setQuery: (q: string) => void;
  groupOf: (id: string | null) => string | null;
  onOpen: (key: string) => void;
}) {
  const { t } = useTranslation();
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
          {e.holds.length
            ? e.holds.map((h) => h.number).join(', ')
            : [groupOf(e.serviceGroupId), t('territories.desk.holdsNone')].filter(Boolean).join(' · ')}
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
                  onPress={() => router.push('/cart/territory-coverage' as never)}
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
  onAct: (a: AssignmentAction, o: DeskOut) => void;
  onFix: (o: DeskOut) => void;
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
            {!entry.publisherId ? (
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
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
              </View>
              <View style={s.acts}>
                <Pressable
                  onPress={() => onWorked(o)}
                  onLongPress={() => onAct('complete', o)}
                  disabled={busy}
                  style={({ pressed }) => [s.act, s.actPrimary, pressed && { opacity: 0.75 }]}
                  accessibilityRole="button"
                  accessibilityHint={t('territories.desk.workedHint')}
                >
                  <Text style={[s.actText, { color: '#fff' }]}>{t('territories.desk.worked')}</Text>
                </Pressable>
                <Pressable
                  onPress={() => onBack(o)}
                  onLongPress={() => onAct('return', o)}
                  disabled={busy}
                  style={({ pressed }) => [s.act, pressed && { opacity: 0.75 }]}
                  accessibilityRole="button"
                >
                  <Text style={s.actText}>{t('territories.desk.back')}</Text>
                </Pressable>
                <Pressable
                  onPress={() => onAct('extend', o)}
                  disabled={busy}
                  style={({ pressed }) => [s.act, pressed && { opacity: 0.75 }]}
                  accessibilityRole="button"
                >
                  <Text style={s.actText}>{t('territories.desk.extend')}</Text>
                </Pressable>
              </View>
              <Pressable
                onPress={() => onFix(o)}
                disabled={busy}
                hitSlop={6}
                style={({ pressed }) => [s.fix, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
              >
                <Ionicons name="create-outline" size={15} color={BRAND} />
                <Text style={s.fixText}>{t('territories.desk.fixLine')}</Text>
              </Pressable>
            </View>
          );
        })
      )}
      {entry.holds.length ? <Text style={s.small}>{t('territories.desk.longPress')}</Text> : null}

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

      {entry.publisherId ? (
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

function Give({
  entry,
  desk,
  rows,
  today,
  lang,
  onGiven,
}: {
  entry: DeskEntry;
  desk: TerritoryDesk;
  rows: TerritoryRow[];
  today: string;
  lang: string;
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
  const ready = !!days.assignedOn && !!days.dueOn && !days.problem;
  const hasBusiness = rows.some((r) => r.category === 'business' && !r.holder);
  const all = freeFor(rows, {
    publisherId: entry.publisherId,
    history: desk.history,
    houses: desk.houses,
    noCalls: desk.noCalls,
    today,
    category,
  });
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
      <Text style={s.section}>{t('territories.desk.freeTitle')}</Text>
      <View style={s.card}>
        {shown.length === 0 ? <Text style={s.muted}>{t('territories.desk.freeNone')}</Text> : null}
        {shown.slice(0, 40).map((c) => {
          const on = chosen?.id === c.row.id;
          return (
            <Pressable
              key={c.row.id}
              onPress={() => {
                setError(null);
                setChosen(on ? null : c.row);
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
                      ? t('territories.desk.workedOn', { date: formatDayShort(c.row.lastCompletedOn, lang) })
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
            </Pressable>
          );
        })}
      </View>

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
  acts: { flexDirection: 'row', gap: 7, marginTop: 12 },
  act: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: LINE,
    backgroundColor: '#fff',
  },
  actPrimary: { backgroundColor: BRAND, borderColor: BRAND },
  actText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: INK },
  fix: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, alignSelf: 'flex-start' },
  fixText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: BRAND },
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
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 24,
    maxWidth: 608,
    alignSelf: 'center',
    backgroundColor: INK,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    ...shadow,
  },
  toastText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#fff' },
  toastUndo: { fontFamily: 'Manrope_800ExtraBold', fontSize: 14, color: '#67e8f9' },
});
