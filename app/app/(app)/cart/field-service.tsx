import { groupInSentence } from '../../../lib/group-name';
import { useBottomRoom } from '../../../components/Sheet';
import { KeyboardScroll } from '../../../components/KeyboardScroll';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  CoVisitFieldServiceMeeting,
  CreateFieldServiceMeetingInput,
  FieldServiceMeeting,
  coVisitItemsApi,
  Publisher,
  UpdateFieldServiceMeetingInput,
  fieldServiceApi,
  fieldServiceMonthThemeApi,
  fieldServiceTemplateApi,
  isFieldServiceDraft,
  publishersApi,
  hallsApi,
  meetingSettingsApi,
  serviceGroupsApi,
} from '../../../lib/api';
import { usePermissions } from '../../../lib/permissions';
import { useUndo } from '../../../lib/undo';
import { useFieldListViewer } from '../../../components/FieldListBits';
import { FieldMeetingRow } from '../../../components/FieldMeetingRow';
import { attentionText, needingAttention } from '../../../lib/field-attention';
import {
  FieldServiceForm,
  confirmFieldServiceDelete,
} from '../../../components/FieldServiceMeetingSheet';
import { resolveHallAddress } from '../../../lib/hallAddress';
import { FieldServicePrepareSheet } from '../../../components/FieldServicePrepareSheet';
import { FieldServiceTemplateSheet } from '../../../components/FieldServiceTemplateSheet';
import { buildFieldServicePdfHtml } from '../../../lib/fieldServicePdf';
import { appFontFaces } from '../../../lib/print-fonts';
import type { FsPdfMonth } from '../../../lib/fieldServicePdf';
import { exportHtmlAsPdf } from '../../../lib/pdf';
import { notify } from '../../../lib/error-bus';
import { parseISODate, addDays, formatDateISO, startOfWeekMonday } from '../../../lib/dates';
import { softOn } from '../../../lib/hall-busy';
import { HEADER_ICON } from '../../../lib/header';
import { LoadError } from '../../../components/LoadError';
import { Dialog } from '../../../components/Dialog';
import { confirm } from '../../../components/ConfirmHost';
import { failsScreen } from '../../../lib/screen-failure';
import { Toast } from '../../../components/ErrorToast';
import { rowKey, withMoveStandIns } from '../../../lib/field-moves';
import { lowerMonth } from '../../../lib/lower-first';
import { formatDay } from '../../../lib/date-range';
import { ariaPressed } from '../../../lib/aria';

/**
 * The month of field-service meetings (rebuilt October 2026, stage 3a).
 *
 * Days, not cards: every meeting of a Saturday stands under that Saturday,
 * one line each — the time, whose meeting, who conducts, where. The old page
 * drew each meeting as its own card with badges stacked inside, and a month
 * of eight meetings scrolled for two screens.
 *
 * A month still being prepared is a DRAFT: the server gives drafts only to
 * the planners, and only when asked (`drafts: true`), so this page asks for
 * them when the reader may edit — and shows, above such a month, what the
 * draft holds and the button that announces it.
 */

/** ISO weekday (1 = Monday … 7 = Sunday) of a YYYY-MM-DD date. */
function isoDayOf(dateISO: string): number {
  const day = parseISODate(dateISO).getDay();
  return day === 0 ? 7 : day;
}

function meetingDateISO(m: FieldServiceMeeting): string {
  return formatDateISO(addDays(parseISODate(m.weekStartDate), m.dayOfWeek - 1));
}

/**
 * The day a new entry in a "YYYY-MM" month starts on: its first Saturday —
 * but never a day already gone. In the month being lived that is the next
 * Saturday from today, or today itself once no Saturday is left. Until
 * 9 October 2026 it was always the month's first Saturday, so a meeting added
 * on the 9th opened on the 3rd, a day the server no longer accepts.
 */
function defaultDayOf(monthKey: string, todayISO: string): string {
  const first = `${monthKey}-01`;
  let d = dayjs(first < todayISO ? todayISO : first);
  while (d.day() !== 6 && d.format('YYYY-MM') === monthKey) d = d.add(1, 'day');
  return d.format('YYYY-MM') === monthKey ? d.format('YYYY-MM-DD') : todayISO;
}

/**
 * THE WINDOW THIS PAGE ASKS FOR (October 2026). It used to ask for every
 * meeting the congregation ever had and draw them all; the list grew by a
 * month every month, and the page is opened for the month ahead. Now: from
 * the start of the service year (1 September — the same line the Programme
 * feed draws) to half a year ahead, which holds a month prepared two months
 * early; earlier months come one at a time, on request («Раньше: август»).
 * Weeks are keyed by their Monday, so both ends are Mondays and the end is
 * exclusive, as the server reads them.
 */
function serviceYearStartISO(today: Date): string {
  const year = today.getMonth() >= 8 ? today.getFullYear() : today.getFullYear() - 1;
  return formatDateISO(new Date(year, 8, 1));
}
function mondayOf(dateISO: string): string {
  return formatDateISO(startOfWeekMonday(parseISODate(dateISO)));
}
/** Monday of the first week fully after the month «YYYY-MM» — exclusive end. */
function mondayAfterMonth(monthKey: string): string {
  const next = dayjs(`${monthKey}-01`).add(1, 'month').format('YYYY-MM-DD');
  return formatDateISO(addDays(startOfWeekMonday(parseISODate(next)), 7));
}

/** One line of a day: a meeting of ours, or an outing of the CO visit. */
type DayLine =
  | { kind: 'meeting'; time: string; meeting: FieldServiceMeeting }
  | { kind: 'visit'; time: string; visit: CoVisitFieldServiceMeeting };

type DayBlock = { dateISO: string; lines: DayLine[] };

type MonthBlock = {
  key: string;
  title: string;
  meetings: FieldServiceMeeting[];
  days: DayBlock[];
  drafts: FieldServiceMeeting[];
};

/** The server's «same meeting there already» (FS_CONFLICT), with its lines. */
interface FsConflictRefusal {
  code?: string;
  conflicts?: { kind: 'duplicate' | 'conductor_busy'; time: string }[];
}

