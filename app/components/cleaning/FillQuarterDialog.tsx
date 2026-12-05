import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CleaningFillWeek,
  CleaningSlotType,
  ServiceGroup,
  cleaningApi,
  extractErrorMessage,
} from '../../lib/api';
import { formatDayRange } from '../../lib/date-range';
import { addDays, formatDateISO, parseISODate } from '../../lib/dates';
import { Dialog } from '../Dialog';

type Pick = Record<string, string>; // `${week}|${slot}` → group id

/**
 * «Заполнить квартал» (cleaning R-05, 5 December 2026): thirteen weeks by
 * each slot's own turn, shown before anything is written. A week already
 * filled stays as it is; any new one can be changed by a tap — the next
 * group. On the live site no weekly cleaning was assigned after 13 December.
 */
export function FillQuarterDialog({
  visible,
  from,
  groups,
  onClose,
}: {
  visible: boolean;
  /** Monday of the first week. */
  from: string;
  groups: ServiceGroup[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [pick, setPick] = useState<Pick>({});
  const [error, setError] = useState<string | null>(null);

  const preview = useQuery({
    queryKey: ['cleaning', 'fill-preview', from],
    queryFn: () => cleaningApi.fillPreview(from),
    enabled: visible,
    staleTime: 0,
  });

  useEffect(() => {
    if (!visible || !preview.data) return;
    const next: Pick = {};
    for (const w of preview.data) {
      if (w.afterMeeting && !w.afterMeeting.existing && w.afterMeeting.serviceGroupId)
        next[`${w.weekStartDate}|after_meeting`] = w.afterMeeting.serviceGroupId;
      if (!w.thorough.existing && w.thorough.serviceGroupId)
        next[`${w.weekStartDate}|thorough`] = w.thorough.serviceGroupId;
    }
    setPick(next);
    setError(null);
  }, [visible, preview.data]);

  const write = useMutation({
    meta: { inlineError: true },
    mutationFn: () =>
      cleaningApi.fill(
        Object.entries(pick).map(([k, serviceGroupId]) => {
          const [weekStartDate, slotType] = k.split('|');
          return { weekStartDate, slotType: slotType as CleaningSlotType, serviceGroupId };
        }),
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cleaning'] });
      queryClient.invalidateQueries({ queryKey: ['me', 'pending'] });
      onClose();
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });

  const name = (id: string | null) => groups.find((g) => g.id === id)?.name ?? '—';
  const cycle = (key: string) =>
    setPick((cur) => {
      if (!groups.length) return cur;
      const i = groups.findIndex((g) => g.id === cur[key]);
      return { ...cur, [key]: groups[(i + 1) % groups.length].id };
    });

  const cell = (w: CleaningFillWeek, slot: 'after_meeting' | 'thorough') => {
    // The general cleaning covers the week: no weekly one (R-11).
    if (slot === 'thorough' && w.general)
      return <Text style={st.general}>{t('cleaningHall.fill.general')}</Text>;
    const v = slot === 'after_meeting' ? w.afterMeeting : w.thorough;
    if (!v) return <Text style={st.none}>{t('cleaningHall.fill.noMeetings')}</Text>;
    if (v.existing) return <Text style={st.kept}>{name(v.serviceGroupId)}</Text>;
    const key = `${w.weekStartDate}|${slot}`;
    return (
      <Pressable
        onPress={() => cycle(key)}
        style={({ pressed }) => [st.newCell, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityHint={t('cleaningHall.fill.tapHint')}
      >
        <Text style={st.newText}>{name(pick[key] ?? null)}</Text>
      </Pressable>
    );
  };

  const count = Object.keys(pick).length;
  const weeks = preview.data ?? [];
  const last = weeks.length ? weeks[weeks.length - 1].weekStartDate : from;

  return (
    <Dialog
      visible={visible}
      title={t('cleaningHall.fill.title')}
      icon="calendar-outline"
      iconTint="#0284c7"
      iconBg="#e0f2fe"
      cancelLabel={t('common.cancel')}
      confirmLabel={t('cleaningHall.fill.write', { count })}
      confirmDisabled={count === 0}
      pending={write.isPending}
      onConfirm={() => write.mutate()}
      onCancel={onClose}
      scroll
    >
      <Text style={st.hint}>
        {t('cleaningHall.fill.hint', {
          range: formatDayRange(from, formatDateISO(addDays(parseISODate(last), 6)), i18n.language, {
            year: 'never',
          }),
        })}
      </Text>
      {preview.isLoading ? <Text style={st.hint}>{t('common.loading')}</Text> : null}
      {preview.error ? <Text style={st.error}>{extractErrorMessage(preview.error)}</Text> : null}
      {weeks.length ? (
        <View style={st.table}>
          <View style={st.head}>
            <Text style={[st.th, st.colWeek]}>{t('cleaningHall.fill.week')}</Text>
            <Text style={[st.th, st.col]}>{t('cleaningHall.fill.after')}</Text>
            <Text style={[st.th, st.col]}>{t('cleaningHall.fill.weekly')}</Text>
          </View>
          {weeks.map((w) => (
            <View key={w.weekStartDate} style={st.row}>
              <Text style={[st.week, st.colWeek]}>
                {formatDayRange(
                  w.weekStartDate,
                  formatDateISO(addDays(parseISODate(w.weekStartDate), 6)),
                  i18n.language,
                  { year: 'never' },
                )}
              </Text>
              <View style={st.col}>{cell(w, 'after_meeting')}</View>
              <View style={st.col}>{cell(w, 'thorough')}</View>
            </View>
          ))}
        </View>
      ) : null}
      {error ? <Text style={st.error}>{error}</Text> : null}
    </Dialog>
  );
}

const st = StyleSheet.create({
  hint: { fontFamily: 'Manrope_500Medium', fontSize: 13, color: '#475569', lineHeight: 18 },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#b91c1c' },
  table: { gap: 2 },
  head: { flexDirection: 'row', gap: 8, paddingBottom: 4 },
  th: { fontFamily: 'Manrope_800ExtraBold', fontSize: 11, color: '#64748b', textTransform: 'uppercase' },
  row: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: '#eef2f6',
  },
  colWeek: { width: 108 },
  col: { flex: 1, minWidth: 0 },
  week: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#0f172a' },
  kept: { fontFamily: 'Manrope_500Medium', fontSize: 13, color: '#94a3b8' },
  none: { fontFamily: 'Manrope_500Medium', fontSize: 12, color: '#94a3b8' },
  general: { fontFamily: 'Manrope_700Bold', fontSize: 12.5, color: '#047857' },
  newCell: {
    alignSelf: 'flex-start',
    backgroundColor: '#e0f2fe',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  newText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#0369a1' },
});
