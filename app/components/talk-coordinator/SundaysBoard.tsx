import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Ionicons } from "@expo/vector-icons";

/** One weekend of the board: who comes to us, who goes from us. */
export interface BoardWeek {
  monday: string;
  /** The weekend meeting's own day — the week rules' answer, moves included. */
  date: string;
  dayLabel: string;
  /** «Конгресс», «Вечеря» — a weekend without our own meeting. */
  noMeeting: string | null;
  incoming: { id: string; text: string }[];
  outgoing: { id: string; text: string }[];
  /** The desk's own «needs a guest» for this week. */
  needsGuest: boolean;
}

/**
 * THE NEXT WEEKENDS, ON THE COORDINATOR'S OWN PAGE (2 December 2026).
 *
 * On a wide window: the desk said «4 empty weeks» as a number; which weeks,
 * one learned only in the journal. Eight weekends in two columns — to us,
 * from us — answer «what is burning» without leaving the page; an empty
 * weekend is amber and opens «Договорился» for that very week.
 */
export function SundaysBoard({
  weeks,
  onOpenEntry,
  onInvite,
  onOpenLog,
}: {
  weeks: BoardWeek[];
  onOpenEntry: (entryId: string) => void;
  onInvite: (monday: string) => void;
  onOpenLog: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.card} testID="desk-board">
      <View style={styles.head}>
        <Text style={styles.label}>{t("talkCoordinator.board.title")}</Text>
        <Pressable onPress={onOpenLog} hitSlop={8} accessibilityRole="link">
          <Text style={styles.link}>{t("talkCoordinator.board.allLog")} →</Text>
        </Pressable>
      </View>
      <View style={[styles.row, styles.rowHead]}>
        <Text style={[styles.colDate, styles.colHead]}>{t("talkCoordinator.board.date")}</Text>
        <Text style={[styles.colHead, styles.col]}>{t("talkCoordinator.board.toUs")}</Text>
        <Text style={[styles.colHead, styles.col]}>{t("talkCoordinator.board.fromUs")}</Text>
      </View>
      {weeks.map((w) => (
        <View key={w.monday} style={styles.row}>
          <Text style={styles.colDate}>{w.dayLabel}</Text>
          <View style={styles.col}>
            {w.noMeeting ? (
              <Text style={styles.quiet} numberOfLines={2}>{w.noMeeting}</Text>
            ) : w.incoming.length > 0 ? (
              w.incoming.map((x) => (
                <Pressable key={x.id} onPress={() => onOpenEntry(x.id)} accessibilityRole="link">
                  <Text style={styles.cell} numberOfLines={2}>{x.text}</Text>
                </Pressable>
              ))
            ) : w.needsGuest ? (
              <Pressable
                onPress={() => onInvite(w.monday)}
                style={styles.invite}
                accessibilityRole="button"
                testID={`desk-board-invite-${w.monday}`}
              >
                <Ionicons name="add-circle-outline" size={15} color="#c2410c" />
                <Text style={styles.inviteText}>{t("talkCoordinator.board.invite")}</Text>
              </Pressable>
            ) : (
              <Text style={styles.quiet}>—</Text>
            )}
          </View>
          <View style={styles.col}>
            {w.outgoing.length > 0 ? (
              w.outgoing.map((x) => (
                <Pressable key={x.id} onPress={() => onOpenEntry(x.id)} accessibilityRole="link">
                  <Text style={styles.cell} numberOfLines={2}>{x.text}</Text>
                </Pressable>
              ))
            ) : (
              <Text style={styles.quiet}>—</Text>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  label: { fontFamily: "Manrope_700Bold", fontSize: 11.5, letterSpacing: 0.6, color: "#64748b", textTransform: "uppercase" },
  link: { fontFamily: "Manrope_700Bold", fontSize: 13, color: "#0369a1" },
  row: { flexDirection: "row", gap: 12, paddingVertical: 9, borderTopWidth: 1, borderTopColor: "#f1f5f9", alignItems: "flex-start" },
  rowHead: { borderTopWidth: 0, paddingBottom: 4 },
  colHead: { fontFamily: "Manrope_700Bold", fontSize: 11, color: "#94a3b8", textTransform: "uppercase", letterSpacing: 0.5 },
  colDate: { width: 92, fontFamily: "Manrope_700Bold", fontSize: 13.5, color: "#0f172a" },
  col: { flex: 1, minWidth: 0, gap: 3 },
  cell: { fontFamily: "Manrope_500Medium", fontSize: 13.5, color: "#0f172a" },
  quiet: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#94a3b8" },
  invite: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start" },
  inviteText: { fontFamily: "Manrope_700Bold", fontSize: 13, color: "#c2410c" },
});
