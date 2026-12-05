import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cleaningApi, congregationSummaryApi, extractErrorMessage } from '../../lib/api';
import { formatDateISO } from '../../lib/dates';
import { SECTION_COLORS } from '../../lib/section-colors';
import { Dialog } from '../Dialog';
import { PlanDayDialog } from '../cleaning/PlanDayDialog';

const BLUE = SECTION_COLORS.cleaning.color;
const BLUE_SOFT = SECTION_COLORS.cleaning.soft;
const BLUE_INK = '#0369a1';

/** «7–13 декабря» in the reader's language. */
function weekRange(weekStart: string, lang: string): string {
  const a = new Date(`${weekStart}T12:00:00`);
  const b = new Date(a);
  b.setDate(b.getDate() + 6);
  const full = (d: Date) => d.toLocaleDateString(lang, { day: 'numeric', month: 'long' });
  return a.getMonth() === b.getMonth()
    ? `${a.toLocaleDateString(lang, { day: 'numeric' })}–${full(b)}`
    : `${full(a)} – ${full(b)}`;
}

/**
 * The group's weekly cleaning on Home (cleaning R-01, 5 December 2026): from
 * a week before its week until the week is over, under «Ваше ближайшее» —
 * the day or «день ещё не выбран», the windows, «Как убирать»; the leaders
 * choose the day here, and anybody of the group says «Убрано» (R-06).
 *
 * Lionel and his group missed their week: on Home it was one row among the
 * meetings, and nothing came before its Monday.
 */
