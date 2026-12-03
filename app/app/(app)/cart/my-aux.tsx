import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  auxApplicationsApi,
  auxiliaryPioneersApi,
  auxYearApi,
  type AuxCell,
  type MyAuxApplication,
} from '../../../lib/api';
import { HoursCard } from '../../../components/hours/HoursCard';
import { useMyPublisher } from '../../../lib/useMyPublisher';
import { failsScreen } from '../../../lib/screen-failure';
import { LoadFailure } from '../../../components/LoadFailure';
import { Dialog } from '../../../components/Dialog';
import { MonthPlaque, Chip, cardStyles, INK, MUTED, BRAND } from '../../../components/reports/ReportBits';
import {
  addMonths,
  capitalize,
  monthGoals,
  monthName,
  monthsLabel,
  myAuxPlan,
  type MyAuxTone,
} from '../../../lib/aux-application';
import { extractErrorMessage } from '../../../lib/api';
import { formatDateISO } from '../../../lib/dates';
import { ariaPressed } from '../../../lib/aria';
import { useUndo } from '../../../lib/undo';

/**
 * «МОЁ ПОДСОБНОЕ СЛУЖЕНИЕ» — the publisher's own (29 October 2026).
 *
 * One thing at a time, the most pressing first: an application waiting, the
 * month he serves in now with his hours against the goal, the months he is
 * appointed for, or — when none — an invitation to apply. Below: every month
 * he has served, by service year (2 December 2026). His months come from
 * /auxiliary-pioneers/year/mine, so a period the secretary entered from
 * paper — every one of the last service year — is his to see as well. Who
 * cannot apply (a permanent pioneer, an unbaptized publisher) is told why in
 * one line, not shown a button the server would refuse. Nothing here names
 * the brothers or says how they answered: «на рассмотрении» until it is
 * approved. A quietly withdrawn application simply is not here any more.
 */
