import { RepertoirePicker } from "../../../components/RepertoirePicker";
import type { CatalogueTalk } from "../../../lib/talk-repertoire";
import { KeyboardScroll } from "../../../components/KeyboardScroll";
import { useUndo } from '../../../lib/undo';
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { SpeakerProfile } from "../../../components/talk-coordinator/SpeakerProfile";
import { SplitView, splitPicked, useSplit } from "../../../components/talk-coordinator/SplitView";
import { useChosen } from "../../../components/ListDetail";
import { Ionicons } from "@expo/vector-icons";
import {
  VisitingSpeaker,
  visitingSpeakersApi,
  externalCongregationsApi,
  publicTalksApi,
  talkExchangeApi,
  PublicTalk,
  extractErrorMessage,
} from "../../../lib/api";
import { computeSpeakerStats, SpeakerStats } from "../../../lib/speaker-stats";
import { formatRelativeDay } from "../../../lib/relative-time";
import { notify } from "../../../lib/error-bus";
import { confirm } from "../../../components/ConfirmHost";
import { likelyDoubles, likelySameName } from "../../../lib/similar-names";
import { failsScreen } from "../../../lib/screen-failure";

const QK = ["visiting-speakers"] as const;

function speakerName(s: {
  firstName: string;
  lastName: string | null;
}): string {
  return [s.firstName, s.lastName].filter(Boolean).join(" ");
}

