import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Ionicons } from "@expo/vector-icons";
import {
  ExternalCongregation,
  PublicTalk,
  externalCongregationsApi,
  ourSpeakersApi,
  publicTalksApi,
  talkExchangeApi,
} from "../../../../lib/api";
import {
  historyOf,
  journalOffer,
  repertoireRows,
  type CatalogueTalk,
} from "../../../../lib/talk-repertoire";
import { RepertoireList } from "../../../../components/RepertoireList";
import { RepertoirePicker } from "../../../../components/RepertoirePicker";
import { Sheet } from "../../../../components/Sheet";
import { KeyboardScroll } from "../../../../components/KeyboardScroll";
import { ALL_PUBLISHERS_KEY } from "../../../../lib/useAllPublishers";
import {
  computeOutgoingStats,
  OutgoingVisit,
} from "../../../../lib/speaker-stats";
import { formatRelativeDay } from "../../../../lib/relative-time";
import { useAllPublishers } from "../../../../lib/useAllPublishers";
import { failsScreen } from "../../../../lib/screen-failure";

const todayISO = () => new Date().toLocaleDateString("en-CA");

export default function OurSpeakerProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  // On a wide screen the repertoire floats as a window over the card instead
  // of stretching a 190-row list across the whole desktop (2 December 2026).
  const wideSheet = useWindowDimensions().width >= 768;

  const publishersQuery = useAllPublishers();
  const congQuery = useQuery({
    queryKey: ["external-congregations"],
    queryFn: () => externalCongregationsApi.list(),
  });
  const entriesQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ["talk-exchange"],
    queryFn: () => talkExchangeApi.list(),
  });
  const talksQuery = useQuery({
    queryKey: ["public-talks", "all"],
    queryFn: () => publicTalksApi.list({ includeInactive: true, limit: 300 }),
  });

  const publisher =
    (publishersQuery.data?.data ?? []).find((p) => p.id === id) ?? null;

  const talkById = useMemo(() => {
    const m = new Map<string, PublicTalk>();
    for (const tk of talksQuery.data?.data ?? []) m.set(tk.id, tk);
    return m;
  }, [talksQuery.data]);
  const congById = useMemo(() => {
    const m = new Map<string, ExternalCongregation>();
    for (const c of congQuery.data ?? []) m.set(c.id, c);
    return m;
  }, [congQuery.data]);

  const today = todayISO();
  const stats = useMemo(
    () =>
      publisher
        ? computeOutgoingStats(
            publisher.id,
            entriesQuery.data ?? [],
            talkById,
            congById,
            today,
          )
        : null,
    [publisher, entriesQuery.data, talkById, congById, today],
  );

  /**
   * The repertoire the coordinator keeps (1 December 2026), beside what the
   * journal shows him giving: the journal fills it in one tap, the rest he
   * types — several numbers at once — or finds by words of a title.
   */
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<number[]>([]);
  /** The list the sheet opened from — sent as «previous» with the save. */
  const [base, setBase] = useState<number[]>([]);
  const [changedMeanwhile, setChangedMeanwhile] = useState(false);
  const catalogueReady = talksQuery.isSuccess;
  const catalogue = useMemo<CatalogueTalk[]>(
    () =>
      (talksQuery.data?.data ?? []).map((tk) => ({
        number: tk.number,
        title: tk.title,
        isActive: tk.isActive,
        retiredUntil: tk.retiredUntil ?? null,
      })),
    [talksQuery.data],
  );
  const history = useMemo(
    () =>
      historyOf([...(stats?.pastVisits ?? []), ...(stats?.futureVisits ?? [])], today),
    [stats, today],
  );
  const kept = publisher?.publicTalkNumbers ?? [];
  const offer = journalOffer(kept, history);
  const saveTalks = useMutation({
    mutationFn: (v: { numbers: number[]; previous: number[] }) =>
      ourSpeakersApi.setTalks(publisher!.id, v.numbers, v.previous),
    onSuccess: (saved) => {
      // The card shows the saved list at once, not the old one until the
      // list comes back (independent review, 1 December 2026).
      queryClient.setQueriesData<{ data: { id: string }[] }>(
        { queryKey: ALL_PUBLISHERS_KEY },
        (old) =>
          old
            ? {
                ...old,
                data: old.data.map((p) =>
                  p.id === saved.publisherId
                    ? { ...p, publicTalkNumbers: saved.talkNumbers }
                    : p,
                ),
              }
            : old,
      );
      queryClient.invalidateQueries({ queryKey: ALL_PUBLISHERS_KEY });
      setEditing(false);
    },
    onError: (err) => {
      const data = (
        err as { response?: { data?: { code?: string; talkNumbers?: number[] } } }
      )?.response?.data;
      if (data?.code === "REPERTOIRE_CHANGED") {
        // Someone saved a moment ago: what is stored now becomes the base,
        // and the coordinator looks before saving again.
        setChangedMeanwhile(true);
        if (Array.isArray(data.talkNumbers)) {
          // What the other device changed is carried into this draft (added
          // there — added here, removed there — removed here), so saving
          // again keeps both people's work instead of laying one over the
          // other.
          const stored = data.talkNumbers;
          setDraft((d) => {
            const was = new Set(base);
            const now = new Set(stored);
            const next = new Set(d);
            for (const n of stored) if (!was.has(n)) next.add(n);
            for (const n of base) if (!now.has(n)) next.delete(n);
            return [...next].sort((a, b) => a - b);
          });
          setBase(stored);
        }
        queryClient.invalidateQueries({ queryKey: ALL_PUBLISHERS_KEY });
      }
    },
  });
  const draftChanged =
    [...new Set(draft)].sort((a, b) => a - b).join(",") !==
    [...new Set(base)].sort((a, b) => a - b).join(",");
  const openEditor = () => {
    saveTalks.reset();
    setChangedMeanwhile(false);
    setBase([...kept]);
    setDraft([...kept].sort((a, b) => a - b));
    setEditing(true);
  };

  const loading =
    publishersQuery.isLoading ||
    congQuery.isLoading ||
    entriesQuery.isLoading ||
    talksQuery.isLoading;

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }
  if (!publisher || !stats) {
    return (
      <View style={styles.center}>
        <Text style={styles.muted}>
          {t("talkCoordinator.ourSpeakerProfile.notFound")}
        </Text>
      </View>
    );
  }

  const phone = publisher.mobilePhone;
  const appointmentLabel =
    publisher.appointment === "elder" ||
    publisher.appointment === "ministerial_servant"
      ? t(`publishers.appointment.${publisher.appointment}`)
      : null;

  const fmtDate = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

  /**
   * Снятая речь — сказать прямо, и теми же словами, что в журнале.
   *
   * Карточка о снятии не знала ничего: у брата в предстоящей поездке могла
   * стоять речь, которую больше не преподносят, и заметить это было неоткуда.
   * Слова взяты готовые — чтобы одно и то же в двух местах не называлось
   * по-разному.
   */
  const talkRestriction = (talkNumber: number | null): string | null => {
    if (talkNumber == null) return null;
    const tk = [...talkById.values()].find((x) => x.number === talkNumber);
    if (!tk || tk.isActive) return null;
    const day = (iso: string) =>
      new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
    if (!tk.retiredFrom) return t("publicTalks.retiredPlain");
    return tk.retiredUntil
      ? t("publicTalks.pausedBetween", {
          from: day(tk.retiredFrom),
          until: day(tk.retiredUntil),
        })
      : t("publicTalks.retiredFrom", { date: day(tk.retiredFrom) });
  };

  /**
   * Ту же речь — в то же собрание.
   *
   * Проверяется только для предстоящих: в прошлом это уже факт, и говорить о
   * нём поздно. Сведения для проверки лежали рядом и не использовались.
   */
  const repeatsHere = (v: OutgoingVisit): boolean =>
    !!v.talkNumber &&
    !!v.hostCongregationId &&
    stats.pastVisits.some(
      (x) =>
        x.talkNumber === v.talkNumber &&
        x.hostCongregationId === v.hostCongregationId,
    );

  const renderVisit = (v: OutgoingVisit, upcoming = false) => (
    <View key={v.id} style={styles.visitRow}>
      <View style={styles.visitDateCol}>
        <Text style={styles.visitDate}>{fmtDate(v.date)}</Text>
        <Text style={styles.visitRel}>
          {formatRelativeDay(v.date, today, t)}
        </Text>
      </View>
      <View style={styles.visitTalkCol}>
        <Text style={styles.visitHost} numberOfLines={1}>
          {v.local
            ? t("talkCoordinator.ourSpeakerProfile.here")
            : (v.hostCongregation ??
              t("talkCoordinator.ourSpeakerProfile.noCongregation"))}
        </Text>
        {v.talkNumber != null ? (
          <Text style={styles.visitTalk}>
            <Text style={styles.visitNum}>№{v.talkNumber}</Text>
            {v.talkTitle ? ` — ${v.talkTitle}` : ""}
          </Text>
        ) : (
          <Text style={styles.visitTalkMuted}>
            {t("talkCoordinator.ourSpeakerProfile.noTalk")}
          </Text>
        )}
        {talkRestriction(v.talkNumber) ? (
          <Text style={styles.visitWarn}>{talkRestriction(v.talkNumber)}</Text>
        ) : null}
        {upcoming && repeatsHere(v) ? (
          <Text style={styles.visitNote}>
            {t("talkCoordinator.ourSpeakerProfile.sameTalkThere")}
          </Text>
        ) : null}
        {v.tentative ? (
          <Text style={styles.tentative}>
            {t("talkCoordinator.ourSpeakerProfile.tentative")}
          </Text>
        ) : null}
      </View>
    </View>
  );

  return (
    // keyboard-ok: no field on the card itself; the repertoire is typed in a Sheet, which keeps it above the keyboard
    <ScrollView contentContainerStyle={styles.container}>
      {/* Header */}
      <View style={styles.card}>
        <Text style={styles.name}>{publisher.displayName}</Text>
        {appointmentLabel ? (
          <Text style={styles.cong}>{appointmentLabel}</Text>
        ) : null}
        {phone ? (
          <Pressable
            style={styles.phoneRow}
            onPress={() => void Linking.openURL(`tel:${phone}`)}
          >
            <Ionicons name="call-outline" size={15} color="#0369a1" />
            <Text style={styles.phone}>{phone}</Text>
          </Pressable>
        ) : null}
      </View>

      {/* Stats band */}
      {/*
        Жёлтая рамка ушла вместе с полосой «недавно выступал»: решение Лионеля
        11 сентября — такого предупреждения не нужно вовсе. Числа остаются
        числами и ни о чём не просят.
      */}
      <View style={styles.statsBand}>
        <View style={styles.stat}>
          <Text style={styles.statNum}>{stats.count}</Text>
          <Text style={styles.statLabel}>
            {t("talkCoordinator.ourSpeakerProfile.timesOut")}
          </Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.stat}>
          <Text style={styles.statText}>
            {stats.lastVisit
              ? formatRelativeDay(stats.lastVisit.date, today, t)
              : t("talkCoordinator.ourSpeakerProfile.never")}
          </Text>
          <Text style={styles.statLabel}>
            {t("talkCoordinator.ourSpeakerProfile.lastTime")}
          </Text>
        </View>
        {stats.distinctCongregations > 0 ? (
          <>
            <View style={styles.statDivider} />
            <View style={styles.stat}>
              <Text style={styles.statNum}>{stats.distinctCongregations}</Text>
              <Text style={styles.statLabel}>
                {t("talkCoordinator.ourSpeakerProfile.congregations")}
              </Text>
            </View>
          </>
        ) : null}
      </View>

      {/* Upcoming */}
      <Text style={styles.sectionTitle}>
        {t("talkCoordinator.ourSpeakerProfile.upcoming")}
      </Text>
      <View style={styles.card}>
        {stats.futureVisits.length === 0 ? (
          <Text style={styles.sectionEmpty}>
            {t("talkCoordinator.ourSpeakerProfile.noUpcoming")}
          </Text>
        ) : (
          stats.futureVisits.map((v) => renderVisit(v, true))
        )}
      </View>

      {/* History */}
      <Text style={styles.sectionTitle}>
        {t("talkCoordinator.ourSpeakerProfile.history")}
      </Text>
      <View style={styles.card}>
        {stats.pastVisits.length === 0 ? (
          <Text style={styles.sectionEmpty}>
            {t("talkCoordinator.ourSpeakerProfile.noHistory")}
          </Text>
        ) : (
          stats.pastVisits.map((v) => renderVisit(v))
        )}
      </View>

      {/* Repertoire — kept by the coordinator, read beside the journal. */}
      <View style={styles.repHead}>
        <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
          {t("talkCoordinator.repertoire.title", { count: kept.length })}
        </Text>
        <Pressable
          onPress={openEditor}
          accessibilityRole="button"
          hitSlop={8}
          style={styles.repEdit}
        >
          <Ionicons name="create-outline" size={16} color="#0369a1" />
          <Text style={styles.repEditText}>
            {kept.length > 0
              ? t("talkCoordinator.repertoire.edit")
              : t("talkCoordinator.repertoire.fill")}
          </Text>
        </Pressable>
      </View>
      <View style={styles.card}>
        {kept.length > 0 ? (
          <RepertoireList
            rows={repertoireRows(kept, catalogue, history)}
            variant="ours"
            catalogueReady={catalogueReady}
          />
        ) : (
          <Text style={styles.repEmpty}>
            {t("talkCoordinator.repertoire.empty")}
          </Text>
        )}
        {offer ? (
          <Pressable
            onPress={() => {
              saveTalks.reset();
              saveTalks.mutate({
                numbers: [...kept, ...offer.numbers],
                previous: kept,
              });
            }}
            disabled={saveTalks.isPending}
            accessibilityRole="button"
            style={styles.repJournal}
          >
            <Text style={styles.repJournalText}>
              {t(
                offer.kind === "first"
                  ? "talkCoordinator.repertoire.fromJournal"
                  : "talkCoordinator.repertoire.plannedNotListed",
                { numbers: offer.numbers.map((n) => `№${n}`).join(", ") },
              )}{" "}
              <Text style={styles.repJournalAdd}>
                {t("talkCoordinator.repertoire.addThem")}
              </Text>
            </Text>
          </Pressable>
        ) : null}
        {saveTalks.isError && !editing ? (
          <Text style={styles.repError}>
            {changedMeanwhile
              ? t("talkCoordinator.repertoire.changedMeanwhile")
              : t("talkCoordinator.repertoire.saveFailed")}
          </Text>
        ) : null}
      </View>

      <Sheet
        visible={editing}
        title={t("talkCoordinator.repertoire.editorTitle")}
        subtitle={publisher.displayName}
        onClose={() => setEditing(false)}
        closeLabel={t("common.cancel")}
        variant={wideSheet ? "centered" : "full"}
        fills
        footer={
          <View>
            {saveTalks.isError ? (
              <Text style={styles.repError}>
                {changedMeanwhile
                  ? t("talkCoordinator.repertoire.changedMeanwhile")
                  : t("talkCoordinator.repertoire.saveFailed")}
              </Text>
            ) : null}
            {/* The button says what it will do: save N talks, or — when
                nothing changed — simply close (2 December 2026). */}
            <Pressable
              onPress={() => {
                if (!draftChanged) {
                  setEditing(false);
                  return;
                }
                setChangedMeanwhile(false);
                saveTalks.mutate({ numbers: draft, previous: base });
              }}
              disabled={saveTalks.isPending}
              accessibilityRole="button"
              style={[
                styles.repSave,
                !draftChanged && styles.repSaveIdle,
                saveTalks.isPending && { opacity: 0.6 },
              ]}
            >
              <Text
                style={[styles.repSaveText, !draftChanged && styles.repSaveIdleText]}
              >
                {!draftChanged
                  ? t("talkCoordinator.repertoire.unchanged")
                  : draft.length === 0
                    ? t("talkCoordinator.repertoire.saveEmpty")
                    : t("talkCoordinator.repertoire.saveCount", {
                        count: draft.length,
                      })}
              </Text>
            </Pressable>
          </View>
        }
      >
        {/* Its own scroller (2 December 2026): the whole-screen sheet puts
            its children in a plain box, and the catalogue past the first
            screen could not be reached — neither on a phone nor in a
            browser; only the search found the rest. */}
        <KeyboardScroll
          pad={false}
          style={styles.sheetScroll}
          contentContainerStyle={styles.sheetBody}
          keyboardShouldPersistTaps="handled"
        >
          <RepertoirePicker
            value={draft}
            onChange={setDraft}
            catalogue={catalogue}
            catalogueReady={catalogueReady}
            browse
            suggest={journalOffer([], history)?.numbers ?? []}
          />
        </KeyboardScroll>
      </Sheet>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  repHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
    marginTop: 4,
  },
  repEdit: { flexDirection: "row", alignItems: "center", gap: 4 },
  repEditText: {
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
  },
  repEmpty: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "Manrope_400Regular",
    color: "#64748b",
  },
  repJournal: {
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: "#f0f9ff",
  },
  repJournalText: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "Manrope_500Medium",
    color: "#075985",
  },
  repJournalAdd: {
    fontFamily: "Manrope_700Bold",
    textDecorationLine: "underline",
  },
  repError: {
    marginTop: 8,
    fontSize: 13,
    fontFamily: "Manrope_500Medium",
    color: "#b91c1c",
  },
  repSave: {
    backgroundColor: "#0369a1",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  repSaveIdle: { backgroundColor: "#e2e8f0" },
  repSaveIdleText: { color: "#475569" },
  sheetScroll: { flex: 1 },
  sheetBody: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24 },
  repSaveText: {
    fontSize: 15,
    fontFamily: "Manrope_700Bold",
    color: "#fff",
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  muted: { fontFamily: "Manrope_400Regular", color: "#64748b", fontSize: 15, textAlign: "center" },
  container: { padding: 16, paddingBottom: 48 },
  card: {
    backgroundColor: "#fff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 14,
    marginBottom: 14,
  },
  name: {
    fontSize: 20,
    fontFamily: "Manrope_700Bold",
    color: "#0f172a",
  },
  cong: { fontFamily: "Manrope_400Regular", fontSize: 14, color: "#475569", marginTop: 2 },
  phoneRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  phone: { fontFamily: "Manrope_400Regular", fontSize: 15, color: "#0369a1" },

  statsBand: {
    flexDirection: "row",
    alignItems: "stretch",
    backgroundColor: "#fff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingVertical: 12,
    marginBottom: 14,
  },
  stat: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2 },
  statDivider: { width: 1, backgroundColor: "#e2e8f0" },
  statNum: {
    fontSize: 20,
    fontFamily: "Manrope_700Bold",
    color: "#0f172a",
  },
  statText: {
    fontSize: 14,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
    textAlign: "center",
  },
  statLabel: { fontFamily: "Manrope_400Regular", fontSize: 11, color: "#94a3b8", textAlign: "center" },

  sectionTitle: {
    fontSize: 13,
    fontFamily: "Manrope_600SemiBold",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: 0.3,
    marginBottom: 8,
    marginLeft: 2,
  },
  sectionEmpty: { fontFamily: "Manrope_400Regular", fontSize: 14, color: "#94a3b8" },

  visitRow: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#f1f5f9",
  },
  visitDateCol: { width: 112 },
  visitDate: {
    fontSize: 14,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
  },
  visitRel: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#94a3b8", marginTop: 1 },
  visitTalkCol: { flex: 1 },
  visitHost: {
    fontSize: 14,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
  },
  visitTalk: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#475569", lineHeight: 18, marginTop: 1 },
  visitNum: {
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
  },
  /** Снятая речь — предупреждение, его надо увидеть. */
  visitWarn: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#b45309", marginTop: 3, lineHeight: 17 },
  /** Повтор темы в то же собрание — сведение, сказанное спокойно. */
  visitNote: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#64748b", marginTop: 3, lineHeight: 17 },
  visitTalkMuted: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#94a3b8",
    marginTop: 1,
  },
  tentative: { fontFamily: "Manrope_400Regular", fontSize: 11, color: "#b45309", marginTop: 2 },

  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  talkChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#0369a1",
    backgroundColor: "#eff6ff",
  },
  talkChipText: {
    fontSize: 13,
    fontFamily: "Manrope_600SemiBold",
    color: "#0369a1",
  },
  /** Речь, которую он ещё не говорил, но повезёт. */
  talkChipPlanned: { borderColor: "#bae6fd", backgroundColor: "#f0f9ff" },
  talkChipPlannedMark: { fontFamily: "Manrope_400Regular", fontSize: 11, color: "#0369a1", marginLeft: 4 },
  talkChipCount: {
    fontSize: 12,
    fontFamily: "Manrope_700Bold",
    color: "#64748b",
  },
  repertoireLegend: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#94a3b8", marginTop: 10 },
});
