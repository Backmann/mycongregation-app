import { useMemo, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Ionicons } from "@expo/vector-icons";
import {
  MAX_TALK_NUMBER,
  catalogueSections,
  searchTalks,
  type CatalogueTalk,
} from "../lib/talk-repertoire";

/**
 * Choosing a speaker's talks (1 December 2026; redone 2 December after
 * Lionel's look on a phone: «поработать на UX, в премиальном стиле»).
 *
 * One list with a tick for each talk — tap to take, tap again to leave — so
 * nobody needs to know a number by heart:
 *
 * - «Из журнала» while the list is empty: what he has given or is going to
 *   give, added in one tap;
 * - «Выбрано · N»: in its own sheet a short line of numbers, each with a
 *   cross; inside a form, full rows (there is no catalogue to tick in);
 * - the catalogue below («Каталог · 159»), or what the search found. A row
 *   STAYS where it is when ticked — only its circle turns into a tick. On
 *   a phone a row that jumped up to «Выбрано» moved the list under the
 *   finger, and the next tap landed on the wrong talk (2 December 2026);
 * - the retired talks last, folded («Снятые · 31»).
 *
 * The one field takes a number, several at once («12, 48»), a range
 * («12-14») or words of a title. A number the catalogue does not hold is
 * named and added only on request; one no talk can have is named.
 *
 * `browse`: in its own sheet the whole catalogue is shown to scroll through;
 * inside a longer form (the guest editor) only what the search finds, so the
 * form stays short. Controlled: the screen owns the list and saves it.
 */
