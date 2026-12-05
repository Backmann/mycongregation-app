import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SpecialEvent, extractErrorMessage, specialEventsApi } from '../../lib/api';
import { allSteps, CLEANING_ZONES, hasFreq } from '../../lib/cleaning-guide';
import { useGuideImages } from '../../lib/guide-images';
import { formatDateISO } from '../../lib/dates';
import { Dialog } from '../Dialog';

const GREEN = '#047857';
const PREVIEW = ['wc-weekly-1', 'sanitary-yearly-2', 'furniture-yearly-4', 'glass-weekly-3'];

/**
 * The general cleaning's own page knows how to clean (cleaning R-11, R-12,
 * 5 December 2026): the checklist of the general cleaning — the weekly steps
 * and the yearly extras — one tap away, and for whoever keeps the event,
 * «Убрано» with what ran out, from its day on.
 */
export function GeneralCleaningPanel({
  event,
  mayKeep,
}: {
  event: SpecialEvent;
  mayKeep: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const images = useGuideImages();
  const [open, setOpen] = useState(false);
  const [shortage, setShortage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const zones = CLEANING_ZONES.filter((z) => hasFreq(z, 'yearly')).length;
  const steps = allSteps('yearly').length;

  const today = formatDateISO(new Date());
  const first = event.date.slice(0, 10);
  const last = (event.endDate ?? event.date).slice(0, 10);
  const lastPlus = formatDateISO(new Date(new Date(`${last}T00:00:00`).getTime() + 14 * 86400000));
  const inTime = today >= first && today <= lastPlus;

  const mark = useMutation({
    meta: { inlineError: true },
    mutationFn: (input: { done: boolean; shortage?: string | null }) =>
      specialEventsApi.markCleaningDone(event.id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['special-events'] });
      qc.invalidateQueries({ queryKey: ['special-event', event.id] });
      setOpen(false);
      setError(null);
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });

  return (
    <View style={st.wrap}>
      <View style={st.card}>
        <Text style={st.label}>{t('cleaningGuide.eventBlock.title')}</Text>
        <View style={st.previews}>
          {PREVIEW.map((n) => {
            const uri = images.uri(n);
            return uri ? (
              <Image key={n} source={{ uri }} style={st.preview} resizeMode="contain" />
            ) : (
              <View key={n} style={[st.preview, st.previewEmpty]} />
            );
          })}
        </View>
        <Text style={st.text}>{t('cleaningGuide.eventBlock.summary', { zones, steps })}</Text>
        <Pressable
          style={({ pressed }) => [st.primary, pressed && { opacity: 0.85 }]}
          onPress={() => router.push('/cleaning/guide?freq=yearly' as never)}
          accessibilityRole="button"
        >
          <Ionicons name="book-outline" size={16} color="#fff" />
          <Text style={st.primaryText}>{t('cleaningGuide.eventBlock.open')}</Text>
        </Pressable>
      </View>

      {mayKeep ? (
        <View style={st.card}>
          <Text style={st.label}>{t('cleaningGuide.eventBlock.afterTitle')}</Text>
          {event.cleaningDoneAt ? (
            <>
              <View style={st.doneRow}>
                <Ionicons name="checkmark-circle" size={20} color="#16a34a" />
                <Text style={st.doneText}>{t('home.weeklyCleaning.done')}</Text>
              </View>
              {event.cleaningShortage ? (
                <Text style={st.text}>
                  {t('cleaningHall.shortage', { text: event.cleaningShortage })}
                </Text>
              ) : null}
              <Pressable
                style={({ pressed }) => [st.secondary, pressed && { opacity: 0.85 }]}
                onPress={() => mark.mutate({ done: false })}
                accessibilityRole="button"
              >
                <Text style={st.secondaryText}>{t('home.weeklyCleaning.undoDone')}</Text>
              </Pressable>
            </>
          ) : inTime ? (
            <Pressable
              style={({ pressed }) => [st.green, pressed && { opacity: 0.85 }]}
              onPress={() => {
                setShortage('');
                setError(null);
                setOpen(true);
              }}
              accessibilityRole="button"
            >
              <Text style={st.primaryText}>✓ {t('home.weeklyCleaning.markDone')}</Text>
            </Pressable>
          ) : (
            <Text style={st.text}>{t('cleaningGuide.eventBlock.afterHint')}</Text>
          )}
          <Text style={st.note}>{t('cleaningGuide.eventBlock.weeklyCovered')}</Text>
        </View>
      ) : null}

      <Dialog
        visible={open}
        title={t('home.weeklyCleaning.doneTitle')}
        icon="checkmark-circle-outline"
        iconTint="#16a34a"
        iconBg="#f0fdf4"
        cancelLabel={t('common.cancel')}
        confirmLabel={t('home.weeklyCleaning.markDone')}
        pending={mark.isPending}
        onConfirm={() => mark.mutate({ done: true, shortage: shortage.trim() || null })}
        onCancel={() => setOpen(false)}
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
  wrap: { gap: 12 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 16,
    gap: 10,
    borderLeftWidth: 5,
    borderLeftColor: '#10b981',
  },
  label: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 12.5,
    color: '#475569',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  previews: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  preview: { width: 68, height: 68, borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#fff' },
  previewEmpty: { backgroundColor: '#f8fafc' },
  text: { fontFamily: 'Manrope_500Medium', fontSize: 14, lineHeight: 20, color: '#334155' },
  note: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, lineHeight: 18, color: '#64748b' },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: GREEN,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 44,
  },
  green: {
    alignSelf: 'flex-start',
    backgroundColor: '#16a34a',
    borderRadius: 12,
    paddingHorizontal: 16,
    minHeight: 44,
    justifyContent: 'center',
  },
  primaryText: { color: '#fff', fontFamily: 'Manrope_800ExtraBold', fontSize: 14 },
  secondary: {
    alignSelf: 'flex-start',
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
  },
  secondaryText: { color: '#0f172a', fontFamily: 'Manrope_700Bold', fontSize: 14 },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  doneText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 16, color: '#166534' },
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
