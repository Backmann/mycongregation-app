import { type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ListDetail, useSplit } from "../ListDetail";

/**
 * LIST AND CARD SIDE BY SIDE (2 December 2026) — the talk coordinator's
 * lists: visiting speakers, congregations, our speakers.
 *
 * The coordinator plans about a year ahead (live: 86 of 125 journal entries
 * lie ahead) and does it at a computer. A speaker's card used to be a screen
 * of its own: choosing whom to invite meant opening a card, going back,
 * opening the next. From the width where the tabs become a side menu the
 * list keeps its column and the card stands beside it; a phone and a tablet
 * keep one column, exactly as before.
 *
 * Since 4 December 2026 it is the app's one list-and-item layout
 * (components/ListDetail.tsx) with this section's look on the pane: the same
 * widths and the same line where it splits as the tasks and the
 * announcements, and the choice in the address — a reload or a link keeps
 * the card that was open (it fell back to the first before).
 */
export { useSplit };

export function SplitView({
  list,
  detail,
  emptyText,
}: {
  list: ReactNode;
  detail: ReactNode | null;
  emptyText: string;
}) {
  return (
    <View style={styles.wrap}>
      <ListDetail
        list={list}
        detail={
          <View style={styles.pane} testID="split-pane">
            {detail ?? (
              <View style={styles.empty}>
                <Ionicons name="hand-left-outline" size={22} color="#94a3b8" />
                <Text style={styles.emptyText}>{emptyText}</Text>
              </View>
            )}
          </View>
        }
      />
    </View>
  );
}

/** The chosen row in the list: what the pane beside it shows. */
export const splitPicked = {
  borderColor: "#0e7490",
  backgroundColor: "#ecfeff",
} as const;

const styles = StyleSheet.create({
  wrap: { flex: 1, paddingHorizontal: 16, paddingBottom: 16 },
  pane: {
    flex: 1,
    minWidth: 0,
    marginTop: 16,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 18,
    overflow: "hidden",
  },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, padding: 24 },
  emptyText: { fontFamily: "Manrope_500Medium", fontSize: 14, color: "#64748b", textAlign: "center" },
});
