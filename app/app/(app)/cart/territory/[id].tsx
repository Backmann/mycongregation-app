import { useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { KeyboardScroll } from '../../../../components/KeyboardScroll';
import {
  extractErrorMessage,
  recutApi,
  territoriesApi,
  type TerritoryAssignmentRow,
  type TerritoryNoCallRow,
} from '../../../../lib/api';
import { failsScreen } from '../../../../lib/screen-failure';
import { LoadFailure } from '../../../../components/LoadFailure';
import { NoAccess } from '../../../../components/NoAccess';
import { PeopleHere } from '../../../../components/territories/PeopleHere';
import { TerritoryMap } from '../../../../components/territories/TerritoryMap';
import { AssignSheet } from '../../../../components/territories/AssignSheet';
import { PrintMapSheet } from '../../../../components/territories/PrintMapSheet';
import { NoCallSheet } from '../../../../components/territories/NoCallSheet';
import { BusinessList, pointsOf, useBusinesses } from '../../../../components/territories/BusinessList';
import { TerritoryCardSheet } from '../../../../components/territories/TerritoryCardSheet';
import { streetsOfTerritory } from '../../../../lib/map-snapshot';
import { useAuth } from '../../../../lib/auth';
import { OpenMapButton, ShareLink } from '../../../../components/territories/MapLinks';
import { useNoCallPlaces } from '../../../../components/territories/useNoCallPlaces';
import { NoCallKey } from '../../../../components/territories/NoCallKey';
import { DivisionButton } from '../../../../components/territories/DivisionButton';
import { HomesCard } from '../../../../components/territories/HomesCard';
import { RecutWaitingCard } from '../../../../components/territories/RecutWaitingCard';
import { RECUT_KEY } from '../../../../lib/recut';
import { HolderSheet } from '../../../../components/territories/HolderSheet';
import { TransferSheet } from '../../../../components/territories/TransferSheet';
import { HeldActions, useEndNow } from '../../../../components/territories/HeldActions';
import { daysBetween } from '../../../../lib/desk';
import { keptFromOf, linesFromOf } from '../../../../lib/territory-record';
import {
  AssignmentSheet,
  type AssignmentAction,
} from '../../../../components/territories/AssignmentSheet';
import { BRAND, INK, LINE, MUTED, cardStyles } from '../../../../components/reports/ReportBits';
import { formatDateISO } from '../../../../lib/dates';
import {
  addDaysISO,
  formatDayShort,
  formatMonthYear,
  routeLink,
  TONE_COLOR,
  toneOf,
} from '../../../../lib/territory-view';

/**
 * One territory, for the whole section (11 November 2026): where it is, who
 * has it and until when, what to do with it, its «не беспокоить» addresses
 * and its record for the kept service years. Keepers act; the committee
 * reads.
 */
export default function TerritoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const accessQ = useQuery({
    queryKey: ['territories', 'access'],
    queryFn: () => territoriesApi.access(),
    throwOnError: failsScreen,
  });
  const a = accessQ.data;
  const open = !!a?.seesAll && !!a?.verified;
  const q = useQuery({
    queryKey: ['territories', 'detail', id],
    queryFn: () => territoriesApi.detail(id!),
    enabled: open && !!id,
    throwOnError: failsScreen,
  });
  // Who lives here (25 December 2026): asked for only where the server allows,
  // forgotten when the card is closed, or the right or the answer is lost.
  const peopleQ = useQuery({
    queryKey: ['territories', 'homes-in', id],
    queryFn: () => territoriesApi.homesIn(id!),
    enabled: open && a?.homes === true && !!id,
    gcTime: 0,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const people = a?.homes === true && !peopleQ.isError ? peopleQ.data : undefined;
  const homeMarks = useMemo(
    () => people?.homes.map((h) => ({ lon: h.lon, lat: h.lat, names: h.people.map((p) => p.name).join('\n') })),
    [people],
  );
  const today = formatDateISO(new Date());
  const [giving, setGiving] = useState(false);
  const [editing, setEditing] = useState(false);
  const qc = useQueryClient();
  const restore = useMutation({
    mutationFn: () => territoriesApi.restore(id!),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['territories'] }),
  });
  const [printing, setPrinting] = useState(false);
  const [noCall, setNoCall] = useState<{ row: TerritoryNoCallRow | null } | null>(null);
  // The territory's streets from the map, offered when an address is typed:
  // read once the sheet opens, on the web, when the map file is there.
  const { user } = useAuth();
  const streetsQ = useQuery({
    queryKey: ['territories', 'streets', id],
    queryFn: () =>
      streetsOfTerritory({ congregationId: user!.congregationId, geometry: q.data!.geometry }),
    enabled: !!noCall && Platform.OS === 'web' && !!a?.mapReady && !!q.data && !!user,
    staleTime: Infinity,
    retry: false,
  });
  // The neighbours and the holder for a printed map come from the list.
  const listQ = useQuery({
    queryKey: ['territories', 'list'],
    queryFn: () => territoriesApi.list(),
    enabled: open && Platform.OS === 'web',
  });
  // Decided in the re-cutting draft and not applied yet (16 November 2026).
  const waitingQ = useQuery({
    queryKey: [...RECUT_KEY, 'waiting'],
    queryFn: () => recutApi.waiting(),
    enabled: open && !!a?.keeps,
    retry: false,
  });
  const waiting = waitingQ.data?.find((w) => w.territoryId === id) ?? null;
  const waitingProposalId = waiting?.proposalId ?? '';
  const hold = useMutation({
    mutationFn: (on: boolean) => recutApi.hold(waitingProposalId, id ?? '', on),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['territories'] }),
  });
  const [acting, setActing] = useState<{
    action: AssignmentAction;
    row: TerritoryAssignmentRow;
    endKind?: 'completed' | 'returned';
  } | null>(null);
  // «Обработан» and «Вернуть» at once, as on the desk (4 December 2026).
  const endNow = useEndNow((e) => setActing({ action: 'end', row: e.row, endKind: e.kind }));
  // «Оставить у него» only for someone who may be given it again.
  const mayKeep = q.data?.holderMayKeep !== false;
  // A line of the S-13 by hand (17 November 2026): corrected, or from paper.
  const [record, setRecord] = useState<{ mode: 'edit' | 'past'; row: TerritoryAssignmentRow | null } | null>(null);
  const [handing, setHanding] = useState(false);

  const d = q.data;
  const current = d?.assignments.find((x) => !x.completedOn && !x.returnedOn) ?? null;
  // A business territory's list (13 November 2026): its dots on the map too.
  const business = d?.category === 'business';
  const businessesQ = useBusinesses(id, open && business);
  const noCallMarks = useNoCallPlaces(open && !d?.archivedAt ? d?.id : undefined, d?.noCalls.length ?? 0);
  const lastDone = useMemo(() => {
    if (!d) return null;
    // The server's count first: a joined territory counts only from the join.
    if (d.lastWorkedOn !== undefined) return d.lastWorkedOn;
    return [d.lastCompletedOn, ...d.assignments.map((x) => x.completedOn)]
      .filter((x): x is string => !!x)
      .sort()
      .pop() ?? null;
  }, [d]);

  if (accessQ.isLoading || (open && q.isLoading)) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={BRAND} />
      </View>
    );
  }
  if (accessQ.error) return <LoadFailure error={accessQ.error} onRetry={() => accessQ.refetch()} />;
  if (!a || !open) return <NoAccess />;
  if (q.error || !d) return <LoadFailure error={q.error} onRetry={() => q.refetch()} />;

  const tone = toneOf(
    {
      holder: current ? { dueOn: current.dueOn } : null,
      lastCompletedOn: lastDone,
    },
    today,
  );
  const route = routeLink(d.geometry);
  const lateBy = current?.dueOn && current.dueOn < today ? daysBetween(current.dueOn, today) : 0;
  // A day of which only the month is known prints as the month (R-68).
  const endDay = (iso: string, monthOnly?: boolean) =>
    monthOnly ? formatMonthYear(iso, lang) : formatDayShort(iso, lang);

  return (
    <View style={s.screen}>
    <KeyboardScroll style={s.screen} contentContainerStyle={s.content}>
      <Stack.Screen options={{ title: d.number }} />
      {Platform.OS === 'web' ? (
        <TerritoryMap
          shapes={[{ id: d.id, number: d.number, geometry: d.geometry, tone }]}
          focus={d.id}
          height={280}
          points={[...(business ? pointsOf(businessesQ.data) : []), ...noCallMarks.points]}
          homes={homeMarks}
        />
      ) : current ? (
        <OpenMapButton assignmentId={current.id} />
      ) : !d.archivedAt ? (
        <OpenMapButton territoryId={d.id} />
      ) : null}
      <NoCallKey shown={noCallMarks.points.length > 0} />

      <View style={s.titleRow}>
        {/* The number is the screen's title above; here only where it is. */}
        <Text style={[s.sub, { flexGrow: 1 }]}>{d.locality ?? ''}</Text>
        {route ? (
          <Pressable
            onPress={() => void Linking.openURL(route)}
            style={s.route}
            accessibilityRole="link"
          >
            <Ionicons name="navigate-outline" size={16} color={BRAND} />
            <Text style={s.routeText}>{t('territories.route')}</Text>
          </Pressable>
        ) : null}
        {a.keeps && Platform.OS === 'web' && !d.archivedAt ? (
          <Pressable onPress={() => setPrinting(true)} style={s.route} accessibilityRole="button">
            <Ionicons name="print-outline" size={16} color={BRAND} />
            <Text style={s.routeText}>{t('territories.sheet.printOne')}</Text>
          </Pressable>
        ) : null}
        {a.keeps && Platform.OS === 'web' && !d.archivedAt ? (
          <Pressable
            onPress={() => router.push(`/cart/territory/outline/${d.id}`)}
            style={s.route}
            accessibilityRole="button"
          >
            <Ionicons name="shapes-outline" size={16} color={BRAND} />
            <Text style={s.routeText}>{t('territories.outline.open')}</Text>
          </Pressable>
        ) : null}
        {a.keeps && Platform.OS === 'web' && !d.archivedAt ? (
          <Pressable
            onPress={() => router.push(`/cart/territory/new?near=${d.id}`)}
            style={s.route}
            accessibilityRole="button"
          >
            <Ionicons name="add-circle-outline" size={16} color={BRAND} />
            <Text style={s.routeText}>{t('territories.create.near')}</Text>
          </Pressable>
        ) : null}
        {a.keeps && !d.archivedAt ? (
          <Pressable onPress={() => setEditing(true)} style={s.route} accessibilityRole="button">
            <Ionicons name="create-outline" size={16} color={BRAND} />
            <Text style={s.routeText}>{t('territories.card.edit')}</Text>
          </Pressable>
        ) : null}
      </View>

      {d.archivedAt ? (
        <View style={[cardStyles.card, s.archived]}>
          <Text style={s.archivedText}>
            {t('territories.card.archivedSince', { date: formatDayShort(d.archivedAt.slice(0, 10), lang) })}
          </Text>
          {a.keeps ? (
            <>
              <Pressable
                onPress={() => restore.mutate()}
                disabled={restore.isPending}
                style={s.restore}
                accessibilityRole="button"
              >
                {restore.isPending ? (
                  <ActivityIndicator color={BRAND} />
                ) : (
                  <Text style={s.routeText}>{t('territories.card.restore')}</Text>
                )}
              </Pressable>
              {restore.error ? <Text style={s.restoreError}>{extractErrorMessage(restore.error)}</Text> : null}
            </>
          ) : null}
        </View>
      ) : null}

      {a.keeps && waiting && !current && !d.archivedAt ? (
        <View style={{ marginBottom: 12 }}>
          <RecutWaitingCard
            row={waiting}
            busy={hold.isPending}
            onOpen={() => router.push(`/cart/recut/${waiting.proposalId}`)}
            onHold={(on) => hold.mutate(on)}
          />
          {hold.error ? <Text style={s.restoreError}>{extractErrorMessage(hold.error)}</Text> : null}
        </View>
      ) : null}

      {d.note ? (
        <View style={s.noteBox}>
          <Ionicons name="document-text-outline" size={15} color={MUTED} style={{ marginTop: 1 }} />
          <Text style={s.noteText}>{d.note}</Text>
        </View>
      ) : null}

      <View style={[cardStyles.card, s.card, { borderLeftColor: TONE_COLOR[tone] }]}>
        {current ? (
          <>
            <Text style={s.kicker}>{t(`territories.tone.${tone}`)}</Text>
            <Text style={s.holder}>
              {current.forGroupName ? `${current.forGroupName} · ` : ''}
              {current.holderName}
            </Text>
            <Text style={s.meta}>
              {[
                t('territories.detail.since', { date: formatDayShort(current.assignedOn, lang) }),
                current.dueOn
                  ? t(lateBy ? 'territories.detail.wasDue' : 'territories.detail.due', {
                      date: formatDayShort(current.dueOn, lang),
                    })
                  : null,
                current.extended ? t('territories.detail.extended') : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {lateBy ? (
              <Text style={s.lateBy}>{t('territories.desk.lateDays', { count: lateBy })}</Text>
            ) : null}
            {a.keeps ? (
              <HeldActions
                busy={endNow.busy}
                onWorked={() =>
                  endNow.worked({ assignmentId: current.id, number: d.number, awaitsRecut: !!d.awaitsRecut, mayKeep })
                }
                onBack={() =>
                  endNow.back({ assignmentId: current.id, number: d.number, awaitsRecut: !!d.awaitsRecut, mayKeep })
                }
                onExtend={() => setActing({ action: 'extend', row: current })}
                onTransfer={() => setHanding(true)}
                onOtherDay={(k) => setActing({ action: 'end', row: current, endKind: k })}
                onFix={() => setRecord({ mode: 'edit', row: current })}
              />
            ) : null}
            {endNow.error ? <Text style={s.restoreError}>{endNow.error}</Text> : null}
            {a.keeps ? <ShareLink assignmentId={current.id} /> : null}
            {!business ? <DivisionButton territoryId={d.id} /> : null}
          </>
        ) : (
          <>
            <Text style={s.kicker}>{t(`territories.tone.${tone}`)}</Text>
            <Text style={s.holder}>
              {lastDone
                ? t('territories.row.free', { date: formatDayShort(lastDone, lang) })
                : t('territories.row.freeNever')}
            </Text>
            {a.keeps && !d.archivedAt ? (
              <View style={s.actions}>
                <Action label={t('territories.overview.give')} onPress={() => setGiving(true)} primary />
              </View>
            ) : null}
          </>
        )}
      </View>

      {a.keeps && !business && !d.archivedAt ? <HomesCard territoryId={d.id} /> : null}

      {business ? (
        <>
          <Text style={s.section}>
            {t('territories.business.title')}
            {businessesQ.data ? ` — ${businessesQ.data.items.length}` : ''}
          </Text>
          <BusinessList territoryId={d.id} keeps={a.keeps && !d.archivedAt} canMark={a.keeps} />
        </>
      ) : null}

      {a.homes ? <PeopleHere people={people} failed={peopleQ.isError} /> : null}

      <Text style={s.section}>{t('territories.detail.noCalls', { count: d.noCalls.length })}</Text>
      <View style={[cardStyles.card, s.list]}>
        {d.noCalls.length === 0 ? (
          <Text style={s.empty}>{t('territories.detail.noCallsNone')}</Text>
        ) : (
          d.noCalls.map((n) => {
            const up = !!n.reviewOn && n.reviewOn <= addDaysISO(today, 30);
            return (
              <Pressable
                key={n.id}
                disabled={!a.keeps}
                onPress={() => setNoCall({ row: n })}
                style={({ pressed }) => [s.ncLine, pressed && { opacity: 0.6 }]}
                accessibilityRole={a.keeps ? 'button' : undefined}
              >
                <Ionicons name="hand-left-outline" size={15} color="#c2410c" style={{ marginTop: 2 }} />
                <View style={{ flex: 1 }}>
                  <Text style={s.lineText}>
                    {n.address}
                    {n.surname ? ` · ${t('territories.noCall.onDoor', { surname: n.surname })}` : ''}
                  </Text>
                  <Text style={[s.lineMeta, up && s.reviewDue]}>
                    {t('territories.noCall.noted', { date: formatDayShort(n.notedOn, lang) })}
                    {n.reviewOn
                      ? ` · ${t(up ? 'territories.noCall.reviewNow' : 'territories.noCall.reviewOn', {
                          date: formatMonthYear(n.reviewOn, lang),
                        })}`
                      : ''}
                    {noCallMarks.said.has(n.id) ? ` · ${noCallMarks.said.get(n.id)}` : ''}
                  </Text>
                </View>
                {a.keeps ? <Ionicons name="create-outline" size={16} color={MUTED} /> : null}
              </Pressable>
            );
          })
        )}
        {a.keeps && !d.archivedAt ? (
          <Pressable onPress={() => setNoCall({ row: null })} style={s.addNc} accessibilityRole="button">
            <Ionicons name="add" size={18} color={BRAND} />
            <Text style={s.addNcText}>{t('territories.noCall.add')}</Text>
          </Pressable>
        ) : null}
        <Text style={s.small}>{t('territories.detail.noCallsRule')}</Text>
      </View>

      <View style={s.sectionRow}>
        <Text style={[s.section, { flex: 1 }]}>{t('territories.detail.history')}</Text>
        <Pressable
          onPress={() => router.push(`/cart/territory/journal/${d.id}`)}
          accessibilityRole="link"
          hitSlop={8}
        >
          <Text style={s.sectionLink}>{t('territories.history.journal')} ›</Text>
        </Pressable>
      </View>
      <View style={[cardStyles.card, s.list]}>
        {d.assignments.length === 0 ? (
          <Text style={s.empty}>{t('territories.detail.historyNone')}</Text>
        ) : (
          d.assignments.map((x) => {
            // Handed on: the S-13 names who took it next (17 November 2026).
            // The next line is the first one made after this, the day it ended
            // (a territory may be handed on twice in one day).
            const next = x.transferred
              ? d.assignments
                  .filter(
                    (y) =>
                      y.id !== x.id &&
                      y.assignedOn === x.returnedOn &&
                      (!x.createdAt || !y.createdAt || y.createdAt > x.createdAt),
                  )
                  .sort((p, q) => ((p.createdAt ?? '') < (q.createdAt ?? '') ? -1 : 1))[0]
              : undefined;
            const end = x.completedOn
              ? `${endDay(x.completedOn, x.endedMonthOnly)} · ${t(`territories.method.${x.method ?? 'door_to_door'}`)}`
              : x.returnedOn
                ? x.transferred
                  ? `${formatDayShort(x.returnedOn, lang)} · ${
                      next
                        ? t('territories.line.transferredTo', { who: next.holderName })
                        : t('territories.line.transferred')
                    }`
                  : t('territories.detail.returned', { date: endDay(x.returnedOn, x.endedMonthOnly) })
                : t('territories.detail.stillHeld');
            return (
              <Pressable
                key={x.id}
                disabled={!a.keeps}
                onPress={() => setRecord({ mode: 'edit', row: x })}
                style={({ pressed }) => [s.hist, pressed && { opacity: 0.6 }]}
                accessibilityRole={a.keeps ? 'button' : undefined}
              >
                <View style={{ flex: 1 }}>
                  <Text style={s.histName}>
                    {x.forGroupName ? `${x.forGroupName} · ` : ''}
                    {x.holderName}
                    {x.publisherId === null && x.holderName !== '—' ? (
                      <Text style={s.offList}> · {t('territories.line.offList')}</Text>
                    ) : null}
                  </Text>
                  <Text style={s.meta}>
                    {formatDayShort(x.assignedOn, lang)} → {end}
                  </Text>
                </View>
                {a.keeps ? <Ionicons name="create-outline" size={16} color={MUTED} /> : null}
              </Pressable>
            );
          })
        )}
        {a.keeps && !d.archivedAt ? (
          <Pressable onPress={() => setRecord({ mode: 'past', row: null })} style={s.addNc} accessibilityRole="button">
            <Ionicons name="add" size={18} color={BRAND} />
            <Text style={s.addNcText}>{t('territories.holder.addPast')}</Text>
          </Pressable>
        ) : null}
        <Text style={s.small}>
          {t('territories.detail.historyKept', {
            date: formatDayShort(linesFromOf(today), lang),
            names: formatDayShort(keptFromOf(today), lang),
          })}
        </Text>
      </View>

      {editing ? (
        <TerritoryCardSheet territory={d} held={!!current} visible onClose={() => setEditing(false)} />
      ) : null}
      {giving ? (
        <AssignSheet
          territoryId={d.id}
          lastCompletedOn={lastDone}
          visible
          onClose={() => setGiving(false)}
          onPrint={() => setPrinting(true)}
        />
      ) : null}
      {noCall ? (
        <NoCallSheet
          territoryId={d.id}
          number={d.number}
          row={noCall.row}
          streets={streetsQ.data ?? []}
          visible
          onClose={() => setNoCall(null)}
        />
      ) : null}
      {printing ? (
        <PrintMapSheet
          targets={(listQ.data ?? []).filter((r) => r.id === d.id)}
          all={listQ.data ?? []}
          visible
          onClose={() => setPrinting(false)}
        />
      ) : null}
      <HolderSheet
        mode={record?.mode ?? null}
        territoryId={d.id}
        number={d.number}
        rows={d.assignments}
        row={record?.row ?? null}
        onClose={() => setRecord(null)}
      />
      {handing && current ? (
        <TransferSheet
          territoryId={d.id}
          number={d.number}
          current={current}
          noCalls={d.noCalls.length}
          onClose={() => setHanding(false)}
          onPrint={() => setPrinting(true)}
        />
      ) : null}
      <AssignmentSheet
        action={acting?.action ?? null}
        assignment={acting?.row ?? null}
        keeps={a.keeps}
        awaitsRecut={!!q.data?.awaitsRecut}
        mayKeep={mayKeep}
        endKind={acting?.endKind}
        onClose={() => setActing(null)}
      />
    </KeyboardScroll>
    {endNow.toast}
    </View>
  );
}

function Action({ label, onPress, primary }: { label: string; onPress: () => void; primary?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.btn, primary && s.btnPrimary, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
    >
      <Text style={[s.btnText, primary && s.btnTextPrimary]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  archived: { borderLeftWidth: 4, borderLeftColor: '#94a3b8', gap: 8 },
  archivedText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: INK, lineHeight: 19 },
  restore: { alignSelf: 'flex-start', borderWidth: 1, borderColor: BRAND, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 },
  restoreError: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c' },
  noteBox: { flexDirection: 'row', gap: 8, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: LINE, borderRadius: 12, padding: 10 },
  noteText: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 13, color: INK, lineHeight: 18 },
  screen: { flex: 1, backgroundColor: '#f3f5f7' },
  content: { padding: 16, paddingBottom: 40, maxWidth: 760, width: '100%', alignSelf: 'center', gap: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // Five buttons do not fit one line anywhere: they go to the next one.
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 8 },
  sub: { fontFamily: 'Manrope_500Medium', fontSize: 14, color: MUTED },
  route: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: BRAND,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  routeText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: BRAND },
  card: { borderLeftWidth: 5, marginBottom: 0 },
  kicker: { fontFamily: 'Manrope_800ExtraBold', fontSize: 11, letterSpacing: 0.6, color: MUTED, textTransform: 'uppercase' },
  holder: { fontFamily: 'Manrope_700Bold', fontSize: 17, color: INK, marginTop: 4 },
  meta: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, marginTop: 3 },
  lateBy: { fontFamily: 'Manrope_700Bold', fontSize: 12.5, color: '#c2410c', marginTop: 3 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  btn: { borderWidth: 1, borderColor: LINE, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#fff' },
  btnPrimary: { backgroundColor: BRAND, borderColor: BRAND },
  btnText: { fontFamily: 'Manrope_700Bold', fontSize: 13.5, color: INK },
  btnTextPrimary: { color: '#fff' },
  sectionRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  sectionLink: { fontFamily: 'Manrope_800ExtraBold', fontSize: 13, color: BRAND },
  offList: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED },
  section: { fontFamily: 'Manrope_800ExtraBold', fontSize: 12, letterSpacing: 0.6, color: MUTED, textTransform: 'uppercase', marginTop: 6 },
  list: { paddingVertical: 8, marginBottom: 0 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  ncLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8 },
  reviewDue: { color: '#b45309', fontFamily: 'Manrope_700Bold' },
  addNc: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#f1f5f9', marginTop: 4 },
  addNcText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 14, color: BRAND },
  lineText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: INK },
  lineMeta: { fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED },
  hist: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  histName: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: INK },
  empty: { fontFamily: 'Manrope_500Medium', fontSize: 13, color: MUTED, paddingVertical: 8 },
  small: { fontFamily: 'Manrope_500Medium', fontSize: 11.5, color: '#94a3b8', marginTop: 8 },
});
