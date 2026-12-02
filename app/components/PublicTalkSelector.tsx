import { KeyboardScroll } from "./KeyboardScroll";
import { useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { PublicTalk, publicTalksApi } from "../lib/api";
import { useTranslation } from "react-i18next";
import i18n from "../lib/i18n";
import { Sheet } from "./Sheet";
import { repeatOf } from "../lib/talk-repeat";
import { orderHisTalks } from "../lib/talk-repertoire";

interface Props {
  label: string;
  value: string | null | undefined;
  /** Receives the full talk so caller can use number/title (or null when cleared). */
  onChange: (talk: PublicTalk | null) => void;
  /**
   * The day of the meeting the talk is chosen for: the three-year rule is
   * judged around it (lib/talk-repeat). Today when not given.
   */
  forDate?: string | null;
  /**
   * False for a talk given ELSEWHERE (a trip of ours): what was heard in our
   * hall is then only information, not a warning.
   */
  ruleHere?: boolean;
  /**
   * The chosen speaker's repertoire (1 December 2026). Given, his talks stand
   * first under «Его речи · N» — those not heard in our hall within the rule
   * before the rest, the longest unheard first — and the whole catalogue
   * below them; a chosen talk outside his list is said on the field. Empty
   * or absent: the picker is as before.
   */
  repertoire?: readonly number[];
}

/** The rule's context, handed down to the rows. */
type RuleCtx = { forDate: string; ruleHere: boolean };

export function PublicTalkSelector({
  label,
  value,
  onChange,
  forDate,
  ruleHere = true,
  repertoire,
}: Props) {
  const ctx: RuleCtx = {
    forDate: forDate || new Date().toLocaleDateString("en-CA"),
    ruleHere,
  };
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  /**
   * Retired talks are ASKED FOR, not hidden.
   *
   * Two reasons, and the first is a plain fault: a talk already chosen for a
   * week and later retired would vanish from this list, and the field would go
   * blank — the assignment still holds it, the screen simply could not name
   * it. The second is Lionel's decision: warn rather than forbid, because the
   * coordinator may know something the catalogue does not.
   */
  const { data, isLoading } = useQuery({
    queryKey: ["public-talks", "all-for-picker"],
    queryFn: () => publicTalksApi.list({ limit: 500, includeInactive: true }),
  });

  const allTalks = data?.data ?? [];
  const selectedTalk = allTalks.find((t) => t.id === value);

  const matches = allTalks.filter((t) => {
    if (search.trim() === "") return true;
    const s = search.trim().toLowerCase();
    return (
      t.title.toLowerCase().includes(s) || t.number.toString().startsWith(s)
    );
  });

  // Still-given talks first; the retired ones stay reachable at the end, where
  // they cannot be picked by a careless tap.
  const filtered = [
    ...matches.filter((t) => t.isActive),
    ...matches.filter((t) => !t.isActive),
  ];

  const his = new Set(repertoire ?? []);
  const hasRepertoire = his.size > 0;
  /**
   * His talks, in the order worth choosing: still given before withdrawn;
   * here, a talk the three-year rule would flag after the ones it would not;
   * then the longest unheard in our hall first, by number when equal. A trip
   * elsewhere (ruleHere false) reads our hall only as information: by number.
   */
  const hisTalks = hasRepertoire
    ? orderHisTalks(
        allTalks.filter((tk) => his.has(tk.number)),
        ctx.ruleHere,
        (tk) => !!repeatOf([tk.lastGivenAt, tk.nextGivenAt], ctx.forDate),
      )
    : [];
  const searching = search.trim() !== "";
  /** While searching: one list, his talks first among what was found. */
  const found = hasRepertoire
    ? [
        ...filtered.filter((tk) => his.has(tk.number)),
        ...filtered.filter((tk) => !his.has(tk.number)),
      ]
    : filtered;
  const rest = filtered.filter((tk) => !his.has(tk.number));
  const outsideHis =
    hasRepertoire && !!selectedTalk && !his.has(selectedTalk.number);

  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.field, pressed && styles.fieldPressed]}
        onPress={() => setOpen(true)}
      >
        <Text style={styles.fieldLabel}>{label}</Text>
        <View style={styles.fieldRow}>
          <Text
            style={[
              styles.fieldValue,
              !selectedTalk && styles.fieldValuePlaceholder,
            ]}
          >
            {selectedTalk
              ? `№${selectedTalk.number}. ${selectedTalk.title}`
              : t("common.none")}
          </Text>
          <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
        </View>
        {/* On the closed field too: a talk chosen months ago and retired since
            must say so where the week is being read, not only where it is
            being picked. */}
        {selectedTalk && !selectedTalk.isActive ? (
          <RetiredHint talk={selectedTalk} inline />
        ) : null}
        {selectedTalk &&
          selectedTalk.isActive &&
          (selectedTalk.lastGivenAt || selectedTalk.nextGivenAt) && (
            <RecencyHint talk={selectedTalk} ctx={ctx} inline />
          )}
        {/* Not forbidden — a brother may prepare a new talk — but said, so it
            is a choice and not a slip. */}
        {outsideHis ? (
          <View style={[styles.hintRow, { marginTop: 4 }]}>
            <Ionicons name="information-circle-outline" size={12} color="#b45309" />
            <Text style={[styles.hintText, { color: "#b45309" }]}>
              {t("pickers.notInRepertoire")}
            </Text>
          </View>
        ) : null}
      </Pressable>

      <Sheet visible={open} title={label} onClose={() => setOpen(false)}>
        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color="#94a3b8" />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder={t("pickers.searchByNumberOrTitle")}
            placeholderTextColor="#cbd5e1"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {search.length > 0 && (
            <Pressable onPress={() => setSearch("")} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color="#cbd5e1" />
            </Pressable>
          )}
        </View>

        {isLoading ? (
          <ActivityIndicator size="large" style={{ marginTop: 32 }} />
        ) : (
          <KeyboardScroll pad={false} style={styles.list} keyboardShouldPersistTaps="handled">
            <Pressable
              style={({ pressed }) => [
                styles.option,
                pressed && styles.optionPressed,
              ]}
              onPress={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              <Text style={styles.optionText}>{t("common.none")}</Text>
              {value == null && (
                <Ionicons name="checkmark" size={20} color="#0ea5e9" />
              )}
            </Pressable>

            {filtered.length === 0 && (
              <Text style={styles.empty}>
                {search
                  ? t("pickers.noMatches")
                  : t("pickers.noTalksInCatalog")}
              </Text>
            )}

            {hasRepertoire && !searching && hisTalks.length > 0 ? (
              <Text style={styles.groupHead}>
                {t("pickers.hisTalks", { count: hisTalks.length })}
              </Text>
            ) : null}
            {(hasRepertoire && !searching ? hisTalks : []).map((talk) => (
              <TalkOption
                key={`his-${talk.id}`}
                talk={talk}
                ctx={ctx}
                isSelected={value === talk.id}
                onPress={() => {
                  onChange(talk);
                  setOpen(false);
                }}
              />
            ))}
            {hasRepertoire && !searching && hisTalks.length > 0 ? (
              <Text style={styles.groupHead}>{t("pickers.wholeCatalog")}</Text>
            ) : null}

            {(hasRepertoire && !searching ? rest : found).map((talk) => (
              <TalkOption
                key={talk.id}
                talk={talk}
                ctx={ctx}
                isSelected={value === talk.id}
                his={hasRepertoire && searching && his.has(talk.number)}
                onPress={() => {
                  onChange(talk);
                  setOpen(false);
                }}
              />
            ))}
          </KeyboardScroll>
        )}
      </Sheet>
    </>
  );
}

