import { KeyboardScroll } from '../../../components/KeyboardScroll';
import { useState } from 'react';
import {
  ActivityIndicator,
  
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CongregationProfile } from '../../../components/talk-coordinator/CongregationProfile';
import { SplitView, splitPicked, useSplit } from '../../../components/talk-coordinator/SplitView';
import { useChosen } from '../../../components/ListDetail';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import dayjs from 'dayjs';
import 'dayjs/locale/ru';
import 'dayjs/locale/de';
import {
  ExternalCongregation,
  externalCongregationsApi,
  visitingSpeakersApi,
  extractErrorMessage,
} from '../../../lib/api';
import { Dialog } from '../../../components/Dialog';
import { notify } from '../../../lib/error-bus';
import { confirm } from '../../../components/ConfirmHost';
import { useUndo } from '../../../lib/undo';
import { failsScreen } from '../../../lib/screen-failure';

const QK = ['external-congregations'] as const;

export default function CongregationsScreen() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const offerUndo = useUndo();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ExternalCongregation | null>(null);
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [note, setNote] = useState('');
  const [address, setAddress] = useState('');
  const [meetingDow, setMeetingDow] = useState<number | null>(null);
  const [meetingTime, setMeetingTime] = useState('');
  const [mapUrl, setMapUrl] = useState('');
  const [showMore, setShowMore] = useState(false);

  const dayLabel = (dow: number) =>
    dayjs('2024-01-01').add(dow - 1, 'day').locale(i18n.language).format('dd');

  const listQuery = useQuery({ throwOnError: failsScreen, queryKey: QK, queryFn: () => externalCongregationsApi.list() });
  // Only to show how many speakers each holds; the card does the real work.
  const speakersQuery = useQuery({
    queryKey: ['visiting-speakers'],
    queryFn: () => visitingSpeakersApi.list(),
  });
  const speakerCount = (congregationId: string) =>
    (speakersQuery.data ?? []).filter(
      (s) => s.externalCongregationId === congregationId,
    ).length;

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  const showError = (e: unknown) => {
    const msg = extractErrorMessage(e);
    // The strip, on every platform: the browser's own alert was the one
    // window of the app's that was not the app's (22 November 2026).
    notify(t('talkCoordinator.errorTitle'), msg);
  };

  const createMutation = useMutation({
    mutationFn: externalCongregationsApi.create,
    onSuccess: invalidate,
    onError: showError,
  });
  const updateMutation = useMutation({
    mutationFn: (v: { id: string; input: Parameters<typeof externalCongregationsApi.update>[1] }) =>
      externalCongregationsApi.update(v.id, v.input),
    onSuccess: invalidate,
    onError: showError,
  });
  const removeMutation = useMutation({
    mutationFn: (id: string) =>
      externalCongregationsApi.remove(id).then(() => id),
    onSuccess: (id) => {
      void invalidate();
      // Its speakers, talks and visits still point at it: «Отменить» brings
      // the same congregation back (lib/undo.tsx; undo stage 1).
      offerUndo({
        message: t('undo.congregationRemoved'),
        undo: async () => {
          await externalCongregationsApi.restore(id);
          await invalidate();
        },
      });
    },
    onError: showError,
  });

  const pending =
    createMutation.isPending || updateMutation.isPending || removeMutation.isPending;

  const openAdd = () => {
    setEditing(null);
    setName('');
    setCity('');
    setContactName('');
    setContactPhone('');
    setNote('');
    setAddress('');
    setMeetingDow(null);
    setMeetingTime('');
    setMapUrl('');
    setShowMore(false);
    setModalOpen(true);
  };

  const openEdit = (c: ExternalCongregation) => {
    setEditing(c);
    setName(c.name);
    setCity(c.city ?? '');
    setContactName(c.contactName ?? '');
    setContactPhone(c.contactPhone ?? '');
    setNote(c.note ?? '');
    setAddress(c.address ?? '');
    setMeetingDow(c.meetingDow ?? null);
    setMeetingTime(c.meetingTime ?? '');
    setMapUrl(c.mapUrl ?? '');
    setShowMore(Boolean(c.city || c.address || c.mapUrl || c.contactName || c.contactPhone || c.note));
    setModalOpen(true);
  };

  const canSave = name.trim().length > 0;

  const save = async () => {
    if (!canSave) return;
    const input = {
      name: name.trim(),
      city: city.trim() || null,
      contactName: contactName.trim() || null,
      contactPhone: contactPhone.trim() || null,
      note: note.trim() || null,
      address: address.trim() || null,
      meetingDow: meetingDow,
      meetingTime: meetingTime.trim() || null,
      mapUrl: mapUrl.trim() || null,
    };
    if (editing) await updateMutation.mutateAsync({ id: editing.id, input });
    else await createMutation.mutateAsync(input);
    setModalOpen(false);
  };

  const confirmDelete = async (c: ExternalCongregation) => {
    if (
      await confirm({
        title: t('talkCoordinator.congregations.deleteTitle'),
        // Deleting a congregation does not delete its speakers — it unlinks
        // them, which is right, since the men and their visit history remain.
        // But it happens silently, and someone who does not expect it is left
        // wondering why a speaker suddenly has no congregation. Say it first.
        body:
          speakerCount(c.id) > 0
            ? `${c.name}\n\n${t(
                'talkCoordinator.congregations.deleteOrphanWarning',
                { count: speakerCount(c.id) },
              )}`
            : c.name,
        confirmLabel: t('common.delete'),
        danger: true,
      })
    ) {
      removeMutation.mutate(c.id);
    }
  };
  // Wide window: hooks before the loading return.
  const split = useSplit();
  // The card open beside the list, in the address: a reload or a link
  // keeps it (4 December 2026).
  const [picked, setPicked] = useChosen('congregation');
  if (listQuery.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  const rows = listQuery.data ?? [];

  // Wide window: the list keeps its column, the card stands beside it.
  const shown = split ? picked ?? rows[0]?.id ?? null : null;
  const listView = (
      <KeyboardScroll contentContainerStyle={styles.container}>
        <Text style={styles.hint}>{t('talkCoordinator.congregations.hint')}</Text>

        <View style={styles.card}>
          {rows.length === 0 ? (
            <Text style={styles.empty}>{t('talkCoordinator.congregations.empty')}</Text>
          ) : (
            rows.map((c) => (
              <View key={c.id} style={[styles.row, shown === c.id && { backgroundColor: splitPicked.backgroundColor }]}>
                <Pressable
                  style={({ pressed }) => [
                    { flex: 1 },
                    pressed && styles.rowPressed,
                  ]}
                  onPress={() =>
                    split ? setPicked(c.id) : router.push(
                      `/talk-coordinator/congregation-profile/${c.id}` as never,
                    )
                  }
                >
                  <Text style={styles.name}>{c.name}</Text>
                  {!!c.city && <Text style={styles.sub}>{c.city}</Text>}
                  {(c.contactName || c.contactPhone) && (
                    <Text style={styles.sub}>
                      {[c.contactName, c.contactPhone].filter(Boolean).join(' · ')}
                    </Text>
                  )}
                  {(c.meetingDow || c.meetingTime) && (
                    <View style={styles.dayBadge}>
                      <Ionicons name="calendar-outline" size={11} color="#0369a1" />
                      <Text style={styles.dayBadgeText}>
                        {[c.meetingDow ? dayLabel(c.meetingDow) : null, c.meetingTime]
                          .filter(Boolean)
                          .join(' ')}
                      </Text>
                    </View>
                  )}
                  {!!c.address && <Text style={styles.subHall}>{c.address}</Text>}
                  {speakerCount(c.id) > 0 ? (
                    <Text style={styles.speakerCount}>
                      {t('talkCoordinator.congregations.speakerCount', {
                        count: speakerCount(c.id),
                      })}
                    </Text>
                  ) : null}
                </Pressable>
                <Pressable hitSlop={8} onPress={() => openEdit(c)} style={styles.iconBtn} disabled={pending}>
                  <Ionicons name="create-outline" size={19} color="#94a3b8" />
                </Pressable>
              </View>
            ))
          )}
        </View>

        <Pressable
          style={({ pressed }) => [styles.addBtn, pressed && styles.addBtnPressed, pending && styles.disabled]}
          onPress={openAdd}
          disabled={pending}
        >
          <Ionicons name="add-circle-outline" size={18} color="#0369a1" />
          <Text style={styles.addBtnText}>{t('talkCoordinator.congregations.add')}</Text>
        </Pressable>
      </KeyboardScroll>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f1f5f9' }}>
      {split ? (
        <SplitView
          list={listView}
          detail={shown ? <CongregationProfile key={shown} id={shown} /> : null}
          emptyText={t("talkCoordinator.split.pickCongregation")}
        />
      ) : (
        listView
      )}

      <Dialog
        visible={modalOpen}
        title={
          editing
            ? t('talkCoordinator.congregations.editTitle')
            : t('talkCoordinator.congregations.add')
        }
        icon="business-outline"
        cancelLabel={t('common.cancel')}
        confirmLabel={t('common.save')}
        confirmDisabled={!canSave}
        pending={pending}
        onConfirm={() => void save()}
        onCancel={() => setModalOpen(false)}
        scroll
      >

            <Text style={styles.fieldLabel}>{t('talkCoordinator.congregations.name')}</Text>
            <TextInput style={styles.input} value={name} onChangeText={setName} placeholderTextColor="#94a3b8" />

            <Text style={styles.sectionLabel}>{t('talkCoordinator.congregations.weekendMeeting')}</Text>
            <View style={styles.weekendBox}>
              <Text style={styles.fieldLabel}>{t('talkCoordinator.congregations.meetingDay')}</Text>
              <View style={styles.dayRow}>
                <Pressable
                  style={[styles.dayChip, meetingDow === null && styles.dayChipActive]}
                  onPress={() => setMeetingDow(null)}
                >
                  <Text style={[styles.dayChipText, meetingDow === null && styles.dayChipTextActive]}>—</Text>
                </Pressable>
                {[6, 7].map((d) => (
                  <Pressable
                    key={d}
                    style={[styles.dayChip, meetingDow === d && styles.dayChipActive]}
                    onPress={() => setMeetingDow(d)}
                  >
                    <Text style={[styles.dayChipText, meetingDow === d && styles.dayChipTextActive]}>
                      {dayLabel(d)}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.fieldLabel, { marginTop: 8 }]}>{t('talkCoordinator.congregations.meetingTime')}</Text>
              <TextInput
                style={styles.input}
                value={meetingTime}
                onChangeText={setMeetingTime}
                placeholder="13:00"
                placeholderTextColor="#94a3b8"
              />
            </View>

            <Pressable style={styles.moreToggle} onPress={() => setShowMore((v) => !v)}>
              <Ionicons name={showMore ? 'chevron-down' : 'chevron-forward'} size={16} color="#0369a1" />
              <Text style={styles.moreToggleText}>{t('talkCoordinator.congregations.moreFields')}</Text>
            </Pressable>

            {showMore && (
              <View>
                <Text style={styles.fieldLabel}>{t('talkCoordinator.congregations.city')}</Text>
                <TextInput style={styles.input} value={city} onChangeText={setCity} placeholderTextColor="#94a3b8" />

                <Text style={styles.fieldLabel}>{t('talkCoordinator.congregations.address')}</Text>
                <TextInput style={styles.input} value={address} onChangeText={setAddress} placeholderTextColor="#94a3b8" />

                <Text style={styles.fieldLabel}>{t('talkCoordinator.congregations.mapUrl')}</Text>
                <TextInput
                  style={styles.input}
                  value={mapUrl}
                  onChangeText={setMapUrl}
                  placeholder="https://maps.google.com/…"
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="none"
                  keyboardType="url"
                />

                <Text style={styles.fieldLabel}>{t('talkCoordinator.congregations.contactName')}</Text>
                <TextInput style={styles.input} value={contactName} onChangeText={setContactName} placeholderTextColor="#94a3b8" />

                <Text style={styles.fieldLabel}>{t('talkCoordinator.congregations.contactPhone')}</Text>
                <TextInput
                  style={styles.input}
                  value={contactPhone}
                  onChangeText={setContactPhone}
                  keyboardType="phone-pad"
                  placeholderTextColor="#94a3b8"
                />

                <Text style={styles.fieldLabel}>{t('talkCoordinator.congregations.note')}</Text>
                <TextInput style={styles.input} value={note} onChangeText={setNote} multiline placeholderTextColor="#94a3b8" />
              </View>
            )}

        {/* Deleting lives here, not in every row (25 October 2026). */}
        {editing ? (
          <Pressable
            style={styles.deleteLink}
            disabled={pending}
            onPress={() => {
              const c = editing;
              setModalOpen(false);
              void confirmDelete(c);
            }}
            accessibilityRole="button"
          >
            <Ionicons name="trash-outline" size={15} color="#dc2626" />
            <Text style={styles.deleteLinkText}>{t('talkCoordinator.congregations.deleteAction')}</Text>
          </Pressable>
        ) : null}
      </Dialog>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  deleteLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'center',
    marginTop: 14,
    paddingVertical: 6,
  },
  deleteLinkText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: '#dc2626' },
  rowPressed: { opacity: 0.6 },
  speakerCount: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#0369a1', marginTop: 4 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 },
  muted: { color: '#64748b', fontSize: 15, textAlign: 'center' },
  container: { padding: 16, paddingBottom: 40 },
  hint: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b', marginBottom: 12, lineHeight: 18 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', overflow: 'hidden' },
  empty: { fontFamily: 'Manrope_400Regular', padding: 18, color: '#94a3b8', fontSize: 14, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#f1f5f9',
  },
  name: { fontSize: 15, fontFamily: 'Manrope_600SemiBold', color: '#0f172a' },
  sub: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#475569', marginTop: 1 },
  subHall: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#0369a1', marginTop: 2 },
  dayBadge: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, marginTop: 3, paddingVertical: 2, paddingHorizontal: 8, borderRadius: 10, backgroundColor: '#e0f2fe' },
  dayBadgeText: { fontSize: 12, fontFamily: 'Manrope_600SemiBold', color: '#0369a1', textTransform: 'capitalize' },
  dayRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  dayChip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#fff' },
  dayChipActive: { backgroundColor: '#e0f2fe', borderColor: '#0ea5e9' },
  dayChipText: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#475569', textTransform: 'capitalize' },
  dayChipTextActive: { color: '#0369a1', fontFamily: 'Manrope_600SemiBold',},
  iconBtn: { padding: 6 },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#bae6fd',
    backgroundColor: '#f0f9ff',
  },
  addBtnPressed: { backgroundColor: '#e0f2fe' },
  addBtnText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#0369a1' },
  disabled: { opacity: 0.5 },
  fieldLabel: { fontSize: 12, fontFamily: 'Manrope_600SemiBold', color: '#64748b', marginTop: 4 },
  input: {
    fontFamily: 'Manrope_400Regular',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#0f172a',
  },
  sectionLabel: { fontSize: 13, fontFamily: 'Manrope_700Bold', color: '#0f172a', marginTop: 12, marginBottom: 2 },
  weekendBox: { backgroundColor: '#f8fafc', borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0', padding: 10, gap: 2 },
  moreToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 10, marginTop: 6 },
  moreToggleText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#0369a1' },
});
