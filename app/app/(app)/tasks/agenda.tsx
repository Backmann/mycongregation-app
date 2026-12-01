import { KeyboardScroll } from '../../../components/KeyboardScroll';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import 'dayjs/locale/ru';
import 'dayjs/locale/de';
import {
  agendaApi,
  extractErrorMessage,
  hallsApi,
  meetingSettingsApi,
  tasksApi,
  type ElderTask,
  type EldersMeeting,
} from '../../../lib/api';
import { buildAgendaHtml } from '../../../lib/agendaPdf';
import { taskTitle } from '../../../lib/task-title';
import { exportHtmlAsPdf, openPrintWindow } from '../../../lib/pdf';
import { Sheet } from '../../../components/Sheet';
import { PublisherSelector } from '../../../components/PublisherSelector';
import { DateField } from '../../../components/DateField';
import { TimeField } from '../../../components/TimeField';
import { confirm } from '../../../components/ConfirmHost';
import { notify } from '../../../lib/error-bus';
import { useLocalSearchParams } from 'expo-router';
import { useAllPublishers } from '../../../lib/useAllPublishers';
import { failsScreen } from '../../../lib/screen-failure';

/**
 * The meeting of the body of elders — as an appointment, and the tasks to
 * bring before it.
 *
 * The questions themselves left the application on 1 December 2026 (Lionel):
 * they can be grave and confidential, and the coordinator and his assistant
 * write them for themselves. What stays here is when and where the body
 * meets, who prays, and the tasks that are overdue or fall due before the
 * next meeting — the list that turns back into work.
 */
