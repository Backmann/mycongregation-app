import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Ionicons } from "@expo/vector-icons";
import {
  MAX_TALK_NUMBER,
  searchTalks,
  type CatalogueTalk,
} from "../lib/talk-repertoire";

/**
 * Choosing a speaker's talks from the catalogue (1 December 2026).
 *
 * One field: a number, several numbers at once («12, 48, 103» — a repertoire
 * is typed from a brother's list, not one by one), or words of a title. What
 * the field finds shows with its title; «+» adds one, «Добавить все» adds what
 * a list of numbers found. A number the catalogue does not hold is said, with
 * «добавить всё равно» — never kept or dropped in silence.
 *
 * The chosen talks stand below as «№12 · Title ✕». Controlled: the screen
 * owns the list and decides when to save it.
 */
export function RepertoirePicker({
  value,
  onChange,
  catalogue,
  catalogueReady = true,
}: {
  value: number[];
  onChange: (numbers: number[]) => void;
  catalogue: CatalogueTalk[];
  /** False while the catalogue has not come: said, and numbers still go in. */
  catalogueReady?: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const found = useMemo(() => searchTalks(query, catalogue), [query, catalogue]);
  const have = new Set(value);
  const titleOf = useMemo(
    () => new Map(catalogue.map((c) => [c.number, c.title])),
    [catalogue],
  );
  const add = (numbers: number[]) =>
    onChange([...new Set([...value, ...numbers])].sort((a, b) => a - b));
  const remove = (n: number) => onChange(value.filter((x) => x !== n));
  const toAdd = found.talks.filter((tk) => !have.has(tk.number));
  const unknownAllowed = found.unknown.filter(
    (n) => n <= MAX_TALK_NUMBER && !have.has(n),
  );
  // Without the catalogue every number is «unknown»: they are added as typed.
  const asTyped = !catalogueReady && found.numbers;

  return (
    <View>
      <TextInput
        style={styles.input}
        value={query}
        onChangeText={setQuery}
        placeholder={t("talkCoordinator.repertoire.searchPlaceholder")}
        placeholderTextColor="#94a3b8"
        autoCorrect={false}
        accessibilityLabel={t("talkCoordinator.repertoire.searchPlaceholder")}
      />

      {!catalogueReady ? (
        <Text style={styles.noCatalogue}>
          {t("talkCoordinator.repertoire.noCatalogue")}
        </Text>
      ) : null}
      {query.trim() ? (
        <View style={styles.results}>
          {found.talks.length === 0 &&
          found.unknown.length === 0 &&
          found.impossible.length === 0 ? (
            <Text style={styles.nothing}>
              {t("talkCoordinator.repertoire.noMatch")}
            </Text>
          ) : null}
          {found.talks.map((tk) => {
            const inList = have.has(tk.number);
            return (
              <Pressable
                key={tk.number}
                onPress={() => (inList ? null : add([tk.number]))}
                accessibilityRole="button"
                accessibilityState={{ selected: inList }}
                style={styles.result}
              >
                <Text style={styles.resultText}>
                  <Text style={styles.resultNum}>№{tk.number}</Text>
                  {"  "}
                  {tk.title}
                  {!tk.isActive ? (
                    <Text style={styles.retired}>
                      {"  ·  "}
                      {t("talkCoordinator.repertoire.retired")}
                    </Text>
                  ) : null}
                </Text>
                <Ionicons
                  name={inList ? "checkmark" : "add"}
                  size={20}
                  color={inList ? "#15803d" : "#0369a1"}
                />
              </Pressable>
            );
          })}
          {found.numbers && toAdd.length > 1 ? (
            <Pressable
              onPress={() => {
                add(toAdd.map((tk) => tk.number));
                setQuery("");
              }}
              accessibilityRole="button"
              style={styles.addAll}
            >
              <Text style={styles.addAllText}>
                {t("talkCoordinator.repertoire.addAll", { count: toAdd.length })}
              </Text>
            </Pressable>
          ) : null}
          {found.more > 0 ? (
            <Text style={styles.nothing}>
              {t("talkCoordinator.repertoire.moreFound", { count: found.more })}
            </Text>
          ) : null}
          {found.impossible.length > 0 ? (
            <View style={styles.unknown}>
              <Text style={styles.unknownText}>
                {t("talkCoordinator.repertoire.noSuchNumber", {
                  numbers: found.impossible.map((n) => `№${n}`).join(", "),
                })}
              </Text>
            </View>
          ) : null}
          {found.unknown.length > 0 ? (
            <View style={styles.unknown}>
              <Text style={styles.unknownText}>
                {asTyped
                  ? t("talkCoordinator.repertoire.asTyped", {
                      numbers: found.unknown.map((n) => `№${n}`).join(", "),
                    })
                  : t("talkCoordinator.repertoire.notInCatalogue", {
                      numbers: found.unknown.map((n) => `№${n}`).join(", "),
                    })}
              </Text>
              {unknownAllowed.length > 0 ? (
                <Pressable
                  onPress={() => add(unknownAllowed)}
                  accessibilityRole="button"
                  hitSlop={6}
                >
                  <Text style={styles.unknownAdd}>
                    {asTyped
                      ? t("talkCoordinator.repertoire.addAll", {
                          count: unknownAllowed.length,
                        })
                      : t("talkCoordinator.repertoire.addAnyway")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      <Text style={styles.inListLabel}>
        {t("talkCoordinator.repertoire.inList", { count: value.length })}
      </Text>
      {value.length > 0 ? (
        <View style={styles.chips}>
          {value.map((n) => (
            <Pressable
              key={n}
              onPress={() => remove(n)}
              accessibilityRole="button"
              accessibilityLabel={t("talkCoordinator.repertoire.removeOne", {
                n,
              })}
              style={styles.chip}
            >
              <Text style={styles.chipText} numberOfLines={1}>
                <Text style={styles.chipNum}>№{n}</Text>
                {titleOf.get(n) ? ` · ${titleOf.get(n)}` : ""}
              </Text>
              <Ionicons name="close" size={14} color="#64748b" />
            </Pressable>
          ))}
        </View>
      ) : (
        <Text style={styles.empty}>
          {t("talkCoordinator.repertoire.pickerEmpty")}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: "Manrope_400Regular",
    color: "#0f172a",
    backgroundColor: "#fff",
  },
  noCatalogue: {
    marginTop: 6,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: "Manrope_500Medium",
    color: "#92400e",
  },
  results: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    overflow: "hidden",
  },
  result: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  resultText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    fontFamily: "Manrope_500Medium",
    color: "#0f172a",
  },
  resultNum: { fontFamily: "Manrope_700Bold" },
  retired: { color: "#b45309", fontFamily: "Manrope_600SemiBold" },
  nothing: {
    padding: 12,
    fontSize: 13,
    fontFamily: "Manrope_400Regular",
    color: "#64748b",
  },
  addAll: { paddingHorizontal: 12, paddingVertical: 10 },
  addAllText: {
    fontSize: 14,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
  },
  unknown: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#fffbeb",
    gap: 4,
  },
  unknownText: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "Manrope_500Medium",
    color: "#92400e",
  },
  unknownAdd: {
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    color: "#b45309",
  },
  inListLabel: {
    marginTop: 14,
    marginBottom: 6,
    fontSize: 12,
    fontFamily: "Manrope_600SemiBold",
    color: "#64748b",
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    maxWidth: "100%",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
  },
  chipText: {
    flexShrink: 1,
    fontSize: 13,
    fontFamily: "Manrope_500Medium",
    color: "#334155",
  },
  chipNum: { fontFamily: "Manrope_700Bold", color: "#0f172a" },
  empty: {
    fontSize: 13,
    fontFamily: "Manrope_400Regular",
    color: "#94a3b8",
  },
});
