import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useContext,
  useState,
  useEffect,
  useRef,
} from "react";
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import {
  Assignment,
  assignmentsApi,
  absencesApi,
  CreateAssignmentInput,
  EventType,
  extractErrorMessage,
  Publisher,
  publishersApi,
  meetingSettingsApi,
  readinessApi,
  specialEventsApi,
  circuitOverseersApi,
  CircuitOverseer,
} from "../../../lib/api";
import {
  addDays,
  addWeeks,
  formatDateISO,
  startOfWeekMonday,
} from "../../../lib/dates";
import { useSongsMap, enrichSongRef } from "../../../lib/songs";
import {
  getEventTypeLabel,
  getPartLabel,
  PARTS_BY_EVENT,
  CO_VISIT_PART_KEYS,
  buildPartNumbers,
  resolveSubsection,
  buildMidweekPartTimes,
  buildWeekendPartTimes,
  skillCapabilityFromTitle,
  getPartDef,
  type PartInterval,
  Subsection,
  SUBSECTIONS,
} from "../../../lib/parts";
import { refreshProgramme as refreshProgrammeOf } from "../../../lib/programme-refresh";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { partDisplay } from "../../../lib/part-display";
import { WeekCheck } from "../../../components/WeekCheck";
import { readerTitle } from "../../../lib/reader-titles";
import { WeekNavigator } from "../../../components/WeekNavigator";
import { WeekDrawer } from "../../../components/WeekDrawer";
import {
  effectiveVersionFor,
  meetingDate,
} from "../../../lib/meeting-schedule";
import { exportHtmlAsPdf, openPrintWindow } from "../../../lib/pdf";
import {
  buildMeetingSchedulePdfHtml,
  type MeetingPdfWeek,
} from "../../../lib/meetingSchedulePdf";
import { CongressWeekBanner } from "../../../components/CongressWeekBanner";
import { NotHeldCard } from "../../../components/NotHeldCard";
import { usePermissions } from "../../../lib/permissions";
import { SpecialEventsWeekBanner } from "../../../components/SpecialEventsWeekBanner";
import { weekRules } from "../../../lib/week-rules";
import { ReplacedMeetingNotice } from "../../../components/ReplacedMeetingNotice";
import { MemorialMeetingBlock } from "../../../components/MemorialMeetingBlock";
import { CollapsibleMeetingBlock } from "../../../components/CollapsibleMeetingBlock";
import { ConductEntry } from "../../../components/ConductEntry";
import { HospitalityZone } from "../../../components/HospitalityZone";
import { AssignmentSheet } from "../../../components/AssignmentSheet";
import { CLOSING_PRAYER_PART, closingPrayerOf, prayerLine } from "../../../lib/closing-prayer";
import { useAllPublishers } from "../../../lib/useAllPublishers";
import { useWeekRows } from "../../../lib/useWeekRows";
import {
  ProgrammeLockNote,
  ProgrammeRetroBar,
  ProgrammeRetroContext,
} from "../../../components/ProgrammeLockNote";
import { confirm } from "../../../components/ConfirmHost";
import { PublishDialog } from "../../../components/PublishDialog";
import { ProgrammeNoticeLine } from "../../../components/ProgrammeNoticeLine";
import { useMyPublisher } from "../../../lib/useMyPublisher";
import { MyDot } from "../../../components/MyDot";
import { useMyGlow } from "../../../components/useMyGlow";
import { reportError } from "../../../lib/error-bus";
import { LoadError } from "../../../components/LoadError";
import { SECTION_COLORS } from "../../../lib/section-colors";
import { useDutiesWeek } from "../../../lib/useDutiesWeek";
import { failsScreen } from "../../../lib/screen-failure";
import { formatDayRange } from "../../../lib/date-range";
import { useMeetingMoves } from "../../../lib/useMeetingMoves";
import { MeetingMoveSheet } from "../../../components/MeetingMoveSheet";
import { MeetingMoveBar } from "../../../components/MeetingMoveBar";
import { OVERVIEW_WIDTH, SIDE_NAV_FROM } from "../../../lib/screen-width";
import { PANEL_WIDTH, programmeLayout } from "../../../lib/programme-layout";

const EVENT_TYPE_ORDER: EventType[] = [
  "midweek",
  "weekend",
  "cleaning",
  "av_duty",
  "public_witnessing",
];

/**
 * The two meetings side by side (variant «В»): the blocks of the midweek and
 * the weekend meeting — or what stands in their place, a Memorial or a
 * replaced meeting — go into one row of two columns; anything else stays
 * below, as it was. Narrower, the list is returned untouched.
 */
function arrangeMeetings(
  twoColumns: boolean,
  blocks: (ReactElement | null)[],
): ReactNode {
  if (!twoColumns) return blocks;
  const isMeeting = (b: ReactElement | null) =>
    !!b && (b.key === "midweek" || b.key === "weekend" || b.key === "memorial");
  const meetings = blocks.filter(isMeeting);
  if (meetings.length < 2) return blocks;
  return (
    <>
      <View style={styles.meetingColumns}>
        {meetings.map((b) => (
          <View key={String(b!.key)} style={styles.meetingColumn}>
            {b}
          </View>
        ))}
      </View>
      {blocks.filter((b) => !isMeeting(b))}
    </>
  );
}

/** Parse ?week=YYYY-MM-DD into a Monday; fall back to current week. */
function weekFromParam(raw: string | string[] | undefined): Date {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = new Date(`${v}T00:00:00`);
    if (!Number.isNaN(d.getTime())) return startOfWeekMonday(d);
  }
  return startOfWeekMonday(new Date());
}

/** IDs of prayer slots auto-filled from the chairman (for the "авто" badge). */
const AutoAssignedContext = createContext<Set<string>>(new Set());
/**
 * The part open on the right (variant «В»): its row is marked and kept in
 * view — opening the panel folds the two meetings into one column, and the
 * row just pressed would otherwise slide away under the cursor.
 */
const OpenPartContext = createContext<string | null>(null);

/**
 * The door of «Составление программы», at the screen itself.
 *
 * Every way in is offered only to those who edit or import the programme —
 * but the address is a way in too, and it was open to everybody. Whoever the
 * screen is not for is taken to the programme as everybody reads it, on the
 * same week, rather than told «нет доступа»: the week they asked for is one
 * they may see, just not here.
 *
 * The editor is a separate component on purpose: turned away, a person
 * never mounts it, so none of its requests are even sent.
 */
export default function ScheduleEditScreen() {
  const perms = usePermissions();
  const params = useLocalSearchParams<{ week?: string }>();
  if (perms.canOpenProgrammeEditor) return <ProgrammeEditor />;
  // Not yet known whether this person holds a responsibility: wait, do not
  // turn away somebody whose answer is a moment from arriving.
  if (!perms.loaded) return null;
  const week =
    typeof params.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.week)
      ? params.week
      : null;
  return (
    <Redirect href={week ? `/schedule?week=${week}` : "/schedule"} />
  );
}