export function WeeklyCleaningCard({
  withLabel,
  onWindows,
}: {
  /** Says «Ваше ближайшее» itself when the card above it is not there. */
  withLabel: boolean;
  onWindows: (w: number[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const queryClient = useQueryClient();
  const summary = useQuery({
    queryKey: ['congregation-summary'],
    queryFn: () => congregationSummaryApi.get(),
    staleTime: 60 * 1000,
  });
  const [planOpen, setPlanOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [shortage, setShortage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const weekly = summary.data?.cleaning?.weekly ?? null;

  const done = useMutation({
    meta: { inlineError: true },
    mutationFn: (input: { done: boolean; shortage?: string | null }) =>
      cleaningApi.markDone({ weekStartDate: weekly!.weekStart, ...input }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['congregation-summary'] });
      queryClient.invalidateQueries({ queryKey: ['cleaning'] });
      setDoneOpen(false);
      setError(null);
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });

  if (!weekly) return null;

  // A general cleaning covers the week (cleaning R-11): the weekly one is
  // part of it — no day, no «Убрано»; the way to the general cleaning.
  if (weekly.general) {
    const g = weekly.general;
    const gWhen = [
      new Date(`${g.date}T12:00:00`).toLocaleDateString(lang, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }),
      g.time,
    ]
      .filter(Boolean)
      .join(', ');
    return (
      <View style={st.section}>
        {withLabel ? (
          <Text style={st.label} accessibilityRole="header">
            {t('home.next.title')}
          </Text>
        ) : null}
        <View style={[st.card, { borderLeftColor: BLUE }]}>
          <View style={[st.band, { backgroundColor: BLUE_SOFT }]}>
            <Ionicons name="sparkles-outline" size={16} color={BLUE_INK} />
            <Text style={st.bandText}>{t('home.weeklyCleaning.band')}</Text>
            <Text style={st.bandRel}>
              {t('home.weeklyCleaning.week', { range: weekRange(weekly.weekStart, lang) })}
            </Text>
          </View>
          <View style={st.inner}>
            <Text style={st.coveredMain}>{t('home.weeklyCleaning.covered')}</Text>
            <Text style={st.sub}>
              {t('home.weeklyCleaning.coveredWhen', { when: gWhen })}
            </Text>
            <View style={st.actions}>
              <Pressable
                style={({ pressed }) => [st.primary, pressed && { opacity: 0.85 }]}
                onPress={() => router.push(`/special-events/${g.eventId}` as never)}
                accessibilityRole="button"
              >
                <Ionicons name="sparkles-outline" size={16} color="#fff" />
                <Text style={st.primaryText}>{t('home.weeklyCleaning.openGeneral')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    );
  }

  const today = formatDateISO(new Date());
  const begun = today >= weekly.weekStart;
  const planned = weekly.plannedAt ? new Date(weekly.plannedAt) : null;
  const when = planned
    ? `${planned.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' })}, ${planned.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', hour12: false })}`
    : null;
  const thisWeek = begun;
  const upper = (x: string) => x.charAt(0).toLocaleUpperCase(lang) + x.slice(1);

  return (
    <View style={st.section}>
      {withLabel ? (
        <Text style={st.label} accessibilityRole="header">
          {t('home.next.title')}
        </Text>
      ) : null}
      <View style={[st.card, { borderLeftColor: BLUE }]}>
        <View style={[st.band, { backgroundColor: BLUE_SOFT }]}>
          <Ionicons name="sparkles-outline" size={16} color={BLUE_INK} />
          <Text style={st.bandText}>{t('home.weeklyCleaning.band')}</Text>
          <Text style={st.bandRel}>
            {thisWeek ? t('home.weeklyCleaning.thisWeek') : t('home.weeklyCleaning.nextWeek')}
          </Text>
        </View>
        <View style={st.inner}>
          {weekly.doneAt ? (
            <View style={st.doneRow}>
              <Ionicons name="checkmark-circle" size={22} color="#16a34a" />
              <Text style={st.doneText}>{t('home.weeklyCleaning.done')}</Text>
            </View>
          ) : (
            <Text style={st.main}>{when ? upper(when) : t('home.weeklyCleaning.noDay')}</Text>
          )}
          <Text style={st.sub}>
            {t('home.weeklyCleaning.week', { range: weekRange(weekly.weekStart, lang) })}
            {!planned && !weekly.doneAt && !weekly.canPick
              ? ` · ${t('home.weeklyCleaning.askLeader')}`
              : ''}
          </Text>
          {weekly.windows.length ? (
            <Pressable onPress={() => onWindows(weekly.windows)} hitSlop={8} accessibilityRole="button">
              <Text style={st.link}>
                {t('home.cleaning.windows', { list: weekly.windows.join(', ') })} ·{' '}
                {t('home.next.onPlan')} ›
              </Text>
            </Pressable>
          ) : null}
          <View style={st.actions}>
            <Pressable
              style={({ pressed }) => [st.primary, pressed && { opacity: 0.85 }]}
              onPress={() => router.push('/cleaning/guide?freq=weekly' as never)}
              accessibilityRole="button"
            >
              <Ionicons name="book-outline" size={16} color="#fff" />
              <Text style={st.primaryText}>{t('home.weeklyCleaning.how')}</Text>
            </Pressable>
            {weekly.canPick && !weekly.doneAt ? (
              <Pressable
                style={({ pressed }) => [
                  planned ? st.secondary : st.attention,
                  pressed && { opacity: 0.85 },
                ]}
                onPress={() => setPlanOpen(true)}
                accessibilityRole="button"
              >
                <Text style={planned ? st.secondaryText : st.attentionText}>
                  {planned ? t('home.weeklyCleaning.changeDay') : t('home.weeklyCleaning.pickDay')}
                </Text>
              </Pressable>
            ) : null}
            {begun && !weekly.doneAt ? (
              <Pressable
                style={({ pressed }) => [st.secondary, pressed && { opacity: 0.85 }]}
                onPress={() => {
                  setShortage('');
                  setError(null);
                  setDoneOpen(true);
                }}
                accessibilityRole="button"
              >
                <Text style={st.secondaryText}>{t('home.weeklyCleaning.markDone')}</Text>
              </Pressable>
            ) : null}
            {weekly.doneAt ? (
              <Pressable
                style={({ pressed }) => [st.secondary, pressed && { opacity: 0.85 }]}
                onPress={() => done.mutate({ done: false })}
                accessibilityRole="button"
              >
                <Text style={st.secondaryText}>{t('home.weeklyCleaning.undoDone')}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>

      <PlanDayDialog
        visible={planOpen}
        weekStart={weekly.weekStart}
        plannedAt={weekly.plannedAt}
        onClose={() => setPlanOpen(false)}
      />
      <Dialog
        visible={doneOpen}
        title={t('home.weeklyCleaning.doneTitle')}
        icon="checkmark-circle-outline"
        iconTint="#16a34a"
        iconBg="#f0fdf4"
        cancelLabel={t('common.cancel')}
        confirmLabel={t('home.weeklyCleaning.markDone')}
        pending={done.isPending}
        onConfirm={() => done.mutate({ done: true, shortage: shortage.trim() || null })}
        onCancel={() => setDoneOpen(false)}
      >
        <Text style={st.fieldLabel}>{t('home.weeklyCleaning.shortageLabel')}</Text>
        <TextInput
          value={shortage}
          onChangeText={setShortage}
          placeholder={t('home.weeklyCleaning.shortagePlaceholder')}
          placeholderTextColor="#94a3b8"
          maxLength={300}
          style={st.input}
          accessibilityLabel={t('home.weeklyCleaning.shortageLabel')}
        />
        {error ? <Text style={st.error}>{error}</Text> : null}
      </Dialog>
    </View>
  );
}

const st = StyleSheet.create({
  section: { gap: 8 },
  label: {
    fontSize: 13,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#475569',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    borderLeftWidth: 5,
    overflow: 'hidden',
    shadowColor: '#0f172a',
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  bandText: {
    flexShrink: 1,
    fontSize: 12.5,
    fontFamily: 'Manrope_800ExtraBold',
    color: BLUE_INK,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  bandRel: {
    marginLeft: 'auto',
    flexShrink: 0,
    fontSize: 12,
    fontFamily: 'Manrope_700Bold',
    color: BLUE_INK,
  },
  inner: { padding: 16, paddingTop: 12, gap: 8 },
  main: {
    fontSize: 20,
    lineHeight: 25,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#0f172a',
  },
  coveredMain: { fontSize: 17, lineHeight: 23, fontFamily: 'Manrope_800ExtraBold', color: '#0f172a' },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  doneText: { fontSize: 18, fontFamily: 'Manrope_800ExtraBold', color: '#166534' },
  sub: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#334155' },
  link: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: BLUE_INK },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: BLUE_INK,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 44,
  },
  primaryText: { color: '#fff', fontFamily: 'Manrope_800ExtraBold', fontSize: 14 },
  secondary: {
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  secondaryText: { color: '#0f172a', fontFamily: 'Manrope_700Bold', fontSize: 14 },
  attention: {
    backgroundColor: '#f59e0b',
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
  },
  attentionText: { color: '#fff', fontFamily: 'Manrope_800ExtraBold', fontSize: 14 },
  fieldLabel: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#334155' },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Manrope_500Medium',
    fontSize: 15,
    color: '#0f172a',
  },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#b91c1c' },
});
