import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cleaningApi, extractErrorMessage } from '../../lib/api';
import { formatDateISO } from '../../lib/dates';
import { ariaPressed } from '../../lib/aria';
import { Dialog } from '../Dialog';
import { TimeField } from '../TimeField';

/**
 * The day of the weekly cleaning — ONE window for every place it is chosen
 * from: the week's editor in «Уборка» and the card on Home (cleaning R-01,
 * R-03, 5 December 2026). Saving tells the whole group at once, so the
 * window says so before it is pressed.
 */
export function PlanDayDialog({
  visible,
  weekStart,
  plannedAt,
  onClose,
}: {
  visible: boolean;
  /** Monday of the week, YYYY-MM-DD. */
  weekStart: string;
  plannedAt: string | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [day, setDay] = useState('');
  const [time, setTime] = useState('18:00');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    if (plannedAt) {
      const d = new Date(plannedAt);
      setDay(formatDateISO(d));
      setTime(
        `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      );
    } else {
      setDay('');
      setTime('18:00');
    }
    setError(null);
  }, [visible, plannedAt]);

  const save = useMutation({
    // Shown in place by this window — keep it out of the error strip.
    meta: { inlineError: true },
    mutationFn: (iso: string | null) =>
      cleaningApi.planThorough({ weekStartDate: weekStart, plannedAt: iso }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cleaning'] });
      queryClient.invalidateQueries({ queryKey: ['congregation-summary'] });
      queryClient.invalidateQueries({ queryKey: ['me', 'pending'] });
      onClose();
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });

  const today = formatDateISO(new Date());
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${weekStart}T00:00:00`);
    d.setDate(d.getDate() + i);
    return d;
  });

  return (
    <Dialog
      visible={visible}
      title={t('cleaning.plan.title')}
      icon="time-outline"
      iconTint="#0284c7"
      iconBg="#e0f2fe"
      cancelLabel={t('common.cancel')}
      confirmLabel={t('common.save')}
      confirmDisabled={!day || !time}
      pending={save.isPending}
      extraLabel={plannedAt ? t('cleaning.plan.clear') : undefined}
      onExtra={plannedAt ? () => save.mutate(null) : undefined}
      onConfirm={() => save.mutate(new Date(`${day}T${time}:00`).toISOString())}
      onCancel={onClose}
    >
      <View style={styles.dayRow}>
        {days.map((d) => {
          const iso = formatDateISO(d);
          const active = iso === day;
          // A day already gone is not a day to plan for.
          const past = iso < today;
          return (
            <Pressable
              key={iso}
              disabled={past}
              style={[styles.dayChip, active && styles.dayChipActive, past && styles.dayChipPast]}
              onPress={() => setDay(iso)}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled: past }}
              {...ariaPressed(active)}
            >
              <Text style={[styles.dayChipText, active && styles.dayChipTextActive]}>
                {d.toLocaleDateString(i18n.language, { weekday: 'short' })}
              </Text>
              <Text style={[styles.dayChipNum, active && styles.dayChipTextActive]}>
                {d.getDate()}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <TimeField value={time} onChange={setTime} />
      <Text style={styles.hint}>{t('cleaning.plan.groupIsTold')}</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  dayRow: { flexDirection: 'row', gap: 5, flexWrap: 'wrap' },
  dayChip: {
    minWidth: 44,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#fff',
    alignItems: 'center',
  },
  dayChipActive: { backgroundColor: '#0369a1', borderColor: '#0369a1' },
  dayChipPast: { opacity: 0.35 },
  dayChipText: {
    fontSize: 11,
    fontFamily: 'Manrope_600SemiBold',
    color: '#64748b',
    textTransform: 'capitalize',
  },
  dayChipNum: { fontSize: 13.5, fontFamily: 'Manrope_800ExtraBold', color: '#0f172a' },
  dayChipTextActive: { color: '#fff' },
  hint: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: '#0369a1' },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#b91c1c' },
});