export default function SpeakersScreen() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();

  // editingId: a speaker id, or 'new' for the add form, or null
  const { edit: editParam, congregationId: congParam } = useLocalSearchParams<{
    edit?: string;
    congregationId?: string;
  }>();
  const handledEditRef = useRef(false);
  const handledCongRef = useRef(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [congId, setCongId] = useState<string | null>(null);
  const [addingCong, setAddingCong] = useState(false);
  const [newCongName, setNewCongName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [talks, setTalks] = useState<number[]>([]);
  const [overseer, setOverseer] = useState(false);

  const listQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: QK,
    queryFn: () => visitingSpeakersApi.list(),
  });
  const congQuery = useQuery({
    queryKey: ["external-congregations"],
    queryFn: () => externalCongregationsApi.list(),
  });
  const talksQuery = useQuery({
    queryKey: ["public-talks", "all"],
    queryFn: () => publicTalksApi.list({ includeInactive: true, limit: 300 }),
  });
  const entriesQuery = useQuery({
    queryKey: ["talk-exchange"],
    queryFn: () => talkExchangeApi.list(),
  });

  const distinctQuery = useQuery({
    queryKey: [...QK, "distinct"],
    queryFn: () => visitingSpeakersApi.distinctPairs(),
  });

  /** The catalogue the repertoire is chosen from — numbers with titles. */
  const catalogue = useMemo<CatalogueTalk[]>(
    () =>
      (talksQuery.data?.data ?? []).map((pt) => ({
        number: pt.number,
        title: pt.title,
        isActive: pt.isActive,
        retiredUntil: pt.retiredUntil ?? null,
      })),
    [talksQuery.data],
  );

  const [search, setSearch] = useState("");
  /**
   * Виды вместо двух рядов кнопок — как в «Наших докладчиках».
   *
   * Было семь: три сортировки и четыре отбора, без подписи, какой ряд за что.
   * В одном разделе два экрана говорили на разных языках.
   *
   * «По собранию» осталось видом, а не пропало вместе с сортировкой: это не
   * порядок, а группировка с заголовками, и она отвечает на свой вопрос —
   * кого мы зовём из такого-то собрания.
   */
  const [view, setView] = useState<
    "all" | "due" | "planned" | "never" | "byCongregation"
  >("all");
  const today = new Date().toLocaleDateString("en-CA");
  const talkById = useMemo(() => {
    const m = new Map<string, PublicTalk>();
    for (const tk of talksQuery.data?.data ?? []) m.set(tk.id, tk);
    return m;
  }, [talksQuery.data]);
  const statsById = useMemo(() => {
    const m = new Map<string, SpeakerStats>();
    const entries = entriesQuery.data ?? [];
    for (const sp of listQuery.data ?? [])
      m.set(sp.id, computeSpeakerStats(sp, entries, talkById, today));
    return m;
  }, [listQuery.data, entriesQuery.data, talkById, today]);
  /**
   * «Возможно, один брат» (5 October 2026).
   *
   * Two cards whose names are the same apart from word order and alphabet —
   * lib/similar-names decides. Shown only once BOTH answers are in: without
   * the list of pairs already answered «разные братья» the hint would bring
   * back what somebody has just dismissed.
   *
   * The card that stays is suggested, not decided: the one with more visits,
   * then the one a person entered rather than the app. The merge window names
   * it in words, and the other card can be opened instead.
   */
  const doubles = useMemo(() => {
    if (!listQuery.data || !distinctQuery.data) return [];
    const byId = new Map(listQuery.data.map((sp) => [sp.id, sp]));
    return likelyDoubles(
      // The circuit overseer's card is not offered for merging by a hint: it
      // is a card of another kind, and nobody is choosing whom to invite.
      listQuery.data
        .filter((sp) => !sp.circuitOverseer)
        .map((sp) => ({ id: sp.id, fullName: speakerName(sp) })),
      distinctQuery.data,
    ).map(([a, b]) => {
      // More visits first; between equals, the card that knows more about
      // the man — entered by a person, with a congregation, with a phone.
      const weight = (id: string) => {
        const sp = byId.get(id);
        return (
          (statsById.get(id)?.count ?? 0) * 10 +
          (sp?.autoCreated ? 0 : 1) +
          (sp?.externalCongregationId ? 1 : 0) +
          (sp?.phone ? 1 : 0)
        );
      };
      const [keep, other] = weight(b.id) > weight(a.id) ? [b, a] : [a, b];
      return [byId.get(keep.id)!, byId.get(other.id)!] as const;
    });
  }, [listQuery.data, distinctQuery.data, statsById]);

  const rows = useMemo(() => {
    let list = [...(listQuery.data ?? [])];
    const q = search.trim().toLowerCase();
    if (q)
      list = list.filter(
        (sp) =>
          speakerName(sp).toLowerCase().includes(q) ||
          (sp.externalCongregation?.name ?? "").toLowerCase().includes(q),
      );

    const st = (sp: VisitingSpeaker) => statsById.get(sp.id);
    const nameKey = (sp: VisitingSpeaker) =>
      `${sp.lastName ?? ""} ${sp.firstName}`.toLowerCase().trim();

    if (view === "planned") {
      list = list.filter((sp) => !!st(sp)?.nextVisit);
      list.sort(
        (a, b) =>
          (st(a)!.nextVisit!.date ?? "").localeCompare(
            st(b)!.nextVisit!.date ?? "",
          ) || nameKey(a).localeCompare(nameKey(b)),
      );
      return list;
    }

    if (view === "never") {
      list = list.filter(
        (sp) => !sp.circuitOverseer && (st(sp)?.count ?? 0) === 0,
      );
      list.sort((a, b) => nameKey(a).localeCompare(nameKey(b)));
      return list;
    }

    if (view === "byCongregation") {
      // Overseers last, under their own heading — not among the brothers
      // who merely have no congregation entered.
      const group = (sp: VisitingSpeaker) =>
        sp.circuitOverseer
          ? "\uffff\uffff"
          : (sp.externalCongregation?.name ?? "\uffff");
      list.sort((a, b) => {
        const ca = group(a);
        const cb = group(b);
        return ca.localeCompare(cb) || nameKey(a).localeCompare(nameKey(b));
      });
      return list;
    }

    if (view === "due") {
      /**
       * «Кого позвать» — те, у кого приезд не назначен: сперва ни разу не
       * бывшие, потом по давности. Уже назначенные сюда не попадают: им очередь
       * дана, а прежде они стояли в самом верху, потому что «давность» у
       * будущего визита наибольшая.
       */
      // The circuit overseer is not invited: he comes on his visit.
      list = list.filter((sp) => !sp.circuitOverseer && !st(sp)?.nextVisit);
      const key = (sp: VisitingSpeaker) => {
        const x = st(sp);
        if (!x || x.count === 0) return "0_";
        return `1_${x.lastVisit?.date ?? ""}`;
      };
      list.sort(
        (a, b) =>
          key(a).localeCompare(key(b)) || nameKey(a).localeCompare(nameKey(b)),
      );
      return list;
    }

    list.sort((a, b) => nameKey(a).localeCompare(nameKey(b)));
    return list;
  }, [listQuery.data, search, view, statsById]);

  /**
   * Сколько людей в каждом виде — прямо на кнопке, чтобы не открывать её ради
   * ответа «есть ли там вообще кто-нибудь».
   */
  const viewCounts = useMemo(() => {
    const all = listQuery.data ?? [];
    const st = (sp: VisitingSpeaker) => statsById.get(sp.id);
    return {
      all: all.length,
      due: all.filter((sp) => !sp.circuitOverseer && !st(sp)?.nextVisit)
        .length,
      planned: all.filter((sp) => !!st(sp)?.nextVisit).length,
      never: all.filter(
        (sp) => !sp.circuitOverseer && (st(sp)?.count ?? 0) === 0,
      ).length,
      byCongregation: all.length,
    };
  }, [listQuery.data, statsById]);

  /**
   * When sorted by congregation, say where each block begins.
   *
   * This is the nested view Lionel was after, without giving up what the flat
   * list is for: the filters and the ordering by how long since a visit answer
   * questions that run ACROSS congregations, and those are the questions this
   * screen exists for. Speakers with no congregation get their own heading
   * rather than being buried at the end — deleting a congregation unlinks its
   * speakers on purpose, and a purely nested view would hide them for good.
   */
  const headingFor = (index: number): string | null => {
    if (view !== "byCongregation") return null;
    const nameOf = (sp: VisitingSpeaker | undefined) =>
      sp?.circuitOverseer
        ? t("talkCoordinator.speakers.circuitOverseerSection")
        : (sp?.externalCongregation?.name ??
          (sp ? t("talkCoordinator.speakers.noCongregationSection") : null));
    const here = nameOf(rows[index]);
    const before = index === 0 ? null : nameOf(rows[index - 1]);
    return here !== before ? here : null;
  };

  /** «13 сентября» — координатор сверяется с программой числами месяца. */
  const longDate = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, {
      day: "numeric",
      month: "long",
    });

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  const showError = (e: unknown) => {
    const msg = extractErrorMessage(e);
    // The strip, on every platform: the browser's own alert was the one
    // window of the app's that was not the app's (22 November 2026).
    notify(t("talkCoordinator.errorTitle"), msg);
  };

  const createMutation = useMutation({
    mutationFn: visitingSpeakersApi.create,
    onSuccess: invalidate,
    onError: showError,
  });
  const updateMutation = useMutation({
    mutationFn: (v: {
      id: string;
      input: Parameters<typeof visitingSpeakersApi.update>[1];
    }) => visitingSpeakersApi.update(v.id, v.input),
    onSuccess: invalidate,
    onError: showError,
  });
  const offerUndo = useUndo();
  const removeMutation = useMutation({
    mutationFn: (id: string) => visitingSpeakersApi.remove(id),
    onSuccess: (_void, id) => {
      invalidate();
      offerUndo({
        message: t('undo.speakerRemoved'),
        undo: async () => {
          await visitingSpeakersApi.restore(id);
          invalidate();
        },
      });
    },
    onError: showError,
  });

  const distinctMutation = useMutation({
    mutationFn: (v: { a: string; b: string }) =>
      visitingSpeakersApi.markDistinct(v.a, v.b),
    onSuccess: invalidate,
    onError: showError,
  });

  const pending =
    createMutation.isPending ||
    updateMutation.isPending ||
    removeMutation.isPending;

  const resetFields = () => {
    setFirstName("");
    setLastName("");
    setCongId(null);
    setAddingCong(false);
    setNewCongName("");
    setPhone("");
    setNote("");
    setTalks([]);
    setOverseer(false);
  };

  const startAdd = () => {
    resetFields();
    setEditingId("new");
  };

  const startEdit = (s: VisitingSpeaker) => {
    setFirstName(s.firstName);
    setLastName(s.lastName ?? "");
    setCongId(s.externalCongregationId);
    setAddingCong(false);
    setNewCongName("");
    setPhone(s.phone ?? "");
    setNote(s.note ?? "");
    setTalks([...s.talkNumbers].sort((a, b) => a - b));
    setOverseer(!!s.circuitOverseer);
    setEditingId(s.id);
  };

  // Deep-link from the speaker profile screen: open the editor for ?edit=<id>
  // once the list has loaded. Runs a single time so cancelling won't reopen it.
  useEffect(() => {
    if (handledEditRef.current || !editParam) return;
    const sp = (listQuery.data ?? []).find((x) => x.id === editParam);
    if (sp) {
      handledEditRef.current = true;
      startEdit(sp);
    }
  }, [editParam, listQuery.data]);

  // Deep-link from a congregation's card: open the add form with that
  // congregation already chosen. Picking it again by hand is how a speaker
  // ends up filed under the wrong one.
  useEffect(() => {
    if (handledCongRef.current || !congParam) return;
    handledCongRef.current = true;
    setFirstName("");
    setLastName("");
    setCongId(congParam);
    setPhone("");
    setNote("");
    setTalks([]);
    setOverseer(false);
    setEditingId("new");
  }, [congParam]);

  const cancel = () => setEditingId(null);


  const canSave = firstName.trim().length > 0;

  const save = async () => {
    if (!canSave) return;

    // A soft warning, never a block: namesakes are ordinary, and two brothers
    // called the same thing must both be enterable. But entering the same man
    // twice splits his visit history in half without a word, and nothing on
    // the list would show it — so ask once when a new name matches an existing
    // one.
    if (editingId === "new") {
      // The same rule as the hint above the list (5 October 2026): «Иван
      // Ротарь» typed again as «Rotar Iwan» is caught here, before the second
      // card exists. One word («Иван») falls back to the exact comparison.
      const typed = `${firstName.trim()} ${lastName.trim()}`
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      const twin = (listQuery.data ?? []).find(
        (sp) =>
          speakerName(sp).toLowerCase().replace(/\s+/g, " ").trim() ===
            typed || likelySameName(speakerName(sp), typed),
      );
      if (twin) {
        const proceed = await confirm({
          title: t("talkCoordinator.speakers.duplicateTitle"),
          body: t("talkCoordinator.speakers.duplicateBody", {
            name: speakerName(twin),
            congregation:
              twin.externalCongregation?.name ??
              t("talkCoordinator.speakers.noCongregation"),
          }),
          confirmLabel: t("talkCoordinator.speakers.duplicateConfirm"),
        });
        if (!proceed) return;
      }
    }

    let resolvedCongId = congId;
    if (addingCong && newCongName.trim()) {
      const created = await externalCongregationsApi.create({
        name: newCongName.trim(),
      });
      qc.invalidateQueries({ queryKey: ["external-congregations"] });
      resolvedCongId = created.id;
    }
    const input = {
      firstName: firstName.trim(),
      lastName: lastName.trim() || null,
      externalCongregationId: resolvedCongId,
      phone: phone.trim() || null,
      note: note.trim() || null,
      talkNumbers: talks,
      // Sent only when it says something: a server that does not know the
      // mark yet refuses a field it has never heard of.
      ...(overseer ||
      (editingId !== "new" &&
        (listQuery.data ?? []).find((x) => x.id === editingId)?.circuitOverseer)
        ? { circuitOverseer: overseer }
        : {}),
    };
    if (editingId && editingId !== "new")
      await updateMutation.mutateAsync({ id: editingId, input });
    else await createMutation.mutateAsync(input);
    setEditingId(null);
  };

  /**
   * Удаление называет свою цену.
   *
   * Спрашивалось «Удалить докладчика?» и показывалось имя — и всё. А удаление
   * уносит историю: внешний ключ обнуляет связь у записей журнала и у слотов
   * программы, визиты остаются, но перестают принадлежать человеку — ровно та
   * потеря, которую мы чинили неделю. Корзина при этом стоит в строке, рядом с
   * карандашом, и попадает под палец мимоходом.
   *
   * Чаще всего удаляют двойника — поэтому при наличии визитов согласие
   * напоминает, что двойников объединяют, а не удаляют.
   */
  const confirmDelete = async (s: VisitingSpeaker) => {
    const st = statsById.get(s.id);
    const visits = st?.count ?? 0;
    const upcoming = st?.nextVisit ? 1 : 0;
    const body =
      visits + upcoming > 0
        ? t("talkCoordinator.speakers.deleteBodyWithHistory", {
            name: speakerName(s),
            count: visits,
          })
        : speakerName(s);
    if (
      await confirm({
        title: t("talkCoordinator.speakers.deleteTitle"),
        body,
        confirmLabel: t("common.delete"),
        danger: true,
      })
    ) {
      removeMutation.mutate(s.id);
    }
  };
  // Wide window: hooks before the loading return.
  const split = useSplit();
  // The card open beside the list, in the address: a reload or a link
  // keeps it (4 December 2026).
  const [picked, setPicked] = useChosen('speaker');
  if (listQuery.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  const congregations = congQuery.data ?? [];

  const editor = (key: string) => (
    <View key={key} style={styles.editorCard}>
      <Text style={styles.fieldLabel}>
        {t("talkCoordinator.speakers.firstName")}
      </Text>
      <TextInput
        style={styles.input}
        value={firstName}
        onChangeText={setFirstName}
        placeholderTextColor="#94a3b8"
        autoFocus
      />

      <Text style={styles.fieldLabel}>
        {t("talkCoordinator.speakers.lastName")}
      </Text>
      <TextInput
        style={styles.input}
        value={lastName}
        onChangeText={setLastName}
        placeholderTextColor="#94a3b8"
      />

      <Text style={styles.fieldLabel}>
        {t("talkCoordinator.speakers.congregation")}
      </Text>
      <View style={styles.chipWrap}>
        <Pressable
          style={[
            styles.pickChip,
            congId === null && !addingCong && styles.pickChipActive,
          ]}
          onPress={() => {
            setCongId(null);
            setAddingCong(false);
          }}
        >
          <Text
            style={[
              styles.pickChipText,
              congId === null && !addingCong && styles.pickChipTextActive,
            ]}
          >
            {t("talkCoordinator.speakers.noCongregation")}
          </Text>
        </Pressable>
        {congregations.map((c) => (
          <Pressable
            key={c.id}
            style={[
              styles.pickChip,
              congId === c.id && !addingCong && styles.pickChipActive,
            ]}
            onPress={() => {
              setCongId(c.id);
              setAddingCong(false);
            }}
          >
            <Text
              style={[
                styles.pickChipText,
                congId === c.id && !addingCong && styles.pickChipTextActive,
              ]}
            >
              {c.name}
            </Text>
          </Pressable>
        ))}
        <Pressable
          style={[
            styles.pickChip,
            styles.newChip,
            addingCong && styles.pickChipActive,
          ]}
          onPress={() => {
            setAddingCong(true);
            setCongId(null);
          }}
        >
          <Ionicons
            name="add"
            size={14}
            color={addingCong ? "#0369a1" : "#475569"}
          />
          <Text
            style={[
              styles.pickChipText,
              addingCong && styles.pickChipTextActive,
            ]}
          >
            {t("talkCoordinator.speakers.newCongregation")}
          </Text>
        </Pressable>
      </View>
      {addingCong && (
        <TextInput
          style={styles.input}
          value={newCongName}
          onChangeText={setNewCongName}
          placeholder={t("talkCoordinator.speakers.newCongregationPlaceholder")}
          placeholderTextColor="#94a3b8"
          autoFocus
        />
      )}

      {/*
        Районный старейшина.

        Обычно пометку ставит сам визит. Переключатель нужен, когда районного
        уже завели как обычного докладчика — с собранием или до появления
        пометки: тогда его карточка одна, и её достаточно пометить.
      */}
      <Pressable
        style={[styles.pickChip, styles.overseerChip, overseer && styles.pickChipActive]}
        onPress={() => setOverseer((v) => !v)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: overseer }}
        aria-checked={overseer}
      >
        <Ionicons
          name={overseer ? "checkbox" : "square-outline"}
          size={16}
          color={overseer ? "#0369a1" : "#475569"}
        />
        <Text
          style={[styles.pickChipText, overseer && styles.pickChipTextActive]}
        >
          {t("talkCoordinator.speakers.circuitOverseerToggle")}
        </Text>
      </Pressable>
      {overseer ? (
        <Text style={styles.overseerHint}>
          {t("talkCoordinator.speakers.circuitOverseerHint")}
        </Text>
      ) : null}

      <Text style={styles.fieldLabel}>
        {t("talkCoordinator.speakers.phone")}
      </Text>
      <TextInput
        style={styles.input}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        placeholderTextColor="#94a3b8"
      />

      <Text style={styles.fieldLabel}>
        {t("talkCoordinator.speakers.repertoire")}
      </Text>
      {/* The same choosing as for our own brothers: a number, several at
          once, or words of a title (1 December 2026). */}
      <RepertoirePicker
        value={talks}
        onChange={setTalks}
        catalogue={catalogue}
        catalogueReady={talksQuery.isSuccess}
      />

      <Text style={styles.fieldLabel}>
        {t("talkCoordinator.speakers.note")}
      </Text>
      <TextInput
        style={styles.input}
        value={note}
        onChangeText={setNote}
        multiline
        placeholderTextColor="#94a3b8"
      />

      <View style={styles.editorActions}>
        <Pressable style={styles.cancelBtn} onPress={cancel} disabled={pending}>
          <Text style={styles.cancelText}>{t("common.cancel")}</Text>
        </Pressable>
        <Pressable
          style={[styles.saveBtn, (!canSave || pending) && styles.disabled]}
          onPress={() => void save()}
          disabled={!canSave || pending}
        >
          <Text style={styles.saveText}>{t("common.save")}</Text>
        </Pressable>
      </View>
      {/* Deleting lives in the card's own editor, not beside the pencil in
          every row, where it was under the thumb in passing (25 October 2026). */}
      {key !== "new" ? (
        <Pressable
          style={styles.deleteLink}
          disabled={pending}
          onPress={() => {
            const sp = (listQuery.data ?? []).find((x) => x.id === key);
            if (sp) void confirmDelete(sp);
          }}
          accessibilityRole="button"
        >
          <Ionicons name="trash-outline" size={15} color="#dc2626" />
          <Text style={styles.deleteLinkText}>{t("talkCoordinator.speakers.deleteAction")}</Text>
        </Pressable>
      ) : null}
    </View>
  );

  // Wide window: the list keeps its column, the card stands beside it.
  const shown = split ? picked ?? rows[0]?.id ?? null : null;
  const listView = (
      <KeyboardScroll
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.hint}>{t("talkCoordinator.speakers.hint")}</Text>

        {editingId === "new" ? (
          editor("new")
        ) : (
          <Pressable
            style={({ pressed }) => [
              styles.addBtn,
              pressed && styles.addBtnPressed,
              pending && styles.disabled,
            ]}
            onPress={startAdd}
            disabled={pending}
          >
            <Ionicons name="add-circle-outline" size={18} color="#0369a1" />
            <Text style={styles.addBtnText}>
              {t("talkCoordinator.speakers.add")}
            </Text>
          </Pressable>
        )}

        {/*
          «Возможно, один брат» — quiet, above the list, and only while
          nothing is being edited. Three pairs at most: a directory with more
          doubles than that is worked through, not read.
        */}
        {editingId === null && doubles.length > 0 ? (
          <View style={styles.doublesCard}>
            <View style={styles.doublesHead}>
              <Ionicons name="git-merge-outline" size={16} color="#7c3aed" />
              <Text style={styles.doublesTitle}>
                {t("talkCoordinator.merge.hintTitle")}
              </Text>
            </View>
            <Text style={styles.doublesLead}>
              {t("talkCoordinator.merge.hintLead")}
            </Text>
            {doubles.slice(0, 3).map(([keep, other]) => (
              <View key={`${keep.id}-${other.id}`} style={styles.doublesPair}>
                {[keep, other].map((sp) => (
                  <Text key={sp.id} style={styles.doublesName}>
                    {speakerName(sp)}
                    <Text style={styles.doublesSub}>
                      {"  "}
                      {[
                        sp.externalCongregation?.name ??
                          t("talkCoordinator.speakers.noCongregation"),
                        (statsById.get(sp.id)?.count ?? 0) > 0
                          ? t("talkCoordinator.merge.visits", {
                              n: statsById.get(sp.id)?.count ?? 0,
                            })
                          : t("talkCoordinator.merge.noVisits"),
                      ].join(" · ")}
                    </Text>
                  </Text>
                ))}
                <View style={styles.doublesActions}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.doublesBtn,
                      styles.doublesBtnMain,
                      pressed && { opacity: 0.7 },
                    ]}
                    onPress={() =>
                      router.push(
                        `/talk-coordinator/speaker-profile/${keep.id}?mergeWith=${other.id}` as never,
                      )
                    }
                    accessibilityRole="button"
                  >
                    <Text style={styles.doublesBtnMainText}>
                      {t("talkCoordinator.merge.hintCompare")}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [
                      styles.doublesBtn,
                      pressed && { opacity: 0.7 },
                      distinctMutation.isPending && styles.disabled,
                    ]}
                    disabled={distinctMutation.isPending}
                    onPress={() =>
                      distinctMutation.mutate({ a: keep.id, b: other.id })
                    }
                    accessibilityRole="button"
                  >
                    <Text style={styles.doublesBtnText}>
                      {t("talkCoordinator.merge.hintDistinct")}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ))}
            {doubles.length > 3 ? (
              <Text style={styles.doublesMore}>
                {t("talkCoordinator.merge.hintMore", { n: doubles.length - 3 })}
              </Text>
            ) : null}
          </View>
        ) : null}

        {editingId === null ? (
          <View style={styles.toolbar}>
            <View style={styles.searchRow}>
              <Ionicons name="search" size={16} color="#94a3b8" />
              <TextInput
                style={styles.searchInput}
                value={search}
                onChangeText={setSearch}
                placeholder={t("talkCoordinator.speakers.searchPlaceholder")}
                placeholderTextColor="#94a3b8"
              />
              {search ? (
                <Pressable hitSlop={8} onPress={() => setSearch("")}>
                  <Ionicons name="close-circle" size={16} color="#cbd5e1" />
                </Pressable>
              ) : null}
            </View>
            {/* Один ряд видов: каждый называет задачу и несёт число. */}
            <View style={styles.filterRow}>
              {(
                ["all", "due", "planned", "never", "byCongregation"] as const
              ).map((m) => (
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
                    {t(`talkCoordinator.speakers.view.${m}`)} {viewCounts[m]}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {rows.length === 0 && editingId !== "new" ? (
          <Text style={styles.empty}>
            {search || view !== "all"
              ? t("talkCoordinator.speakers.noResults")
              : t("talkCoordinator.speakers.empty")}
          </Text>
        ) : (
          rows.map((s, index) =>
            editingId === s.id ? (
              editor(s.id)
            ) : (
              <View key={s.id}>
                {headingFor(index) ? (
                  <Text style={styles.sectionHeading}>{headingFor(index)}</Text>
                ) : null}
                <View style={[styles.row, shown === s.id && splitPicked]}>
                  <Pressable
                    style={{ flex: 1 }}
                    onPress={() =>
                      split ? setPicked(s.id) : router.push(
                        `/talk-coordinator/speaker-profile/${s.id}` as any,
                      )
                    }
                    disabled={pending}
                  >
                    <Text style={styles.name}>{speakerName(s)}</Text>
                    {s.circuitOverseer ? (
                      <Text style={styles.sub}>
                        {s.circuitRole === "substitute"
                          ? t("talkCoordinator.speakers.circuitSubstitute")
                          : t("talkCoordinator.speakers.circuitOverseer")}
                      </Text>
                    ) : null}
                    {!!s.externalCongregation && (
                      <Text style={styles.sub}>
                        {s.externalCongregation.name}
                      </Text>
                    )}
                    {/*
                    Карточка, заведённая приложением.

                    Она появляется сама, когда координатор впервые вписывает
                    имя в программу: визит обязан попасть в историю брата,
                    значит карточка должна существовать. Но в ней пусто —
                    ни собрания, ни телефона, ни репертуара, — и без пометки
                    справочник выглядит заполненным, хотя это не так.
                  */}
                    {/* An overseer's card has nothing to be filled in for. */}
                    {s.autoCreated && !s.circuitOverseer ? (
                      <View style={styles.autoRow}>
                        <Ionicons
                          name="sparkles-outline"
                          size={12}
                          color="#7c3aed"
                        />
                        <Text style={styles.autoText}>
                          {t("talkCoordinator.speakers.autoCreatedHint")}
                        </Text>
                      </View>
                    ) : null}
                    {(() => {
                      const st = statsById.get(s.id);
                      /**
                       * Фразами, как в «Наших докладчиках».
                       *
                       * Здесь читалось «раз: 1 · 3 мес. назад» и «через 2 мес.» —
                       * тот самый язык сокращений, от которого мы ушли на
                       * соседнем экране. И молчало главное: когда именно приедет
                       * и с какой речью, хотя и то и другое известно.
                       */
                      const lines: string[] = [];
                      if (!st || (st.count === 0 && !st.nextVisit)) {
                        lines.push(t("talkCoordinator.speakers.neverCame"));
                      } else if (st.count > 0 && st.lastVisit) {
                        lines.push(
                          t("talkCoordinator.speakers.wasHereLine", {
                            rel: formatRelativeDay(st.lastVisit.date, today, t),
                            count: st.count,
                          }),
                        );
                      }
                      return (
                        <>
                          {lines.map((line) => (
                            <Text key={line} style={styles.statusText}>
                              {line}
                            </Text>
                          ))}
                          {st?.nextVisit ? (
                            <Text style={styles.comingLine}>
                              {t("talkCoordinator.speakers.comingLine", {
                                date: longDate(st.nextVisit.date),
                              })}
                              {st.nextVisit.talkNumber
                                ? ", " +
                                  t("talkCoordinator.speakers.withTalk", {
                                    n: st.nextVisit.talkNumber,
                                  })
                                : ""}
                            </Text>
                          ) : null}
                        </>
                      );
                    })()}
                  </Pressable>
                  <Pressable
                    hitSlop={8}
                    onPress={() => startEdit(s)}
                    style={styles.iconBtn}
                    disabled={pending}
                  >
                    <Ionicons name="create-outline" size={19} color="#94a3b8" />
                  </Pressable>
                </View>
              </View>
            ),
          )
        )}
      </KeyboardScroll>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#f1f5f9" }}>
      {split ? (
        <SplitView
          list={listView}
          detail={shown ? <SpeakerProfile key={shown} id={shown} onEdit={() => { const sp = (listQuery.data ?? []).find((x) => x.id === shown); if (sp) startEdit(sp); }} /> : null}
          emptyText={t("talkCoordinator.split.pickSpeaker")}
        />
      ) : (
        listView
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  deleteLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "center",
    marginTop: 12,
    paddingVertical: 6,
  },
  deleteLinkText: { fontFamily: "Manrope_600SemiBold", fontSize: 13.5, color: "#dc2626" },
  sectionHeading: {
    fontSize: 12,
    color: "#0369a1",
    fontFamily: "Manrope_700Bold",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    paddingTop: 14,
    paddingBottom: 2,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  muted: { color: "#64748b", fontSize: 15, textAlign: "center" },
  container: { padding: 16, paddingBottom: 40 },
  hint: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b", marginBottom: 12, lineHeight: 18 },
  empty: { fontFamily: "Manrope_400Regular", padding: 18, color: "#94a3b8", fontSize: 14, textAlign: "center" },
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
  name: {
    fontSize: 15,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
  },
  sub: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#475569", marginTop: 1 },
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
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 3,
  },
  statusText: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b" },
  statusRecent: {
    color: "#b45309",
    fontFamily: "Manrope_600SemiBold",
  },
  autoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 3,
  },
  autoText: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#7c3aed" },
  /** Ближайший приезд — то, ради чего строку и читают. */
  comingLine: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#0369a1", marginTop: 2, lineHeight: 18 },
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
  iconBtn: { padding: 6 },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginBottom: 12,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#bae6fd",
    backgroundColor: "#f0f9ff",
  },
  addBtnPressed: { backgroundColor: "#e0f2fe" },
  addBtnText: {
    fontSize: 14,
    fontFamily: "Manrope_600SemiBold",
    color: "#0369a1",
  },
  disabled: { opacity: 0.5 },
  doublesCard: {
    backgroundColor: "#faf5ff",
    borderWidth: 1,
    borderColor: "#e9d5ff",
    borderRadius: 12,
    padding: 12,
    marginTop: 12,
    marginBottom: 12,
  },
  doublesHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  doublesTitle: {
    fontSize: 14,
    fontFamily: "Manrope_700Bold",
    color: "#6d28d9",
  },
  doublesLead: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#64748b", marginTop: 3 },
  doublesPair: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#e9d5ff",
  },
  doublesName: {
    fontSize: 14.5,
    fontFamily: "Manrope_600SemiBold",
    color: "#0f172a",
    marginBottom: 2,
  },
  doublesSub: {
    fontSize: 12.5,
    fontFamily: "Manrope_400Regular",
    color: "#64748b",
  },
  doublesActions: { flexDirection: "row", gap: 8, marginTop: 8 },
  doublesBtn: {
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: "#d8b4fe",
    backgroundColor: "#fff",
  },
  doublesBtnMain: { backgroundColor: "#7c3aed", borderColor: "#7c3aed" },
  doublesBtnMainText: {
    fontSize: 13,
    fontFamily: "Manrope_700Bold",
    color: "#fff",
  },
  doublesBtnText: {
    fontSize: 13,
    fontFamily: "Manrope_600SemiBold",
    color: "#6d28d9",
  },
  doublesMore: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#64748b", marginTop: 10 },
  editorCard: {
    backgroundColor: "#fff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#bae6fd",
    padding: 14,
    marginBottom: 8,
  },
  fieldLabel: {
    fontSize: 12,
    fontFamily: "Manrope_600SemiBold",
    color: "#64748b",
    marginTop: 10,
    marginBottom: 4,
  },
  input: {
    fontFamily: "Manrope_400Regular",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#0f172a",
  },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pickChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
  },
  pickChipActive: { backgroundColor: "#e0f2fe", borderColor: "#0ea5e9" },
  overseerChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    marginTop: 12,
  },
  overseerHint: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#64748b", marginTop: 6, lineHeight: 17 },
  pickChipText: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#475569" },
  pickChipTextActive: {
    color: "#0369a1",
    fontFamily: "Manrope_600SemiBold",
  },
  newChip: { borderStyle: "dashed" },
  talkAddRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  talkAddBtn: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: "#f0f9ff",
    borderWidth: 1,
    borderColor: "#bae6fd",
    justifyContent: "center",
    alignItems: "center",
  },
  talkChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: "#ede9fe",
  },
  talkChipText: {
    fontSize: 12,
    color: "#6d28d9",
    fontFamily: "Manrope_500Medium",
    flexShrink: 1,
  },
  editorActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 14,
  },
  cancelBtn: { paddingVertical: 10, paddingHorizontal: 14 },
  cancelText: {
    fontSize: 15,
    color: "#64748b",
    fontFamily: "Manrope_600SemiBold",
  },
  saveBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: "#0ea5e9",
  },
  saveText: {
    fontSize: 15,
    color: "#fff",
    fontFamily: "Manrope_600SemiBold",
  },
});
