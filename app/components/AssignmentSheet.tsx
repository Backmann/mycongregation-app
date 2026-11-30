import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useUndo } from "../lib/undo";
import { readerTitle } from "../lib/reader-titles";
import { partFullText } from "../lib/part-text";
import { useProgrammeRetro } from "./ProgrammeLockNote";
import { useEffect, useState } from "react";
import { Sheet } from "./Sheet";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { refreshProgramme } from "../lib/programme-refresh";
import { useTranslation } from "react-i18next";
import {
  Assignment,
  assignmentsApi,
  CreateAssignmentInput,
  UpdateAssignmentInput,
} from "../lib/api";
import { AssignmentForm, AssignmentFormCoPicker } from "./AssignmentForm";
import { SongPicker } from "./SongPicker";
import { confirm } from "../components/ConfirmHost";

interface Props {
  /** The assignment being edited, or null when the sheet is closed. */
  assignment: Assignment | null;
  /** ISO Monday of the week currently shown — used to target the cache. */
  weekStartISO: string;
  canEdit: boolean;
  onClose: () => void;
  /** When set (planning mode), shows a "Next" button to jump to the
   * next unassigned part. */
  onNext?: (() => void) | null;
  /** Circuit overseer for the week (CO-visit week only); enables CO talk
   * titles and CO-led prayers in the form. */
  circuitOverseer?: { displayName: string; role?: string | null } | null;
  /** Forwarded to the form: manager-only visiting-overseer picker. */
  coPicker?: AssignmentFormCoPicker | null;
  /**
   * Not a window: the part beside the week, on the right of the wide
   * programme screen (variant «В», 20 November 2026). The caller places it.
   */
  panel?: boolean;
}

const SONG_KEYS = ["mid_song", "weekend_song", "weekend_opening_song"];

/**
 * Bottom-sheet editor for a single assignment. Opens over the schedule so the
 * week, scroll position and open block are preserved. Pickers save instantly
 * with an optimistic cache update, so the row fills in before the network
 * round-trip completes.
 */
