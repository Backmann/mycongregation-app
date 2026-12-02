import { type ReactNode } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SIDE_NAV_FROM } from "../../lib/screen-width";

/**
 * LIST AND CARD SIDE BY SIDE (2 December 2026).
 *
 * The coordinator plans about a year ahead (live: 86 of 125 journal entries
 * lie ahead) and does it at a computer. A speaker's card used to be a screen
 * of its own: choosing whom to invite meant opening a card, going back,
 * opening the next. From the width where the tabs become a side menu the
 * list keeps its column and the card stands beside it; a phone and a tablet
 * keep one column, exactly as before.
 */
export function useSplit(): boolean {
  return useWindowDimensions().width >= SIDE_NAV_FROM;
}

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
    <View style={styles.row}>
      <View style={styles.list}>{list}</View>
      <View style={styles.pane} testID="split-pane">
        {detail ?? (
          <View style={styles.empty}>
            <Ionicons name="hand-left-outline" size={22} color="#94a3b8" />
            <Text style={styles.emptyText}>{emptyText}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

/** The chosen row in the list: what the pane beside it shows. */
export const splitPicked = {
  borderColor: "#0e7490",
  backgroundColor: "#ecfeff",
} as const;

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row", gap: 16, paddingHorizontal: 16, paddingBottom: 16 },
  list: { width: 380, flexShrink: 0 },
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
