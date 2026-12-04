import { KeyboardScroll } from "../../../components/KeyboardScroll";
import { ScreensLine } from "../../../components/announcements/ScreensLine";
import { PossibleDuplicateLines } from "../../../components/PossibleDuplicateLines";
import { AdminNotElderLine } from "../../../components/AdminNotElderLine";
import { MemorialDetailsLine } from "../../../components/MemorialDetailsLine";
import { MemorialCampaignLine } from "../../../components/MemorialCampaignLine";
import { InactiveHoldsLines } from "../../../components/InactiveHoldsLines";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { READING_WIDTH, WIDE_FROM } from "../../../lib/screen-width";
import {
  ListDetail,
  useChosen,
  useLeave,
  useSplit,
  useUnsaved,
} from "../../../components/ListDetail";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { router, useNavigation } from "expo-router";
import { useMayOpen } from "../../../lib/useMayOpen";
import { useTranslation } from "react-i18next";
import dayjs from "dayjs";
import "dayjs/locale/ru";
import "dayjs/locale/de";
import {
  TaskAssigneeKind,
  extractErrorMessage,
  meApi,
  taskRulesApi,
  tasksApi,
  type ElderTask,
  type TaskArea,
  type TaskCompletion,
  type TaskRecipientInput,
} from "../../../lib/api";
import { Sheet } from "../../../components/Sheet";
import { PublisherSelector } from "../../../components/PublisherSelector";
import { TaskRecipientsField } from "../../../components/TaskRecipientsField";
import {
  recipientTitle,
  recipientsOfTask,
  sameRecipients,
  whoLine,
} from "../../../lib/task-recipients";
import { DateField } from "../../../components/DateField";
import { confirm } from "../../../components/ConfirmHost";
import { AREA_BG, AREA_FG, AREAS, quarterLabel } from "../../../lib/task-areas";
import { UndoBar } from "../../../components/UndoBar";
import { useUndo } from "../../../lib/undo";
import { useAllPublishers } from "../../../lib/useAllPublishers";
import { dayLabel } from "../../../lib/day-label";
import { taskTitle } from "../../../lib/task-title";
import { failsScreen } from "../../../lib/screen-failure";
import { ariaPressed } from "../../../lib/aria";

/** One colour per area — the glance before the reading. */
const AREA_TINT: Record<TaskArea, string> = {
  ministry: "#1D9E75",
  teaching: "#BA7517",
  organisation: "#185FA5",
  announcements: "#378ADD",
  accounts: "#0e7490",
  other: "#64748b",
};

/**
 * Tasks the body of elders has undertaken.
 *
 * Open ones first and in full, because that is what the page is for; the ones
 * already done are kept in a section of their own — visible, since a body
 * should be able to see what it has finished, but out of the way of what it
 * has not.
 */
