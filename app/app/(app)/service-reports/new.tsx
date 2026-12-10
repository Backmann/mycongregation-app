import { NotYetMemberWarning } from '../../../components/reports/BeforeMember';
import { KeyboardScroll } from '../../../components/KeyboardScroll';
import { useUndo } from '../../../lib/undo';
import { goBack } from '../../../components/NavHistory';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { confirm } from '../../../components/ConfirmHost';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../../lib/auth';
import {
  extractErrorMessage,
  meApi,
  serviceReportsApi,
} from '../../../lib/api';
import { useTranslation } from 'react-i18next';
import { LoadFailure } from '../../../components/LoadFailure';
import { formatMonthLabel } from '../../../lib/i18n';
import { notify } from '../../../lib/error-bus';
import { failsScreen } from '../../../lib/screen-failure';
import { serviceLogApi } from '../../../lib/api';
import { flushLog, formatDuration, useLogQueue } from '../../../lib/useServiceLog';
import { discardUnsent, pendingOps, withPending } from '../../../lib/service-log-queue';
import { reportCounted } from '../../../lib/hours-days';
import { ariaPressed } from '../../../lib/aria';

// formatMonth replaced by formatMonthLabel from lib/i18n.ts

function getRecentMonths(): { value: string; label: string }[] {
  const now = new Date();
  const months: { value: string; label: string }[] = [];
  // Start from last month: the current month has not finished yet, so a report
  // for it cannot be submitted (in July you report for June).
  for (let i = 1; i <= 3; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    months.push({
      value: `${yyyy}-${mm}`,
      label: formatMonthLabel(`${yyyy}-${mm}`),
    });
  }
  return months;
}

/**
 * The server refusing a month it already holds.
 *
 * It answers 409 with a sentence written for a developer, in English — and
 * that sentence was going straight onto the screen of a publisher filing a
 * report. The status is the part worth reading; the wording belongs to us.
 */
function isAlreadySubmitted(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    (error as { response?: { status?: number } }).response?.status === 409
  );
}

/** YYYY-MM-DD or YYYY-MM-01 → YYYY-MM */
function toYearMonth(s: string): string {
  return s.slice(0, 7);
}

