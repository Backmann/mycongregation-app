import { KeyboardScroll } from "../../../components/KeyboardScroll";
import { taskTitle as nameOfTask } from "../../../lib/task-title";
import { HoursCard } from "../../../components/hours/HoursCard";
import { useLogUndo } from "../../../components/hours/useLogUndo";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  AppState,
  Linking,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import i18nGlobal from "../../../lib/i18n";
import { lowerAll, lowerFirst } from "../../../lib/lower-first";
import { capitalizeFirst } from "../../../lib/relative-time";
import {
  AttendanceCard,
  useAttendanceDue,
} from "../../../components/AttendanceCard";
import {
  useReportCollection,
} from "../../../components/ReportCollectionCard";
import {
  BeforeMemberSheet,
  useBeforeMember,
} from "../../../components/reports/BeforeMember";
import { usePermissions } from "../../../lib/permissions";
import { mayKeepEvent } from "../../../lib/event-view";
import { useMayOpen } from "../../../lib/useMayOpen";
import { FieldMeetingBlock, type FieldHelper, type FieldWho } from "../../../components/FieldMeetingBlock";
import {
  EnableNotificationsCard,
  useNotifyNudge,
} from "../../../components/EnableNotificationsCard";
import {
  Absence,
  Assignment,
  MyCoVisitItem,
  Publisher,
  SpecialEvent,
  FieldServiceMeeting,
  absencesApi,
  assignmentsApi,
  auxiliaryPioneersApi,
  coVisitItemsApi,
  fieldServiceApi,
  meApi,
  meetingSettingsApi,
  publishersApi,
  serviceGroupsApi,
  serviceReportsApi,
  specialEventsApi,
  tasksApi,
  congregationSummaryApi,
} from "../../../lib/api";
import { useRestrictedScheduled } from "../../../components/RestrictedScheduledCard";
import { addDays, formatDateISO, startOfWeekMonday } from "../../../lib/dates";
import { addDaysISO, DUE_SOON_DAYS } from "../../../lib/territory-view";
import { useAuth } from "../../../lib/auth";
import { WelcomeCard } from "../../../components/WelcomeCard";
import { useMyPublisher } from "../../../lib/useMyPublisher";
import { KeptNotice } from "../../../components/ConnectionState";
import { earlierPiece } from "../../../lib/offline-keep";
import {
  auxMonthSinceLabel,
  auxPeriodLabel,
} from "../../../lib/aux-pioneer-period";
import { monthLabel } from "../../../lib/month-label";
import { LoadError } from "../../../components/LoadError";
import {
  myPartLine,
  taskMeta,
  taskSubsectionLabel,
  taskTitle,
  taskVisual,
} from "../../../lib/my-tasks";
import {
  AgendaLine,
  DayGroup,
  MeetingAbout,
  MeetingEntry,
  MyPartLine,
  OutgoingTalkEntry,
  TimelineEntry,
  buildTimeline,
  clockPlus,
} from "../../../lib/home-timeline";
import { isWeeklyCleaning, weeklyCleaningWeek, awaySegments, digestHome, entryTime, isCleaned, isOver, isOwnEntry, isPlainMeeting, isSlimDay, isWeekChore, splitHome } from "../../../lib/home-digest";
import { partDisplay } from "../../../lib/part-display";
import { MyGlowRow } from "../../../components/MyGlowRow";
import { WindowsPlanDialog } from "../../../components/WindowsPlan";
import { WeeklyCleaningCard } from "../../../components/home/WeeklyCleaningCard";
import { SECTION_COLORS, SectionKind } from "../../../lib/section-colors";
import { MEETING_INK, MEETING_TILE, MeetingTone } from "../../../lib/palette";
import { inviteesOf } from "../../../lib/invitations";
import { routeLink } from "../../../lib/route-link";
import { FieldNotice } from "../../../components/FieldNotice";
import {
  SUBSECTIONS,
  buildMidweekPartTimes,
  buildPartNumbers,
  buildWeekendPartTimes,
  isNumberedPart,
  resolveSubsection,
  sectionInk,
} from "../../../lib/parts";
import { isCongressEvent } from "../../../lib/week-rules";
import { ConductLiveCard } from "../../../components/ConductEntry";
import { GuestStaysHome } from "../../../components/ClosingPrayer";
import { useCartSignupLine } from "../../../lib/useCartSignup";
import { formatDayRange as cartDayRange } from "../../../lib/date-range";
import { ChairAnnouncementsLine, useAnnouncementsToDecide } from "../../../components/announcements/HomeCard";
import { movedDayLabel, withMoveStandIns } from "../../../lib/field-moves";
import { formatDayList, formatDayRange } from "../../../lib/date-range";
import { groupInSentence } from "../../../lib/group-name";
import { absenceNote } from "../../../lib/absence-note";
import { useMeetingMoves } from "../../../lib/useMeetingMoves";
import { MovedMark } from "../../../components/MovedMark";
import { useNotHeld } from "../../../components/NotHeldCard";
import {
  ChangeMark,
  RemovedCard,
  useAgendaChanges,
  useMarkSeen,
} from "../../../components/ChangeMark";
import { entryAgendaIds, unshownCount } from "../../../lib/home-changes";

/*
 * HOME, REBUILT (26 September) — the screen is the face of the app, so it
 * answers the person's own questions in the order they are asked:
 *
 *   1. who and when — a short greeting with one's own standing;
 *   2. «Ваше ближайшее» — the next thing that is theirs, large, with the one
 *      after it in a line (lib/home-digest.ts picks it);
 *   3. «Нужно сделать» — what only they can do: the report, contacts, tasks,
 *      attendance, the collection; no heading when there is nothing;
 *   4. «Две недели» — the same rows the Programme feed draws: the date large
 *      on the left, what the meeting is about, their own line with a dot;
 *      every row opens its meeting in the Programme;
 *   5. «Скоро» — a convention, a visit, the Memorial beyond the two weeks;
 *   6. «Все мои назначения · ещё N».
 *
 * Gone, each for a reason Lionel agreed to: the row of round buttons (every
 * one of them is one tap away in a tab — «Служение», «Программа»,
 * «Собрание»), the hall's address on every card (it is said only when a
 * meeting is somewhere else), the collapsed «Дальше» (the same list as «Все
 * мои назначения»), and one's own name written twice on a visit.
 */

/**
 * Parts whose stored title is a TOPIC, not what the person does: the card
 * names the role and puts the topic under it.
 */
/** Two columns from this width; the content never grows past MAX_WIDTH. */
const WIDE_CONTENT = 760;
const MAX_WIDTH = 1000;
const NEAR_DAYS = 14;

/**
 * The clock the screen reads. A tablet left open on Home used to keep
 * «Завтра» for yesterday: the day was taken once, at render. It is now read
 * every minute and whenever the app comes back to the front.
 */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const id = setInterval(tick, 60 * 1000);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") tick();
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, []);
  return now;
}

const pad = (n: number) => String(n).padStart(2, "0");

function SkeletonBar({
  width,
  height = 14,
}: {
  width: string;
  height?: number;
}) {
  const pulse = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.75,
          duration: 800,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 800,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View
      style={{
        width: width as never,
        height,
        borderRadius: 7,
        backgroundColor: "#cbd5e1",
        opacity: pulse,
      }}
    />
  );
}

/** Placeholder shaped like the card it stands for — no layout jumps. */
function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <View style={[s.quietCard, { gap: 12 }]}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ gap: 6 }}>
          <SkeletonBar width={i % 2 ? "55%" : "70%"} />
          <SkeletonBar width="38%" height={10} />
        </View>
      ))}
    </View>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Text style={s.sectionLabel} accessibilityRole="header">
      {children}
    </Text>
  );
}

// ---------------------------------------------------------------------------
// 1. The greeting
// ---------------------------------------------------------------------------