export default function TasksScreen() {
  const { t, i18n } = useTranslation();
  const mayOpen = useMayOpen();
  const qc = useQueryClient();
  // The chosen task is in the address on a phone as on a wide screen
  // (3 December 2026): a wide screen shows it beside the list, a phone in the
  // sheet over it. ONE draft for both, so turning a tablet or narrowing the
  // window across 1024 does not lose a word.
  const split = useSplit();
  const wideEnough = useWindowDimensions().width >= WIDE_FROM;
  const [chosen, setChosen] = useChosen("task");
  const leave = useLeave();
  /** What the server answered to the last save — newer than the list until it is fetched again. */
  const [lastSaved, setLastSaved] = useState<ElderTask | null>(null);
  const [tab, setTab] = useState<"open" | "mine" | "done">("open");
  /** The one just ticked — held so it can be put back, and so it can linger. */
  const [justDone, setJustDone] = useState<ElderTask | null>(null);
  /** Which cards are showing their details in full. */
  const [expandedDetails, setExpandedDetails] = useState<
    Record<string, boolean>
  >({});

  const openQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ["tasks", "open"],
    queryFn: () => tasksApi.list("open"),
  });
  const doneQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ["tasks", "done"],
    queryFn: () => tasksApi.list("done"),
    // Fetched always now, because the tab shows a count — and a count that
    // only appears once you have opened the tab is no help at all.
    staleTime: 60 * 1000,
  });
  // Which card is mine — needed for «Мои». /me/publisher is the one honest
  // way to ask: the roster hides userId from anybody without rights.
  const meQuery = useQuery({
    queryKey: ["me", "publisher"],
    queryFn: () => meApi.publisher(),
    retry: false,
  });
  const myPublisherId = meQuery.data?.publisher?.id ?? null;

  const publishersQuery = useAllPublishers();

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of publishersQuery.data?.data ?? [])
      m.set(p.id, p.displayName);
    return (id: string | null) => (id ? (m.get(id) ?? null) : null);
  }, [publishersQuery.data]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["tasks"] });
  const closeMut = useMutation({
    mutationFn: (task: ElderTask) =>
      tasksApi.update(task.id, {
        status: task.status === "done" ? "open" : "done",
      }),
    onSuccess: (_r, task) => {
      invalidate();
      // Marked done? Then say so, and offer the way back.
      //
      // The row simply vanished before, and people were frightened by it —
      // rightly. What matters at that moment is not that the task is safe but
      // that the act LOOKED irreversible and left no trace. The strip is the
      // same one the circuit schedule uses; nothing new had to be written.
      if (task.status === "open") {
        setJustDone(task);
      } else {
        setJustDone(null);
      }
      // NO QUESTION HERE ANY MORE.
      //
      // Closing used to raise «повторить через сколько месяцев?». It was a
      // fair idea when nothing repeated by itself — but the things that truly
      // come round are now on the calendar and return without being asked,
      // and offering to copy one of THOSE produces two identical tasks, one
      // by hand and one by the app. For everything else the question arrived
      // at the worst possible moment: over the undo strip, exactly where a
      // person who had just ticked something by mistake was reaching.
      //
      // So closing a task is one act, and the only thing it raises is the way
      // back.
    },
  });

  const today = dayjs().format("YYYY-MM-DD");
  const fmt = (iso: string) => dayLabel(iso, i18n.language, today);

  const open = openQuery.data ?? [];

  /**
   * How far off a deadline is, in words.
   *
   * «Срок: 12 августа» asks the reader to work out what that means today. The
   * distance is the thing he actually wants, so the distance is what is
   * written; the date itself is still there for anybody who needs it.
   */
  const whenLabel = (task: ElderTask): string => {
    // A finished task is not «late»: the deadline stopped being the question
    // the moment the work was done. What the reader wants then is when it was
    // closed — and the card said «Просрочено на 8 дней» about work already
    // behind them, which reads as a reproach for nothing.
    if (task.status === "done") {
      return task.doneAt
        ? t("tasks.doneOn", {
            date: dayjs(task.doneAt).locale(i18n.language).format("D MMMM"),
            time: dayjs(task.doneAt).format("HH:mm"),
          })
        : "";
    }
    if (!task.dueDate) return "";
    const days = dayjs(task.dueDate).diff(dayjs(today), "day");
    if (days < 0) return t("tasks.lateByDays", { count: -days });
    if (days === 0) return t("tasks.dueToday");
    if (days === 1) return t("tasks.dueTomorrow");
    if (days <= 7) return t("tasks.dueInDays", { count: days });
    return fmt(task.dueDate) + (task.dueTime ? ` · ${task.dueTime}` : "");
  };

  /** Whom it reaches, said the way a person would say it. */
  const whoLabel = (task: ElderTask): string => {
    // Every kind of recipient, named, with who holds an office now (R-12).
    if (task.recipients) return whoLine(task, t);
    if (task.assigneeKind === "service_committee") {
      return t("tasks.assignee.serviceCommittee");
    }
    if (task.assigneeKind === "body_of_elders") {
      return t("tasks.assignee.bodyOfElders");
    }
    const names = (task.assignees ?? [])
      .map((p) => nameOf(p.id))
      .filter(Boolean);
    if (names.length === 0) return nameOf(task.assigneePublisherId) ?? "";
    // All of them, named. «и ещё 1» saves a line and costs the reader the one
    // thing he came for: who is doing this. The row wraps if it must.
    return names.join(", ");
  };

  const chip = (text: string, bg: string, fg: string, key: string) => (
    <View key={key} style={[styles.tag, { backgroundColor: bg }]}>
      <Text style={[styles.tagText, { color: fg }]}>{text}</Text>
    </View>
  );

  /**
   * What a task is called.
   *
   * The recurring ones carry no title of their own: the app creates them by
   * itself, and a congregation may read German. Storing a Russian sentence
   * would have been wrong for them and unfixable afterwards, so what is stored
   * is the KIND and the reader's own app writes the words.
   */
  const titleOf = (task: ElderTask): string =>
    taskTitle(task, t, i18n.language);

  const row = (task: ElderTask) => {
    const late =
      !!task.dueDate && task.dueDate < today && task.status === "open";
    const who = whoLabel(task);
    const when = whenLabel(task);
    return (
      <Pressable
        key={task.id}
        style={[
          styles.card,
          late && styles.cardLate,
          // A row on its way out steps back: quieter than the live ones, and
          // still perfectly readable while the strip below offers it back.
          task.status === "done" && styles.cardDone,
          split && selectedId === task.id && styles.cardSelected,
        ]}
        onPress={() => {
          // The task already open: nothing to ask. Chosen by default until
          // now, it is put into the address so nothing moves it away.
          if (split && selectedId === task.id) {
            if (chosen !== task.id) setChosen(task.id);
            return;
          }
          void leave(() => setChosen(task.id));
        }}
        accessibilityState={{ selected: split && selectedId === task.id }}
        {...ariaPressed(split && selectedId === task.id)}
      >
        <View style={styles.cardHead}>
          <Text
            style={[styles.title, task.status === "done" && styles.titleDone]}
          >
            {titleOf(task)}
          </Text>
          {/* The tick is the whole act, so it is given room to be one: a
              circle that fills rather than a glyph that swaps. */}
          <Pressable
            hitSlop={12}
            onPress={() => closeMut.mutate(task)}
            style={({ pressed }) => [
              styles.check,
              task.status === "done" && styles.checkOn,
              pressed && styles.checkPressed,
            ]}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: task.status === "done" }}
            aria-checked={task.status === "done"}
          >
            {task.status === "done" ? (
              <Ionicons name="checkmark" size={17} color="#ffffff" />
            ) : null}
          </Pressable>
        </View>

        {/* The area was a pale word under the title and got lost. A tinted
            label is read before the sentence is. */}
        <View style={styles.tagRow}>
          {chip(
            t(`tasks.areas.${task.area}`),
            AREA_BG[task.area],
            AREA_FG[task.area],
            "area",
          )}
          {when
            ? chip(
                when,
                late ? "#FCEBEB" : "#f1f5f9",
                late ? "#A32D2D" : "#475569",
                "when",
              )
            : null}
          {/* «Замена назначений» comes once per lapse, it does not repeat. */}
          {task.kind &&
          task.kind !== "inactive_holds" &&
          task.kind !== "admin_not_elder" &&
          task.kind !== "possible_duplicate" &&
          // One convention, one task: it comes with the event, not the calendar.
          task.kind !== "assembly_screens" &&
          task.kind !== "campaign_part" &&
          task.kind !== "memorial_details" &&
          task.kind !== "memorial_campaign"
            ? chip(t("tasks.recurring"), "#f1f5f9", "#475569", "kind")
            : null}
        </View>

        {/* A calendar task that has a screen behind it says so. The brothers
            open the task, not the reports section — this is where they are. */}
        {task.kind === "service_year_review" ||
        task.kind === "pioneer_service_review" ? (
          <Pressable
            onPress={() =>
              router.push(
                /**
                 * Год передаётся ЯВНО — тот, что в задаче.
                 *
                 * Задача про год, КОТОРЫЙ ЗАКОНЧИЛСЯ, а экран без года
                 * открывает текущий: с сентября это уже НАЧАВШИЙСЯ год, где
                 * отчётов ещё нет. 10 сентября так и вышло — «учтено месяцев:
                 * 0 из 12» и нули у всех десяти пионеров, хотя год они
                 * отслужили.
                 */
                // The review in February looks at September to February of
                // the year it falls in (28 September: it had no screen).
                `/service-reports/pioneer-year-review?year=${encodeURIComponent(
                  task.kindPeriod ?? "",
                )}&window=${
                  task.kind === "pioneer_service_review" ? "half" : "year"
                }&from=${encodeURIComponent("/tasks")}` as never,
              )
            }
            hitSlop={6}
          >
            <Text style={styles.openScreen}>
              {t("pioneerReview.openFromTask")}
            </Text>
          </Pressable>
        ) : null}

        {/* «Save what was sent» opens the year it is about — the one that
            ended, which is the task's period minus one: 2025/26 is «2026». */}
        {/* Only for whoever the annual report is for: every elder reads the
            task, the secretary keeps the report. */}
        {task.kind === "annual_report_sent" &&
        mayOpen("/service-reports/annual") ? (
          <Pressable
            onPress={() =>
              router.push(
                `/service-reports/annual?startYear=${encodeURIComponent(
                  String(Number(task.kindPeriod ?? "0") - 1),
                )}` as never,
              )
            }
            hitSlop={6}
          >
            <Text style={styles.openScreen}>{t("sent.openAnnual")}</Text>
          </Pressable>
        ) : null}

        {/* The task says there is something to plan; the page says which
            groups. The names cannot be in the task itself — its words are
            written from `kind` in the reader's own language. */}
        {task.kind === "service_overseer_visits" ? (
          <Pressable
            onPress={() => router.push("/cart/service-overseer" as never)}
            hitSlop={6}
          >
            <Text style={styles.openScreen}>
              {t("serviceOverseer.openFromTask")}
            </Text>
          </Pressable>
        ) : null}

        {/* «Who conducts the meeting with the pioneers»: set it there. */}
        {task.kind === "pioneer_meeting" ? (
          <Pressable
            onPress={() =>
              router.push("/service-reports/pioneer-meetings?new=1" as never)
            }
            hitSlop={6}
          >
            <Text style={styles.openScreen}>{t("pioneerMeeting.fromTask")}</Text>
          </Pressable>
        ) : null}

        {/* Before an assembly: the chairman's item — on his list, or taken off. */}
        {task.kind === "assembly_screens" && task.kindPeriod ? (
          <ScreensLine date={task.kindPeriod} />
        ) : null}

        {/* Before a regional convention: what the 15 minutes hold. */}
        {task.kind === "campaign_part" ? (
          <Text style={styles.openScreen}>{t("announcements.screens.campaignHint")}</Text>
        ) : null}

        {/* «Замена назначений»: whose, and what is still his — read live. */}
        {task.kind === "inactive_holds" ? (
          <InactiveHoldsLines taskId={task.id} />
        ) : null}

        {/* «Возможно, одна и та же карточка»: the two cards and the answers. */}
        {task.kind === "possible_duplicate" ? (
          <PossibleDuplicateLines taskId={task.id} />
        ) : null}

        {/* «Указать время и место Вечери»: what is missing, and its page. */}
        {task.kind === "memorial_details" && task.kindPeriod ? (
          <MemorialDetailsLine date={task.kindPeriod} />
        ) : null}

        {/* «Кампания приглашения на Вечерю»: what it does, and the door. */}
        {task.kind === "memorial_campaign" &&
        task.kindPeriod &&
        task.status === "open" ? (
          <MemorialCampaignLine date={task.kindPeriod} />
        ) : null}

        {/* «Администратор не старейшина»: whose account. */}
        {task.kind === "admin_not_elder" ? (
          <AdminNotElderLine taskId={task.id} />
        ) : null}

        {/* The draft month waits on its own page: check it, publish it. */}
        {task.kind === "field_service_month" ? (
          <Pressable
            onPress={() => router.push("/cart/field-service" as never)}
            hitSlop={6}
          >
            <Text style={styles.openScreen}>
              {t("fieldService.draft.openFromTask")}
            </Text>
          </Pressable>
        ) : null}

        {/* Who closed it. The columns were there from the first day and the
            screen never showed them, so «сделано» named no one. */}
        {task.status === "done" && task.doneByName ? (
          <Text style={styles.closedBy}>
            {t("tasks.closedBy", { name: task.doneByName })}
          </Text>
        ) : null}

        {/* Two lines on the card, and the whole of it a tap away. A quoted
            instruction runs to a paragraph, and the card is a list, not a
            reading page — but «…» with no way to finish the sentence is worse
            than either. */}
        {task.details ? (
          <>
            <Text
              style={styles.details}
              numberOfLines={expandedDetails[task.id] ? undefined : 2}
            >
              {task.details}
            </Text>
            {task.details.length > 110 ? (
              <Pressable
                onPress={() =>
                  setExpandedDetails((m) => ({
                    ...m,
                    [task.id]: !m[task.id],
                  }))
                }
                hitSlop={6}
              >
                <Text style={styles.detailsToggle}>
                  {expandedDetails[task.id]
                    ? t("tasks.collapseDetails")
                    : t("tasks.expandDetails")}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : null}

        {who ? (
          <View style={styles.whoRow}>
            <Ionicons
              name={byNameOnly(task) ? "person-outline" : "people-outline"}
              size={14}
              color={byNameOnly(task) ? "#64748b" : "#0369a1"}
            />
            <Text style={[styles.who, !byNameOnly(task) && styles.whoBody]}>
              {who}
            </Text>
          </View>
        ) : null}

        {/* Each marks its own: how far it has got, as a bar and in words. */}
        {task.status === "open" &&
        task.completion === "each" &&
        (task.progress?.of ?? 0) > 1 ? (
          <Progress done={task.progress!.done} of={task.progress!.of} />
        ) : null}
      </Pressable>
    );
  };

  /**
   * Three groups, in the order a person worries about them.
   *
   * A flat list makes the reader compare dates himself; a heading answers
   * «when» before he starts. Empty groups are left out — here a heading with
   * nothing under it would say nothing, unlike the agenda, where «nothing is
   * overdue» is worth reading.
   */
  const groups = (list: ElderTask[]) => {
    const weekEnd = dayjs(today).add(7, "day").format("YYYY-MM-DD");
    return [
      {
        key: "overdue",
        items: list.filter((x) => !!x.dueDate && x.dueDate < today),
      },
      {
        key: "soon",
        items: list.filter(
          (x) => !!x.dueDate && x.dueDate >= today && x.dueDate <= weekEnd,
        ),
      },
      {
        key: "later",
        items: list.filter((x) => !x.dueDate || x.dueDate > weekEnd),
      },
    ]
      .map((g) => ({
        ...g,
        // In date order inside each group, and undated last: a list a person
        // reads top to bottom should run the way time does.
        items: [...g.items].sort((a, b) => {
          if (!a.dueDate && !b.dueDate) return 0;
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return a.dueDate.localeCompare(b.dueDate);
        }),
      }))
      .filter((g) => g.items.length > 0);
  };

  const isMine = (x: ElderTask) => {
    if (!myPublisherId) return false;
    // Everybody it reaches, offices and groups included (R-12).
    if (x.recipients) return x.members?.some((p) => p.id === myPublisherId) ?? false;
    if (x.assigneeKind === "people") {
      return (
        x.assignees?.some((p) => p.id === myPublisherId) ||
        x.assigneePublisherId === myPublisherId
      );
    }
    return x.members?.some((p) => p.id === myPublisherId) ?? false;
  };
  const mine = open.filter(isMine);

  /**
   * The row it has just left stays a moment longer, ticked and struck through.
   *
   * A second and a half is the whole difference between «пропало» and «ушло
   * вот туда»: the eye follows it out. Without that the list simply jumps, and
   * a jump is what people read as loss.
   */
  const shown = (tab === "mine" ? mine : open).concat(
    // Only into the list it left: «Мои» showed a task just closed that was
    // never his (seen on the stand, 3 December 2026).
    justDone &&
      !open.some((x) => x.id === justDone.id) &&
      (tab !== "mine" || isMine(justDone))
      ? [{ ...justDone, status: "done" as const }]
      : [],
  );

  const done = doneQuery.data ?? [];
  /** In the order the list shows them: the first is chosen when none is. */
  const ordered =
    tab === "done" ? done : groups(shown).flatMap((g) => g.items);
  /** The newer of the list's copy and the last save's answer. */
  const newer = (a: ElderTask | undefined, b: ElderTask | null) =>
    !a ? (b ?? undefined) : !b ? a : a.updatedAt >= b.updatedAt ? a : b;
  const byId = (id: string) =>
    newer(
      open.find((x) => x.id === id) ?? done.find((x) => x.id === id),
      lastSaved && lastSaved.id === id ? lastSaved : null,
    );
  const selected: ElderTask | "new" | null =
    chosen === "new"
      ? "new"
      : chosen
        ? (byId(chosen) ?? null)
        : split
          ? (ordered.find((x) => x.status === "open" || tab === "done") ?? null)
          : null;
  const selectedId = selected && selected !== "new" ? selected.id : null;
  const onSaved = (saved: ElderTask | null, removedId?: string) => {
    // Not the history of a task just deleted: it would answer 404 while the
    // pane is still on it (review, 3 December 2026).
    void qc.invalidateQueries({
      queryKey: ["tasks"],
      predicate: (q) =>
        !(removedId && q.queryKey[1] === "history" && q.queryKey[2] === removedId),
    });
    setLastSaved(saved);
    // A wide screen keeps the task open; a phone closes the sheet.
    setChosen(split && saved ? saved.id : null);
  };
  const d = useTaskDraft(selected, onSaved);
  useUnsaved(d.dirty, d.save, d.discard);
  // Chosen by default and then changed: from now on it is THE chosen one, in
  // the address — or a narrower window, a tab or a refreshed list would move
  // the screen off it and drop the words (review, 3 December 2026).
  useEffect(() => {
    if (d.dirty && !chosen && selectedId) setChosen(selectedId);
  }, [d.dirty, chosen, selectedId, setChosen]);
  // Leaving the screen with unsaved words — the header's arrow, a phone's
  // back — asks the same question (review, 3 December 2026).
  const navigation = useNavigation();
  useEffect(
    () =>
      navigation.addListener("beforeRemove", (e) => {
        if (!d.dirty) return;
        e.preventDefault();
        void leave(() => navigation.dispatch(e.data.action));
      }),
    [navigation, d.dirty, leave],
  );

  const list = (
    // A tablet keeps the reading column it had: the route is a wide one now
    // for the two panes, and the list had spread across 820 with «+ Задача»
    // gone to the far corner (screens CI, 3 December 2026).
    <View style={[styles.container, !split && wideEnough && styles.readingColumn]}>
      {/* Was a collapsed «Сделанные» at the foot of the page, over an area
          that looked empty whether it was empty or merely shut. Three counts
          at the top answer the question the header only posed. */}
      <View style={styles.tabs}>
        {(["open", "mine", "done"] as const).map((k) => (
          <Pressable
            key={k}
            style={[styles.tab, tab === k && styles.tabOn]}
            // No question: a task with changes is in the address and stays
            // open beside whichever list is shown (review, 3 December 2026).
            onPress={() => setTab(k)}
          >
            <Text style={[styles.tabText, tab === k && styles.tabTextOn]}>
              {t(`tasks.tabs.${k}`)}
              {k === "open" && open.length > 0 ? ` ${open.length}` : ""}
              {k === "mine" && mine.length > 0 ? ` ${mine.length}` : ""}
              {/* One number falls, another rises: the place a task went to
                  stops being invisible. */}
              {k === "done" && (doneQuery.data ?? []).length > 0
                ? ` ${(doneQuery.data ?? []).length}`
                : ""}
            </Text>
          </Pressable>
        ))}
      </View>

      <KeyboardScroll contentContainerStyle={styles.content}>
        {tab === "done" ? (
          doneQuery.isLoading ? (
            <ActivityIndicator style={{ marginTop: 32 }} />
          ) : (doneQuery.data ?? []).length === 0 ? (
            <Text style={styles.empty}>{t("tasks.noneDone")}</Text>
          ) : (
            (doneQuery.data ?? []).map(row)
          )
        ) : openQuery.isLoading ? (
          <ActivityIndicator style={{ marginTop: 32 }} />
        ) : shown.length === 0 ? (
          <Text style={styles.empty}>
            {tab === "mine" ? t("tasks.noneMine") : t("tasks.empty")}
          </Text>
        ) : (
          groups(shown).map((g) => (
            <View key={g.key}>
              <Text
                style={[
                  styles.groupLabel,
                  g.key === "overdue" && styles.groupLate,
                ]}
              >
                {t(`tasks.groups.${g.key}`)}
              </Text>
              {g.items.map(row)}
            </View>
          ))
        )}
      </KeyboardScroll>

      {/* Beside the scroller, never inside it: a strip that lives inside a
          list appears at the foot of its CONTENT, metres below the screen. */}
      <UndoBar
        visible={!!justDone}
        message={t("tasks.markedDone")}
        onUndo={async () => {
          if (!justDone) return;
          await tasksApi.update(justDone.id, { status: "open" });
          setJustDone(null);
          invalidate();
        }}
        onDismiss={() => setJustDone(null)}
      />

      {/* A bare plus does not say what it makes, and two floating buttons at
          the same corner compete. The agenda moves to the header. On a wide
          screen «+ Задача» is in the header, beside the title. */}
      {split ? null : (
        <Pressable style={styles.fab} onPress={() => setChosen("new")}>
          <Ionicons name="add" size={20} color="#ffffff" />
          <Text style={styles.fabText}>{t("tasks.newShort")}</Text>
        </Pressable>
      )}

      {split ? null : (
        <TaskForm d={d} onClose={() => void leave(() => setChosen(null))} />
      )}
    </View>
  );

  if (!split) return list;
  return (
    <ListDetail
      list={list}
      detail={
        selected ? (
          <TaskPane
            d={d}
            onToggleDone={(task) => {
              // Chosen by default, it would slide away to the next open one.
              if (chosen !== task.id) setChosen(task.id);
              closeMut.mutate(task);
            }}
            toggling={closeMut.isPending}
          />
        ) : (
          <EmptyPane
            loading={openQuery.isLoading}
            tab={tab}
            onNew={() => setChosen("new")}
          />
        )
      }
    />
  );
}

