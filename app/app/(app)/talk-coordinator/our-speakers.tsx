import { KeyboardScroll } from "../../../components/KeyboardScroll";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { router } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { OurSpeakerProfile } from "../../../components/talk-coordinator/OurSpeakerProfile";
import { SplitView, splitPicked, useSplit } from "../../../components/talk-coordinator/SplitView";
import { useChosen } from "../../../components/ListDetail";
import { Ionicons } from "@expo/vector-icons";
import {
  ExternalCongregation,
  Publisher,
  PublicTalk,
  externalCongregationsApi,
  publicTalksApi,
  talkExchangeApi,
} from "../../../lib/api";
import {
  computeOutgoingStats,
  OutgoingStats,
} from "../../../lib/speaker-stats";
import { formatRelativeDay } from "../../../lib/relative-time";
import { useAllPublishers } from "../../../lib/useAllPublishers";
import { searchTalks } from "../../../lib/talk-repertoire";
import { useRestrictedScheduled } from "../../../components/RestrictedScheduledCard";
import { failsScreen } from "../../../lib/screen-failure";

export default function OurSpeakersScreen() {
  const { t, i18n } = useTranslation();
  /** Our brothers' trips with a talk no longer given on that date. */
  const restricted = useRestrictedScheduled();
  const restrictedOut = useMemo(
    () =>
      new Set(
        (restricted.data ?? [])
          .filter((u) => u.source === "outgoing")
          .map((u) => `${u.meetingDate}|${u.talkNumber}`),
      ),
    [restricted.data],
  );

  const [search, setSearch] = useState("");
  /**
   * Четыре вида вместо семи кнопок.
   *
   * Было два ряда: три сортировки и четыре отбора, без подписи, какой ряд за
   * что. И они спорили: «Запланированы» про будущее, «Давно не выступал» и
   * «Не выступал» — про прошлое, но с условием «и не запланирован». То есть
   * три из четырёх отвечали на один вопрос: НУЖЕН ЛИ ЭТОМУ БРАТУ ЧЕРЁД.
   *
   * Теперь вид называет задачу, а порядок внутри него — единственно разумный,
   * и выбирать его отдельно не нужно.
   */
  /**
   * Открывается на «Все» — решение Лионеля 11 сентября.
   *
   * «Кому пора» отвечает на самый частый вопрос, но не на единственный: в
   * справочник заходят и просто посмотреть человека, а отфильтрованный при
   * входе список выглядит неполным — половины братьев нет, и непонятно почему.
   */
  const [view, setView] = useState<"due" | "planned" | "never" | "all">("all");

  const publishersQuery = useAllPublishers();
  const congQuery = useQuery({
    queryKey: ["external-congregations"],
    queryFn: () => externalCongregationsApi.list(),
  });
  const talksQuery = useQuery({
    queryKey: ["public-talks", "all"],
    queryFn: () => publicTalksApi.list({ includeInactive: true, limit: 300 }),
  });
  const entriesQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ["talk-exchange"],
    queryFn: () => talkExchangeApi.list(),
  });

  const today = new Date().toLocaleDateString("en-CA");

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

  // Our speakers = active publishers who either carry the public-talk-speaker
  // capability or already have at least one outgoing trip on record.
  const ourSpeakers = useMemo(() => {
    const withTalk = new Set<string>();
    for (const e of entriesQuery.data ?? [])
      if (e.publisherId) withTalk.add(e.publisherId);
    return (publishersQuery.data?.data ?? []).filter(
      (p) =>
        p.isActive &&
        (p.capabilities?.public_talk_speaker === true || withTalk.has(p.id)),
    );
  }, [publishersQuery.data, entriesQuery.data]);

  const statsById = useMemo(() => {
    const m = new Map<string, OutgoingStats>();
    const entries = entriesQuery.data ?? [];
    for (const p of ourSpeakers)
      m.set(
        p.id,
        computeOutgoingStats(p.id, entries, talkById, congById, today),
      );
    return m;
  }, [ourSpeakers, entriesQuery.data, talkById, congById, today]);

  /**
   * «Кто у нас говорит речь №56?» — the request other congregations send
   * (1 December 2026). The search field reads a number (or several, or
   * words of a title) as talks too, and finds the brothers who give them:
   * by the repertoire the coordinator keeps and by what the journal shows.
   */
  const talkHits = useMemo(() => {
    const q = search.trim();
    if (!q) return new Set<number>();
    const catalogue = (talksQuery.data?.data ?? []).map((tk) => ({
      number: tk.number,
      title: tk.title,
      isActive: tk.isActive,
    }));
    // Words of a title match only from three letters on: «ан» is a name.
    if (!/^[\d\s,;№#–-]+$/.test(q) && q.length < 3) return new Set<number>();
    return new Set(searchTalks(q, catalogue, 500).talks.map((tk) => tk.number));
  }, [search, talksQuery.data]);
  const givesOf = (p: Publisher): number[] => {
    if (talkHits.size === 0) return [];
    const his = new Set([
      ...(p.publicTalkNumbers ?? []),
      ...(statsById.get(p.id)?.repertoire ?? []).map((r) => r.talkNumber),
    ]);
    return [...talkHits].filter((n) => his.has(n)).sort((a, b) => a - b);
  };

  const rows = useMemo(() => {
    let list = [...ourSpeakers];
    const q = search.trim().toLowerCase();
    if (q)
      list = list.filter((p) => {
        if (p.displayName.toLowerCase().includes(q)) return true;
        if (givesOf(p).length > 0) return true;
        /**
         * Ищем и по собранию.
         *
         * «Soest» — второй по частоте вопрос после имени: кто туда ездил и кто
         * едет. Прежде поле искало строго по имени, и ответить на него можно
         * было только перебором глазами.
         */
        const x = statsById.get(p.id);
        const where = [
          ...(x?.pastVisits ?? []).map((v) => v.hostCongregation ?? ""),
          ...(x?.futureVisits ?? []).map((v) => v.hostCongregation ?? ""),
        ];
        return where.some((c) => c.toLowerCase().includes(q));
      });

    const st = (p: Publisher) => statsById.get(p.id);
    const nameKey = (p: Publisher) =>
      `${p.lastName ?? ""} ${p.firstName}`.toLowerCase().trim();

    if (view === "planned") {
      // У кого поездка впереди — по её дате, ближайшая первой.
      list = list.filter((p) => !!st(p)?.nextVisit);
      list.sort(
        (a, b) =>
          (st(a)!.nextVisit!.date ?? "").localeCompare(
            st(b)!.nextVisit!.date ?? "",
          ) || nameKey(a).localeCompare(nameKey(b)),
      );
      return list;
    }

    if (view === "never") {
      list = list.filter((p) => (st(p)?.count ?? 0) === 0);
      list.sort((a, b) => nameKey(a).localeCompare(nameKey(b)));
      return list;
    }

    if (view === "all") {
      list.sort((a, b) => nameKey(a).localeCompare(nameKey(b)));
      return list;
    }

    /**
     * «Кому пора» — вид по умолчанию, и он отвечает на вопрос, ради которого
     * экран открывают.
     *
     * Запланированные сюда не попадают вовсе: им черёд уже дан, а прежде они
     * стояли в самом верху — ни разу не выступавший с назначенной поездкой
     * оказывался первым, хотя трогать его не нужно.
     *
     * Внутри: сперва те, кто не выступал НИ РАЗУ, потом по давности — дольше
     * всех молчавшие выше.
     */
    list = list.filter((p) => !st(p)?.nextVisit);
    const key = (p: Publisher) => {
      const x = st(p);
      if (!x || x.count === 0) return "0_";
      return `1_${x.lastVisit?.date ?? ""}`;
    };
    list.sort(
      (a, b) =>
        key(a).localeCompare(key(b)) || nameKey(a).localeCompare(nameKey(b)),
    );
    return list;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- givesOf reads talkHits and statsById
  }, [ourSpeakers, search, view, statsById, talkHits]);

  /**
   * Сколько людей в каждом виде — прямо на кнопке.
   *
   * Иначе, чтобы узнать, есть ли вообще работа, надо переключиться и
   * посмотреть. Число на кнопке отвечает, не открывая её.
   */
  const viewCounts = useMemo(() => {
    const has = (p: Publisher) => statsById.get(p.id);
    return {
      due: ourSpeakers.filter((p) => !has(p)?.nextVisit).length,
      planned: ourSpeakers.filter((p) => !!has(p)?.nextVisit).length,
      never: ourSpeakers.filter((p) => (has(p)?.count ?? 0) === 0).length,
      all: ourSpeakers.length,
    };
  }, [ourSpeakers, statsById]);

  const loading =
    publishersQuery.isLoading ||
    entriesQuery.isLoading ||
    talksQuery.isLoading ||
    congQuery.isLoading;

  /** «14 сент.» — коротко, для метки в углу. */
  const shortDate = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
      day: "numeric",
      month: "short",
    });
  /** «14 сентября» — в строке, где место есть и месяц лучше читать целиком. */
  const longDate = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
      day: "numeric",
      month: "long",
    });

  const appointmentLabel = (p: Publisher) =>
    p.appointment === "elder" || p.appointment === "ministerial_servant"
      ? t(`publishers.appointment.${p.appointment}`)
      : null;

  // Wide window: the list keeps its column, the card stands beside it.
  const split = useSplit();
  // The card open beside the list, in the address: a reload or a link
  // keeps it (4 December 2026).
  const [picked, setPicked] = useChosen('speaker');
  const shown = split ? picked ?? rows[0]?.id ?? null : null;
  const listView = (
      <KeyboardScroll
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.hint}>{t("talkCoordinator.ourSpeakers.hint")}</Text>

        <View style={styles.toolbar}>
          <View style={styles.searchRow}>
            <Ionicons name="search" size={16} color="#94a3b8" />
            <TextInput
              style={styles.searchInput}
              value={search}
              onChangeText={setSearch}
              placeholder={t("talkCoordinator.ourSpeakers.searchPlaceholder")}
              placeholderTextColor="#94a3b8"
            />
            {search ? (
              <Pressable hitSlop={8} onPress={() => setSearch("")}>
                <Ionicons name="close-circle" size={16} color="#cbd5e1" />
              </Pressable>
            ) : null}
          </View>
          <View style={styles.filterRow}>
            {(["due", "planned", "never", "all"] as const).map((m) => (
              <Pressable
                key={m}
                style={[
                  styles.filterChip,
                  view === m && styles.filterChipActive,
                ]}
                onPress={() => setView(m)}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    view === m && styles.filterChipTextActive,
                  ]}
                >
                  {t(`talkCoordinator.ourSpeakers.view.${m}`)} {viewCounts[m]}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {loading ? (
          <ActivityIndicator style={{ marginTop: 24 }} />
        ) : rows.length === 0 ? (
          <Text style={styles.empty}>
            {search || view !== "all"
              ? t("talkCoordinator.ourSpeakers.noResults")
              : t("talkCoordinator.ourSpeakers.empty")}
          </Text>
        ) : (
          rows.map((p) => {
            const st = statsById.get(p.id);
            const apt = appointmentLabel(p);
            return (
              <Pressable
                key={p.id}
                style={({ pressed }) => [
                  styles.row,
                  pressed && styles.rowPressed,
                  shown === p.id && splitPicked,
                ]}
                onPress={() =>
                  split ? setPicked(p.id) : router.push(
                    `/talk-coordinator/our-speaker-profile/${p.id}` as any,
                  )
                }
              >
                <View style={{ flex: 1 }}>
                  <View style={styles.headRow}>
                    <Text style={styles.name}>{p.displayName}</Text>
                    {/*
                      Метка — про одно: занят он или нет.

                      Раньше в строке стояли вперемешку счётчик, давность,
                      ярлык «ездил недавно» и стрелка с «через 2 дн.» — четыре
                      разных смысла подряд, и глаз читал их как один ряд
                      сокращений. Теперь в углу ровно один ответ, а подробности
                      идут фразами ниже.

                      Свободному метка не нужна: её отсутствие и есть «свободен».
                    */}
                    {st?.nextVisit ? (
                      <Text style={styles.badge}>
                        {t(
                          st.nextVisit.local
                            ? "talkCoordinator.ourSpeakers.homeBadge"
                            : "talkCoordinator.ourSpeakers.goesOn",
                          { date: shortDate(st.nextVisit.date) },
                        )}
                      </Text>
                    ) : null}
                  </View>

                  {/* Found by a talk: which of his talks it is, with its
                      title — the answer to the congregation that asked. */}
                  {givesOf(p).length > 0 ? (
                    <Text style={styles.gives} numberOfLines={2}>
                      {t("talkCoordinator.ourSpeakers.gives", {
                        talks: givesOf(p)
                          .map((n) => {
                            const title = (talksQuery.data?.data ?? []).find(
                              (tk) => tk.number === n,
                            )?.title;
                            return title ? `№${n} ${title}` : `№${n}`;
                          })
                          .join(" · "),
                      })}
                    </Text>
                  ) : null}
                  {/*
                    Первая фраза начинается с того, по чему список упорядочен:
                    сколько он не ездил. Тогда порядок и текст говорят одно.
                  */}
                  <Text style={styles.line}>
                    {[
                      apt,
                      !st || st.count === 0
                        ? t("talkCoordinator.ourSpeakers.neverWent")
                        : t(
                            st.lastVisit!.local
                              ? "talkCoordinator.ourSpeakers.sinceLastHome"
                              : "talkCoordinator.ourSpeakers.sinceLast",
                            {
                            rel: formatRelativeDay(
                              st.lastVisit!.date,
                              today,
                              t,
                            ),
                            },
                          ),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>

                  {/* Где он был и сколько всего — одной фразой, с собранием:
                      «когда» без «куда» отвечает на половину вопроса. */}
                  {st && st.count > 0 && st.lastVisit ? (
                    <Text style={styles.line}>
                      {/* A talk at home (a special talk in our own hall,
                          from the talk journal) is not a trip «в собрание не
                          указано» — it says where it was (28 September). */}
                      {t(
                        st.lastVisit.local
                          ? "talkCoordinator.ourSpeakers.lastHome"
                          : st.lastVisit.hostCongregation
                            ? "talkCoordinator.ourSpeakers.lastTrip"
                            : "talkCoordinator.ourSpeakers.lastTripUnknown",
                        {
                          date: shortDate(st.lastVisit.date),
                          where: st.lastVisit.hostCongregation ?? "",
                          count: st.count,
                        },
                      )}
                      {st.distinctCongregations > 1
                        ? " " +
                          t("talkCoordinator.ourSpeakers.inCongregations", {
                            count: st.distinctCongregations,
                          })
                        : ""}
                    </Text>
                  ) : null}

                  {/* Куда и с какой речью едет. Номер речи виден сразу — по
                      нему и замечают, что в то же собрание везут то же самое. */}
                  {st?.nextVisit ? (
                    <Text style={styles.line}>
                      {t(
                        st.nextVisit.local
                          ? "talkCoordinator.ourSpeakers.nextHome"
                          : st.nextVisit.hostCongregation
                            ? "talkCoordinator.ourSpeakers.nextTrip"
                            : "talkCoordinator.ourSpeakers.nextTripUnknown",
                        {
                          date: longDate(st.nextVisit.date),
                          where: st.nextVisit.hostCongregation ?? "",
                        },
                      )}
                      {st.nextVisit.talkNumber
                        ? ", " +
                          t("talkCoordinator.ourSpeakers.withTalk", {
                            n: st.nextVisit.talkNumber,
                          })
                        : ""}
                    </Text>
                  ) : null}

                  {/* Едет с речью, которую на эту дату уже не говорят (28
                      сентября: «Едет 25 октября в Unna, речь №87» при снятой
                      №87 — и ни слова). Решает координатор с братом. */}
                  {st?.nextVisit &&
                  restrictedOut.has(
                    `${st.nextVisit.date}|${st.nextVisit.talkNumber}`,
                  ) ? (
                    <View style={styles.restrictBadge}>
                      <Ionicons name="close-circle" size={12} color="#b45309" />
                      <Text style={styles.restrictText}>
                        {t("publicTalks.restrictedScheduled.badge", {
                          n: st.nextVisit.talkNumber,
                        })}
                      </Text>
                    </View>
                  ) : null}

                  {/* Тот же приход второй раз подряд — сказано спокойно, без
                      цвета: заметит тот, кто смотрит на этого брата. */}
                  {st?.nextVisit &&
                  st.lastVisit &&
                  st.nextVisit.hostCongregationId &&
                  st.nextVisit.hostCongregationId ===
                    st.lastVisit.hostCongregationId ? (
                    <Text style={styles.line}>
                      {t("talkCoordinator.ourSpeakers.sameAgain", {
                        where: st.nextVisit.hostCongregation ?? "",
                      })}
                    </Text>
                  ) : null}

                  {/* Сколько речей у него наготове — отвечает на просьбу
                      принимающего собрания «а по такой теме есть?». */}
                  {/* The repertoire he keeps and what the journal shows him
                      giving, once each (1 December 2026). */}
                  {(() => {
                    const count = new Set([
                      ...(p.publicTalkNumbers ?? []),
                      ...(st?.repertoire ?? []).map((r) => r.talkNumber),
                    ]).size;
                    return count > 0 ? (
                      <Text style={styles.lineMuted}>
                        {t("talkCoordinator.ourSpeakers.repertoire", { count })}
                      </Text>
                    ) : null;
                  })()}
                </View>
              </Pressable>
            );
          })
        )}
      </KeyboardScroll>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#f1f5f9" }}>
      {split ? (
        <SplitView
          list={listView}
          detail={shown ? <OurSpeakerProfile key={shown} id={shown} /> : null}
          emptyText={t("talkCoordinator.split.pickSpeaker")}
        />
      ) : (
        listView
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  gives: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "Manrope_600SemiBold",
    color: "#15803d",
  },
  restrictBadge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 4,
    backgroundColor: "#fef3c7",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 4,
  },
  restrictText: { fontSize: 12, color: "#92400e", fontFamily: "Manrope_600SemiBold" },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  muted: { color: "#64748b", fontSize: 15, textAlign: "center" },
  container: { padding: 16, paddingBottom: 40 },
  hint: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b", marginBottom: 16, lineHeight: 18 },

  toolbar: { marginBottom: 12, gap: 8 },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#fff",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchInput: { fontFamily: "Manrope_400Regular", flex: 1, fontSize: 15, color: "#0f172a", paddingVertical: 0 },
  segmentRow: {
    flexDirection: "row",
    backgroundColor: "#e2e8f0",
    borderRadius: 10,
    padding: 2,
  },
  segment: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: "center",
  },
  segmentActive: { backgroundColor: "#fff" },
  segmentText: {
    fontSize: 13,
    color: "#64748b",
    fontFamily: "Manrope_500Medium",
  },
  segmentTextActive: {
    color: "#0f172a",
    fontFamily: "Manrope_700Bold",
  },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#fff",
  },
  filterChipActive: { backgroundColor: "#0ea5e9", borderColor: "#0ea5e9" },
  filterChipText: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#475569" },
  filterChipTextActive: {
    color: "#fff",
    fontFamily: "Manrope_600SemiBold",
  },

  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#fff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  rowPressed: { backgroundColor: "#f8fafc" },
  name: {
    fontSize: 15,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
  },
  sub: { fontSize: 13, color: "#475569", marginTop: 1 },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 3,
  },
  statusText: { fontSize: 13, color: "#64748b" },
  statusRecent: {
    color: "#b45309",
    fontFamily: "Manrope_600SemiBold",
  },
  headRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  badge: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: "#0369a1",
    backgroundColor: "#e0f2fe",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: "hidden",
  },
  line: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#475569", lineHeight: 18, marginTop: 2 },
  lineMuted: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#94a3b8", marginTop: 2 },
  statusNever: {
    fontSize: 13,
    color: "#94a3b8",
    marginTop: 3,
  },
  upcomingTag: { flexDirection: "row", alignItems: "center", gap: 3 },
  upcomingText: {
    fontSize: 13,
    color: "#0369a1",
    fontFamily: "Manrope_600SemiBold",
  },
  empty: { fontFamily: "Manrope_400Regular", fontSize: 14, color: "#94a3b8", textAlign: "center", marginTop: 24 },
});
