import { KeyboardScroll } from "../../../components/KeyboardScroll";
import { useUndo } from "../../../lib/undo";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Ionicons } from "@expo/vector-icons";
import {
  absencesApi,
  UpdateAbsenceInput,
} from "../../../lib/api";
import { AbsenceForm } from "../../../components/AbsenceForm";
import { usePermissions } from "../../../lib/permissions";
import { useMyPublisher } from "../../../lib/useMyPublisher";
import { LoadFailure } from "../../../components/LoadFailure";
import { failsScreen } from "../../../lib/screen-failure";
import { formatDayRange } from "../../../lib/date-range";
import { absenceNote } from "../../../lib/absence-note";

export default function AbsenceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const { canManageAbsences } = usePermissions();
  const { myPublisherId } = useMyPublisher();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  /**
   * Who may change this absence.
   *
   * The server has always allowed a publisher to edit and remove their OWN
   * absence — assertCanWrite lets managers touch anybody and everybody else
   * only themselves. The screen was stricter than the server: it hid both
   * buttons behind the manager permission, so a brother could enter that he
   * would be away and then had no way to correct the dates or take it back.
   *
   * `mine` is deliberately not «has no manager permission»: an elder looking
   * at his own absence is both, and must see the buttons too.
   */
  const { data, isLoading, error, refetch } = useQuery({
    throwOnError: failsScreen,
    queryKey: ["absences", "detail", id],
    queryFn: () => absencesApi.getById(id),
    enabled: !!id,
  });

  const update = useMutation({
    mutationFn: (input: UpdateAbsenceInput) => absencesApi.update(id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["absences"] });
      setEditing(false);
    },
  });

  const offerUndo = useUndo();
  const remove = useMutation({
    mutationFn: () => absencesApi.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["absences"] });
      // The strip outlives this screen, which closes now (lib/undo.tsx).
      offerUndo({
        message: t("undo.absenceRemoved"),
        undo: async () => {
          await absencesApi.restore(id);
          await qc.invalidateQueries({ queryKey: ["absences"] });
        },
      });
      router.replace("/absences" as any);
    },
  });

  const restore = useMutation({
    mutationFn: () => absencesApi.restore(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["absences"] }),
  });

  const mine = !!myPublisherId && data?.publisherId === myPublisherId;
  const canWrite = canManageAbsences || mine;

  if (isLoading) {
    return <ActivityIndicator size="large" style={{ marginTop: 48 }} />;
  }
  if (error) {
    // Somebody else's absence, or a lost connection — said as what it is, not
    // in the server's English («You may only view your own absences»).
    return (
      <View style={styles.container}>
        <LoadFailure error={error} onRetry={() => void refetch()} />
      </View>
    );
  }
  if (!data) {
    return (
      <View style={styles.container}>
        <Text style={styles.errorText}>{t("absences.empty")}</Text>
      </View>
    );
  }

  const removed = !!data.deletedAt;
  /** Идёт из поездки — значит принадлежит ей, а не этому экрану. */
  const fromTrip = !!data.talkExchangeId;
  /**
   * Written by the pioneer service school (23 October 2026) — it follows the
   * duty there. Deleting it here broke the school's later assignments.
   */
  const fromSchool = !!data.pioneerSchoolDutyId;
  /** Written by an event he is invited to (19 November 2026): it follows it. */
  const fromEvent = !!data.specialEventId;

  if (editing) {
    return (
      <KeyboardScroll
        contentContainerStyle={{ padding: 16, paddingBottom: 48, width: '100%', maxWidth: 780, alignSelf: 'center' }}
        keyboardShouldPersistTaps="handled"
      >
        <AbsenceForm
          initial={data}
          submitting={update.isPending}
          error={update.error}
          onSubmit={(input) => update.mutate(input)}
          onCancel={() => setEditing(false)}
          lockedPublisher={
            canManageAbsences
              ? undefined
              : data.publisher
                ? { id: data.publisherId, label: data.publisher.displayName }
                : undefined
          }
        />
      </KeyboardScroll>
    );
  }

  return (
    <KeyboardScroll contentContainerStyle={{ padding: 16, paddingBottom: 48, width: '100%', maxWidth: 780, alignSelf: 'center' }}>
      <Text style={styles.name}>{data.publisher?.displayName ?? "—"}</Text>
      {removed ? (
        <Text style={styles.removedBadge}>{t("absences.deleted")}</Text>
      ) : null}

      <Text style={styles.fieldLabel}>{t("absences.fields.dates")}</Text>
      <Text style={styles.fieldValue}>
        {formatDayRange(data.startDate, data.endDate, i18n.language, {
          year: "always",
        })}
      </Text>

      {absenceNote(data, t) ? (
        <>
          <Text style={styles.fieldLabel}>{t("absences.fields.note")}</Text>
          <Text style={styles.fieldValue}>{absenceNote(data, t)}</Text>
        </>
      ) : null}

      {/*
        Откуда это отсутствие.

        Оно выглядело обычным, заведённым человеком, — и брат его убирал, а
        приложение при следующем сохранении поездки возвращало запись. Спор, в
        котором ни один из двоих не видит другого. Теперь причина написана, а
        кнопки удаления у такой записи нет вовсе: сервер её всё равно не
        примет, и предлагать несбыточное — хуже, чем не предлагать.
      */}
      {fromTrip ? (
        <View style={styles.fromTrip}>
          <Ionicons name="airplane-outline" size={16} color="#0369a1" />
          <View style={{ flex: 1 }}>
            <Text style={styles.fromTripTitle}>
              {t("absences.fromTrip.title")}
            </Text>
            <Text style={styles.fromTripText}>
              {t("absences.fromTrip.body")}
            </Text>
          </View>
        </View>
      ) : null}

      {fromSchool ? (
        <View style={styles.fromTrip}>
          <Ionicons name="school-outline" size={16} color="#0369a1" />
          <View style={{ flex: 1 }}>
            <Text style={styles.fromTripTitle}>
              {t("absences.fromSchool.title")}
            </Text>
            <Text style={styles.fromTripText}>
              {t("absences.fromSchool.body")}
            </Text>
          </View>
        </View>
      ) : null}

      {fromEvent ? (
        <View style={styles.fromTrip}>
          <Ionicons name="school-outline" size={16} color="#0369a1" />
          <View style={{ flex: 1 }}>
            <Text style={styles.fromTripTitle}>
              {t("absences.fromEvent.title")}
            </Text>
            <Text style={styles.fromTripText}>
              {t("absences.fromEvent.body")}
            </Text>
          </View>
        </View>
      ) : null}

      {canWrite && !fromTrip && !fromSchool && !fromEvent ? (
        <View style={styles.actions}>
          {removed ? (
            <Pressable
              style={[styles.btn, styles.btnPrimary]}
              onPress={() => restore.mutate()}
              disabled={restore.isPending}
            >
              <Text style={styles.btnPrimaryText}>
                {t("absences.actions.restore")}
              </Text>
            </Pressable>
          ) : confirmDelete ? (
            <>
              <Pressable
                style={[styles.btn, styles.btnGhost]}
                onPress={() => setConfirmDelete(false)}
                disabled={remove.isPending}
              >
                <Text style={styles.btnGhostText}>
                  {t("absences.actions.cancel")}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.btn, styles.btnDanger]}
                onPress={() => remove.mutate()}
                disabled={remove.isPending}
              >
                <Text style={styles.btnDangerText}>
                  {t("absences.confirmDelete")}
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                style={[styles.btn, styles.btnGhost]}
                onPress={() => setEditing(true)}
              >
                <Text style={styles.btnGhostText}>
                  {t("absences.actions.edit")}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.btn, styles.btnDanger]}
                onPress={() => setConfirmDelete(true)}
              >
                <Text style={styles.btnDangerText}>
                  {t("absences.actions.delete")}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}
    </KeyboardScroll>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, backgroundColor: "#f1f5f9" },
  name: {
    fontSize: 22,
    fontFamily: "Manrope_700Bold",
    color: "#0f172a",
  },
  removedBadge: {
    alignSelf: "flex-start",
    backgroundColor: "#fee2e2",
    color: "#b91c1c",
    fontSize: 12,
    fontFamily: "Manrope_600SemiBold",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    marginTop: 6,
  },
  fieldLabel: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#64748b",
    marginTop: 18,
    marginBottom: 2,
  },
  fieldValue: { fontFamily: "Manrope_400Regular", fontSize: 16, color: "#0f172a" },
  errorText: { fontFamily: "Manrope_400Regular", color: "#b91c1c" },
  fromTrip: {
    flexDirection: "row",
    gap: 10,
    alignItems: "flex-start",
    marginTop: 18,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#bae6fd",
    backgroundColor: "#f0f9ff",
  },
  fromTripTitle: { fontSize: 14, fontFamily: "Manrope_600SemiBold", color: "#0c4a6e" },
  fromTripText: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#334155",
    lineHeight: 19,
    marginTop: 3,
  },
  actions: { flexDirection: "row", gap: 10, marginTop: 28 },
  btn: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnPrimary: { backgroundColor: "#0ea5e9" },
  btnPrimaryText: {
    color: "#fff",
    fontFamily: "Manrope_700Bold",
    fontSize: 16,
  },
  btnGhost: { backgroundColor: "#f1f5f9" },
  btnGhostText: {
    color: "#475569",
    fontFamily: "Manrope_600SemiBold",
    fontSize: 16,
  },
  btnDanger: { backgroundColor: "#fee2e2" },
  btnDangerText: {
    color: "#b91c1c",
    fontFamily: "Manrope_700Bold",
    fontSize: 16,
  },
});