/**
 * The right-hand pane with nothing to show (3 December 2026): not a blank
 * half of the screen, but what is true and the one thing to do next.
 */
function EmptyPane({
  loading,
  tab,
  onNew,
}: {
  loading: boolean;
  tab: "open" | "mine" | "done";
  onNew: () => void;
}) {
  const { t } = useTranslation();
  if (loading) return <ActivityIndicator style={{ marginTop: 48 }} />;
  return (
    <View style={[styles.pane, styles.emptyPane]}>
      <View style={styles.emptyIcon}>
        <Ionicons name="checkmark-done-outline" size={28} color="#0e7490" />
      </View>
      <Text style={styles.emptyTitle}>{t(`tasks.wide.empty.${tab}`)}</Text>
      <Text style={styles.emptyHint}>{t("tasks.wide.emptyHint")}</Text>
      <Pressable
        style={({ pressed }) => [styles.save, styles.emptyBtn, pressed && { opacity: 0.8 }]}
        onPress={onNew}
        accessibilityRole="button"
      >
        <Text style={styles.saveText}>{t("tasks.wide.new")}</Text>
      </Pressable>
    </View>
  );
}

/** Only brothers by name — the person icon; anything else is a body. */
function byNameOnly(task: ElderTask): boolean {
  if (task.recipients) return task.recipients.every((r) => r.kind === "publisher");
  return task.assigneeKind === "people";
}

