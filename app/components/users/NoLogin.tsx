import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import i18n from '../../lib/i18n';
import { extractErrorMessage, usersApi } from '../../lib/api';
import type {
  NotNeededReason,
  WithoutLoginReport,
  WithoutLoginRow,
} from '../../lib/api';
import { avatarColor } from '../../lib/users-screen';
import { Sheet } from '../Sheet';
import { Avatar } from './Avatar';

const REASONS: NotNeededReason[] = ['no_device', 'child', 'declined'];

const day = (iso: string, year = false) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(i18n.language, {
    day: 'numeric',
    month: 'short',
    ...(year ? { year: 'numeric' } : {}),
  });

/**
 * «Без входа» (R-25): cards with no sign-in, a part coming first. «Дать
 * доступ» opens the card, where access is given — one form for it, not two.
 * «Вход не нужен» takes a card out of the count for a year, with a reason
 * from a list; the marked ones are a section of their own, with «Снять».
 */
export function NoLogin({ report }: { report: WithoutLoginReport }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [markFor, setMarkFor] = useState<WithoutLoginRow | null>(null);
  const [reason, setReason] = useState<NotNeededReason>('no_device');
  const done = () => qc.invalidateQueries({ queryKey: ['users', 'without-login'] });
  const mark = useMutation({
    meta: { inlineError: true },
    mutationFn: () => usersApi.markNotNeeded(markFor!.publisherId, reason),
    onSuccess: () => {
      setMarkFor(null);
      done();
    },
  });
  const clear = useMutation({
    meta: { inlineError: true },
    mutationFn: (id: string) => usersApi.clearNotNeeded(id),
    onSuccess: done,
  });

  const standing = (r: WithoutLoginRow) => !!r.notNeeded && !r.notNeeded.expired;
  const open = report.rows.filter((r) => !standing(r));
  const marked = report.rows.filter(standing);

  return (
    <View style={{ gap: 12 }}>
      <Text style={s.intro}>{t('admin.users.noLogin.intro', { count: report.count })}</Text>

      {open.length === 0 ? (
        <View style={s.empty}>
          <Ionicons name="checkmark-circle" size={24} color="#16a34a" />
          <Text style={s.emptyTitle}>{t('admin.users.noLogin.none')}</Text>
        </View>
      ) : (
        <View style={s.card}>
          {open.map((r, i) => (
            <View key={r.publisherId} style={[s.row, i > 0 && s.line]}>
              <View style={s.who}>
                <Avatar name={r.displayName} color={avatarColor(r.publisherId)} />
                <View style={{ flex: 1 }}>
                  <Text style={s.name} numberOfLines={1}>
                    {r.displayName}
                  </Text>
                  <Text
                    style={[s.sub, (r.nextPartWeek || r.notNeeded?.expired) && s.subWarn]}
                  >
                    {[
                      r.notNeeded?.expired ? t('admin.users.noLogin.lookAgain') : null,
                      r.nextPartWeek
                        ? t('admin.users.noLogin.partWeek', { date: day(r.nextPartWeek) })
                        : null,
                      r.groupName,
                    ]
                      .filter(Boolean)
                      .join(' · ') || t(`publishers.appointment.${r.appointment}`)}
                  </Text>
                </View>
              </View>
              <View style={s.buttons}>
                <Pressable
                  style={({ pressed }) => [s.give, pressed && { opacity: 0.9 }]}
                  onPress={() => router.push(`/publishers/${r.publisherId}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('admin.users.noLogin.give')}: ${r.displayName}`}
                >
                  <Text style={s.giveText}>{t('admin.users.noLogin.give')}</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [s.second, pressed && { opacity: 0.8 }]}
                  onPress={() => {
                    mark.reset();
                    setReason(r.notNeeded?.reason ?? 'no_device');
                    setMarkFor(r);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('admin.users.noLogin.notNeeded')}: ${r.displayName}`}
                >
                  <Text style={s.secondText}>{t('admin.users.noLogin.notNeeded')}</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
      )}

      {marked.length > 0 ? (
        <>
          <Text style={s.section}>
            {t('admin.users.noLogin.markedTitle', { count: marked.length })}
          </Text>
          <View style={s.card}>
            {marked.map((r, i) => (
              <View key={r.publisherId} style={[s.markedRow, i > 0 && s.line]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.nameLight} numberOfLines={1}>
                    {r.displayName}
                  </Text>
                  <Text style={s.sub}>
                    {t(`admin.users.noLogin.reason.${r.notNeeded!.reason}`)} ·{' '}
                    {t('admin.users.noLogin.until', { date: day(r.notNeeded!.until, true) })}
                  </Text>
                </View>
                <Pressable
                  style={({ pressed }) => [s.remove, pressed && { opacity: 0.8 }]}
                  onPress={() => clear.mutate(r.publisherId)}
                  disabled={clear.isPending}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('admin.users.noLogin.remove')}: ${r.displayName}`}
                >
                  {clear.isPending && clear.variables === r.publisherId ? (
                    <ActivityIndicator />
                  ) : (
                    <Text style={s.secondText}>{t('admin.users.noLogin.remove')}</Text>
                  )}
                </Pressable>
              </View>
            ))}
          </View>
          {clear.isError ? <Text style={s.error}>{extractErrorMessage(clear.error)}</Text> : null}
        </>
      ) : null}

      <Sheet
        visible={!!markFor}
        onClose={() => setMarkFor(null)}
        variant="bottom"
        title={t('admin.users.noLogin.sheetTitle')}
        subtitle={markFor?.displayName}
        closeLabel={t('common.cancel')}
      >
        <View style={s.sheet}>
          <Text style={s.sheetBody}>{t('admin.users.noLogin.sheetBody')}</Text>
          <Text style={s.why}>{t('admin.users.noLogin.why')}</Text>
          <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
            {REASONS.map((r) => (
              <Pressable
                key={r}
                onPress={() => setReason(r)}
                style={[s.radio, reason === r && s.radioOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: reason === r }}
                aria-checked={reason === r}
              >
                <Ionicons
                  name={reason === r ? 'radio-button-on' : 'radio-button-off'}
                  size={22}
                  color={reason === r ? '#0e7490' : '#94a3b8'}
                />
                <Text style={[s.radioText, reason === r && s.radioTextOn]}>
                  {t(`admin.users.noLogin.reason.${r}`)}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={s.fine}>{t('admin.users.noLogin.onlyList')}</Text>
          {mark.isError ? <Text style={s.error}>{extractErrorMessage(mark.error)}</Text> : null}
          <Pressable
            style={({ pressed }) => [s.confirm, (pressed || mark.isPending) && { opacity: 0.85 }]}
            onPress={() => mark.mutate()}
            disabled={mark.isPending}
            accessibilityRole="button"
          >
            {mark.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={s.confirmText}>{t('admin.users.noLogin.confirm')}</Text>
            )}
          </Pressable>
        </View>
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  intro: { fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#475569' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  row: { padding: 14, gap: 10 },
  line: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0f172a' },
  nameLight: { fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#0f172a' },
  sub: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b' },
  subWarn: { color: '#b45309', fontFamily: 'Manrope_600SemiBold' },
  buttons: { flexDirection: 'row', gap: 8 },
  give: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#0e7490',
    alignItems: 'center',
    justifyContent: 'center',
  },
  giveText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#fff' },
  second: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  secondText: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#0f172a' },
  section: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 12,
    letterSpacing: 0.5,
    color: '#64748b',
    textTransform: 'uppercase',
    marginTop: 4,
  },
  markedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  remove: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: { alignItems: 'center', gap: 6, padding: 20, backgroundColor: '#fff', borderRadius: 16 },
  emptyTitle: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0f172a' },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#b91c1c' },
  sheet: { gap: 12, padding: 16 },
  sheetBody: { fontFamily: 'Manrope_400Regular', fontSize: 14, lineHeight: 20, color: '#475569' },
  why: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#0f172a' },
  radio: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 50,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#fff',
  },
  radioOn: { borderWidth: 2, borderColor: '#0e7490', backgroundColor: '#ecfeff' },
  radioText: { fontFamily: 'Manrope_400Regular', fontSize: 15, color: '#0f172a' },
  radioTextOn: { fontFamily: 'Manrope_600SemiBold' },
  fine: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b' },
  confirm: {
    minHeight: 52,
    borderRadius: 14,
    backgroundColor: '#0e7490',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmText: { fontFamily: 'Manrope_700Bold', fontSize: 16, color: '#fff' },
});
