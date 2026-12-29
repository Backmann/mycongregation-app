import { useBottomRoom } from "./Sheet";
import { CLOSING_PRAYER_PART, closingPrayerOf } from "../lib/closing-prayer";
import { useWeekRows } from "../lib/useWeekRows";
import { KeyboardScroll } from "./KeyboardScroll";
import { useEffect, useMemo, useState } from "react";
import { confirm } from "./ConfirmHost";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { FormField } from "./FormField";
import { FormSection } from "./FormSection";
import { CollapsibleSection } from "./CollapsibleSection";
import { FormChips } from "./FormChips";
import { PublisherSelector } from "./PublisherSelector";
import { PublicTalkSelector } from "./PublicTalkSelector";
import { EventOnDateNotice } from "./EventOnDateNotice";
import { formatWeekRange } from "../lib/week-range";
import { useMeetingDate } from "../lib/useMeetingDate";
import { parseISODate } from "../lib/dates";
import {
  AssignmentStatus,
  CircuitOverseer,
  CreateAssignmentInput,
  EventType,
  extractErrorMessage,
  localNeedsApi,
  LocalNeedsTopic,
  PublicTalk,
  PublisherActivity,
  publisherActivityApi,
  visitingSpeakersApi,
} from "../lib/api";
import {
  getPartDef,
  PARTS_BY_EVENT,
  skillCapabilityFromTitle,
} from "../lib/parts";
import { ministryKind, pickerGuideline } from "../lib/meeting-guidelines";
import { isStudentItem, type RankInput } from "../lib/picker-rank";

import { usePermissions } from "../lib/permissions";
import { useAllPublishers } from "../lib/useAllPublishers";
import { GuestSpeakerField } from "./GuestSpeakerField";
import { QuickReplaceSheet } from "./QuickReplaceSheet";
import { useTranslation } from "react-i18next";
import { Toast } from "./ErrorToast";

type PickerRankProp = Pick<
  RankInput,
  "mode" | "partId" | "partKeys" | "otherId" | "noTurn" | "onlyDiscussion"
>;


interface Props {
  initial?: Partial<CreateAssignmentInput>;
  /**
   * The id of the assignment being edited, when there is one.
   *
   * Passing it is what lets a local-needs topic remember WHICH part it became,
   * so the app can release it by itself if the part is later changed to
   * something else. On the "new" screen there is no id yet, and the topic is
   * simply marked for the week.
   */
  assignmentId?: string;
  onSubmit: (data: CreateAssignmentInput) => Promise<unknown>;
  /** When set, edits save instantly (pickers) or debounced (text). */
  onInstantSave?: (patch: Partial<CreateAssignmentInput>) => Promise<unknown>;
  onCancel?: () => void;
  isSubmitting: boolean;
  submitLabel?: string;
  /** When true, weekStartDate / eventType / partKey become read-only. */
  lockIdentity?: boolean;
  /** When true the whole form is non-interactive and the actions are hidden. */
  readOnly?: boolean;
  /**
   * Circuit overseer for this week (when it is a CO-visit week), used to offer
   * the overseer as a prayer participant and to label his talks. Null otherwise.
   */
  circuitOverseer?: { displayName: string; role?: string | null } | null;
  /** Manager-only picker to switch the visiting overseer for the whole week
   * (updates the CO-visit event snapshot, so both meetings reflect it). */
  coPicker?: AssignmentFormCoPicker | null;
  /** The weekend talk line's own journal entry «К нам», when it has one. */
  talkExchangeId?: string | null;
}

export interface AssignmentFormCoPicker {
  overseers: CircuitOverseer[];
  current: { firstName: string; lastName: string };
  pending: boolean;
  onPick: (c: CircuitOverseer) => void;
}

// EVENT_TYPE_OPTIONS, STATUS_OPTIONS, SPEAKER_TYPE_OPTIONS moved inside component (i18n)