export function AssignmentSheet({
  assignment,
  weekStartISO,
  canEdit,
  onClose,
  onNext,
  circuitOverseer,
  coPicker,
  panel,
}: Props) {
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  // Wide screens (desktop web) get a centered dialog; narrow stays a bottom sheet.
  const centered = Platform.OS === "web" && width >= 700;
  const queryClient = useQueryClient();
  const open = !!assignment;
  // Keep the last assignment mounted through the close animation so the
  // sheet doesn't briefly collapse to an empty header before fading out.
  const [active, setActive] = useState<Assignment | null>(assignment);
  useEffect(() => {
    // A panel has no closing animation to wait for.
    if (assignment || panel) {
      setActive(assignment);
      return;
    }
    const timer = setTimeout(() => setActive(null), 240);
    return () => clearTimeout(timer);
  }, [assignment]);
  const queryKey = ["assignments", weekStartISO];
  // The journal entry the weekend talk line shows, as the last save answered
  // — the row this sheet was opened with is a snapshot (23 October 2026).
  const [savedLink, setSavedLink] = useState<{ id: string; link: string | null } | null>(null);
  // A correction after the fact, opened by the week (see ProgrammeLockNote):
  // every write from here says so, and the server marks it in the journal.
  const retro = useProgrammeRetro();
  const asRetro = <T extends object>(input: T): T =>
    retro ? { ...input, retroactive: true } : input;

  const updateMutation = useMutation({
    // The part's id travels with each save (programme audit, 20 November
    // 2026): read from the open window at save time, a delayed save of one
    // part landed on the next one opened.
    mutationFn: ({ id, input }: { id: string; input: UpdateAssignmentInput }) =>
      assignmentsApi.update(id, asRetro(input)),
    // Optimistic: patch the cached week immediately.
    onMutate: async ({ id, input }) => {
      await queryClient.cancelQueries({ queryKey });
      const prev = queryClient.getQueryData<{ data: Assignment[] }>(queryKey);
      if (prev) {
        queryClient.setQueryData(queryKey, {
          ...prev,
          data: prev.data.map((row) =>
            row.id === id ? { ...row, ...input } : row,
          ),
        });
      }
      return { prev };
    },
    onError: (_e, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(queryKey, ctx.prev);
    },
    onSuccess: (result) => {
      const r = result as Assignment;
      if (r && "talkExchangeId" in r) {
        setSavedLink({ id: r.id, link: r.talkExchangeId ?? null });
      }
      const warnings = r.ruleWarnings;
      if (warnings && warnings.length) {
        const msg = warnings
          .map((w) =>
            w.code === "mic_taken"
              ? t("rules.warn.micTaken")
              : w.code === "mic_capability_off"
                ? t("rules.warn.micCapability", { name: w.publisherName })
                : w.code === "treasures_capability_missing"
                  ? t("rules.warn.treasuresCapability", {
                      name: w.publisherName,
                    })
                  : t("rules.warn.prayerCapability", {
                      name: w.publisherName,
                    }),
          )
          .join("\n\n");
        // One line per brother: the app's own window shows them all, on
        // every platform (the strip was cut at three lines, the browser's
        // alert was not the app's).
        void confirm({ title: t("rules.warn.title"), body: msg, confirmLabel: t("common.ok"), info: true });
      }
    },
    onSettled: () => {
      void refreshProgramme(queryClient);
      if (assignment) {
        queryClient.invalidateQueries({
          queryKey: ["assignment", assignment.id],
        });
      }
      // The mirror rule works BOTH WAYS — assign the Treasures talk OR the
      // opening prayer and the other fills itself, rebuilding the microphone
      // duty either way. Refreshing duties only after the talk left the app
      // showing a stale microphone whenever the PRAYER was the part edited:
      // the server had it right, the phone was reading its own saved copy.
      // That is why a browser, with no copy to read, showed the truth first.
      //
      // One refetch is cheap; a screen that disagrees with the server is not.
      queryClient.invalidateQueries({ queryKey: ["duties"] });
    },
  });

  const unassignMutation = useMutation({
    mutationFn: () =>
      assignmentsApi.update(
        assignment!.id,
        asRetro({
          publisherId: null,
          assistantPublisherId: null,
          speakerName: null,
          speakerCongregation: null,
          publicTalkId: null,
          // A catalogue talk's theme goes with it: «№N. …» left behind
          // named a talk nobody gives (programme audit, 20 November 2026).
          ...(assignment?.partKey === "public_talk_speaker" &&
          /^№\s*\d+/.test(assignment.partTitle ?? "")
            ? { partTitle: "" }
            : {}),
        }),
      ),
    onSuccess: () => {
      void refreshProgramme(queryClient);
      // Both ways here too: clearing the prayer clears the auto-filled talk
      // and its microphone.
      queryClient.invalidateQueries({ queryKey: ["duties"] });
      onClose();
    },
  });

  // One question on every device, in the app's own dialog (programme audit,
  // 20 November 2026): the phone took the person off at the first tap, the
  // browser asked in its own grey box.
  const confirmUnassign = async () => {
    if (
      await confirm({
        title: t("schedule.unassign.button"),
        body: t("schedule.unassign.confirmWebMessage"),
        confirmLabel: t("schedule.unassign.button"),
        danger: true,
      })
    )
      unassignMutation.mutate();
  };

  // A guest speaker, the overseer's prayer or an assistant alone are someone
  // too: the button used to wait for a card in the main place.
  const hasSomeone =
    !!active &&
    !!(
      active.publisherId ||
      active.assistantPublisherId ||
      active.speakerName?.trim() ||
      active.publicTalkId
    );

  // Manually added Christian-Life parts can be removed entirely (imported
  // workbook parts cannot — they have no delete affordance).
  const isExtraPart = !!active && active.partKey === "living_christians_extra";
  const offerUndo = useUndo();
  const removeMutation = useMutation({
    mutationFn: () => assignmentsApi.remove(assignment!.id, { retroactive: retro }),
    onSuccess: () => {
      void refreshProgramme(queryClient);
      // The sheet closes; the strip stays (lib/undo.tsx). Brought back the way
      // it went: a past week again «задним числом».
      const removedId = assignment!.id;
      const back = retro;
      offerUndo({
        message: t("undo.partRemoved"),
        undo: async () => {
          await assignmentsApi.restore(removedId, { retroactive: back });
          await refreshProgramme(queryClient);
        },
      });
      onClose();
    },
  });

  const confirmDelete = async () => {
    if (
      await confirm({
        title: t("schedule.deletePart.title"),
        body: t("schedule.deletePart.confirm"),
        confirmLabel: t("schedule.deletePart.button"),
        danger: true,
      })
    ) {
      removeMutation.mutate();
    }
  };

  const isSong = !!active && SONG_KEYS.includes(active.partKey);

  return (
    <Sheet
      visible={open}
      onClose={onClose}
      // Its own Modal, backdrop, wrappers, header and card styles are gone:
      // this was the THIRD hand-rolled shell in the app, and being third is
      // exactly why fixes made to the other two never reached it. Now there is
      // one place where a window is a window.
      variant={panel ? "panel" : centered ? "centered" : "bottom"}
      fills
      title={active ? readerTitle(active.partTitle) || t("schedule.sheet.title") : ""}
      closeLabel={t("common.close")}
      action={
        onNext ? (
          <Pressable onPress={onNext} hitSlop={8} style={styles.nextBtn}>
            <Text style={styles.nextText}>{t("schedule.sheet.next")}</Text>
          </Pressable>
        ) : null
      }
    >
      {active ? (
        isSong ? (
          <SongPicker
            key={active.id}
            currentTitle={active.partTitle}
            readOnly={!canEdit}
            isSaving={updateMutation.isPending}
            onSave={(pt) =>
              updateMutation
                .mutateAsync({ id: active.id, input: { partTitle: pt ?? "" } })
                .then(() => onClose())
            }
          />
        ) : (
          <>
            {(() => {
              // The workbook's whole text (23 November 2026): the title above
              // keeps its beginning only.
              const full = partFullText(active);
              return full ? (
                <View style={styles.fileText}>
                  <Text style={styles.fileTextLabel}>{t("schedule.sheet.fileText")}</Text>
                  <Text style={styles.fileTextBody}>{full}</Text>
                </View>
              ) : null;
            })()}
            <AssignmentForm
              key={active.id}
              // The part itself (20 November 2026): without it the pickers
              // took the part for «another part this meeting», and a part
              // holding a local-needs topic was not known as one.
              assignmentId={active.id}
              initial={{
                weekStartDate: active.weekStartDate,
                eventType: active.eventType,
                partKey: active.partKey,
                partOrder: active.partOrder,
                partTitle: active.partTitle ?? undefined,
                partDurationMin: active.partDurationMin ?? undefined,
                publisherId: active.publisherId,
                assistantPublisherId: active.assistantPublisherId,
                publicTalkId: active.publicTalkId ?? null,
                speakerName: active.speakerName ?? null,
                speakerCongregation: active.speakerCongregation ?? null,
                status: active.status,
                notes: active.notes ?? undefined,
              }}
              onSubmit={(data: CreateAssignmentInput) =>
                updateMutation
                  .mutateAsync({ id: active.id, input: data })
                  .then(() => onClose())
              }
              onInstantSave={
                canEdit
                  ? (patch) =>
                      updateMutation.mutateAsync({ id: active.id, input: patch })
                  : undefined
              }
              onCancel={onClose}
              isSubmitting={updateMutation.isPending}
              lockIdentity
              circuitOverseer={circuitOverseer}
              coPicker={coPicker}
              talkExchangeId={
                savedLink?.id === active.id ? savedLink.link : (active.talkExchangeId ?? null)
              }
              readOnly={!canEdit}
            />
            {canEdit && (
              <Pressable
                style={({ pressed }) => [
                  styles.unassignLink,
                  pressed && styles.unassignLinkPressed,
                  (unassignMutation.isPending || !hasSomeone) &&
                    styles.unassignLinkDisabled,
                ]}
                onPress={confirmUnassign}
                disabled={unassignMutation.isPending || !hasSomeone}
              >
                <Text style={styles.unassignLinkText}>
                  {unassignMutation.isPending
                    ? t("schedule.unassign.unassigning")
                    : t("schedule.unassign.button")}
                </Text>
              </Pressable>
            )}
            {canEdit && isExtraPart && (
              <Pressable
                style={({ pressed }) => [
                  styles.deletePartLink,
                  pressed && styles.deletePartLinkPressed,
                  removeMutation.isPending && styles.unassignLinkDisabled,
                ]}
                onPress={confirmDelete}
                disabled={removeMutation.isPending}
              >
                <Text style={styles.deletePartLinkText}>
                  {removeMutation.isPending
                    ? t("schedule.deletePart.deleting")
                    : t("schedule.deletePart.button")}
                </Text>
              </Pressable>
            )}
          </>
        )
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // The workbook's whole text above the form (23 November 2026).
  fileText: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    gap: 4,
  },
  fileTextLabel: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: "#64748b" },
  fileTextBody: { fontFamily: "Manrope_400Regular", fontSize: 14, lineHeight: 20, color: "#0f172a" },
  // flex: 1, НЕ absoluteFillObject.
  //
  // Растянутый слой получает размеры от родителя, а на Android приложение
  // работает «во весь экран», и внутри Modal такому слою растягиваться не от
  // чего: он схлопывался до высоты содержимого, и окно превращалось в полоску
  // из шапки и кнопки, прижатую книзу. На вебе и на iOS размеры приходили, и
  // потому там всё выглядело правильно — включая Chrome на том же телефоне.
  //
  // Обычный блок на всю высоту решает и вторую половину: maxHeight 90% теперь
  // есть от чего считать.
  nextBtn: {
    backgroundColor: "#0ea5e9",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  nextText: {
    color: "#fff",
    fontSize: 14,
    fontFamily: "Manrope_700Bold",
  },
  unassignLink: {
    alignSelf: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  unassignLinkPressed: { opacity: 0.6 },
  unassignLinkDisabled: { opacity: 0.35 },
  unassignLinkText: {
    color: "#dc2626",
    fontSize: 14,
    fontFamily: "Manrope_600SemiBold",
  },
  deletePartLink: {
    alignSelf: "center",
    paddingVertical: 10,
    paddingHorizontal: 16,
    marginBottom: 4,
  },
  deletePartLinkPressed: { opacity: 0.6 },
  deletePartLinkText: {
    color: "#b91c1c",
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
  },
});
