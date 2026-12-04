import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { extractErrorMessage, territoriesApi, type TerritoryAssignmentRow } from '../../lib/api';
import { BRAND, INK, LINE } from '../reports/ReportBits';

/**
 * What the territory servant does with a territory someone holds — the same
 * four buttons on the desk and on the territory's card (4 December 2026,
 * after the audit): «Обработан» and «Вернуть» at once with today's day,
 * «Продлить», «Передать другому…»; under them «Обработан или вернули в
 * другой день…» and «Исправить дату выдачи или запись». A long press on the
 * first two opens the same sheet as the first link.
 */
export function HeldActions({
  busy,
  onWorked,
  onBack,
  onExtend,
  onTransfer,
  onOtherDay,
  onFix,
}: {
  busy: boolean;
  onWorked: () => void;
  onBack: () => void;
  onExtend: () => void;
  onTransfer: () => void;
  /** The end on another day, or how it was worked: the sheet, preset. */
  onOtherDay: (kind: 'completed' | 'returned') => void;
  onFix: () => void;
}) {
  const { t } = useTranslation();
  const btn = (label: string, onPress: () => void, primary = false, onLongPress?: () => void, hint?: string) => (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={busy}
      style={({ pressed }) => [s.act, primary && s.actPrimary, (pressed || busy) && { opacity: 0.75 }]}
      accessibilityRole="button"
      accessibilityHint={hint}
    >
      <Text style={[s.actText, primary && { color: '#fff' }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
  return (
    <View style={s.wrap}>
      <View style={s.row}>
        {btn(
          t('territories.held.worked'),
          onWorked,
          true,
          () => onOtherDay('completed'),
          t('territories.held.workedHint'),
        )}
        {btn(t('territories.held.back'), onBack, false, () => onOtherDay('returned'), t('territories.held.backHint'))}
      </View>
      <View style={s.row}>
        {btn(t('territories.held.extend'), onExtend)}
        {btn(t('territories.held.transfer'), onTransfer)}
      </View>
      <Pressable
        onPress={() => onOtherDay('completed')}
        disabled={busy}
        hitSlop={6}
        style={({ pressed }) => [s.link, pressed && { opacity: 0.6 }]}
        accessibilityRole="button"
      >
        <Ionicons name="calendar-outline" size={15} color={BRAND} />
        <Text style={s.linkText}>{t('territories.held.otherDay')}</Text>
      </Pressable>
      <Pressable
        onPress={onFix}
        disabled={busy}
        hitSlop={6}
        style={({ pressed }) => [s.link, pressed && { opacity: 0.6 }]}
        accessibilityRole="button"
      >
        <Ionicons name="create-outline" size={15} color={BRAND} />
        <Text style={s.linkText}>{t('territories.held.fix')}</Text>
      </Pressable>
    </View>
  );
}

const UNDO_MS = 10000;

export interface Ended {
  row: TerritoryAssignmentRow;
  number: string;
  kind: 'completed' | 'returned';
  /** A decided re-cutting waits for it: not kept for working again. */
  awaitsRecut: boolean;
  /** He may be given it again (not someone who left, not «paused»). */
  mayKeep: boolean;
}

/** The line ended by a tap, and what the sheet after it may offer. */
export interface EndTarget {
  assignmentId: string;
  number: string;
  awaitsRecut?: boolean;
  mayKeep?: boolean;
}

/**
 * «Обработан» and «Вернуть» at once, today, with a strip for ten seconds:
 * «Изменить» (the day, how, keep it for working again) and «Отменить».
 * `onChange` opens the sheet for the line just ended.
 */
export function useEndNow(onChange: (e: Ended) => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [ended, setEnded] = useState<Ended | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const refresh = () => qc.invalidateQueries({ queryKey: ['territories'] });
  const show = (e: Ended) => {
    if (timer.current) clearTimeout(timer.current);
    setEnded(e);
    timer.current = setTimeout(() => setEnded(null), UNDO_MS);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setEnded(null);
  };
  const end = useMutation({
    mutationFn: async (v: EndTarget & { kind: 'completed' | 'returned' }): Promise<Ended> => ({
      row:
        v.kind === 'completed'
          ? await territoriesApi.complete(v.assignmentId, {})
          : await territoriesApi.giveBack(v.assignmentId, {}),
      number: v.number,
      kind: v.kind,
      awaitsRecut: !!v.awaitsRecut,
      mayKeep: v.mayKeep !== false,
    }),
    onSuccess: async (e) => {
      setError(null);
      show(e);
      await refresh();
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });
  // The server's own undo: the walk marks and the meetings come back too.
  const reopen = useMutation({
    mutationFn: (assignmentId: string) => territoriesApi.unend(assignmentId),
    onSuccess: async () => {
      hide();
      await refresh();
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });
  const toast = ended ? (
    <View style={s.toast} accessibilityLiveRegion="polite">
      <Text style={s.toastText}>
        {t(ended.kind === 'completed' ? 'territories.held.workedToast' : 'territories.held.backToast', {
          number: ended.number,
        })}
      </Text>
      <Pressable
        onPress={() => {
          hide();
          onChange(ended);
        }}
        disabled={reopen.isPending}
        hitSlop={10}
        accessibilityRole="button"
      >
        <Text style={s.toastAct}>{t('territories.held.change')}</Text>
      </Pressable>
      <Pressable
        onPress={() => reopen.mutate(ended.row.id)}
        disabled={reopen.isPending}
        hitSlop={10}
        accessibilityRole="button"
      >
        <Text style={s.toastAct}>{t('territories.held.undo')}</Text>
      </Pressable>
    </View>
  ) : null;
  return {
    worked: (target: EndTarget) => end.mutate({ ...target, kind: 'completed' }),
    back: (target: EndTarget) => end.mutate({ ...target, kind: 'returned' }),
    busy: end.isPending || reopen.isPending,
    error,
    clearError: () => setError(null),
    toast,
  };
}

const s = StyleSheet.create({
  wrap: { marginTop: 12, gap: 7 },
  row: { flexDirection: 'row', gap: 7 },
  act: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: LINE,
    backgroundColor: '#fff',
  },
  actPrimary: { backgroundColor: BRAND, borderColor: BRAND },
  actText: { fontFamily: 'Manrope_700Bold', fontSize: 13.5, color: INK },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5, alignSelf: 'flex-start' },
  linkText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: BRAND, flexShrink: 1 },
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 24,
    maxWidth: 608,
    alignSelf: 'center',
    backgroundColor: INK,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    shadowColor: '#0f172a',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  toastText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#fff' },
  toastAct: { fontFamily: 'Manrope_800ExtraBold', fontSize: 14, color: '#67e8f9' },
});