export function AssignmentForm({
  initial,
  assignmentId,
  onSubmit,
  onInstantSave,
  onCancel,
  isSubmitting,
  submitLabel,
  lockIdentity,
  readOnly,
  circuitOverseer,
  coPicker,
  talkExchangeId,
}: Props) {
  const { t, i18n } = useTranslation();
  const autosave = !!onInstantSave;
  const [instantSaving, setInstantSaving] = useState(false);
  const [instantSavedAt, setInstantSavedAt] = useState<number | null>(null);
  const [instantError, setInstantError] = useState<string | null>(null);
  // useState initializer: a stable box that survives re-renders (no useRef
  // needed, keeps the import surface untouched).
  const debounceBox = useState(() => ({
    timer: null as ReturnType<typeof setTimeout> | null,
    pending: null as Partial<CreateAssignmentInput> | null,
    // The save of the part the pending edit was typed into: closing the
    // window before the debounce fired used to save the text with whatever
    // part was open by then — or throw on none (programme audit, 20
    // November 2026).
    save: null as ((p: Partial<CreateAssignmentInput>) => Promise<unknown>) | null,
  }))[0];
  const instant = async (patch: Partial<CreateAssignmentInput>) => {
    if (!onInstantSave) return;
    setInstantSaving(true);
    setInstantError(null);
    try {
      await onInstantSave(patch);
      setInstantSavedAt(Date.now());
    } catch (e) {
      setInstantError(extractErrorMessage(e));
    } finally {
      setInstantSaving(false);
    }
  };
  const queueInstant = (patch: Partial<CreateAssignmentInput>) => {
    if (!onInstantSave) return;
    debounceBox.pending = { ...(debounceBox.pending ?? {}), ...patch };
    debounceBox.save = onInstantSave;
    if (debounceBox.timer) clearTimeout(debounceBox.timer);
    debounceBox.timer = setTimeout(() => {
      const p = debounceBox.pending;
      debounceBox.pending = null;
      debounceBox.timer = null;
      if (p) void instant(p);
    }, 1200);
  };
  // Save any pending edit immediately when a field loses focus, so a quick
  // edit-then-close (e.g. clearing the manual theme) is never lost to the
  // debounce window. Runs while the sheet is still open (assignment present).
  const flushInstant = () => {
    if (debounceBox.timer) {
      clearTimeout(debounceBox.timer);
      debounceBox.timer = null;
    }
    const p = debounceBox.pending;
    const save = debounceBox.save ?? onInstantSave;
    debounceBox.pending = null;
    if (p && save) void save(p);
  };
  // Closed with an edit still waiting: it is saved, to its own part.
  useEffect(
    () => () => flushInstant(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const effectiveSubmitLabel = submitLabel ?? t("common.save");
  const EVENT_TYPE_OPTIONS: { value: EventType; label: string }[] = [
    { value: "midweek", label: t("assignments.eventTypeShort.midweek") },
    { value: "weekend", label: t("assignments.eventTypeShort.weekend") },
    { value: "cleaning", label: t("assignments.eventTypeShort.cleaning") },
    { value: "av_duty", label: t("assignments.eventTypeShort.av_duty") },
    {
      value: "public_witnessing",
      label: t("assignments.eventTypeShort.public_witnessing"),
    },
  ];
  const STATUS_OPTIONS: { value: AssignmentStatus; label: string }[] = [
    { value: "draft", label: t("assignments.status.draft") },
    { value: "published", label: t("assignments.status.published") },
    { value: "cancelled", label: t("assignments.status.cancelled") },
  ];
  const SPEAKER_TYPE_OPTIONS: { value: "local" | "invited"; label: string }[] =
    [
      { value: "local", label: t("assignments.speakerType.local") },
      { value: "invited", label: t("assignments.speakerType.invited") },
    ];
  const [form, setForm] = useState<CreateAssignmentInput>({
    weekStartDate: initial?.weekStartDate ?? "",
    eventType: initial?.eventType ?? "midweek",
    partKey: initial?.partKey ?? "",
    partOrder: initial?.partOrder ?? 0,
    partTitle: initial?.partTitle ?? "",
    partDurationMin: initial?.partDurationMin,
    publisherId: initial?.publisherId ?? null,
    assistantPublisherId: initial?.assistantPublisherId ?? null,
    status: initial?.status ?? "draft",
    notes: initial?.notes ?? "",
    publicTalkId: initial?.publicTalkId ?? null,
    speakerName: initial?.speakerName ?? null,
    speakerCongregation: initial?.speakerCongregation ?? null,
  });

  // For public_talk_speaker only: 'local' = use publisherId, 'invited' = use speakerName
  const [speakerType, setSpeakerType] = useState<"local" | "invited">(
    initial?.speakerName ? "invited" : "local",
  );

  const [error, setError] = useState<string | null>(null);

  const update = <K extends keyof CreateAssignmentInput>(
    key: K,
    value: CreateAssignmentInput[K],
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  // ---- Local Needs: insert a planned topic into a "Living as Christians" part ----
  const qc = useQueryClient();

  const speakersQuery = useQuery({
    queryKey: ["visiting-speakers"],
    queryFn: () => visitingSpeakersApi.list(),
    // Нужен и для замены, и для подсказок при наборе имени.
    enabled: form.partKey === "public_talk_speaker",
  });

  const perms = usePermissions();
  const { canManageLocalNeeds } = perms;
  const [quickReplaceOpen, setQuickReplaceOpen] = useState(false);
  // The weekend's closing prayer: the speaker prays, this part is the second
  // brother's (R-87). In the visit's week the overseer closes the meeting.
  const weekRows = useWeekRows(form.weekStartDate, form.partKey === CLOSING_PRAYER_PART);
  const closing = weekRows && !circuitOverseer ? closingPrayerOf(weekRows) : null;
  const allPublishersQuery = useAllPublishers({
    enabled: form.partKey === "public_talk_speaker" || closing?.who === "ours",
  });
  /**
   * The repertoire of the speaker of this public talk (1 December 2026): our
   * brother's from his card, a guest's from his — the talk picker puts it
   * first. A guest typed by name only, with no card, has none.
   */
  const speakerRepertoire = useMemo(() => {
    if (form.partKey !== "public_talk_speaker") return [];
    if (speakerType === "invited") {
      return (
        (speakersQuery.data ?? []).find((sp) => sp.id === form.visitingSpeakerId)
          ?.talkNumbers ?? []
      );
    }
    return (
      (allPublishersQuery.data?.data ?? []).find((p) => p.id === form.publisherId)
        ?.publicTalkNumbers ?? []
    );
  }, [
    form.partKey,
    form.visitingSpeakerId,
    form.publisherId,
    speakerType,
    speakersQuery.data,
    allPublishersQuery.data,
  ]);
  const [lnPickerOpen, setLnPickerOpen] = useState(false);
  // Lifted above the keyboard (2 November 2026): edge to edge on Android, a
  // field in this window was otherwise covered by it.
  const bottomRoom = useBottomRoom();
  const isLivingChristians = (form.partKey ?? "").startsWith(
    "living_christians",
  );
  const [lnSearch, setLnSearch] = useState("");
  const lnQuery = useQuery({
    // Everything, not only the planned ones. The question a person has while
    // choosing is «а не было ли уже такого» — and the answer used to be
    // unavailable at exactly the moment it was needed.
    queryKey: ["local-needs", "picker"],
    queryFn: () => localNeedsApi.list(),
    // Also for any Christian-life part: one that holds a topic is given by an
    // elder only (guidelines п. 16), and its title no longer says so.
    enabled: lnPickerOpen || isLivingChristians,
    retry: false,
  });
  const markUsedMut = useMutation({
    mutationFn: (id: string) =>
      localNeedsApi.markUsed(id, {
        week: form.weekStartDate || undefined,
        assignmentId,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["local-needs"] }),
  });
  const applyLocalNeed = async (topic: LocalNeedsTopic) => {
    setLnPickerOpen(false);
    update("partTitle", topic.title);
    if (topic.speakerPublisherId) update("publisherId", topic.speakerPublisherId);
    // The part is saved FIRST, then the topic told which part it became: in
    // parallel the server could read the part's old brother and record him
    // as the speaker (review, 20 November 2026).
    await instant({
      partTitle: topic.title,
      ...(topic.speakerPublisherId ? { publisherId: topic.speakerPublisherId } : {}),
    });
    if (form.weekStartDate) markUsedMut.mutate(topic.id);
  };

  const activityQuery = useQuery({
    // Half a year back and the planned weeks ahead (20 November 2026): a
    // person's student parts come every 7 weeks, a pair repeated after
    // 15–17, and the programme stands 11 weeks ahead.
    queryKey: ["publisher-activity", form.weekStartDate, "rank"],
    queryFn: () =>
      publisherActivityApi.getActivity({
        weekStart: form.weekStartDate,
        weeks: 26,
        ahead: 12,
      }),
    staleTime: 60 * 1000,
    enabled: !!form.weekStartDate,
  });
  const meetingDate = useMeetingDate(form.weekStartDate, form.eventType);
  const activityById = new Map<string, PublisherActivity>();
  for (const a of activityQuery.data ?? []) activityById.set(a.publisherId, a);

  const partDef = getPartDef(form.partKey);
  const isPublicTalkSpeaker = form.partKey === "public_talk_speaker";


  // Apply-Yourself "Talk" (Речь) is delivered solo — no householder/assistant,
  // unlike the ministry demonstrations. Detect it from the title-derived skill.
  // We check the title on ANY ministry part that would otherwise show an
  // assistant, because the positional key (apply_yourself_1..4) varies and a
  // talk can land on any of those slots.
  const titleSkill = skillCapabilityFromTitle(form.partTitle);
  // The midweek guidelines (20 November 2026): who may take the part at all,
  // and whether it has an assistant — a student talk and a discussion have
  // none.
  const holdsTopic =
    isLivingChristians &&
    !!assignmentId &&
    (lnQuery.data ?? []).some((topic) =>
      (topic.uses ?? []).some((u) => u.assignmentId === assignmentId),
    );
  const baseGuideline = pickerGuideline(form.partKey, form.partTitle);
  const guideline =
    holdsTopic && baseGuideline
      ? { ...baseGuideline, leadAppointments: ["elder"] as const }
      : baseGuideline;
  const isStudentTalk =
    !!partDef?.hasAssistant &&
    (titleSkill === "fs_talk" || !!guideline?.noAssistant);
  const showAssistant = !!partDef?.hasAssistant && !isStudentTalk;
  // A student TALK has one participant: if the workbook title marks this
  // part as a talk, any previously stored assistant is cleared on open —
  // in a draft only. On a published part merely opening the sheet told the
  // assistant he had been taken off (sync audit L11, 24 October 2026).
  useEffect(() => {
    if (
      isStudentTalk &&
      form.assistantPublisherId &&
      form.status !== "published"
    ) {
      update("assistantPublisherId", null);
      void instant({ assistantPublisherId: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStudentTalk]);

  // ---- Circuit-overseer visit week: CO talks + CO-led prayers ----
  const PRAYER_KEYS = [
    "midweek_opening_prayer",
    "midweek_closing_prayer",
    "weekend_opening_prayer",
    "weekend_closing_prayer",
  ];
  const isPrayer = PRAYER_KEYS.includes(form.partKey ?? "");
  const isCoTalk =
    form.partKey === "co_service_talk" || form.partKey === "co_concluding_talk";
  const isCoWeek = !!circuitOverseer;
  const coName = circuitOverseer?.displayName?.trim() || null;
  const coRole =
    circuitOverseer?.role === "substitute" ? "substitute" : "overseer";
  const coRoleWord = t(`assignments.form.coRole.${coRole}`);
  const coRoleShort = t(`assignments.form.coRoleShort.${coRole}`);
  const coNoteBlock = (
    <View style={styles.coSpeakerNote}>
      <Ionicons name="person" size={16} color="#6d28d9" />
      <Text style={styles.coSpeakerText}>
        {coName
          ? t("assignments.form.coSpeaker", { role: coRoleWord, name: coName })
          : t("assignments.form.coSpeakerNoName", { role: coRoleWord })}
      </Text>
    </View>
  );
  const coPickerBlock =
    coPicker && coPicker.overseers.length > 0 ? (
      <View style={styles.coPickerWrap}>
        <Text style={styles.coPickerLabel}>
          {t("circuitOverseer.pickLabel")}
        </Text>
        <View style={styles.coChips}>
          {coPicker.overseers.map((c) => {
            const active =
              c.firstName === coPicker.current.firstName &&
              c.lastName === coPicker.current.lastName;
            return (
              <Pressable
                key={c.id}
                disabled={coPicker.pending}
                onPress={() => coPicker.onPick(c)}
                style={[styles.coChip, active && styles.coChipActive]}
              >
                <Text
                  style={[styles.coChipText, active && styles.coChipTextActive]}
                >
                  {c.firstName} {c.lastName}
                  {c.role === "substitute"
                    ? ` · ${t("circuitOverseer.roleSubstitute")}`
                    : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    ) : null;
  // 'co' = the prayer is said by the circuit overseer (stored in speakerName).
  const [prayerBy, setPrayerBy] = useState<"local" | "co">(
    initial?.speakerName ? "co" : "local",
  );
  const PRAYER_BY_OPTIONS: { value: "local" | "co"; label: string }[] = [
    { value: "local", label: t("assignments.form.prayerBy.local") },
    {
      value: "co",
      label: coName
        ? t("assignments.form.prayerBy.co", {
            role: coRoleShort,
            name: coName,
          })
        : t("assignments.form.prayerBy.coShort", { role: coRoleShort }),
    },
  ];
  const handlePrayerByChange = (v: "local" | "co") => {
    setPrayerBy(v);
    if (v === "co") {
      update("speakerName", coName);
      update("publisherId", null);
      void instant({ speakerName: coName, publisherId: null });
    } else {
      update("speakerName", null);
      void instant({ speakerName: null });
    }
  };
  // Apply-Yourself parts are numbered positionally, but the real skill is in
  // the title — prefer that so the picker filters by the correct capability.
  const titleCap = (form.partKey ?? "").startsWith("apply_yourself")
    ? titleSkill
    : null;
  // Every "Living as Christians" part — the numbered ones and any manually
  // added extra — is gated by the dedicated christian_life capability, so the
  // conductor picker shows only brothers marked for it in the publisher card.
  const christianLifeCap = (form.partKey ?? "").startsWith("living_christians")
    ? "christian_life"
    : null;
  // A discussion is no student part: its leader is chosen among the elders
  // and servants by the guidelines, not by a student's skill (review of
  // 20 November 2026 — the skill emptied the list).
  const isGuidedDiscussion =
    !!guideline?.noAssistant && !!guideline?.leadAppointments;
  const requiredCap = isGuidedDiscussion
    ? undefined
    : (titleCap ?? christianLifeCap ?? partDef?.requiredCapability);
  const requiredAssistantCap =
    titleCap ??
    partDef?.requiredAssistantCapability ??
    partDef?.requiredCapability;
  const requiredSkillLabel = requiredCap
    ? // The mark is named after the opening prayer; at the closing one it misled.
      form.partKey === CLOSING_PRAYER_PART
      ? t("closingPrayer.mark")
      : t(`capabilities.items.${requiredCap}`)
    : null;

  // Equivalent keys for "last did this part" suggestions: the whole
  // apply-yourself family counts as one part; everything else is exact.
  const suggestionPartKeys = useMemo(() => {
    const key = form.partKey?.trim();
    if (!key) return [];
    if (key.startsWith("apply_yourself")) {
      const family = (PARTS_BY_EVENT.midweek ?? [])
        .map((p) => p.key)
        .filter((k) => k.startsWith("apply_yourself"));
      return family.length > 0 ? family : [key];
    }
    return [key];
  }, [form.partKey]);

  // The order of the pickers (lib/picker-rank.ts, 20 November 2026): the
  // midweek's student parts by the student's own history and the pair; every
  // other part in turn, by the same part.
  // One answer to «is this a student part» — the order's own (review, 20
  // November 2026: a second rule here could drift from it).
  const isStudentPart = isStudentItem({
    weekStartDate: form.weekStartDate ?? "",
    eventType: form.eventType ?? "",
    kind: "part",
    partKey: form.partKey ?? "",
    partTitle: form.partTitle ?? null,
  });
  const pickerRank = (side: "lead" | "assistant"): PickerRankProp | null => {
    if (!form.weekStartDate) return null;
    if (isStudentPart)
      return side === "lead"
        ? {
            mode: "student-lead",
            partId: assignmentId ?? null,
            otherId: showAssistant ? (form.assistantPublisherId ?? null) : null,
          }
        : {
            mode: "student-assistant",
            partId: assignmentId ?? null,
            otherId: form.publisherId ?? null,
          };
    if (suggestionPartKeys.length === 0) return null;
    const key = form.partKey ?? "";
    return {
      mode: "rotation",
      partId: assignmentId ?? null,
      // Christian life is one turn, whichever of its parts (review, 20 Nov).
      partKeys: key.startsWith("living_christians")
        ? ["living_christians_1", "living_christians_2", "living_christians_extra"]
        : suggestionPartKeys,
      // A discussion counts only the discussions among the ministry parts.
      onlyDiscussion: key.startsWith("apply_yourself_"),
      // The Watchtower conductor holds his part week after week.
      noTurn: key === "watchtower_conductor",
    };
  };

  const handleTalkSelect = (talk: PublicTalk | null) => {
    // Picking derives the title from the talk; clearing wipes both the talk
    // and its derived title so the program shows the slot as empty.
    const nextTitle = talk ? `№${talk.number}. ${talk.title}` : null;
    setForm((prev) => ({
      ...prev,
      publicTalkId: talk?.id ?? null,
      partTitle: nextTitle ?? "",
    }));
    // instant-save the talk pick (publicTalkId + derived title) like the
    // publisher pickers do — otherwise the choice never leaves the form.
    void instant({
      publicTalkId: talk?.id ?? null,
      partTitle: nextTitle ?? "",
    });
  };

  /**
   * A theme typed by hand is a talk not from the catalogue (programme audit,
   * 20 November 2026): the catalogue choice goes with it. Before, both
   * stayed — the programme showed the typed theme while the talks' history
   * recorded the catalogue number as given.
   */
  const onManualTheme = (v: string) => {
    if (form.publicTalkId) {
      setForm((prev) => ({ ...prev, publicTalkId: null, partTitle: v }));
      queueInstant({ partTitle: v, publicTalkId: null });
      return;
    }
    update("partTitle", v);
    queueInstant({ partTitle: v });
  };

  const handleSpeakerTypeChange = (type: "local" | "invited") => {
    setSpeakerType(type);
    if (type === "local") {
      // Clear invited fields
      setForm((prev) => ({
        ...prev,
        speakerName: null,
        speakerCongregation: null,
      }));
      if (onInstantSave) {
        void instant({ speakerName: null, speakerCongregation: null });
      }
    } else {
      // Clear local publisher
      setForm((prev) => ({ ...prev, publisherId: null }));
      if (onInstantSave) {
        void instant({ publisherId: null });
      }
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (!form.weekStartDate?.trim()) {
      setError(t("assignments.form.validation.weekStartRequired"));
      return;
    }
    if (!form.partKey?.trim()) {
      setError(t("assignments.form.validation.partKeyRequired"));
      return;
    }
    try {
      await onSubmit(form);
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  };

  return (
    // Inside AssignmentSheet, whose card is already lifted above the keyboard.
    <KeyboardScroll
      pad={false}
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 32 }}
      keyboardShouldPersistTaps="handled"
    >
      <View
        pointerEvents={readOnly ? "none" : "auto"}
        style={readOnly ? { opacity: 0.55 } : undefined}
      >
        {(form.eventType === "midweek" || form.eventType === "weekend") &&
        !!form.weekStartDate ? (
          <EventOnDateNotice
            weekStartDate={form.weekStartDate}
            eventType={form.eventType}
          />
        ) : null}
        {lockIdentity ? (
          <View style={styles.contextCard}>
            {/* The meeting by its name and its day (programme audit, 20
                November 2026) — not the week's range and «Среди недели». */}
            <Text style={styles.contextMeta}>
              {meetingDate &&
              (form.eventType === "midweek" || form.eventType === "weekend")
                ? `${t(`eventTypes.${form.eventType}`)} \u00b7 ${parseISODate(
                    meetingDate,
                  ).toLocaleDateString(i18n.language, {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                  })}`
                : `${
                    /^\d{4}-\d{2}-\d{2}$/.test(form.weekStartDate)
                      ? formatWeekRange(parseISODate(form.weekStartDate), i18n.language)
                      : form.weekStartDate
                  } \u00b7 ${t(`assignments.eventTypeShort.${form.eventType}`, {
                    defaultValue: form.eventType,
                  })}`}
            </Text>
            {autosave && (instantSaving || instantSavedAt || instantError) ? (
              <Text
                style={[
                  styles.instantStatus,
                  instantError ? styles.instantStatusError : null,
                ]}
                numberOfLines={2}
              >
                {instantError
                  ? instantError
                  : instantSaving
                    ? t("assignments.form.saving")
                    : t("assignments.form.saved")}
              </Text>
            ) : null}
            {form.partDurationMin || requiredSkillLabel ? (
              <View style={styles.contextChips}>
                {form.partDurationMin ? (
                  <View style={styles.contextChip}>
                    <Text style={styles.contextChipText}>
                      {t("assignments.form.minutesShort", {
                        count: form.partDurationMin,
                      })}
                    </Text>
                  </View>
                ) : null}
                {requiredSkillLabel ? (
                  <View style={styles.contextChip}>
                    <Text style={styles.contextChipText}>
                      {requiredSkillLabel}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : (
          <FormSection title={t("assignments.form.section.identity")}>
            <>
              <FormField
                label={t("assignments.form.field.weekStartFull")}
                value={form.weekStartDate}
                onChangeText={(v) => update("weekStartDate", v)}
                placeholder={t("assignments.form.placeholder.weekStart")}
                required
                autoCapitalize="none"
              />
              <FormChips
                label={t("assignments.form.field.eventType")}
                value={form.eventType}
                options={EVENT_TYPE_OPTIONS}
                onChange={(v) => update("eventType", v)}
              />
              <FormField
                label={t("assignments.form.field.partKey")}
                value={form.partKey}
                onChangeText={(v) => update("partKey", v)}
                placeholder={t("assignments.form.placeholder.partKey")}
                required
                autoCapitalize="none"
              />
              <FormField
                label={t("assignments.form.field.partOrder")}
                value={form.partOrder?.toString() ?? "0"}
                onChangeText={(v) => update("partOrder", parseInt(v, 10) || 0)}
                keyboardType="numeric"
              />
            </>
          </FormSection>
        )}

        {isLivingChristians && canManageLocalNeeds && !readOnly ? (
          <Pressable
            style={styles.lnInsertBtn}
            onPress={() => setLnPickerOpen(true)}
          >
            <Ionicons name="bulb-outline" size={18} color="#0ea5e9" />
            <Text style={styles.lnInsertText}>{t("localNeeds.insertCta")}</Text>
          </Pressable>
        ) : null}

        <Modal
          visible={lnPickerOpen}
          animationType="slide"
          transparent
          onRequestClose={() => setLnPickerOpen(false)}
        >
          <View style={[styles.lnBackdrop, { paddingBottom: 16 + bottomRoom }]}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setLnPickerOpen(false)}
              accessibilityRole="button"
            />
            <View style={styles.lnCard}>
              <View style={styles.lnHeader}>
                <Text style={styles.lnTitle}>
                  {t("localNeeds.insertTitle")}
                </Text>
                <Pressable onPress={() => setLnPickerOpen(false)} hitSlop={8}>
                  <Ionicons name="close" size={24} color="#64748b" />
                </Pressable>
              </View>
              <View style={styles.lnSearchBox}>
                <Ionicons name="search-outline" size={16} color="#94a3b8" />
                <TextInput
                  style={styles.lnSearchInput}
                  value={lnSearch}
                  onChangeText={setLnSearch}
                  placeholder={t("localNeeds.insertSearch")}
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="none"
                />
              </View>
              {lnQuery.isLoading ? (
                <ActivityIndicator style={{ marginVertical: 24 }} />
              ) : (
                (() => {
                  const needle = lnSearch.trim().toLowerCase();
                  const rows = (lnQuery.data ?? []).filter(
                    (r) =>
                      !needle ||
                      `${r.title} ${r.notes ?? ""}`
                        .toLowerCase()
                        .includes(needle),
                  );
                  const plannedRows = rows.filter((r) => !r.usedWeek);
                  // Shown, not offered: a subject already covered is exactly
                  // what the person is trying to remember, and hiding it was
                  // how the same topic came round twice.
                  const usedRows = rows
                    .filter((r) => !!r.usedWeek)
                    .sort((a, b) =>
                      (b.usedWeek as string).localeCompare(
                        a.usedWeek as string,
                      ),
                    )
                    .slice(0, 20);
                  if (rows.length === 0) {
                    return (
                      <Text style={styles.lnEmpty}>
                        {t("localNeeds.insertEmpty")}
                      </Text>
                    );
                  }
                  const row = (topic: LocalNeedsTopic, used: boolean) => (
                    <Pressable
                      key={topic.id}
                      style={[styles.lnRow, used && { opacity: 0.7 }]}
                      onPress={() => void applyLocalNeed(topic)}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.lnRowTitle}>{topic.title}</Text>
                        {topic.notes ? (
                          <Text style={styles.lnRowNotes} numberOfLines={2}>
                            {topic.notes}
                          </Text>
                        ) : null}
                        {used ? (
                          <Text style={styles.lnRowUsed}>
                            {t("localNeeds.wasUsedOn", {
                              week: new Date(
                                `${topic.usedWeek}T00:00:00`,
                              ).toLocaleDateString(i18n.language, {
                                day: "numeric",
                                month: "long",
                                year: "numeric",
                              }),
                            })}
                          </Text>
                        ) : topic.speaker ? (
                          <Text style={styles.lnRowSpeaker}>
                            {topic.speaker.displayName}
                          </Text>
                        ) : null}
                      </View>
                      <Ionicons
                        name="add-circle-outline"
                        size={22}
                        color="#0ea5e9"
                      />
                    </Pressable>
                  );
                  return (
                    <KeyboardScroll pad={false} style={{ maxHeight: 360 }}>
                      {plannedRows.length > 0 ? (
                        <>
                          <Text style={styles.lnGroup}>
                            {t("localNeeds.insertPlannedGroup")}
                          </Text>
                          {plannedRows.map((r) => row(r, false))}
                        </>
                      ) : null}
                      {usedRows.length > 0 ? (
                        <>
                          <Text style={styles.lnGroup}>
                            {t("localNeeds.insertPastGroup")}
                          </Text>
                          {usedRows.map((r) => row(r, true))}
                        </>
                      ) : null}
                    </KeyboardScroll>
                  );
                })()
              )}
            </View>
          </View>
          {/* Its own strip: the root one is drawn under this window. */}
          <Toast layer />
        </Modal>

        {isCoTalk && (
          <FormSection title={t("assignments.form.section.coTalk")}>
            <PublicTalkSelector
              label={t("assignments.form.field.talk")}
              value={form.publicTalkId}
              onChange={handleTalkSelect}
              forDate={meetingDate ?? weekendOf(form.weekStartDate)}
            />
            <FormField
              label={t("assignments.form.field.talkThemeManual")}
              value={form.partTitle ?? ""}
              onChangeText={onManualTheme}
              onBlur={flushInstant}
              placeholder={t("assignments.form.placeholder.talkThemeManual")}
              multiline
            />
            {coNoteBlock}
            {coPickerBlock}
          </FormSection>
        )}

        {isPublicTalkSpeaker && (
          <FormSection title={t("assignments.form.section.publicTalk")}>
            <PublicTalkSelector
              label={t("assignments.form.field.talk")}
              value={form.publicTalkId}
              onChange={handleTalkSelect}
              forDate={meetingDate ?? weekendOf(form.weekStartDate)}
              repertoire={speakerRepertoire}
            />
            {/*
              Тема вручную — на ЛЮБОЙ неделе, а не только при визите районного.

              Условие стояло с тех пор, когда «речь не из каталога» считалась
              случаем районного. На деле их больше: специальная речь, доклад
              приезжего, которого нет в каталоге, тема, объявленная иначе. У
              собрания такая речь уже стоит в программе — а вписать её через
              приложение было нельзя: поле показывалось только на неделе
              визита, и человек упирался в выбор из каталога, где нужного нет.
            */}
            <FormField
              label={t("assignments.form.field.talkThemeManual")}
              value={form.partTitle ?? ""}
              onChangeText={onManualTheme}
              onBlur={flushInstant}
              placeholder={t("assignments.form.placeholder.talkThemeManual")}
              multiline
            />
            <Text style={rp.note}>
              {t("assignments.form.hint.talkThemeManual")}
            </Text>
            {isCoWeek ? coNoteBlock : null}
            {isCoWeek ? coPickerBlock : null}
          </FormSection>
        )}

        {closing ? (
          <FormSection title={t("closingPrayer.formByProgramme")}>
            <View style={rp.prayerBox}>
            <Text style={rp.prayerName}>
              {closing.who === "guest"
                ? [closing.guest, closing.from].filter(Boolean).join(" · ")
                : ((allPublishersQuery.data?.data ?? []).find((p) => p.id === closing.speakerId)?.displayName ?? "")}
            </Text>
            <Text style={rp.note}>
              {t(closing.who === "guest" ? "closingPrayer.formAlways" : "closingPrayer.formOurs")}
            </Text>
            </View>
          </FormSection>
        ) : null}

        {!isCoTalk && !(isPublicTalkSpeaker && isCoWeek) && (
          <FormSection
            title={
              isPublicTalkSpeaker
                ? t("assignments.form.section.speaker")
                : isPrayer && isCoWeek
                  ? t("assignments.form.section.prayer")
                  : closing?.who === "guest"
                    ? t("closingPrayer.formSection")
                  : t("assignments.form.section.assignment")
            }
          >
            {isPublicTalkSpeaker ? (
              <>
                <FormChips
                  label={t("assignments.form.field.speakerTypeLabel")}
                  value={speakerType}
                  options={SPEAKER_TYPE_OPTIONS}
                  onChange={handleSpeakerTypeChange}
                />
                {speakerType === "local" ? (
                  <PublisherSelector
                    label={t("assignments.form.field.publisher")}
                    value={form.publisherId}
                    onChange={(id) => {
                      update("publisherId", id);
                      void instant({ publisherId: id });
                    }}
                    requiredCapability={requiredCap}
                    activityById={activityById}
                    currentWeekStart={form.weekStartDate}
                    currentEventType={form.eventType}
                  />
                ) : (
                  <GuestSpeakerField
                    name={form.speakerName ?? null}
                    congregation={form.speakerCongregation ?? null}
                    talkExchangeId={talkExchangeId ?? null}
                    canReplace={perms.canCoordinatePublicTalks && autosave}
                    onPick={(cardId) => {
                      const card = (speakersQuery.data ?? []).find((c) => c.id === cardId);
                      update(
                        "speakerName",
                        card ? [card.firstName, card.lastName].filter(Boolean).join(" ") : form.speakerName,
                      );
                      update("speakerCongregation", card?.externalCongregation?.name ?? null);
                      update("visitingSpeakerId", cardId);
                      void instant({ visitingSpeakerId: cardId });
                    }}
                    onNew={(fullName, cong) => {
                      update("speakerName", fullName);
                      update("speakerCongregation", cong);
                      update("visitingSpeakerId", null);
                      void instant({ speakerName: fullName, speakerCongregation: cong });
                    }}
                    onReplace={() => setQuickReplaceOpen(true)}
                  />
                )}
                {/* «Приехал другой» for our own brother too; a guest has it on his card. */}
                {speakerType === "local" &&
                form.publisherId &&
                autosave &&
                perms.canCoordinatePublicTalks ? (
                  <Pressable
                    style={rp.link}
                    onPress={() => setQuickReplaceOpen(true)}
                    hitSlop={6}
                  >
                    <Ionicons
                      name="swap-horizontal"
                      size={15}
                      color="#0369a1"
                    />
                    <Text style={rp.linkText}>
                      {t("assignments.replaceSpeaker.action")}
                    </Text>
                  </Pressable>
                ) : null}
                <QuickReplaceSheet
                  visible={quickReplaceOpen}
                  weekStartDate={form.weekStartDate}
                  replacesGuest={!!form.speakerName?.trim() && !form.publisherId}
                  currentName={
                    form.speakerName ??
                    (form.publisherId
                      ? (allPublishersQuery.data?.data ?? [])
                          .filter((p) => p.id === form.publisherId)
                          .map((p) => [p.firstName, p.lastName].filter(Boolean).join(" "))[0] ?? null
                      : null)
                  }
                  onClose={() => setQuickReplaceOpen(false)}
                  onDone={() => onCancel?.()}
                />
              </>
            ) : isPrayer && isCoWeek ? (
              <>
                <FormChips
                  label=""
                  value={prayerBy}
                  options={PRAYER_BY_OPTIONS}
                  onChange={handlePrayerByChange}
                />
                {prayerBy === "local" ? (
                  <PublisherSelector
                    label={t("assignments.form.field.publisher")}
                    value={form.publisherId}
                    onChange={(id) => {
                      update("publisherId", id);
                      void instant({ publisherId: id });
                    }}
                    requiredCapability={requiredCap}
                    activityById={activityById}
                    currentWeekStart={form.weekStartDate}
                    currentEventType={form.eventType}
                  />
                ) : null}
              </>
            ) : (
              <>
                <PublisherSelector
                  label={closing?.who === "guest" ? t("closingPrayer.formField") : t("assignments.form.field.publisher")}
                  value={form.publisherId}
                  onChange={(id) => {
                    update("publisherId", id);
                    void instant({ publisherId: id });
                  }}
                  excludeIds={
                    form.assistantPublisherId ? [form.assistantPublisherId] : []
                  }
                  requiredCapability={requiredCap}
                  guideline={guideline}
                  pairOfPublisherId={
                    showAssistant ? (form.assistantPublisherId ?? null) : null
                  }
                  rank={pickerRank("lead")}
                  rankState={
                    activityQuery.isSuccess ? "ready" : activityQuery.isError ? "error" : "loading"
                  }
                  suggestionPartKeys={suggestionPartKeys}
                  activityById={activityById}
                  currentWeekStart={form.weekStartDate}
                  currentEventType={form.eventType}
                />
                {showAssistant && (
                  <PublisherSelector
                    label={t("assignments.form.field.assistant")}
                    value={form.assistantPublisherId}
                    onChange={(id) => {
                      update("assistantPublisherId", id);
                      void instant({ assistantPublisherId: id });
                    }}
                    excludeIds={form.publisherId ? [form.publisherId] : []}
                    requiredCapability={requiredAssistantCap}
                    suggestionPartKeys={suggestionPartKeys}
                    suggestionRole="assistant"
                    partnerOfPublisherId={form.publisherId ?? null}
                    matchGenderOfPublisherId={form.publisherId ?? null}
                    guideline={guideline}
                    guidelineRole="assistant"
                    rank={pickerRank("assistant")}
                    rankState={
                      activityQuery.isSuccess ? "ready" : activityQuery.isError ? "error" : "loading"
                    }
                    showAllWords={
                      guideline?.assistant === "same-or-family"
                        ? {
                            toggle: t("pickers.familyToggle.toggle"),
                            off: t("pickers.familyToggle.off"),
                            on: t("pickers.familyToggle.on"),
                          }
                        : undefined
                    }
                    activityById={activityById}
                    currentWeekStart={form.weekStartDate}
                    currentEventType={form.eventType}
                  />
                )}
              </>
            )}
          </FormSection>
        )}

        <CollapsibleSection
          title={t("assignments.form.section.details")}
          initiallyOpen={false}
        >
          <FormField
            label={t("assignments.form.field.partTitleOverride")}
            value={form.partTitle ?? ""}
            onChangeText={(v) => {
              update("partTitle", v);
              queueInstant({ partTitle: v });
            }}
            onBlur={flushInstant}
            placeholder={t("assignments.form.placeholder.partTitleOverride")}
            multiline
          />
          <FormField
            label={t("assignments.form.field.durationMinutes")}
            value={form.partDurationMin?.toString() ?? ""}
            onChangeText={(v) => {
              update("partDurationMin", v ? parseInt(v, 10) : undefined);
              queueInstant({
                partDurationMin: v ? parseInt(v, 10) : undefined,
              });
            }}
            onBlur={flushInstant}
            keyboardType="numeric"
            placeholder={t("assignments.form.placeholder.duration")}
          />
          {requiredSkillLabel && (
            <View
              style={{
                paddingVertical: 12,
                paddingHorizontal: 20,
                borderTopWidth: 1,
                borderTopColor: "#f1f5f9",
              }}
            >
              <Text style={{ fontFamily: "Manrope_400Regular", fontSize: 13, color: "#94a3b8", marginBottom: 4 }}>
                {t("assignments.form.field.requiredSkill")}
              </Text>
              <Text style={{ fontFamily: "Manrope_400Regular", fontSize: 15, color: "#0f172a" }}>
                {requiredSkillLabel}
              </Text>
            </View>
          )}
          <FormField
            label={t("common.notes")}
            value={form.notes ?? ""}
            onChangeText={(v) => {
              update("notes", v);
              queueInstant({ notes: v });
            }}
            onBlur={flushInstant}
            multiline
          />
        </CollapsibleSection>

        <FormSection title={t("assignments.form.section.status")}>
          {!autosave && (
            <FormChips
              label={t("assignments.form.field.statusLabel")}
              value={form.status ?? "draft"}
              options={STATUS_OPTIONS}
              onChange={(v) => update("status", v)}
            />
          )}
          {autosave ? (
            <Pressable
              style={({ pressed }) => [
                styles.cancelPartLink,
                pressed && styles.cancelPartLinkPressed,
              ]}
              onPress={async () => {
                const next =
                  form.status === "cancelled" ? "draft" : "cancelled";
                // Cancelling is news for its brother and takes the part out
                // of everybody's programme: asked first, on every device
                // (programme audit, 20 November 2026). Giving back is not.
                if (
                  next === "cancelled" &&
                  !(await confirm({
                    title: t("assignments.form.cancelConfirm.title"),
                    body:
                      form.publisherId || form.assistantPublisherId || form.speakerName?.trim()
                        ? t("assignments.form.cancelConfirm.body")
                        : t("assignments.form.cancelConfirm.bodyNoOne"),
                    confirmLabel: t("assignments.form.cancelPart"),
                    danger: true,
                  }))
                )
                  return;
                update("status", next);
                void instant({ status: next });
              }}
            >
              <Text
                style={[
                  styles.cancelPartText,
                  form.status === "cancelled" && styles.restorePartText,
                ]}
              >
                {form.status === "cancelled"
                  ? t("assignments.form.restorePart")
                  : t("assignments.form.cancelPart")}
              </Text>
            </Pressable>
          ) : null}
        </FormSection>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {!readOnly && !autosave && (
          <View style={styles.actions}>
            <Pressable
              style={[
                styles.button,
                styles.buttonPrimary,
                isSubmitting && styles.buttonDisabled,
              ]}
              onPress={handleSubmit}
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonPrimaryText}>
                  {effectiveSubmitLabel}
                </Text>
              )}
            </Pressable>
            {onCancel && (
              <Pressable
                style={[styles.button, styles.buttonSecondary]}
                onPress={onCancel}
                disabled={isSubmitting}
              >
                <Text style={styles.buttonSecondaryText}>
                  {t("common.cancel")}
                </Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    </KeyboardScroll>
  );
}

const styles = StyleSheet.create({
  instantStatus: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: "#16a34a",
    marginTop: 2,
  },
  instantStatusError: { color: "#dc2626" },
  cancelPartLink: {
    alignSelf: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  cancelPartLinkPressed: { opacity: 0.6 },
  cancelPartText: {
    color: "#dc2626",
    fontSize: 14,
    fontFamily: "Manrope_600SemiBold",
  },
  restorePartText: { color: "#0369a1" },
  contextCard: {
    backgroundColor: "#ffffff",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 20,
    paddingVertical: 14,
    marginTop: 16,
    gap: 4,
  },
  contextMeta: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  contextChips: { flexDirection: "row", gap: 6, marginTop: 4 },
  contextChip: {
    backgroundColor: "#f1f5f9",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  contextChipText: {
    fontSize: 12,
    color: "#475569",
    fontFamily: "Manrope_600SemiBold",
  },
  container: { flex: 1, backgroundColor: "#f1f5f9" },
  readonly: {
    paddingVertical: 8,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  readonlyLabel: {
    fontSize: 12,
    color: "#94a3b8",
    marginBottom: 2,
  },
  readonlyValue: { fontSize: 15, color: "#0f172a" },
  errorBox: {
    margin: 16,
    padding: 12,
    backgroundColor: "#fef2f2",
    borderColor: "#fecaca",
    borderWidth: 1,
    borderRadius: 8,
  },
  errorText: { fontFamily: "Manrope_400Regular", color: "#dc2626", fontSize: 14 },
  actions: { padding: 20, gap: 8 },
  button: { paddingVertical: 14, borderRadius: 8, alignItems: "center" },
  buttonPrimary: { backgroundColor: "#0ea5e9" },
  buttonDisabled: { opacity: 0.6 },
  buttonPrimaryText: {
    color: "#fff",
    fontSize: 16,
    fontFamily: "Manrope_600SemiBold",
  },
  buttonSecondary: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#cbd5e1",
  },
  buttonSecondaryText: {
    color: "#475569",
    fontSize: 16,
    fontFamily: "Manrope_500Medium",
  },
  lnInsertBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 12,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#bae6fd",
    backgroundColor: "#f0f9ff",
  },
  lnInsertText: {
    color: "#0369a1",
    fontSize: 15,
    fontFamily: "Manrope_700Bold",
  },
  coSpeakerNote: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  coSpeakerText: {
    flex: 1,
    fontSize: 14,
    color: "#6d28d9",
    fontFamily: "Manrope_600SemiBold",
  },
  coPickerWrap: { paddingHorizontal: 20, paddingBottom: 14 },
  coPickerLabel: {
    fontSize: 12,
    fontFamily: "Manrope_600SemiBold",
    color: "#475569",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  coChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  coChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#ddd6fe",
    backgroundColor: "#fff",
  },
  coChipActive: { backgroundColor: "#6d28d9", borderColor: "#6d28d9" },
  coChipText: {
    fontSize: 13,
    color: "#6d28d9",
    fontFamily: "Manrope_600SemiBold",
  },
  coChipTextActive: { color: "#fff" },
  lnBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.45)",
    justifyContent: "center",
    padding: 16,
  },
  lnCard: {
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 16,
    maxHeight: "80%",
  },
  lnHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  lnTitle: {
    fontSize: 18,
    fontFamily: "Manrope_700Bold",
    color: "#0f172a",
  },
  lnEmpty: {
    fontFamily: "Manrope_400Regular",
    fontSize: 14,
    color: "#64748b",
    textAlign: "center",
    marginVertical: 24,
    lineHeight: 20,
  },
  lnRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  lnRowTitle: {
    fontSize: 15,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
  },
  lnRowNotes: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b", marginTop: 2 },
  lnSearchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  lnSearchInput: { fontFamily: "Manrope_400Regular", flex: 1, fontSize: 14, color: "#0f172a" },
  lnGroup: {
    fontSize: 11,
    color: "#94a3b8",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginTop: 8,
    marginBottom: 2,
    fontFamily: "Manrope_600SemiBold",
  },
  lnRowUsed: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#047857", marginTop: 2 },
  lnRowSpeaker: {
    fontSize: 12,
    color: "#0369a1",
    fontFamily: "Manrope_500Medium",
    marginTop: 3,
  },
});

/**
 * Замена докладчика: отдельный лист стилей рядом с самим действием, чтобы его
 * было видно целиком, не листая файл на тысячу строк.
 */
const rp = StyleSheet.create({
  prayerBox: { paddingTop: 2, paddingBottom: 12, gap: 2 },
  prayerName: { fontSize: 17, lineHeight: 24, fontFamily: "Manrope_700Bold", color: "#0f172a" },
  /** Шапка окна: значок и название, чтобы панель читалась как отдельное дело. */
  head: { flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 2 },
  title: { fontSize: 14.5, fontFamily: "Manrope_700Bold", color: "#0c4a6e" },
  /** Подпись ступени: «кто», «что говорит». */
  step: {
    fontSize: 11.5,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
    letterSpacing: 0.3,
    textTransform: "uppercase",
    marginTop: 6,
  },
  search: {
    fontFamily: "Manrope_400Regular",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#ffffff",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: "#0f172a",
  },
  none: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#64748b", paddingVertical: 2 },
  link: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  linkText: { color: "#0369a1", fontSize: 13, fontFamily: "Manrope_600SemiBold" },
  box: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#bae6fd",
    backgroundColor: "#f0f9ff",
    gap: 8,
  },
  lead: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#0c4a6e", lineHeight: 19 },
  row: {
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#ffffff",
  },
  rowOn: { borderColor: "#0ea5e9", backgroundColor: "#e0f2fe" },
  rowName: { fontSize: 14, color: "#0f172a", fontFamily: "Manrope_600SemiBold" },
  rowCong: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#64748b", marginTop: 2 },
  note: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#64748b", lineHeight: 17 },
  confirm: {
    backgroundColor: "#0ea5e9",
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
  },
  confirmOff: { opacity: 0.5 },
  confirmText: { color: "#fff", fontSize: 14, fontFamily: "Manrope_700Bold" },
  cancel: {
    fontFamily: "Manrope_400Regular",
    textAlign: "center",
    color: "#64748b",
    fontSize: 13,
    paddingTop: 4,
  },
});

/**
 * The Sunday of a programme week — the three-year rule is judged around the
 * meeting (lib/talk-repeat). A Saturday meeting is within the same week, and
 * a talk from the week before is still a week away.
 */
function weekendOf(monday: string | undefined): string | null {
  if (!monday) return null;
  const d = new Date(`${monday.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 6);
  return d.toISOString().slice(0, 10);
}