export default function NewOrEditServiceReportScreen() {
  const { t, i18n: i18nInstance } = useTranslation();
  const offerUndo = useUndo();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const params = useLocalSearchParams<{
    id?: string;
    publisherId?: string;
    onBehalfName?: string;
    onBehalfIsPioneer?: string;
    reportMonth?: string;
  }>();
  const editId = typeof params.id === 'string' ? params.id : undefined;
  const onBehalfPublisherId =
    typeof params.publisherId === 'string' ? params.publisherId : undefined;
  const onBehalfName =
    typeof params.onBehalfName === 'string' ? params.onBehalfName : undefined;
  const onBehalfIsPioneer = params.onBehalfIsPioneer === '1';
  const preFilledMonth =
    typeof params.reportMonth === 'string' ? params.reportMonth : undefined;
  const isEditMode = !!editId;
  const isOnBehalf = !!onBehalfPublisherId && !isEditMode;

  // Resolve current user's publisher (used for SELF submissions only).
  /**
   * Who am I, as a publisher.
   *
   * This used to pull the whole roster and look for the row whose userId
   * matched the signed-in user. That row never comes back for an ordinary
   * publisher: `userId` is one of the private fields the roster strips, so
   * nobody could see who has a login and who has not. The search therefore
   * always failed, and the screen concluded «Ваш аккаунт не привязан к записи
   * возвещателя» — for every publisher in the congregation, at exactly the
   * moment reports are due.
   *
   * /me/publisher answers the question directly, and is the endpoint that
   * exists for it: the server knows which publisher the login belongs to and
   * does not have to reveal that about anybody else.
   */
  const {
    data: myPublisher,
    isLoading: isLoadingPublisher,
    error: myPublisherError,
    refetch: refetchMyPublisher,
  } = useQuery({
    throwOnError: failsScreen,
    queryKey: ['me', 'publisher'],
    queryFn: async () => (await meApi.publisher()).publisher,
    enabled: !!user,
  });

  // Edit mode: fetch the report being edited.
  const { data: editingReport, isLoading: isLoadingReport } = useQuery({
    queryKey: ['service-report', editId],
    queryFn: () => serviceReportsApi.getById(editId!),
    enabled: isEditMode,
  });

  // Self-create: list user's reports to detect duplicate months.
  // Not used for edit mode or on-behalf submissions (target's history is
  // not available client-side; server catches duplicates via 23505).
  const { data: myReports } = useQuery({
    queryKey: ['service-reports', 'my'],
    queryFn: () => serviceReportsApi.listMy(),
    enabled: !isEditMode && !isOnBehalf,
  });

  // formatMonthLabel reads global i18next state — re-memoize when language changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const recentMonths = useMemo(() => getRecentMonths(), [i18nInstance.language]);
  const submittedMonths = useMemo(() => {
    if (!myReports) return new Set<string>();
    return new Set(myReports.map((r) => toYearMonth(r.reportMonth)));
  }, [myReports]);

  const [reportMonth, setReportMonth] = useState(
    preFilledMonth ? toYearMonth(preFilledMonth) : recentMonths[0].value,
  );

  /**
   * Which form THIS month wants, asked of the server (28 October 2026).
   *
   * The form used to judge by today's card — «is he a pioneer now» — while
   * the server, which refuses the wrong shape, asks his spells for the month
   * being reported. A sister who stopped pioneering in September was offered
   * «участвовал ли» for August and then refused; a new pioneer was offered
   * hours for the month before he began. One question, one answerer now.
   * It also brings the studies of the latest report, offered as a hint.
   */
  // Asked in edit mode too (29 October 2026): a month can become auxiliary
  // after the report came in as «participated» — the report's own shape then
  // says the wrong thing, and the server asks for the hours.
  const formFor = isEditMode
    ? editingReport && editingReport.publisherId !== myPublisher?.id
      ? editingReport.publisherId
      : undefined
    : isOnBehalf
      ? onBehalfPublisherId
      : undefined;
  const formMonth = isEditMode
    ? editingReport
      ? toYearMonth(editingReport.reportMonth)
      : ''
    : reportMonth;
  const formQ = useQuery({
    queryKey: ['report-form', formMonth, formFor ?? 'self'],
    queryFn: () => serviceReportsApi.form(formMonth, formFor),
    enabled: !!formMonth && (!isEditMode || !!editingReport),
    retry: false,
  });
  const iAmAuxThisMonth = formQ.data?.auxiliary === true;

  // Opening on a month already handed in showed the whole form above a dead
  // button. Without a month named, the form opens on the first one still due.
  const [monthChosenByHand, setMonthChosenByHand] = useState(!!preFilledMonth);
  useEffect(() => {
    if (monthChosenByHand || isEditMode || isOnBehalf || !myReports) return;
    const free = recentMonths.find((m) => !submittedMonths.has(m.value));
    if (free && free.value !== reportMonth) setReportMonth(free.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myReports, monthChosenByHand]);

  const [servedThisMonth, setServedThisMonth] = useState<boolean | null>(null);
  const [hours, setHours] = useState('');
  /**
   * Empty, not '0'.
   *
   * The field used to open with a zero already in it, so anyone with studies
   * to report had to delete a character before typing — and on a phone, with
   * the cursor at the end, that is a fiddly little fight at the exact moment a
   * person is trying to be quick. Empty reads the same to the eye (the
   * placeholder still shows 0) and submits the same: no answer means none.
   */
  const [bibleStudies, setBibleStudies] = useState('');
  const [notes, setNotes] = useState('');
  const [submitted, setSubmitted] = useState(false);

  /** Digits only: a numeric keyboard still offers dots, commas and minuses. */
  const onlyDigits = (v: string) => v.replace(/[^0-9]/g, '').slice(0, 4);
  const studiesCount = parseInt(bibleStudies || '0', 10) || 0;
  const stepStudies = (by: number) => {
    const next = Math.max(0, studiesCount + by);
    setBibleStudies(next === 0 ? '' : String(next));
  };

  useEffect(() => {
    if (editingReport) {
      setReportMonth(toYearMonth(editingReport.reportMonth));
      setServedThisMonth(editingReport.servedThisMonth);
      setHours(
        editingReport.hoursReported !== null
          ? String(editingReport.hoursReported)
          : '',
      );
      // Same rule going the other way: a zero on file shows as an empty field,
      // so correcting a report starts from the same clean slate as filing one.
      setBibleStudies(
        editingReport.bibleStudies ? String(editingReport.bibleStudies) : '',
      );
      setNotes(editingReport.notes ?? '');
    }
  }, [editingReport]);

  // Pioneer status comes from the TARGET publisher in on-behalf mode,
  // not the caller (a publisher submitting for a pioneer must use the
  // pioneer form variant).
  // Form variant:
  // - edit mode: derive from the existing report itself (hoursReported set ⇒
  //   hours form). This is authoritative regardless of who is editing or the
  //   author's current pioneerType, and correctly covers auxiliary pioneers.
  // - on-behalf: from the target publisher's flag passed in.
  // - self-create: own pioneerType, or auxiliary pioneer this month.
  const isPioneer = isEditMode
    ? formQ.data
      ? formQ.data.wantsHours
      : editingReport?.hoursReported != null
    : formQ.data
      ? formQ.data.wantsHours
      : isOnBehalf
        ? onBehalfIsPioneer
        : (myPublisher?.pioneerType != null &&
            myPublisher.pioneerType !== 'none') ||
          iAmAuxThisMonth;
  /**
   * HIS OWN HOURS LOG, INTO THE REPORT (29 October 2026). Filing his own
   * report for a month he kept the log in: the hours come in already
   * written — whole hours by the rule — and credited hours as a line in the
   * note. Everything stays his to change before he sends it. Filled once
   * per month, and only into empty fields: nothing he typed is replaced.
   */
  const logQ = useQuery({
    queryKey: ['service-log', 'month', reportMonth],
    queryFn: () => serviceLogApi.month(reportMonth),
    enabled: !isEditMode && !isOnBehalf && !!reportMonth,
    retry: false,
  });
  // Entries written but not yet sent count too (28 November 2026: an hour
  // still on the phone was left out of the report, and the server then
  // refused it — the report was in). Filled only once the phone's queue has
  // been read, so «nothing waiting» is a fact, not a guess.
  const { ops: logOps, ready: logQueueReady } = useLogQueue();
  // The log's other open months, to tell a new entry from one moved here.
  const logOverviewQ = useQuery({
    queryKey: ['service-log', 'overview'],
    queryFn: () => serviceLogApi.overview(),
    enabled: !isEditMode && !isOnBehalf,
    retry: false,
  });
  const elsewhereIds = useMemo(
    () =>
      new Set(
        (logOverviewQ.data?.months ?? [])
          .filter((m) => m.month !== reportMonth.slice(0, 7))
          .flatMap((m) => m.entries.map((e) => e.id)),
      ),
    [logOverviewQ.data, reportMonth],
  );
  const countedOps = useMemo(
    () => reportCounted(logOps, reportMonth.slice(0, 7), elsewhereIds),
    [logOps, reportMonth, elsewhereIds],
  );
  const logMonth = useMemo(
    () => (logQ.data ? withPending(logQ.data, countedOps) : null),
    [logQ.data, countedOps],
  );
  // Filled from an answer fetched for this screen, not a cached one from
  // earlier (independent review): an entry sent since would be missing.
  const logFresh =
    logQueueReady &&
    logQ.isFetchedAfterMount &&
    !logQ.isFetching &&
    logOverviewQ.isFetchedAfterMount &&
    !logOverviewQ.isFetching;
  const fromLog =
    logMonth && logMonth.role !== null && !logMonth.report && logMonth.entries.length > 0
      ? logMonth
      : null;
  const [filledFrom, setFilledFrom] = useState<string | null>(null);
  useEffect(() => {
    if (!logFresh || !fromLog || filledFrom === fromLog.month) return;
    setFilledFrom(fromLog.month);
    if (fromLog.fieldMinutes > 0) setHours((h) => (h ? h : String(fromLog.reportHours)));
    if (fromLog.creditMinutes > 0) {
      const what = [
        ...new Set(
          fromLog.entries
            .filter((e) => e.kind === 'credit' && e.note)
            .map((e) => (e.note as string).trim()),
        ),
      ].join(', ');
      const line = t(what ? 'hoursLog.report.creditNoteWhat' : 'hoursLog.report.creditNote', {
        dur: formatDuration(fromLog.creditMinutes, t),
        what,
      });
      setNotes((n) => (n ? n : line));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromLog?.month, logFresh]);

  /** The studies of his latest report — offered while the field is empty. */
  const studiesHint =
    !isEditMode && !bibleStudies && (formQ.data?.lastStudies ?? 0) > 0 && servedThisMonth !== false
      ? {
          n: formQ.data!.lastStudies as number,
          month: formQ.data!.lastStudiesMonth
            ? new Date(`${formQ.data!.lastStudiesMonth.slice(0, 7)}-01T12:00:00`).toLocaleDateString(
                i18nInstance.language,
                { month: 'long' },
              )
            : '',
        }
      : null;
  /** Every month the form offers is already in — nothing to fill. */
  const allIn =
    !isEditMode &&
    !isOnBehalf &&
    !preFilledMonth &&
    !!myReports &&
    recentMonths.every((m) => submittedMonths.has(m.value));

  /**
   * Everything a handed-in, corrected or removed report changes, in one place
   * (1 November 2026). Each path refreshed its own few lists, and the
   * «сдан / не сдан» card on Отчёты was in none of them.
   */
  const refreshAfterReport = () => {
    for (const key of [
      ['service-reports'],
      ['reports', 'my-standing'],
      ['publisher-history'],
      ['report-collection'],
      // The secretary's summary of the month.
      ['group-reports'],
      // The month's log now defers to the report.
      ['service-log'],
    ]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  };

  /** The unsent entries he agreed to hand in with the report. */
  const unsentCounted = useRef<Set<string> | null>(null);
  const submitMutation = useMutation({
    // Shown in place by this form — keep it out of the global error strip,
    // which was repeating the very same sentence a second time.
    meta: { inlineError: true },
    mutationFn: () =>
      serviceReportsApi.submit({
        reportMonth,
        publisherId: isOnBehalf ? onBehalfPublisherId : undefined,
        servedThisMonth:
          !isPioneer && servedThisMonth !== null ? servedThisMonth : undefined,
        hoursReported: isPioneer ? parseInt(hours, 10) : undefined,
        bibleStudies: parseInt(bibleStudies || '0', 10),
        notes: notes.trim() || undefined,
      }),
    onSuccess: () => {
      // Only now, with the report in: had it failed, they still had to go.
      if (unsentCounted.current && user?.id) {
        void discardUnsent(user.id, unsentCounted.current);
        unsentCounted.current = null;
      }
      refreshAfterReport();
      setSubmitted(true);
    },
    onError: (err) => {
      unsentCounted.current = null;
      // 409 means the month is already filed — most often because it was filed
      // somewhere else: another device, another tab, or an elder entering it
      // for this publisher. The screen's list of months was simply older than
      // the truth, so it offered a month that is gone. Refetch, and the month
      // marks itself «сдан» instead of leaving a red line the reader cannot
      // act on.
      if (isAlreadySubmitted(err)) {
        void queryClient.invalidateQueries({ queryKey: ['service-reports'] });
      }
    },
  });

  const updateMutation = useMutation({
    meta: { inlineError: true },
    mutationFn: () =>
      serviceReportsApi.update(editId!, {
        servedThisMonth:
          !isPioneer && servedThisMonth !== null ? servedThisMonth : undefined,
        hoursReported: isPioneer ? parseInt(hours, 10) : undefined,
        bibleStudies: parseInt(bibleStudies || '0', 10),
        notes: notes.trim() || undefined,
      }),
    onSuccess: () => {
      refreshAfterReport();
      queryClient.invalidateQueries({ queryKey: ['service-report', editId] });
      setSubmitted(true);
    },
  });

  const mutation = isEditMode ? updateMutation : submitMutation;
  const isMonthLocked = isEditMode || isOnBehalf;

  function isDuplicateMonth(): boolean {
    return !isEditMode && !isOnBehalf && submittedMonths.has(reportMonth);
  }

  /**
   * Why the submit button is off, in words.
   *
   * It used to be a grey rectangle with the explanation wired to onPress — and
   * a disabled Pressable never fires onPress, so that explanation could not be
   * reached by anyone. A person was left tapping a dead button with nothing to
   * read.
   */
  function blockedReason(): string | null {
    if (isDuplicateMonth()) return t('reports.alreadySubmitted');
    if (isPioneer) {
      if (!hours.trim()) return t('reports.blocked.hoursNeeded');
      const h = parseInt(hours, 10);
      if (isNaN(h) || h < 0 || h > 744) return t('reports.blocked.hoursRange');
      return null;
    }
    if (servedThisMonth === null) return t('reports.blocked.answerNeeded');
    return null;
  }

  function canSubmit(): boolean {
    if (mutation.isPending) return false;
    if (isEditMode && !editingReport) return false;
    if (isDuplicateMonth()) return false;
    if (isPioneer) {
      const h = parseInt(hours, 10);
      return !isNaN(h) && h >= 0 && h <= 744;
    }
    return servedThisMonth !== null;
  }

  /** His unsent entries this report counts, still on the phone. */
  function countedStillUnsent() {
    if (!user?.id) return [];
    return reportCounted(pendingOps(user.id), reportMonth.slice(0, 7), elsewhereIds);
  }

  const [sendingFirst, setSendingFirst] = useState(false);
  async function handleSubmit() {
    if (sendingFirst) return;
    if (canSubmit() && fromLog && user?.id && countedStillUnsent().length > 0) {
      setSendingFirst(true);
      try {
        // Send them first: once the report is in, the month is closed to them.
        await flushLog(user.id);
        const left = countedStillUnsent();
        if (left.length > 0) {
          const ok = await confirm({
            title: t('hoursLog.report.unsentTitle'),
            body: t('hoursLog.report.unsentBody', { count: left.length }),
            confirmLabel: t('hoursLog.report.unsentSubmit'),
          });
          if (!ok) return;
          // Counted in the report: once it is in, they are the report's.
          unsentCounted.current = new Set(left.map((o) => o.id));
        }
      } finally {
        setSendingFirst(false);
      }
    }
    if (!canSubmit()) {
      if (isDuplicateMonth()) {
        notify(
          t('reports.alerts.alreadySubmittedTitle'),
          t('reports.alerts.alreadySubmittedBody', { month: formatMonthLabel(reportMonth) }),
        );
        return;
      }
      notify(
        t('reports.alerts.validationTitle'),
        isPioneer
          ? t('reports.alerts.validationHours')
          : isOnBehalf
            ? t('reports.alerts.validationServedOnBehalf')
            : t('reports.alerts.validationServedSelf'),
      );
      return;
    }
    mutation.mutate();
  }

  if (isLoadingPublisher || (isEditMode && isLoadingReport)) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  // A failed request is not the same as "you have no publisher record", and
  // saying the second when the first happened sends the reader to an elder
  // over a network error.
  if (!isOnBehalf && myPublisherError) {
    return (
      <View style={styles.center}>
        <LoadFailure error={myPublisherError} onRetry={refetchMyPublisher} />
      </View>
    );
  }

  // For self submissions, caller must have a publisher record.
  // On-behalf submissions work even for admin users with no publisher.
  if (!isOnBehalf && !myPublisher) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>
          {t('reports.errors.notLinkedToPublisher')}
        </Text>
      </View>
    );
  }

  if (isEditMode && editingReport && !editingReport.canEdit) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>
          {t('reports.errors.selfEditWindowClosed')}
        </Text>
      </View>
    );
  }

  if (allIn && !submitted) {
    return (
      <View style={styles.doneScreen}>
        <View style={[styles.doneMark, { backgroundColor: '#0e7490' }]}>
          <Ionicons name="checkmark-done" size={36} color="#fff" />
        </View>
        <Text style={styles.doneTitle}>{t('reports.allIn.title')}</Text>
        <Text style={styles.doneMonthPlain}>{t('reports.allIn.body')}</Text>
        <Pressable style={styles.doneBtn} onPress={() => goBack('/service-reports')}>
          <Text style={styles.doneBtnText}>{t('common.done')}</Text>
        </Pressable>
      </View>
    );
  }

  const screenTitle = isEditMode
    ? t('reports.title.edit')
    : isOnBehalf
      ? t('reports.title.onBehalf')
      : t('reports.title.new');

  // WHOSE report is on the screen.
  //
  // In edit mode this used to fall through to «my own card», because
  // `isOnBehalf` is deliberately false while editing. So opening Наталья's
  // month from her history put the READER's name and pioneer badge at the top
  // of her report — and it looked, convincingly, like your own. The report
  // itself now says who it belongs to.
  const personName = isEditMode
    ? (editingReport?.publisherName ?? myPublisher?.displayName ?? '')
    : isOnBehalf
      ? (onBehalfName ?? t('reports.publisher'))
      : (myPublisher?.displayName ?? '');
  /** True when this is somebody else's report — the header must say so. */
  const editingSomebodyElse =
    isEditMode &&
    !!editingReport?.publisherId &&
    !!myPublisher?.id &&
    editingReport.publisherId !== myPublisher.id;
  const monthLabel = formatMonthLabel(reportMonth);
  const reason = blockedReason();

  // Said out loud, then out of the way. A form that closes the moment you
  // press the button leaves you wondering whether it went; a screen that waits
  // for another tap is one tap too many.
  if (submitted) {
    return (
      <View style={styles.doneScreen}>
        <View style={styles.doneMark}>
          <Ionicons name="checkmark" size={40} color="#fff" />
        </View>
        <Text style={styles.doneTitle}>
          {isEditMode ? t('reports.done.updated') : t('reports.done.accepted')}
        </Text>
        <Text style={styles.doneMonth}>{monthLabel}</Text>
        <View style={styles.doneFigures}>
          {isPioneer ? (
            <Text style={styles.doneFigure}>
              {t('reports.done.hours', { count: parseInt(hours || '0', 10) })}
            </Text>
          ) : (
            <Text style={styles.doneFigure}>
              {servedThisMonth
                ? t('reports.done.shared')
                : t('reports.done.didNotShare')}
            </Text>
          )}
          {studiesCount > 0 ? (
            <Text style={styles.doneFigure}>
              {t('reports.studies', { count: studiesCount })}
            </Text>
          ) : null}
        </View>
        <Pressable style={styles.doneBtn} onPress={() => goBack('/service-reports')}>
          <Text style={styles.doneBtnText}>{t('common.done')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      // iOS only. On Android the app runs edge to edge and the window does
      // NOT resize for the keyboard; the form below is a KeyboardScroll and
      // makes its own room (2 November 2026) — both at once lift it twice.
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: '#f1f5f9' }}
    >
      <Stack.Screen options={{ title: screenTitle }} />
      <KeyboardScroll
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {/* Who and which month — the two facts a person checks before typing
            anything, together, once, at the top. */}
        <View style={[styles.headCard, isOnBehalf && styles.headCardOnBehalf]}>
          {isOnBehalf ? (
            <Text style={styles.headKicker}>
              {t('reports.submittingOnBehalfOf')}
            </Text>
          ) : isEditMode ? (
            <Text style={styles.headKicker}>
              {editingSomebodyElse
                ? t('reports.editingSomebodyElse')
                : t('reports.editingReport')}
            </Text>
          ) : null}
          <Text style={styles.headName}>{personName}</Text>
          <View style={styles.badgeRow}>
            {isPioneer ? (
              <View style={styles.badge}>
                <Ionicons name="infinite" size={13} color="#0F6E56" />
                <Text style={styles.badgeText}>
                  {/* «I am an auxiliary pioneer this month» is a fact about
                      the READER, so it has no business on somebody else's
                      report — it was labelling their month by your standing. */}
                  {iAmAuxThisMonth && !isOnBehalf && !isEditMode
                    ? t('reports.badge.auxPioneer')
                    : t('reports.badge.pioneer')}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <Text style={styles.label}>{t('reports.reportMonth')}</Text>
        {isMonthLocked ? (
          <View style={[styles.monthChip, styles.monthChipLocked]}>
            <Text style={styles.monthChipText}>{monthLabel}</Text>
          </View>
        ) : (
          <View style={styles.monthRow}>
            {recentMonths.map((m) => {
              const isSelected = reportMonth === m.value;
              const isTaken = submittedMonths.has(m.value);
              return (
                <Pressable
                  key={m.value}
                  onPress={() => {
                    if (isTaken) return;
                    setMonthChosenByHand(true);
                    setReportMonth(m.value);
                  }}
                  disabled={isTaken}
                  accessibilityRole="button"
                  accessibilityState={{
                    selected: isSelected,
                    disabled: isTaken,
                  }}
                  {...ariaPressed(isSelected)}
                  style={[
                    styles.monthChip,
                    isSelected && styles.monthChipActive,
                    isTaken && styles.monthChipTaken,
                  ]}
                >
                  <Text
                    style={[
                      styles.monthChipText,
                      isSelected && styles.monthChipTextActive,
                      isTaken && styles.monthChipTextTaken,
                    ]}
                  >
                    {m.label}
                  </Text>
                  {/* «Сдан» in words. A bare tick had to be guessed at, and it
                      is the difference between "done" and "chosen". */}
                  {isTaken ? (
                    <Text style={styles.monthChipTaken2}>
                      {t('reports.monthDone')}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        )}

        {/* The month comes before his «в нашем собрании с» (R-41). */}
        {formFor && (formQ.data?.notCounted || formQ.data?.notYetMember) ? (
          <NotYetMemberWarning
            publisherId={formFor}
            reportMonth={formMonth}
            memberSince={formQ.data?.notYetMember ?? null}
          />
        ) : null}

        {fromLog && isPioneer ? (
          <View style={styles.fromLog}>
            <Ionicons name="time-outline" size={18} color="#0e7490" />
            <View style={{ flex: 1 }}>
              <Text style={styles.fromLogTitle}>
                {t('hoursLog.report.fromLog', { dur: formatDuration(fromLog.fieldMinutes, t) })}
              </Text>
              <Text style={styles.fromLogSub}>
                {[
                  fromLog.creditMinutes > 0
                    ? t('hoursLog.report.creditToNote', { dur: formatDuration(fromLog.creditMinutes, t) })
                    : null,
                  fromLog.fieldMinutes % 60 > 0 ? t('hoursLog.month.rounding') : null,
                ]
                  .filter(Boolean)
                  .join(' ')}
              </Text>
              {fromLog.pendingIds.length > 0 ? (
                <Text style={styles.fromLogSub} testID="report-log-unsent">
                  {t('hoursLog.report.unsentCounted', { count: fromLog.pendingIds.length })}
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}

        <View style={styles.card}>
          {isPioneer ? (
            <>
              <Text style={styles.fieldLabel}>{t('reports.hoursLabel')}</Text>
              {/* The one number this report is about, sized like it. */}
              <View style={styles.bigInputRow}>
                <TextInput
                  style={styles.bigInput}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  value={hours}
                  onChangeText={(v) => setHours(onlyDigits(v))}
                  placeholder="0"
                  placeholderTextColor="#cbd5e1"
                  maxLength={3}
                  selectTextOnFocus
                  accessibilityLabel={t('reports.hoursLabel')}
                />
                <Text style={styles.bigInputUnit}>
                  {t('common.hourUnit')}
                </Text>
              </View>
            </>
          ) : (
            <>
              <Text style={styles.fieldLabel}>
                {isOnBehalf
                  ? t('reports.didTheyShare')
                  : t('reports.didYouShare')}
              </Text>
              <View style={styles.toggleRow}>
                <Pressable
                  onPress={() => setServedThisMonth(true)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: servedThisMonth === true }}
                  {...ariaPressed(servedThisMonth === true)}
                  style={[
                    styles.toggleBtn,
                    servedThisMonth === true && styles.toggleBtnYes,
                  ]}
                >
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={18}
                    color={servedThisMonth === true ? '#0e7490' : '#64748b'}
                  />
                  <Text
                    style={[
                      styles.toggleText,
                      servedThisMonth === true && styles.toggleTextActive,
                    ]}
                  >
                    {t('common.yes')}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setServedThisMonth(false);
                    // Nobody conducts a study in a month they did not share in;
                    // leaving a number behind would file a report that argues
                    // with itself.
                    setBibleStudies('');
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: servedThisMonth === false }}
                  {...ariaPressed(servedThisMonth === false)}
                  style={[
                    styles.toggleBtn,
                    servedThisMonth === false && styles.toggleBtnNo,
                  ]}
                >
                  <Ionicons
                    name="remove-circle-outline"
                    size={18}
                    color={servedThisMonth === false ? '#334155' : '#64748b'}
                  />
                  <Text
                    style={[
                      styles.toggleText,
                      servedThisMonth === false && styles.toggleTextActive,
                    ]}
                  >
                    {t('common.no')}
                  </Text>
                </Pressable>
              </View>
            </>
          )}

          {isPioneer || servedThisMonth !== false ? (
            <>
              <View style={styles.divider} />
              <Text style={styles.fieldLabel}>{t('reports.bibleStudies')}</Text>
              {/* Nearly always 0, 1 or 2 — two taps beat opening a keyboard,
                  and typing still works for the rest. */}
              <View style={styles.stepperRow}>
                <Pressable
                  onPress={() => stepStudies(-1)}
                  disabled={studiesCount === 0}
                  hitSlop={6}
                  accessibilityLabel={t('reports.studiesMinus')}
                  style={[
                    styles.stepBtn,
                    studiesCount === 0 && styles.stepBtnOff,
                  ]}
                >
                  <Ionicons
                    name="remove"
                    size={20}
                    color={studiesCount === 0 ? '#cbd5e1' : '#0f172a'}
                  />
                </Pressable>
                <TextInput
                  style={styles.stepValue}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  value={bibleStudies}
                  onChangeText={(v) => setBibleStudies(onlyDigits(v))}
                  placeholder="0"
                  placeholderTextColor="#cbd5e1"
                  maxLength={2}
                  selectTextOnFocus
                  accessibilityLabel={t('reports.bibleStudies')}
                />
                <Pressable
                  onPress={() => stepStudies(1)}
                  hitSlop={6}
                  accessibilityLabel={t('reports.studiesPlus')}
                  style={styles.stepBtn}
                >
                  <Ionicons name="add" size={20} color="#0f172a" />
                </Pressable>
              </View>
              {/* Studies run for months: last month's number, one tap away —
                  offered, never filled in for him. */}
              {studiesHint ? (
                <Pressable
                  style={styles.hintChip}
                  onPress={() => setBibleStudies(String(studiesHint.n))}
                  accessibilityRole="button"
                >
                  <Ionicons name="refresh" size={14} color="#0e7490" />
                  <Text style={styles.hintChipText}>
                    {t('reports.studiesLikeLast', { month: studiesHint.month, n: studiesHint.n })}
                  </Text>
                </Pressable>
              ) : null}
            </>
          ) : null}

          <View style={styles.divider} />
          <Text style={styles.fieldLabel}>{t('reports.notesOptional')}</Text>
          <TextInput
            style={styles.notesInput}
            multiline
            value={notes}
            onChangeText={setNotes}
            placeholder={t('reports.notesPlaceholder')}
            placeholderTextColor="#cbd5e1"
            textAlignVertical="top"
          />
        </View>

        {mutation.isError &&
          (isAlreadySubmitted(mutation.error) ? (
            <View style={styles.noticeBox}>
              <Ionicons name="information-circle" size={18} color="#0369a1" />
              <Text style={styles.noticeText}>
                {t('reports.alreadySubmittedFor', { month: monthLabel })}
              </Text>
            </View>
          ) : (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>
                {extractErrorMessage(mutation.error)}
              </Text>
            </View>
          ))}

        {isEditMode &&
          editId &&
          (user?.role === 'admin' || user?.role === 'elder') && (
            <Pressable
              onPress={() =>
                router.push(
                  `/service-reports/audit-log?id=${editId}&from=${encodeURIComponent(
                    `/service-reports/new?id=${editId}`,
                  )}` as any,
                )
              }
              style={styles.historyBtn}
              hitSlop={8}
            >
              <Ionicons name="time-outline" size={18} color="#0ea5e9" />
              <Text style={styles.historyBtnText}>
                {t('reports.viewEditHistory')}
              </Text>
            </Pressable>
          )}

        {/* Taking a report back, where it can be checked before it is done.
            An overseer ticking the wrong line used to be uncorrectable by
            anybody: the app had editing and no removing, so a mistaken row
            counted for ever — in who handed in, in the status, in the annual
            report. Soft, journalled, and reversible. */}
        {isEditMode && editingReport?.canEdit ? (
          <Pressable
            onPress={async () => {
              const ok = await confirm({
                title: t('reports.remove.title'),
                body: t('reports.remove.body', {
                  name: personName,
                  month: monthLabel,
                }),
                confirmLabel: t('reports.remove.confirm'),
              });
              if (!ok) return;
              const removedId = editingReport.id;
              await serviceReportsApi.remove(removedId);
              refreshAfterReport();
              // The strip outlives this screen, which closes now (lib/undo.tsx).
              offerUndo({
                message: t('undo.reportRemoved'),
                undo: async () => {
                  await serviceReportsApi.restore(removedId);
                  refreshAfterReport();
                },
              });
              goBack('/service-reports');
            }}
            style={styles.removeBtn}
          >
            <Ionicons name="trash-outline" size={17} color="#b91c1c" />
            <Text style={styles.removeBtnText}>{t('reports.remove.action')}</Text>
          </Pressable>
        ) : null}

      </KeyboardScroll>
      {/* The button stays under the thumb, whatever the length of the form. */}
      <View style={styles.footer}>
          <Pressable
            onPress={handleSubmit}
            disabled={!canSubmit() || sendingFirst}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.submitBtn,
              !canSubmit() && styles.submitBtnDisabled,
              pressed && canSubmit() && styles.submitBtnPressed,
            ]}
          >
            {mutation.isPending || sendingFirst ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.submitBtnText}>
                {isEditMode
                  ? t('reports.updateReport')
                  : t('reports.submitForMonth', { month: monthLabel })}
              </Text>
            )}
          </Pressable>
          {reason ? <Text style={styles.blockedHint}>{reason}</Text> : null}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fromLog: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    backgroundColor: '#ecfeff',
    borderWidth: 1,
    borderColor: '#a5f3fc',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  fromLogTitle: { fontFamily: 'Manrope_800ExtraBold', fontSize: 14, color: '#0f172a' },
  fromLogSub: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: '#475569', marginTop: 3, lineHeight: 18 },
  container: { padding: 16, paddingBottom: 24 },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 16,
    backgroundColor: '#f1f5f9',
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
  },
  doneMonthPlain: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 14.5,
    color: '#64748b',
    marginTop: 6,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 320,
  },
  hintChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'center',
    marginTop: 12,
    backgroundColor: '#ecfeff',
    borderWidth: 1,
    borderColor: '#a5f3fc',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  hintChipText: { color: '#0e7490', fontFamily: 'Manrope_700Bold', fontSize: 13 },

  // ---- Accepted ----
  doneScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    backgroundColor: '#f1f5f9',
  },
  doneMark: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#10b981',
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneTitle: {
    fontSize: 20,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
    marginTop: 18,
    textAlign: 'center',
  },
  doneMonth: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 15,
    color: '#64748b',
    marginTop: 2,
    textTransform: 'capitalize',
  },
  doneFigures: { alignItems: 'center', marginTop: 14, gap: 2 },
  doneFigure: { fontFamily: 'Manrope_400Regular', fontSize: 15, color: '#0f172a' },
  doneBtn: {
    marginTop: 28,
    backgroundColor: '#0e7490',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 40,
  },
  doneBtnText: {
    color: '#fff',
    fontSize: 16,
    fontFamily: 'Manrope_700Bold',
  },

  // ---- Head ----
  headCard: {
    backgroundColor: '#fff',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingVertical: 16,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  headCardOnBehalf: { backgroundColor: '#e0f2fe', borderColor: '#7dd3fc' },
  headKicker: {
    fontSize: 11,
    color: '#0369a1',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    fontFamily: 'Manrope_600SemiBold',
    marginBottom: 4,
  },
  headName: {
    fontSize: 18,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
    textAlign: 'center',
  },
  badgeRow: { flexDirection: 'row', gap: 6, marginTop: 8 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E1F5EE',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 12.5,
    color: '#0F6E56',
    fontFamily: 'Manrope_600SemiBold',
  },

  // ---- Fields ----
  card: {
    backgroundColor: '#fff',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 16,
    marginTop: 16,
  },
  fieldLabel: {
    fontSize: 13,
    fontFamily: 'Manrope_600SemiBold',
    color: '#475569',
    marginBottom: 10,
  },
  divider: {
    height: 1,
    backgroundColor: '#f1f5f9',
    marginVertical: 16,
    marginHorizontal: -16,
  },
  bigInputRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 8,
  },
  bigInput: {
    minWidth: 96,
    textAlign: 'center',
    fontSize: 40,
    lineHeight: 48,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
    paddingVertical: 4,
    borderBottomWidth: 2,
    borderBottomColor: '#e2e8f0',
  },
  bigInputUnit: { fontFamily: 'Manrope_400Regular', fontSize: 18, color: '#94a3b8' },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  stepBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnOff: { opacity: 0.5 },
  stepValue: {
    minWidth: 64,
    textAlign: 'center',
    fontSize: 26,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
    paddingVertical: 2,
  },
  notesInput: {
    fontFamily: 'Manrope_400Regular',
    minHeight: 90,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
  },
  blockedHint: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    marginTop: 10,
    lineHeight: 18,
  },
  submitBtnPressed: { opacity: 0.9 },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 16,
    padding: 12,
    backgroundColor: '#f0f9ff',
    borderColor: '#bae6fd',
    borderWidth: 1,
    borderRadius: 10,
  },
  noticeText: { fontFamily: 'Manrope_400Regular', flex: 1, color: '#0c4a6e', fontSize: 13.5, lineHeight: 19 },
  monthChipTaken2: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 1,
    textAlign: 'center',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
    backgroundColor: '#f1f5f9',
  },
  label: {
    fontSize: 13,
    fontFamily: 'Manrope_600SemiBold',
    color: '#0f172a',
    marginTop: 16,
    marginBottom: 8,
  },
  hint: {
    fontSize: 12,
    color: '#dc2626',
    marginTop: 8,
    lineHeight: 16,
  },
  input: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderRadius: 10,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  monthRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  monthChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  monthChipActive: { backgroundColor: '#0e7490', borderColor: '#0e7490' },
  monthChipTaken: {
    backgroundColor: '#f1f5f9',
    borderColor: '#cbd5e1',
    opacity: 0.6,
  },
  monthChipLocked: {
    alignSelf: 'flex-start',
    backgroundColor: '#e0f2fe',
    borderColor: '#7dd3fc',
  },
  monthChipText: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#0f172a' },
  monthChipTextActive: { color: '#fff', fontFamily: 'Manrope_600SemiBold',},
  monthChipTextTaken: { color: '#94a3b8' },
  toggleRow: { flexDirection: 'row', gap: 12 },
  toggleBtn: {
    flex: 1,
    paddingVertical: 16,
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    alignItems: 'center',
    gap: 4,
  },
  // Chosen: the brand's tint and a firm edge — one look for both answers,
  // neither of which is «wrong».
  toggleBtnYes: { backgroundColor: '#ecfeff', borderColor: '#0e7490' },
  toggleBtnNo: { backgroundColor: '#f1f5f9', borderColor: '#475569' },
  toggleText: { fontSize: 17, fontFamily: 'Manrope_600SemiBold', color: '#0f172a' },
  toggleTextActive: { color: '#0f172a', fontFamily: 'Manrope_800ExtraBold' },
  submitBtn: {
    backgroundColor: '#0e7490',
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  removeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 10,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#fecaca',
    backgroundColor: '#fef2f2',
  },
  removeBtnText: {
    color: '#b91c1c',
    fontSize: 14.5,
    fontFamily: 'Manrope_700Bold',
  },
  historyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#bae6fd',
    backgroundColor: '#f0f9ff',
    marginTop: 16,
  },
  historyBtnText: { color: '#0ea5e9', fontSize: 14, fontFamily: 'Manrope_600SemiBold',},
  submitBtnDisabled: { backgroundColor: '#cbd5e1' },
  submitBtnText: { color: '#fff', fontFamily: 'Manrope_700Bold', fontSize: 16 },
  errorBox: {
    marginTop: 16,
    padding: 12,
    backgroundColor: '#fef2f2',
    borderColor: '#fecaca',
    borderWidth: 1,
    borderRadius: 8,
  },
  errorText: { fontFamily: 'Manrope_400Regular', color: '#dc2626', fontSize: 14, textAlign: 'center' },
});