export function RepertoirePicker({
  value,
  onChange,
  catalogue,
  catalogueReady = true,
  browse = false,
  suggest = [],
}: {
  value: number[];
  onChange: (numbers: number[]) => void;
  catalogue: CatalogueTalk[];
  /** False while the catalogue has not come: said, and numbers still go in. */
  catalogueReady?: boolean;
  /** Show the whole catalogue when nothing is searched (in its own sheet). */
  browse?: boolean;
  /** Talks the journal shows him giving: offered in one tap while empty. */
  suggest?: number[];
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const found = useMemo(
    () => searchTalks(query, catalogue, 60),
    [query, catalogue],
  );
  const have = new Set(value);
  const byNumber = useMemo(
    () => new Map(catalogue.map((c) => [c.number, c])),
    [catalogue],
  );
  const set = (numbers: number[]) =>
    onChange([...new Set(numbers)].sort((a, b) => a - b));
  const toggle = (n: number) =>
    have.has(n) ? set(value.filter((x) => x !== n)) : set([...value, n]);
  const searching = query.trim() !== "";
  const toAdd = found.talks.filter((tk) => !have.has(tk.number));
  const unknownAllowed = found.unknown.filter(
    (n) => n <= MAX_TALK_NUMBER && !have.has(n),
  );
  const offer = suggest.filter((n) => !have.has(n));
  // The journal card is offered once per opening, while the list starts
  // empty — and it STAYS for that opening: had it vanished on the first
  // tick below it, the list would jump under the finger.
  const [offerHere] = useState(value.length === 0);
  const sections = useMemo(() => catalogueSections(catalogue), [catalogue]);
  const [showRetired, setShowRetired] = useState(false);
  /** What was found, or the whole catalogue — every row in its own place. */
  const listed = searching ? found.talks : browse ? sections.active : [];

  const row = (n: number, on: boolean) => {
    const talk = byNumber.get(n);
    return (
      <Pressable
        key={n}
        onPress={() => toggle(n)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        aria-checked={on}
        accessibilityLabel={`№${n} ${talk?.title ?? ""}`}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      >
        <View style={[styles.badge, on && styles.badgeOn]}>
          <Text style={[styles.badgeText, on && styles.badgeTextOn]}>{n}</Text>
        </View>
        <View style={styles.rowBody}>
          <Text
            style={[styles.title, talk && !talk.isActive && styles.titleRetired]}
          >
            {talk?.title ??
              (catalogueReady
                ? t("talkCoordinator.repertoire.unknown")
                : t("talkCoordinator.repertoire.noTitle"))}
          </Text>
          {talk && !talk.isActive ? (
            <Text style={styles.retired}>
              {talk.retiredUntil
                ? t("talkCoordinator.repertoire.pausedUntil", {
                    date: talk.retiredUntil.slice(0, 10),
                  })
                : t("talkCoordinator.repertoire.retired")}
            </Text>
          ) : null}
        </View>
        <Ionicons
          name={on ? "checkmark-circle" : "ellipse-outline"}
          size={24}
          color={on ? "#15803d" : "#cbd5e1"}
        />
      </Pressable>
    );
  };

  return (
    <View>
      <View style={styles.search}>
        <Ionicons name="search" size={18} color="#94a3b8" />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder={t("talkCoordinator.repertoire.searchPlaceholder")}
          placeholderTextColor="#94a3b8"
          autoCorrect={false}
          accessibilityLabel={t("talkCoordinator.repertoire.searchPlaceholder")}
        />
        {searching ? (
          <Pressable
            onPress={() => setQuery("")}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t("talkCoordinator.repertoire.clearSearch")}
          >
            <Ionicons name="close-circle" size={18} color="#cbd5e1" />
          </Pressable>
        ) : null}
      </View>
      <Text style={styles.help}>{t("talkCoordinator.repertoire.searchHelp")}</Text>
      {!catalogueReady ? (
        <Text style={styles.noCatalogue}>
          {t("talkCoordinator.repertoire.noCatalogue")}
        </Text>
      ) : null}

      {/* What the field says beyond the rows: a list of numbers to take at
          once, numbers the catalogue lacks, numbers no talk can have. */}
      {searching && found.numbers && toAdd.length > 1 ? (
        <Pressable
          onPress={() => {
            set([...value, ...toAdd.map((tk) => tk.number)]);
            setQuery("");
          }}
          accessibilityRole="button"
          style={styles.action}
        >
          <Ionicons name="add-circle" size={18} color="#0369a1" />
          <Text style={styles.actionText}>
            {t("talkCoordinator.repertoire.addAll", { count: toAdd.length })}
          </Text>
        </Pressable>
      ) : null}
      {searching && found.unknown.length > 0 ? (
        <View style={styles.note}>
          <Text style={styles.noteText}>
            {t("talkCoordinator.repertoire.notInCatalogue", {
              numbers: found.unknown.map((n) => `№${n}`).join(", "),
            })}
          </Text>
          {unknownAllowed.length > 0 ? (
            <Pressable
              onPress={() => set([...value, ...unknownAllowed])}
              accessibilityRole="button"
              hitSlop={6}
            >
              <Text style={styles.noteAction}>
                {t("talkCoordinator.repertoire.addAnyway")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {searching && found.impossible.length > 0 ? (
        <View style={styles.note}>
          <Text style={styles.noteText}>
            {t("talkCoordinator.repertoire.noSuchNumber", {
              numbers: found.impossible.map((n) => `№${n}`).join(", "),
            })}
          </Text>
        </View>
      ) : null}

      {/* The journal, while nothing is chosen yet: the first filling is a tap. */}
      {!searching && offerHere && offer.length > 0 ? (
        <View style={styles.offer}>
          <Text style={styles.offerHead}>
            {t("talkCoordinator.repertoire.offerHead", { count: offer.length })}
          </Text>
          <Text style={styles.offerBody}>
            {offer.map((n) => `№${n}`).join(", ")} —{" "}
            {t("talkCoordinator.repertoire.offerWhy")}
          </Text>
          <Pressable
            onPress={() => set([...value, ...offer])}
            accessibilityRole="button"
            style={styles.offerBtn}
          >
            <Text style={styles.offerBtnText}>
              {t("talkCoordinator.repertoire.addThemAll")}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* In its own sheet the line is always there, the same height empty
          or not: the first tick or the last untick does not move the list. */}
      {value.length > 0 || browse ? (
        <>
          <Text style={styles.group}>
            {t("talkCoordinator.repertoire.chosen", { count: value.length })}
          </Text>
          {browse && value.length === 0 ? (
            <Text style={styles.chipsEmpty}>
              {t("talkCoordinator.repertoire.chosenNone")}
            </Text>
          ) : browse ? (
            <View style={styles.chips}>
              {value.map((n) => (
                <Pressable
                  key={n}
                  onPress={() => toggle(n)}
                  accessibilityRole="button"
                  accessibilityLabel={t("talkCoordinator.repertoire.removeTalk", {
                    number: n,
                    title: byNumber.get(n)?.title ?? "",
                  })}
                  hitSlop={4}
                  style={({ pressed }) => [styles.chip, pressed && styles.rowPressed]}
                >
                  <Text style={styles.chipText}>{n}</Text>
                  <Ionicons name="close" size={14} color="#15803d" />
                </Pressable>
              ))}
            </View>
          ) : (
            <View style={styles.card}>{value.map((n) => row(n, true))}</View>
          )}
        </>
      ) : null}

      {searching && listed.length > 0 ? (
        <Text style={styles.group}>
          {t("talkCoordinator.repertoire.found", {
            count: listed.length + found.more,
          })}
        </Text>
      ) : browse && listed.length > 0 ? (
        <Text style={styles.group}>
          {t("talkCoordinator.repertoire.catalogue", {
            count: sections.active.length,
          })}
        </Text>
      ) : null}
      {listed.length > 0 ? (
        <View style={styles.card}>
          {listed.map((tk) => row(tk.number, have.has(tk.number)))}
        </View>
      ) : searching &&
        found.talks.length === 0 &&
        found.unknown.length === 0 &&
        found.impossible.length === 0 ? (
        <Text style={styles.nothing}>{t("talkCoordinator.repertoire.noMatch")}</Text>
      ) : null}
      {searching && found.more > 0 ? (
        <Text style={styles.nothing}>
          {t("talkCoordinator.repertoire.moreFound", { count: found.more })}
        </Text>
      ) : null}
      {browse && !searching && sections.retired.length > 0 ? (
        <>
          <Pressable
            onPress={() => setShowRetired((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: showRetired }}
            aria-expanded={showRetired}
            style={styles.foldHead}
          >
            <Text style={[styles.group, styles.foldText]}>
              {t("talkCoordinator.repertoire.retiredGroup", {
                count: sections.retired.length,
              })}
            </Text>
            <Ionicons
              name={showRetired ? "chevron-up" : "chevron-down"}
              size={16}
              color="#64748b"
            />
          </Pressable>
          {showRetired ? (
            <View style={styles.card}>
              {sections.retired.map((tk) => row(tk.number, have.has(tk.number)))}
            </View>
          ) : null}
        </>
      ) : null}
      {!browse && !searching && value.length === 0 && offer.length === 0 ? (
        <Text style={styles.nothing}>
          {t("talkCoordinator.repertoire.pickerEmpty")}
        </Text>
      ) : null}
    </View>
  );
}

/** One line of chosen numbers; the empty line keeps the same height. */
const CHIP_H = 32;

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, minHeight: CHIP_H },
  chipsEmpty: {
    height: CHIP_H,
    lineHeight: CHIP_H,
    fontSize: 13,
    fontFamily: "Manrope_400Regular",
    color: "#94a3b8",
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingLeft: 12,
    paddingRight: 8,
    height: CHIP_H,
    borderRadius: 999,
    backgroundColor: "#dcfce7",
  },
  chipText: { fontSize: 14, fontFamily: "Manrope_700Bold", color: "#15803d" },
  foldHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 18,
    marginBottom: 8,
  },
  foldText: { flexShrink: 1, marginTop: 0, marginBottom: 0 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    fontFamily: "Manrope_400Regular",
    color: "#0f172a",
    padding: 0,
    // The rounded box is the field; the browser's own ring drew a second,
    // square one inside it on the web.
    ...(Platform.OS === "web" ? { outlineStyle: "none" as never } : {}),
  },
  help: {
    marginTop: 6,
    fontSize: 12,
    lineHeight: 16,
    fontFamily: "Manrope_400Regular",
    color: "#64748b",
  },
  noCatalogue: {
    marginTop: 8,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: "Manrope_500Medium",
    color: "#92400e",
  },
  action: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: "#e0f2fe",
  },
  actionText: {
    fontSize: 14,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
  },
  note: {
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: "#fffbeb",
    gap: 4,
  },
  noteText: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "Manrope_500Medium",
    color: "#92400e",
  },
  noteAction: {
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    color: "#b45309",
  },
  offer: {
    marginTop: 14,
    padding: 14,
    borderRadius: 14,
    backgroundColor: "#f0f9ff",
    borderWidth: 1,
    borderColor: "#bae6fd",
  },
  offerHead: {
    fontSize: 15,
    fontFamily: "Manrope_700Bold",
    color: "#075985",
  },
  offerBody: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "Manrope_500Medium",
    color: "#0c4a6e",
  },
  offerBtn: {
    marginTop: 10,
    alignSelf: "flex-start",
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: "#0369a1",
  },
  offerBtnText: {
    fontSize: 14,
    fontFamily: "Manrope_700Bold",
    color: "#fff",
  },
  group: {
    marginTop: 18,
    marginBottom: 8,
    fontSize: 12,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    fontFamily: "Manrope_700Bold",
    color: "#64748b",
  },
  card: {
    backgroundColor: "#fff",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  rowPressed: { backgroundColor: "#f8fafc" },
  badge: {
    minWidth: 40,
    height: 30,
    paddingHorizontal: 6,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f1f5f9",
  },
  badgeOn: { backgroundColor: "#dcfce7" },
  badgeText: {
    fontSize: 14,
    fontFamily: "Manrope_700Bold",
    color: "#334155",
  },
  badgeTextOn: { color: "#15803d" },
  rowBody: { flex: 1 },
  title: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: "Manrope_500Medium",
    color: "#0f172a",
  },
  titleRetired: { color: "#94a3b8" },
  retired: {
    marginTop: 2,
    fontSize: 12,
    fontFamily: "Manrope_600SemiBold",
    color: "#b45309",
  },
  nothing: {
    marginTop: 12,
    fontSize: 13,
    fontFamily: "Manrope_400Regular",
    color: "#64748b",
  },
});
