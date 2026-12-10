import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import i18n from '../../lib/i18n';
import {
  extractErrorMessage,
  journalApi,
  publishersApi,
  usersApi,
} from '../../lib/api';
import type {
  JournalEntry,
  NotificationReachRow,
  PublicUser,
  SignInCodeMade,
} from '../../lib/api';
import { PublisherAccessContent } from '../PublisherAccessContent';
import { QrCode } from '../QrCode';
import { codePageLink } from '../../lib/sign-in-code';
import { avatarColor, bellState, initials, noEmail } from '../../lib/users-screen';
import { Avatar } from './Avatar';
import { useMayOpen } from '../../lib/useMayOpen';

/**
 * One person's sign-in, as the users screen opens it (R-25, 10 December
 * 2026): who he is, the way to help him in, why notifications do not reach
 * him, what happened to his sign-in lately — and then the access form of his
 * card itself. That form is the ONE implementation of every access action:
 * the card and this sheet are two doors to it, not two copies.
 */
export function UserDetail({
  user,
  reach,
  roleLabel,
  seenText,
  isSelf,
  onLink,
  onSetPassword,
}: {
  user: PublicUser;
  /** An account with no card: tied to one here (orphans, 1 August 2026). */
  onLink: () => void;
  onSetPassword: () => void;
  reach: NotificationReachRow | undefined;
  roleLabel: string;
  seenText: string;
  isSelf: boolean;
}) {
  const { t } = useTranslation();
  const mayOpen = useMayOpen();
  const name = user.publisherName ?? user.loginName ?? user.email ?? '—';

  const card = useQuery({
    queryKey: ['publisher', user.publisherId],
    queryFn: () => publishersApi.getById(user.publisherId!),
    enabled: !!user.publisherId,
  });
  const history = useQuery({
    queryKey: ['users', user.id, 'history'],
    queryFn: () =>
      journalApi.list({ personId: user.id, entityType: 'user', limit: 5 }),
  });

  const bell = bellState(reach);
  const canHelp = user.isActive && !!user.publisherId && !isSelf;

  return (
    <View style={s.wrap}>
      <View style={s.head}>
        <Avatar name={name} color={avatarColor(user.id)} size={52} />
        <View style={{ flex: 1 }}>
          <Text style={s.name} numberOfLines={2}>
            {name}
          </Text>
          <Text style={s.sub}>
            {[user.loginName, roleLabel, seenText].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>

      {canHelp ? <HelpSignIn user={user} /> : null}

      {user.isActive && user.role !== 'stage' && noEmail(user) ? (
        <View style={s.warn}>
          <Ionicons name="mail-unread-outline" size={18} color="#9a3412" />
          <Text style={s.warnText}>{t('admin.users.detail.noEmail')}</Text>
        </View>
      ) : null}

      {bell && bell !== 'ok' && reach?.reason ? (
        <View style={s.section}>
          <Text style={s.label}>{t('admin.users.detail.notifications')}</Text>
          <View style={s.warn}>
            <Ionicons name="notifications-off-outline" size={18} color="#9a3412" />
            <Text style={s.warnText}>
              <Text style={s.bold}>{t('admin.users.detail.notArriving')} </Text>
              {t(`notifyDevice.reach.reasons.${reach.reason}`)}
              {reach.reason === 'not_installed'
                ? ` ${t('admin.users.detail.homeScreenHint')}`
                : ''}
            </Text>
          </View>
          {mayOpen('/profile/notification-reach') ? (
            <Pressable
              onPress={() => router.push('/profile/notification-reach')}
              hitSlop={6}
              accessibilityRole="link"
            >
              <Text style={s.link}>{t('admin.users.detail.whoGets')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={s.section}>
        <Text style={s.label}>{t('admin.users.detail.history')}</Text>
        {history.isLoading ? (
          <ActivityIndicator style={{ alignSelf: 'flex-start' }} />
        ) : (history.data?.items.length ?? 0) === 0 ? (
          <Text style={s.muted}>{t('admin.users.detail.historyNone')}</Text>
        ) : (
          history.data!.items.map((e) => (
            <Text key={e.id} style={s.historyLine}>
              {historyLine(e, history.data!.names ?? {}, t)}
            </Text>
          ))
        )}
        {mayOpen('/publishers/journal') ? (
          <Pressable
            onPress={() =>
              router.push({
                pathname: '/publishers/journal',
                params: { person: user.id, personName: name },
              })
            }
            hitSlop={6}
            accessibilityRole="link"
          >
            <Text style={s.link}>{t('admin.users.detail.historyAll')}</Text>
          </Pressable>
        ) : null}
      </View>

      {user.publisherId ? (
        <View style={s.section}>
          <Text style={s.label}>{t('admin.users.detail.access')}</Text>
          {card.data ? (
            <PublisherAccessContent publisher={card.data} />
          ) : card.isError ? (
            <Text style={s.error}>{extractErrorMessage(card.error)}</Text>
          ) : (
            <ActivityIndicator style={{ alignSelf: 'flex-start' }} />
          )}
        </View>
      ) : user.role !== 'stage' ? (
        <View style={s.section}>
          <Text style={s.label}>{t('admin.users.detail.access')}</Text>
          <View style={s.warn}>
            <Ionicons name="link-outline" size={18} color="#9a3412" />
            <Text style={s.warnText}>{t('admin.users.orphans.badge')}</Text>
          </View>
          <Pressable style={s.outline} onPress={onLink} accessibilityRole="button">
            <Text style={s.outlineText}>{t('admin.users.orphans.fix')}</Text>
          </Pressable>
          <Pressable style={s.outline} onPress={onSetPassword} accessibilityRole="button">
            <Text style={s.outlineText}>{t('admin.users.noPassword.sheetTitle')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** One line of the sign-in's history, in the words of what happened. */
function historyLine(
  e: JournalEntry,
  names: Record<string, string>,
  t: (k: string, o?: Record<string, unknown>) => string,
): string {
  const day = new Date(e.occurredAt).toLocaleDateString(i18n.language, {
    day: 'numeric',
    month: 'short',
  });
  const d = (e.detail ?? {}) as Record<string, unknown>;
  const f = new Set(e.changedFields);
  const what =
    e.action === 'CREATE'
      ? t('admin.users.history.created')
      : 'signInCode' in d
        ? t('admin.users.history.signInCode')
        : 'signedOutEverywhere' in d
          ? t('admin.users.history.signedOutEverywhere')
          : 'signedOutThere' in d
            ? t('admin.users.history.signedOutThere')
            : f.has('loginName')
              ? t('admin.users.history.loginName')
              : f.has('passwordHash') || f.has('password')
                ? t('admin.users.history.password')
                : f.has('isActive')
                  ? t('admin.users.history.isActive')
                  : f.has('role')
                    ? t('admin.users.history.role')
                    : t('admin.users.history.other');
  const who = e.actor
    ? (names[e.actor.id] ?? e.actor.name ?? null)
    : null;
  return who ? `${day} · ${what} — ${who}` : `${day} · ${what}`;
}

/**
 * «Помочь войти» (R-25): first the question only the person can answer —
 * is a device he is already signed in on with him? Yes: the code is made
 * there, and nothing is issued here. No: a code from the administrator,
 * thirty minutes, once, the password untouched (R-14).
 */
function HelpSignIn({ user }: { user: PublicUser }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const [made, setMade] = useState<SignInCodeMade | null>(null);
  const code = useMutation({
    meta: { inlineError: true },
    mutationFn: () => usersApi.signInCodeFor(user.id),
    onSuccess: setMade,
  });

  if (!open) {
    return (
      <Pressable
        style={({ pressed }) => [s.primary, pressed && { opacity: 0.9 }]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
      >
        <Ionicons name="log-in-outline" size={20} color="#fff" />
        <Text style={s.primaryText}>{t('admin.users.detail.help')}</Text>
      </Pressable>
    );
  }
  const until = made
    ? new Date(made.expiresAt).toLocaleTimeString(i18n.language, {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '';
  return (
    <View style={s.helpBox}>
      <Text style={s.helpQ}>{t('admin.users.detail.helpAsk')}</Text>
      <Text style={s.muted}>{t('admin.users.detail.helpAskHint')}</Text>
      <View style={s.yesNo}>
        {(['yes', 'no'] as const).map((a) => (
          <Pressable
            key={a}
            onPress={() => setAnswer(a)}
            style={[s.choice, answer === a && s.choiceOn]}
            accessibilityRole="radio"
            accessibilityState={{ checked: answer === a }}
            aria-checked={answer === a}
          >
            <Text style={[s.choiceText, answer === a && s.choiceTextOn]}>
              {t(`admin.users.detail.${a}`)}
            </Text>
          </Pressable>
        ))}
      </View>
      {answer === 'yes' ? (
        <Text style={s.tip}>{t('admin.users.detail.helpYes')}</Text>
      ) : null}
      {answer === 'no' && !made ? (
        <>
          <Pressable
            style={[s.primary, code.isPending && { opacity: 0.6 }]}
            onPress={() => code.mutate()}
            disabled={code.isPending}
            accessibilityRole="button"
          >
            {code.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={s.primaryText}>{t('signInCode.adminButton')}</Text>
            )}
          </Pressable>
          {code.isError ? (
            <Text style={s.error}>{extractErrorMessage(code.error)}</Text>
          ) : null}
        </>
      ) : null}
      {answer === 'no' && made ? (
        <View style={s.codeCard}>
          <Text style={s.muted}>{t('signInCode.adminUntil', { time: until })}</Text>
          <Text style={s.code} selectable>
            {made.code}
          </Text>
          <QrCode value={codePageLink(made.code)} size={172} />
          <Text style={s.codeHow}>{t('signInCode.adminHow')}</Text>
          {user.loginName ? (
            <Text style={s.muted}>
              {t('admin.users.detail.loginNameIs')}{' '}
              <Text style={s.bold}>{user.loginName}</Text>
            </Text>
          ) : null}
        </View>
      ) : null}
      {answer ? (
        <Text style={s.tip}>
          <Text style={s.bold}>{t('admin.users.detail.afterTitle')} </Text>
          {t('admin.users.detail.afterHome')}
          {noEmail(user) ? ` ${t('admin.users.detail.afterEmail')}` : ''}
        </Text>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 16 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontFamily: 'Manrope_800ExtraBold', fontSize: 21, color: '#0f172a' },
  sub: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#64748b' },
  primary: {
    minHeight: 52,
    borderRadius: 14,
    backgroundColor: '#0e7490',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
    shadowColor: '#0e7490',
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  primaryText: { fontFamily: 'Manrope_700Bold', fontSize: 16, color: '#fff' },
  warn: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#fff7ed',
    borderWidth: 1,
    borderColor: '#fed7aa',
    borderRadius: 12,
    padding: 12,
  },
  warnText: {
    flex: 1,
    fontFamily: 'Manrope_400Regular',
    fontSize: 14,
    lineHeight: 20,
    color: '#7c2d12',
  },
  bold: { fontFamily: 'Manrope_700Bold' },
  section: { gap: 8 },
  label: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 12,
    letterSpacing: 0.5,
    color: '#64748b',
    textTransform: 'uppercase',
  },
  outline: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  outlineText: { fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#0e7490' },
  link: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#0e7490' },
  muted: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b', lineHeight: 19 },
  historyLine: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#334155', lineHeight: 20 },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#b91c1c' },
  helpBox: {
    gap: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 16,
    padding: 14,
    backgroundColor: '#fff',
  },
  helpQ: { fontFamily: 'Manrope_700Bold', fontSize: 16, color: '#0f172a' },
  yesNo: { flexDirection: 'row', gap: 8 },
  choice: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  choiceOn: { borderWidth: 2, borderColor: '#0e7490', backgroundColor: '#ecfeff' },
  choiceText: { fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#0f172a' },
  choiceTextOn: { fontFamily: 'Manrope_700Bold', color: '#0e7490' },
  tip: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 13,
    lineHeight: 19,
    color: '#334155',
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 12,
  },
  codeCard: { alignItems: 'center', gap: 10, paddingVertical: 6 },
  code: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 32,
    letterSpacing: 3,
    color: '#0f172a',
  },
  codeHow: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 14,
    lineHeight: 20,
    color: '#334155',
    textAlign: 'center',
  },
});