export default function AgendaScreen() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  // A meeting can be named in the link.
  const params = useLocalSearchParams<{ meetingId?: string }>();
  const [meetingId, setMeetingId] = useState<string | undefined>(
    typeof params.meetingId === 'string' ? params.meetingId : undefined,
  );
  const [editingMeeting, setEditingMeeting] = useState<
    EldersMeeting | 'new' | null
  >(null);

  const meetingsQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ['tasks', 'meetings'],
    queryFn: () => tasksApi.meetings(),
  });
  const agendaQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: ['tasks', 'agenda', meetingId ?? 'next'],
    queryFn: () => tasksApi.agenda(meetingId),
  });
  // The halls, so the meeting card can name the one that was chosen.
  const screenHallsQuery = useQuery({
    queryKey: ['halls'],
    queryFn: () => hallsApi.list(),
    staleTime: 60 * 60 * 1000,
  });

  const publishersQuery = useAllPublishers();
  /**
   * Whether this person arranges the meeting — asked of the SERVER, which
   * refuses everybody else; a screen that guessed would offer buttons that
   * fail.
   */
  const currentId = meetingId ?? agendaQuery.data?.meeting?.id ?? null;
  const rightsQuery = useQuery({
    queryKey: ['agenda-rights', currentId],
    queryFn: () => agendaApi.rights(currentId as string),
    enabled: !!currentId,
  });
  const mayBuild = rightsQuery.data?.mayBuild ?? false;

  const approveMut = useMutation({
    mutationFn: (id: string) => agendaApi.approve(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const congQuery = useQuery({
    queryKey: ['meeting-settings'],
    queryFn: () => meetingSettingsApi.getOverview(),
    staleTime: 60 * 60 * 1000,
  });

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of publishersQuery.data?.data ?? []) m.set(p.id, p.displayName);
    return (id: string | null) => (id ? (m.get(id) ?? null) : null);
  }, [publishersQuery.data]);

  /** Where it is held, in full — the hall's own address if it is a known one. */
  const meetingPlace = (() => {
    const m = agendaQuery.data?.meeting;
    if (!m) return null;
    const hall = (screenHallsQuery.data ?? []).find((h) => h.id === m.hallId);
    return hall
      ? [hall.name, hall.address].filter(Boolean).join(', ')
      : (m.placeText ?? null);
  })();

  /** Place and the opening prayer — set on the meeting, shown on it. */
  const meetingLines = (() => {
    const m = agendaQuery.data?.meeting;
    if (!m) return [] as string[];
    const hall = (screenHallsQuery.data ?? []).find((h) => h.id === m.hallId);
    // The name alone is no use to somebody who has not been there. If the
    // hall is one the app knows, its address is known too — so it is said.
    const where = hall
      ? [hall.name, hall.address].filter(Boolean).join(', ')
      : m.placeText;
    return [
      where,
      m.openingPrayerPublisherId
        ? `${t('agenda.meeting.prayerShort')}: ${nameOf(m.openingPrayerPublisherId)}`
        : null,
    ].filter(Boolean) as string[];
  })();

  const fmt = (iso: string) => dayjs(iso).locale(i18n.language).format('D MMMM YYYY');
  const agenda = agendaQuery.data;

  // WHICH MEETINGS STAND IN THE ROW ABOVE (5 October 2026).
  //
  // It listed every meeting ever held, newest first and all alike — so with
  // nothing ahead the row showed «5 сент.» as though it were the one being
  // prepared, and under it the screen said no meeting had been set. Both
  // true, and together they read as a fault.
  //
  // The row is for what is being worked on: the meetings AHEAD, nearest
  // first, and before them the one just held — its outcomes are written
  // after it, so it is still work — marked as held. Everything older is the
  // archive's. A meeting opened from elsewhere keeps a chip of its own, so
  // what is on screen is always named in the row.
  const todayISO = dayjs().format('YYYY-MM-DD');
  const allMeetings = meetingsQuery.data ?? [];
  const ahead = allMeetings
    .filter((m) => m.date >= todayISO)
    .sort((a, b) => a.date.localeCompare(b.date));
  // The list arrives newest first.
  const lastHeld = allMeetings.find((m) => m.date < todayISO) ?? null;
  const shownId = meetingId ?? agenda?.meeting?.id ?? null;
  const opened =
    shownId && shownId !== lastHeld?.id && !ahead.some((m) => m.id === shownId)
      ? (allMeetings.find((m) => m.id === shownId) ?? null)
      : null;
  const chips = [
    ...(opened ? [opened] : []),
    ...(lastHeld ? [lastHeld] : []),
    ...ahead,
  ];

  // Removing a meeting is cancelling an appointment: tasks pointing at it
  // stay, and nothing else goes with it since the agenda left the app.
  const removeMeetingMut = useMutation({
    mutationFn: (id: string) => tasksApi.removeMeeting(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      setMeetingId(undefined);
      setEditingMeeting(null);
    },
    onError: (e) => notify(extractErrorMessage(e)),
  });
  const askRemoveMeeting = async (m: EldersMeeting) => {
    if (removeMeetingMut.isPending) return;
    const date = dayjs(m.date).locale(i18n.language).format('D MMMM');
    const ok = await confirm({
      title: t('tasks.meeting.deleteTitleDated', { date }),
      body: t('tasks.meeting.deleteBody'),
      confirmLabel: t('common.delete'),
      danger: true,
    });
    if (ok) removeMeetingMut.mutate(m.id);
  };

  const print = async () => {
    if (!agenda) return;
    const preopened = openPrintWindow();
    const html = buildAgendaHtml({
      meeting: agenda.meeting,
      titleOf: (task) => taskTitle(task, t, i18n.language),
      // Flattened for the sheet: it prints, it does not look anything up.
      place: meetingPlace,
      openingPrayerName: agenda.meeting?.openingPrayerPublisherId
        ? nameOf(agenda.meeting.openingPrayerPublisherId)
        : null,
      closingPrayerName: agenda.meeting?.closingPrayerPublisherId
        ? nameOf(agenda.meeting.closingPrayerPublisherId)
        : null,
      onAgenda: agenda.onAgenda,
      overdue: agenda.overdue,
      dueSoon: agenda.dueSoon,
      congregationName: congQuery.data?.congregation?.name ?? '',
      nameOf,
      areaLabel: (a) => t(`tasks.areas.${a}`),
      formatDate: fmt,
      labels: {
        title: t('tasks.agenda.title'),
        openingPrayer: t('agenda.meeting.openingPrayer'),
        closingPrayer: t('agenda.meeting.closingPrayer'),
        onAgenda: t('tasks.agenda.onAgenda'),
        overdue: t('tasks.agenda.overdue'),
        dueSoon: t('tasks.agenda.dueSoon'),
        nothing: t('tasks.agenda.nothing'),
        due: t('tasks.agenda.dueShort'),
        printed: t('attendance.printedOn'),
      },
      printedOn: dayjs().locale(i18n.language).format('D MMMM YYYY'),
    });
    await exportHtmlAsPdf(html, {
      fileName: t('tasks.agenda.title'),
      preopenedWindow: preopened,
    });
  };

  const group = (heading: string, rows: ElderTask[]) => (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>{heading}</Text>
      {rows.length === 0 ? (
        <Text style={styles.nothing}>{t('tasks.agenda.nothing')}</Text>
      ) : (
        rows.map((task) => (
          <View key={task.id} style={styles.item}>
            <Text style={styles.itemTitle}>{taskTitle(task, t, i18n.language)}</Text>
            <Text style={styles.itemMeta}>
              {[
                t(`tasks.areas.${task.area}`),
                task.dueDate ? fmt(task.dueDate) : null,
                nameOf(task.assigneePublisherId),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        ))
      )}
    </View>
  );

  return (
    <View style={styles.container}>
      <KeyboardScroll contentContainerStyle={styles.content}>
        {/* The chip row only when there are meetings to choose between: with
            none, a bare «+» stood over the big «Назначить встречу» (audit,
            22 October 2026). */}
        {chips.length > 0 ? (
        <View style={styles.meetingBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.chipRow}>
              {chips.map((m) => {
                const on = shownId === m.id;
                const held = m.date < todayISO;
                const label = dayjs(m.date).locale(i18n.language).format('D MMM');
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => setMeetingId(m.id)}
                    style={[
                      styles.chip,
                      held && styles.chipHeld,
                      on && styles.chipOn,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={
                      held ? t('tasks.agenda.heldOn', { date: label }) : label
                    }
                  >
                    {held ? (
                      <Ionicons
                        name="checkmark"
                        size={14}
                        color={on ? '#fff' : '#64748b'}
                      />
                    ) : null}
                    <Text
                      style={[
                        styles.chipText,
                        held && styles.chipTextHeld,
                        on && styles.chipTextOn,
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => setEditingMeeting('new')}
                style={[styles.chip, styles.chipAdd]}
              >
                <Ionicons name="add" size={15} color="#0369a1" />
              </Pressable>
            </View>
          </ScrollView>
        </View>
        ) : null}

        {agendaQuery.isLoading ? (
          <ActivityIndicator style={{ marginTop: 32 }} />
        ) : !agenda?.meeting ? (
          // Nothing ahead: say so, offer the one thing to do about it, and
          // name the meeting just held — which is what the chip above is.
          <View style={styles.emptyBox}>
            <Text style={styles.empty}>{t('tasks.agenda.noMeeting')}</Text>
            <Pressable
              style={({ pressed }) => [styles.emptyBtn, pressed && { opacity: 0.8 }]}
              onPress={() => setEditingMeeting('new')}
              accessibilityRole="button"
            >
              <Ionicons name="add" size={18} color="#fff" />
              <Text style={styles.emptyBtnText}>{t('tasks.agenda.schedule')}</Text>
            </Pressable>
            {lastHeld ? (
              <Pressable
                onPress={() => setMeetingId(lastHeld.id)}
                hitSlop={8}
                accessibilityRole="link"
              >
                <Text style={styles.emptyLink}>
                  {t('tasks.agenda.openLast', {
                    date: dayjs(lastHeld.date).locale(i18n.language).format('D MMMM'),
                  })}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <>
            <Pressable
              style={styles.meetingCard}
              onPress={() => setEditingMeeting(agenda.meeting)}
            >
              <View style={styles.meetingHead}>
                <Text style={styles.meetingWhen}>
                  {fmt(agenda.meeting.date)}
                  {agenda.meeting.startTime
                    ? ` · ${agenda.meeting.startTime}`
                    : ''}
                </Text>
                {/* The card always opened the form — silently. A pencil says
                    so, and with it the way to change the date or remove the
                    meeting altogether. */}
                <View style={styles.meetingTools}>
                  {/* Removing it was only at the very bottom of the form.
                      Shown to those who may — the server refuses the rest. */}
                  {mayBuild ? (
                    <Pressable
                      onPress={() => void askRemoveMeeting(agenda.meeting!)}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={t('tasks.meeting.deleteAction')}
                    >
                      <Ionicons name="trash-outline" size={18} color="#b91c1c" />
                    </Pressable>
                  ) : null}
                  <Ionicons name="create-outline" size={18} color="#0369a1" />
                </View>
              </View>

              {meetingLines.length > 0 ? (
                <Text style={styles.meetingNote}>
                  {meetingLines.join(' · ')}
                </Text>
              ) : null}
              {agenda.meeting.note ? (
                <Text style={styles.meetingNote}>{agenda.meeting.note}</Text>
              ) : null}
            </Pressable>

            {/* Approving makes the planned meeting known: word goes out to
                every elder with the day, the hour and the place. */}
            {mayBuild && !agenda.meeting.approvedAt ? (
              <Pressable
                style={[styles.approve, styles.approveApart]}
                disabled={approveMut.isPending}
                onPress={async () => {
                  const ok = await confirm({
                    title: t('agenda.approveConfirm.title'),
                    body: t('agenda.approveConfirm.message'),
                    confirmLabel: t('agenda.approve'),
                  });
                  if (ok) approveMut.mutate(agenda.meeting!.id);
                }}
              >
                <Ionicons name="send-outline" size={16} color="#fff" />
                <Text style={styles.approveText}>{t('agenda.approve')}</Text>
              </Pressable>
            ) : null}
            {agenda.meeting.approvedAt ? (
              <View style={styles.approvedRow}>
                <Ionicons name="checkmark-circle" size={15} color="#15803d" />
                <Text style={styles.approvedText}>{t('agenda.approved')}</Text>
              </View>
            ) : null}

            {group(t('tasks.agenda.onAgenda'), agenda.onAgenda)}
            {group(t('tasks.agenda.overdue'), agenda.overdue)}
            {group(t('tasks.agenda.dueSoon'), agenda.dueSoon)}

            <Pressable style={styles.print} onPress={print}>
              <Ionicons name="print-outline" size={16} color="#ffffff" />
              <Text style={styles.printText}>{t('tasks.agenda.print')}</Text>
            </Pressable>
          </>
        )}
      </KeyboardScroll>

      <MeetingForm
        target={editingMeeting}
        onClose={() => setEditingMeeting(null)}
        onSaved={(id) => {
          qc.invalidateQueries({ queryKey: ['tasks'] });
          if (id) setMeetingId(id);
          setEditingMeeting(null);
        }}
        onAskRemove={(m) => void askRemoveMeeting(m)}
      />
    </View>
  );
}

function MeetingForm({
  target,
  onClose,
  onSaved,
  onAskRemove,
}: {
  target: EldersMeeting | 'new' | null;
  onClose: () => void;
  onSaved: (id?: string) => void;
  /** One question, asked by the screen. */
  onAskRemove: (m: EldersMeeting) => void;
}) {
  const { t } = useTranslation();
  const editing = target && target !== 'new' ? target : null;
  const visible = target !== null;

  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const [hallId, setHallId] = useState<string | null>(null);
  const [placeText, setPlaceText] = useState('');
  const [openPrayer, setOpenPrayer] = useState<string | null>(null);
  const [closePrayer, setClosePrayer] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  // The halls already entered — a meeting is often in one of them, and often
  // in somebody's home instead, so both ways are offered.
  const hallsQuery = useQuery({
    queryKey: ['halls'],
    queryFn: () => hallsApi.list(),
    staleTime: 60 * 60 * 1000,
  });

  const key = editing?.id ?? (target === 'new' ? 'new' : null);
  if (visible && key !== loadedFor) {
    setLoadedFor(key);
    setDate(editing?.date ?? '');
    setTime(editing?.startTime ?? '');
    setNote(editing?.note ?? '');
    setHallId(editing?.hallId ?? null);
    setPlaceText(editing?.placeText ?? '');
    setOpenPrayer(editing?.openingPrayerPublisherId ?? null);
    setClosePrayer(editing?.closingPrayerPublisherId ?? null);
  }
  if (!visible && loadedFor !== null) setLoadedFor(null);

  const saveMut = useMutation({
    mutationFn: async () => {
      const input = {
        date,
        startTime: time || null,
        note: note.trim() || null,
        hallId,
        // One or the other: choosing a hall clears the written line, so the
        // sheet never shows two answers to «where».
        placeText: hallId ? null : placeText.trim() || null,
        openingPrayerPublisherId: openPrayer,
        closingPrayerPublisherId: closePrayer,
      };
      return editing
        ? tasksApi.updateMeeting(editing.id, input)
        : tasksApi.createMeeting(input);
    },
    onSuccess: (m) => onSaved(m?.id),
  });

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      variant="bottom"
      fills
      title={editing ? t('tasks.meeting.edit') : t('tasks.meeting.new')}
      closeLabel={t('common.close')}
      footer={
        <Pressable
          style={[styles.save, !date && styles.saveOff]}
          disabled={!date || saveMut.isPending}
          onPress={() => saveMut.mutate()}
        >
          <Text style={styles.saveText}>{t('common.save')}</Text>
        </Pressable>
      }
    >
      <KeyboardScroll pad={false} contentContainerStyle={styles.formBody}>
        <Text style={styles.label}>{t('tasks.meeting.date')}</Text>
        <DateField value={date || undefined} onChange={(v) => setDate(v)} />

        <Text style={styles.label}>{t('tasks.meeting.time')}</Text>
        <TimeField value={time} onChange={setTime} />

        {/* Where. A hall from the list OR a line of one's own — the body meets
            at the hall as often as at somebody's table. */}
        <Text style={styles.label}>{t('agenda.meeting.place')}</Text>
        <View style={styles.areaRow}>
          {(hallsQuery.data ?? []).map((h) => (
            <Pressable
              key={h.id}
              onPress={() => setHallId(hallId === h.id ? null : h.id)}
              style={[styles.areaPick, hallId === h.id && styles.hallOn]}
            >
              <Text
                style={[
                  styles.areaPickText,
                  hallId === h.id && styles.hallOnText,
                ]}
              >
                {h.name}
              </Text>
            </Pressable>
          ))}
        </View>
        {!hallId ? (
          <TextInput
            style={styles.input}
            value={placeText}
            onChangeText={setPlaceText}
            placeholder={t('agenda.meeting.placeHint')}
            placeholderTextColor="#94a3b8"
          />
        ) : null}

        {/* Named before the meeting, so nobody is asked at the door. */}
        <PublisherSelector
          boxed
          label={t('agenda.meeting.openingPrayer')}
          value={openPrayer}
          genderFilter="brother"
          appointmentFilter="elder"
          onChange={setOpenPrayer}
        />
        <PublisherSelector
          boxed
          label={t('agenda.meeting.closingPrayer')}
          value={closePrayer}
          genderFilter="brother"
          appointmentFilter="elder"
          onChange={setClosePrayer}
        />

        <Text style={styles.label}>{t('tasks.meeting.note')}</Text>
        <TextInput
          style={styles.input}
          value={note}
          onChangeText={setNote}
          multiline
        />

        {editing ? (
          <Pressable
            style={styles.delete}
            onPress={() => onAskRemove(editing)}
            accessibilityRole="button"
          >
            <Text style={styles.deleteText}>{t('tasks.meeting.deleteAction')}</Text>
          </Pressable>
        ) : null}
      </KeyboardScroll>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  meetingBar: { marginBottom: 2 },
  chipRow: { flexDirection: 'row', gap: 7 },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: '#e2e8f0',
  },
  // The meeting just held: quieter than the ones ahead, with a tick.
  chipHeld: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingVertical: 6,
  },
  chipTextHeld: { color: '#64748b' },
  chipOn: { backgroundColor: '#0e7490', borderColor: '#0e7490' },
  chipAdd: { backgroundColor: '#e0f2fe' },
  chipText: { fontSize: 13, color: '#334155', fontFamily: 'Manrope_600SemiBold' },
  chipTextOn: { color: '#fff' },
  meetingTools: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  meetingHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  meetingCard: { backgroundColor: '#fff', borderRadius: 12, padding: 14, gap: 4 },
  meetingWhen: {
    fontSize: 15,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
  },
  meetingNote: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#475569', lineHeight: 19 },
  groupHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  total: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#64748b' },
  itemHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  itemNo: { fontSize: 14, color: '#94a3b8', fontFamily: 'Manrope_600SemiBold' },
  itemMinutes: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#64748b' },
  itemMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 6,
    marginLeft: 20,
  },
  itemLink: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#0369a1', textDecorationLine: 'underline' },
  outcomeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 8,
    marginLeft: 20,
  },
  outcomeText: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#0369a1' },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    marginLeft: 20,
    flexWrap: 'wrap',
  },
  act: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  actOn: { backgroundColor: '#0e7490', borderColor: '#0e7490' },
  actText: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#475569' },
  actTextOn: { color: '#fff' },
  actIcon: { padding: 5 },
  addItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    alignSelf: 'flex-start',
  },
  addItemText: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#0369a1' },
  approve: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0e7490',
    borderRadius: 12,
    paddingVertical: 13,
  },
  approveText: { color: '#fff', fontSize: 15, fontFamily: 'Manrope_700Bold' },
  approveApart: { marginTop: 22 },
  archiveLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  archiveLinkText: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#0369a1' },
  approvedRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  approvedText: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#15803d' },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#b91c1c', marginTop: 8 },
  areaTag: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  areaTagText: { fontFamily: 'Manrope_400Regular', fontSize: 11.5 },
  areaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  areaPick: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  areaPickText: { fontFamily: 'Manrope_400Regular', fontSize: 13 },
  inputTitle: { minHeight: 52, fontSize: 16, textAlignVertical: 'top' },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  stepBtn: {
    width: 44,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
  },
  stepValue: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  stepNumber: { fontSize: 22, color: '#0f172a', fontFamily: 'Manrope_700Bold' },
  stepUnit: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b' },
  presetRow: { flexDirection: 'row', gap: 6, marginTop: 8 },
  preset: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  presetOn: { backgroundColor: '#0e7490', borderColor: '#0e7490' },
  presetText: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#475569' },
  presetTextOn: { color: '#fff', fontFamily: 'Manrope_600SemiBold' },
  hallOn: { backgroundColor: '#0e7490', borderColor: '#0e7490' },
  hallOnText: { color: '#fff' },
  group: { gap: 6 },
  groupTitle: {
    fontSize: 12,
    color: '#0369a1',
    fontFamily: 'Manrope_700Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: 6,
  },
  item: { backgroundColor: '#fff', borderRadius: 10, padding: 12, gap: 3 },
  itemTitle: { fontSize: 14.5, color: '#0f172a', fontFamily: 'Manrope_600SemiBold' },
  itemMeta: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#475569' },
  // An empty group is SHOWN as empty: «nothing is overdue» is worth reading,
  // and a heading that vanished tells the reader nothing at all.
  nothing: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#94a3b8' },
  empty: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#64748b', textAlign: 'center', marginTop: 32 },
  emptyBox: { alignItems: 'center', gap: 14 },
  emptyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0e7490',
    borderRadius: 12,
    minHeight: 44,
    paddingHorizontal: 18,
  },
  emptyBtnText: { color: '#fff', fontSize: 15, fontFamily: 'Manrope_600SemiBold' },
  emptyLink: { fontSize: 14, color: '#0369a1', fontFamily: 'Manrope_600SemiBold' },
  print: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: '#0e7490',
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 16,
  },
  printText: {
    color: '#fff',
    fontSize: 14.5,
    fontFamily: 'Manrope_700Bold',
  },
  formBody: { padding: 16, gap: 6, paddingBottom: 32 },
  label: {
    fontSize: 12,
    color: '#64748b',
    fontFamily: 'Manrope_700Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    marginTop: 10,
  },
  input: {
    fontFamily: 'Manrope_400Regular',
    backgroundColor: '#fff',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: '#0f172a',
    minHeight: 80,
    textAlignVertical: 'top',
  },
  save: {
    backgroundColor: '#0e7490',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  saveOff: { backgroundColor: '#cbd5e1' },
  saveText: {
    color: '#fff',
    fontSize: 15,
    fontFamily: 'Manrope_700Bold',
  },
  delete: { marginTop: 22, alignItems: 'center', paddingVertical: 12 },
  deleteText: { color: '#dc2626', fontSize: 14, fontFamily: 'Manrope_600SemiBold' },
});
