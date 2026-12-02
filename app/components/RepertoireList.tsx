import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Ionicons } from "@expo/vector-icons";
import {
  REPERTOIRE_FOLD,
  type RepertoireRow,
} from "../lib/talk-repertoire";

/**
 * A speaker's repertoire as rows: «№12 Title», and under it what it means for
 * this brother (1 December 2026). Number and title together — a number alone
 * answers nothing to «а по такой теме есть?».
 *
 * The first REPERTOIRE_FOLD rows show; the rest open with «ещё N», so a
 * repertoire of twenty does not push the history off the screen.
 *
 * `variant`: our brother's history counts trips and our hall alike; a guest's
 * only what he gave HERE — the words say which.
 */
export function RepertoireList({
  rows,
  variant,
  catalogueReady = true,
}: {
  rows: RepertoireRow[];
  variant: "ours" | "guest";
  /**
   * False while the catalogue has not come (or failed): a number then shows
   * without its title, not as «нет в каталоге» — which would be untrue.
   */
  catalogueReady?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const shown = open ? rows : rows.slice(0, REPERTOIRE_FOLD);
  const day = (iso: string) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(i18n.language, {
      day: "numeric",
      month: "short",
    });

  return (
    <View>
      {shown.map((r, i) => {
        const state =
          r.state.kind === "given"
            ? {
                text: t(
                  variant === "guest"
                    ? "talkCoordinator.repertoire.givenHere"
                    : "talkCoordinator.repertoire.given",
                  { count: r.state.times },
                ),
                color: "#15803d",
              }
            : r.state.kind === "planned"
              ? {
                  text: r.state.date
                    ? t("talkCoordinator.repertoire.planned", {
                        date: day(r.state.date),
                      })
                    : t("talkCoordinator.repertoire.plannedNoDate"),
                  color: "#0369a1",
                }
              : {
                  text: t(
                    variant === "guest"
                      ? "talkCoordinator.repertoire.freshHere"
                      : "talkCoordinator.repertoire.fresh",
                  ),
                  color: "#64748b",
                };
        return (
          <View
            key={r.number}
            style={[styles.row, i < shown.length - 1 && styles.rowLine]}
          >
            <Text style={styles.title}>
              <Text style={styles.number}>№{r.number}</Text>
              {"  "}
              {r.title ??
                (catalogueReady ? (
                  <Text style={styles.noTitle}>
                    {t("talkCoordinator.repertoire.unknown")}
                  </Text>
                ) : null)}
            </Text>
            <Text style={[styles.state, { color: state.color }]}>
              {state.text}
              {r.retired ? (
                <Text style={styles.retired}>
                  {"  ·  "}
                  {r.pausedUntil
                    ? t("talkCoordinator.repertoire.pausedUntil", {
                        date: day(r.pausedUntil.slice(0, 10)),
                      })
                    : t("talkCoordinator.repertoire.retired")}
                </Text>
              ) : null}
            </Text>
          </View>
        );
      })}
      {rows.length > REPERTOIRE_FOLD ? (
        <Pressable
          onPress={() => setOpen(!open)}
          accessibilityRole="button"
          hitSlop={6}
          style={styles.more}
        >
          <Text style={styles.moreText}>
            {open
              ? t("talkCoordinator.repertoire.less")
              : t("talkCoordinator.repertoire.more", {
                  count: rows.length - REPERTOIRE_FOLD,
                })}
          </Text>
          <Ionicons
            name={open ? "chevron-up" : "chevron-down"}
            size={14}
            color="#0369a1"
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: 8 },
  rowLine: { borderBottomWidth: 1, borderBottomColor: "#f1f5f9" },
  title: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: "Manrope_500Medium",
    color: "#0f172a",
  },
  number: { fontFamily: "Manrope_700Bold", color: "#0f172a" },
  noTitle: { fontFamily: "Manrope_400Regular", color: "#94a3b8" },
  state: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
    fontFamily: "Manrope_500Medium",
  },
  retired: { color: "#b45309", fontFamily: "Manrope_600SemiBold" },
  more: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingTop: 8,
  },
  moreText: {
    fontSize: 13,
    fontFamily: "Manrope_600SemiBold",
    color: "#0369a1",
  },
});