function TalkOption({
  talk,
  ctx,
  isSelected,
  onPress,
  his,
}: {
  talk: PublicTalk;
  ctx: RuleCtx;
  isSelected: boolean;
  onPress: () => void;
  /** While searching: this one is in the speaker's repertoire. */
  his?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Pressable
      style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
      onPress={onPress}
    >
      <View
        style={[
          styles.numberBadge,
          !talk.isActive && styles.numberBadgeRetired,
        ]}
      >
        <Text
          style={[
            styles.numberText,
            !talk.isActive && styles.numberTextRetired,
          ]}
        >
          {talk.number}
        </Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={[
            styles.optionTitle,
            !talk.isActive && styles.optionTitleRetired,
          ]}
        >
          {talk.title}
        </Text>
        {/* Said in the moment of choosing, which is the only moment it can
            prevent anything. */}
        {!talk.isActive ? <RetiredHint talk={talk} /> : null}
        {talk.isActive && (talk.lastGivenAt || talk.nextGivenAt) ? (
          <RecencyHint talk={talk} ctx={ctx} />
        ) : null}
        {his ? (
          <Text style={[styles.hintText, styles.hisTag]}>
            {t("pickers.inRepertoire")}
          </Text>
        ) : null}
      </View>
      {isSelected && <Ionicons name="checkmark" size={20} color="#0ea5e9" />}
    </Pressable>
  );
}

/**
 * «Снята с 1 сентября 2026 г.» — or just «снята» for one retired by hand
 * before the date was recorded.
 */
export function RetiredHint({
  talk,
  inline,
}: {
  talk: PublicTalk;
  inline?: boolean;
}) {
  const { t } = useTranslation();
  const fmtDay = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  return (
    <View style={[styles.retiredRow, inline && styles.retiredRowInline]}>
      <Ionicons name="close-circle" size={13} color="#b45309" />
      {/* Three states, and the third is the one that matters: a talk set aside
          only for a period comes back on its own, so saying «снята» would send
          the coordinator looking for a talk that is perfectly usable in
          January. */}
      <Text style={styles.retiredText} numberOfLines={2}>
        {!talk.retiredFrom
          ? t("publicTalks.retiredPlain")
          : talk.retiredUntil
            ? t("publicTalks.pausedBetween", {
                from: fmtDay(talk.retiredFrom),
                until: fmtDay(talk.retiredUntil),
              })
            : t("publicTalks.retiredFrom", { date: fmtDay(talk.retiredFrom) })}
        {talk.retiredReason ? ` · ${talk.retiredReason}` : ""}
      </Text>
    </View>
  );
}