/** «2 из 4 сделано» with a thin bar — the list's way of saying it. */
function Progress({ done, of }: { done: number; of: number }) {
  const { t } = useTranslation();
  return (
    <View style={styles.progressRow} testID="task-progress">
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.round((done / of) * 100)}%` }]} />
      </View>
      <Text style={styles.progressText}>{t("tasks.progress", { done, of })}</Text>
    </View>
  );
}

/**
 * Who has marked his part, recipient by recipient — what the body sees of
 * the doers' own «Сделано» (R-12). Shown once there is something to say:
 * several recipients, or a mark at all.
 */
function TaskMarks({ task }: { task: ElderTask }) {
  const { t, i18n } = useTranslation();
  const list = task.recipients ?? [];
  if (list.length < 2 && !list.some((r) => r.done)) return null;
  return (
    <View style={styles.marks}>
      <Text style={styles.label}>{t("tasks.marks.title")}</Text>
      {list.map((r) => (
        <View key={r.key} style={styles.markRow}>
          <Ionicons
            name={r.done ? "checkmark-circle" : "ellipse-outline"}
            size={16}
            color={r.done ? "#15803d" : "#94a3b8"}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.markTitle} numberOfLines={2}>
              {recipientTitle(r, t)}
            </Text>
            <Text style={styles.markSub} numberOfLines={2}>
              {r.done
                ? t("tasks.marks.doneBy", {
                    name: r.done.by ?? t("tasks.marks.someone"),
                    date: dayjs(r.done.at).locale(i18n.language).format("D MMMM, HH:mm"),
                  })
                : t("tasks.marks.waiting")}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

type Target = ElderTask | "new" | null;

/**
 * The task being written, wherever it is shown: in the sheet over the list on
 * a phone, or in the pane beside it on a wide screen (3 December 2026). One
 * state, one save, one «is anything unsaved» — so the two cannot drift.
 */
function useTaskDraft(
  target: Target,
  onSaved: (saved: ElderTask | null, removedId?: string) => void,
) {
  const { t } = useTranslation();
  const editing = target && target !== "new" ? target : null;
  const visible = target !== null;

  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [area, setArea] = useState<TaskArea>("other");
  const [recipients, setRecipients] = useState<TaskRecipientInput[]>([]);
  const [completion, setCompletion] = useState<TaskCompletion>("any");
  // The brothers named by themselves — what the accounts rules ask about.
  const people = useMemo(
    () =>
      recipients
        .filter((r) => r.kind === "publisher" && r.publisherId)
        .map((r) => r.publisherId as string),
    [recipients],
  );
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [dueTime, setDueTime] = useState<string>("");
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  /**
   * Why a chosen brother must not audit the accounts.
   *
   * Asked as the choice is made rather than at save time — a refusal after the
   * fact makes a person redo work he had no way of knowing was wrong. Two of
   * the three are refusals and one is advice, and the wording says which:
   * sometimes there is nobody else to ask, and the body decides.
   */
  const objectionsQuery = useQuery({
    queryKey: ["tasks", "audit-objections", people.join(",")],
    queryFn: () => taskRulesApi.auditObjections(people),
    enabled: area === "accounts" && people.length > 0,
  });
  const auditWarning = (() => {
    const found = objectionsQuery.data ?? {};
    const first = people.find((id) => found[id]);
    return first ? t(`tasks.form.audit.${found[first]}`) : null;
  })();

  const meetingsQuery = useQuery({
    queryKey: ["tasks", "meetings"],
    queryFn: () => tasksApi.meetings(),
    enabled: visible,
  });

  /** What the task held when it was opened — «unsaved» is any difference. */
  const initial = useMemo(
    () => ({
      title: editing?.title ?? "",
      details: editing?.details ?? "",
      area: editing?.area ?? ("other" as TaskArea),
      recipients: recipientsOfTask(editing),
      completion: editing?.completion ?? ("any" as TaskCompletion),
      dueTime: editing?.dueTime ?? "",
      dueDate: editing?.dueDate ?? null,
      meetingId: editing?.eldersMeetingId ?? null,
    }),
    [editing],
  );

  // Fill the form from whatever was opened, once per opening.
  const key = editing?.id ?? (target === "new" ? "new" : null);
  if (visible && key !== loadedFor) {
    setLoadedFor(key);
    setTitle(initial.title);
    setDetails(initial.details);
    setArea(initial.area);
    setRecipients(initial.recipients);
    setCompletion(initial.completion);
    setDueTime(initial.dueTime);
    setDueDate(initial.dueDate);
    setMeetingId(initial.meetingId);
  }
  if (!visible && loadedFor !== null) setLoadedFor(null);

  // Compared as they will be stored: the server trims the words and keeps the
  // recipients in its own order, so «unsaved» right after a save was a lie
  // (review, 3 December 2026).
  const dirty =
    visible &&
    loadedFor === key &&
    (title.trim() !== initial.title.trim() ||
      details.trim() !== initial.details.trim() ||
      area !== initial.area ||
      !sameRecipients(recipients, initial.recipients) ||
      completion !== initial.completion ||
      dueTime.trim() !== initial.dueTime.trim() ||
      dueDate !== initial.dueDate ||
      meetingId !== initial.meetingId);

  const saveMut = useMutation({
    // Shown in place, under the button — keep it out of the error strip.
    meta: { inlineError: true },
    mutationFn: () => {
      const input = {
        title: title.trim(),
        details: details.trim() || null,
        area,
        // Whom, all kinds in one list (R-12); the server writes the old
        // fields from it for whatever still reads them.
        recipients,
        completion,
        dueTime: dueTime.trim() || null,
        dueDate,
        eldersMeetingId: meetingId,
      };
      return editing
        ? tasksApi.update(editing.id, input)
        : tasksApi.create(input);
    },
    onSuccess: (saved) => {
      // The form shows what was stored, not what was typed.
      setTitle(saved.title ?? "");
      setDetails(saved.details ?? "");
      setDueTime(saved.dueTime ?? "");
      if (saved.recipients) setRecipients(recipientsOfTask(saved));
      if (saved.completion) setCompletion(saved.completion);
      if (editing && saved.id === editing.id) setLoadedFor(saved.id);
      onSaved(saved);
    },
  });

  const qc = useQueryClient();
  const offerUndo = useUndo();
  const removeMut = useMutation({
    mutationFn: (id: string) => tasksApi.remove(id).then(() => id),
    onSuccess: (id) => {
      onSaved(null, id);
      // The words live in the task alone: «Отменить» brings the very task
      // back (lib/undo.tsx; undo stage 1, 2 December 2026).
      offerUndo({
        message: t("undo.taskRemoved"),
        undo: async () => {
          await tasksApi.restore(id);
          await qc.invalidateQueries({ queryKey: ["tasks"] });
          await qc.invalidateQueries({ queryKey: ["me", "tasks"] });
        },
      });
    },
  });

  /** «Не сохранять»: back to what the task held when it was opened. */
  const discard = useCallback(() => setLoadedFor(null), []);

  const canSave = title.trim().length > 0 && !saveMut.isPending;
  /** For the «Сохранить изменения?» question: true when it went through. */
  const save = useCallback(async () => {
    if (title.trim().length === 0) return false;
    try {
      await saveMut.mutateAsync();
      return true;
    } catch {
      return false;
    }
  }, [saveMut, title]);

  return {
    editing,
    visible,
    title,
    setTitle,
    details,
    setDetails,
    area,
    setArea,
    recipients,
    setRecipients,
    completion,
    setCompletion,
    dueDate,
    setDueDate,
    meetingId,
    setMeetingId,
    meetings: meetingsQuery.data ?? [],
    auditWarning,
    dirty,
    canSave,
    save,
    discard,
    saveMut,
    removeMut,
  };
}

type Draft = ReturnType<typeof useTaskDraft>;

/** The fields themselves — the same in the sheet and in the pane. */
function TaskFields({ d, inline }: { d: Draft; inline?: boolean }) {
  const { t, i18n } = useTranslation();
  const editing = d.editing;
  const input = [styles.input, inline && styles.inputInline];
  return (
    <>
      <Text style={styles.label}>{t("tasks.form.title")}</Text>
      {editing?.kind ? (
        /* A calendar task is named by the app, in the reader's own language,
           from its `kind`. The stored title is a placeholder — and the form
           showed it raw, so «Обзор служения общих пионеров» opened as
           «service_year_review». Editing it changed nothing either: the list
           draws the translated name regardless. So it is shown as the settled
           fact it is. */
        <View style={styles.lockedTitle}>
          <Text style={styles.lockedTitleText}>
            {taskTitle(editing, t, i18n.language)}
          </Text>
          <Text style={styles.lockedTitleHint}>
            {t("tasks.form.calendarTitleLocked")}
          </Text>
        </View>
      ) : (
        <TextInput
          style={input}
          value={d.title}
          onChangeText={d.setTitle}
          placeholder={t("tasks.form.titlePlaceholder")}
          placeholderTextColor="#94a3b8"
        />
      )}

      <Text style={styles.label}>{t("tasks.form.area")}</Text>
      <View style={styles.chipRow}>
        {AREAS.map((a) => (
          <Pressable
            key={a}
            onPress={() => d.setArea(a)}
            style={[styles.chip, d.area === a && { backgroundColor: AREA_TINT[a] }]}
          >
            <Text style={[styles.chipText, d.area === a && styles.chipTextOn]}>
              {t(`tasks.areas.${a}`)}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>{t("tasks.form.details")}</Text>
      <TextInput
        style={[...input, styles.inputMulti]}
        value={d.details}
        onChangeText={d.setDetails}
        multiline
        placeholder={t("tasks.form.detailsPlaceholder")}
        placeholderTextColor="#94a3b8"
      />

      {/* Whom it is for — one field for every kind (R-12, 4 December 2026):
          brothers by name, an office, a group, the committee, the body. The
          offices and groups carry no names: the server reads who holds them
          today, so replacing the secretary moves the task with the office.

          The heading stood here TWICE once — two edits made months apart,
          each adding its own. One heading. */}
      <Text style={styles.label}>{t("tasks.form.assignee")}</Text>
      <TaskRecipientsField
        value={d.recipients}
        onChange={d.setRecipients}
        completion={d.completion}
        onCompletion={d.setCompletion}
        absenceDate={d.dueDate ?? undefined}
      />
      {d.auditWarning ? <Text style={styles.warn}>{d.auditWarning}</Text> : null}

      {/* Putting it on a meeting is what turns a note into work: the body
          will look at this list that evening whether or not anyone
          remembered. */}
      <Text style={styles.label}>{t("tasks.form.meeting")}</Text>
      <View style={styles.chipRow}>
        <Pressable
          onPress={() => d.setMeetingId(null)}
          style={[styles.chip, d.meetingId === null && styles.chipOnTeal]}
        >
          <Text style={[styles.chipText, d.meetingId === null && styles.chipTextOn]}>
            {t("tasks.form.noMeeting")}
          </Text>
        </Pressable>
        {d.meetings.map((m) => (
          <Pressable
            key={m.id}
            onPress={() => d.setMeetingId(m.id)}
            style={[styles.chip, d.meetingId === m.id && styles.chipOnTeal]}
          >
            <Text style={[styles.chipText, d.meetingId === m.id && styles.chipTextOn]}>
              {dayjs(m.date).format("DD.MM")}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>{t("tasks.form.due")}</Text>
      <DateField value={d.dueDate ?? undefined} onChange={(v) => d.setDueDate(v || null)} />

      {d.saveMut.isError ? (
        <Text style={styles.saveError}>{extractErrorMessage(d.saveMut.error)}</Text>
      ) : null}
    </>
  );
}

/** «Удалить», asked first. */
function DeleteTask({ d, inline }: { d: Draft; inline?: boolean }) {
  const { t } = useTranslation();
  if (!d.editing) return null;
  const editing = d.editing;
  return (
    <Pressable
      style={[styles.delete, inline && styles.deleteInline]}
      onPress={async () => {
        const ok = await confirm({
          title: t("tasks.form.deleteTitle"),
          body: t("tasks.form.deleteBody"),
          confirmLabel: t("common.delete"),
          danger: true,
        });
        if (ok) d.removeMut.mutate(editing.id);
      }}
    >
      <Text style={styles.deleteText}>{t("common.delete")}</Text>
    </Pressable>
  );
}

/** A phone and a tablet: the task in a sheet over the list. */
function TaskForm({ d, onClose }: { d: Draft; onClose: () => void }) {
  const { t } = useTranslation();

  return (
    <Sheet
      visible={d.visible}
      // Closing with words not saved asks first (3 December 2026): it used to
      // drop them without a word. The question is asked by onClose.
      onClose={onClose}
      variant="bottom"
      fills
      title={d.editing ? t("tasks.form.edit") : t("tasks.form.new")}
      closeLabel={t("common.close")}
      footer={
        <Pressable
          style={[styles.save, !d.canSave && styles.saveOff]}
          disabled={!d.canSave}
          onPress={() => d.saveMut.mutate()}
        >
          <Text style={styles.saveText}>{t("common.save")}</Text>
        </Pressable>
      }
    >
      <KeyboardScroll pad={false} contentContainerStyle={styles.formBody}>
        <TaskFields d={d} />
        <DeleteTask d={d} />
      </KeyboardScroll>
    </Sheet>
  );
}

/**
 * A wide screen: the chosen task beside the list, changed in place
 * (3 December 2026). Saving keeps it open; the list beside it updates.
 */
function TaskPane({
  d,
  onToggleDone,
  toggling,
}: {
  d: Draft;
  onToggleDone: (task: ElderTask) => void;
  toggling: boolean;
}) {
  const { t, i18n } = useTranslation();
  const editing = d.editing;

  return (
    <View style={styles.pane}>
      <View style={styles.paneHead}>
        <Text style={styles.paneTitle} numberOfLines={2}>
          {editing ? taskTitle(editing, t, i18n.language) : t("tasks.form.new")}
        </Text>
        {editing ? (
          <Pressable
            onPress={() => onToggleDone(editing)}
            disabled={toggling}
            style={({ pressed }) => [
              styles.doneBtn,
              editing.status === "done" && styles.doneBtnOn,
              pressed && { opacity: 0.7 },
            ]}
            accessibilityRole="button"
          >
            <Ionicons
              name={editing.status === "done" ? "arrow-undo-outline" : "checkmark"}
              size={16}
              color={editing.status === "done" ? "#475569" : "#15803d"}
            />
            <Text style={[styles.doneBtnText, editing.status === "done" && styles.doneBtnTextOn]}>
              {editing.status === "done" ? t("tasks.wide.reopen") : t("tasks.wide.markDone")}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <KeyboardScroll pad={false} contentContainerStyle={styles.paneBody}>
        <TaskFields d={d} inline />
        {editing ? <TaskMarks task={editing} /> : null}
        {editing ? <TaskHistory task={editing} /> : null}
      </KeyboardScroll>
      <View style={styles.paneFoot}>
        {editing && !d.dirty ? (
          // Nothing to save: said as a state, not offered as a button.
          <View style={styles.savedState}>
            <Ionicons name="checkmark" size={16} color="#15803d" />
            <Text style={styles.savedStateText}>{t("tasks.wide.saved")}</Text>
          </View>
        ) : (
          <Pressable
            style={[styles.save, styles.saveInline, !d.canSave && styles.saveOff]}
            disabled={!d.canSave}
            onPress={() => d.saveMut.mutate()}
            accessibilityRole="button"
          >
            <Text style={styles.saveText}>{t("common.save")}</Text>
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        <DeleteTask d={d} inline />
      </View>
    </View>
  );
}

/**
 * «История»: who set the task and the last changes, from the journal — one
 * line, newest first (3 December 2026). The words of a task are never in the
 * journal, so a change of words alone is not here either.
 */
function TaskHistory({ task }: { task: ElderTask }) {
  const id = task.id;
  const { t, i18n } = useTranslation();
  const q = useQuery({
    queryKey: ["tasks", "history", id],
    queryFn: () => tasksApi.history(id),
    retry: false,
  });
  const rows = (q.data ?? []).filter((r) => r.action === "CREATE" || r.action === "UPDATE");
  const day = (iso: string) => dayjs(iso).locale(i18n.language).format("D MMMM");
  const who = (r: { by: string | null; byApp: boolean }) =>
    r.byApp ? t("tasks.history.app") : (r.by ?? t("tasks.history.someone"));
  const FIELDS = ["dueDate", "dueTime", "status", "area", "assignees", "assigneeKind"];
  /**
   * When it was set comes from the task itself; who — from the journal. A task
   * the app raises on its own is not journalled when it is made (seen on the
   * live data, 3 December 2026), and one made before the journal (30
   * September) has no line at all: then the date alone, or «приложением».
   */
  const logged = rows.find((r) => r.action === "CREATE");
  const created = logged ?? {
    at: task.createdAt,
    by: null,
    byApp: !!task.kind,
  };
  // The same fields moved by the same person on the same day read as one
  // change: a deadline nudged three times that evening is «изменено: срок».
  const seen = new Set<string>();
  const changes = rows
    .filter((r) => r.action === "UPDATE" && r.fields.some((f) => FIELDS.includes(f)))
    .filter((r) => {
      const k = `${[...r.fields].sort().join(",")}|${day(r.at)}|${who(r)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 3);
  const parts: string[] = [];
  parts.push(
    created.byApp
      ? t("tasks.history.createdByApp", { date: day(created.at) })
      : created.by
        ? t("tasks.history.created", { date: day(created.at), who: created.by })
        : t("tasks.history.createdOn", { date: day(created.at) }),
  );
  for (const c of changes) {
    const what = [...new Set(c.fields.filter((f) => FIELDS.includes(f)).map((f) =>
      f === "assigneeKind" ? "assignees" : f,
    ))]
      .map((f) => t(`tasks.history.field.${f}`))
      .join(", ");
    parts.push(t("tasks.history.changed", { what, date: day(c.at), who: who(c) }));
  }
  return (
    <>
      <Text style={styles.label}>{t("tasks.history.title")}</Text>
      <Text style={styles.history}>{parts.join(" · ")}</Text>
    </>
  );
}

