import { ReactNode, useState } from 'react';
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

/** What most often runs out — one tap each; the rest is typed (R-14). */
const SUPPLIES = ['gloves', 'detergent', 'glass', 'bags', 'cloths'] as const;

/** «отметил Андрей Ветров, пт 18:10» — or «отметил координатор». */
function doneByLine(
  by: { name: string | null; leader: boolean } | null | undefined,
  at: string,
  t: (k: string, o?: Record<string, unknown>) => string,
  lang: string,
): string {
  const d = new Date(at);
  const when = `${d.toLocaleDateString(lang, { weekday: 'short' })} ${d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', hour12: false })}`;
  return by?.name
    ? t('home.weeklyCleaning.doneByName', { name: by.name, when })
    : t('home.weeklyCleaning.doneAt', { when });
}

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
 *
 * Once, not twice (cleaning R-14, 10 December 2026): when the cleaning IS
 * the nearest thing, this card is «Ваше ближайшее» itself — Home passes the
 * calendar line in, and the ordinary card only as a fallback. «Убрано» is
 * the overseer's and his assistant's (the coordinator's too); the rest of
 * the group sees who marked it.
 */
export function WeeklyCleaningCard({
  withLabel,
  onWindows,
  calendarLine,
  fallback,
  standsForWeek,
}: {
  /** Says «Ваше ближайшее» itself when the card above it is not there. */
  withLabel: boolean;
  onWindows: (w: number[]) => void;
  /** «В вашем календаре» — when this card stands for «Ваше ближайшее». */
  calendarLine?: ReactNode;
  /** What to show if the summary has no weekly cleaning after all. */
  fallback?: ReactNode;
  /**
   * The week «Ваше ближайшее» is about, when this card stands for it: a
   * different week here (this week's, done; the nearest is next week's)
   * draws the ordinary card first, then this one as before.
   */
  standsForWeek?: string | null;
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
  const [picked, setPicked] = useState<string[]>([]);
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

  if (!weekly) return fallback ? <>{fallback}</> : null;
  if (fallback && standsForWeek && standsForWeek !== weekly.weekStart) {
    return (
      <>
        {fallback}
        <WeeklyCleaningCard withLabel={false} onWindows={onWindows} />
      </>
    );
  }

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
                onPress={() => router.push(`/special-events/${g.eventId}`)}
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
            <View style={st.doneBox}>
              <View style={st.doneIcon}>
                <Ionicons name="checkmark" size={20} color="#fff" />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={st.doneText}>{t('home.weeklyCleaning.doneThanks')}</Text>
                <Text style={st.doneSub}>
                  {doneByLine(weekly.doneBy, weekly.doneAt, t, lang)}
                </Text>
                {weekly.shortage ? (
                  <Text style={st.doneSub}>
                    {t('home.weeklyCleaning.shortageSaid', { text: weekly.shortage })}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : (
            <Text style={st.main}>{when ? upper(when) : t('home.weeklyCleaning.noDay')}</Text>
          )}
          {weekly.doneAt ? null : (
          <Text style={st.sub}>
            {t('home.weeklyCleaning.week', { range: weekRange(weekly.weekStart, lang) })}
            {!planned && !weekly.doneAt && !weekly.canPick
              ? ` · ${t('home.weeklyCleaning.askLeader')}`
              : ''}
          </Text>
          )}
          {!weekly.doneAt && calendarLine ? calendarLine : null}
          {weekly.windows.length && !weekly.doneAt ? (
            <Pressable onPress={() => onWindows(weekly.windows)} hitSlop={8} accessibilityRole="button">
              <Text style={st.link}>
                {t('home.cleaning.windows', { list: weekly.windows.join(', ') })} ·{' '}
                {t('home.next.onPlan')} ›
              </Text>
            </Pressable>
          ) : null}
          <View style={st.actions}>
            {weekly.doneAt ? null : (
            <Pressable
              style={({ pressed }) => [st.primary, pressed && { opacity: 0.85 }]}
              onPress={() => router.push('/cleaning/guide?freq=weekly')}
              accessibilityRole="button"
            >
              <Ionicons name="book-outline" size={16} color="#fff" />
              <Text style={st.primaryText}>{t('home.weeklyCleaning.how')}</Text>
            </Pressable>
            )}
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
            {weekly.canPick && begun && !weekly.doneAt ? (
              <Pressable
                style={({ pressed }) => [st.doneBtn, pressed && { opacity: 0.85 }]}
                onPress={() => {
                  setShortage('');
                  setPicked([]);
                  setError(null);
                  setDoneOpen(true);
                }}
                accessibilityRole="button"
              >
                <Ionicons name="checkmark" size={18} color="#fff" />
                <Text style={st.doneBtnText}>{t('home.weeklyCleaning.markDone')}</Text>
              </Pressable>
            ) : null}
            {weekly.canPick && weekly.doneAt ? (
              <Pressable
                style={({ pressed }) => [st.secondary, pressed && { opacity: 0.85 }]}
                onPress={() => done.mutate({ done: false })}
                accessibilityRole="button"
              >
                <Text style={st.secondaryText}>{t('home.weeklyCleaning.undoDone')}</Text>
              </Pressable>
            ) : null}
          </View>
          {!weekly.canPick && !weekly.doneAt ? (
            <View style={st.whoMarks}>
              <Ionicons name="time-outline" size={16} color="#64748b" />
              <Text style={st.whoMarksText}>{t('home.weeklyCleaning.leadersMark')}</Text>
            </View>
          ) : null}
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
        onConfirm={() => {
          const said = [
            ...picked.map((k) => t(`home.weeklyCleaning.supply.${k}`)),
            shortage.trim(),
          ].filter(Boolean);
          done.mutate({ done: true, shortage: said.length ? said.join(', ') : null });
        }}
        onCancel={() => setDoneOpen(false)}
      >
        <Text style={st.fieldLabel}>{t('home.weeklyCleaning.shortageLabel')}</Text>
        <View style={st.chips}>
          {SUPPLIES.map((k) => {
            const on = picked.includes(k);
            return (
              <Pressable
                key={k}
                onPress={() =>
                  setPicked(on ? picked.filter((x) => x !== k) : [...picked, k])
                }
                style={[st.chip, on && st.chipOn]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                aria-checked={on}
              >
                <Text style={[st.chipText, on && st.chipTextOn]}>
                  {t(`home.weeklyCleaning.supply.${k}`)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={st.hint}>{t('home.weeklyCleaning.otherLabel')}</Text>
        <TextInput
          value={shortage}
          onChangeText={setShortage}
          placeholder={t('home.weeklyCleaning.shortagePlaceholder')}
          placeholderTextColor="#94a3b8"
          maxLength={300}
          style={st.input}
          accessibilityLabel={t('home.weeklyCleaning.shortageLabel')}
        />
        <Text style={st.hint}>{t('home.weeklyCleaning.shortageWho')}</Text>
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
  doneBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: '#f0fdfa',
    borderWidth: 1,
    borderColor: '#99f6e4',
    borderRadius: 14,
    padding: 12,
  },
  doneIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#0f766e',
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: { fontSize: 16, fontFamily: 'Manrope_800ExtraBold', color: '#134e4a' },
  doneSub: { fontSize: 13, lineHeight: 18, fontFamily: 'Manrope_400Regular', color: '#115e59' },
  doneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0f766e',
    borderRadius: 12,
    paddingHorizontal: 16,
    minHeight: 44,
  },
  doneBtnText: { color: '#fff', fontFamily: 'Manrope_800ExtraBold', fontSize: 14 },
  whoMarks: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 10,
    marginTop: 4,
  },
  whoMarksText: { flex: 1, fontSize: 13, lineHeight: 18, fontFamily: 'Manrope_400Regular', color: '#334155' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  chipOn: { borderWidth: 2, borderColor: '#0f766e', backgroundColor: '#f0fdfa' },
  chipText: { fontFamily: 'Manrope_500Medium', fontSize: 14, color: '#0f172a' },
  chipTextOn: { fontFamily: 'Manrope_700Bold', color: '#0f766e' },
  hint: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, lineHeight: 17, color: '#64748b' },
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
