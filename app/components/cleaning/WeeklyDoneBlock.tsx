import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cleaningApi, extractErrorMessage } from '../../lib/api';
import type { CleaningAssignment } from '../../lib/api';
import { formatDateISO } from '../../lib/dates';

/** The days after its Monday a week may still be marked — as the server allows. */
const DONE_WINDOW_DAYS = 14;

const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return formatDateISO(d);
};

/**
 * «Убрано» in the coordinator's week (cleaning R-14, 10 December 2026): who
 * marked it, and when — or, for a week nobody marked, his own mark after a
 * word with the group. Not marked means not done: there is no «не убрано».
 */
export function WeeklyDoneBlock({
  row,
  groupName,
  canMark,
}: {
  row: CleaningAssignment;
  groupName: string | null;
  /** The coordinator or an administrator. */
  canMark: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const queryClient = useQueryClient();
  const [shortage, setShortage] = useState('');
  const today = formatDateISO(new Date());
  const begun = today >= row.weekStartDate;
  const open = begun && today <= plusDays(row.weekStartDate, DONE_WINDOW_DAYS);
  const until = new Date(`${plusDays(row.weekStartDate, DONE_WINDOW_DAYS)}T12:00:00`).toLocaleDateString(lang, {
    day: 'numeric',
    month: 'long',
  });

  const mark = useMutation({
    meta: { inlineError: true },
    mutationFn: (done: boolean) =>
      cleaningApi.markDone({
        weekStartDate: row.weekStartDate,
        done,
        ...(done ? { shortage: shortage.trim() || null } : {}),
      }),
    onSuccess: () => {
      setShortage('');
      queryClient.invalidateQueries({ queryKey: ['cleaning'] });
      queryClient.invalidateQueries({ queryKey: ['congregation-summary'] });
    },
  });

  if (row.doneAt) {
    const at = new Date(row.doneAt);
    const when = `${at.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' })}, ${at.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', hour12: false })}`;
    // The name as it is — a role guessed from today's leaders would call
    // a member of 5 December, or an administrator, «the coordinator».
    const who = row.doneBy?.name ?? null;
    return (
      <View style={[s.box, s.boxDone]}>
        <View style={s.head}>
          <View style={s.tick}>
            <Ionicons name="checkmark" size={18} color="#fff" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.titleDone}>{t('cleaningHall.done.title')}</Text>
            <Text style={s.subDone}>{who ? t('cleaningHall.done.by', { who, when }) : when}</Text>
            {row.shortage ? (
              <Text style={s.short}>{t('cleaningHall.shortage', { text: row.shortage })}</Text>
            ) : null}
          </View>
        </View>
        {canMark && open ? (
          <Pressable
            style={({ pressed }) => [s.undo, pressed && { opacity: 0.8 }]}
            onPress={() => mark.mutate(false)}
            disabled={mark.isPending}
            accessibilityRole="button"
          >
            <Text style={s.undoText}>{t('home.weeklyCleaning.undoDone')}</Text>
          </Pressable>
        ) : null}
        {mark.isError ? <Text style={s.error}>{extractErrorMessage(mark.error)}</Text> : null}
      </View>
    );
  }

  if (!begun) return null;
  // This week: nothing is late yet — said plainly, and only to who can
  // mark it. A past week nobody marked is the coordinator's to ask about.
  const past = today > plusDays(row.weekStartDate, 6);
  if (!past && !canMark) return null;

  return (
    <View style={[s.box, past ? s.boxOpen : s.boxNeutral]}>
      <View style={s.head}>
        <Ionicons
          name={past ? 'alert-circle-outline' : 'time-outline'}
          size={22}
          color={past ? '#c2410c' : '#64748b'}
        />
        <Text style={past ? s.titleOpen : s.titleNeutral}>
          {past
            ? t('cleaningHall.done.notMarked', { group: groupName ?? '—' })
            : t('cleaningHall.done.notYet')}
        </Text>
      </View>
      {canMark && open ? (
        <>
          <Text style={s.label}>{t('cleaningHall.done.shortageLabel')}</Text>
          <TextInput
            value={shortage}
            onChangeText={setShortage}
            placeholder={t('home.weeklyCleaning.shortagePlaceholder')}
            placeholderTextColor="#94a3b8"
            maxLength={300}
            style={s.input}
            accessibilityLabel={t('cleaningHall.done.shortageLabel')}
          />
          <Pressable
            style={({ pressed }) => [s.markBtn, (pressed || mark.isPending) && { opacity: 0.85 }]}
            onPress={() => mark.mutate(true)}
            disabled={mark.isPending}
            accessibilityRole="button"
          >
            {mark.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <Ionicons name="checkmark" size={18} color="#fff" />
                <Text style={s.markText}>{t('cleaningHall.done.mark')}</Text>
              </>
            )}
          </Pressable>
          <Text style={s.hint}>{t('cleaningHall.done.markHint', { date: until })}</Text>
          {mark.isError ? <Text style={s.error}>{extractErrorMessage(mark.error)}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderRadius: 16, padding: 14, gap: 10, marginTop: 12, borderWidth: 1 },
  boxDone: { backgroundColor: '#f0fdfa', borderColor: '#99f6e4' },
  boxOpen: { backgroundColor: '#fff7ed', borderColor: '#fed7aa' },
  boxNeutral: { backgroundColor: '#f8fafc', borderColor: '#e2e8f0' },
  titleNeutral: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 14, lineHeight: 20, color: '#334155' },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  tick: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#0f766e',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleDone: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: '#134e4a' },
  subDone: { fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 18, color: '#115e59' },
  short: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, lineHeight: 18, color: '#b45309' },
  titleOpen: { flex: 1, fontFamily: 'Manrope_700Bold', fontSize: 14, lineHeight: 20, color: '#7c2d12' },
  label: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#475569' },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Manrope_500Medium',
    fontSize: 15,
    color: '#0f172a',
    backgroundColor: '#fff',
  },
  markBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#0f766e',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  markText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: '#fff' },
  hint: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, lineHeight: 17, color: '#64748b' },
  undo: {
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#99f6e4',
    backgroundColor: '#fff',
    justifyContent: 'center',
  },
  undoText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#0f766e' },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#b91c1c' },
});