function GreetingHeader({ now }: { now: Date }) {
  const { t, i18n } = useTranslation();
  const { myPublisher } = useMyPublisher();
  const currentMonth = `${formatDateISO(now).slice(0, 7)}-01`;
  const { data: auxStatus } = useQuery({
    queryKey: ["aux-pioneers", "mine", currentMonth],
    queryFn: () => auxiliaryPioneersApi.mine(currentMonth),
  });
  const hour = now.getHours();
  const key =
    hour >= 5 && hour < 11
      ? "morning"
      : hour >= 11 && hour < 17
        ? "day"
        : hour >= 17 && hour < 23
          ? "evening"
          : "night";
  const name = myPublisher?.firstName ?? "";
  const dateLine = now.toLocaleDateString(i18n.language, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  // «До отмены» — единственный случай без конца, и только он заслуживает
  // знака бесконечности.
  const endlessAux = !!auxStatus?.current?.untilCancelled;

  // Своё назначение, и только своё: главная — экран про себя. Полным словом:
  // «Пом. собр.» было сокращением там, где места хватает на «Помощник
  // собрания».
  const appointment = myPublisher?.appointment ?? "none";
  const appointmentLabel =
    appointment === "elder"
      ? t("publishers.appointment.elder")
      : appointment === "ministerial_servant"
        ? t("publishers.appointment.ministerial_servant")
        : null;

  // Тип пионерского служения — СОСТОЯНИЕ; подсобное — СРОК.
  const pioneerType = myPublisher?.pioneerType ?? "none";
  const namedPioneer = ["regular", "special", "missionary"].includes(
    pioneerType,
  );
  const nowLabel = namedPioneer
    ? t(`publishers.pioneer.detail.${pioneerType}`)
    : auxStatus?.current
      ? t("auxPioneer.badgeServing", {
          period: auxPeriodLabel(t, i18n.language, auxStatus.current, {
            hideCurrentYear: true,
          }),
        })
      : null;
  const aheadLabel =
    !nowLabel && auxStatus?.upcoming
      ? t("auxPioneer.badgeUpcoming", {
          month: auxMonthSinceLabel(
            i18n.language,
            auxStatus.upcoming.startMonth,
            {
              hideCurrentYear: true,
            },
          ),
        })
      : null;

  return (
    <View style={s.greeting}>
      <Text style={s.greetingText}>
        {t(`home.greeting.${key}`)}
        {name ? `, ${name}` : ""}
      </Text>
      <View style={s.greetingLine}>
        <Text style={s.greetingDate}>{capitalizeFirst(dateLine)}</Text>
        {appointmentLabel ? (
          <View style={[s.badge, s.appointmentBadge]}>
            <Ionicons name="ribbon-outline" size={12} color="#4C4088" />
            <Text style={[s.badgeText, s.appointmentBadgeText]}>
              {appointmentLabel}
            </Text>
          </View>
        ) : null}
        {nowLabel ? (
          <View style={s.badge}>
            <Ionicons
              name={endlessAux ? "infinite" : "leaf-outline"}
              size={12}
              color="#0F6E56"
            />
            <Text style={s.badgeText}>{nowLabel}</Text>
          </View>
        ) : aheadLabel ? (
          <View style={[s.badge, s.badgeAhead]}>
            <Ionicons name="calendar-outline" size={12} color="#3F6C8F" />
            <Text style={[s.badgeText, s.badgeAheadText]}>{aheadLabel}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 3. «Нужно сделать»
// ---------------------------------------------------------------------------

/** One's own report for the month just closed: due, handed in, or nothing. */
function useReportStanding() {
  const { canManageServiceSummary } = usePermissions();
  const { data } = useQuery({
    queryKey: ["reports", "my-standing"],
    queryFn: () => serviceReportsApi.myStanding(),
    staleTime: 5 * 60 * 1000,
  });
  const collection = useReportCollection();
  if (!data || !data.applicable || !data.reportMonth) return null;
  // Кто собирает отчёты, видит карточку сбора — и в ней уже есть он сам.
  // Скрывается ТОЛЬКО зелёное «сдан»; несданный — это дело при любых правах.
  if (data.submitted && canManageServiceSummary && collection) return null;
  return {
    submitted: !!data.submitted,
    reportMonth: data.reportMonth,
    closed: data.closed === true,
  };
}

function usePending() {
  const { data } = useQuery({
    queryKey: ["me", "pending"],
    queryFn: () => meApi.pending(),
    staleTime: 5 * 60 * 1000,
  });
  return data && data.items.length > 0 ? data : null;
}

function Strip({
  icon,
  text,
  sub,
  onPress,
  tone = "due",
  onHide,
  hideLabel,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  sub?: string | null;
  onPress: () => void;
  /** «plain»: something held, not yet pressing — a territory far from its day. */
  tone?: "due" | "done" | "plain";
  /** An offer, not a duty: may be put away. */
  onHide?: () => void;
  hideLabel?: string;
}) {
  const due = tone === "due";
  const plain = tone === "plain";
  return (
    <Pressable
      style={({ pressed }) => [
        s.strip,
        pressed && { backgroundColor: "#f8fafc" },
      ]}
      onPress={onPress}
      accessibilityRole="button"
    >
      <View
        style={[
          s.stripIcon,
          due ? s.stripIconDue : plain ? s.stripIconPlain : s.stripIconDone,
        ]}
      >
        <Ionicons
          name={icon}
          size={19}
          color={due ? "#b45309" : plain ? "#0e7490" : "#16794f"}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.stripText}>{text}</Text>
        {sub ? <Text style={s.stripSub}>{sub}</Text> : null}
      </View>
      {onHide ? (
        <Pressable
          onPress={(e) => {
            e.stopPropagation?.();
            onHide();
          }}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={hideLabel}
        >
          <Ionicons name="close" size={20} color="#64748b" />
        </Pressable>
      ) : due || plain ? (
        <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
      ) : null}
    </Pressable>
  );
}

/**
 * «Сдан» is said as plainly as «не сдан» (an empty place reads as a fault —
 * decided 21 September), but it is not a thing to do: it sits quietly under
 * the greeting, and only the report still due stands among the tasks.
 */
function ReportDone() {
  const { t, i18n } = useTranslation();
  const report = useReportStanding();
  if (!report?.submitted) return null;
  const month = monthLabel(i18n.language, report.reportMonth, {
    hideCurrentYear: true,
  });
  return (
    <Pressable
      onPress={() => router.push("/service-reports")}
      style={({ pressed }) => [s.reportDone, pressed && { opacity: 0.6 }]}
      accessibilityRole="link"
    >
      <Ionicons name="checkmark-circle" size={16} color="#16794f" />
      <Text style={s.reportDoneText}>
        {t("home.report.submitted", { month })}
      </Text>
    </Pressable>
  );
}

/**
 * «Требует внимания» — for those who plan and oversee (28 September, Lionel
 * agreed): the few congregation-wide things only they can move, each one
 * line that opens its screen, and nothing at all when all is well. The
 * figures are the ones «Собрание» already shows under its doors; Home
 * simply puts them in front of the person who has to act.
 *
 *   — meetings of the next weeks whose programme is not ready;
 *   — elders' tasks past their date;
 *   — a talk no longer given that is still promised (coordinator).
 *
 * Unreported months are not repeated here: the collection card below says
 * that already, to whoever collects.
 */
function useAttention() {
  const perms = usePermissions();
  const oversees =
    perms.isElder ||
    perms.isAdmin ||
    perms.canEditMidweekSchedule ||
    perms.canEditWeekendSchedule;
  const summary = useQuery({
    queryKey: ["congregation-summary"],
    queryFn: () => congregationSummaryApi.get(),
    staleTime: 60 * 1000,
    enabled: oversees,
  });
  const restricted = useRestrictedScheduled(perms.canCoordinatePublicTalks);
  if (!oversees) return null;
  const programme = summary.data?.programme;
  const overdue = summary.data?.tasks?.overdue ?? 0;
  const talks = perms.canCoordinatePublicTalks
    ? (restricted.data?.length ?? 0)
    : 0;
  const notReady = programme?.notReady ?? 0;
  if (notReady === 0 && overdue === 0 && talks === 0) return null;
  return {
    notReady,
    weeks: programme?.windowWeeks ?? 4,
    overdue,
    talks,
  };
}

function TodoSection() {
  const { t, i18n } = useTranslation();
  const report = useReportStanding();
  const pending = usePending();
  const collection = useReportCollection();
  const attendance = useAttendanceDue();
  const attention = useAttention();
  const mayOpen = useMayOpen();
  // A device that receives nothing: one line here, last — the things with a
  // date come first — which unfolds into the full explanation (4 October).
  const nudge = useNotifyNudge();
  const perms = usePermissions();
  // Assignments left on a meeting that is not held (8 November 2026): one
  // line for whoever may take them off.
  const notHeldQ = useNotHeld(
    perms.canEditMidweekSchedule || perms.canEditWeekendSchedule || perms.canEditDuties,
  );
  const notHeld = (notHeldQ.data?.meetings ?? []).filter(
    (m) => (m.canParts && m.parts.length > 0) || (m.canDuties && m.duties.length > 0),
  );
  const notHeldCount = notHeld.reduce(
    (n, m) => n + (m.canParts ? m.parts.length : 0) + (m.canDuties ? m.duties.length : 0),
    0,
  );
  const toDecide = useAnnouncementsToDecide();
  // Sign-up for the stand is open and he has not marked a time.
  const signup = useCartSignupLine();
  // Reports before «в нашем собрании с» (R-41): the secretary's decision.
  const beforeMember = useBeforeMember();
  const [beforeMemberOpen, setBeforeMemberOpen] = useState(false);
  const [allDuty, setAllDuty] = useState(false);
  // Not once the secretary has closed the month: the report is refused then,
  // and the Reports screen sends the person to the secretary instead.
  const reportDue = !!report && !report.submitted && !report.closed;
  if (
    !reportDue &&
    !pending &&
    !collection &&
    !attendance &&
    !attention &&
    !nudge.show &&
    notHeldCount === 0 &&
    !toDecide &&
    !signup
  )
    return null;

  // The year when it is not this one (review, 18 November 2026): «вернуть
  // до 2 июля» could not be told from a July long past.
  const dayMonth = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
      day: "numeric",
      month: "long",
      ...(iso.slice(0, 4) !== String(new Date().getFullYear())
        ? { year: "numeric" }
        : {}),
    });

  // What the person's duties in the congregation ask of them, the nearest
  // first; three on the screen, the rest one tap away (9 November 2026), so
  // a busy elder's list does not push his own things off Home.
  const duty: ReactNode[] = [];
  // Announcements to decide — FIRST, so the top three always hold it: the
  // section is still barely used (30 November 2026: no announcement entered
  // since it went live), and a line under «ещё N» would not be seen.
  if (toDecide && mayOpen("/announcements")) {
    duty.push(
      <Strip
        key="announcements"
        icon="megaphone-outline"
        text={t("announcements.home.writerTitle")}
        sub={[
          toDecide.stale ? t("announcements.home.stale", { n: toDecide.stale }) : null,
          toDecide.suggestions
            ? t("announcements.home.suggestions", { n: toDecide.suggestions })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        onPress={() => router.push("/announcements")}
      />,
    );
  }
  if (notHeldCount > 0) {
    const first = notHeld[0];
    duty.push(
      <Strip
        key="not-held"
        icon="calendar-clear-outline"
        text={t("home.todo.notHeld", { count: notHeldCount })}
        onPress={() =>
          router.push(`/schedule/edit?week=${first.weekStartDate}`)
        }
      />,
    );
  }
  // A report that would not count in the S-1 because the card says he came
  // later (R-41): first — the month's figure depends on it.
  if (beforeMember.length > 0) {
    duty.push(
      <Strip
        key="before-member"
        icon="document-text-outline"
        text={
          beforeMember.length === 1
            ? t("reports.beforeMember.strip", { name: beforeMember[0].name })
            : t("reports.beforeMember.stripMany", { count: beforeMember.length })
        }
        sub={t("reports.beforeMember.stripSub")}
        onPress={() => setBeforeMemberOpen(true)}
      />,
    );
  }
  // The month's reports being collected (secretary, coordinator): a line of
  // this card, no longer a card of its own (9 November 2026).
  if (collection && mayOpen("/service-reports/summary")) {
    const month = new Date(`${collection.reportMonth.slice(0, 7)}-01T00:00:00`).toLocaleDateString(
      i18n.language,
      { month: "long" },
    );
    const deadline = dayMonth(collection.deadline.slice(0, 10));
    const allIn = collection.expected > 0 && collection.received >= collection.expected;
    duty.push(
      <Strip
        key="collection"
        icon="clipboard-outline"
        text={capitalizeFirst(t("reports.collection.title", { month }))}
        sub={[
          allIn
            ? t("reports.collection.allIn", { expected: collection.expected })
            : t("reports.collection.progress", {
                received: collection.received,
                expected: collection.expected,
              }),
          lowerFirst(
            allIn
              ? t("reports.collection.canClose")
              : collection.pastDeadline
                ? t("reports.collection.overdue", { date: deadline })
                : t("reports.collection.due", { date: deadline }),
            i18n.language,
          ),
        ].join(" · ")}
        onPress={() =>
          router.push(`/service-reports/summary?from=${encodeURIComponent("/home")}`)
        }
      />,
    );
  }
  if (attention && attention.notReady > 0) {
    duty.push(
      <Strip
        key="programme"
        icon="calendar-outline"
        text={t("home.attention.programme", {
          count: attention.notReady,
          window: t("home.attention.window", { count: attention.weeks }),
        })}
        onPress={() => router.push("/schedule/edit")}
      />,
    );
  }
  if (attention && attention.overdue > 0 && mayOpen("/tasks")) {
    duty.push(
      <Strip
        key="tasks"
        icon="alarm-outline"
        text={t("home.attention.tasksOverdue", { count: attention.overdue })}
        onPress={() => router.push("/tasks")}
      />,
    );
  }
  if (attention && attention.talks > 0 && mayOpen("/publishers/public-talks-retire")) {
    duty.push(
      <Strip
        key="talks"
        icon="close-circle-outline"
        text={t("home.attention.restrictedTalks", { count: attention.talks })}
        onPress={() => router.push("/publishers/public-talks-retire")}
      />,
    );
  }

  // Attendance owed for past meetings: a line here; today's meeting keeps its
  // own card below, with the fields to type the figure in.
  if (
    attendance &&
    !attendance.meeting &&
    !attendance.recorded &&
    attendance.owed > 0 &&
    mayOpen("/service-reports/attendance")
  ) {
    duty.push(
      <Strip
        key="attendance"
        icon="people-outline"
        text={
          attendance.previousYear > 0
            ? t("attendance.backlogWithPrevious", {
                count: attendance.owed,
                previous: attendance.previousYear,
              })
            : t("attendance.backlog", { count: attendance.owed })
        }
        onPress={() =>
          router.push(
            `/service-reports/attendance?from=${encodeURIComponent("/home")}` as never,
          )
        }
      />,
    );
  }

  const personalCount =
    (reportDue ? 1 : 0) + (signup ? 1 : 0) + (pending?.items.length ?? 0) + (pending && pending.more > 0 ? 1 : 0);
  const dutyShown = allDuty ? duty : duty.slice(0, DUTY_SHOWN);
  const dutyRest = duty.length - dutyShown.length;

  return (
    <View style={s.section}>
      <BeforeMemberSheet
        visible={beforeMemberOpen}
        onClose={() => setBeforeMemberOpen(false)}
        cards={beforeMember}
      />
      <SectionLabel>{t("home.todo.title")}</SectionLabel>
      {personalCount + duty.length > 0 ? (
      <View style={s.todoCard}>
      {personalCount > 0 && duty.length > 0 ? (
        <Text style={s.todoGroup}>{t("home.todo.yours")}</Text>
      ) : null}
      {reportDue && report ? (
        <Strip
          icon="document-text-outline"
          text={t("home.todo.report", {
            month: monthLabel(i18n.language, report.reportMonth, {
              hideCurrentYear: true,
            }),
          })}
          onPress={() =>
            router.push(
              `/service-reports/new?reportMonth=${report.reportMonth}` as never,
            )
          }
        />
      ) : null}
      {signup ? (
        <Strip
          icon="people-outline"
          tone="plain"
          text={t("witnessing.home.open", {
            week: cartDayRange(
              signup.weekStartDate,
              addDaysISO(signup.weekStartDate, 6),
              i18n.language,
              { month: "short", year: "never" },
            ),
          })}
          sub={signup.signupUntil ? t("witnessing.home.until", { date: dayMonth(signup.signupUntil) }) : null}
          onPress={() => router.push(`/cart/witnessing?week=${signup.weekStartDate}&at=${Date.now()}`)}
          onHide={signup.hide}
          hideLabel={t("witnessing.home.hide")}
        />
      ) : null}
      {pending?.items.map((item) => {
        // A territory he holds (11 November 2026): one line the whole time,
        // amber in the last two weeks and after its day.
        if (item.kind === "territory") {
          const soon =
            item.overdue ||
            (!!item.dueOn &&
              item.dueOn <= addDaysISO(formatDateISO(new Date()), DUE_SOON_DAYS));
          return (
            <Strip
              key={`territory-${item.id}`}
              icon="map-outline"
              tone={soon ? "due" : "plain"}
              text={
                item.dueOn
                  ? t(
                      item.overdue
                        ? "home.pending.territoryOverdue"
                        : "home.pending.territory",
                      {
                        number: item.title ?? "",
                        date: dayMonth(item.dueOn),
                      },
                    )
                  : t("home.pending.territoryNoDate", { number: item.title ?? "" })
              }
              onPress={() => router.push("/cart/my-territories")}
            />
          );
        }
        // The group's weekly cleaning without a day — for its leaders, from
        // a week before (cleaning R-03, 5 December 2026).
        if (item.kind === "cleaning_day") {
          return (
            <Strip
              key={`cleaning-day-${item.id}`}
              icon="calendar-clear-outline"
              tone={item.overdue ? "due" : "plain"}
              text={t("home.pending.cleaningDay", {
                range: dayMonth(item.dueOn ?? ""),
              })}
              onPress={() =>
                router.push(
                  `/publishers/cleaning-week?week=${item.id ?? ""}` as never,
                )
              }
            />
          );
        }
        // No general cleaning before the Memorial / in a year (R-13).
        if (item.kind === "cleaning_general_missing") {
          return (
            <Strip
              key="cleaning-general-missing"
              icon="sparkles-outline"
              text={
                item.dueOn
                  ? t("home.pending.generalMissing", { date: dayMonth(item.dueOn) })
                  : t("home.pending.generalMissingYear")
              }
              onPress={() =>
                router.push(
                  (mayOpen("/special-events/new") &&
                  mayKeepEvent(perms, "general_cleaning")
                    ? "/special-events/new?kind=general_cleaning"
                    : "/special-events") as never,
                )
              }
            />
          );
        }
        // Empty cleaning weeks soon — for the coordinator (R-05).
        if (item.kind === "cleaning_gaps") {
          return (
            <Strip
              key="cleaning-gaps"
              icon="sparkles-outline"
              tone={item.overdue ? "due" : "plain"}
              text={t("home.pending.cleaningGaps", {
                count: Number(item.title ?? 0),
              })}
              onPress={() => router.push("/publishers/cleaning")}
            />
          );
        }
        // «Не посещать» addresses up for review (12 November 2026).
        if (item.kind === "territory_review") {
          return (
            <Strip
              key="territory-review"
              icon="hand-left-outline"
              tone={item.overdue ? "due" : "plain"}
              text={t("home.pending.territoryReview", { count: Number(item.title ?? 0) })}
              onPress={() => router.push("/cart/territories")}
            />
          );
        }
        // An application waiting for this brother's answer (29 October 2026).
        if (item.kind === "aux_application") {
          return (
            <Strip
              key={`aux-${item.id}`}
              icon="ribbon-outline"
              text={t("home.pending.auxApplication", { name: item.title ?? "" })}
              onPress={() =>
                router.push(`/cart/aux-application/${item.id}`)
              }
            />
          );
        }
        const isTask = item.kind === "task";
        const label = isTask
          ? item.dueOn
            ? t(
                item.overdue
                  ? "home.pending.taskOverdue"
                  : "home.pending.taskDue",
                {
                  title: nameOfTask(
                    {
                      title: item.title,
                      kind: item.taskKind,
                      kindPeriod: item.taskPeriod,
                    },
                    t,
                    i18n.language,
                  ),
                  date: dayMonth(item.dueOn),
                },
              )
            : nameOfTask(
                {
                  title: item.title,
                  kind: item.taskKind,
                  kindPeriod: item.taskPeriod,
                },
                t,
                i18n.language,
              )
          : t("home.pending.contacts");
        return (
          <Strip
            key={item.id ?? item.kind}
            icon={isTask ? "checkbox-outline" : "call-outline"}
            text={label}
            onPress={() =>
              router.push(
                (isTask ? "/profile/my-tasks" : "/profile/contacts") as never,
              )
            }
          />
        );
      })}
      {pending && pending.more > 0 ? (
        <Strip
          icon="ellipsis-horizontal"
          text={t("home.pending.more", { count: pending.more })}
          onPress={() => router.push("/profile/my-tasks")}
        />
      ) : null}
      {dutyShown.length ? (
        <>
          {personalCount > 0 ? (
            <Text style={s.todoGroup}>{t("home.todo.byDuty")}</Text>
          ) : null}
          {dutyShown}
          {dutyRest > 0 ? (
            <Strip
              icon="ellipsis-horizontal"
              text={t("home.todo.moreDuty", { count: dutyRest })}
              onPress={() => setAllDuty(true)}
            />
          ) : null}
        </>
      ) : null}
      </View>
      ) : null}
      <AttendanceCard inlineBacklog />
      <EnableNotificationsCard nudge={nudge} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Shared bits of rows
// ---------------------------------------------------------------------------

/** Which meeting a row is: the programme feed's colours (lib/palette.ts). */
const KIND_COLOR: Record<string, string> = MEETING_INK;

/** Section hue for one's own row, by what it is. */
function ownKind(en: TimelineEntry): SectionKind {
  if (en.type === "meeting")
    return en.kind === "field_service" ? "field_service" : "meeting";
  if (en.type === "task") {
    const k = en.task.item.kind;
    return k === "cleaning"
      ? "cleaning"
      : k === "cart" || k === "field_service"
        ? "field_service"
        : "meeting";
  }
  if (en.type === "co_visit")
    return en.item.kind === "field_service" ? "field_service" : "meeting";
  return "meeting";
}

/** Where a row leads: its meeting in the Programme, or its own page. */
function openEntry(en: TimelineEntry) {
  if (en.type === "meeting") {
    if (en.replacedBy && !en.memorial) {
      router.push(`/special-events/${en.replacedBy.id}`);
      return;
    }
    if (!en.weekStartISO) return;
    const meeting = en.memorial
      ? "memorial"
      : en.special
        ? "special"
        : en.kind === "field_service"
        ? "field"
        : en.kind;
    router.push({
      pathname: "/schedule",
      params:
        meeting === "field"
          ? { week: en.weekStartISO, meeting, day: en.dateISO }
          : { week: en.weekStartISO, meeting },
    } as never);
    return;
  }
  if (en.type === "event" || en.type === "visit") {
    router.push(`/special-events/${en.event.id}`);
  }
}

function canOpen(en: TimelineEntry): boolean {
  if (en.type === "meeting") return !!en.weekStartISO || !!en.replacedBy;
  return en.type === "event" || en.type === "visit";
}

function Chip({
  text,
  tone,
  mine,
}: {
  text: string;
  tone: "green" | "teal" | "blue";
  mine?: boolean;
}) {
  const palette = mine
    ? { bg: "#ffedd5", fg: "#9a3412" }
    : tone === "green"
      ? { bg: "#f0fdf4", fg: "#15803d" }
      : tone === "teal"
        ? { bg: "#ecfeff", fg: "#0e7490" }
        : { bg: "#eff6ff", fg: "#1d4ed8" };
  return (
    <View style={[s.chip, { backgroundColor: palette.bg }]}>
      {mine ? <View style={[s.dot, { backgroundColor: "#f97316" }]} /> : null}
      <Text style={[s.chipText, { color: palette.fg }]}>{text}</Text>
    </View>
  );
}

/** A part line in its pieces: the part, «помощник», and the pair. */
function partText(p: MyPartLine, t: TFunction): string {
  const label = p.label ?? p.title;
  return p.asAssistant ? `${label} — ${t("home.meeting.asAssistant")}` : label;
}

function whenLabel(
  dateISO: string,
  time: string | null,
  locale: string,
): string {
  const day = capitalizeFirst(
    new Date(`${dateISO}T00:00:00`).toLocaleDateString(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      // Another year is said (review, 18 November 2026).
      ...(dateISO.slice(0, 4) !== String(new Date().getFullYear())
        ? { year: "numeric" }
        : {}),
    }),
  );
  return time ? `${day} · ${time}` : day;
}

/** «сегодня», «через 2 часа», «завтра», «через 4 дня». */
function relativeLabel(
  dateISO: string,
  time: string | null,
  now: Date,
  todayISO: string,
  t: TFunction,
): string {
  const days = Math.round(
    (new Date(`${dateISO}T00:00:00`).getTime() -
      new Date(`${todayISO}T00:00:00`).getTime()) /
      86400000,
  );
  if (days === 0) {
    if (time && /^\d{1,2}:\d{2}/.test(time)) {
      const [h, m] = time.split(":").map(Number);
      const mins = h * 60 + m - (now.getHours() * 60 + now.getMinutes());
      if (mins <= 0) return t("home.next.nowOn");
      if (mins < 60) return t("home.next.inMinutes", { count: mins });
      return t("home.next.inHours", { count: Math.floor(mins / 60) });
    }
    return t("home.next.today");
  }
  if (days === 1) return t("home.next.tomorrow");
  return t("home.next.inDays", { count: days });
}

/**
 * The theme of a talk elsewhere — or null when the server had none and sent
 * the hall's name in its place, which the stop already says.
 */
function talkTheme(r: OutgoingTalkEntry["task"], t: TFunction): string | null {
  const x = taskTitle(r.item, t);
  return x && x !== r.item.congregationName ? x : null;
}

/** An address kept over two lines, said on one (22 October 2026). */
function oneLine(text: string): string {
  return text
    .split(/\s*\n\s*/)
    .filter(Boolean)
    .join(", ");
}

/**
 * «✓ Отъезд отмечен» (Lionel, 22 October 2026): the trip is known, there is
 * nobody to tell — in place of the amber «сообщите», which a talk elsewhere
 * used to raise against itself.
 */
function TripNoted() {
  const { t } = useTranslation();
  return (
    <View style={s.tripNoted}>
      <Ionicons name="checkmark" size={15} color="#15803d" />
      <Text style={s.tripNotedText}>{t("home.next.tripNoted")}</Text>
    </View>
  );
}

function absenceRange(a: Absence, locale: string): string {
  // The year only when it is not this one: «25 октября», not «… 2026 г.».
  return formatDayRange(a.startDate, a.endDate, locale);
}

function coVisitKindLabel(kind: string, t: TFunction): string {
  switch (kind) {
    case "accommodation":
      return t("coVisit.accTitle");
    case "field_service":
      return t("coVisit.fieldServiceTitle");
    case "lunch":
      return t("coVisit.lunchesTitle");
    case "lunch_box":
      return t("coVisit.lunchBoxTitle");
    case "pastoral":
      return t("coVisit.pastoralTitle");
    case "pioneers":
      return t("coVisit.pioneersTitle");
    default:
      return t("coVisit.eldersTitle");
  }
}

function coVisitWithLabel(it: MyCoVisitItem, t: TFunction): string | null {
  if (it.kind === "accommodation") return t("coVisit.accMine");
  if (it.kind !== "field_service" || !it.serviceWith) return null;
  return it.serviceWith === "wife"
    ? t("coVisit.mineWithWife")
    : it.serviceWith === "joint"
      ? t("coVisit.mineJoint")
      : t("coVisit.mineWithCo");
}

function coVisitPlace(it: MyCoVisitItem): string {
  return it.placeKind === "cart_location"
    ? (it.cartLocationName ?? "")
    : (it.placeText ?? "");
}

/**
 * The name of a field-service meeting, as the month page and the Programme
 * name it (variant A, 14 October 2026): the visit with its group, a group's
 * own («ваша группа …» for the reader's), the combined one, by groups. The
 * group used to ride in the address line and the title said «Встреча по
 * группам» for a group's own meeting too.
 */
function fieldTitle(en: MeetingEntry, myGroupName: string | null, t: TFunction): string {
  if (en.serviceOverseerVisit)
    return en.groupName ? t("feed.fieldVisit", { group: groupInSentence(en.groupName) }) : t("feed.fieldVisitTitle");
  if (en.groupName)
    return en.groupName === myGroupName
      ? t("home.list.yourGroup", { name: groupInSentence(en.groupName) })
      : t("feed.fieldGroup", { group: groupInSentence(en.groupName) });
  if (en.isGeneral) return t("feed.fieldGeneral");
  return t("feed.fieldOpen");
}

/**
 * Who goes: the conductor (yours, in green), and on a visit the overseer and
 * his assistant. No conductor is said only where the week is known and the
 * meeting is not one each group holds on its own.
 */
function fieldPeople(
  en: MeetingEntry,
  myName: string | null,
  t: TFunction,
): { who: FieldWho; helpers: FieldHelper[] } {
  const who: FieldWho = en.conductorName
    ? en.myRole === "conduct"
      ? { kind: "mine" }
      : { kind: "name", name: en.conductorName }
    : en.unassignedConductor && en.weekStartISO
      ? { kind: "empty" }
      : null;
  const helpers: FieldHelper[] = [];
  if (en.visitPeople?.overseer)
    helpers.push({
      label: t("fieldService.overseer"),
      name: en.visitPeople.overseer,
      mine: en.myRole === "overseer" || en.visitPeople.overseer === myName,
    });
  if (en.visitPeople?.assistant)
    helpers.push({
      label: t("fieldService.overseerAssistant"),
      name: en.visitPeople.assistant,
      mine: en.myRole === "assistant" || en.visitPeople.assistant === myName,
    });
  return { who, helpers };
}

// ---------------------------------------------------------------------------
// 2. «Ваше ближайшее»
// ---------------------------------------------------------------------------

/** Same key as the calendar screen, so both read one answer. */
const CALENDAR_FEED_KEY = ["calendar-feed"] as const;
/** A calendar that has fetched within this long is taken as working. */
const CALENDAR_FRESH_MS = 2 * 24 * 3600 * 1000;

/**
 * Is the person's calendar following the app (9 November 2026)? «on» when a
 * calendar fetched the feed within two days, «off» when none is connected,
 * null while unknown or when a connected calendar has gone quiet — Home then
 * says nothing rather than something untrue.
 */
function useCalendarState(): "on" | "off" | null {
  const q = useQuery({
    queryKey: CALENDAR_FEED_KEY,
    queryFn: () => meApi.calendarFeed(),
    staleTime: 10 * 60 * 1000,
  });
  if (!q.data) return null;
  if (!q.data.connected) return "off";
  const at = q.data.lastFetchedAt ? Date.parse(q.data.lastFetchedAt) : NaN;
  return Number.isFinite(at) && Date.now() - at < CALENDAR_FRESH_MS ? "on" : null;
}

function CalendarLine() {
  const { t } = useTranslation();
  const state = useCalendarState();
  if (state === "on") {
    return (
      <View style={s.calLine} testID="home-calendar-on">
        <Ionicons name="checkmark" size={16} color="#166534" />
        <Text style={s.calOn}>{t("home.next.inCalendar")}</Text>
      </View>
    );
  }
  if (state === "off") {
    return (
      <Pressable
        onPress={() => router.push("/profile/calendar")}
        style={({ pressed }) => [s.calLine, s.calOffBtn, pressed && { opacity: 0.6 }]}
        accessibilityRole="link"
        hitSlop={4}
        testID="home-calendar-off"
      >
        <Ionicons name="calendar-outline" size={16} color="#0e7490" />
        <Text style={s.calOff}>{t("home.next.addToCalendar")}</Text>
      </Pressable>
    );
  }
  return null;
}

function NextCard({
  entry,
  following,
  awayDuring,
  isFar,
  now,
  todayISO,
  myGroupName,
  myName,
  onWindows,
}: {
  entry: TimelineEntry;
  following: TimelineEntry | null;
  awayDuring: Absence | null;
  isFar: boolean;
  now: Date;
  todayISO: string;
  myGroupName: string | null;
  myName: string | null;
  onWindows: (w: number[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const loc = i18n.language;

  // Nothing of one's own in the two weeks: a quiet card that still says
  // when the next thing is, and leads to the full list.
  if (isFar) {
    return (
      <View style={s.section}>
        <SectionLabel>{t("home.next.title")}</SectionLabel>
        <Pressable
          style={({ pressed }) => [s.quietCard, pressed && { opacity: 0.7 }]}
          onPress={() => router.push("/home/my-assignments")}
          accessibilityRole="link"
        >
          <Text style={s.quietTitle}>{t("home.next.nothingNear")}</Text>
          <Text style={s.quietSub}>
            {t("home.next.following", {
              when: shortDay(entry.dateISO, loc),
              what: shortWhat(entry, t),
            })}
          </Text>
          <ChangeMark ids={entryAgendaIds(entry)} />
        </Pressable>
      </View>
    );
  }

  const kind = ownKind(entry);
  const time = entryTime(entry);
  // A day of several talks names its hours at each stop, not in the head.
  const headTime =
    entry.type === "outgoing_talk" && entry.talks.length > 1 ? null : time;
  const tone = SECTION_COLORS[kind].color;
  const body = (
    <NextBody
      entry={entry}
      myGroupName={myGroupName}
      myName={myName}
      onWindows={onWindows}
    />
  );
  const pressable = canOpen(entry);

  return (
    <View style={s.section}>
      <SectionLabel>{t("home.next.title")}</SectionLabel>
      <Pressable
        onPress={pressable ? () => openEntry(entry) : undefined}
        disabled={!pressable}
        accessibilityRole={pressable ? "button" : undefined}
        style={({ pressed }) => pressed && { opacity: 0.85 }}
      >
        {/* White, with the kind of assignment as a strip on the left and
            a soft band for when (9 November 2026, Home variant Б). */}
        <View style={[s.nextWhite, { borderLeftColor: tone }]}>
          <View style={[s.nextBand, { backgroundColor: SECTION_COLORS[kind].soft }]}>
            <Text style={[s.nextWhen, { color: darker(kind) }]}>
              {whenLabel(entry.dateISO, headTime, loc)}
            </Text>
            <Text
              style={[s.nextRel, { color: darker(kind) }]}
              numberOfLines={1}
            >
              {relativeLabel(entry.dateISO, time, now, todayISO, t)}
            </Text>
          </View>
          <View style={s.nextInner}>
            {body}
            <ChangeMark ids={entryAgendaIds(entry)} style={{ marginTop: -4 }} />
            {awayDuring ? (
              <View style={s.awayNote}>
                <Ionicons name="warning-outline" size={17} color="#b45309" />
                <Text style={s.awayText}>
                  {awayText(awayDuring, t, loc)}
                </Text>
              </View>
            ) : null}
            <CalendarLine />
          </View>
        </View>
      </Pressable>
      {following ? (
        <Text style={s.followingLine}>
          {t("home.next.following", {
            when: shortDay(following.dateISO, loc),
            what: shortWhat(following, t),
          })}
        </Text>
      ) : null}
    </View>
  );
}

function darker(kind: SectionKind): string {
  return kind === "field_service"
    ? "#15803d"
    : kind === "cleaning"
      ? "#0369a1"
      : kind === "duty"
        ? "#b91c1c"
        : "#c2410c";
}

function shortDay(dateISO: string, loc: string): string {
  return new Date(`${dateISO}T00:00:00`).toLocaleDateString(loc, {
    weekday: "long",
    day: "numeric",
    month: "long",
    // Another year is said (review, 18 November 2026).
    ...(dateISO.slice(0, 4) !== String(new Date().getFullYear())
      ? { year: "numeric" }
      : {}),
  });
}

/** One short phrase for «Следующее — …»: the first own line of the row. */
function shortWhat(en: TimelineEntry, t: TFunction): string {
  const lower = (x: string) => lowerFirst(x, i18nGlobal.language);
  if (en.type === "meeting") {
    const p = en.myParts[0];
    // A talk is named by its title, and a title keeps its capital letter.
    if (p?.partKey === "treasures_talk")
      return t("home.next.talkNamed", { title: p.label ?? p.title });
    if (p) return lower(partText(p, t));
    if (en.weeklyCleaning)
      return lower(t("home.timeline.cleaningAfterMeeting"));
    return lower(
      t(`home.eventTypes.${en.kind === "field_service" ? "midweek" : en.kind}`),
    );
  }
  if (en.type === "task") return lower(taskTitle(en.task.item, t));
  if (en.type === "outgoing_talk")
    return lower(
      en.talks.length > 1
        ? t("home.timeline.outgoingTalks", { count: en.talks.length })
        : t("home.timeline.outgoingTalk"),
    );
  if (en.type === "co_visit") return lower(coVisitKindLabel(en.item.kind, t));
  return "";
}

function NextBody({
  entry,
  myGroupName,
  myName,
  onWindows,
}: {
  entry: TimelineEntry;
  myGroupName: string | null;
  myName: string | null;
  onWindows: (w: number[]) => void;
}) {
  const { t, i18n } = useTranslation();
  if (entry.type === "meeting" && entry.kind !== "field_service") {
    const kindName = entry.memorial
      ? t("home.eventTypes.memorial")
      : entry.special
        ? t("home.eventTypes.special")
        : [
          t(`home.eventTypes.${entry.kind}`),
          entry.occasion?.type
            ? lowerAll(
                t(`specialEvents.types.${entry.occasion.type}`, entry.occasion.type),
                i18n.language,
              )
            : entry.specialTalk
              ? lowerAll(t("specialEvents.types.special_talk"), i18n.language)
              : null,
          entry.meetingChanged ? t("specialEvents.meeting.withChanges") : null,
        ]
          .filter(Boolean)
          .join(" · ");
    const lines = [...entry.myParts];
    // Each part at its minute, as the sheet has it (28 September) — only
    // when the meeting has an hour and the programme gives the minutes.
    const timed =
      !!clockPlus(entry.time, 0) && lines.some((p) => p.offsetMin != null);
    // What the meeting is about — unless that is his own part already said.
    const ownTitles = new Set(
      lines.flatMap((p) => [p.label ?? p.title, p.topic ?? ""]),
    );
    const aboutTitle = entry.memorial ? entry.memorial.title : entry.title;
    const about = [
      aboutTitle && !ownTitles.has(aboutTitle) ? aboutTitle : null,
      entry.speaker,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <>
        <View style={{ gap: 10 }}>
          {/* The same anatomy as his lines in the list (variant A, 19
              November 2026): bar, name, his hour on the right, what it is
              or with whom under it. */}
          {lines.map((p, i) => {
            const at =
              timed && p.offsetMin != null ? clockPlus(entry.time, p.offsetMin) : null;
            const detail = [
              p.isDuty ? t("home.mine.duty") : null,
              p.asAssistant ? t("home.mine.helper") : null,
              p.partnerName && !p.isDuty ? t("home.next.pair", { name: p.partnerName }) : null,
              p.topic ? `«${p.topic}»` : null,
              p.note ?? null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <View key={i} style={{ gap: 6 }}>
                <View style={s.mineRow}>
                  <View
                    style={[
                      s.mineBar,
                      { backgroundColor: p.isDuty ? SECTION_COLORS.duty.color : SECTION_COLORS.meeting.color },
                    ]}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={s.mineHead}>
                      <Text style={s.nextMineName}>{p.label ?? p.title}</Text>
                      {at ? <Text style={s.mineTime}>{at}</Text> : null}
                    </View>
                    {detail ? <Text style={s.mineSub}>{detail}</Text> : null}
                  </View>
                </View>
                {/* Home says the part as a fact — with whom; agreeing on
                    preparing lives in «Мои назначения» (Lionel, 19
                    November 2026). */}
              </View>
            );
          })}
          {entry.weeklyCleaning ? (
            <View style={s.mineRow}>
              <View style={[s.mineBar, { backgroundColor: SECTION_COLORS.cleaning.color }]} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.nextMineName}>{t("home.mine.cleaning")}</Text>
                <Text style={s.mineSub}>{t("home.mine.yourGroup")}</Text>
              </View>
            </View>
          ) : null}
          {!entry.atHall && entry.address ? (
            <Text style={s.nextPlace}>{entry.address}</Text>
          ) : entry.placeLater ? (
            <Text style={s.nextPlace}>{t("home.placeLater")}</Text>
          ) : null}
          {entry.timeLater ? (
            <Text style={s.nextPlace}>{t("home.timeLater")}</Text>
          ) : null}
          {entry.movedFrom ? (
            <MovedMark mode="from" dateISO={entry.movedFrom} time={entry.movedFromTime} />
          ) : null}
          {/* The chairman's announcements, in the meeting they are read at
              (30 November 2026) — not a card above it. */}
          <ChairAnnouncementsLine kind={entry.kind} dateISO={entry.dateISO} />
        </View>
        <View style={s.nextFoot}>
          <View style={{ flex: 1, gap: 1 }}>
            <Text
              style={[
                s.nextFootKind,
                {
                  color: entry.memorial
                    ? KIND_COLOR.memorial
                    : entry.special
                      ? KIND_COLOR.event
                      : KIND_COLOR[entry.kind],
                },
              ]}
            >
              {kindName}
            </Text>
            {about ? (
              <Text style={s.nextFootAbout}>
                {about}
              </Text>
            ) : null}
          </View>
          <Text style={s.nextFootLink}>{t("home.next.programme")} ›</Text>
        </View>
      </>
    );
  }
  if (entry.type === "meeting") {
    // Field service.
    const title =
      entry.myRole === "conduct"
        ? t("home.next.fieldConduct")
        : entry.myRole === "overseer"
          ? t("home.feed.youVisitAsOverseer")
          : entry.myRole === "assistant"
            ? t("home.feed.youVisitAsAssistant")
            : fieldTitle(entry, myGroupName, t);
    const people = fieldPeople(entry, myName, t);
    return (
      <View style={{ gap: 6 }}>
        <Text style={s.nextMain}>{title}</Text>
        {/* Yours: the title says what you do; this line, which meeting. */}
        {entry.myRole ? (
          <Text style={s.nextSecond}>{fieldTitle(entry, myGroupName, t)}</Text>
        ) : null}
        <FieldMeetingBlock
          timeLayout="none"
          who={entry.myRole === "conduct" ? null : people.who}
          helpers={people.helpers}
          notice={entry.notice}
          movedFrom={entry.movedFrom ? movedDayLabel(entry.movedFrom, i18n.language) : null}
          topic={entry.topic}
          place={entry.address}
          sourceUrl={entry.sourceUrl}
          big
        />
      </View>
    );
  }
  // His day at the pioneer school on the card: the school and all his days
  // over it, the duties, the hall (19 November 2026).
  if (entry.type === "task" && entry.task.item.kind === "pioneer_school") {
    const it = entry.task.item;
    const days = entry.schoolDays ?? [entry.dateISO];
    return (
      <View style={{ gap: 6 }}>
        <Text style={s.nextOverline}>
          {[
            it.label || t("home.pioneerSchool.title"),
            days.length > 1
              ? t("home.pioneerSchool.yourDays", {
                  days: formatDayList(days, i18n.language),
                })
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <Text style={s.nextMain}>{taskTitle(it, t)}</Text>
        {it.location ? <Text style={s.nextPlace}>{hallPlace(it.location)}</Text> : null}
      </View>
    );
  }
  if (entry.type === "task") {
    const it = entry.task.item;
    const windows =
      it.kind === "cleaning" && it.windows?.length ? it.windows : null;
    return (
      <View style={{ gap: 6 }}>
        {it.kind !== "cleaning" && taskSubsectionLabel(it, t) ? (
          <Text style={s.nextOverline}>{taskSubsectionLabel(it, t)}</Text>
        ) : null}
        <Text style={s.nextMain}>{taskTitle(it, t)}</Text>
        {/* The card's head already says when; for a cleaning the line
            says who, and whether the day is still to be chosen. */}
        <Text style={s.nextPlace}>
          {it.kind === "cleaning"
            ? capitalizeFirst(
                (it.label === "general"
                  ? t("home.cleaning.wholeCongregation")
                  : t("home.cleaning.yourGroup")) +
                  (it.label === "thorough" && !it.thoroughPlannedAt
                    ? ` · ${t("home.cleaning.dayNotSet")}`
                    : ""),
              )
            : taskMeta(entry.task, t, i18n.language)}
        </Text>
        {windows ? (
          <Pressable
            onPress={() => onWindows(windows)}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text style={s.link}>
              {t("home.cleaning.windows", { list: windows.join(", ") })} ·{" "}
              {t("home.next.onPlan")} ›
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  if (entry.type === "outgoing_talk") {
    const it = entry.task.item;
    if (entry.talks.length > 1) {
      // Variant A (22 October 2026): one card for the day, the theme once
      // when it is one, each hall a stop at its hour with its own way there.
      const titles = entry.talks.map((r) => talkTheme(r, t));
      const oneTitle = !!titles[0] && titles.every((x) => x === titles[0]);
      return (
        <View style={{ gap: 10 }}>
          <View style={{ gap: 4 }}>
            <Text style={[s.nextOverline, { color: KIND_COLOR.weekend }]}>
              {t("home.timeline.outgoingTalks", { count: entry.talks.length })}
            </Text>
            {oneTitle ? <Text style={s.nextMain}>{titles[0]}</Text> : null}
          </View>
          <View>
            {entry.talks.map((r, i) => {
              const last = i === entry.talks.length - 1;
              return (
                <View key={`${r.item.time}-${i}`} style={s.stopRow}>
                  <View style={s.stopTimeCol}>
                    <Text style={s.stopTime}>{r.item.time ?? "—"}</Text>
                    {last ? null : <View style={s.stopLine} />}
                  </View>
                  <View style={[s.stopBody, !last && { paddingBottom: 14 }]}>
                    {oneTitle ? null : <Text style={s.stopTitle}>{titles[i]}</Text>}
                    {r.item.congregationName ? (
                      <Text style={s.stopTitle}>{r.item.congregationName}</Text>
                    ) : null}
                    {r.item.location ? (
                      <Text style={s.nextPlace}>{oneLine(r.item.location)}</Text>
                    ) : null}
                    {r.item.mapUrl ? (
                      <Pressable
                        onPress={() => Linking.openURL(r.item.mapUrl as string).catch(() => {})}
                        hitSlop={8}
                      >
                        <Text style={[s.link, { marginTop: 4 }]}>{t("home.timeline.openMap")} ›</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
          {entry.absence ? <TripNoted /> : null}
        </View>
      );
    }
    const where = [it.congregationName, it.location ? oneLine(it.location) : null]
      .filter(Boolean)
      .join(" · ");
    return (
      <View style={{ gap: 6 }}>
        <Text style={[s.nextOverline, { color: KIND_COLOR.weekend }]}>
          {t("home.timeline.outgoingTalk")}
        </Text>
        <Text style={s.nextMain}>{taskTitle(it, t)}</Text>
        {where ? <Text style={s.nextPlace}>{where}</Text> : null}
        {it.mapUrl ? (
          <Pressable
            onPress={() => Linking.openURL(it.mapUrl as string).catch(() => {})}
            hitSlop={8}
          >
            <Text style={s.link}>{t("home.timeline.openMap")} ›</Text>
          </Pressable>
        ) : null}
        {entry.absence ? <TripNoted /> : null}
      </View>
    );
  }
  if (entry.type === "co_visit") {
    const it = entry.item;
    const wl = coVisitWithLabel(it, t);
    const place = coVisitPlace(it);
    return (
      <View style={{ gap: 6 }}>
        <Text style={s.nextMain}>{coVisitKindLabel(it.kind, t)}</Text>
        {wl ? <Text style={s.nextSecond}>{wl}</Text> : null}
        {place ? <Text style={s.nextPlace}>{place}</Text> : null}
        {it.note ? <Text style={s.topic}>{it.note}</Text> : null}
      </View>
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. «Две недели»
// ---------------------------------------------------------------------------

function MineLine({ text }: { text: string }) {
  return (
    <View style={s.mineLine}>
      <View style={[s.dot, { backgroundColor: "#f97316" }]} />
      <Text style={s.mineText}>{text}</Text>
    </View>
  );
}

/**
 * What of a meeting is the person's own, on Home (18 November 2026): one
 * block, each line under words that say whose it is — «ВЫ · 19:14»,
 * «ВЫ — ПОМОЩНИК», «ВЫ · вся встреча», «ВАША ГРУППА · после встречи» —
 * then the part's name, its topic or what the workbook says, and with whom.
 * Colour and a programme number alone did not say it: «2.» in orange under a
 * talk's theme read as anything but «this is yours».
 */
function MineBlock({
  entry,
  title,
}: {
  entry: Extract<TimelineEntry, { type: "meeting" }>;
  title: string | null;
}) {
  const { t } = useTranslation();
  const lines = entry.myParts;
  if (!lines.length && !entry.weeklyCleaning) return null;
  // One anatomy for everything of his own (variant A, 19 November 2026): a
  // bar in the colour of what it is, the name, his hour on the right, and
  // under it in grey what it is or with whom — no capital labels.
  return (
    <View style={s.mineBlock}>
      {lines.map((p, i) => {
        const at =
          !p.isDuty && p.offsetMin != null ? clockPlus(entry.time, p.offsetMin) : null;
        const name = p.label ?? p.title;
        // The theme of his own public talk is the row's title already.
        const topic = p.topic && p.topic !== title ? `«${p.topic}»` : null;
        const detail = [
          p.isDuty ? t("home.mine.duty") : null,
          p.asAssistant ? t("home.mine.helper") : null,
          p.partnerName && !p.isDuty ? t("home.next.pair", { name: p.partnerName }) : null,
          topic,
          p.note ?? null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <View key={`p${i}`} style={s.mineRow}>
            <View
              style={[
                s.mineBar,
                { backgroundColor: p.isDuty ? SECTION_COLORS.duty.color : SECTION_COLORS.meeting.color },
              ]}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={s.mineHead}>
                <Text style={s.mineName}>{name}</Text>
                {at ? <Text style={s.mineTime}>{at}</Text> : null}
              </View>
              {detail ? <Text style={s.mineSub}>{detail}</Text> : null}
            </View>
          </View>
        );
      })}
      {entry.weeklyCleaning ? (
        <View style={s.mineRow}>
          <View style={[s.mineBar, { backgroundColor: SECTION_COLORS.cleaning.color }]} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.mineName}>{t("home.mine.cleaning")}</Text>
            <Text style={s.mineSub}>{t("home.mine.yourGroup")}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The announcement under a meeting: its numbered parts, the person's own lit
 * where it stands instead of being said again below (27 September).
 */
function AgendaList({
  lines,
  named = false,
}: {
  lines: AgendaLine[];
  /** Only the person's own lines: each says which part it is. */
  named?: boolean;
}) {
  const { t } = useTranslation();
  const { fontScale } = useWindowDimensions();
  if (!lines.length) return null;
  // The column of numbers is as wide as its widest number needs. It was a
  // flat 18, measured for «9.»: «10.» in bold is 17.5 wide in Chrome and a
  // hair more in Safari, so on an iPad the dot fell to a line of its own
  // (3 October). It is fixed all the same — one width for the whole list —
  // or a long line would squeeze its number and the texts would not start
  // under one another. Larger system type widens it in step.
  const twoDigits = lines.some((l) => (l.n ?? 0) >= 10);
  const numWidth = Math.ceil((twoDigits ? 25 : 18) * Math.max(1, fontScale));
  return (
    <View style={s.agenda}>
      {lines.map((l) => (
        <Fragment key={l.partKey}>
          {l.opensSection ? (
            <Text
              style={[
                s.agendaSection,
                { color: sectionInk(SUBSECTIONS[l.opensSection]) },
              ]}
            >
              {t(SUBSECTIONS[l.opensSection].i18nKey).toUpperCase()}
            </Text>
          ) : null}
          <View style={s.agendaLine}>
            {l.n !== null ? (
              <Text
                style={[
                  s.agendaNum,
                  { width: numWidth },
                  l.mine && s.agendaMine,
                ]}
                numberOfLines={1}
                ellipsizeMode="clip"
              >{`${l.n}.`}</Text>
            ) : null}
            {/* In full, however long (Lionel, 5 October): two lines cut a
                part's name in the middle of a word — «…приносить жер». */}
            <Text style={[s.agendaText, l.mine && s.agendaMine]}>
              {named && l.label ? `${l.label} — ${l.text}` : l.text}
            </Text>
          </View>
        </Fragment>
      ))}
    </View>
  );
}

/**
 * The cleaning after a meeting, said in the colour and with the mark of
 * cleaning — not in the orange of a part. Two different jobs, the cleaning
 * after the meetings and the weekly one, read alike before (27 September).
 */
function CleaningLine({ text }: { text: string }) {
  return (
    <View style={s.mineLine}>
      <Ionicons
        name="sparkles-outline"
        size={13}
        color={SECTION_COLORS.cleaning.color}
      />
      <Text style={s.cleaningText}>{text}</Text>
    </View>
  );
}

function EntryBody({
  en,
  nextKey,
  todayISO,
  myGroupName,
  myName,
  onWindows,
  compact = false,
}: {
  en: TimelineEntry;
  nextKey: string | null;
  todayISO: string;
  myGroupName: string | null;
  myName: string | null;
  onWindows: (w: number[]) => void;
  /**
   * «Встречи собрания» (9 November 2026, Lionel's choice «в»): a meeting
   * shows what it is about and the person's own lines in full; the rest of
   * its programme is one tap away in «Программа».
   */
  compact?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const loc = i18n.language;
  const isNext = en.key === nextKey;
  const tomorrow = formatDateISO(addDays(new Date(`${todayISO}T00:00:00`), 1));
  const dayWord =
    en.dateISO === todayISO
      ? t("home.timeline.today").toLowerCase()
      : en.dateISO === tomorrow
        ? t("home.timeline.tomorrow").toLowerCase()
        : null;
  // The colour of a meeting is its date tile's; the line above the title is
  // grey, the hour stands on the right in one column (variant A).
  const overline = (kindName: string, _color: string, time: string | null) => (
    <View style={s.rowKindLine}>
      <Text style={s.rowKindNeutral}>
        {[kindName, dayWord].filter(Boolean).join(" · ")}
      </Text>
      {time ? <Text style={s.rowKindTime}>{time}</Text> : null}
    </View>
  );

  // The old day of a meeting moved for this week: its kind and hour crossed
  // out, and where it went (5 November 2026).
  if (en.type === "meeting" && en.kind !== "field_service" && en.movedTo) {
    return (
      <>
        <Text style={[s.rowKind, s.rowKindStruck, { color: "#475569" }]}>
          {[
            t(en.kind === "midweek" ? "feed.kindMidweek" : "feed.kindWeekend"),
            en.time || null,
            dayWord,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <MovedMark mode="to" dateISO={en.movedTo} time={en.movedToTime} compact />
      </>
    );
  }
  if (en.type === "meeting" && en.replacedBy && !en.memorial) {
    const e = en.replacedBy;
    return (
      <>
        {overline(
          e.type
            ? t(`specialEvents.types.${e.type}`, e.type)
            : t("feed.kindSpecial"),
          KIND_COLOR.event,
          e.time ?? null,
        )}
        <Text style={s.rowTitle}>{e.title}</Text>
        {e.address ? <Text style={s.rowSub}>{e.address}</Text> : null}
      </>
    );
  }
  if (en.type === "meeting" && en.kind !== "field_service") {
    const agenda = en.agenda ?? [];
    const shownKeys = new Set([
      ...agenda.filter((l) => l.mine).map((l) => l.partKey),
      ...(en.titleIsMine && en.titlePartKey ? [en.titlePartKey] : []),
      ...(en.speakerIsMine ? ["public_talk_speaker"] : []),
    ]);
    // What of his is not already lit above, in one line. Nothing at all for
    // the row the card on top is about: the card says it in full.
    const mine = isNext
      ? null
      : en.myParts
          .filter((p) => !p.partKey || !shownKeys.has(p.partKey))
          .map((p) => partText(p, t))
          .join(" · ");
    const occasion = en.occasion
      ? en.occasion.type
        ? t(`specialEvents.types.${en.occasion.type}`, en.occasion.type)
        : t("feed.kindSpecial")
      : en.specialTalk
        ? t("specialEvents.types.special_talk")
        : null;
    // «Представитель филиала · с изменениями»: the hour and place shown are
    // already the changed ones; the words say what else is different.
    const occasionLine =
      occasion && en.meetingChanged
        ? `${occasion} · ${t("specialEvents.meeting.withChanges")}`
        : occasion;
    // A weekday whose programme is loaded has no title of its own: its
    // first talk is part 1 of the list below (28 September), and the kind
    // and hour are already said above. Without a programme the kind stands
    // in, so the row is never only an overline.
    // Compact (Home, 18 November 2026): a weekday is titled by what it is —
    // «Встреча в будний день» — never by its first talk, which read as the
    // evening's name or as his own part. A weekend keeps its public talk.
    // What is his stands only in the block below, under words that say so.
    const title = en.memorial
      ? en.memorial.title
      : en.special
        ? t("specialMeeting.title")
        : (en.title ??
        en.occasion?.title ??
        (compact || !agenda.length ? t(`home.eventTypes.${en.kind}`) : null));
    const shownAgenda = compact ? [] : agenda;
    const lower = (x: string | null) => (x ? lowerFirst(x, loc) : x);
    return (
      <>
        <View style={s.rowKindLine}>
          <Text style={s.rowKindNeutral}>
            {[
              en.memorial
                ? t("home.eventTypes.memorial")
                : en.special
                  ? t("specialMeeting.kindLabel")
                  : t(
                      en.kind === "midweek"
                        ? "feed.kindMidweek"
                        : "feed.kindWeekend",
                    ),
              dayWord,
            ]
              .filter(Boolean)
              .join(" · ")}
            {occasion ? (
              <Text style={s.rowOccasion}>{` · ${lower(occasionLine)}`}</Text>
            ) : null}
          </Text>
          {en.time ? (
            <Text style={s.rowKindTime}>{en.time}</Text>
          ) : en.timeLater ? (
            <Text style={s.rowKindTime}>{t("home.timeLater")}</Text>
          ) : null}
        </View>
        {title ? (
          <Text style={[s.rowTitle, !compact && en.titleIsMine && s.titleMine]}>
            {title}
          </Text>
        ) : null}
        {en.speaker ? (
          <Text style={[s.rowSub, !compact && en.speakerIsMine && s.titleMine]}>
            {en.speaker}
          </Text>
        ) : null}
        {/* The event's own title, only when it says something the programme
            does not. */}
        {en.occasion &&
        en.title &&
        en.occasion.title !== en.title &&
        // Not when it only repeats the kind already said above.
        en.occasion.title !== occasion ? (
          <Text style={s.rowSub}>{en.occasion.title}</Text>
        ) : null}
        {/* What else the occasion changes — said in the row it concerns,
            in the strip every notice wears (10 November 2026: «Важно» is
            no longer a block of its own). */}
        <FieldNotice text={en.meetingChangeNote} />
        {en.movedFrom ? (
          <MovedMark mode="from" dateISO={en.movedFrom} time={en.movedFromTime} compact />
        ) : null}
        {!en.atHall && en.address ? (
          <Text style={s.rowSub}>{en.address}</Text>
        ) : en.placeLater ? (
          <Text style={s.rowSub}>{t("home.placeLater")}</Text>
        ) : null}
        <AgendaList lines={shownAgenda} />
        {compact && !isNext ? (
          <MineBlock entry={en} title={title} />
        ) : null}
        {!compact && mine ? <MineLine text={mine} /> : null}
        {/* The chairman's announcements in their meeting's row — unless the
            meeting is «Ваше ближайшее», whose card says it already. */}
        {!isNext ? <ChairAnnouncementsLine kind={en.kind} dateISO={en.dateISO} /> : null}
        {compact && isNext ? (
          <Text style={s.upNext}>{t("home.list.upNext")}</Text>
        ) : null}
        {!compact && en.weeklyCleaning && !isNext ? (
          <CleaningLine text={t("home.timeline.cleaningAfterMeeting")} />
        ) : null}
        {/* A part of his on a day he is away (22 October 2026). The top card
            says it for the next thing; the row says it for every other. */}
        {en.awayConflict && !isNext ? (
          <View style={[s.awayNote, { marginTop: 8 }]}>
            <Ionicons name="warning-outline" size={17} color="#b45309" />
            <Text style={s.awayText}>
              {awayText(en.awayConflict, t, loc)}
            </Text>
          </View>
        ) : null}
      </>
    );
  }
  if (en.type === "meeting") {
    const people = fieldPeople(en, myName, t);
    return (
      <>
        {overline(
          t("home.slim.field"),
          KIND_COLOR.field_service,
          en.time || null,
        )}
        <FieldMeetingBlock
          timeLayout="none"
          title={fieldTitle(en, myGroupName, t)}
          who={people.who}
          helpers={people.helpers}
          notice={en.notice}
          cancelled={!!en.cancelled}
          cancelReason={en.cancelReason}
          movedTo={en.movedTo ? movedDayLabel(en.movedTo, i18n.language) : null}
          movedFrom={en.movedFrom ? movedDayLabel(en.movedFrom, i18n.language) : null}
          topic={en.topic}
          place={en.address}
          sourceUrl={en.sourceUrl}
          note={
            en.fieldNote?.kind === "onlyFor"
              ? t("feed.fieldOnlyFor", { group: groupInSentence(en.fieldNote.groupName) })
              : // He goes to another group's visit that day: this meeting is
                // shown whole, with the hour of his visit beside it, and he
                // sees for himself whether the two clash (10 November 2026).
                en.fieldNote?.kind === "awayOnVisit"
                ? en.fieldNote.visitTime
                  ? t("home.list.awayOnVisitAt", {
                      group: groupInSentence(en.fieldNote.groupName),
                      time: en.fieldNote.visitTime,
                    })
                  : t("feed.fieldAwayOnVisit", { group: groupInSentence(en.fieldNote.groupName) })
                : null
          }
        />
        {en.folded ? (
          <Text style={s.rowQuiet}>{t("home.list.groupOnVisit")}</Text>
        ) : null}
        {/* He leads it on a day he is away — at the school he is invited
            to, or on a trip of his own (19 November 2026). */}
        {en.awayConflict && !isNext ? (
          <View style={[s.awayNote, { marginTop: 8 }]}>
            <Ionicons name="warning-outline" size={17} color="#b45309" />
            <Text style={s.awayText}>{awayText(en.awayConflict, t, loc)}</Text>
          </View>
        ) : null}
      </>
    );
  }
  if (en.type === "task" && en.task.item.kind === "cleaning") {
    // Named by its kind: «Уборка после встреч», «Еженедельная уборка» —
    // two different jobs that used to read almost the same.
    const it = en.task.item;
    const v = taskVisual(it);
    const windows =
      it.label === "thorough" && it.windows?.length ? it.windows : null;
    return (
      <>
        <KindLine
          text={[
            t("home.list.kindCleaning"),
            // A chore for the whole week says the week, not the Monday it is
            // filed under (review, 18 November 2026).
            isWeekChore(en) && it.weekStartDate
              ? t("home.list.weekOf", {
                  range: formatDayRange(
                    it.weekStartDate,
                    formatDateISO(addDays(new Date(`${it.weekStartDate}T00:00:00`), 6)),
                    i18n.language,
                    { year: "auto" },
                  ),
                })
              : null,
            isWeekChore(en) ? null : dayWord,
          ]
            .filter(Boolean)
            .join(" · ")}
          time={isWeekChore(en) ? null : entryTime(en)}
        />
        <Text style={s.rowTitle}>{taskTitle(it, t)}</Text>
        <Text style={s.rowSub}>
          {capitalizeFirst(
            it.label === "general"
              ? t("home.cleaning.wholeCongregation")
              : t("home.cleaning.yourGroup"),
          )}
          {it.label === "thorough" && !it.thoroughPlannedAt
            ? ` · ${t("home.cleaning.dayNotSet")}`
            : ""}
        </Text>
        {windows ? (
          <Pressable
            onPress={() => onWindows(windows)}
            hitSlop={6}
            accessibilityRole="button"
          >
            <Text style={s.link}>
              {t("home.cleaning.windows", { list: windows.join(", ") })} ·{" "}
              {t("home.next.onPlan")} ›
            </Text>
          </Pressable>
        ) : null}
      </>
    );
  }
  // A day at the pioneer school (19 November 2026): his first day there in
  // full — the school, his days, his duties, the hall; his other days in one
  // line with that day's duties. Each day keeps its own row and change mark.
  if (en.type === "task" && en.task.item.kind === "pioneer_school") {
    const it = en.task.item;
    const days = en.schoolDays ?? [en.dateISO];
    if (en.schoolFirst === false) {
      return (
        <View style={s.slimLine}>
          <Text style={s.slimName}>
            {`${t("home.pioneerSchool.short")} · ${taskTitle(it, t)}`}
          </Text>
          {entryTime(en) ? <Text style={s.slimTime}>{entryTime(en)}</Text> : null}
        </View>
      );
    }
    const consecutive = days.every(
      (d, i) =>
        i === 0 ||
        formatDateISO(addDays(new Date(`${days[i - 1]}T00:00:00`), 1)) === d,
    );
    const daysText =
      days.length < 2
        ? null
        : t("home.pioneerSchool.yourDays", {
            days: consecutive
              ? formatDayRange(days[0], days[days.length - 1], i18n.language)
              : formatDayList(days, i18n.language),
          });
    return (
      <>
        <KindLine
          text={[it.label || t("home.pioneerSchool.title"), daysText, days.length < 2 ? dayWord : null]
            .filter(Boolean)
            .join(" · ")}
          time={entryTime(en)}
        />
        <Text style={s.rowTitle}>{taskTitle(it, t)}</Text>
        {it.location ? <Text style={s.rowSub}>{hallPlace(it.location)}</Text> : null}
      </>
    );
  }
  if (en.type === "task") {
    const it = en.task.item;
    const v = taskVisual(it);
    return (
      <>
        <KindLine
          text={[
            taskSubsectionLabel(it, t) ??
              // A cart shift said what it is: the row's title is only the place.
              (it.kind === "cart"
                ? capitalizeFirst(t("home.kinds.cart"))
                : it.kind === "field_service"
                  ? t("home.slim.field")
                  : null),
            dayWord,
          ]
            .filter(Boolean)
            .join(" · ")}
          time={entryTime(en)}
        />
        <Text style={s.rowTitle}>{taskTitle(it, t)}</Text>
        {/* A visit to another group: what else the congregation has that
            day, each with its hour (10 November 2026). */}
        {en.alsoThatDay?.length ? (
          <View style={s.alsoDay}>
            <Text style={s.alsoDayHead}>{t("home.list.alsoThatDay")}</Text>
            {en.alsoThatDay.map((x) => (
              <Text key={`${x.time}|${x.audience}|${x.groupName}`} style={s.rowSub}>
                <Text style={s.alsoDayTime}>{x.time}</Text>
                {"  "}
                {(x.audience === "general"
                  ? t("feed.fieldGeneral")
                  : x.audience === "group"
                    ? t("feed.fieldGroup", { group: groupInSentence(x.groupName) })
                    : t("feed.fieldOpen")) + (x.own ? ` ${t("feed.fieldYours")}` : "")}
              </Text>
            ))}
          </View>
        ) : null}
        {/* His assignment on a day of the school he is invited to (19
            November 2026): a fact, said on the row. */}
        {en.awayConflict && !isNext ? (
          <View style={[s.awayNote, { marginTop: 8 }]}>
            <Ionicons name="warning-outline" size={17} color="#b45309" />
            <Text style={s.awayText}>{awayText(en.awayConflict, t, loc)}</Text>
          </View>
        ) : null}
      </>
    );
  }
  if (en.type === "outgoing_talk") {
    const it = en.task.item;
    if (en.talks.length > 1) {
      // A day of talks elsewhere: one row, the theme once when it is one,
      // each hall at its hour (22 October 2026).
      const titles = en.talks.map((r) => talkTheme(r, t));
      const oneTitle = !!titles[0] && titles.every((x) => x === titles[0]);
      return (
        <>
          {overline(
            t("home.timeline.outgoingTalks", { count: en.talks.length }),
            KIND_COLOR.weekend,
            null,
          )}
          {oneTitle ? <Text style={s.rowTitle}>{titles[0]}</Text> : null}
          {en.talks.map((r, i) => (
            <Text key={`${r.item.time}-${i}`} style={s.rowSub}>
              <Text style={[s.rowSub, { fontFamily: "Manrope_700Bold", color: KIND_COLOR.weekend }]}>
                {r.item.time ?? "—"}
              </Text>
              {"  "}
              {[r.item.congregationName, oneTitle ? null : titles[i]].filter(Boolean).join(" — ")}
            </Text>
          ))}
          {en.absence ? <TripNoted /> : null}
        </>
      );
    }
    return (
      <>
        {overline(
          t("home.timeline.outgoingTalk"),
          KIND_COLOR.weekend,
          it.time ?? null,
        )}
        <Text style={s.rowTitle}>{taskTitle(it, t)}</Text>
        {it.congregationName ? (
          <Text style={s.rowSub}>{it.congregationName}</Text>
        ) : null}
        {en.absence ? <TripNoted /> : null}
      </>
    );
  }
  if (en.type === "co_visit") {
    const it = en.item;
    return (
      <>
        {/* What it is stands as the title, the visit over it: a row with
            only «Ланч-бокс» in grey had no title at all (19 November 2026). */}
        {overline(t("coVisit.mineTitle"), "#0e7490", it.startTime ?? null)}
        <Text style={s.rowTitle}>{coVisitKindLabel(it.kind, t)}</Text>
        {coVisitWithLabel(it, t) ? (
          <Text style={s.rowSub}>{coVisitWithLabel(it, t)}</Text>
        ) : null}
        {coVisitPlace(it) ? (
          <Text style={s.rowSub}>{coVisitPlace(it)}</Text>
        ) : null}
        {/* The instruction for it, as the lunch row of «Мои назначения»
            said it — that row is no longer drawn twice (19 November 2026). */}
        {it.note ? <Text style={s.rowSub}>{it.note}</Text> : null}
      </>
    );
  }
  if (en.type === "absence") {
    return (
      <View style={s.absence}>
        <Ionicons name="airplane-outline" size={15} color="#94a3b8" />
        <Text style={s.absenceText}>
          {t("home.timeline.away")} · {absenceRange(en.absence, loc)}
          {absenceNote(en.absence, t) ? ` · ${absenceNote(en.absence, t)}` : ""}
        </Text>
      </View>
    );
  }
  if (en.type === "visit") {
    const e = en.event;
    const congress = isCongressEvent(e);
    return (
      <View style={[s.banner, congress && s.bannerCongress]}>
        <Ionicons
          name={congress ? "megaphone" : "briefcase"}
          size={17}
          color={congress ? "#b45309" : "#0e7490"}
        />
        <View style={{ flex: 1 }}>
          <Text style={[s.bannerTitle, congress && { color: "#92400e" }]}>
            {congress ? e.title : t("coVisit.mineTitle")}
          </Text>
          <Text style={[s.bannerSub, congress && { color: "#b45309" }]}>
            {eventRange(e, loc)}
          </Text>
        </View>
      </View>
    );
  }
  if (en.type === "elders_meeting") {
    return (
      <>
        {overline(t("agenda.homeRow"), "#534AB7", en.time)}
        {en.place ? <Text style={s.rowSub}>{en.place}</Text> : null}
      </>
    );
  }
  // An event. One that runs for days says until when — «сегодня» on a
  // month-long campaign read as if it happened today only.
  const e = en.event;
  const multiDay = !!e.endDate && e.endDate !== e.date;
  // An event for the invited (19 November 2026): his invitation, said as the
  // pioneer school is — the short kind over it with its hours, the name once,
  // where with the way there, and what the brothers are asked to know.
  const invited = !!inviteesOf(e.type);
  const kindName = e.type
    ? t(`specialEvents.types.${e.type}`, e.type)
    : t("feed.kindSpecial");
  const kindWord = invited
    ? t(`specialEvents.kindShort.${e.type}`, kindName)
    : kindName;
  const hours =
    e.time && e.timeEnd && !multiDay ? `${e.time}–${e.timeEnd}` : (e.time ?? null);
  return (
    <>
      <KindLine
        text={[
          kindWord,
          multiDay
            ? e.date < en.dateISO
              ? t("home.list.until", {
                  date: shortDate(e.endDate as string, loc),
                })
              : eventRange(e, loc)
            : dayWord,
        ]
          .filter(Boolean)
          .join(" · ")}
        time={hours}
      />
      <Text style={s.rowTitle}>{e.title}</Text>
      {invited ? (
        <Text style={[s.pill, s.pillInvited, { alignSelf: "flex-start", marginTop: 4 }]}>
          {t("home.soon.invited")}
        </Text>
      ) : null}
      {e.address ? <PlaceLink address={e.address} mapUrl={e.mapUrl} /> : null}
      {invited && e.note?.trim() ? (
        <Text style={s.rowSub}>{e.note.trim()}</Text>
      ) : null}
    </>
  );
}

/**
 * An address that opens the way there (19 November 2026): tapped, the
 * phone's maps show the route. Its own target, so the row around it still
 * opens the event.
 */
function PlaceLink({
  address,
  mapUrl,
}: {
  address: string;
  mapUrl?: string | null;
}) {
  const { t } = useTranslation();
  const url = routeLink(address, mapUrl);
  if (!url) return <Text style={s.rowSub}>{address}</Text>;
  return (
    <Pressable
      onPress={() => void Linking.openURL(url).catch(() => {})}
      accessibilityRole="link"
      accessibilityLabel={`${address}, ${t("home.event.route")}`}
      hitSlop={6}
      style={s.placeLink}
    >
      <Ionicons name="navigate-outline" size={14} color="#0369a1" />
      <Text style={s.placeLinkText}>
        {address} · {t("home.event.route")}
      </Text>
    </Pressable>
  );
}

/** A clash with an absence, in words: the school by name, else the dates. */
function awayText(a: Absence, t: TFunction, loc: string): string {
  return a.specialEventId
    ? t("home.event.atSchool")
    : t("home.next.away", { range: absenceRange(a, loc) });
}

/**
 * A hall and its address as the school gives them: «Ahlen, Bunsenstr. 46,
 * 59229 Ahlen» says the town twice — the hall's name goes when the address
 * already holds it (19 November 2026).
 */
function hallPlace(place: string): string {
  const [name, ...rest] = place.split(", ");
  const address = rest.join(", ");
  return rest.length && address.includes(name) ? address : place;
}

/** The grey line over a row, its hour on the right (variant A). */
function KindLine({ text, time }: { text: string; time: string | null }) {
  return (
    <View style={s.rowKindLine}>
      <Text style={s.rowKindNeutral}>{text}</Text>
      {time ? <Text style={s.rowKindTime}>{time}</Text> : null}
    </View>
  );
}

function shortDate(iso: string, loc: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(loc, {
    day: "numeric",
    month: "long",
  });
}

function eventRange(e: SpecialEvent, loc: string): string {
  // «November 20 – 22», not «November 20 – November 22» (walk, 23 October).
  // The year only when it is another one: «Скоро» can reach into next year
  // (review, 18 November 2026).
  return formatDayRange(e.date, e.endDate, loc, { year: 'auto' });
}

/** Which meeting a day of «Встречи собрания» is, for its date tile. */
function toneOf(en: TimelineEntry | undefined): MeetingTone {
  // One's own rows beyond the two weeks: field service and a cart shift
  // are field service, a talk elsewhere is a weekend's talk.
  if (en?.type === "task" && (en.task.item.kind === "field_service" || en.task.item.kind === "cart"))
    return "field_service";
  if (en?.type === "outgoing_talk") return "weekend";
  if (!en || en.type !== "meeting") return "event";
  if (en.memorial) return "memorial";
  if (en.special) return "event";
  if (en.replacedBy) return "event";
  return en.kind;
}

/**
 * A day of the two weeks with nothing of the person's own (variant A, 19
 * November 2026): each meeting one line — its name and hour; field service
 * one line with all its hours. The day of «Ваше ближайшее» is said the same
 * way with a mark: its own rows are on the card above.
 */
function SlimDay({
  group,
  todayISO,
  nowHM,
  nextKey,
  myGroupName,
  dim = false,
}: {
  group: DayGroup;
  todayISO: string;
  nowHM: string;
  nextKey: string | null;
  myGroupName: string | null;
  dim?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const d = new Date(`${group.dateISO}T00:00:00`);
  const weekday = d
    .toLocaleDateString(i18n.language, { weekday: "short" })
    .replace(".", "")
    .toUpperCase();
  const meetings = group.entries.filter(
    (en): en is MeetingEntry => en.type === "meeting",
  );
  const field = meetings.filter((m) => m.kind === "field_service");
  const others = meetings.filter((m) => m.kind !== "field_service");
  const fieldNext = field.find((m) => m.key === nextKey);
  // The card's own row of another kind, in one line with its mark.
  const cardOther = group.entries.find(
    (en) => en.key === nextKey && en.type !== "meeting",
  );
  const lines: {
    key: string;
    name: string;
    time: string;
    past: boolean;
    next: boolean;
    en: TimelineEntry;
    /** Field service: whose meeting it is, and its topic (19 November 2026). */
    sub?: string | null;
    topic?: string | null;
  }[] = [
    ...others.map((m) => ({
      key: m.key,
      name: m.special
        ? t("specialMeeting.kindLabel")
        : t(m.kind === "midweek" ? "home.slim.midweek" : "home.slim.weekend"),
      time: m.time,
      past: isOver(m, todayISO, nowHM),
      next: m.key === nextKey,
      en: m as TimelineEntry,
    })),
    ...(field.length
      ? [
          {
            key: field[0].key,
            name: t("home.slim.field"),
            time: field.map((m) => m.time).join(" · "),
            sub: fieldTitle(field[0], myGroupName, t),
            topic: field[0].topic ?? null,
            past: field.every((m) => isOver(m, todayISO, nowHM)),
            next: !!fieldNext,
            // The one of his, if one is: the line opens that meeting.
            en: (fieldNext ?? field[0]) as TimelineEntry,
          },
        ]
      : []),
    ...(cardOther
      ? [
          {
            key: cardOther.key,
            name:
              cardOther.type === "task" && cardOther.task.item.kind === "pioneer_school"
                ? `${t("home.pioneerSchool.short")} · ${taskTitle(cardOther.task.item, t)}`
                : capitalizeFirst(shortWhat(cardOther, t)),
            time: entryTime(cardOther) ?? "",
            past: isOver(cardOther, todayISO, nowHM),
            next: true,
            en: cardOther,
          },
        ]
      : []),
  ];
  const dayLabel = d.toLocaleDateString(i18n.language, { weekday: "long", day: "numeric", month: "long" });
  const tone = toneOf(group.entries[0]);
  const ink = MEETING_INK[tone];
  return (
    <View style={[s.slimDay, dim && { opacity: 0.55 }]}>
      <View
        style={[
          s.slimTile,
          { backgroundColor: MEETING_TILE[tone] },
        ]}
      >
        <Text style={[s.slimTileDay, { color: ink }]}>{d.getDate()}</Text>
        <Text style={[s.slimTileDow, { color: ink }]}>{weekday}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        {lines.map((l) => (
          <Pressable
            key={l.key}
            onPress={() => openEntry(l.en)}
            style={({ pressed }) => [pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel={[
              dayLabel,
              l.name,
              l.time,
              l.sub,
              l.topic,
              l.past ? t("home.list.pillPast") : l.next ? t("home.list.pillNext") : null,
            ]
              .filter(Boolean)
              .join(", ")}
          >
            <View style={s.slimLine}>
              <Text style={[s.slimName, l.past && s.slimPast]}>{l.name}</Text>
              <Text style={[s.slimTime, l.past && s.slimPast]}>{l.time}</Text>
            </View>
            {l.sub ? <Text style={s.slimSub}>{l.sub}</Text> : null}
            {l.topic ? <Text style={s.slimTopic}>{l.topic}</Text> : null}
            {l.past ? (
              <Text style={[s.pill, s.pillPast]}>{t("home.list.pillPast")}</Text>
            ) : l.next ? (
              <Text style={[s.pill, s.pillNext]}>{t("home.list.pillNext")}</Text>
            ) : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function DayRow({
  group,
  nextKey,
  todayISO,
  myGroupName,
  myName,
  onWindows,
  compact = false,
  last = false,
  nowHM,
}: {
  compact?: boolean;
  /** The clock now: today's rows that are over say so (variant A). */
  nowHM?: string;
  /** The last row of its card: no rule under it. */
  last?: boolean;
  group: DayGroup;
  nextKey: string | null;
  todayISO: string;
  myGroupName: string | null;
  myName: string | null;
  onWindows: (w: number[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const d = new Date(`${group.dateISO}T00:00:00`);
  const weekday = d
    .toLocaleDateString(i18n.language, { weekday: "short" })
    .replace(".", "")
    .toUpperCase();
  const isToday = group.dateISO === todayISO;
  // A day that holds something of the person's own carries the mark under
  // its date — the one sign in the list, instead of «Ваше — выше».
  const hasOwn = group.entries.some(isOwnEntry);
  // A day that holds only chores for the whole week reads «неделя», not a
  // weekday (review, 18 November 2026).
  const weekTile = group.entries.length > 0 && group.entries.every(isWeekChore);
  const tone = toneOf(group.entries[0]);
  return (
    <View style={[s.dayRow, compact && s.dayRowCard, last && { borderBottomWidth: 0 }]}>
      {compact ? (
      <View style={s.dateColShort}>
        {/* The date tile of the programme feed, smaller (10 November 2026):
            the day reads as which meeting it is before a word is read. */}
        <View
          style={[
            s.tile,
            { backgroundColor: MEETING_TILE[tone] },
          ]}
        >
          <Text style={[s.tileDay, { color: tone === "memorial" ? "#ffffff" : MEETING_INK[tone] }]}>
            {d.getDate()}
          </Text>
          <Text style={[s.tileDow, { color: tone === "memorial" ? "#ffffff" : MEETING_INK[tone] }]}>
            {weekTile ? t("home.list.weekTile") : weekday}
          </Text>
        </View>
        {hasOwn ? (
          <View style={[s.dot, s.dateDot, s.tileDot]} accessibilityLabel={t("home.timeline.yoursHere")} />
        ) : null}
      </View>
      ) : (
      <View style={s.dateCol}>
        <Text style={[s.dateNum, isToday && s.dateToday]}>{d.getDate()}</Text>
        <Text style={[s.dateDow, isToday && s.dateToday]}>{weekday}</Text>
        {hasOwn ? (
          <View style={[s.dot, s.dateDot]} accessibilityLabel={t("home.timeline.yoursHere")} />
        ) : null}
      </View>
      )}
      <View style={s.dayEntries}>
        {group.entries.map((en) => {
          // In a day of his own, someone else's plain meeting is one line too
          // — its name and hour (19 November 2026).
          if (
            nowHM !== undefined &&
            en.type === "meeting" &&
            en.kind !== "field_service" &&
            isPlainMeeting(en)
          ) {
            return (
              <Pressable
                key={en.key}
                onPress={() => openEntry(en)}
                style={({ pressed }) => [s.slimLine, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
              >
                <Text style={s.slimName}>
                  {en.special
                    ? t("specialMeeting.kindLabel")
                    : t(en.kind === "midweek" ? "home.slim.midweek" : "home.slim.weekend")}
                </Text>
                <Text style={s.slimTime}>{en.time}</Text>
              </Pressable>
            );
          }
          const body = (
            <EntryBody
              en={en}
              nextKey={nextKey}
              todayISO={todayISO}
              myGroupName={myGroupName}
              myName={myName}
              onWindows={onWindows}
              compact={compact}
            />
          );
          const mark = <ChangeMark ids={entryAgendaIds(en)} />;
          // Today's row that is over — the meeting, his shift — says so and
          // steps back (review, 18 November 2026).
          const over =
            !!nowHM && group.dateISO === todayISO && isOver(en, todayISO, nowHM);
          // Marked «Убрано»: done, whatever the hour (12 December 2026).
          const cleaned = isCleaned(en);
          const shown = cleaned ? (
            <>
              <View style={{ opacity: 0.6 }}>{body}</View>
              <Text style={[s.pill, s.pillDone]}>{t("cleaningHall.doneMark")}</Text>
            </>
          ) : over ? (
            <>
              <View style={{ opacity: 0.6 }}>{body}</View>
              <Text style={[s.pill, s.pillPast]}>{t("home.list.pillPast")}</Text>
            </>
          ) : (
            body
          );
          return canOpen(en) ? (
            <Pressable
              key={en.key}
              onPress={() => openEntry(en)}
              style={({ pressed }) => [s.entry, pressed && { opacity: 0.6 }]}
              accessibilityRole="button"
            >
              {shown}
              {mark}
            </Pressable>
          ) : (
            <View key={en.key} style={s.entry}>
              {shown}
              {mark}
            </View>
          );
        })}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// The data, in one place
// ---------------------------------------------------------------------------

/**
 * Minutes from the start of the meeting to each part, by part key — the
 * schedule sheet's own clock (lib/parts → lib/run-order), walked from 00:00
 * so the card can add the meeting's real hour, which a special event may
 * still move. The chairman opens the meeting; a reader reads inside the
 * study he belongs to.
 */
function partStartsOf(
  kind: "midweek" | "weekend",
  parts: Assignment[],
): Record<string, number> {
  const intervals =
    kind === "midweek"
      ? buildMidweekPartTimes(parts, "00:00")
      : buildWeekendPartTimes(parts, "00:00");
  const out: Record<string, number> = {};
  for (const p of parts) {
    const iv = intervals.get(p.id);
    if (!iv || p.partKey in out) continue;
    const [h, m] = iv.start.split(":").map(Number);
    out[p.partKey] = h * 60 + m;
  }
  out[kind === "midweek" ? "midweek_chairman" : "weekend_chairman"] = 0;
  const study = kind === "midweek" ? "cbs_conductor" : "watchtower_conductor";
  const reader = kind === "midweek" ? "cbs_reader" : "watchtower_reader";
  if (study in out) out[reader] = out[study];
  return out;
}

function useHomeData(todayISO: string) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { myPublisherId, myPublisher } = useMyPublisher();
  const baseMonday = startOfWeekMonday(new Date(`${todayISO}T00:00:00`));
  const mon0 = formatDateISO(baseMonday);

  const overviewQ = useQuery({
    queryKey: ["meeting-settings"],
    queryFn: () => meetingSettingsApi.getOverview(),
    staleTime: 5 * 60 * 1000,
  });
  // Eight weeks in ONE request, the end bound exclusive — the same span and
  // key as the Programme feed's first piece, so the two share it. Eight, not
  // three (10 November 2026): a visit beyond the two weeks names the day's
  // other meetings too.
  const fieldTo = formatDateISO(addDays(baseMonday, 8 * 7));
  const fieldServiceQ = useQuery({
    queryKey: ["field-service", "range", mon0, fieldTo],
    queryFn: () =>
      fieldServiceApi.list({
        weekStart: mon0,
        weekEnd: fieldTo,
        // Crossed out where called off (13 October 2026). The same key and
        // answer as «Служение», which leaves them out of its count itself.
        cancelled: true,
      }),
    staleTime: 60 * 1000,
  });
  // The published programme — what each meeting is about. The same span and
  // key as the first piece of the Programme feed, so the two share one
  // request.
  const programmeTo = formatDateISO(addDays(baseMonday, 8 * 7));
  const programmeQ = useQuery({
    queryKey: ["assignments", "range", mon0, programmeTo],
    queryFn: () =>
      assignmentsApi.list({
        weekStart: mon0,
        weekEnd: programmeTo,
        limit: 500,
      }),
    staleTime: 60 * 1000,
  });
  // NO SIGNAL, AND THIS MONDAY'S PIECE WAS NEVER KEPT (9 October 2026): the
  // weeks from an earlier piece that still reaches them — the brother who
  // was last online on Sunday still sees Wednesday's meeting.
  const programmeEarlier = useMemo(
    () => (programmeQ.data ? null : earlierPiece<Assignment>("assignments", user?.id, mon0, programmeTo)),
    [programmeQ.data, user?.id, mon0, programmeTo],
  );
  const fieldEarlier = useMemo(
    () => (fieldServiceQ.data ? null : earlierPiece<FieldServiceMeeting>("field-service", user?.id, mon0, fieldTo)),
    [fieldServiceQ.data, user?.id, mon0, fieldTo],
  );
  const programmeRows = programmeQ.data?.data ?? programmeEarlier?.rows;
  const fieldRows = fieldServiceQ.data ?? fieldEarlier?.rows;
  // For «shown from before»: an earlier piece standing in IS an answer from
  // before, with its own time — from the first moment it is drawn, not only
  // once the request has failed (else the line names a newer time than the
  // programme on screen for the first seconds).
  const programmeAsked = programmeEarlier
    ? { data: programmeEarlier.rows, isError: true, error: programmeQ.error, dataUpdatedAt: programmeEarlier.at }
    : programmeQ;
  const fieldAsked = fieldEarlier
    ? { data: fieldEarlier.rows, isError: true, error: fieldServiceQ.error, dataUpdatedAt: fieldEarlier.at }
    : fieldServiceQ;
  const publishersQ = useQuery({
    queryKey: ["publishers", "roster"],
    queryFn: () => publishersApi.roster(),
    staleTime: 5 * 60 * 1000,
  });
  const groupsQ = useQuery({
    queryKey: ["service-groups"],
    queryFn: () => serviceGroupsApi.list({}),
    staleTime: 30 * 60 * 1000,
  });
  const moves = useMeetingMoves();
  const eventsQ = useQuery({
    queryKey: ["special-events", "home"],
    queryFn: () => specialEventsApi.fromThisWeek(),
  });
  const tasksQ = useQuery({
    queryKey: ["me", "assignments"],
    queryFn: () => meApi.assignments(),
    enabled: !!user,
    retry: false,
    staleTime: 60 * 1000,
  });
  const absencesQ = useQuery({
    queryKey: ["absences", "mine", myPublisherId],
    queryFn: () => absencesApi.list({ publisherId: myPublisherId! }),
    enabled: !!myPublisherId,
    retry: false,
    staleTime: 60 * 1000,
  });
  const eldersMeetingsQ = useQuery({
    queryKey: ["tasks", "meetings"],
    queryFn: () => tasksApi.meetings(),
    enabled: user?.role === "admin" || user?.role === "elder",
    retry: false,
  });
  // Home is about oneself: an event for the invited only that reaches a
  // keeper of the events but is not his invitation stays off it
  // (10 November 2026) — he finds it under «События».
  const homeEvents = useMemo(
    () => (eventsQ.data ?? []).filter((e) => !inviteesOf(e.type) || e.invited !== false),
    [eventsQ.data],
  );
  const coVisitQ = useQuery({
    queryKey: ["co-visit-mine"],
    queryFn: () => coVisitItemsApi.mine(),
    staleTime: 60 * 1000,
  });
  const coFieldServiceQ = useQuery({
    queryKey: ["co-visit-field-service"],
    queryFn: () => coVisitItemsApi.fieldService(),
    staleTime: 5 * 60 * 1000,
  });

  const groupNameById = useMemo(
    () =>
      new Map(
        (groupsQ.data?.data ?? []).map((g: { id: string; name: string }) => [
          g.id,
          g.name,
        ]),
      ),
    [groupsQ.data],
  );

  const timeline = useMemo(() => {
    const publishersById = new Map<string, Publisher>(
      (publishersQ.data?.data ?? []).map((p) => [p.id, p]),
    );
    const nameOf = (id: string | null) =>
      id ? (publishersById.get(id)?.displayName ?? null) : null;
    // What each meeting is about, as the feed names it: the weekend by its
    // public talk and speaker (a visiting speaker is stored by name, with his
    // congregation), the weekday by its first talk. Under it, the
    // announcement (27 September): on a weekday parts 1 and 2 and all of
    // «Христианская жизнь» — added parts too — with the numbers the workbook
    // gives them; at the weekend the Watchtower article.
    const me = myPublisherId ?? null;
    const isMine = (a: Assignment) =>
      !!me && (a.publisherId === me || a.assistantPublisherId === me);
    const meetingTitles = new Map<string, MeetingAbout>();
    const byMeeting = new Map<string, Assignment[]>();
    for (const a of programmeRows ?? []) {
      const k = `${a.weekStartDate}|${a.eventType}`;
      byMeeting.set(k, [...(byMeeting.get(k) ?? []), a]);
    }
    for (const [k, unsorted] of byMeeting) {
      const [, eventType] = k.split("|");
      const parts = [...unsorted].sort(
        (a, b) => (a.partOrder ?? 0) - (b.partOrder ?? 0),
      );
      const numbers = buildPartNumbers(parts);
      if (eventType === "weekend") {
        const talk = parts.find((p) => p.partKey === "public_talk_speaker");
        const study = parts.find((p) => p.partKey === "watchtower_conductor");
        const who = talk
          ? talk.speakerName?.trim() || nameOf(talk.publisherId)
          : null;
        const from =
          talk && !talk.publisherId && talk.speakerName?.trim()
            ? talk.speakerCongregation?.trim()
            : null;
        const studyTitle = study?.partTitle
          ? partDisplay(study.partKey, study.partTitle).label
          : null;
        meetingTitles.set(k, {
          title: talk ? partDisplay(talk.partKey, talk.partTitle).label : null,
          speaker: talk
            ? who
              ? from
                ? `${who} · ${from}`
                : who
              : t("feed.speakerUnassigned")
            : null,
          speakerIsMine: !!talk && isMine(talk),
          titlePartKey: talk ? "public_talk_speaker" : null,
          specialTalk: !!talk?.specialTalk,
          partStarts: partStartsOf("weekend", parts),
          agenda:
            study && studyTitle
              ? [
                  {
                    partKey: study.partKey,
                    n: null,
                    text: t("home.list.watchtower", { title: studyTitle }),
                    mine: isMine(study),
                  },
                ]
              : [],
        });
      } else if (eventType === "midweek") {
        // The announcement is the programme's own list, the first talk
        // included (28 September): it used to stand above the list as the
        // meeting's bold title, and read as a heading of the week rather
        // than as part 1 among the others. The gems say their theme and the
        // Bible study its source — the text after the colon, exactly as
        // «Составление программы» shows them under the part's name.
        const agenda: AgendaLine[] = [];
        let christianLifeOpened = false;
        for (const p of parts) {
          const n = numbers.get(p.id) ?? null;
          const sub = resolveSubsection(p.partKey);
          // Part 2 by its key, not its number: a week whose gems were not
          // imported numbered the Bible reading «2».
          const wanted =
            p.partKey === "treasures_talk" ||
            p.partKey === "spiritual_gems" ||
            (sub === "christian_life" && isNumberedPart(p.partKey));
          if (!wanted) continue;
          const shown = partDisplay(p.partKey, p.partTitle);
          const text =
            p.partKey === "spiritual_gems" || p.partKey === "cbs_conductor"
              ? (shown.subtitle ?? shown.label)
              : shown.label;
          const opensSection =
            sub === "christian_life" && !christianLifeOpened
              ? "christian_life"
              : null;
          if (opensSection) christianLifeOpened = true;
          agenda.push({
            partKey: p.partKey,
            n,
            text,
            label: text === shown.label ? null : shown.label,
            mine: isMine(p),
            opensSection,
          });
        }
        meetingTitles.set(k, {
          title: null,
          speaker: null,
          titlePartKey: null,
          titleIsMine: false,
          agenda,
          partStarts: partStartsOf("midweek", parts),
        });
      }
    }
    return buildTimeline({
      versions: overviewQ.data?.versions ?? [],
      // A moved meeting is said on its old day too (lib/field-moves.ts).
      fieldServiceMeetings: withMoveStandIns(fieldRows ?? [], todayISO),
      publishersById,
      groupNameById,
      myServiceGroupId: myPublisher?.serviceGroupId ?? null,
      myPublisherId: myPublisherId ?? null,
      events: homeEvents,
      moves,
      eldersMeetings: eldersMeetingsQ.data ?? [],
      absences: absencesQ.data ?? [],
      coVisits: coVisitQ.data ?? [],
      coFieldService: coFieldServiceQ.data ?? [],
      myItems: tasksQ.data?.items ?? [],
      todayISO,
      youConductLabel: t("home.feed.youConduct"),
      youVisitLabels: {
        overseer: t("home.feed.youVisitAsOverseer"),
        assistant: t("home.feed.youVisitAsAssistant"),
      },
      resolvePart: (it) => ({
        section: taskSubsectionLabel(it, t),
        title: taskTitle(it, t),
        // The reader of the Bible study is «Чтец» in the programme, under
        // its section's heading; on its own it needs the rest of its name.
        // One rule with «Мои назначения» (lib/my-tasks myPartLine); the
        // «— помощник» is added by partText here, so the bare name is taken.
        label: myPartLine({ ...it, asAssistant: false }, t).label,
        topic: myPartLine(it, t).topic,
        note: myPartLine(it, t).note,
        partKey: it.partKey,
        asAssistant: !!it.asAssistant,
        partnerName: it.partnerName ?? null,
      }),
      meetingTitles,
      nearDays: NEAR_DAYS,
    });
    // i18n.language is a dep so titles re-resolve on language change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    overviewQ.data,
    groupNameById,
    fieldRows,
    programmeRows,
    publishersQ.data,
    homeEvents,
    moves,
    tasksQ.data,
    absencesQ.data,
    eldersMeetingsQ.data,
    coVisitQ.data,
    coFieldServiceQ.data,
    myPublisher?.serviceGroupId,
    myPublisherId,
    todayISO,
    i18n.language,
  ]);

  // A source that failed says so, instead of looking like «nothing there».
  const partialFailure = [
    fieldAsked,
    programmeAsked,
    eventsQ,
    absencesQ,
    coVisitQ,
    publishersQ,
  ].some((q) => q.isError && !q.data);

  return {
    timeline,
    events: homeEvents,
    absences: absencesQ.data ?? [],
    loading:
      (overviewQ.isLoading && !overviewQ.data) ||
      (tasksQ.isLoading && !tasksQ.data),
    failed:
      (overviewQ.isError && !overviewQ.data) ||
      (tasksQ.isError && !tasksQ.data),
    partialFailure,
    // What the list is drawn from — for «shown from before» (KeptNotice).
    asked: [overviewQ, tasksQ, programmeAsked, fieldAsked, eventsQ, publishersQ, groupsQ],
    refreshFailed: () => {
      for (const q of [overviewQ, tasksQ, programmeQ, fieldServiceQ, eventsQ, publishersQ, groupsQ]) {
        if (q.isError) void q.refetch();
      }
    },
    retry: () => {
      overviewQ.refetch();
      tasksQ.refetch();
    },
    myGroupName: myPublisher?.serviceGroupId
      ? (groupNameById.get(myPublisher.serviceGroupId) ?? null)
      : null,
    myName: myPublisherId
      ? ((publishersQ.data?.data ?? []).find((p) => p.id === myPublisherId)
          ?.displayName ?? null)
      : null,
  };
}

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------

export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  // «Записано · Отменить» after an entry written from Home's hours card.
  const logUndo = useLogUndo();
  const now = useNow();
  const todayISO = formatDateISO(now);
  const nowHM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const { width, fontScale } = useWindowDimensions();
  // Two columns when each gets a phone's width (variant A, 19 November
  // 2026): 380 + 24 + at least 356; one column with a large system font.
  const wide = width - 32 >= WIDE_CONTENT && fontScale < 1.3;
  const [refreshing, setRefreshing] = useState(false);
  const [windows, setWindows] = useState<number[] | null>(null);

  const data = useHomeData(todayISO);
  // «Изменено» since Home was last seen; seen once Home has been shown.
  const changes = useAgendaChanges();
  useMarkSeen(!data.loading && !data.failed);
  const digest = useMemo(
    () =>
      digestHome({
        timeline: data.timeline,
        todayISO,
        nowHM,
        absences: data.absences,
        events: data.events,
        nearDays: NEAR_DAYS,
      }),
    [data.timeline, todayISO, nowHM, data.absences, data.events],
  );

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await qc.refetchQueries({ type: "active" });
    } finally {
      setRefreshing(false);
    }
  };

  const nearTo = formatDateISO(
    addDays(new Date(`${todayISO}T00:00:00`), NEAR_DAYS),
  );
  const fmtDay = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
      day: "numeric",
      month: "long",
    });

  // The nearest thing is the group's weekly cleaning: then its own card IS
  // «Ваше ближайшее» — the same cleaning was said twice, one card above the
  // other (cleaning R-14, 10 December 2026).
  const nextIsWeekly = isWeeklyCleaning(digest.next);
  const nextWeeklyWeek = weeklyCleaningWeek(digest.next);
  const nextCard = data.loading ? (
    <View style={s.section}>
      <SectionLabel>{t("home.next.title")}</SectionLabel>
      <SkeletonCard rows={2} />
    </View>
  ) : digest.next ? (
    <NextCard
      entry={digest.next}
      following={null}
      awayDuring={digest.awayDuring}
      isFar={digest.nextIsFar}
      now={now}
      todayISO={todayISO}
      myGroupName={data.myGroupName}
      myName={data.myName}
      onWindows={setWindows}
    />
  ) : null;

  const next = nextIsWeekly ? null : nextCard;

  // The group's weekly cleaning, from a week before its week (cleaning
  // R-01, 5 December 2026) — under the card, or in its place.
  const weeklyCleaning = data.loading ? null : (
    <WeeklyCleaningCard
      withLabel={!digest.next || nextIsWeekly}
      onWindows={setWindows}
      calendarLine={nextIsWeekly ? <CalendarLine /> : null}
      fallback={nextIsWeekly ? nextCard : null}
      standsForWeek={nextIsWeekly ? nextWeeklyWeek : null}
    />
  );

  // The three lists after the card — lib/home-digest.ts splitHome.
  const nextKey = digest.next?.key ?? null;
  const split = splitHome(data.timeline, nextKey);
  const meetingsNear = split.meetings;
  const aheadAll = split.ahead;
  const aheadShown = aheadAll.slice(0, AHEAD_SHOWN);
  const aheadRest = aheadAll.length - aheadShown.length;
  const aheadUntil = aheadAll.length ? aheadAll[aheadAll.length - 1].dateISO : null;
  // «до октября 2027»: the month as a date names it («октября», not
  // «октябрь»), and the year when it is not this one. Taken from a full
  // date's parts; where those are missing (Hermes), the full date says it.
  const monthYear = (iso: string) => {
    const fmt = new Intl.DateTimeFormat(i18n.language, {
      day: "numeric",
      month: "long",
      ...(iso.slice(0, 4) !== todayISO.slice(0, 4) ? { year: "numeric" } : {}),
    });
    const d = new Date(`${iso}T00:00:00`);
    if (typeof fmt.formatToParts !== "function") return fmt.format(d);
    return fmt
      .formatToParts(d)
      .filter((p) => p.type === "month" || p.type === "year")
      .map((p) => p.value)
      .join(" ");
  };
  // «Декабрь», «Январь 2027» — the month as a heading names it.
  const monthName = (iso: string) =>
    capitalizeFirst(
      new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
        month: "long",
        ...(iso.slice(0, 4) !== todayISO.slice(0, 4) ? { year: "numeric" } : {}),
      }).replace(/\s?г\.$/, ""),
    );
  // Changes on rows Home does not show (beyond the first few of «Дальше у
  // вас»): counted where the full list opens, which marks them too.
  const hiddenChanges = unshownCount(changes.data, [
    ...(digest.next ? entryAgendaIds(digest.next) : []),
    ...aheadShown.flatMap(entryAgendaIds),
    ...meetingsNear.flatMap((g) => g.entries.flatMap(entryAgendaIds)),
  ]);
  const removedBlock = (
    <RemovedCard todayISO={todayISO} data={changes.data} />
  );

  // Nothing of one's own at all — an account without a card, or a person
  // with no assignment yet: no empty block, the meetings follow.
  const ahead = data.loading || data.failed || (!digest.next && aheadAll.length === 0) ? null : (
    <View style={s.section}>
      <SectionLabel>{t("home.ahead.title")}</SectionLabel>
      {aheadShown.length === 0 ? (
        <View style={s.quietCard}>
          <Text style={s.quietSub}>{t("home.ahead.none")}</Text>
        </View>
      ) : (
        <View style={s.listCard}>
        {aheadShown.map((en, i) => (
          <Fragment key={en.key}>
          {i === 0 || aheadShown[i - 1].dateISO.slice(0, 7) !== en.dateISO.slice(0, 7) ? (
            <Text style={s.monthLabel} accessibilityRole="header">{monthName(en.dateISO)}</Text>
          ) : null}
          <DayRow
            group={{ dateISO: en.dateISO, entries: [en] }}
            nextKey={null}
            todayISO={todayISO}
            myGroupName={data.myGroupName}
            myName={data.myName}
            onWindows={setWindows}
            compact
          />
          </Fragment>
        ))}
      <Pressable
        onPress={() => router.push("/home/my-assignments")}
        style={({ pressed }) => [s.allMine, s.cardFoot, pressed && { opacity: 0.6 }]}
        accessibilityRole="link"
      >
        <Text style={s.allMineText}>{t("home.list.allMine")}</Text>
        {hiddenChanges > 0 ? (
          <Text style={s.hiddenChanges}>
            {t("home.changes.moreChanged", { count: hiddenChanges })}
          </Text>
        ) : null}
        <Text style={s.allMineHint}>
          {aheadRest > 0 && aheadUntil
            ? `${t("home.ahead.more", { count: aheadRest, until: monthYear(aheadUntil) })} ›`
            : "›"}
        </Text>
      </Pressable>
        </View>
      )}
    </View>
  );

  // An away-period is one band over its days (variant A): lib/home-digest.ts
  // awaySegments.
  const listSegments = awaySegments(meetingsNear);
  const nk = digest.next && !digest.nextIsFar ? digest.next.key : null;

  const list = (
    <View style={s.section}>
      <View style={s.listHead}>
        <Text style={s.sectionLabel} accessibilityRole="header">
          {t("home.list.twoWeeks")}
        </Text>
        <Text style={s.listRange}>
          {fmtDay(todayISO)} – {fmtDay(nearTo)}
        </Text>
      </View>
      <KeptNotice
        queries={data.asked}
        onRetry={data.refreshFailed}
        style={{ marginHorizontal: 0, marginTop: 0, marginBottom: 8 }}
      />
      {data.partialFailure ? (
        <Text style={s.partial}>{t("home.list.partial")}</Text>
      ) : null}
      {data.loading ? (
        <SkeletonCard rows={4} />
      ) : data.failed ? (
        <LoadError onRetry={data.retry} />
      ) : meetingsNear.length === 0 ? (
        <View style={s.quietCard}>
          <Text style={s.quietSub}>{t("home.timeline.emptyNear")}</Text>
        </View>
      ) : (
        <View style={s.listCard}>
        {listSegments.map((seg) => {
          const rows = seg.groups
            .filter((g) => g.entries.length > 0)
            .map((g) =>
              isSlimDay(g, nk) ? (
                <SlimDay
                  key={g.dateISO}
                  group={g}
                  todayISO={todayISO}
                  nowHM={nowHM}
                  nextKey={nk}
                  myGroupName={data.myGroupName}
                  dim={seg.away.length > 0}
                />
              ) : (
                <DayRow
                  key={g.dateISO}
                  group={g}
                  nextKey={nk}
                  nowHM={nowHM}
                  todayISO={todayISO}
                  myGroupName={data.myGroupName}
                  myName={data.myName}
                  onWindows={setWindows}
                  compact
                />
              ),
            );
          const segKey = `${seg.groups[0]?.dateISO ?? ""}|${seg.away.map((a) => a.id).join(",")}`;
          return seg.away.length ? (
            <View key={segKey} style={s.awayBand}>
              {seg.away.map((a) => (
                <View key={a.id} style={s.awayHead}>
                  <Text style={s.awayTitle} accessibilityRole="header">
                    {[t("home.list.away"), absenceNote(a, t)].filter(Boolean).join(" · ")}
                  </Text>
                  <Text style={s.awayRange}>{absenceRange(a, i18n.language)}</Text>
                </View>
              ))}
              {rows}
            </View>
          ) : (
            <Fragment key={segKey}>{rows}</Fragment>
          );
        })}
        <Pressable
          onPress={() => router.push("/schedule")}
          style={({ pressed }) => [s.allMine, s.cardFoot, pressed && { opacity: 0.6 }]}
          accessibilityRole="link"
        >
          <Text style={s.allMineText}>{t("home.list.wholeProgramme")}</Text>
          <Text style={s.allMineHint}>›</Text>
        </Pressable>
        </View>
      )}
    </View>
  );

  const soon = digest.soon.length ? (
    <View style={s.section}>
      <SectionLabel>{t("home.soon.title")}</SectionLabel>
      {digest.soon.map((e) => {
        const congress = isCongressEvent(e) || e.type === "memorial";
        const weeks = Math.max(
          1,
          Math.round(
            (new Date(`${e.date}T00:00:00`).getTime() -
              new Date(`${todayISO}T00:00:00`).getTime()) /
              (7 * 86400000),
          ),
        );
        const title =
          e.type === "circuit_overseer_visit"
            ? t("coVisit.mineTitle")
            : e.type === "memorial"
              ? t("home.eventTypes.memorial")
              : e.title;
        return (
          <Pressable
            key={e.id}
            onPress={() => router.push(`/special-events/${e.id}`)}
            style={({ pressed }) => [
              s.banner,
              congress && s.bannerCongress,
              pressed && { opacity: 0.7 },
            ]}
            accessibilityRole="button"
          >
            <Ionicons
              name={
                e.type === "circuit_overseer_visit" ? "briefcase" : "megaphone"
              }
              size={18}
              color={congress ? "#b45309" : "#0e7490"}
            />
            <View style={{ flex: 1 }}>
              <Text style={[s.bannerTitle, congress && { color: "#92400e" }]}>
                {title}
              </Text>
              {/* An event for the invited is his invitation (variant A). */}
              {inviteesOf(e.type) ? (
                <Text style={[s.pill, s.pillInvited]}>{t("home.soon.invited")}</Text>
              ) : null}
              <Text style={[s.bannerSub, congress && { color: "#b45309" }]}>
                {eventRange(e, i18n.language)} ·{" "}
                {t("home.soon.inWeeks", { count: weeks })}
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={congress ? "#b45309" : "#0e7490"}
            />
          </Pressable>
        );
      })}
    </View>
  ) : null;

  return (
    <>
      <KeyboardScroll
        style={s.container}
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        <View style={[s.frame, wide && s.frameWide]}>
          {wide ? (
            <>
              <View style={s.colLeft}>
                <GreetingHeader now={now} />
                <WelcomeCard />
                <ReportDone />
                <ConductLiveCard />
                <ConductLiveCard kind="weekend" />
                <GuestStaysHome />
                {next}
                {weeklyCleaning}
                {removedBlock}
                <HoursCard onSaved={logUndo.saved} />
                <TodoSection />
                {soon}
              </View>
              <View style={s.colRight}>
                {list}
                {ahead}
              </View>
            </>
          ) : (
            <>
              <GreetingHeader now={now} />
              <WelcomeCard />
              <ReportDone />
              <ConductLiveCard />
              <ConductLiveCard kind="weekend" />
              <GuestStaysHome />
              {next}
              {weeklyCleaning}
              {removedBlock}
              <HoursCard onSaved={logUndo.saved} />
              <TodoSection />
              {list}
              {ahead}
              {soon}
            </>
          )}
        </View>
      </KeyboardScroll>
      <WindowsPlanDialog windows={windows} onClose={() => setWindows(null)} />
      {logUndo.undoBar}
    </>
  );
}

/** How many of one's own rows «Дальше у вас» shows before «Все мои назначения». */
const AHEAD_SHOWN = 4;
/** How many lines «Нужно сделать» shows from the person's duties before «ещё N». */
const DUTY_SHOWN = 3;

const s = StyleSheet.create({
  calLine: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  calOn: { fontSize: 13.5, fontFamily: "Manrope_700Bold", color: "#166534" },
  calOffBtn: { minHeight: 36, alignSelf: "flex-start" },
  calOff: { fontSize: 13.5, fontFamily: "Manrope_800ExtraBold", color: "#0e7490" },
  upNext: { fontSize: 13.5, fontFamily: "Manrope_700Bold", color: "#0e7490", marginTop: 4 },
  todoGroup: {
    fontSize: 12.5,
    fontFamily: "Manrope_800ExtraBold",
    color: "#475569",
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 2,
  },
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  content: { padding: 16, paddingBottom: 40, alignItems: "center" },
  frame: { width: "100%", maxWidth: MAX_WIDTH, gap: 22 },
  frameWide: { flexDirection: "row", alignItems: "flex-start", gap: 24 },
  colLeft: { width: 380, gap: 22 },
  colRight: { flex: 1, minWidth: 0, gap: 22 },
  section: { gap: 8 },
  sectionLabel: {
    fontSize: 13,
    fontFamily: "Manrope_800ExtraBold",
    color: "#475569",
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },

  greeting: { gap: 4 },
  greetingText: {
    fontSize: 23,
    fontFamily: "Manrope_800ExtraBold",
    color: "#0f172a",
  },
  greetingLine: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  greetingDate: { fontFamily: "Manrope_400Regular", fontSize: 13.5, color: "#64748b" },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "#E1F5EE",
  },
  badgeText: {
    fontSize: 12,
    fontFamily: "Manrope_700Bold",
    color: "#0F6E56",
  },
  appointmentBadge: { backgroundColor: "#EDEAF7" },
  appointmentBadgeText: { color: "#4C4088" },
  badgeAhead: { backgroundColor: "#E8EFF6" },
  badgeAheadText: { color: "#3F6C8F" },
  reportDone: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    marginTop: -12,
  },
  reportDoneText: {
    fontSize: 13,
    color: "#166534",
    fontFamily: "Manrope_600SemiBold",
  },

  nextCard: { padding: 16, gap: 12 },
  nextHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  nextDot: { width: 10, height: 10, borderRadius: 5 },
  nextWhen: {
    flexShrink: 1,
    fontSize: 14,
    fontFamily: "Manrope_700Bold",
  },
  nextRel: {
    marginLeft: "auto",
    flexShrink: 0,
    fontSize: 12,
    fontFamily: "Manrope_700Bold",
    backgroundColor: "rgba(255,255,255,0.7)",
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    overflow: "hidden",
  },
  partLine: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  nextOverline: {
    fontSize: 12.5,
    fontFamily: "Manrope_700Bold",
    color: "#64748b",
  },
  nextMain: {
    fontSize: 21,
    lineHeight: 26,
    fontFamily: "Manrope_800ExtraBold",
    color: "#0f172a",
  },
  nextEqual: {
    fontSize: 17,
    lineHeight: 22,
    fontFamily: "Manrope_800ExtraBold",
    color: "#0f172a",
  },
  timedLine: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  partClock: {
    width: 44,
    fontSize: 13,
    lineHeight: 22,
    fontFamily: "Manrope_700Bold",
    fontVariant: ["tabular-nums"],
  },
  nextSecond: {
    fontSize: 15,
    lineHeight: 20,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
  },
  nextPlace: { fontFamily: "Manrope_400Regular", fontSize: 14, color: "#334155" },
  nextFoot: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: "rgba(15,23,42,0.07)",
    paddingTop: 10,
  },
  nextFootKind: {
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
  },
  nextFootAbout: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b" },
  nextTopic: {
    fontSize: 14.5,
    color: "#334155",
    fontFamily: "Manrope_600SemiBold",
  },
  nextNote: {
    fontSize: 13.5,
    lineHeight: 19,
    color: "#475569",
    fontFamily: "Manrope_500Medium",
    marginTop: 2,
  },
  nextFootLink: {
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
  },
  followingLine: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b", paddingLeft: 4 },
  tripNoted: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#f1f5f9",
  },
  tripNotedText: { fontSize: 13, color: "#475569", fontFamily: "Manrope_600SemiBold" },
  stopRow: { flexDirection: "row", gap: 12 },
  stopTimeCol: { width: 46, alignItems: "center" },
  stopTime: { fontSize: 15, fontFamily: "Manrope_800ExtraBold", color: "#c2410c" },
  stopLine: { flex: 1, width: 2, backgroundColor: "#fed7aa", marginVertical: 6 },
  stopBody: { flex: 1, gap: 2 },
  stopTitle: { fontSize: 15, fontFamily: "Manrope_700Bold", color: "#0f172a" },
  awayNote: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-start",
    backgroundColor: "#fffbeb",
    borderRadius: 10,
    padding: 10,
  },
  awayText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
    color: "#92400e",
    fontFamily: "Manrope_600SemiBold",
  },

  quietCard: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 16,
    padding: 16,
    gap: 4,
  },
  quietTitle: {
    fontSize: 16,
    fontFamily: "Manrope_700Bold",
    color: "#0f172a",
  },
  quietSub: { fontFamily: "Manrope_400Regular", fontSize: 13.5, color: "#64748b" },

  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderTopWidth: 1,
    borderTopColor: "#eef1f5",
  },
  stripIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  stripIconDue: { backgroundColor: "#fef3c7" },
  stripIconDone: { backgroundColor: "#dcfce7" },
  stripIconPlain: { backgroundColor: "#ecfeff" },
  todoCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    overflow: "hidden",
    // The first row needs no rule above it.
    marginTop: -1,
  },
  nextWhite: {
    backgroundColor: "#fff",
    borderRadius: 18,
    borderLeftWidth: 5,
    overflow: "hidden",
    shadowColor: "#0f172a",
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  nextBand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  nextInner: { padding: 16, paddingTop: 12, gap: 12 },
  slimDay: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    paddingVertical: 9,
    paddingHorizontal: 2,
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f6",
  },
  slimTile: { width: 38, height: 38, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  slimTileDay: { fontSize: 15, lineHeight: 17, fontFamily: "Manrope_800ExtraBold" },
  slimTileDow: { fontSize: 9.5, lineHeight: 12, fontFamily: "Manrope_800ExtraBold" },
  slimLine: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 10 },
  slimName: { flex: 1, fontSize: 14.5, lineHeight: 20, fontFamily: "Manrope_600SemiBold", color: "#334155" },
  slimTime: { fontSize: 14, fontFamily: "Manrope_700Bold", color: "#334155", fontVariant: ["tabular-nums"] },
  slimPast: { color: "#64748b" },
  slimSub: { fontSize: 13, lineHeight: 18, fontFamily: "Manrope_600SemiBold", color: "#475569", marginTop: 2 },
  slimTopic: { fontSize: 14.5, lineHeight: 20, fontFamily: "Manrope_700Bold", color: "#0f172a", marginTop: 1 },
  pill: {
    alignSelf: "flex-start",
    marginTop: 3,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: "Manrope_700Bold",
    borderRadius: 999,
    paddingHorizontal: 9,
    overflow: "hidden",
  },
  pillNext: { backgroundColor: "#fef3c7", color: "#92400e" },
  pillPast: { backgroundColor: "#e2e8f0", color: "#334155" },
  pillDone: { backgroundColor: "#dcfce7", color: "#166534" },
  pillInvited: { backgroundColor: "#f3e8ff", color: "#6b21a8" },
  awayBand: {
    backgroundColor: "#f8fafc",
    borderLeftWidth: 4,
    borderLeftColor: "#94a3b8",
    marginHorizontal: -12,
    paddingLeft: 12,
    paddingRight: 12,
  },
  awayHead: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8, paddingTop: 10 },
  awayTitle: { fontSize: 13, fontFamily: "Manrope_800ExtraBold", color: "#334155" },
  awayRange: { fontSize: 13, fontFamily: "Manrope_600SemiBold", color: "#475569" },
  listCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 12,
  },
  cardFoot: { paddingHorizontal: 4 },
  dayRowCard: { paddingVertical: 12, paddingHorizontal: 2 },
  dateColShort: { width: 54, alignItems: "flex-start" },
  tile: {
    width: 42,
    height: 46,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  tileDay: { fontSize: 19, lineHeight: 21, fontFamily: "Manrope_800ExtraBold" },
  tileDow: { fontSize: 11.5, lineHeight: 14, fontFamily: "Manrope_800ExtraBold", marginTop: 1 },
  tileDot: { marginLeft: 17.5, marginTop: 6 },
  stripDue: { backgroundColor: "#fffbeb", borderColor: "#fde68a" },
  stripDone: { backgroundColor: "#f0fdf4", borderColor: "#bbf7d0" },
  stripText: {
    fontSize: 14.5,
    lineHeight: 20,
    fontFamily: "Manrope_700Bold",
    color: "#0f172a",
  },
  stripSub: { fontFamily: "Manrope_500Medium", fontSize: 13.5, marginTop: 1, color: "#475569" },
  stripTextDue: { color: "#92400e" },
  stripTextDone: { color: "#166534" },

  listHead: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: 8,
  },
  listTitle: {
    fontSize: 18,
    fontFamily: "Manrope_800ExtraBold",
    color: "#0f172a",
  },
  listRange: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: "#475569" },
  partial: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#b45309" },
  monthLabel: {
    fontSize: 12,
    fontFamily: "Manrope_800ExtraBold",
    color: "#64748b",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    paddingTop: 14,
    paddingBottom: 4,
    paddingLeft: 4,
  },
  dayRow: {
    flexDirection: "row",
    gap: 14,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f6",
  },
  dateCol: { width: 38, alignItems: "center", paddingTop: 2 },
  dateNum: {
    fontSize: 24,
    lineHeight: 26,
    fontFamily: "Manrope_800ExtraBold",
    color: "#0f172a",
  },
  dateDow: {
    fontSize: 11,
    fontFamily: "Manrope_700Bold",
    color: "#64748b",
    marginTop: 2,
  },
  dateToday: { color: "#0369a1" },
  dayEntries: { flex: 1, minWidth: 0, gap: 12 },
  entry: { gap: 3 },
  hiddenChanges: {
    color: "#78350f",
    backgroundColor: "#fde68a",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 1,
    fontSize: 12,
    fontFamily: "Manrope_700Bold",
    overflow: "hidden",
    marginLeft: "auto",
    marginRight: 6,
  },
  rowKind: { fontSize: 12.5, fontFamily: "Manrope_700Bold" },
  rowKindLine: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 10 },
  rowKindNeutral: { flex: 1, fontSize: 12.5, fontFamily: "Manrope_700Bold", color: "#475569" },
  rowKindTime: { fontSize: 14, fontFamily: "Manrope_700Bold", color: "#334155", fontVariant: ["tabular-nums"] },
  mineRow: { flexDirection: "row", gap: 10 },
  mineBar: { width: 3, borderRadius: 2 },
  mineHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 10 },
  nextMineName: { flex: 1, fontFamily: "Manrope_800ExtraBold", fontSize: 17, color: "#0f172a", lineHeight: 23 },
  mineTime: { fontSize: 14, fontFamily: "Manrope_800ExtraBold", color: "#b45309", fontVariant: ["tabular-nums"] },
  rowKindStruck: { textDecorationLine: "line-through", opacity: 0.55 },
  rowTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontFamily: "Manrope_700Bold",
    color: "#0f172a",
  },
  rowSub: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b" },
  placeLink: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4, alignSelf: "flex-start" },
  placeLinkText: { fontFamily: "Manrope_500Medium", fontSize: 13, color: "#0369a1", flexShrink: 1 },
  rowPlain: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#0f172a" },
  struck: { textDecorationLine: "line-through", color: "#94a3b8" },
  rowNote: {
    fontSize: 12.5,
    color: "#b45309",
    fontFamily: "Manrope_600SemiBold",
  },
  alsoDay: { marginTop: 6, gap: 1 },
  alsoDayHead: { fontSize: 13, lineHeight: 18, fontFamily: "Manrope_700Bold", color: "#64748b" },
  alsoDayTime: { fontFamily: "Manrope_800ExtraBold", color: MEETING_INK.field_service },
  rowQuiet: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#94a3b8" },
  topic: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#475569" },
  link: {
    fontSize: 13,
    color: "#0369a1",
    fontFamily: "Manrope_700Bold",
  },
  mineLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 1,
  },
  mineText: {
    flexShrink: 1,
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    color: "#c2410c",
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  mineBlock: { marginTop: 8, gap: 8 },
  mineName: { flex: 1, fontFamily: "Manrope_700Bold", fontSize: 15, color: "#0f172a", lineHeight: 20 },
  mineSub: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: "#475569", lineHeight: 18 },
  dateDot: { backgroundColor: "#f97316", marginTop: 5 },
  agenda: { gap: 2, marginTop: 3 },
  agendaLine: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  agendaSection: {
    marginTop: 4,
    fontSize: 10.5,
    letterSpacing: 0.8,
    fontFamily: "Manrope_800ExtraBold",
  },
  agendaNum: {
    // Fixed, or a line long enough to wrap squeezed its number and the
    // text of «2.» started left of «1.» (28 September). The width itself is
    // set where the list is drawn: it depends on the widest number.
    flexShrink: 0,
    fontSize: 12.5,
    lineHeight: 17,
    color: "#94a3b8",
    fontFamily: "Manrope_600SemiBold",
  },
  agendaText: { fontFamily: "Manrope_400Regular", flexShrink: 1, fontSize: 13, lineHeight: 17, color: "#475569" },
  agendaMine: {
    color: "#c2410c",
    fontFamily: "Manrope_700Bold",
  },
  titleMine: { color: "#c2410c" },
  rowOccasion: { color: "#b45309" },
  cleaningText: {
    flexShrink: 1,
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    color: "#0284c7",
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  chipText: { fontSize: 12, fontFamily: "Manrope_700Bold" },
  absence: { flexDirection: "row", alignItems: "center", gap: 8 },
  absenceText: {
    flexShrink: 1,
    fontSize: 13.5,
    color: "#64748b",
    fontFamily: "Manrope_500Medium",
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#ecfeff",
    borderWidth: 1,
    borderColor: "#a5f3fc",
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  bannerCongress: { backgroundColor: "#fffbeb", borderColor: "#fde68a" },
  bannerTitle: {
    fontSize: 14.5,
    fontFamily: "Manrope_700Bold",
    color: "#0e7490",
  },
  bannerSub: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#0891b2", marginTop: 1 },
  allMine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    paddingHorizontal: 4,
  },
  allMineText: {
    fontSize: 14.5,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
  },
  allMineHint: {
    fontSize: 13.5,
    color: "#64748b",
    fontFamily: "Manrope_600SemiBold",
  },
});