function RecencyHint({
  talk,
  ctx,
  inline,
}: {
  talk: PublicTalk;
  ctx: RuleCtx;
  inline?: boolean;
}) {
  const fmt = (d: string) =>
    new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(i18n.language, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  // The hearing that breaks the rule is the one said in red; the other line
  // stays plain information.
  const repeat = ctx.ruleHere
    ? repeatOf([talk.lastGivenAt, talk.nextGivenAt], ctx.forDate)
    : null;
  const RED = "#dc2626";
  const GREY = "#94a3b8";
  const BLUE = "#0369a1";
  const rowStyle = [styles.hintRow, inline && { marginTop: 4 }];
  const isRepeat = (d: string | null) => !!d && d.slice(0, 10) === repeat;
  return (
    <>
      {talk.nextGivenAt ? (
        <View style={rowStyle}>
          <Ionicons
            name={isRepeat(talk.nextGivenAt) ? "warning" : "calendar-outline"}
            size={11}
            color={isRepeat(talk.nextGivenAt) ? RED : BLUE}
          />
          <Text
            style={[
              styles.hintText,
              { color: isRepeat(talk.nextGivenAt) ? RED : BLUE },
            ]}
          >
            {i18n.t("pickers.upcoming", { date: fmt(talk.nextGivenAt) })}
            {talk.nextGivenBy ? ` · ${talk.nextGivenBy}` : ""}
          </Text>
        </View>
      ) : null}
      {talk.lastGivenAt ? (
        <View style={rowStyle}>
          <Ionicons
            name={isRepeat(talk.lastGivenAt) ? "warning" : "time-outline"}
            size={11}
            color={isRepeat(talk.lastGivenAt) ? RED : GREY}
          />
          <Text
            style={[
              styles.hintText,
              { color: isRepeat(talk.lastGivenAt) ? RED : GREY },
            ]}
          >
            {i18n.t("pickers.lastGiven", { date: fmt(talk.lastGivenAt) })}
            {talk.lastGivenBy ? ` · ${talk.lastGivenBy}` : ""}
          </Text>
        </View>
      ) : null}
      {repeat ? (
        <Text style={[styles.hintText, styles.repeatText]}>
          {i18n.t("pickers.repeat3y")}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  numberBadgeRetired: { backgroundColor: "#fef3c7" },
  numberTextRetired: { color: "#b45309" },
  /* Struck through: the talk exists, it is simply not to be given. */
  optionTitleRetired: { color: "#94a3b8", textDecorationLine: "line-through" },
  retiredRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 3,
  },
  retiredRowInline: { marginTop: 0 },
  retiredText: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#b45309", flexShrink: 1 },
  field: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  fieldPressed: { backgroundColor: "#f8fafc" },
  fieldLabel: {
    fontSize: 12,
    color: "#64748b",
    marginBottom: 4,
    fontFamily: "Manrope_500Medium",
  },
  fieldRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  fieldValue: { fontFamily: "Manrope_400Regular", fontSize: 15, color: "#0f172a", flex: 1, marginRight: 8 },
  /** Пустое — не выключенное; см. PublisherSelector. */
  fieldValuePlaceholder: { color: "#64748b" },

  modal: {
    flex: 1,
    backgroundColor: "#f1f5f9",
    ...(Platform.OS === "web" && { paddingTop: 0 }),
  },

  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    margin: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    gap: 8,
  },
  searchInput: { fontFamily: "Manrope_400Regular", flex: 1, fontSize: 15, color: "#0f172a" },

  list: { flex: 1, backgroundColor: "#fff" },
  groupHead: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
    fontSize: 12,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    fontFamily: "Manrope_700Bold",
    color: "#64748b",
    backgroundColor: "#f8fafc",
  },
  hisTag: { marginTop: 3, color: "#15803d", fontFamily: "Manrope_600SemiBold" },
  option: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  optionPressed: { backgroundColor: "#f8fafc" },
  optionText: { fontFamily: "Manrope_400Regular", fontSize: 15, color: "#0f172a", flex: 1 },
  optionTitle: { fontFamily: "Manrope_400Regular", fontSize: 14, color: "#0f172a", lineHeight: 20 },
  numberBadge: {
    minWidth: 36,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: "#e0f2fe",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
    marginTop: 1,
  },
  numberText: {
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
  },

  hintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 3,
  },
  hintText: { fontFamily: "Manrope_400Regular", fontSize: 11 },
  repeatText: { color: "#dc2626", fontFamily: "Manrope_600SemiBold", marginTop: 2 },

  empty: {
    fontFamily: "Manrope_400Regular",
    textAlign: "center",
    color: "#94a3b8",
    padding: 32,
    fontSize: 14,
  },
});
