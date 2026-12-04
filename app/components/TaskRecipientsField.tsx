import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  serviceGroupsApi,
  tasksApi,
  type TaskCompletion,
  type TaskRecipient,
  type TaskRecipientInput,
} from "../lib/api";
import { RESPONSIBILITY_GROUPS } from "../lib/responsibility-groups";
import { ariaPressed } from "../lib/aria";
import { inputKey, recipientTitle, shortName } from "../lib/task-recipients";
import { PublisherSelector } from "./PublisherSelector";

/**
 * «Кому» for a task — one field for every kind of recipient (R-12, 4 December
 * 2026): brothers by name, a responsibility, a service group, the service
 * committee, the body of elders, mixed as the work needs.
 *
 * Offices and groups carry no names: the server resolves them from today's
 * assignments, and the field shows who that is NOW («сейчас: …»), or that
 * nobody is assigned and the committee will see it. Before saving it also
 * says plainly who will read the task when not all of them are elders.
 */
export function TaskRecipientsField({
  value,
  onChange,
  completion,
  onCompletion,
  absenceDate,
}: {
  value: TaskRecipientInput[];
  onChange: (next: TaskRecipientInput[]) => void;
  completion: TaskCompletion;
  onCompletion: (next: TaskCompletion) => void;
  absenceDate?: string;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");

  const groupsQuery = useQuery({
    queryKey: ["service-groups", "for-tasks"],
    queryFn: () => serviceGroupsApi.list(),
    staleTime: 60_000,
  });
  const groups = useMemo(
    () =>
      [...(groupsQuery.data?.data ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true }),
      ),
    [groupsQuery.data],
  );

  // Whom the chosen recipients reach now — one question to the server, the
  // same resolver the list uses, so the form cannot promise another thing.
  const chosenKey = value.map(inputKey).join("|");
  const preview = useQuery({
    queryKey: ["tasks", "recipients-preview", chosenKey],
    queryFn: () => tasksApi.previewRecipients(value),
    enabled: value.length > 0,
    placeholderData: (prev) => prev,
  });
  const byKey = useMemo(() => {
    const m = new Map<string, TaskRecipient>();
    for (const r of preview.data?.recipients ?? []) m.set(r.key, r);
    return m;
  }, [preview.data]);

  // Every office and group, for «сейчас: …» in the list to choose from.
  const catalogInput = useMemo<TaskRecipientInput[]>(
    () => [
      ...RESPONSIBILITY_GROUPS.flatMap((g) =>
        g.types.map((type) => ({ kind: "responsibility" as const, responsibility: type })),
      ),
      ...groups.map((g) => ({ kind: "service_group" as const, serviceGroupId: g.id })),
      { kind: "service_committee" as const },
    ],
    [groups],
  );
  const catalog = useQuery({
    queryKey: ["tasks", "recipients-catalog", groups.map((g) => g.id).join(",")],
    queryFn: () => tasksApi.previewRecipients(catalogInput),
    enabled: adding,
    staleTime: 60_000,
  });
  const now = useMemo(() => {
    const m = new Map<string, TaskRecipient>();
    for (const r of catalog.data?.recipients ?? []) m.set(r.key, r);
    return m;
  }, [catalog.data]);

  const chosen = new Set(value.map(inputKey));
  const add = (r: TaskRecipientInput) => {
    if (chosen.has(inputKey(r))) return;
    onChange([...value, r]);
  };
  const addAllGroups = () => {
    const next = [...value];
    for (const g of groups) {
      const r: TaskRecipientInput = { kind: "service_group", serviceGroupId: g.id };
      if (!chosen.has(inputKey(r))) next.push(r);
    }
    onChange(next);
  };
  const remove = (key: string) => onChange(value.filter((r) => inputKey(r) !== key));

  const who = (r: TaskRecipient | undefined): string => {
    if (!r) return "";
    if (r.vacant) return t("tasks.recipients.vacant");
    const names = (r.members ?? []).map(shortName).filter(Boolean);
    return names.length ? t("tasks.recipients.now", { names: names.join(", ") }) : "";
  };

  const q = search.trim().toLowerCase();
  const matches = (label: string) => !q || label.toLowerCase().includes(q);
  const offices = RESPONSIBILITY_GROUPS.flatMap((g) => g.types)
    .map((type) => ({
      type,
      label: t(`responsibilities.types.${type}`, { defaultValue: type }),
    }))
    .filter((o) => matches(o.label) && !chosen.has(`r:${o.type}`));
  const groupRows = groups.filter((g) => matches(g.name) && !chosen.has(`g:${g.id}`));
  const bodies = (["service_committee", "body_of_elders"] as const).filter(
    (k) =>
      !chosen.has(k) &&
      matches(t(`tasks.assignee.${k === "service_committee" ? "serviceCommittee" : "bodyOfElders"}`)),
  );

  const notElders = (preview.data?.members ?? []).filter((m) => !m.elder).length;
  const everybody = preview.data?.members.length ?? 0;
  const named = value.filter((r) => r.kind === "publisher").map((r) => r.publisherId!);

  return (
    <View style={styles.wrap}>
      {value.length === 0 ? (
        <Text style={styles.nobody}>{t("tasks.recipients.nobody")}</Text>
      ) : (
        value.map((r, i) => {
          const key = inputKey(r);
          const view = byKey.get(key);
          const icon =
            r.kind === "publisher"
              ? "person-outline"
              : r.kind === "responsibility"
                ? "ribbon-outline"
                : r.kind === "service_group"
                  ? "grid-outline"
                  : "people-outline";
          return (
            <View key={key} style={styles.row} testID={`recipient-${key}`}>
              <Text style={styles.num}>{i + 1}</Text>
              <Ionicons name={icon} size={16} color="#0e7490" />
              <View style={styles.rowText}>
                <Text style={styles.rowTitle} numberOfLines={2}>
                  {view
                    ? recipientTitle(view, t)
                    : r.kind === "service_group"
                      ? (groups.find((g) => g.id === r.serviceGroupId)?.name ?? "…")
                      : recipientTitle(
                          { kind: r.kind, responsibility: r.responsibility, name: null },
                          t,
                        ) || "…"}
                </Text>
                {r.kind !== "publisher" && who(view) ? (
                  <Text style={[styles.rowWho, view?.vacant && styles.rowVacant]} numberOfLines={2}>
                    {who(view)}
                  </Text>
                ) : null}
              </View>
              <Pressable
                onPress={() => remove(key)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t("tasks.recipients.remove")}
              >
                <Ionicons name="close" size={18} color="#64748b" />
              </Pressable>
            </View>
          );
        })
      )}

      {adding ? (
        <View style={styles.picker}>
          <Text style={[styles.section, { marginTop: 2 }]}>{t("tasks.recipients.brother")}</Text>
          <PublisherSelector
            key={`add-${named.length}`}
            boxed
            label=""
            value={null}
            genderFilter="brother"
            excludeIds={named}
            onChange={(id) => id && add({ kind: "publisher", publisherId: id })}
            absenceDate={absenceDate}
          />
          <TextInput
            style={styles.search}
            value={search}
            onChangeText={setSearch}
            placeholder={t("tasks.recipients.search")}
            placeholderTextColor="#94a3b8"
          />
          {bodies.length || groupRows.length ? (
            <Text style={styles.section}>{t("tasks.recipients.groupsAndBodies")}</Text>
          ) : null}
          {!q && groups.length > 1 ? (
            <Option
              icon="apps-outline"
              title={t("tasks.recipients.allGroups")}
              sub={t("tasks.recipients.allGroupsHint", { count: groups.length })}
              onPress={addAllGroups}
            />
          ) : null}
          {groupRows.map((g) => (
            <Option
              key={g.id}
              icon="grid-outline"
              title={g.name}
              sub={who(now.get(`g:${g.id}`))}
              vacant={!!now.get(`g:${g.id}`)?.vacant}
              onPress={() => add({ kind: "service_group", serviceGroupId: g.id })}
            />
          ))}
          {bodies.map((k) => (
            <Option
              key={k}
              icon="people-outline"
              title={t(`tasks.assignee.${k === "service_committee" ? "serviceCommittee" : "bodyOfElders"}`)}
              sub={k === "service_committee" ? who(now.get(k)) : t("tasks.recipients.bodyHint")}
              onPress={() => add({ kind: k })}
            />
          ))}
          {offices.length ? (
            <Text style={styles.section}>{t("tasks.recipients.offices")}</Text>
          ) : null}
          {offices.map((o) => (
            <Option
              key={o.type}
              icon="ribbon-outline"
              title={o.label}
              sub={who(now.get(`r:${o.type}`))}
              vacant={!!now.get(`r:${o.type}`)?.vacant}
              onPress={() => add({ kind: "responsibility", responsibility: o.type })}
            />
          ))}
          <Pressable onPress={() => setAdding(false)} style={styles.doneBtn} accessibilityRole="button">
            <Text style={styles.doneText}>{t("tasks.recipients.doneAdding")}</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable
          onPress={() => {
            setSearch("");
            setAdding(true);
          }}
          style={({ pressed }) => [styles.addBtn, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
        >
          <Ionicons name="add" size={18} color="#0e7490" />
          <Text style={styles.addText}>{t("tasks.recipients.add")}</Text>
        </Pressable>
      )}

      {value.length > 1 ? (
        <>
          <Text style={styles.label}>{t("tasks.completion.title")}</Text>
          <View style={styles.segment}>
            {(["any", "each"] as const).map((c) => (
              <Pressable
                key={c}
                onPress={() => onCompletion(c)}
                style={[styles.segItem, completion === c && styles.segOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: completion === c }}
                {...ariaPressed(completion === c)}
              >
                <Text style={[styles.segText, completion === c && styles.segTextOn]}>
                  {t(`tasks.completion.${c}`)}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.hint}>
            {t(`tasks.completion.${completion}Hint`, { count: value.length })}
          </Text>
        </>
      ) : null}

      {notElders > 0 ? (
        <View style={styles.privacy}>
          <Ionicons name="eye-outline" size={15} color="#92400e" />
          <Text style={styles.privacyText}>
            {t("tasks.recipients.whoReads", { count: everybody, notElders })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function Option({
  icon,
  title,
  sub,
  vacant,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  sub?: string;
  vacant?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.option, pressed && { backgroundColor: "#ecfeff" }]}
      accessibilityRole="button"
    >
      <Ionicons name={icon} size={16} color="#0e7490" />
      <View style={styles.rowText}>
        <Text style={styles.optTitle} numberOfLines={2}>
          {title}
        </Text>
        {sub ? (
          <Text style={[styles.rowWho, vacant && styles.rowVacant]} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      <Ionicons name="add-circle-outline" size={18} color="#0e7490" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  nobody: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  num: { fontFamily: "Manrope_700Bold", fontSize: 12, color: "#94a3b8", minWidth: 14 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontFamily: "Manrope_600SemiBold", fontSize: 14, color: "#0f172a" },
  rowWho: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#64748b", marginTop: 2 },
  rowVacant: { color: "#b45309" },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#a5f3fc",
    backgroundColor: "#f0fdff",
  },
  addText: { fontFamily: "Manrope_600SemiBold", fontSize: 13.5, color: "#0e7490" },
  picker: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 12,
    padding: 10,
    gap: 4,
    backgroundColor: "#f8fafc",
  },
  search: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontFamily: "Manrope_400Regular",
    fontSize: 14,
    color: "#0f172a",
    backgroundColor: "#fff",
    marginTop: 6,
  },
  section: {
    fontFamily: "Manrope_700Bold",
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: "#64748b",
    marginTop: 10,
    marginBottom: 2,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  optTitle: { fontFamily: "Manrope_500Medium", fontSize: 14, color: "#0f172a" },
  doneBtn: { alignSelf: "flex-end", paddingVertical: 8, paddingHorizontal: 10, marginTop: 4 },
  doneText: { fontFamily: "Manrope_600SemiBold", fontSize: 13.5, color: "#0e7490" },
  label: {
    fontFamily: "Manrope_700Bold",
    fontSize: 12,
    color: "#475569",
    marginTop: 8,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: "#e2e8f0",
    borderRadius: 10,
    padding: 3,
    gap: 3,
  },
  segItem: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center" },
  segOn: { backgroundColor: "#fff" },
  segText: { fontFamily: "Manrope_600SemiBold", fontSize: 13.5, color: "#475569" },
  segTextOn: { color: "#0e7490" },
  hint: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#64748b", lineHeight: 18 },
  privacy: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-start",
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
  },
  privacyText: { flex: 1, fontFamily: "Manrope_400Regular", fontSize: 13, color: "#78350f", lineHeight: 18 },
});