const styles = StyleSheet.create({
  progressRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  progressTrack: {
    flex: 1,
    maxWidth: 160,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#e2e8f0",
    overflow: "hidden",
  },
  progressFill: { height: 5, borderRadius: 3, backgroundColor: "#0e7490" },
  progressText: { fontFamily: "Manrope_600SemiBold", fontSize: 12.5, color: "#0e7490" },
  marks: { marginTop: 8, gap: 8 },
  markRow: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  markTitle: { fontFamily: "Manrope_600SemiBold", fontSize: 13.5, color: "#0f172a" },
  markSub: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#64748b", marginTop: 1 },
  container: { flex: 1, backgroundColor: "#f1f5f9" },
  // READING_WIDTH less the frame's own padding of 16 a side, as the profile.
  readingColumn: { width: "100%", maxWidth: READING_WIDTH - 32, alignSelf: "center" },
  cardSelected: { borderColor: "#0e7490", borderWidth: 2, padding: 13 },
  pane: {
    flex: 1,
    backgroundColor: "#fff",
    borderLeftWidth: 1,
    borderLeftColor: "#e2e8f0",
  },
  paneHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 24,
    paddingTop: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  paneTitle: {
    flex: 1,
    fontSize: 19,
    color: "#0f172a",
    fontFamily: "Manrope_700Bold",
  },
  paneBody: { paddingHorizontal: 24, paddingBottom: 32, gap: 6, maxWidth: 720 },
  paneFoot: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
  },
  doneBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#bbf7d0",
    backgroundColor: "#f0fdf4",
  },
  doneBtnOn: { borderColor: "#e2e8f0", backgroundColor: "#f8fafc" },
  doneBtnText: { fontSize: 13.5, color: "#15803d", fontFamily: "Manrope_700Bold" },
  doneBtnTextOn: { color: "#475569" },
  saveInline: { paddingHorizontal: 28 },
  savedState: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 13,
    paddingHorizontal: 4,
  },
  savedStateText: { fontSize: 14.5, color: "#15803d", fontFamily: "Manrope_600SemiBold" },
  saveError: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#b91c1c",
    marginTop: 12,
  },
  inputInline: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
  },
  history: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#64748b",
    lineHeight: 19,
  },
  emptyPane: { alignItems: "center", justifyContent: "center", padding: 32 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#ecfeff",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 17,
    color: "#0f172a",
    fontFamily: "Manrope_700Bold",
    textAlign: "center",
  },
  emptyHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 14,
    color: "#64748b",
    lineHeight: 20,
    textAlign: "center",
    marginTop: 6,
    maxWidth: 380,
  },
  emptyBtn: { marginTop: 18, paddingHorizontal: 28 },
  tabs: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
    maxWidth: 752,
    width: "100%",
    alignSelf: "center",
  },
  tab: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  tabOn: { backgroundColor: "#0e7490", borderColor: "#0e7490" },
  tabText: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b" },
  tabTextOn: { color: "#fff", fontFamily: "Manrope_600SemiBold" },
  groupLabel: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: "#64748b",
    marginTop: 6,
    marginBottom: 6,
    maxWidth: 720,
    width: "100%",
    alignSelf: "center",
  },
  groupLate: { color: "#A32D2D" },
  content: { padding: 16, paddingBottom: 96, gap: 10 },
  lateCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    padding: 11,
    borderRadius: 12,
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
  },
  lateText: { fontSize: 13.5, color: "#78350f", fontFamily: "Manrope_600SemiBold" },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  tag: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  tagText: { fontFamily: "Manrope_400Regular", fontSize: 12 },
  whoRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 9 },
  who: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b", flex: 1 },
  whoBody: { color: "#0369a1" },
  cardLate: { borderColor: "#F09595" },
  card: {
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#e8edf3",
    // A card on a wide browser window stretched the whole way and left the
    // title alone on a line metres from its own chips.
    maxWidth: 720,
    width: "100%",
    alignSelf: "center",
  },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 9 },
  areaDot: { width: 9, height: 9, borderRadius: 999 },
  title: {
    flex: 1,
    fontSize: 15,
    color: "#0f172a",
    fontFamily: "Manrope_700Bold",
  },
  titleDone: { color: "#94a3b8", textDecorationLine: "line-through" },
  check: {
    width: 26,
    height: 26,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: "#cbd5e1",
    alignItems: "center",
    justifyContent: "center",
  },
  /** Filled and green: done is a state, not a different picture. */
  checkOn: { backgroundColor: "#15803d", borderColor: "#15803d" },
  checkPressed: { opacity: 0.6, transform: [{ scale: 0.92 }] },
  cardDone: { backgroundColor: "#fbfdfc", borderColor: "#d7e6dd" },
  area: { fontSize: 12, color: "#64748b", marginLeft: 18 },
  // The 18pt indent belonged to the coloured dot that used to sit before the
  // title. The dot became a labelled chip and the indent was left behind,
  // holding the detail line out of line with everything above it.
  details: { fontFamily: "Manrope_400Regular", fontSize: 13.5, color: "#475569", lineHeight: 20, marginTop: 8 },
  detailsToggle: {
    fontSize: 12.5,
    color: "#0369a1",
    fontFamily: "Manrope_600SemiBold",
    marginTop: 4,
  },
  closedBy: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#64748b", marginTop: 8 },
  lockedTitle: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  lockedTitleText: {
    fontSize: 15,
    color: "#0f172a",
    fontFamily: "Manrope_600SemiBold",
  },
  lockedTitleHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: "#94a3b8",
    lineHeight: 17,
    marginTop: 4,
  },
  openScreen: {
    fontSize: 13.5,
    color: "#0369a1",
    fontFamily: "Manrope_600SemiBold",
    marginTop: 10,
  },
  metaRow: { flexDirection: "row", gap: 12, flexWrap: "wrap" },
  meta: { fontSize: 12.5, color: "#475569" },
  metaLate: { color: "#b45309", fontFamily: "Manrope_700Bold" },
  empty: { fontFamily: "Manrope_400Regular", fontSize: 14, color: "#64748b", textAlign: "center", marginTop: 32 },
  doneToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 12,
    marginTop: 6,
  },
  doneToggleText: {
    fontSize: 13.5,
    color: "#0369a1",
    fontFamily: "Manrope_700Bold",
  },
  fab: {
    position: "absolute",
    right: 18,
    bottom: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 999,
    backgroundColor: "#0e7490",
  },
  fabText: { color: "#fff", fontSize: 14, fontFamily: "Manrope_600SemiBold" },
  agendaBtn: {
    position: "absolute",
    left: 18,
    bottom: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#e0f2fe",
    borderRadius: 999,
    paddingVertical: 10,
    paddingHorizontal: 15,
  },
  agendaText: {
    fontSize: 13.5,
    color: "#0369a1",
    fontFamily: "Manrope_700Bold",
  },
  formBody: { padding: 16, gap: 6, paddingBottom: 40 },
  warn: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#92400e",
    backgroundColor: "#fffbeb",
    borderColor: "#fde68a",
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginTop: 8,
    lineHeight: 18,
  },
  hint: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b", marginTop: 6, lineHeight: 18 },
  label: {
    fontSize: 11.5,
    color: "#94a3b8",
    fontFamily: "Manrope_700Bold",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    // Air above each heading rather than an even trickle between everything:
    // it is what turns eight fields into four readable sections.
    marginTop: 20,
    marginBottom: 6,
  },
  input: {
    fontFamily: "Manrope_400Regular",
    backgroundColor: "#fff",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: "#0f172a",
  },
  /* Long details are the norm here, not the exception: an instruction quoted
     in full runs to a paragraph, and reading it four lines at a time through a
     scrolling window is how a detail gets missed. */
  inputMulti: {
    minHeight: 150,
    maxHeight: 320,
    textAlignVertical: "top",
    lineHeight: 21,
    fontSize: 14.5,
  },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: "#e2e8f0",
  },
  chipText: { fontSize: 13, color: "#334155", fontFamily: "Manrope_600SemiBold" },
  chipOnTeal: { backgroundColor: "#0e7490" },
  chipTextOn: { color: "#fff" },
  save: {
    backgroundColor: "#0e7490",
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  saveOff: { backgroundColor: "#cbd5e1" },
  saveText: {
    color: "#fff",
    fontSize: 15,
    fontFamily: "Manrope_700Bold",
  },
  delete: { marginTop: 22, alignItems: "center", paddingVertical: 12 },
  deleteInline: { marginTop: 0, paddingHorizontal: 12 },
  deleteText: { color: "#dc2626", fontSize: 14, fontFamily: "Manrope_600SemiBold" },
});