export default function MyAuxScreen() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const qc = useQueryClient();
  const { myPublisher } = useMyPublisher();
  const thisMonth = formatDateISO(new Date()).slice(0, 7);

  const appsQ = useQuery({
    queryKey: ['aux-applications', 'mine'],
    queryFn: () => auxApplicationsApi.mine(),
    throwOnError: failsScreen,
  });
  const yearsQ = useQuery({
    queryKey: ['aux-pioneers', 'year-mine'],
    queryFn: () => auxYearApi.mine(),
  });
  const servingQ = useQuery({
    queryKey: ['aux-pioneers', 'mine', `${thisMonth}-01`],
    queryFn: () => auxiliaryPioneersApi.mine(`${thisMonth}-01`),
  });
  const [takingBack, setTakingBack] = useState<MyAuxApplication | null>(null);
  // He ends his own «until cancelled» (29 October 2026): no approval, the
  // committee is told.
  const [stopping, setStopping] = useState(false);
  const [lastMonth, setLastMonth] = useState(thisMonth);
  const [stopError, setStopError] = useState<string | null>(null);
  const stop = useMutation({
    mutationFn: () => auxApplicationsApi.stopMine(lastMonth),
    onSuccess: () => {
      setStopping(false);
      void qc.invalidateQueries({ queryKey: ['aux-pioneers'] });
      void qc.invalidateQueries({ queryKey: ['aux-applications'] });
    },
    onError: (e) => setStopError(extractErrorMessage(e)),
  });
  const offerUndo = useUndo();
  const takeBack = useMutation({
    mutationFn: (app: MyAuxApplication) => auxApplicationsApi.takeBack(app.id),
    onSuccess: (_v, was) => {
      setTakingBack(null);
      void qc.invalidateQueries({ queryKey: ['aux-applications'] });
      // Offered only before any brother answered, so nothing of anybody
      // else's goes with it: handed in again, as it was (undo R-11, stage 3).
      offerUndo({
        message: t('undo.auxApplicationTakenBack'),
        undo: async () => {
          await auxApplicationsApi.apply({
            months: was.months,
            untilCancelled: was.untilCancelled,
            reducedMonths: was.reducedMonths,
            confirmed: true,
          });
          await qc.invalidateQueries({ queryKey: ['aux-applications'] });
        },
      });
    },
  });

  if (appsQ.isLoading) {
    return (
      <View style={styles.centre}>
        <ActivityIndicator color={BRAND} />
      </View>
    );
  }
  if (appsQ.error || !appsQ.data) {
    return (
      <View style={styles.centre}>
        <LoadFailure error={appsQ.error} onRetry={() => void appsQ.refetch()} />
      </View>
    );
  }

  const apps = appsQ.data.applications;
  const pending = apps.find((a) => a.status === 'pending') ?? null;
  const approved = apps.filter((a) => a.status === 'approved');
  const serving = servingQ.data;
  const unbaptized =
    myPublisher?.appointment === 'unbaptized_publisher' ||
    myPublisher?.appointment === 'student';
  const permanent = !!myPublisher?.pioneerType && myPublisher.pioneerType !== 'none';
  const openEnded = !!serving?.current?.untilCancelled;
  // What lies ahead of this month, and what is already history — one pure
  // step (lib/aux-application myAuxPlan), tested in the gate.
  const yearsReady = yearsQ.isSuccess;
  const plan = myAuxPlan(yearsQ.data?.years ?? [], formatDateISO(new Date()));
  const ahead = plan.fixed;
  const aheadOpen = plan.openFrom !== null;
  const anyAhead = ahead.length > 0 || aheadOpen;
  const history = plan.history;
  const aheadLabel = [
    ahead.length > 0 ? capitalize(monthsLabel(ahead.map((c) => c.month), lang)) : null,
    plan.openFrom
      ? t('auxApp.my.fromUntilCancelled', { month: monthName(plan.openFrom, lang) })
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  // Nothing is offered before his months are known: an appointed man was
  // invited to apply while they loaded (review, 2 December 2026).
  const canApply =
    yearsReady &&
    !pending &&
    !unbaptized &&
    !permanent &&
    !openEnded &&
    !aheadOpen &&
    appsQ.data.committeeComplete;

  const stopOptions = serving?.current?.untilCancelled
    ? [addMonths(thisMonth, -1), thisMonth, addMonths(thisMonth, 1)].filter(
        (m) => m >= serving.current!.startMonth.slice(0, 7),
      )
    : [];
  const endsLater =
    serving?.current && !serving.current.untilCancelled && serving.current.endMonth
      ? serving.current.endMonth.slice(0, 7)
      : null;

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {(appsQ.data.reportsWithoutHours ?? []).map((r) => (
        <View key={r.reportId} style={[cardStyles.card, cardStyles.due]}>
          <View style={styles.top}>
            <MonthPlaque month={r.month} tone="due" />
            <Text style={[styles.quiet, { flex: 1, marginTop: 0 }]}>
              {t('auxApp.my.reportHours', { month: monthName(r.month, lang) })}
            </Text>
          </View>
          <Pressable
            style={styles.btn}
            onPress={() => router.push(`/service-reports/new?id=${r.reportId}` as never)}
            accessibilityRole="button"
          >
            <Text style={styles.btnText}>{t('auxApp.my.reportHoursBtn')}</Text>
          </Pressable>
        </View>
      ))}
      {pending ? (
        <View style={[cardStyles.card, cardStyles.due]}>
          <View style={styles.top}>
            <MonthPlaque month={pending.months[0]} tone="due" />
            <View style={{ flex: 1 }}>
              <Text style={styles.kicker}>{t('auxApp.my.applicationKicker')}</Text>
              <Text style={styles.title}>{t('auxApp.my.pending')}</Text>
            </View>
          </View>
          <Goals app={pending} lang={lang} />
          <Text style={styles.quiet}>{t('auxApp.my.pendingText')}</Text>
          {!pending.answered ? (
            <View style={styles.two}>
              <Pressable
                style={[styles.ghost, { flex: 1 }]}
                onPress={() => router.push(`/cart/aux-apply?id=${pending.id}` as never)}
                accessibilityRole="button"
              >
                <Text style={styles.ghostText}>{t('auxApp.my.change')}</Text>
              </Pressable>
              <Pressable
                style={[styles.ghost, styles.ghostGrey, { flex: 1 }]}
                onPress={() => setTakingBack(pending)}
                accessibilityRole="button"
              >
                <Text style={[styles.ghostText, { color: MUTED }]}>{t('auxApp.my.takeBack')}</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <Text style={styles.small}>{t('auxApp.my.answered')}</Text>
              <Pressable
                style={[styles.ghost, styles.ghostGrey]}
                onPress={() => setTakingBack(pending)}
                accessibilityRole="button"
              >
                <Text style={[styles.ghostText, { color: MUTED }]}>{t('auxApp.my.takeBack')}</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      {serving?.current ? (
        <View style={[cardStyles.card, cardStyles.done]}>
          <View style={styles.top}>
            <MonthPlaque month={thisMonth} tone="done" />
            <View style={{ flex: 1 }}>
              <Text style={styles.kicker}>{t('auxApp.my.servingKicker')}</Text>
              <Text style={styles.title}>
                {t('auxApp.my.servingTitle', {
                  month: capitalize(monthName(thisMonth, lang, false)),
                  n: serving.hourGoal ?? 30,
                })}
              </Text>
            </View>
          </View>
          <Text style={styles.quiet}>
            {serving.current.untilCancelled
              ? t('auxApp.my.untilCancelled')
              : t('auxApp.my.reportHint')}
          </Text>
          {endsLater && endsLater > thisMonth ? (
            <Text style={styles.small}>
              {t('auxApp.my.stoppedUntil', { month: monthName(endsLater, lang) })}
            </Text>
          ) : null}
          {stopOptions.length > 0 ? (
            <Pressable
              style={[styles.ghost, styles.ghostGrey]}
              onPress={() => {
                setLastMonth(thisMonth);
                setStopError(null);
                setStopping(true);
              }}
              accessibilityRole="button"
            >
              <Text style={[styles.ghostText, { color: MUTED }]}>{t('auxApp.my.stopBtn')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {serving?.current ? <HoursCard /> : null}

      {anyAhead && serving?.current ? (
        <View style={styles.row}>
          <Ionicons name="calendar-outline" size={20} color={BRAND} />
          <View style={{ flex: 1 }}>
            <Text style={styles.rowSub}>{t('auxApp.my.thenKicker')}</Text>
            <Text style={styles.rowTitle}>{aheadLabel}</Text>
          </View>
        </View>
      ) : null}

      {anyAhead && !serving?.current ? (
        <View style={[cardStyles.card, cardStyles.done]} testID="aux-appointed">
          <View style={styles.top}>
            <MonthPlaque month={ahead[0]?.month ?? plan.openFrom!} tone="done" />
            <View style={{ flex: 1 }}>
              <Text style={styles.kicker}>{t('auxApp.my.appointedKicker')}</Text>
              <Text style={styles.title}>{aheadLabel}</Text>
            </View>
          </View>
          {ahead.length === 0 ? null : (
            <View style={styles.chips}>
              {ahead.map((c) => (
                <Chip
                  key={c.month}
                  tone={c.goal === 15 ? 'amber' : 'blue'}
                  text={t('auxApp.my.monthGoal', {
                    month: capitalize(monthName(c.month, lang, false)),
                    n: c.goal,
                  })}
                />
              ))}
            </View>
          )}
          <Text style={styles.quiet}>{t('auxApp.my.appointedText')}</Text>
        </View>
      ) : null}

      {yearsQ.isError ? (
        <LoadFailure error={yearsQ.error} onRetry={() => void yearsQ.refetch()} />
      ) : null}

      {yearsReady && !pending && !serving?.current && !anyAhead ? (
        <View style={cardStyles.card}>
          <Text style={styles.kicker}>{t('auxApp.my.kicker')}</Text>
          <Text style={styles.title}>{t('auxApp.my.inviteTitle')}</Text>
          {unbaptized ? (
            <Text style={styles.quiet}>{t('auxApp.my.notBaptized')}</Text>
          ) : permanent ? (
            <Text style={styles.quiet}>{t('auxApp.my.permanent')}</Text>
          ) : !appsQ.data.committeeComplete ? (
            <Text style={styles.quiet}>{t('auxApp.my.committeeIncomplete')}</Text>
          ) : (
            <Text style={styles.quiet}>{t('auxApp.my.inviteText')}</Text>
          )}
          {canApply ? (
            <Pressable
              style={styles.btn}
              onPress={() => router.push('/cart/aux-apply' as never)}
              accessibilityRole="button"
            >
              <Text style={styles.btnText}>{t('auxApp.my.apply')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {(serving?.current || anyAhead) && canApply ? (
        <Pressable
          style={styles.row}
          onPress={() => router.push('/cart/aux-apply' as never)}
          accessibilityRole="button"
        >
          <Ionicons name="add-circle-outline" size={22} color={BRAND} />
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle}>{t('auxApp.my.applyMore')}</Text>
            <Text style={styles.rowSub}>{t('auxApp.my.applyMoreSub')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
        </Pressable>
      ) : null}

      {history.length > 0 ? (
        <>
          <Text style={styles.sect}>{t('auxApp.my.monthsTitle')}</Text>
          <View style={styles.yearsCard}>
            {history.map((y, i) => (
              <View key={y.year} style={[styles.yearRow, i > 0 && styles.yearLine]}>
                <View style={styles.yearHead}>
                  <Text style={styles.rowTitle}>{`${y.year}/${String(y.year + 1).slice(2)}`}</Text>
                  <Text style={styles.rowSub}>
                    {t('auxApp.my.yearSum', { count: y.cells.length, hours: y.hours })}
                  </Text>
                </View>
                <View style={styles.chips}>
                  {y.cells.map(({ cell, tone }) => (
                    <MonthCell key={cell.month} cell={cell} tone={tone} lang={lang} />
                  ))}
                </View>
              </View>
            ))}
          </View>
        </>
      ) : null}

      {approved.length > 0 ? (
        <>
          <Text style={styles.sect}>{t('auxApp.my.approvedTitle')}</Text>
          {approved.map((a) => (
            <View key={a.id} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>
                  {a.untilCancelled
                    ? t('auxApp.my.fromUntilCancelled', {
                        month: monthName(a.months[0], lang),
                      })
                    : capitalize(monthsLabel(a.months, lang))}
                </Text>
                <Text style={styles.rowSub}>
                  {t('auxApp.my.approvedOn', {
                    date: a.approvedAt
                      ? new Date(a.approvedAt).toLocaleDateString(lang, {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                        })
                      : '—',
                  })}
                </Text>
              </View>
              <Chip tone="green" text={t('auxApp.my.approvedChip')} />
            </View>
          ))}
        </>
      ) : null}

      <Dialog
        visible={stopping}
        title={t('auxApp.my.stopTitle')}
        icon="stop-circle-outline"
        iconTint="#b45309"
        iconBg="#fef3c7"
        cancelLabel={t('common.cancel')}
        confirmLabel={t('auxApp.my.stopConfirm')}
        pending={stop.isPending}
        onConfirm={() => stop.mutate()}
        onCancel={() => setStopping(false)}
      >
        <Text style={styles.quiet}>{t('auxApp.my.stopText')}</Text>
        <Text style={[styles.small, { marginTop: 10 }]}>{t('auxApp.my.lastMonth')}</Text>
        <View style={styles.two}>
          {stopOptions.map((m) => {
            const on = m === lastMonth;
            return (
              <Pressable
                key={m}
                onPress={() => setLastMonth(m)}
                style={[styles.ghost, { flex: 1 }, on ? styles.monthOn : styles.ghostGrey]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                {...ariaPressed(on)}
              >
                <Text style={[styles.ghostText, { color: on ? '#fff' : MUTED }]}>
                  {capitalize(monthName(m, lang, false))}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {stopError ? <Text style={styles.error}>{stopError}</Text> : null}
      </Dialog>

      <Dialog
        visible={!!takingBack}
        title={t('auxApp.my.takeBackTitle')}
        icon="arrow-undo-outline"
        cancelLabel={t('common.cancel')}
        confirmLabel={t('auxApp.my.takeBack')}
        pending={takeBack.isPending}
        onConfirm={() => takingBack && takeBack.mutate(takingBack)}
        onCancel={() => setTakingBack(null)}
      >
        <Text style={styles.quiet}>{t('auxApp.my.takeBackText')}</Text>
      </Dialog>
    </ScrollView>
  );
}

/**
 * One month of his history: «Март · 16 из 15 ч». Reached is green; a month
 * still running is blue; amber only for the report still open to him — the
 * one thing here that asks something of him.
 */
function MonthCell({ cell, tone, lang }: { cell: AuxCell; tone: MyAuxTone; lang: string }) {
  const { t } = useTranslation();
  const name = capitalize(monthName(cell.month, lang, false));
  switch (tone) {
    case 'reached':
    case 'below':
      return (
        <Chip
          tone={tone === 'reached' ? 'green' : 'grey'}
          text={t('auxApp.my.cellReported', { month: name, h: cell.hours ?? 0, n: cell.goal })}
        />
      );
    case 'running':
      return <Chip tone="blue" text={t('auxApp.my.cellNow', { month: name, n: cell.goal })} />;
    case 'due':
      return <Chip tone="amber" text={t('auxApp.my.cellAwaiting', { month: name })} />;
    default:
      return <Chip tone="grey" text={t('auxApp.my.cellNone', { month: name })} />;
  }
}

function Goals({ app, lang }: { app: MyAuxApplication; lang: string }) {
  const { t } = useTranslation();
  if (app.untilCancelled) {
    return (
      <Text style={styles.goals}>
        {t('auxApp.my.fromUntilCancelled', { month: monthName(app.months[0], lang) })}
      </Text>
    );
  }
  return (
    <View style={{ marginTop: 10 }}>
      {monthGoals(app.months, app.reducedMonths, lang).map((g) => (
        <Text key={g.month} style={styles.goals}>
          {t('auxApp.my.monthGoal', { month: g.label, n: g.hours })}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  content: { padding: 14, paddingBottom: 40 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  kicker: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 11,
    letterSpacing: 0.6,
    color: '#94a3b8',
    textTransform: 'uppercase',
  },
  title: { fontFamily: 'Manrope_800ExtraBold', fontSize: 19, color: INK, marginTop: 2 },
  quiet: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: MUTED, marginTop: 10, lineHeight: 19 },
  small: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: MUTED, marginTop: 10 },
  goals: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: INK, marginTop: 3 },
  two: { flexDirection: 'row', gap: 8, marginTop: 12 },
  btn: {
    backgroundColor: BRAND,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 14,
  },
  btnText: { color: '#fff', fontFamily: 'Manrope_800ExtraBold', fontSize: 15 },
  ghost: {
    borderWidth: 1,
    borderColor: '#a5f3fc',
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  ghostGrey: { borderColor: '#e2e8f0' },
  monthOn: { borderColor: BRAND, backgroundColor: BRAND },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c', marginTop: 8 },
  ghostText: { color: BRAND, fontFamily: 'Manrope_800ExtraBold', fontSize: 14.5 },
  sect: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 11.5,
    letterSpacing: 0.6,
    color: MUTED,
    textTransform: 'uppercase',
    marginTop: 18,
    marginBottom: 8,
    marginLeft: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 16,
    padding: 12,
    marginBottom: 8,
  },
  rowTitle: { fontFamily: 'Manrope_700Bold', fontSize: 14.5, color: INK },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  yearsCard: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  yearRow: { paddingVertical: 12 },
  yearLine: { borderTopWidth: 1, borderTopColor: '#eef2f6' },
  yearHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  rowSub: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: MUTED, marginTop: 2 },
});