export default function FieldServiceMeetingsScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation();
  const perms = usePermissions();
  // On the narrowest phones the month chips and «Подготовить месяц» fought
  // for one row (the chips slid under the button); there the button is its
  // icon. A phone of 384 points (the Galaxy in hand) keeps the words.
  const screenW = useWindowDimensions().width;
  const wide = screenW >= 380;
  // On a big screen the month is one readable column, not a band across the
  // whole window (14 October 2026: at 1280 points the time stood at one edge
  // and its arrow 1200 points away). The rows inside lay their people and
  // place out at the right once they are wide enough (FieldMeetingRow).
  // From PANEL_FROM the months and the month's actions stand in a panel at
  // the right (variant A, 14 October 2026), and the strip above goes.
  //
  // Measured on the screen itself, not the window (2 November 2026): since
  // the side menu and the 1120 column (22 October) the screen is far
  // narrower than the window, and margins worked out from the window were
  // added on top of the column's own — on Lionel's computer the list was
  // squeezed to a strip, on a 1920 window to nothing.
  const [boxW, setBoxW] = useState<number | null>(null);
  const areaW = boxW ?? screenW;
  // On every root view this screen returns: on the web the loading view's
  // element is kept for the list that follows, and an element whose size
  // does not change reports no new layout — measured only on the list, the
  // width never came.
  const measure = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    setBoxW((prev) => (prev === w ? prev : w));
  };
  const panel = areaW >= PANEL_FROM;
  const side = Math.max(0, Math.floor((areaW - (panel ? LIST_MAX + PANEL_GAP + PANEL_W : PAGE_MAX)) / 2));
  const canEdit = perms.canEditFieldServiceMeetings;
  const qc = useQueryClient();
  // Lifted above the keyboard (2 November 2026): edge to edge on Android, a
  // field in this window was otherwise covered by it.
  const bottomRoom = useBottomRoom();

  const scrollRef = useRef<ScrollView>(null);
  const monthOffsets = useRef<Record<string, number>>({});
  const dayOffsets = useRef<Record<string, { monthKey: string; y: number }>>({});
  // Чип месяца подсвечивает БЛОК, видимый на экране (синхронизируется со
  // скроллом), а не календарный текущий месяц — иначе при прокрутке к
  // августу остаётся подсвечен июль и кажется, что фильтр сломан.
  const [activeMonthKey, setActiveMonthKey] = useState<string>(
    dayjs().format('YYYY-MM'),
  );
  const didInitialScroll = useRef(false);

  // The window (see serviceYearStartISO): its start moves back a month each
  // time «Раньше» is pressed, and the months asked for that way are drawn
  // even when empty — the person asked to see them.
  const [windowFromMonth, setWindowFromMonth] = useState(() =>
    serviceYearStartISO(new Date()).slice(0, 7),
  );
  const [askedMonths, setAskedMonths] = useState<string[]>([]);
  const weekStart = mondayOf(`${windowFromMonth}-01`);
  const weekEnd = mondayAfterMonth(dayjs().add(6, 'month').format('YYYY-MM'));
  // The planners read the drafts too; everybody else the announced schedule.
  // Two keys, so a planner's drafts never land in the cache the Home screen
  // and the Programme feed read from.
  const meetingsQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ['field-service', 'window', weekStart, weekEnd, canEdit ? 'drafts' : 'public'],
    // Called-off meetings too, crossed out (13 October 2026).
    queryFn: () => fieldServiceApi.list({ weekStart, weekEnd, drafts: canEdit, cancelled: true }),
    // A wider window replaces, never blanks, what is on screen.
    placeholderData: (prev) => prev,
  });
  // What else is on in the months ahead — for the planners' draft block:
  // a draft on such a day without a notice is counted there (13 October
  // 2026). From today only: a day gone needs no notice.
  const busyFrom = formatDateISO(new Date());
  const busyTo = formatDateISO(addDays(parseISODate(weekEnd), -1));
  const busyQuery = useQuery({
    queryKey: ['field-service', 'hall-busy', busyFrom, busyTo],
    queryFn: () => fieldServiceApi.hallBusy({ from: busyFrom, to: busyTo }),
    enabled: canEdit,
    staleTime: 60 * 1000,
  });
  const busyOf = (d: FieldServiceMeeting) =>
    softOn(busyQuery.data, meetingDateISO(d));
  const earlierMonth = dayjs(`${windowFromMonth}-01`).subtract(1, 'month').format('YYYY-MM');
  // The month asked for is scrolled to once it is laid out, so the list does
  // not stay where it was with the new month out of sight above.
  const wantMonth = useRef<string | null>(null);
  const showEarlier = () => {
    wantMonth.current = earlierMonth;
    setAskedMonths((xs) => [...xs, earlierMonth]);
    setWindowFromMonth(earlierMonth);
  };
  // During a circuit-overseer visit the field service is planned in the
  // visit schedule, not here — so this page, and the sheet printed from it,
  // left that week empty exactly when there was most going on (found
  // 9 October 2026). Shown, not edited: they belong to the visit.
  const coVisitQuery = useQuery({
    queryKey: ['co-visit-field-service'],
    queryFn: () => coVisitItemsApi.fieldService(),
    staleTime: 5 * 60 * 1000,
  });
  const visitByMonth = new Map<string, CoVisitFieldServiceMeeting[]>();
  for (const v of (coVisitQuery.data ?? []).flatMap((w) => w.meetings)) {
    const k = v.itemDate.slice(0, 7);
    visitByMonth.set(k, [...(visitByMonth.get(k) ?? []), v]);
  }
  const publishersQuery = useQuery({
    // Names-only roster: the full directory is restricted to the caller's own
    // group for regular publishers, which broke conductor name resolution
    // here. The roster is open to every member and carries id + displayName.
    queryKey: ['publishers', 'roster'],
    queryFn: () => publishersApi.roster(),
    staleTime: 5 * 60 * 1000,
  });
  const publishersById = new Map<string, Publisher>(
    (publishersQuery.data?.data ?? []).map((p) => [p.id, p]),
  );
  const nameOf = (id: string | null | undefined) =>
    id ? (publishersById.get(id)?.displayName ?? null) : null;
  const viewer = useFieldListViewer(meetingsQuery.data ?? []);
  const overviewQuery = useQuery({
    queryKey: ['meeting-settings-overview'],
    queryFn: () => meetingSettingsApi.getOverview(),
    staleTime: 5 * 60 * 1000,
  });
  const groupsQuery = useQuery({
    queryKey: ['service-groups'],
    queryFn: () => serviceGroupsApi.list({}),
  });
  // Removed groups too, for their names only (24 October 2026): a meeting
  // announced before its group was removed stays, marked, and still says
  // whose it was. Asked only by those who plan.
  const allGroupsQuery = useQuery({
    queryKey: ['service-groups', 'with-removed'],
    queryFn: () => serviceGroupsApi.list({ includeRemoved: true }),
    enabled: canEdit,
  });
  const groupName = (id: string) =>
    (groupsQuery.data?.data ?? []).find(
      (g: { id: string; name: string }) => g.id === id,
    )?.name ??
    (allGroupsQuery.data?.data ?? []).find((g) => g.id === id)?.name ??
    '';

  const hallsQuery = useQuery({
    queryKey: ['halls'],
    queryFn: () => hallsApi.list(),
    staleTime: 5 * 60 * 1000,
  });
  const halls = hallsQuery.data ?? [];
  const themesQuery = useQuery({
    queryKey: ['field-service-month-themes'],
    queryFn: () => fieldServiceMonthThemeApi.list(),
  });
  const themeByMonth = new Map<string, string>(
    (themesQuery.data ?? []).map((tm) => [
      `${tm.year}-${String(tm.month).padStart(2, '0')}`,
      tm.theme,
    ]),
  );

  // --- Month-theme editor ---
  const [themeEdit, setThemeEdit] = useState<{
    monthKey: string;
    value: string;
  } | null>(null);
  const themeM = useMutation({
    mutationFn: (vars: { year: number; month: number; theme: string }) =>
      fieldServiceMonthThemeApi.upsert(vars),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['field-service-month-themes'] });
      setThemeEdit(null);
    },
  });
  const saveTheme = () => {
    if (!themeEdit) return;
    themeM.mutate({
      year: Number(themeEdit.monthKey.slice(0, 4)),
      month: Number(themeEdit.monthKey.slice(5, 7)),
      theme: themeEdit.value,
    });
  };

  // --- Form state ---
  const [target, setTarget] = useState<FieldServiceMeeting | 'new' | null>(null);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfStart, setPdfStart] = useState(() => dayjs().format('YYYY-MM'));
  const [pdfMonths, setPdfMonths] = useState(2);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [addDefaultDate, setAddDefaultDate] = useState<string | undefined>();
  const [addAsDraft, setAddAsDraft] = useState(false);
  const [prefill, setPrefill] = useState<
    | {
        startTime?: string;
        address?: string;
        topic?: string;
        sourceUrl?: string;
        isGeneral?: boolean;
        conductorPublisherId?: string | null;
        serviceGroupId?: string | null;
        serviceOverseerVisit?: boolean;
      }
    | undefined
  >();

  // «Запланировать посещение» on the service overseer's page lands here
  // with the group: the window opens at once as his visit to it, the date
  // still to pick. The parameter is cleared so that closing the window and
  // coming back does not open it again.
  const { visitGroup } = useLocalSearchParams<{ visitGroup?: string }>();
  useEffect(() => {
    if (!visitGroup || !canEdit) return;
    setPrefill({ serviceGroupId: visitGroup, serviceOverseerVisit: true });
    setAddDefaultDate(undefined);
    setAddAsDraft(false);
    setTarget('new');
    router.setParams({ visitGroup: undefined });
  }, [visitGroup, canEdit]);
  const [genOpen, setGenOpen] = useState(false);
  const [prepareOpen, setPrepareOpen] = useState(false);

  // The printed sheet: a button in the header, where the mockup put it, so
  // the row under the month strip is left to what is done to the plan. With
  // the month panel open it is there instead — one place, not two.
  useEffect(() => {
    navigation.setOptions({
      headerRight: panel ? () => null : () => (
        <Pressable
          onPress={() => setPdfOpen(true)}
          style={{ paddingHorizontal: 10 }}
          hitSlop={8}
          accessibilityLabel={t('fieldService.pdf.title')}
        >
          <Ionicons name="download-outline" size={22} color={HEADER_ICON} />
        </Pressable>
      ),
    });
  }, [navigation, t, panel]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['field-service'] });
    qc.invalidateQueries({ queryKey: ['field-service-topic-history'] });
    // The service overseer's group counts are DERIVED from these very
    // meetings: mark a visit here and «кого давно не посещали» changes there.
    qc.invalidateQueries({ queryKey: ['service-overseer'] });
  };

  const createM = useMutation({
    mutationFn: (input: CreateFieldServiceMeetingInput) =>
      fieldServiceApi.create(input),
    onSuccess: () => {
      invalidate();
      setTarget(null);
    },
  });
  const updateM = useMutation({
    mutationFn: (vars: { id: string; input: UpdateFieldServiceMeetingInput }) =>
      fieldServiceApi.update(vars.id, vars.input),
    onSuccess: () => {
      invalidate();
      setTarget(null);
    },
  });
  const offerUndo = useUndo();
  const removeM = useMutation({
    mutationFn: (id: string) => fieldServiceApi.remove(id),
    onSuccess: (_void, id) => {
      invalidate();
      // The same meeting comes back; those told it was called off hear it
      // stands again (lib/undo.tsx; 30 November 2026).
      offerUndo({
        message: t('undo.fsMeetingRemoved'),
        undo: async () => {
          try {
            await fieldServiceApi.undelete(id);
          } catch (e) {
            // The same meeting that day, or its conductor busy at another
            // hour: said, and brought back only when the planner says so —
            // as when one is made (FieldServiceMeetingSheet «Всё равно»).
            const data = (e as { response?: { data?: FsConflictRefusal } })
              .response?.data;
            if (data?.code !== 'FS_CONFLICT') throw e;
            const lines = (data.conflicts ?? []).map((c) =>
              c.kind === 'duplicate'
                ? t('fieldService.conflict.duplicate', { time: c.time })
                : t('undo.fsConductorBusy', { time: c.time }),
            );
            const ok = await confirm({
              title: t('undo.fsConflictTitle'),
              body: lines.join('\n'),
              confirmLabel: t('undo.fsConflictConfirm'),
            });
            if (!ok) return;
            await fieldServiceApi.undelete(id, { confirmConflicts: true });
          }
          invalidate();
        },
      });
    },
  });
  const publishM = useMutation({
    mutationFn: (vars: { year: number; month: number }) =>
      fieldServiceApi.publish(vars),
    onSuccess: (out) => {
      invalidate();
      notify(
        t('fieldService.draft.publishedTitle'),
        t('fieldService.draft.publishedBody', {
          count: out.published,
          people: out.notified,
        }),
        'success',
      );
    },
  });
  // Fill the empty conductors of a draft month — on the server, each draft
  // by the rule of its template slot (24 October 2026). The app's own loop
  // gave every group meeting «its overseer» and every other a turn, even
  // where the template said «без ведущего», and stopped at the first
  // refusal with no word of what it had done.
  const fillM = useMutation({
    mutationFn: (vars: { year: number; month: number }) =>
      fieldServiceTemplateApi.fillConductors(vars),
    onSuccess: (out) => {
      invalidate();
      notify(
        t('fieldService.draft.filledTitle'),
        out.left.length
          ? t('fieldService.draft.filledSome', {
              count: out.filled,
              left: out.left.length,
            })
          : t('fieldService.draft.filledAll', { count: out.filled }),
        out.left.length ? 'error' : 'success',
      );
    },
  });

  const confirmRemove = async (id: string) => {
    const m = target && target !== 'new' && target.id === id ? target : null;
    if (await confirmFieldServiceDelete(m, t)) {
      setTarget(null);
      removeM.mutate(id);
    }
  };

  const confirmPublish = async (m: MonthBlock) => {
    // What went wrong since the month was prepared is said before it goes
    // out (24 October 2026): the night's publication keeps such drafts
    // back; a person pressing the button decides himself.
    const wrong = needingAttention(m.drafts).filter((d) => meetingDateISO(d) >= todayISO);
    const warn = wrong.length
      ? '\n\n' +
        t('fieldService.attention.beforePublish', { count: wrong.length }) +
        '\n' +
        wrong
          .map((d) => `${cap(dayjs(meetingDateISO(d)).locale(i18n.language).format('dd, D MMM'))}, ${d.startTime}: ${attentionText(d, t, nameOf)}`)
          .join('\n')
      : '';
    if (
      await confirm({
        title: t('fieldService.draft.publish'),
        body:
          t('fieldService.draft.publishConfirm', {
            month: lowerMonth(m.title, i18n.language),
            count: m.drafts.length,
          }) + warn,
        confirmLabel: t('fieldService.draft.publish'),
      })
    ) {
      publishM.mutate({
        year: Number(m.key.slice(0, 4)),
        month: Number(m.key.slice(5, 7)),
      });
    }
  };

  if (meetingsQuery.isLoading) {
    return (
      <View style={styles.center} onLayout={measure}>
        <ActivityIndicator color="#0ea5e9" />
      </View>
    );
  }
  if (meetingsQuery.isError) {
    return (
      <View style={styles.container} onLayout={measure}>
        <LoadError onRetry={() => meetingsQuery.refetch()} />
      </View>
    );
  }

  // --- Build continuous month blocks (data span ∪ current month) ---
  // A moved meeting is said on its old day too, while that day is to come
  // (lib/field-moves.ts, 16 October 2026).
  const meetings = withMoveStandIns(meetingsQuery.data ?? [], formatDateISO(new Date()));
  const byMonth = new Map<string, FieldServiceMeeting[]>();
  for (const m of meetings) {
    const k = meetingDateISO(m).slice(0, 7);
    const arr = byMonth.get(k);
    if (arr) arr.push(m);
    else byMonth.set(k, [m]);
  }
  const currentMonthKey = dayjs().format('YYYY-MM');
  const todayISO = formatDateISO(new Date());
  // Monday of the current week, worked out with the helpers already in this
  // file — dayjs's isoWeek needs a plugin that is not loaded here.
  const currentWeekStart = (() => {
    const now = new Date();
    const dow = now.getDay() === 0 ? 7 : now.getDay();
    return formatDateISO(addDays(now, 1 - dow));
  })();
  // The months drawn: those with something in them, the month being lived,
  // and the ones asked for with «Раньше». An empty month in between — a
  // summer without meetings — is not drawn; it used to be, as a bare title.
  const monthKeys = [
    ...new Set([
      ...[...byMonth.keys(), ...visitByMonth.keys()].filter((k) => k >= windowFromMonth),
      currentMonthKey,
      ...askedMonths,
    ]),
  ].sort();
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  // «Октябрь 2026», never «октябрь 2026 г.»: the browser's own month-and-year
  // (toLocaleDateString) adds «г.» in Russian and starts small; dayjs gives
  // the month as a name on its own (nominative) and the year bare.
  const monthYear = (key: string) =>
    cap(dayjs(`${key}-01`).locale(i18n.language).format('MMMM YYYY'));
  const months: MonthBlock[] = [];
  {
    for (const k of monthKeys) {
      const ms = (byMonth.get(k) ?? [])
        .slice()
        .sort(
          (a, b) =>
            meetingDateISO(a).localeCompare(meetingDateISO(b)) ||
            a.startTime.localeCompare(b.startTime),
        );
      const lines: (DayLine & { dateISO: string })[] = [
        ...ms.map((m) => ({
          kind: 'meeting' as const,
          dateISO: meetingDateISO(m),
          time: m.startTime,
          meeting: m,
        })),
        ...(visitByMonth.get(k) ?? []).map((v) => ({
          kind: 'visit' as const,
          dateISO: v.itemDate,
          time: v.startTime ?? '',
          visit: v,
        })),
      ].sort(
        (a, b) => a.dateISO.localeCompare(b.dateISO) || a.time.localeCompare(b.time),
      );
      const days: DayBlock[] = [];
      for (const line of lines) {
        const last = days[days.length - 1];
        if (last && last.dateISO === line.dateISO) last.lines.push(line);
        else days.push({ dateISO: line.dateISO, lines: [line] });
      }
      months.push({
        key: k,
        title: monthYear(k),
        meetings: ms,
        days,
        drafts: ms.filter(isFieldServiceDraft),
      });
    }
  }

  /**
   * Open on THIS WEEK, not merely this month: the week people come here for
   * is almost always the one they are living in. The month is the fallback.
   */
  const currentWeekDayKey = (() => {
    for (const m of months) {
      for (const day of m.days) {
        const monday = formatDateISO(
          addDays(parseISODate(day.dateISO), 1 - isoDayOf(day.dateISO)),
        );
        if (monday === currentWeekStart) return day.dateISO;
      }
    }
    return null;
  })();

  const scrollToCurrent = () => {
    if (didInitialScroll.current) return;
    const rel = currentWeekDayKey ? dayOffsets.current[currentWeekDayKey] : null;
    const monthOff = rel ? monthOffsets.current[rel.monthKey] : null;
    const precise = !!rel && monthOff != null;
    // Give up the right to try again ONLY once the exact spot is known — or
    // once it is clear there is nothing exact to find. On Android the first
    // attempt comes before both halves of the sum exist.
    const off = precise
      ? (monthOff as number) + (rel as { y: number }).y
      : monthOffsets.current[currentMonthKey];
    if (off == null) return;
    if (precise || !currentWeekDayKey) didInitialScroll.current = true;
    scrollRef.current?.scrollTo({ y: Math.max(off - 8, 0), animated: false });
  };
  const scrollToMonth = (key: string) => {
    setActiveMonthKey(key);
    const off = monthOffsets.current[key];
    if (off != null)
      scrollRef.current?.scrollTo({ y: Math.max(off - 8, 0), animated: true });
  };

  /** Highlight the month block currently at the top of the viewport. */
  const syncActiveMonth = (y: number) => {
    let best: string | null = null;
    let bestOff = -Infinity;
    for (const [key, off] of Object.entries(monthOffsets.current)) {
      if (off <= y + 40 && off > bestOff) {
        best = key;
        bestOff = off;
      }
    }
    if (best && best !== activeMonthKey) setActiveMonthKey(best);
  };

  const exportPdf = async () => {
    // The sheet asks for its own months: it may be printed for a month the
    // page is not showing, and it must not depend on what is on screen.
    const lastKey = dayjs(`${pdfStart}-01`).add(pdfMonths - 1, 'month').format('YYYY-MM');
    let fetched: FieldServiceMeeting[];
    setPdfBusy(true);
    try {
      fetched = await fieldServiceApi.list({
        weekStart: mondayOf(`${pdfStart}-01`),
        weekEnd: mondayAfterMonth(lastKey),
        // A printed sheet that leaves a cancelled Saturday out reads as «no
        // meeting planned»; crossed out, it says what happened.
        cancelled: true,
      });
    } catch {
      notify(t('common.loadFailed'), t('common.loadFailedHint'));
      setPdfBusy(false);
      return;
    }
    setPdfBusy(false);
    const pdfByMonth = new Map<string, FieldServiceMeeting[]>();
    for (const m of fetched) {
      const k = meetingDateISO(m).slice(0, 7);
      pdfByMonth.set(k, [...(pdfByMonth.get(k) ?? []), m]);
    }
    // The sheet's period, said once and the way a person says it (14 October
    // 2026): «Ноябрь 2026», «Октябрь – декабрь 2026», «Декабрь 2026 – январь
    // 2027» — not «ноябрь 2026 г.» in the header and again over the table.
    const sameYear = pdfStart.slice(0, 4) === lastKey.slice(0, 4);
    const monthName = (key: string, withYear: boolean) => {
      const name = cap(dayjs(`${key}-01`).locale(i18n.language).format('MMMM'));
      return withYear ? `${name} ${key.slice(0, 4)}` : name;
    };
    const hallName = (address: string) => {
      const a = address.trim().toLowerCase();
      const h = a ? halls?.find((x) => x.address.trim().toLowerCase() === a) : undefined;
      const name = h?.name.trim();
      if (!name) return null;
      // «Ahlen» becomes «Зал Царства Ahlen»; a name that says it already —
      // in any of the three languages — stays: «Kingdom Hall Зал Царства
      // Hamm» on the English sheet (walk, 23 October 2026).
      const low = name.toLocaleLowerCase();
      const says = ['ru', 'de', 'en'].some((lng) => {
        const word = t('fieldService.pdf.hall', { name: '', lng }).trim().toLocaleLowerCase();
        return !!word && low.includes(word);
      });
      return says ? name : t('fieldService.pdf.hall', { name });
    };
    const monthsOut: FsPdfMonth[] = [];
    for (let i = 0; i < pdfMonths; i++) {
      const key = dayjs(`${pdfStart}-01`).add(i, 'month').format('YYYY-MM');
      // The printed sheet is the announced plan: a draft stays off it.
      const list = (pdfByMonth.get(key) ?? [])
        .filter((m) => !isFieldServiceDraft(m))
        .sort(
          (a, b) =>
            meetingDateISO(a).localeCompare(meetingDateISO(b)) ||
            a.startTime.localeCompare(b.startTime),
        );
      monthsOut.push({
        title: monthName(key, !sameYear),
        theme: themeByMonth.get(key) ?? null,
        rows: [
          ...list.map((m) => {
            const dateISO = meetingDateISO(m);
            return {
              dateISO,
              dayLabel: parseISODate(dateISO).toLocaleDateString(i18n.language, {
                weekday: 'short',
              }),
              time: m.startTime,
              kind: m.serviceGroupId
                ? t('fieldService.row.group', { group: groupInSentence(groupName(m.serviceGroupId)) })
                : m.isGeneral
                  ? t('fieldService.generalBadge')
                  : t('fieldService.row.byGroups'),
              address: resolveHallAddress(m.address, halls),
              placeName: hallName(resolveHallAddress(m.address, halls)),
              topic: m.topic ?? null,
              notice: m.notice ?? null,
              cancelledLine: m.cancelledAt
                ? m.cancelReason?.trim()
                  ? t('fieldService.cancelled.withReason', { reason: m.cancelReason.trim() })
                  : t('fieldService.cancelled.label')
                : null,
              conductorName: nameOf(m.conductorPublisherId),
              isOverseerVisit: !!m.serviceOverseerVisit,
              overseerName: nameOf(m.serviceOverseerPublisherId),
              assistantName: nameOf(m.serviceOverseerAssistantId),
              fromCoVisit: false,
            };
          }),
          ...(visitByMonth.get(key) ?? []).map((v) => ({
            dateISO: v.itemDate,
            dayLabel: parseISODate(v.itemDate).toLocaleDateString(i18n.language, {
              weekday: 'short',
            }),
            time: v.startTime ?? '',
            kind: t('fieldService.fromCoVisit'),
            address: v.place ? resolveHallAddress(v.place, halls) : '',
            placeName: v.place ? hallName(resolveHallAddress(v.place, halls)) : null,
            topic: null,
            conductorName: null,
            isOverseerVisit: false,
            overseerName: null,
            assistantName: null,
            fromCoVisit: true,
          })),
        ].sort(
          (a, b) =>
            a.dateISO.localeCompare(b.dateISO) || a.time.localeCompare(b.time),
        ),
      });
    }
    const rangeLabel =
      pdfMonths === 1
        ? monthName(pdfStart, true)
        : sameYear
          ? `${monthName(pdfStart, false)} – ${lowerMonth(monthName(lastKey, false), i18n.language)} ${lastKey.slice(0, 4)}`
          : `${monthName(pdfStart, true)} – ${lowerMonth(monthName(lastKey, true), i18n.language)}`;
    const html = buildFieldServicePdfHtml({
      congregationName: overviewQuery.data?.congregation.name ?? null,
      rangeLabel,
      generatedDate: formatDay(formatDateISO(new Date()), i18n.language, { year: 'always' }),
      months: monthsOut,
      labels: {
        title: t('fieldService.pdf.title'),
        date: t('fieldService.pdf.date'),
        time: t('fieldService.pdf.time'),
        meeting: t('fieldService.pdf.meeting'),
        conductor: t('fieldService.pdf.leads'),
        overseer: t('fieldService.pdf.overseer'),
        assistant: t('fieldService.pdf.assistant'),
        where: t('fieldService.pdf.place'),
        visit: t('fieldService.pdf.visitTag'),
        monthTheme: t('fieldService.pdf.monthTheme'),
        generated: t('fieldService.pdf.generated'),
      },
      fontFaces: appFontFaces(),
    });
    const ok = await exportHtmlAsPdf(html, {
      fileName: t('fieldService.pdf.title'),
    });
    if (!ok.ok && ok.reason === 'popup_blocked') {
      notify(t('fieldService.pdf.blocked'));
    }
    setPdfOpen(false);
  };

  const openAdd = (m: MonthBlock) => {
    setAddDefaultDate(defaultDayOf(m.key, todayISO));
    setPrefill(undefined);
    // Into a month still being prepared, a new meeting is a draft like the
    // rest: one announcement for the whole month.
    setAddAsDraft(m.drafts.length > 0);
    setTarget('new');
  };

  const fmtDayHead = (iso: string) =>
    cap(dayjs(iso).locale(i18n.language).format('dd, D MMMM'));


  return (
    <View style={styles.container} onLayout={measure}>
      {/* Month strip; the one action on the plan at its right. */}
      {panel ? null : (
      <View style={[styles.monthBar, side > 0 && { paddingLeft: side, paddingRight: side + 8 }]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.monthBarInner}
          style={styles.monthBarScroll}
        >
          {months.map((m) => (
            <Pressable
              key={m.key}
              style={[
                styles.monthChip,
                m.key === activeMonthKey && styles.monthChipCurrent,
              ]}
              onPress={() => scrollToMonth(m.key)}
            >
              <Text
                style={[
                  styles.monthChipText,
                  m.key === activeMonthKey && styles.monthChipTextCurrent,
                ]}
              >
                {dayjs(`${m.key}-01`)
                  .toDate()
                  .toLocaleDateString(i18n.language, { month: 'short' })}
                {m.drafts.length > 0 ? ` · ${t('fieldService.draft.chip')}` : ''}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        {canEdit && (
          <Pressable
            style={styles.planBtn}
            onPress={() => setPrepareOpen(true)}
            accessibilityLabel={t('fieldService.prepare.button')}
          >
            <Ionicons name="add" size={16} color="#0369a1" />
            {wide ? <Text style={styles.planBtnText}>{t('fieldService.prepare.button')}</Text> : null}
          </Pressable>
        )}
      </View>
      )}

      <View style={[styles.body, panel && { flexDirection: 'row', paddingHorizontal: side, gap: PANEL_GAP }]}>
      <KeyboardScroll
        ref={scrollRef}
        style={styles.list}
        contentContainerStyle={{ paddingBottom: 48, paddingHorizontal: panel ? 0 : side }}
        onContentSizeChange={scrollToCurrent}
        onScroll={(e) => syncActiveMonth(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={48}
      >
        {/* One month back at a time; what came before the window is not
            gone, only not asked for yet. */}
        <Pressable
          style={styles.earlierBtn}
          onPress={showEarlier}
          disabled={meetingsQuery.isFetching}
          accessibilityRole="button"
        >
          <Ionicons name="chevron-up" size={16} color="#475569" />
          <Text style={styles.earlierText}>
            {t('fieldService.earlier', {
              month: monthYear(earlierMonth),
            })}
          </Text>
        </Pressable>
        {months.map((m) => (
          <View
            key={m.key}
            onLayout={(e) => {
              monthOffsets.current[m.key] = e.nativeEvent.layout.y;
              // The month is measured after its children, so this is the
              // first moment both halves of the sum are known.
              scrollToCurrent();
              if (wantMonth.current === m.key) {
                wantMonth.current = null;
                scrollToMonth(m.key);
              }
            }}
            style={styles.monthSection}
          >
            <Text
              style={[
                styles.monthTitle,
                m.key === currentMonthKey && styles.monthTitleCurrent,
              ]}
            >
              {m.title}
            </Text>
            {(() => {
              const theme = themeByMonth.get(m.key);
              if (theme) {
                return (
                  <Pressable
                    style={styles.themeRow}
                    onPress={() =>
                      canEdit && setThemeEdit({ monthKey: m.key, value: theme })
                    }
                    disabled={!canEdit}
                  >
                    <Text style={styles.themeLabel}>
                      {t('fieldService.monthTheme.add')}:{' '}
                      <Text style={styles.themeText}>{theme}</Text>
                    </Text>
                  </Pressable>
                );
              }
              if (canEdit) {
                return (
                  <Pressable
                    style={styles.themeRow}
                    onPress={() => setThemeEdit({ monthKey: m.key, value: '' })}
                  >
                    <Text style={styles.themeLabel}>
                      {t('fieldService.monthTheme.add')}:{' '}
                      <Text style={styles.themeAddText}>{t('fieldService.monthTheme.addLink')}</Text>
                    </Text>
                  </Pressable>
                );
              }
              return null;
            })()}

            {/* What the draft holds, and the button that announces it. */}
            {canEdit && m.drafts.length > 0 ? (
              <View style={styles.draftCard}>
                <Text style={styles.draftTitle}>
                  {t('fieldService.draft.title', { month: m.title })}
                </Text>
                <Text style={styles.draftLine}>
                  {t('fieldService.draft.count', { count: m.drafts.length })}
                </Text>
                {m.drafts.some((d) => !d.conductorPublisherId) ? (
                  <Text style={[styles.draftLine, styles.draftLineWarn]}>
                    {t('fieldService.draft.noConductor', {
                      count: m.drafts.filter((d) => !d.conductorPublisherId).length,
                    })}
                  </Text>
                ) : null}
                {(() => {
                  // A draft on a day with something else on, and no notice
                  // yet: said, with a tap to the first of them. Nothing is
                  // blocked — publishing stays the planner's call.
                  const open = m.drafts.filter(
                    (d) =>
                      meetingDateISO(d) >= todayISO &&
                      !d.notice?.trim() &&
                      busyOf(d).length > 0,
                  );
                  if (open.length === 0) return null;
                  const what = [...new Set(open.flatMap((d) => busyOf(d).map((b) => b.title)))].join(', ');
                  return (
                    <Pressable onPress={() => setTarget(open[0])} hitSlop={6} accessibilityRole="button">
                      <Text style={[styles.draftLine, styles.draftLineWarn]}>
                        {t('fieldService.draft.busy', { count: open.length, what })}
                      </Text>
                    </Pressable>
                  );
                })()}
                {(() => {
                  // Drafts something went wrong with since they were
                  // prepared — a tap opens the first.
                  const wrong = needingAttention(m.drafts).filter((d) => meetingDateISO(d) >= todayISO);
                  if (wrong.length === 0) return null;
                  return (
                    <Pressable onPress={() => setTarget(wrong[0])} hitSlop={6} accessibilityRole="button">
                      <Text style={[styles.draftLine, styles.draftLineAlert]}>
                        {t('fieldService.attention.draftLine', { count: wrong.length })}
                      </Text>
                    </Pressable>
                  );
                })()}
                <Text style={styles.draftHint}>{t('fieldService.draft.hint')}</Text>
                <View style={styles.draftActions}>
                  {m.drafts.some((d) => !d.conductorPublisherId) ? (
                    <Pressable
                      style={styles.draftSecondary}
                      disabled={fillM.isPending}
                      onPress={() =>
                        fillM.mutate({
                          year: Number(m.key.slice(0, 4)),
                          month: Number(m.key.slice(5, 7)),
                        })
                      }
                    >
                      {fillM.isPending ? (
                        <ActivityIndicator size="small" color="#0369a1" />
                      ) : (
                        <Text style={styles.draftSecondaryText}>
                          {t('fieldService.draft.fill')}
                        </Text>
                      )}
                    </Pressable>
                  ) : null}
                  <Pressable
                    style={styles.draftPrimary}
                    disabled={publishM.isPending}
                    onPress={() => void confirmPublish(m)}
                  >
                    {publishM.isPending ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <Text style={styles.draftPrimaryText}>
                        {t('fieldService.draft.publish')}
                      </Text>
                    )}
                  </Pressable>
                </View>
              </View>
            ) : null}

            {m.days.length === 0 ? (
              <Text style={styles.emptyMonth}>{t('fieldService.emptyMonth')}</Text>
            ) : (
              m.days.map((day) => (
                <View
                  key={day.dateISO}
                  style={styles.dayCard}
                  onLayout={(e) => {
                    // Relative to its month; the month's own offset is added
                    // only when scrolling (children are measured first).
                    dayOffsets.current[day.dateISO] = {
                      monthKey: m.key,
                      y: e.nativeEvent.layout.y,
                    };
                    if (day.dateISO === currentWeekDayKey) scrollToCurrent();
                  }}
                >
                  <View style={styles.dayHead}>
                    <Text style={styles.dayHeadText}>
                      {fmtDayHead(day.dateISO)}
                      {day.lines.length > 1
                        ? ` · ${t('fieldService.row.count', { count: day.lines.length })}`
                        : ''}
                    </Text>
                  </View>
                  {day.lines.map((line, i) => {
                    const last = i === day.lines.length - 1;
                    if (line.kind === 'visit') {
                      const v = line.visit;
                      return (
                        <View key={`v-${v.id}`} style={[styles.row, last && styles.rowLast]}>
                          <Text style={styles.rowTime}>{v.startTime ?? '—'}</Text>
                          <View style={styles.rowBody}>
                            <View style={styles.rowTitleLine}>
                              <Text style={styles.rowTitle}>{t('fieldService.row.coVisit')}</Text>
                            </View>
                            {v.place ? (
                              <Text style={styles.rowMuted} numberOfLines={2}>
                                {resolveHallAddress(v.place, halls)}
                              </Text>
                            ) : null}
                            <Text style={styles.rowFaint}>{t('fieldService.fromCoVisitHint')}</Text>
                          </View>
                        </View>
                      );
                    }
                    const mt = line.meeting;
                    return (
                      <FieldMeetingRow
                        key={rowKey(mt)}
                        meeting={mt}
                        nameOf={nameOf}
                        groupName={groupName}
                        place={resolveHallAddress(mt.address, halls)}
                        note={viewer.noteOf(mt.id)}
                        isMine={viewer.isMine(mt)}
                        me={viewer.me}
                        last={last}
                        attention={canEdit ? attentionText(mt, t, nameOf) : null}
                        onPress={
                          canEdit
                            ? // The stand-in opens the meeting itself, on its new day.
                              () => setTarget((mt.movedTo && meetingsQuery.data?.find((x) => x.id === mt.id)) || mt)
                            : undefined
                        }
                      />
                    );
                  })}
                </View>
              ))
            )}

            {/* A month already over takes no new meetings. */}
            {canEdit && m.key >= currentMonthKey && (
              <Pressable style={styles.addBtn} onPress={() => openAdd(m)}>
                <Ionicons name="add" size={18} color="#0369a1" />
                <Text style={styles.addBtnText}>{t('fieldService.addEntry')}</Text>
              </Pressable>
            )}
          </View>
        ))}
      </KeyboardScroll>
      {panel ? (
        <View style={styles.panel}>
          <Text style={styles.panelHead}>{t('fieldService.panel.months')}</Text>
          {months.map((m) => {
            const active = m.key === activeMonthKey;
            // What will take place: the month's meetings, not called off and
            // not still drafts, and the outings of a circuit visit with them.
            const live = m.days
              .flatMap((d) => d.lines)
              .filter((l) => l.kind === 'visit' || (!l.meeting.cancelledAt && !isFieldServiceDraft(l.meeting))).length;
            return (
              <Pressable
                key={m.key}
                style={({ pressed }) => [styles.panelMonth, active && styles.panelMonthActive, pressed && styles.panelPressed]}
                onPress={() => scrollToMonth(m.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                {...ariaPressed(active)}
              >
                <Text style={[styles.panelMonthName, active && styles.panelMonthNameActive]}>
                  {monthYear(m.key)}
                </Text>
                <Text style={[styles.panelMonthSub, m.drafts.length > 0 && styles.panelMonthDraft]}>
                  {m.drafts.length > 0
                    ? t('fieldService.draft.chip')
                    : live > 0
                      ? t('fieldService.row.count', { count: live })
                      : t('fieldService.panel.none')}
                </Text>
              </Pressable>
            );
          })}
          {canEdit ? (
            <Pressable
              style={({ pressed }) => [styles.panelPrimary, pressed && styles.panelPressed]}
              onPress={() => setPrepareOpen(true)}
              accessibilityRole="button"
            >
              <Ionicons name="add" size={18} color="#ffffff" />
              <Text style={styles.panelPrimaryText}>{t('fieldService.prepare.button')}</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={({ pressed }) => [styles.panelSecondary, pressed && styles.panelPressed]}
            onPress={() => setPdfOpen(true)}
            accessibilityRole="button"
          >
            <Ionicons name="download-outline" size={17} color="#0369a1" />
            <Text style={styles.panelSecondaryText}>{t('fieldService.pdf.download')}</Text>
          </Pressable>
        </View>
      ) : null}
      </View>

      <FieldServiceForm
        target={target}
        weekStartISO={target && target !== 'new' ? target.weekStartDate : ''}
        pickDate={target === 'new'}
        defaultDate={addDefaultDate}
        asDraft={addAsDraft}
        prefill={prefill}
        onRemove={(id) => void confirmRemove(id)}
        onDuplicate={() => {
          if (target === null || target === 'new') return;
          const mt = target;
          setPrefill({
            startTime: mt.startTime,
            address: mt.address,
            topic: mt.topic ?? '',
            sourceUrl: mt.sourceUrl ?? '',
            isGeneral: mt.isGeneral,
            conductorPublisherId: mt.conductorPublisherId,
            serviceGroupId: mt.serviceGroupId,
          });
          setAddDefaultDate(undefined);
          setAddAsDraft(false);
          setTarget('new');
        }}
        onClose={() => {
          setTarget(null);
          setPrefill(undefined);
        }}
        onCreate={(input) => createM.mutate(input)}
        onUpdate={(id, input) => updateM.mutate({ id, input })}
      />

      <Modal
        visible={themeEdit !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setThemeEdit(null)}
      >
        <View style={[styles.overlay, { paddingBottom: 20 + bottomRoom }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setThemeEdit(null)}
          />
          <View style={styles.themeCard}>
            <Text style={styles.themeCardTitle}>
              {t('fieldService.monthTheme.title')}
            </Text>
            <TextInput
              style={styles.themeInput}
              value={themeEdit?.value ?? ''}
              onChangeText={(v) =>
                setThemeEdit((prev) => (prev ? { ...prev, value: v } : prev))
              }
              placeholder={t('fieldService.monthTheme.placeholder')}
              placeholderTextColor="#94a3b8"
              multiline
              maxLength={2000}
              autoFocus
            />
            <View style={styles.themeActions}>
              <Pressable
                style={styles.themeCancel}
                onPress={() => setThemeEdit(null)}
              >
                <Text style={styles.themeCancelText}>{t('common.cancel')}</Text>
              </Pressable>
              <Pressable
                style={styles.themeSave}
                onPress={saveTheme}
                disabled={themeM.isPending}
              >
                <Text style={styles.themeSaveText}>
                  {t('fieldService.form.save')}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
        {/* Its own strip: the root one is drawn under this window. */}
        <Toast layer />
      </Modal>

      <Dialog
        visible={pdfOpen}
        title={t('fieldService.pdf.title')}
        icon="print-outline"
        iconTint="#16a34a"
        iconBg="#dcfce7"
        cancelLabel={t('common.cancel')}
        confirmLabel={t('fieldService.pdf.download')}
        confirmDisabled={pdfBusy}
        onConfirm={exportPdf}
        onCancel={() => setPdfOpen(false)}
      >
        <Text style={pdfStyles.label}>{t('fieldService.pdf.startMonth')}</Text>
        <View style={pdfStyles.stepRow}>
          <Pressable
            style={pdfStyles.stepBtn}
            onPress={() =>
              setPdfStart((v) =>
                dayjs(`${v}-01`).subtract(1, 'month').format('YYYY-MM'),
              )
            }
          >
            <Ionicons name="chevron-back" size={18} color="#0369a1" />
          </Pressable>
          <Text style={pdfStyles.stepValue}>
            {monthYear(pdfStart)}
          </Text>
          <Pressable
            style={pdfStyles.stepBtn}
            onPress={() =>
              setPdfStart((v) =>
                dayjs(`${v}-01`).add(1, 'month').format('YYYY-MM'),
              )
            }
          >
            <Ionicons name="chevron-forward" size={18} color="#0369a1" />
          </Pressable>
        </View>
        <Text style={pdfStyles.label}>{t('fieldService.pdf.monthsCount')}</Text>
        <View style={pdfStyles.chipRow}>
          {[1, 2, 3, 6].map((n) => (
            <Pressable
              key={n}
              style={[pdfStyles.chip, pdfMonths === n && pdfStyles.chipActive]}
              onPress={() => setPdfMonths(n)}
            >
              <Text
                style={[
                  pdfStyles.chipText,
                  pdfMonths === n && pdfStyles.chipTextActive,
                ]}
              >
                {n}
              </Text>
            </Pressable>
          ))}
        </View>
      </Dialog>

      <FieldServicePrepareSheet
        visible={prepareOpen}
        onClose={() => setPrepareOpen(false)}
        // The month after the one on screen when that one is already
        // being lived; the overseer prepares ahead, not behind.
        initialMonthKey={
          activeMonthKey <= currentMonthKey
            ? dayjs(`${currentMonthKey}-01`).add(1, 'month').format('YYYY-MM')
            : activeMonthKey
        }
        onEditTemplate={() => setGenOpen(true)}
      />
      <FieldServiceTemplateSheet
        visible={genOpen}
        onClose={() => setGenOpen(false)}
        onPrepare={() => setPrepareOpen(true)}
      />
    </View>
  );
}

/** The widest the month reads at; beyond it the page keeps margins. */
const PAGE_MAX = 960;
/**
 * From this width OF THE SCREEN the months and their actions stand at the
 * right: the list still gets 600 beside the panel. (It was 1100 of the
 * window, before the screen stood in a column beside the side menu.)
 */
const PANEL_FROM = 600 + 24 + 280;
const LIST_MAX = 760;
const PANEL_W = 280;
const PANEL_GAP = 24;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  body: { flex: 1 },
  list: { flex: 1 },
  panel: {
    width: PANEL_W,
    marginTop: 16,
    alignSelf: 'flex-start',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 16,
    padding: 14,
    gap: 6,
  },
  panelHead: {
    fontSize: 11.5,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    fontFamily: 'Manrope_700Bold',
    color: '#64748b',
    marginBottom: 2,
  },
  panelMonth: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10 },
  panelMonthActive: { backgroundColor: '#e0f2fe' },
  panelPressed: { opacity: 0.7 },
  panelMonthName: { fontSize: 15, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  panelMonthNameActive: { color: '#0369a1' },
  panelMonthSub: { fontSize: 12.5, fontFamily: 'Manrope_500Medium', color: '#64748b', marginTop: 1 },
  panelMonthDraft: { color: '#b45309', fontFamily: 'Manrope_700Bold' },
  panelPrimary: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#0e7490',
  },
  panelPrimaryText: { fontSize: 14.5, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  panelSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#bae6fd',
  },
  panelSecondaryText: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#0369a1' },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f1f5f9',
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingRight: 8,
  },
  monthBarScroll: { flex: 1, minWidth: 0 },
  monthBarInner: { paddingHorizontal: 12, paddingVertical: 8, gap: 6 },
  earlierBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginHorizontal: 16,
    marginTop: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dbe3ea',
    backgroundColor: '#ffffff',
  },
  earlierText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#475569' },
  monthChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
  },
  monthChipCurrent: { backgroundColor: '#0ea5e9' },
  monthChipText: { fontSize: 13, fontFamily: 'Manrope_600SemiBold', color: '#475569' },
  monthChipTextCurrent: { color: '#fff' },
  planBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 6,
    borderWidth: 1,
    borderColor: '#0369a1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#ffffff',
  },
  planBtnText: { fontSize: 13, fontFamily: 'Manrope_700Bold', color: '#0369a1' },
  monthSection: { paddingHorizontal: 16, paddingTop: 16 },
  monthTitle: {
    fontSize: 20,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#0f172a',
  },
  monthTitleCurrent: { color: '#0369a1' },
  themeRow: { paddingVertical: 4, marginBottom: 6 },
  themeLabel: { fontSize: 13.5, color: '#64748b', fontFamily: 'Manrope_500Medium' },
  themeText: { color: '#0369a1', fontFamily: 'Manrope_600SemiBold' },
  themeAddText: { color: '#0369a1', fontFamily: 'Manrope_600SemiBold' },
  draftCard: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#f0c98a',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    gap: 4,
  },
  draftTitle: { fontSize: 16, fontFamily: 'Manrope_800ExtraBold', color: '#0f172a' },
  draftLine: { fontSize: 14, color: '#334155', fontFamily: 'Manrope_500Medium' },
  draftLineWarn: { color: '#a14a00', fontFamily: 'Manrope_700Bold' },
  draftLineAlert: { color: '#b42318', fontFamily: 'Manrope_700Bold' },
  draftHint: { fontSize: 13, color: '#64748b', marginTop: 4, fontFamily: 'Manrope_500Medium' },
  draftActions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  draftSecondary: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#0369a1',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: '#ffffff',
  },
  draftSecondaryText: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#0369a1' },
  draftPrimary: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: '#0369a1',
  },
  draftPrimaryText: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  emptyMonth: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 14,
    color: '#94a3b8',
    paddingVertical: 12,
  },
  dayCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
    marginBottom: 10,
  },
  dayHead: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: '#f8fafc',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  dayHeadText: { fontSize: 13.5, fontFamily: 'Manrope_700Bold', color: '#475569' },
  row: {
    borderBottomWidth: 1,
    borderBottomColor: '#eef2f6',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  rowLast: { borderBottomWidth: 0 },
  rowMine: {},
  rowPress: { flex: 1, flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  rowTime: {
    width: 46,
    fontSize: 15,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#0f172a',
    paddingTop: 1,
  },
  rowBody: { flex: 1, gap: 2 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  rowTitle: { fontSize: 15, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  rowWho: { fontSize: 13.5, color: '#334155', fontFamily: 'Manrope_500Medium' },
  rowWhoEmpty: { color: '#a14a00', fontFamily: 'Manrope_700Bold' },
  rowMuted: { fontSize: 13, color: '#64748b', fontFamily: 'Manrope_500Medium' },
  rowTopic: { fontSize: 13.5, color: '#334155', fontFamily: 'Manrope_500Medium', marginTop: 2 },
  rowFaint: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#94a3b8' },
  visitBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: '#fdf0d9',
  },
  visitBadgeText: { fontSize: 11.5, color: '#7a4a06', fontFamily: 'Manrope_700Bold' },
  draftBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
  },
  draftBadgeText: { fontSize: 11.5, color: '#475569', fontFamily: 'Manrope_700Bold' },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#94a3b8',
    marginTop: 2,
    marginBottom: 6,
  },
  addBtnText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#0369a1' },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  themeCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 18,
  },
  themeCardTitle: {
    fontSize: 17,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#0f172a',
    marginBottom: 10,
  },
  themeInput: {
    fontFamily: 'Manrope_400Regular',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#0f172a',
    minHeight: 80,
    textAlignVertical: 'top',
  },
  themeActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 12,
  },
  themeCancel: { paddingHorizontal: 16, paddingVertical: 10 },
  themeCancelText: { fontSize: 14, color: '#64748b', fontFamily: 'Manrope_600SemiBold' },
  themeSave: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    backgroundColor: '#0ea5e9',
    borderRadius: 10,
  },
  themeSaveText: { fontSize: 14, color: '#fff', fontFamily: 'Manrope_700Bold' },
});

const pdfStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 22,
    width: '100%',
    maxWidth: 380,
  },
  title: { fontSize: 17, fontFamily: 'Manrope_800ExtraBold', color: '#0f172a', marginBottom: 12 },
  label: { fontSize: 12, fontFamily: 'Manrope_700Bold', color: '#64748b', marginTop: 8 },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#e0f2fe',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: { fontSize: 15, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  chipRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  chip: {
    minWidth: 44,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
  },
  chipActive: { backgroundColor: '#0ea5e9' },
  chipText: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#475569' },
  chipTextActive: { color: '#fff' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 18 },
  cancel: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
  },
  cancelText: { fontSize: 15, fontFamily: 'Manrope_700Bold', color: '#475569' },
  download: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#0ea5e9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadText: { fontSize: 15, fontFamily: 'Manrope_700Bold', color: '#fff' },
});