function ProgrammeEditor() {
  const { t, i18n } = useTranslation();
  const perms = usePermissions();
  const [publishingType, setPublishingType] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ week?: string; meeting?: string }>();
  const [editing, setEditing] = useState<Assignment | null>(null);
  /**
   * Variant «В» (Р-02, 20 November 2026). How wide the screen's own area is,
   * measured, first guessed from the window so that the meetings mount open
   * on a computer: with the side menu (window 1024+) the part opens on the
   * right and the week stays in view; from 960 of the area the two meetings
   * stand side by side.
   */
  const { width: windowW } = useWindowDimensions();
  const [areaW, setAreaW] = useState(() =>
    Math.min(OVERVIEW_WIDTH, windowW - (windowW >= SIDE_NAV_FROM ? 232 : 0)),
  );
  const layout = programmeLayout(windowW, areaW, !!editing);
  const panelMode = layout.panel;
  // A panel stays on screen while the week behind it changes: another week
  // closes it; Escape closes it on a computer.
  useEffect(() => {
    if (Platform.OS !== "web" || !panelMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditing(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelMode]);
  const twoColumns = layout.twoColumns;
  const [publishPrompt, setPublishPrompt] = useState<{
    eventType: "midweek" | "weekend";
    weekStartDate: string;
    /** Places still empty as the badge counts them (R-16). */
    empty: number;
  } | null>(null);
  const weekStart = weekFromParam(params.week);
  const weekStartISO = formatDateISO(weekStart);
  useEffect(() => {
    setEditing((open) =>
      open && open.weekStartDate.slice(0, 10) !== weekStartISO ? null : open,
    );
  }, [weekStartISO]);
  const setWeekStart = (d: Date) => {
    router.setParams({ week: formatDateISO(startOfWeekMonday(d)) });
  };
  const nextWeekISO = formatDateISO(addWeeks(weekStart, 1));

  // SWITCHING WEEKS WITHOUT THE PAGE JUMPING (25 September). A new week used
  // to empty the screen to a spinner and refill it a second later, piece by
  // piece — Lionel saw the layout twitch on every arrow. Now the week being
  // left stays on screen, dimmed and untouchable, until the new one has
  // arrived; and the weeks on either side are fetched ahead, so an arrow
  // usually lands on data already in hand.
  const assignmentsQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ["assignments", weekStartISO],
    queryFn: () =>
      assignmentsApi.list({
        weekStart: weekStartISO,
        weekEnd: nextWeekISO,
      }),
    placeholderData: keepPreviousData,
  });
  // The previous week's rows under the new week's date: shown only dimmed,
  // and not pressable — an edit must never land on a week not on screen.
  const showingPreviousWeek = assignmentsQuery.isPlaceholderData;

  const moves = useMeetingMoves();
  const specialEventsQuery = useQuery({
    queryKey: ["special-events", "all"],
    queryFn: () => specialEventsApi.list({ all: true }),
  });

  const circuitOverseersQuery = useQuery({
    queryKey: ["circuit-overseers"],
    queryFn: () => circuitOverseersApi.list(),
    enabled: perms.canManageEvents,
  });

  const coPickMutation = useMutation({
    mutationFn: async ({
      eventId,
      c,
    }: {
      eventId: string;
      c: CircuitOverseer;
    }) => {
      // The server puts him on his talks itself (syncSpeaker) — and
      // remembers whom the slot held before him, so removing the visit gives
      // that speaker back. The app's second write here (until 24 October
      // 2026) cleared our brother from the slot behind the visit's back:
      // the loss could not be undone, and every row was journalled and
      // marked «changed since published» twice.
      await specialEventsApi.update(eventId, {
        coFirstName: c.firstName,
        coLastName: c.lastName,
        coWifeName: c.wifeName ?? null,
        // Another overseer: his own wife decides (review, 18 November 2026).
        coWifeComes: !!c.wifeName?.trim(),
        coRole: c.role,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["special-events"] });
      void refreshProgramme();
    },
  });
  const publishersQuery = useQuery({
    queryKey: ["publishers", "roster"],
    queryFn: () => publishersApi.roster(),
  });
  const meetingSettingsQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ["meeting-settings"],
    queryFn: () => meetingSettingsApi.getOverview(),
  });
  const meetingVersion = effectiveVersionFor(
    meetingSettingsQuery.data?.versions,
    weekStartISO,
  );

  // Week drawer: each listed meeting as the week rules hold it (4 November
  // 2026) — its real day (a visit moves the midweek one), the Memorial's
  // evening only for the meeting the Memorial takes, and whether a visit
  // falls on it. The drawer used to work the visit out itself and put the
  // Memorial's evening on BOTH meetings of its week.
  const allSpecialEvents = specialEventsQuery.data;
  const settingsVersions = meetingSettingsQuery.data?.versions;
  const drawerMeetingOf = useCallback(
    (weekStartISO2: string, k: "midweek" | "weekend") => {
      const rules = weekRules({
        weekStartISO: weekStartISO2,
        version: effectiveVersionFor(settingsVersions, weekStartISO2),
        events: allSpecialEvents ?? [],
        moves,
      });
      const memorial = rules.memorialTakes === k ? rules.memorial : null;
      return {
        date: memorial?.date ?? rules.dateOf(k),
        memorial: !!memorial,
        coVisit: k === "midweek" && !!rules.coVisit,
      };
    },
    [settingsVersions, allSpecialEvents, moves],
  );
  // Opens the picked meeting's section after a drawer jump. The week is part
  // of the focus because switching weeks unmounts the sections while the new
  // week loads — on remount `initiallyOpen` reopens the right one, and the
  // counter handles the case where the sections stay mounted.
  const [meetingFocus, setMeetingFocus] = useState<{
    kind: "midweek" | "weekend";
    weekISO: string;
    n: number;
  } | null>(null);
  const focusOn = (k: "midweek" | "weekend") =>
    meetingFocus?.kind === k && meetingFocus.weekISO === weekStartISO;

  // A link may name the meeting it is about — the meeting feed does, so that
  // tapping a Wednesday opens the Wednesday rather than the whole week. This is
  // the same focus the week drawer sets; the address only asks for it.
  useEffect(() => {
    const m = params.meeting;
    if (m !== "midweek" && m !== "weekend") return;
    setMeetingFocus({ kind: m, weekISO: weekStartISO, n: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.meeting, params.week]);

  const absencesQuery = useQuery({
    queryKey: ["absences", "schedule"],
    queryFn: () => absencesApi.list(),
  });
  const {
    canEditMidweekSchedule: mayEditMidweek,
    canEditWeekendSchedule: mayEditWeekend,
  } = usePermissions();
  // A meeting's programme becomes the record a week after it (13 October
  // 2026). How each of this week's meetings stands comes from the server —
  // never counted here — and a frozen one is drawn read-only. An
  // administrator or the coordinator of the body of elders may open the
  // week for a correction after the fact: `retro`, for this week only.
  const locksQuery = useQuery({
    queryKey: ["programme-locks", weekStartISO],
    queryFn: () => assignmentsApi.locks(weekStartISO),
    staleTime: 60 * 1000,
  });
  const locks =
    locksQuery.data?.weekStartDate === weekStartISO
      ? locksQuery.data
      : undefined;
  const [retroWeek, setRetroWeek] = useState<string | null>(null);
  // Moving a meeting for this one week (4 November 2026): which meeting's
  // sheet is open, if any.
  const [moveKind, setMoveKind] = useState<"midweek" | "weekend" | null>(null);
  const retro = retroWeek === weekStartISO;
  const frozenNow = (k: "midweek" | "weekend") =>
    !!locks?.meetings[k]?.frozen && !retro;
  const canEditMidweekSchedule = mayEditMidweek && !frozenNow("midweek");
  const canEditWeekendSchedule = mayEditWeekend && !frozenNow("weekend");
  const startRetro = async () => {
    if (
      await confirm({
        title: t("schedule.lock.fixConfirmTitle"),
        body: t("schedule.lock.fixConfirmBody"),
        confirmLabel: t("schedule.lock.fixConfirmGo"),
      })
    ) {
      setRetroWeek(weekStartISO);
    }
  };
  // The badge figures, as the server counts them. Asked for only by the
  // people the endpoint answers — the same three responsibilities its guard
  // checks — so that nobody else collects a 403 on every screen load.
  const canSeeReadiness =
    perms.canEditMidweekSchedule ||
    perms.canEditWeekendSchedule ||
    perms.canEditDuties;
  const readinessQuery = useQuery({
    queryKey: ["readiness", weekStartISO],
    queryFn: () => readinessApi.list(weekStartISO, nextWeekISO),
    enabled: canSeeReadiness,
    placeholderData: keepPreviousData,
  });
  // The neighbouring weeks, fetched ahead with the very same keys and
  // requests as above, so the next arrow finds them in the cache.
  useEffect(() => {
    for (const d of [addWeeks(weekStart, -1), addWeeks(weekStart, 1)]) {
      const from = formatDateISO(d);
      const to = formatDateISO(addWeeks(d, 1));
      void queryClient.prefetchQuery({
        queryKey: ["assignments", from],
        queryFn: () => assignmentsApi.list({ weekStart: from, weekEnd: to }),
      });
      if (canSeeReadiness)
        void queryClient.prefetchQuery({
          queryKey: ["readiness", from],
          queryFn: () => readinessApi.list(from, to),
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStartISO, canSeeReadiness]);

  // Read only, from the shared module: the Memorial block lists who serves
  // that evening, and the hospitality zone weighs helpers' load. Editing duties
  // lives in «Meeting duties».
  const { duties, activityById } = useDutiesWeek(weekStartISO, nextWeekISO);




  /**
   * After any change on this screen: the parts, the «N из M» badge (the
   * server's count — it went stale until the screen reloaded, programme
   * audit 20 November 2026) and the history the person picker ranks by.
   * Returned, so a button can stay busy until the screen shows the result.
   */
  const refreshProgramme = () => refreshProgrammeOf(queryClient);

  const createWeekMutation = useMutation({
    mutationFn: (eventType: EventType) => {
      // An empty meeting is the congregation's own parts (programme audit,
      // 20 November 2026): the circuit overseer's talks are the visit's, and
      // the server writes them into a visit week itself. Taken here too, they
      // stood in every ordinary week — «Служебная речь районного старейшины»
      // on a Wednesday without a visit, and a weekend that could never be
      // «ready». Orders run 1, 2, 3… in the list's order: the list gives two
      // parts the same default place.
      const parts = (PARTS_BY_EVENT[eventType] ?? [])
        .filter((p) => !CO_VISIT_PART_KEYS.has(p.key))
        .slice()
        .sort((a, b) => a.defaultOrder - b.defaultOrder);
      const inputs: CreateAssignmentInput[] = parts.map((p, i) => ({
        weekStartDate: weekStartISO,
        eventType,
        partKey: p.key,
        partOrder: i + 1,
        partDurationMin: p.defaultDurationMin || undefined,
        status: "draft",
      }));
      return assignmentsApi.bulkCreate(inputs, { retroactive: retro });
    },
    // Busy until the new week is on the screen: a second tap while it loaded
    // made a second full set of parts.
    onSuccess: () => refreshProgramme(),
  });

  // Add an extra "Living as Christians" part: place it right after the last
  // Christian-Life talk and before the Congregation Bible Study, making room by
  // bumping the order of everything at/after the new slot. Then open the editor.
  const addChristianLifeMut = useMutation({
    mutationFn: async () => {
      const cache = queryClient.getQueryData<{ data: Assignment[] }>([
        "assignments",
        weekStartISO,
      ]);
      const midweek = (cache?.data ?? []).filter(
        (a) => a.eventType === "midweek",
      );
      const cl = midweek.filter(
        (a) => resolveSubsection(a.partKey) === "christian_life",
      );
      const living = cl.filter((a) =>
        a.partKey.startsWith("living_christians"),
      );
      const cbs = cl.filter((a) => a.partKey.startsWith("cbs"));
      let anchor: number;
      if (living.length) anchor = Math.max(...living.map((a) => a.partOrder));
      else if (cbs.length)
        anchor = Math.min(...cbs.map((a) => a.partOrder)) - 1;
      else if (cl.length) anchor = Math.max(...cl.map((a) => a.partOrder));
      else anchor = 10;
      const newOrder = anchor + 1;
      const toBump = midweek
        .filter((a) => a.partOrder >= newOrder)
        .sort((a, b) => b.partOrder - a.partOrder);
      for (const a of toBump) {
        await assignmentsApi.update(a.id, {
          partOrder: a.partOrder + 1,
          ...(retro ? { retroactive: true } : {}),
        });
      }
      return assignmentsApi.create({
        weekStartDate: weekStartISO,
        eventType: "midweek",
        partKey: "living_christians_extra",
        partOrder: newOrder,
        partTitle: "",
        partDurationMin: 5,
        status: "draft",
        ...(retro ? { retroactive: true } : {}),
      });
    },
    onSuccess: (created) => {
      void refreshProgramme();
      setEditing(created);
    },
  });

  const weekEvents = (specialEventsQuery.data ?? []).filter(
    (e) => e.date < nextWeekISO && (e.endDate ?? e.date) >= weekStartISO,
  );
  const assignments = assignmentsQuery.data?.data ?? [];
  // Prayer slots that currently mirror the chairman (rule on) -> "авто" badge.
  const automationOn =
    meetingSettingsQuery.data?.congregation.assignmentAutomationEnabled ??
    false;
  const autoAssignedIds: Set<string> = (() => {
    const ids = new Set<string>();
    if (!automationOn) return ids;
    const chairmen = new Map<string, string | null>();
    for (const a of assignments) {
      if (
        a.partKey === "midweek_chairman" ||
        a.partKey === "weekend_chairman"
      ) {
        chairmen.set(`${a.weekStartDate}|${a.eventType}`, a.publisherId);
      }
    }
    for (const a of assignments) {
      const isPrayer =
        a.partKey === "midweek_closing_prayer" ||
        a.partKey === "weekend_opening_prayer";
      if (!isPrayer || !a.publisherId) continue;
      const chair = chairmen.get(`${a.weekStartDate}|${a.eventType}`);
      if (chair && a.publisherId === chair) ids.add(a.id);
    }
    return ids;
  })();
  const publishersById = new Map<string, Publisher>(
    (publishersQuery.data?.data ?? []).map((p) => [p.id, p]),
  );

  const grouped = new Map<EventType, Assignment[]>();
  for (const a of assignments) {
    const arr = grouped.get(a.eventType) ?? [];
    arr.push(a);
    grouped.set(a.eventType, arr);
  }
  for (const arr of grouped.values()) {
    arr.sort((a, b) => a.partOrder - b.partOrder);
  }

  // The week's rules (which day each meeting really falls on, what replaces it,
  // whether the congregation meets at all) live in lib/week-rules so this
  // screen and the home timeline cannot drift apart.
  //
  // MEMOISED, and that is not a nicety. Several effects and lists below depend
  // on the rules, and `weekRules` builds a fresh object every call: an
  // unmemoised one is a new value on every render, so an effect listing it
  // would fire on every render for ever. Now it changes only when its three
  // inputs do.
  const specialEvents = specialEventsQuery.data;
  const rules = useMemo(
    () =>
      weekRules({
        weekStartISO,
        version: meetingVersion,
        events: specialEvents ?? [],
        moves,
      }),
    [weekStartISO, meetingVersion, specialEvents, moves],
  );
  const coVisitEvent = rules.coVisit ?? undefined;
  const dowFor = (kind: "midweek" | "weekend") => rules.dowOf(kind);
  const midweekReplacedBy = rules.replacedBy("midweek");
  const weekendReplacedBy = rules.replacedBy("weekend");
  // Absence visibility: publishers away on each meeting's actual calendar day.
  const mwDow = dowFor("midweek");
  const weDow = dowFor("weekend");
  const midweekDateISO = mwDow
    ? formatDateISO(addDays(weekStart, mwDow - 1))
    : null;
  const weekendDateISO = weDow
    ? formatDateISO(addDays(weekStart, weDow - 1))
    : null;
  const absentIdsFor = (dateISO: string | null): Set<string> => {
    const set = new Set<string>();
    if (!dateISO) return set;
    for (const a of absencesQuery.data ?? []) {
      const end = a.endDate ?? a.startDate;
      if (a.startDate <= dateISO && end >= dateISO) set.add(a.publisherId);
    }
    return set;
  };
  const midweekAbsentIds = absentIdsFor(midweekDateISO);
  const weekendAbsentIds = absentIdsFor(weekendDateISO);
  // A regional convention or circuit assembly means no congregation meetings
  // that week — both meetings are hidden, and so are the doors to duties and
  // cleaning (field-service meetings stay, since they can still happen midweek).
  const congressThisWeek = rules.congress ?? undefined;

  // Circuit overseer display name (for the assignment sheet).
  const circuitOverseer = coVisitEvent
    ? {
        displayName: [coVisitEvent.coFirstName, coVisitEvent.coLastName]
          .filter(Boolean)
          .join(" ")
          .trim(),
        role: coVisitEvent.coRole ?? "overseer",
      }
    : null;

  // Manager-only picker shown on the CO talk parts: switch which overseer is
  // visiting this week. It updates the event snapshot, so the name flows to
  // both the midweek and weekend talks (and the banner) at once.
  const coPicker =
    coVisitEvent && perms.canManageEvents && circuitOverseersQuery.data
      ? {
          overseers: circuitOverseersQuery.data,
          current: {
            firstName: coVisitEvent.coFirstName ?? "",
            lastName: coVisitEvent.coLastName ?? "",
          },
          pending: coPickMutation.isPending,
          onPick: (c: CircuitOverseer) =>
            coPickMutation.mutate({ eventId: coVisitEvent.id, c }),
        }
      : null;
  // Songs are not assigned to a person, so they must not count toward the
  // progress badge (otherwise meetings always look under-filled).
  const BADGE_SONG_KEYS = new Set<string>([
    "mid_song",
    "weekend_song",
    "weekend_opening_song",
  ]);
  const badgeParts = (list: Assignment[]) =>
    list.filter((x) => !BADGE_SONG_KEYS.has(x.partKey));
  /**
   * The badge, preferring the server's count.
   *
   * The client count below cannot know that the circuit overseer's service
   * talk has nobody to be assigned to, so a visit week reads «10 из 11» and
   * can never be complete. Where the server answers, its figures win; where
   * it does not — a reader without the responsibility, a week still
   * loading — the old count stands, and for such a reader it gives the same
   * answer anyway.
   */
  const badgeOf = (
    kind: "midweek" | "weekend",
    list: Assignment[],
  ): { assigned: number; total: number } => {
    const fromServer = readinessQuery.data
      ?.find((w) => w.weekStart === weekStartISO)
      ?.meetings.find((m) => m.kind === kind);
    if (fromServer?.programme.loaded) {
      return {
        assigned: fromServer.programme.assigned,
        total: fromServer.programme.total,
      };
    }
    return { assigned: assignedCount(list), total: badgeParts(list).length };
  };
  const assignedCount = (list: Assignment[]) =>
    // A visiting speaker is written by name, with no card of ours: filled all
    // the same (25 September; the server counts him since then too).
    badgeParts(list).filter(
      (x) =>
        (x.publisherId ||
          x.speakerName?.trim() ||
          // Our own speaker prays himself (R-87).
          (x.partKey === CLOSING_PRAYER_PART && closingPrayerOf(list)?.who === "ours")) &&
        x.status !== "cancelled",
    ).length;
  const meetingDateLabel = (kind: DutyMeeting): string | null => {
    if (kind === "memorial") {
      const iso = rules.memorial?.date;
      if (!iso) return null;
      const when = new Date(`${iso}T00:00:00`).toLocaleDateString(
        i18n.language,
        { weekday: "long", day: "numeric", month: "long" },
      );
      return rules.memorial?.time ? `${when} · ${rules.memorial.time}` : when;
    }
    if (!meetingVersion) return null;
    // The day and hour the week rules give: a visit's day, an event's
    // changed hour — the same answer every other screen shows.
    const m = rules.meetingOf(kind);
    if (!m.date) return null;
    const dateStr = new Date(`${m.date}T00:00:00`).toLocaleDateString(
      i18n.language,
      {
        weekday: "long",
        day: "numeric",
        month: "long",
      },
    );
    return m.time ? `${dateStr} · ${m.time}` : dateStr;
  };
  // Where it is held that week: an event «with changes» may give another place.
  const meetingAddress = (kind: "midweek" | "weekend"): string | null =>
    rules.placeOf(kind);

  type DutyMeeting = "midweek" | "weekend" | "memorial";

  // Print the whole month's midweek meeting programme as a one-page A4 grid
  // (parts × weeks) for the congregation notice board. Uses the month that the
  // currently viewed week belongs to.
  const [printingMonth, setPrintingMonth] = useState(false);
  const printMonthMeeting = async (kind: "midweek" | "weekend") => {
    if (!meetingVersion) return;
    const win = openPrintWindow();
    setPrintingMonth(true);
    try {
      // All Mondays whose meeting date falls in the same month as the viewed week.
      // A week belongs to the month of its MONDAY (start of week), matching the
      // workbook's structure: e.g. 29 Jun–5 Jul belongs to June, 31 Aug–6 Sep to
      // August — even though the midweek meeting itself may fall in the next
      // month. The month is taken from the currently viewed week's Monday.
      const month = weekStart.getMonth();
      const year = weekStart.getFullYear();
      const mondays: Date[] = [];
      // First Monday of the month's first week: the Monday on/before the 1st.
      const firstOfMonth = new Date(year, month, 1);
      let m = startOfWeekMonday(firstOfMonth);
      for (let i = 0; i < 6; i++) {
        // Keep weeks whose Monday is in this month.
        if (m.getMonth() === month && m.getFullYear() === year) {
          mondays.push(new Date(m));
        }
        m = addWeeks(m, 1);
      }
      // viewedMeeting is used only for the month label below.
      const viewedMeeting = new Date(year, month, 1);

      // EACH WEEK BY THE WEEK RULES (4 November 2026). The sheet used to take
      // the viewed week's settings for the whole month, its own convention
      // test (the meeting day or Sat/Sun) and its own visit rule, and knew
      // nothing of the Memorial — so a Memorial week printed an ordinary
      // midweek meeting, and a settings change within the month printed the
      // wrong weekday. Now every week asks the same rules every screen asks.
      const events = specialEventsQuery.data ?? [];
      const fmtRange = (start: string, end: string | null): string =>
        formatDayRange(start, end, i18n.language, { year: "never" });
      const rulesOf = (mon: Date) => {
        const monISO = formatDateISO(mon);
        return weekRules({
          weekStartISO: monISO,
          version: effectiveVersionFor(settingsVersions, monISO),
          events,
          moves,
        });
      };
      const usualTime = (
        (kind === "midweek"
          ? meetingVersion.midweekTime
          : meetingVersion.weekendTime) || ""
      ).slice(0, 5);
      const meetingTimeOf = new Map<string, string | null>();

      const weeks: MeetingPdfWeek[] = mondays.map((mon) => {
        const rules = rulesOf(mon);
        const m = rules.meetingOf(kind);
        meetingTimeOf.set(formatDateISO(mon), m.time);
        // What stands in for the meeting: the convention, the Memorial, or a
        // flagged event — shown instead of the parts.
        const standIn = m.held ? null : m.by;
        const visit = kind === "midweek" && m.held ? rules.coVisit : null;
        const otherHour = m.held && m.time && usualTime && m.time !== usualTime;
        return {
          weekStartDate: formatDateISO(mon),
          meetingDateLabel: m.date
            ? new Date(`${m.date}T00:00:00`).toLocaleDateString(
                i18n.language,
                { day: "numeric", month: "long" },
              )
            : "",
          // Both can be true — a visit week whose midweek hour an event
          // changed — and then both are said (review, 4 November 2026).
          headerNote:
            [
              // Moved for this week: said on paper too, with the day it
              // would have had — a sheet on the board cannot be asked
              // (5 November 2026).
              m.held && m.moved?.from.date
                ? t("schedule.print.movedFrom", {
                    day: new Date(`${m.moved.from.date}T00:00:00`).toLocaleDateString(
                      i18n.language,
                      { weekday: "long", day: "numeric", month: "long" },
                    ),
                  })
                : null,
              visit ? t("schedule.print.coVisitNote") : null,
              otherHour ? t("schedule.print.startsAt", { time: m.time }) : null,
            ]
              .filter(Boolean)
              .join(" · ") || null,
          event: standIn
            ? {
                typeLabel: t(`specialEvents.types.${standIn.type}`),
                title: standIn.title || null,
                place: standIn.address || null,
                dateLabel: fmtRange(standIn.date, standIn.endDate ?? null),
              }
            : null,
        };
      });
      if (weeks.length === 0) {
        win?.close();
        return;
      }

      // Load the month's assignments in one range request. The server filters
      // weekStartDate < weekEnd (exclusive), so pass the Monday AFTER the last
      // week to include the final week itself.
      const lastMonday = mondays[mondays.length - 1];
      const res = await assignmentsApi.list({
        weekStart: weeks[0].weekStartDate,
        weekEnd: formatDateISO(addWeeks(lastMonday, 1)),
        eventType: kind,
        // A month is up to six weeks of ~20 lines: past the server's default
        // of 100 the last week was cut off without a word.
        limit: 500,
      });
      // A cancelled part does not take place: the sheet on the board must
      // not name its brother as if it did (programme audit, 20 November).
      const rows = (res.data ?? []).filter((a) => a.status !== "cancelled");
      // Index by week + partKey for O(1) cell lookup.
      const byWeekPart = new Map<string, Assignment>();
      for (const a of rows) {
        byWeekPart.set(`${a.weekStartDate}|${a.partKey}`, a);
      }
      const nameOf = (id: string | null): string | null =>
        id ? (publishersById.get(id)?.displayName ?? null) : null;

      // Midweek only: stamp each part with its start time, using the very same
      // timeline the on-screen schedule shows (chairman, middle song and the
      // CBS reader deliberately get none, but still consume their minutes).
      const timeById = new Map<string, string>();
      if (kind === "midweek") {
        for (const w of weeks) {
          const items = rows
            .filter((a) => a.weekStartDate === w.weekStartDate)
            .map((a) => ({
              id: a.id,
              partKey: a.partKey,
              partDurationMin: a.partDurationMin,
              partTitle: a.partTitle,
            }));
          if (items.length === 0) continue;
          buildMidweekPartTimes(
            items,
            // That week's hour from the rules; a week without one (not
            // held) has no programme to time.
            meetingTimeOf.get(w.weekStartDate) ?? null,
          ).forEach(
            (iv, id) => timeById.set(id, iv.start),
          );
        }
      }

      // Real part name from the workbook title (mirrors the on-screen display):
      // if the title is "<name>: <detail>" use the name before the colon; else
      // the whole title; else the generic part label.
      // Parts whose name is fixed (chairman, prayers, Bible reading, CBS, etc.)
      // always use the generic label; only workbook parts (talks, apply-yourself
      // assignments, living-as-Christians) take their real name from partTitle.
      const FIXED_NAME_PARTS = new Set<string>([
        "midweek_chairman",
        "midweek_opening_prayer",
        "midweek_closing_prayer",
        "bible_reading",
        "cbs_conductor",
        "cbs_reader",
        "co_service_talk",
        "weekend_chairman",
        "weekend_opening_prayer",
        "weekend_closing_prayer",
      ]);
      const realPartName = (
        partKey: string,
        partTitle: string | null,
      ): string => {
        // Watchtower reader shows just "Чтец"; the conductor's theme is prefixed
        // with "Сторожевая Башня:" so the board reader knows what it belongs to.
        if (partKey === "watchtower_reader") {
          return t("schedule.weekend.reader");
        }
        if (partKey === "watchtower_conductor") {
          const theme = partTitle
            ? partTitle.indexOf(": ") > 0
              ? partTitle.slice(partTitle.indexOf(": ") + 2)
              : partTitle
            : null;
          const prefix = t("schedule.print.watchtowerPrefix");
          return theme ? `${prefix}: ${theme}` : prefix;
        }
        if (FIXED_NAME_PARTS.has(partKey)) return getPartLabel(partKey);
        if (partTitle) {
          const shown = readerTitle(partTitle);
          const idx = shown.indexOf(": ");
          if (idx > 0) return shown.slice(0, idx);
          return shown;
        }
        return getPartLabel(partKey);
      };

      // Sections in display order with their accent colors and part keys.
      const partDefs = PARTS_BY_EVENT[kind] ?? [];
      const order: string[] =
        kind === "midweek"
          ? ["opening", "treasures", "apply_yourself", "christian_life"]
          : [
              "opening",
              "public_talk",
              "watchtower",
              "concluding_talk",
              "closing",
            ];
      const keysBySection = new Map<string, string[]>();
      for (const p of partDefs) {
        const sub = resolveSubsection(p.key);
        const arr = keysBySection.get(sub) ?? [];
        arr.push(p.key);
        keysBySection.set(sub, arr);
      }
      const sections = order
        .filter((sub) => keysBySection.has(sub))
        .map((sub) => {
          const meta = SUBSECTIONS[sub as keyof typeof SUBSECTIONS];
          return {
            key: sub,
            color: meta.color,
            colorMuted: meta.colorMuted,
            partKeys: keysBySection.get(sub) ?? [],
          };
        });

      const cellFor = (weekStart: string, partKey: string) => {
        const a = byWeekPart.get(`${weekStart}|${partKey}`);
        if (!a) return null;
        // External public-talk speaker: show name + their congregation.
        let name: string | null;
        if (a.speakerName) {
          name = a.speakerCongregation
            ? `${a.speakerName} (${a.speakerCongregation})`
            : a.speakerName;
        } else {
          name = nameOf(a.publisherId);
        }
        // On the notice board too: the guest closes, the second stands ready.
        if (partKey === CLOSING_PRAYER_PART) {
          const closing = closingPrayerOf(
            ["public_talk_speaker", CLOSING_PRAYER_PART, "co_concluding_talk"]
              .map((k) => byWeekPart.get(`${weekStart}|${k}`))
              .filter((x): x is Assignment => !!x),
          );
          if (closing) name = prayerLine(closing, nameOf, t);
        }
        const assistant = nameOf(a.assistantPublisherId);
        return {
          partName: realPartName(partKey, a.partTitle),
          name: name ?? null,
          assistant: assistant ?? null,
          time: timeById.get(a.id) ?? null,
        };
      };

      const monthLabel = viewedMeeting.toLocaleDateString(i18n.language, {
        month: "long",
        year: "numeric",
      });
      const time = usualTime;
      const html = buildMeetingSchedulePdfHtml({
        eventType: kind,
        weeks,
        sections,
        cellFor,
        congregationName: meetingSettingsQuery.data?.congregation.name ?? null,
        hallAddress: meetingVersion.address ?? null,
        monthLabel,
        timeLabel: time || null,
        locale: i18n.language,
        // Five-week months (with part times on the midweek sheet) need tighter
        // rows to stay on one page.
        compact: weeks.length >= 5,
        labels: {
          title:
            kind === "midweek"
              ? t("schedule.print.midweekTitle")
              : t("schedule.print.weekendTitle"),
          // The usual weekday, as the settings intend it; a week held on
          // another day says so by its own date.
          subtitleDow: (() => {
            const dow =
              kind === "midweek"
                ? meetingVersion.midweekDow
                : meetingVersion.weekendDow;
            return mondays.length > 0 && dow
              ? meetingDate(mondays[0], dow).toLocaleDateString(i18n.language, {
                  weekday: "long",
                })
              : "";
          })(),
          emptyCell: "—",
        },
      });
      await exportHtmlAsPdf(html, {
        fileName:
          kind === "midweek"
            ? t("schedule.print.midweekTitle")
            : t("schedule.print.weekendTitle"),
        preopenedWindow: win,
      });
    } catch (e) {
      // Printing used to fail in silence: the print window just vanished.
      win?.close();
      reportError(extractErrorMessage(e));
    } finally {
      setPrintingMonth(false);
    }
  };

  const draftCount = (list: Assignment[]) =>
    list.filter((x) => String(x.status) === "draft").length;
  // What the screen knows of a meeting's «ещё не сообщено» marks: their
  // number and the latest edit. The notice line asks the server again when
  // it changes — every edit restarts the wait (21 October 2026).
  const changedKey = (list: Assignment[]) => {
    const marked = list.filter((x) => x.changedSincePublish);
    const last = marked
      .map((x) => String(x.updatedAt ?? ""))
      .sort()
      .pop();
    return `${marked.length}|${last ?? ""}`;
  };
  const publishMeetingNow = async (
    eventType: "midweek" | "weekend",
    weekStartDate: string,
    notify = true,
    emptySeats?: number,
  ) => {
    setPublishingType(eventType);
    try {
      await assignmentsApi.publish({ weekStartDate, eventType, notify, emptySeats });
      await refreshProgramme();
    } catch (e) {
      // The server's own words (or lib/error-text's), on the strip every
      // other failure uses — not the library's «Request failed with status
      // code 400» in window.alert, as it was until 9 October 2026.
      reportError(extractErrorMessage(e));
    } finally {
      setPublishingType(null);
    }
  };
  const hospitalityMutation = useMutation({
    mutationFn: (v: {
      existing: Assignment | null;
      publisherId: string | null;
      weekStartDate: string;
    }) =>
      v.existing
        ? assignmentsApi.update(v.existing.id, {
            publisherId: v.publisherId,
            ...(retro ? { retroactive: true } : {}),
          })
        : assignmentsApi.create({
            weekStartDate: v.weekStartDate,
            eventType: "weekend",
            partKey: "weekend_hospitality",
            partOrder: 99,
            // cyrillic-ok: stored as the programme stores titles; screens name the part by its key
            partTitle: "Гостеприимство",
            publisherId: v.publisherId,
            status: "draft",
            ...(retro ? { retroactive: true } : {}),
          }),
    onSuccess: () => refreshProgramme(),
  });

  const hasMidweek = (grouped.get("midweek")?.length ?? 0) > 0;
  const hasWeekend = (grouped.get("weekend")?.length ?? 0) > 0;
  const isEmpty = assignments.length === 0;
  const canEditEditing =
    editing == null
      ? false
      : editing.eventType === "weekend"
        ? canEditWeekendSchedule
        : editing.eventType === "midweek"
          ? canEditMidweekSchedule
          : editing.eventType === "memorial"
            ? perms.canEditMemorial
            : perms.isAdmin;

  return (
    <ProgrammeRetroContext.Provider value={retro}>
    <AutoAssignedContext.Provider value={autoAssignedIds}>
    <OpenPartContext.Provider value={panelMode ? (editing?.id ?? null) : null}>
      <View style={styles.container}>
        <WeekNavigator
          weekStart={weekStart}
          onChange={setWeekStart}
          onOpenDrawer={() => setDrawerOpen(true)}
        />
        <MeetingMoveSheet
          visible={moveKind !== null}
          onClose={() => setMoveKind(null)}
          rules={rules}
          initialKind={moveKind ?? "midweek"}
          canMove={{
            midweek: perms.canMoveMidweek,
            weekend: perms.canMoveWeekend,
          }}
          todayISO={formatDateISO(new Date())}
          hallAddress={meetingVersion?.address ?? null}
        />
        <WeekDrawer
          visible={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          currentWeekStart={weekStart}
          onPick={(ws, k) => {
            setWeekStart(ws);
            setMeetingFocus({
              kind: k,
              weekISO: formatDateISO(ws),
              n: Date.now(),
            });
          }}
          meetingOf={drawerMeetingOf}
        />
        {panelMode ? null : (
          <AssignmentSheet
            assignment={editing}
            weekStartISO={weekStartISO}
            canEdit={canEditEditing}
            circuitOverseer={circuitOverseer}
            coPicker={coPicker}
            onClose={() => setEditing(null)}
          />
        )}
        <PublishDialog
          open={!!publishPrompt}
          busy={publishingType === publishPrompt?.eventType}
          onPublish={(notify) => {
            if (publishPrompt) {
              void publishMeetingNow(
                publishPrompt.eventType,
                publishPrompt.weekStartDate,
                notify,
                publishPrompt.empty,
              );
            }
            setPublishPrompt(null);
          }}
          onCancel={() => setPublishPrompt(null)}
          empty={publishPrompt?.empty ?? 0}
        />

        <View
          style={styles.workArea}
          onLayout={(e) => setAreaW(Math.round(e.nativeEvent.layout.width))}
        >
        <ScrollView
          style={styles.weekColumn}
          contentContainerStyle={{ paddingBottom: 32 }}
          refreshControl={
            <RefreshControl
              refreshing={assignmentsQuery.isRefetching}
              onRefresh={() => assignmentsQuery.refetch()}
            />
          }
        >
          {assignmentsQuery.error && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>
                {extractErrorMessage(assignmentsQuery.error)}
              </Text>
            </View>
          )}

          {/* The meeting's date, time and address come from the settings, the
              names from the roster: drawn before those arrive, each card got
              its date line a moment later and its title slid up by a line.
              Wait for all three once — later weeks find them in the cache. */}
          {assignmentsQuery.isLoading ||
          meetingSettingsQuery.isPending ||
          publishersQuery.isPending ? (
            <ActivityIndicator size="large" style={{ marginTop: 32 }} />
          ) : assignmentsQuery.isError ? (
            // Without this the week simply looked empty — as if nothing had been
            // scheduled — when in fact the data never arrived.
            <LoadError onRetry={() => assignmentsQuery.refetch()} />
          ) : (
            <View
              style={showingPreviousWeek ? styles.previousWeek : undefined}
              pointerEvents={showingPreviousWeek ? "none" : "auto"}
            >
              <SpecialEventsWeekBanner events={weekEvents} />
              <ProgrammeRetroBar
                // Only a frozen meeting this person may edit at all: the
                // coordinator of the body of elders holds the weekend, the
                // midweek is the life-and-ministry overseer's — offering a
                // fix there would open a week that stays read-only.
                anyFrozen={
                  !!locks &&
                  ((hasMidweek && mayEditMidweek && locks.meetings.midweek.frozen) ||
                    (hasWeekend && mayEditWeekend && locks.meetings.weekend.frozen))
                }
                mayFix={!!locks?.mayFixAfterwards}
                retro={retro}
                onStart={() => void startRetro()}
                onDone={() => setRetroWeek(null)}
              />
              {congressThisWeek && (
                <CongressWeekBanner event={congressThisWeek} />
              )}
              {/* What still stands on a meeting this week will not hold: the
                  meetings themselves are hidden below, so here it is seen
                  and taken off (only by whoever may edit that meeting). */}
              {!showingPreviousWeek && (
                <NotHeldCard key={weekStartISO} week={weekStartISO} />
              )}
              {/* «Проверка недели» (20 November 2026): what asks for a look,
                  above the meetings, for whoever builds the programme. */}
              {!showingPreviousWeek &&
              !congressThisWeek &&
              (mayEditMidweek || mayEditWeekend) &&
              (hasMidweek || hasWeekend) ? (
                <WeekCheck
                  week={weekStartISO}
                  items={[
                    ...(midweekReplacedBy ? [] : (grouped.get("midweek") ?? [])),
                    ...(weekendReplacedBy ? [] : (grouped.get("weekend") ?? [])),
                  ]}
                  missing={{
                    midweek:
                      readinessQuery.data
                        ?.find((w) => w.weekStart === weekStartISO)
                        ?.meetings.find((m) => m.kind === "midweek")?.programme
                        ?.missing ?? [],
                    weekend:
                      readinessQuery.data
                        ?.find((w) => w.weekStart === weekStartISO)
                        ?.meetings.find((m) => m.kind === "weekend")?.programme
                        ?.missing ?? [],
                  }}
                  dates={{ midweek: midweekDateISO, weekend: weekendDateISO }}
                  absent={{ midweek: midweekAbsentIds, weekend: weekendAbsentIds }}
                  numbers={
                    new Map([
                      ...buildPartNumbers(grouped.get("midweek") ?? []),
                      ...buildPartNumbers(grouped.get("weekend") ?? []),
                    ])
                  }
                  publishersById={publishersById}
                  onOpen={setEditing}
                />
              ) : null}
              {arrangeMeetings(twoColumns, EVENT_TYPE_ORDER.map((eventType) => {
                const items = grouped.get(eventType) ?? [];
                if (
                  congressThisWeek &&
                  (eventType === "midweek" || eventType === "weekend")
                ) {
                  return null;
                }
                // BEFORE the emptiness check on purpose: on a Memorial week
                // there are no assignments for the meeting it takes — the
                // workbook has not been imported that far ahead — and the block
                // must still appear. It is the meeting of that week.
                if (
                  rules.memorialTakes === eventType &&
                  rules.memorial &&
                  !congressThisWeek
                ) {
                  return (
                    <MemorialMeetingBlock
                      key="memorial"
                      event={rules.memorial}
                      canEdit={perms.canEditMemorial}
                      hiddenCount={items.length}
                      duties={duties}
                      publishersById={publishersById}
                    />
                  );
                }
                if (items.length === 0) return null;
                const numbers = buildPartNumbers(items);
                const partTimes =
                  eventType === "midweek"
                    // From this week's own start: the version in force THAT
                    // week and an event's changed hour, not today's settings.
                    ? buildMidweekPartTimes(items, rules.timeOf("midweek"))
                    : eventType === "weekend"
                      ? buildWeekendPartTimes(items, rules.timeOf("weekend"))
                      : null;
                if (eventType === "midweek" && midweekReplacedBy) {
                  return (
                    <ReplacedMeetingNotice
                      key="midweek"
                      event={midweekReplacedBy}
                      eventType="midweek"
                      hiddenCount={items.length}
                    />
                  );
                }
                if (eventType === "weekend" && weekendReplacedBy) {
                  return (
                    <ReplacedMeetingNotice
                      key="weekend"
                      event={weekendReplacedBy}
                      eventType="weekend"
                      hiddenCount={items.length}
                    />
                  );
                }
                if (eventType === "midweek") {
                  return (
                    <CollapsibleMeetingBlock
                      key="midweek"
                      initiallyOpen={focusOn("midweek") || layout.meetingsOpen}
                      openSignal={
                        focusOn("midweek") ? meetingFocus?.n : undefined
                      }
                      accent={SECTION_COLORS.meeting.color}
                      icon="calendar-outline"
                      title={getEventTypeLabel("midweek")}
                      meta={meetingDateLabel("midweek")}
                      metaAddress={meetingAddress("midweek")}
                      onPrint={
                        perms.isElder || perms.isAdmin
                          ? () => printMonthMeeting("midweek")
                          : undefined
                      }
                      printBusy={printingMonth}
                      assigned={badgeOf("midweek", items).assigned}
                      total={badgeOf("midweek", items).total}
                      actionLabel={
                        canEditMidweekSchedule && draftCount(items) > 0
                          ? t("schedule.publish.button")
                          : undefined
                      }
                      actionBusy={publishingType === "midweek"}
                      onAction={() =>
                        setPublishPrompt({
                          eventType: "midweek",
                          weekStartDate: items[0].weekStartDate,
                          empty: Math.max(
                            0,
                            badgeOf("midweek", items).total -
                              badgeOf("midweek", items).assigned,
                          ),
                        })
                      }
                      banner={
                        <>
                          {canEditMidweekSchedule ? (
                            <ProgrammeNoticeLine
                              weekStartDate={items[0].weekStartDate}
                              eventType="midweek"
                              changed={changedKey(items)}
                            />
                          ) : null}
                          <MeetingMoveBar
                            rules={rules}
                            kind="midweek"
                            canMove={perms.canMoveMidweek}
                            canMoveAfterwards={perms.canMoveAfterwards}
                            todayISO={formatDateISO(new Date())}
                            onOpen={setMoveKind}
                          />
                        </>
                      }
                    >
                      <ProgrammeLockNote
                        lock={locks?.meetings.midweek}
                        retro={retro}
                      />
                      <AwayNote
                        items={items}
                        absentIds={midweekAbsentIds}
                        publishersById={publishersById}
                      />
                      <View style={styles.conductRow}>
                        <ConductEntry
                          week={items[0].weekStartDate}
                          chairmanPublisherId={
                            items.find((a) => a.partKey === "midweek_chairman")
                              ?.publisherId ?? null
                          }
                        />
                      </View>
                      <MidweekSections
                        canEdit={canEditMidweekSchedule}
                        onEdit={setEditing}
                        onAddChristianLife={() => addChristianLifeMut.mutate()}
                        addingChristianLife={addChristianLifeMut.isPending}
                        items={items}
                        numbers={numbers}
                        times={partTimes}
                        publishersById={publishersById}
                        absentIds={midweekAbsentIds}
                      />
                    </CollapsibleMeetingBlock>
                  );
                }
                if (eventType === "weekend") {
                  const hospitality =
                    items.find((a) => a.partKey === "weekend_hospitality") ??
                    null;
                  const programItems = items.filter(
                    (a) => a.partKey !== "weekend_hospitality",
                  );
                  return (
                    <CollapsibleMeetingBlock
                      key="weekend"
                      initiallyOpen={focusOn("weekend") || layout.meetingsOpen}
                      openSignal={
                        focusOn("weekend") ? meetingFocus?.n : undefined
                      }
                      accent={SECTION_COLORS.meeting.color}
                      icon="calendar-outline"
                      title={getEventTypeLabel("weekend")}
                      meta={meetingDateLabel("weekend")}
                      metaAddress={meetingAddress("weekend")}
                      onPrint={
                        perms.isElder || perms.isAdmin
                          ? () => printMonthMeeting("weekend")
                          : undefined
                      }
                      printBusy={printingMonth}
                      assigned={badgeOf("weekend", programItems).assigned}
                      total={badgeOf("weekend", programItems).total}
                      actionLabel={
                        canEditWeekendSchedule && draftCount(items) > 0
                          ? t("schedule.publish.button")
                          : undefined
                      }
                      actionBusy={publishingType === "weekend"}
                      onAction={() =>
                        setPublishPrompt({
                          eventType: "weekend",
                          weekStartDate: items[0].weekStartDate,
                          empty: Math.max(
                            0,
                            badgeOf("weekend", items).total -
                              badgeOf("weekend", items).assigned,
                          ),
                        })
                      }
                      banner={
                        <>
                          {canEditWeekendSchedule ? (
                            <ProgrammeNoticeLine
                              weekStartDate={items[0].weekStartDate}
                              eventType="weekend"
                              changed={changedKey(items)}
                            />
                          ) : null}
                          <MeetingMoveBar
                            rules={rules}
                            kind="weekend"
                            canMove={perms.canMoveWeekend}
                            canMoveAfterwards={perms.canMoveAfterwards}
                            todayISO={formatDateISO(new Date())}
                            onOpen={setMoveKind}
                          />
                        </>
                      }
                    >
                      <ProgrammeLockNote
                        lock={locks?.meetings.weekend}
                        retro={retro}
                      />
                      <AwayNote
                        items={items}
                        absentIds={weekendAbsentIds}
                        publishersById={publishersById}
                      />
                      <View style={styles.conductRow}>
                        <ConductEntry
                          kind="weekend"
                          week={items[0].weekStartDate}
                          chairmanPublisherId={
                            items.find((a) => a.partKey === "weekend_chairman")
                              ?.publisherId ?? null
                          }
                        />
                      </View>
                      <WeekendSections
                        canEdit={canEditWeekendSchedule}
                        items={programItems}
                        numbers={numbers}
                        times={partTimes}
                        publishersById={publishersById}
                        onEdit={setEditing}
                        absentIds={weekendAbsentIds}
                      />
                      <HospitalityZone
                        hospitality={hospitality}
                        // Not while the first choice is still being
                        // written: a quick second one made a second line
                        // (programme audit, 20 November 2026).
                        canEdit={canEditWeekendSchedule}
                        busy={hospitalityMutation.isPending}
                        publishersById={publishersById}
                        activityById={activityById}
                        weekStartISO={weekStartISO}
                        onChange={(publisherId) =>
                          hospitalityMutation.mutate({
                            existing: hospitality,
                            publisherId,
                            weekStartDate: items[0].weekStartDate,
                          })
                        }
                      />
                    </CollapsibleMeetingBlock>
                  );
                }
                return (
                  <View key={eventType} style={styles.section}>
                    <Text style={styles.sectionTitle}>
                      {getEventTypeLabel(eventType)} ({items.length})
                    </Text>
                    <View style={styles.sectionBody}>
                      {items.map((a) => (
                        <AssignmentRow
                          key={a.id}
                          assignment={a}
                          onEdit={setEditing}
                          canEdit={perms.isAdmin}
                          publisher={
                            a.publisherId
                              ? (publishersById.get(a.publisherId) ?? null)
                              : null
                          }
                          assistant={
                            a.assistantPublisherId
                              ? (publishersById.get(a.assistantPublisherId) ??
                                null)
                              : null
                          }
                          displayNumber={numbers.get(a.id) ?? null}
                        />
                      ))}
                    </View>
                  </View>
                );
              }))}

              {/* Only the two meetings live here (Lionel, 20 November 2026):
                  duties, cleaning and the field service meetings have screens
                  of their own — Собрание → Встречи, Зал Царства, and Служение. */}

              {isEmpty && (
                <Text style={styles.emptyHint}>
                  {t("schedule.noAssignments")}
                </Text>
              )}

              {/* Create buttons — show one per missing event type that has a template */}
              <View style={styles.createButtons}>
                {!hasMidweek && canEditMidweekSchedule && (
                  <CreateButton
                    label={t("schedule.createEmptyMidweek")}
                    primary={isEmpty}
                    onPress={() => createWeekMutation.mutate("midweek")}
                    disabled={createWeekMutation.isPending}
                  />
                )}
                {!hasWeekend && canEditWeekendSchedule && (
                  <CreateButton
                    label={t("schedule.createEmptyWeekend")}
                    primary={isEmpty && !PARTS_BY_EVENT.midweek.length}
                    onPress={() => createWeekMutation.mutate("weekend")}
                    disabled={createWeekMutation.isPending}
                  />
                )}
              </View>

              {createWeekMutation.error && (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>
                    {extractErrorMessage(createWeekMutation.error)}
                  </Text>
                </View>
              )}
            </View>
          )}
        </ScrollView>
        {panelMode && editing ? (
          <View style={[styles.partPanel, { width: PANEL_WIDTH }]}>
            <AssignmentSheet
              panel
              assignment={editing}
              weekStartISO={weekStartISO}
              canEdit={canEditEditing}
              circuitOverseer={circuitOverseer}
              coPicker={coPicker}
              onClose={() => setEditing(null)}
            />
          </View>
        ) : null}
        </View>

      </View>
    </OpenPartContext.Provider>
    </AutoAssignedContext.Provider>
    </ProgrammeRetroContext.Provider>
  );
}


const SUBSECTION_ORDER: Subsection[] = [
  "opening",
  "treasures",
  "apply_yourself",
  "christian_life",
];

/**
 * WHO IS AWAY ON THE MEETING'S DAY, SAID AT THE TOP (programme audit, 20
 * November 2026). A brother away was a small aeroplane by his name, deep in
 * the list, under a green «12/12» — easy to publish past. Now the meeting
 * says it once, under its title: who, and which of his parts.
 */
function AwayNote({
  items,
  absentIds,
  publishersById,
}: {
  items: Assignment[];
  absentIds: Set<string>;
  publishersById: Map<string, Publisher>;
}) {
  const { t } = useTranslation();
  if (absentIds.size === 0) return null;
  const byPerson = new Map<string, string[]>();
  for (const a of items) {
    if (a.status === "cancelled") continue;
    for (const id of [a.publisherId, a.assistantPublisherId]) {
      if (!id || !absentIds.has(id)) continue;
      const label = partDisplay(a.partKey, a.partTitle).label;
      const list = byPerson.get(id) ?? [];
      if (!list.includes(label)) list.push(label);
      byPerson.set(id, list);
    }
  }
  if (byPerson.size === 0) return null;
  return (
    <View style={styles.awayNote} accessibilityRole="alert">
      <Ionicons name="airplane" size={15} color="#b45309" />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.awayNoteTitle}>
          {t("schedule.awayNote.title")}
        </Text>
        {[...byPerson.entries()].map(([id, parts]) => (
          <Text key={id} style={styles.awayNoteLine}>
            {publishersById.get(id)?.displayName ?? "—"}
            {" — "}
            {parts.join(", ")}
          </Text>
        ))}
      </View>
    </View>
  );
}

function MidweekSections({
  times,
  items,
  numbers,
  publishersById,
  onEdit,
  onAddChristianLife,
  addingChristianLife,
  canEdit,
  absentIds,
}: {
  items: Assignment[];
  numbers: Map<string, number | null>;
  times?: Map<string, PartInterval> | null;
  publishersById: Map<string, Publisher>;
  onEdit: (a: Assignment) => void;
  onAddChristianLife?: () => void;
  addingChristianLife?: boolean;
  canEdit: boolean;
  absentIds?: Set<string>;
}) {
  const { t } = useTranslation();

  const bySubsection = new Map<Subsection, Assignment[]>();
  for (const a of items) {
    const sub = resolveSubsection(a.partKey);
    const arr = bySubsection.get(sub) ?? [];
    arr.push(a);
    bySubsection.set(sub, arr);
  }

  return (
    <>
      {SUBSECTION_ORDER.map((sub) => {
        const arr = bySubsection.get(sub) ?? [];
        if (arr.length === 0) return null;
        const meta = SUBSECTIONS[sub];
        return (
          <View
            key={sub}
            style={[styles.weekendCard, { borderLeftColor: meta.color }]}
          >
            <View
              style={[
                styles.weekendCardHead,
                { backgroundColor: meta.colorMuted },
              ]}
            >
              <View style={styles.weekendCardIcon}>
                <Ionicons
                  name={meta.icon as any}
                  size={15}
                  color={meta.color}
                />
              </View>
              <Text style={[styles.weekendCardTitle, { color: meta.color }]}>
                {t(meta.i18nKey)}
              </Text>
              {canEdit && sub === "christian_life" && onAddChristianLife ? (
                <Pressable
                  onPress={onAddChristianLife}
                  disabled={addingChristianLife}
                  hitSlop={8}
                  accessibilityLabel={t("schedule.addChristianLife")}
                >
                  {addingChristianLife ? (
                    <ActivityIndicator size="small" color={meta.color} />
                  ) : (
                    <Ionicons name="add" size={20} color={meta.color} />
                  )}
                </Pressable>
              ) : null}
            </View>
            <View style={styles.weekendCardBody}>
              {arr.map((a) => (
                <AssignmentRow
                  key={a.id}
                  assignment={a}
                  partTime={times?.get(a.id) ?? null}
                  onEdit={onEdit}
                  publisher={
                    a.publisherId
                      ? (publishersById.get(a.publisherId) ?? null)
                      : null
                  }
                  assistant={
                    a.assistantPublisherId
                      ? (publishersById.get(a.assistantPublisherId) ?? null)
                      : null
                  }
                  displayNumber={numbers.get(a.id) ?? null}
                  canEdit={canEdit}
                  absentIds={absentIds}
                  accentTint={meta.color}
                />
              ))}
            </View>
          </View>
        );
      })}
    </>
  );
}

const WEEKEND_SUBSECTION_ORDER: Subsection[] = [
  "opening",
  "public_talk",
  "watchtower",
  "concluding_talk",
  "closing",
];

// Only the two main parts get a colored, labeled section card. The opening
// rows (chairman / song / prayer) and the closing prayer render as plain rows
// without a banner — the weekend program has no "opening"/"closing" headings.
const WEEKEND_BANNER_SUBSECTIONS = new Set<Subsection>([
  "public_talk",
  "watchtower",
  "concluding_talk",
]);

function WeekendSections({
  items,
  numbers,
  times,
  publishersById,
  onEdit,
  canEdit,
  absentIds,
}: {
  items: Assignment[];
  numbers: Map<string, number | null>;
  times?: Map<string, PartInterval> | null;
  publishersById: Map<string, Publisher>;
  onEdit: (a: Assignment) => void;
  canEdit: boolean;
  absentIds?: Set<string>;
}) {
  const { t } = useTranslation();

  const bySubsection = new Map<Subsection, Assignment[]>();
  const concludingOrder = items.find(
    (a) => a.partKey === "co_concluding_talk",
  )?.partOrder;
  for (const a of items) {
    let sub = resolveSubsection(a.partKey);
    // A CO visit adds a second weekend song — the concluding song, sung right
    // before the closing prayer. Group it with the closing prayer (above it),
    // not with the pre-study song in the Watchtower section.
    if (
      a.partKey === "weekend_song" &&
      concludingOrder != null &&
      a.partOrder >= concludingOrder
    ) {
      sub = "closing";
    }
    const arr = bySubsection.get(sub) ?? [];
    arr.push(a);
    bySubsection.set(sub, arr);
  }

  const renderRows = (arr: Assignment[], accentColor?: string, tint?: string) =>
    arr.map((a) => (
      <AssignmentRow
        key={a.id}
        assignment={a}
        partTime={times?.get(a.id) ?? null}
        onEdit={onEdit}
        publisher={
          a.publisherId ? (publishersById.get(a.publisherId) ?? null) : null
        }
        assistant={
          a.assistantPublisherId
            ? (publishersById.get(a.assistantPublisherId) ?? null)
            : null
        }
        displayNumber={numbers.get(a.id) ?? null}
        canEdit={canEdit}
        absentIds={absentIds}
        accentColor={accentColor}
        accentTint={tint}
      />
    ));

  return (
    <>
      {WEEKEND_SUBSECTION_ORDER.map((sub) => {
        const arr = bySubsection.get(sub) ?? [];
        if (arr.length === 0) return null;
        if (!WEEKEND_BANNER_SUBSECTIONS.has(sub)) {
          return (
            <View key={sub} style={[styles.sectionBody, { marginTop: 12 }]}>
              {renderRows(arr)}
            </View>
          );
        }
        const meta = SUBSECTIONS[sub];
        return (
          <View
            key={sub}
            style={[styles.weekendCard, { borderLeftColor: meta.color }]}
          >
            <View
              style={[
                styles.weekendCardHead,
                { backgroundColor: meta.colorMuted },
              ]}
            >
              <View style={styles.weekendCardIcon}>
                <Ionicons
                  name={meta.icon as any}
                  size={15}
                  color={meta.color}
                />
              </View>
              <Text style={[styles.weekendCardTitle, { color: meta.color }]}>
                {t(meta.i18nKey)}
              </Text>
            </View>
            <View style={styles.weekendCardBody}>
              {renderRows(arr, undefined, meta.color)}
            </View>
          </View>
        );
      })}
    </>
  );
}

function CreateButton({
  label,
  primary,
  onPress,
  disabled,
}: {
  label: string;
  primary: boolean;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      style={[
        styles.createButton,
        primary ? styles.createPrimary : styles.createSecondary,
        disabled && { opacity: 0.6 },
      ]}
      onPress={onPress}
      disabled={disabled}
    >
      <Text
        style={[
          styles.createButtonText,
          primary ? styles.createPrimaryText : styles.createSecondaryText,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}


function AssignmentRow({
  assignment,
  publisher,
  assistant,
  accentColor,
  accentTint,
  displayNumber,
  partTime,
  onEdit,
  canEdit,
  absentIds,
}: {
  assignment: Assignment;
  publisher: Publisher | null;
  assistant: Publisher | null;
  accentColor?: string;
  /** Section color used only to tint the number/overline, not a left rail. */
  accentTint?: string;
  displayNumber?: number | null;
  /** Computed time interval (midweek only) shown under the number circle. */
  partTime?: PartInterval | null;
  onEdit: (a: Assignment) => void;
  canEdit: boolean;
  absentIds?: Set<string>;
}) {
  const { t } = useTranslation();
  const { myPublisherId } = useMyPublisher();
  const isAuto = useContext(AutoAssignedContext).has(assignment.id);
  const isOpen = useContext(OpenPartContext) === assignment.id;
  const rowRef = useRef<View>(null);
  useEffect(() => {
    if (!isOpen || Platform.OS !== "web") return;
    // After the columns have folded into one.
    const timer = setTimeout(() => {
      (rowRef.current as unknown as HTMLElement | null)?.scrollIntoView?.({
        block: "center",
      });
    }, 80);
    return () => clearTimeout(timer);
  }, [isOpen]);
  const isMine =
    !!myPublisherId &&
    (assignment.publisherId === myPublisherId ||
      assignment.assistantPublisherId === myPublisherId);
  const glow = useMyGlow(isMine, "meeting");
  const {
    label: rawPartLabel,
    subtitle: rawSubtitle,
    overline,
  } = partDisplay(assignment.partKey, assignment.partTitle);
  const songTitles = useSongsMap();
  const isStudentTalkRow =
    !!getPartDef(assignment.partKey)?.hasAssistant &&
    skillCapabilityFromTitle(assignment.partTitle) === "fs_talk";
  const durationSuffix =
    assignment.partDurationMin != null &&
    ["treasures", "apply_yourself", "christian_life"].includes(
      resolveSubsection(assignment.partKey) as string,
    )
      ? // Non-breaking spaces: «(30 / мин)» broke inside the brackets.
        `\u00a0(${assignment.partDurationMin}\u00a0${t("schedule.minShort")})`
      : "";
  const partLabel =
    (enrichSongRef(rawPartLabel, songTitles) ?? rawPartLabel) + durationSuffix;
  const subtitle = enrichSongRef(rawSubtitle, songTitles);

  // The closing prayer at the weekend: the guest, and behind him the second
  // brother — this line's own (R-87). The week as this screen keeps it.
  const weekRows = useWeekRows(assignment.weekStartDate, assignment.partKey === CLOSING_PRAYER_PART);
  const closing = weekRows ? closingPrayerOf(weekRows) : null;
  const roster = useAllPublishers({ enabled: closing?.who === "ours" });
  const speaker =
    closing?.who === "ours" ? (roster.data?.data.find((p) => p.id === closing.speakerId) ?? null) : null;

  // Resolve who is assigned: local publisher OR invited speaker fallback
  const hasInvitedSpeaker = !publisher && !!assignment.speakerName;

  // Songs (e.g. the middle song) are informational — no assignment, no editing.
  const isSong =
    assignment.partKey === "mid_song" ||
    assignment.partKey === "weekend_song" ||
    assignment.partKey === "weekend_opening_song";
  if (isSong) {
    const hasSongNumber = /\d/.test(assignment.partTitle ?? "");
    return (
      <Pressable
        style={({ pressed }) => [
          styles.row,
          accentColor
            ? { borderLeftWidth: 3, borderLeftColor: accentColor }
            : null,
          pressed && styles.rowPressed,
          isOpen && styles.rowOpen,
        ]}
        ref={rowRef}
        onPress={canEdit ? () => onEdit(assignment) : undefined}
        disabled={!canEdit}
      >
        <View style={styles.badgeCol}>
          <View style={[styles.orderBadge, styles.orderBadgeInfo]}>
            <Ionicons name="musical-notes-outline" size={15} color="#94a3b8" />
          </View>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.partLabel}>{partLabel}</Text>
          {hasSongNumber ? null : (
            <Text style={styles.songHint}>{t("schedule.songHint")}</Text>
          )}
        </View>
        {canEdit ? <Text style={styles.chevron}>›</Text> : null}
      </Pressable>
    );
  }

  const inner = (
    <Pressable
      style={({ pressed }) => [
        styles.row,
        accentColor
          ? { borderLeftWidth: 3, borderLeftColor: accentColor }
          : null,
        pressed && styles.rowPressed,
        isOpen && styles.rowOpen,
      ]}
      ref={rowRef}
      onPress={canEdit ? () => onEdit(assignment) : undefined}
      disabled={!canEdit}
    >
      <View style={styles.badgeCol}>
        {/* A row without a number (chairman, prayer, reader) shows no badge:
            a «·» in a circle on every such row was noise (programme audit,
            20 November 2026). */}
        {displayNumber != null ? (
        <View
          style={[
            styles.orderBadge,
            (accentTint ?? accentColor)
              ? { backgroundColor: (accentTint ?? accentColor) + "1A" }
              : null,
            displayNumber == null && styles.orderBadgeInfo,
          ]}
        >
          <Text
            style={[
              styles.orderText,
              (accentTint ?? accentColor)
                ? { color: accentTint ?? accentColor }
                : null,
            ]}
          >
            {displayNumber}
          </Text>
        </View>
        ) : null}
        {partTime ? (
          <View style={styles.timePill}>
            <Text style={styles.timePillStart}>{partTime.start}</Text>
            <Text style={styles.timePillEnd}>{partTime.end}</Text>
          </View>
        ) : null}
      </View>
      <View style={{ flex: 1 }}>
        {overline ? (
          <Text
            style={[
              styles.overline,
              (accentTint ?? accentColor)
                ? { color: accentTint ?? accentColor }
                : null,
            ]}
          >
            {overline}
          </Text>
        ) : null}
        <View style={styles.partLabelRow}>
          {isMine ? <MyDot /> : null}
          <Text style={styles.partLabel}>{partLabel}</Text>
          {isAuto ? (
            <View style={styles.autoBadge}>
              <Ionicons name="flash" size={10} color="#0369a1" />
              <Text style={styles.autoBadgeText}>
                {t("schedule.autoBadge")}
              </Text>
            </View>
          ) : null}
        </View>
        {subtitle && (
          <Text style={styles.partTitle}>
            {subtitle}
          </Text>
        )}
        {closing && !(closing.who === "guest" && closing.stays === false) ? (
          <View style={styles.pairRow}>
            <View style={[styles.chip, closing.who === "guest" ? styles.chipSpeaker : styles.chipMain]}>
              <Text style={closing.who === "guest" ? styles.chipSpeakerText : styles.chipMainText}>
                {closing.who === "guest" ? closing.guest : (speaker?.displayName ?? "")}
                {closing.who === "guest" && closing.from ? (
                  <Text style={styles.chipSpeakerCong}>{` · ${closing.from}`}</Text>
                ) : null}
              </Text>
            </View>
          </View>
        ) : null}
        {closing?.who === "guest" && closing.stays === null && publisher ? (
          <Text style={styles.songHint}>{t("closingPrayer.ifLeavesLabel")}</Text>
        ) : null}
        {closing?.who === "guest" && closing.stays === true ? (
          <Text style={styles.songHint}>{t("closingPrayer.stays")}</Text>
        ) : null}
        <View style={styles.pairRow}>
          {closing?.who === "ours" ? null : closing && !publisher ? (
            <View style={[styles.chip, styles.chipPick]}>
              <Ionicons name="person-add-outline" size={13} color="#92400e" />
              <Text style={styles.chipPickText}>{t("closingPrayer.pick")}</Text>
            </View>
          ) : publisher ? (
            <View style={[styles.chip, styles.chipMain]}>
              <Ionicons name="person-outline" size={13} color="#0c4a6e" />
              <Text style={styles.chipMainText}>{publisher.displayName}</Text>
              {absentIds?.has(publisher.id) ? (
                <Ionicons
                  name="airplane"
                  size={12}
                  color="#b45309"
                  style={{ marginLeft: 4 }}
                />
              ) : null}
            </View>
          ) : hasInvitedSpeaker ? (
            <>
              <View style={[styles.chip, styles.chipSpeaker]}>
                <Text style={styles.chipSpeakerText}>
                  {assignment.speakerName}
                  {assignment.speakerCongregation ? (
                    <Text style={styles.chipSpeakerCong}>
                      {" · "}
                      {assignment.speakerCongregation}
                    </Text>
                  ) : null}
                </Text>
              </View>
              {/* One record with the coordinator's journal (mockup 14). */}
              {assignment.talkExchangeId ? (
                <View style={[styles.chip, styles.chipJournal]}>
                  <Ionicons name="book-outline" size={12} color="#0369a1" />
                  <Text style={styles.chipJournalText}>{t("guestField.fromJournalShort")}</Text>
                </View>
              ) : null}
            </>
          ) : (
            <View style={[styles.chip, styles.chipEmpty]}>
              <Ionicons name="person-add-outline" size={13} color="#94a3b8" />
              <Text style={styles.chipEmptyText}>
                {t("schedule.unassigned")}
              </Text>
            </View>
          )}
          {assistant && !isStudentTalkRow && (
            <View style={[styles.chip, styles.chipAssistant]}>
              <Ionicons name="people-outline" size={13} color="#475569" />
              <Text style={styles.chipAssistantText}>
                {assistant.displayName}
              </Text>
              {absentIds?.has(assistant.id) ? (
                <Ionicons
                  name="airplane"
                  size={12}
                  color="#b45309"
                  style={{ marginLeft: 4 }}
                />
              ) : null}
            </View>
          )}
        </View>
        {assignment.status === "cancelled" ? (
          <View style={styles.statusDotRow}>
            <View style={[styles.statusDot, styles.statusDotCancelled]} />
            <Text style={[styles.statusDotLabel, styles.statusDotLabelCancel]}>
              {t("assignments.status.cancelled")}
            </Text>
          </View>
        ) : assignment.changedSincePublish ? (
          <View style={styles.statusDotRow}>
            <View style={[styles.statusDot, styles.statusDotChanged]} />
            <Text style={[styles.statusDotLabel, styles.statusDotLabelChanged]}>
              {t("schedule.notice.badge")}
            </Text>
          </View>
        ) : null}
      </View>
      {canEdit ? <Text style={styles.chevron}>›</Text> : null}
    </Pressable>
  );
  if (isMine) {
    return (
      <Animated.View
        style={[
          styles.rowMineGlow,
          {
            backgroundColor: glow.backgroundColor,
            borderColor: glow.borderColor,
          },
        ]}
      >
        {inner}
      </Animated.View>
    );
  }
  return inner;
}

const styles = StyleSheet.create({
  // Variant «В»: the week on the left, the open part on the right.
  workArea: { flex: 1, flexDirection: "row" },
  weekColumn: { flex: 1 },
  partPanel: { alignSelf: "stretch" },
  meetingColumns: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  meetingColumn: { flex: 1, minWidth: 0 },
  rowOpen: { backgroundColor: "#e0f2fe" },
  conductRow: { paddingHorizontal: 14, marginTop: 8 },
  awayNote: {
    flexDirection: "row",
    gap: 8,
    marginHorizontal: 14,
    marginTop: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
  },
  awayNoteTitle: { fontFamily: "Manrope_700Bold", fontSize: 13, color: "#92400e" },
  awayNoteLine: { fontFamily: "Manrope_500Medium", fontSize: 13, color: "#78350f" },
  previousWeek: { opacity: 0.45 },
  movedIcon: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  movedBody: { flex: 1, minWidth: 0 },
  movedTitle: { fontSize: 15.5, fontFamily: "Manrope_700Bold", color: "#0f172a" },
  movedSub: { fontSize: 13, fontFamily: "Manrope_500Medium", color: "#64748b", marginTop: 2 },
  // On phones the two meetings stack instead of sharing the width: side by side
  // each block gets ~166px, which breaks labels and squeezes the selectors.
  // 'stretch' matters: once the direction flips to a column, the row's
  // 'flex-start' would start governing the horizontal axis and each card would
  // shrink to its content and hug the left edge instead of filling the width.
  // Stacked, the column must size to its content: keeping flex:1 would make the
  // two cards share the available height, and the taller one lost its bottom
  // rows and the "add duty" button.
  container: { flex: 1, backgroundColor: "#f1f5f9" },
  overline: {
    fontSize: 11,
    fontFamily: "Manrope_700Bold",
    color: "#7c3aed",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  emptyHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 14,
    color: "#64748b",
    textAlign: "center",
    marginTop: 32,
    marginBottom: 8,
  },
  createButtons: { padding: 16, gap: 8 },
  createButton: {
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: "center",
  },
  createPrimary: { backgroundColor: "#0ea5e9" },
  createSecondary: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#0ea5e9",
  },
  createButtonText: {
    fontSize: 14,
    fontFamily: "Manrope_600SemiBold",
  },
  createPrimaryText: { color: "#fff" },
  createSecondaryText: { color: "#0ea5e9" },

  section: { marginTop: 16 },
  weekendCard: {
    marginTop: 14,
    // Inset from the meeting card's edges on both sides (it touched the
    // left edge and kept a gap on the right).
    marginHorizontal: 12,
    backgroundColor: "#fff",
    borderRadius: 14,
    overflow: "hidden",
    borderLeftWidth: 4,
    borderLeftColor: "#7c3aed",
    borderWidth: 0.5,
    borderColor: "#e2e8f0",
    shadowColor: "#0f172a",
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  weekendCardHead: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 9,
  },
  weekendCardIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  weekendCardTitle: {
    fontSize: 13,
    fontFamily: "Manrope_800ExtraBold",
    letterSpacing: 0.3,
    flex: 1,
  },
  weekendCardBody: {
    paddingBottom: 2,
  },
  subsectionBanner: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  subsectionBannerText: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    flex: 1,
  },
  subsectionBannerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  bannerAddBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  sectionTitle: {
    fontSize: 12,
    fontFamily: "Manrope_600SemiBold",
    color: "#64748b",
    textTransform: "uppercase",
    paddingHorizontal: 20,
    marginBottom: 6,
    letterSpacing: 0.5,
  },
  sectionBody: {
    backgroundColor: "#fff",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "#e2e8f0",
  },
  row: {
    flexDirection: "row",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f7",
    alignItems: "center",
  },
  rowPressed: { backgroundColor: "#f8fafc" },
  badgeCol: {
    width: 56,
    marginRight: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  timePill: {
    marginTop: 3,
    alignSelf: "stretch",
    alignItems: "center",
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 9,
    paddingVertical: 3,
    paddingHorizontal: 4,
  },
  timePillStart: {
    fontSize: 12.5,
    fontFamily: "Manrope_800ExtraBold",
    color: "#475569",
    lineHeight: 15,
  },
  timePillEnd: {
    fontSize: 11,
    fontFamily: "Manrope_600SemiBold",
    color: "#94a3b8",
    lineHeight: 13,
  },
  orderBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "#e0f2fe",
    justifyContent: "center",
    alignItems: "center",
  },
  orderText: {
    color: "#0369a1",
    fontFamily: "Manrope_700Bold",
    fontSize: 13,
  },
  orderBadgeInfo: { backgroundColor: "#f1f5f9" },
  partLabel: {
    fontSize: 15,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
  },
  partLabelRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  autoBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: "#e0f2fe",
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  autoBadgeText: {
    fontSize: 10,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
  },
  rowMineGlow: {
    borderWidth: 1,
    borderRadius: 12,
    marginVertical: 2,
    overflow: "hidden",
  },
  songHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#94a3b8",
    marginTop: 2,
  },
  partTitle: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#475569",
    marginTop: 2,
  },
  pairRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    marginTop: 6,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 14,
  },
  chipMain: { backgroundColor: "#e0f2fe" },
  chipMainText: {
    fontSize: 13,
    color: "#0c4a6e",
    fontFamily: "Manrope_500Medium",
  },
  chipAssistant: { backgroundColor: "#f1f5f9" },
  chipAssistantText: {
    fontSize: 13,
    color: "#475569",
    fontFamily: "Manrope_500Medium",
  },
  chipSpeaker: { backgroundColor: "#ede9fe" },
  chipJournal: { backgroundColor: "#e0f2fe", borderColor: "#bae6fd" },
  chipJournalText: { fontFamily: "Manrope_700Bold", fontSize: 11.5, color: "#0369a1", marginLeft: 4 },
  chipSpeakerText: {
    fontSize: 13,
    color: "#6d28d9",
    fontFamily: "Manrope_500Medium",
  },
  chipSpeakerCong: {
    fontSize: 13,
    color: "#9b7fd4",
    fontFamily: "Manrope_400Regular",
  },
  chipPick: { backgroundColor: "#fffbeb", borderWidth: 1, borderColor: "#fcd34d" },
  chipPickText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: "#92400e" },
  chipEmpty: {
    backgroundColor: "transparent",
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#cbd5e1",
    paddingVertical: 3,
  },
  chipEmptyText: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#94a3b8" },
  statusDotRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 5,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusDotChanged: { backgroundColor: "#d97706" },
  statusDotCancelled: { backgroundColor: "#dc2626" },
  statusDotLabel: {
    fontSize: 11,
    fontFamily: "Manrope_600SemiBold",
  },
  statusDotLabelChanged: { color: "#b45309" },
  statusDotLabelCancel: { color: "#b91c1c" },
  chevron: { fontFamily: "Manrope_400Regular", color: "#cbd5e1", fontSize: 24, marginLeft: 8 },
  errorBox: {
    margin: 16,
    padding: 12,
    backgroundColor: "#fef2f2",
    borderColor: "#fecaca",
    borderWidth: 1,
    borderRadius: 8,
  },
  errorText: { fontFamily: "Manrope_400Regular", color: "#dc2626", fontSize: 14 },
});
