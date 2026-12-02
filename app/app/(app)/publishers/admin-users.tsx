import { KeyboardScroll } from '../../../components/KeyboardScroll';
import React, { useMemo, useState } from 'react';
import { router } from 'expo-router';
import { LoadFailure } from '../../../components/LoadFailure';
import {
  Pressable,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../../lib/auth';
import { PresenceDot } from '../../../components/PresenceDot';
import { Sheet } from '../../../components/Sheet';
import { PublisherSelector } from '../../../components/PublisherSelector';
import {
  PublicUser,
  UserRole,
  extractErrorMessage,
  publishersApi,
  usersApi,
} from '../../../lib/api';
import {
  passwordProblem,
  PASSWORD_MIN_LENGTH,
} from '../../../lib/password';
import { PasswordRules } from '../../../components/PasswordRules';
import {
  loginNameProblem,
  loginNameRefusal,
  LOGIN_NAME_MAX,
  LOGIN_NAME_MIN,
} from '../../../lib/login-name';
import { androidVersionName } from '../../../lib/android-version';
import { StageEditSheet, StageNewSheet } from '../../../components/StageScreenSheets';
import i18n from '../../../lib/i18n';
import { helpRank, helpReason } from '../../../lib/access-help';
import type { HelpReason } from '../../../lib/access-help';
import { failsScreen } from '../../../lib/screen-failure';
import { ariaPressed } from '../../../lib/aria';

// Login accounts are created and managed per-person on the Братья screen
// (role derived from appointment). This screen is a read-only audit list.

const ROLE_COLORS: Record<UserRole, { bg: string; fg: string }> = {
  admin: { bg: '#fee2e2', fg: '#991b1b' },
  elder: { bg: '#dbeafe', fg: '#1e40af' },
  ministerial_servant: { bg: '#e0e7ff', fg: '#3730a3' },
  publisher: { bg: '#dcfce7', fg: '#166534' },
  stage: { bg: '#e0f2fe', fg: '#075985' },
};

// Appointments that all map to the 'publisher' login role but should read
// as their real status on this audit list (e.g. a Student is not a Publisher).
const APPOINTMENT_OVERRIDE: Record<
  'unbaptized_publisher' | 'student' | 'none',
  { bg: string; fg: string }
> = {
  unbaptized_publisher: { bg: '#ccfbf1', fg: '#115e59' },
  student: { bg: '#fef3c7', fg: '#92400e' },
  none: { bg: '#f1f5f9', fg: '#475569' },
};

/**
 * What the badge on an account with no password should say.
 *
 * Three different situations wore one label. Which of the three it is decides
 * what the elder does next: nothing, hand over the code again, or send a first
 * invitation at all.
 */
function inviteState(
  user: PublicUser,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  const until = user.inviteExpiresAt ? new Date(user.inviteExpiresAt) : null;
  if (!until) return t('admin.users.noPassword.neverInvited');
  const day = until.toLocaleDateString(i18n.language, {
    day: 'numeric',
    month: 'long',
  });
  return until.getTime() > Date.now()
    ? t('admin.users.noPassword.codeLivesUntil', { date: day })
    : t('admin.users.noPassword.codeExpired', { date: day });
}

const QK_USERS = ['users'] as const;

/** The refusals the server names — anything else reads «причина не записана». */
const FAILED_REASONS = ['wrong_password', 'no_password', 'disabled', 'code_expired'];

function formatRelativeTime(
  iso: string | null,
  t: (k: string, opts?: any) => string,
): string {
  if (!iso) return t('admin.users.neverLoggedIn');
  const now = Date.now();
  const then = new Date(iso).getTime();
  const sec = Math.max(0, Math.floor((now - then) / 1000));
  if (sec < 60) return t('common.time.justNow');
  const min = Math.floor(sec / 60);
  if (min < 60) return t('common.time.minutesAgo', { count: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t('common.time.hoursAgo', { count: hr });
  const day = Math.floor(hr / 24);
  if (day < 30) return t('common.time.daysAgo', { count: day });
  if (day < 365) {
    const month = Math.max(1, Math.floor(day / 30));
    return t('common.time.monthsAgo', { count: month });
  }
  const year = Math.floor(day / 365);
  return t('common.time.yearsAgo', { count: year });
}

export default function AdminUsersScreen() {
  const { t } = useTranslation();
  const { user: currentUser } = useAuth();

  const usersQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: QK_USERS,
    queryFn: () => usersApi.list(),
    refetchInterval: 30_000,
  });

  const users = useMemo(() => {
    // By the person's name, not by the day the account was made: the list is
    // read to find somebody. Accounts with no card behind them go last —
    // they have no name to be found by.
    const rows = [...(usersQuery.data ?? [])];
    return rows.sort((a, b) => {
      if (!!a.publisherName !== !!b.publisherName) return a.publisherName ? -1 : 1;
      return (a.publisherName ?? a.loginName ?? a.email ?? '').localeCompare(
        b.publisherName ?? b.loginName ?? b.email ?? '',
        i18n.language,
      );
    });
  }, [usersQuery.data]);
  // Who cannot get in — lib/access-help.ts. Most urgent first, and among
  // refusals the freshest: that person is trying right now.
  const needHelp = useMemo(() => {
    const now = Date.now();
    return users
      .map((u) => ({ user: u, reason: helpReason(u, now) }))
      .filter((r): r is { user: PublicUser; reason: HelpReason } => !!r.reason)
      .sort(
        (a, b) =>
          helpRank(a.reason) - helpRank(b.reason) ||
          (b.user.lastFailedLoginAt ?? '').localeCompare(
            a.user.lastFailedLoginAt ?? '',
          ),
      );
  }, [users]);
  const reasonOf = useMemo(
    () => new Map(needHelp.map((r) => [r.user.id, r.reason])),
    [needHelp],
  );
  const [view, setView] = useState<'all' | 'help'>('all');
  // The screens on the stage have a section of their own in the full list:
  // they are not people, and a helper looking for a person skips them.
  const stages = users.filter((u) => u.role === 'stage');
  const shown = view === 'help' ? needHelp.map((r) => r.user) : users.filter((u) => u.role !== 'stage');
  // An account with no publisher card can sign in and then find every personal
  // screen closed. Nobody could see who was in that state, so it surfaced one
  // complaint at a time — which is exactly what this line prevents.
  // The screen on the stage has no card by its nature (role `stage`).
  const orphans = users.filter((u) => !u.publisherId && u.role !== 'stage');

  const qc = useQueryClient();
  const [linkFor, setLinkFor] = useState<PublicUser | null>(null);
  const [passFor, setPassFor] = useState<PublicUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [nameFor, setNameFor] = useState<PublicUser | null>(null);
  // The screen on the stage (20 October 2026): made here, it has no card.
  const [stageNew, setStageNew] = useState(false);
  const [stageFor, setStageFor] = useState<PublicUser | null>(null);
  const [newLoginName, setNewLoginName] = useState('');

  const [invitedIds, setInvitedIds] = useState<string[]>([]);
  const inviteMutation = useMutation({
    meta: { inlineError: true },
    // The invitation belongs to the publisher's card — that is where the token
    // and the letter are made. The users list simply asks for it, so there is
    // one implementation and not two that drift.
    // Takes an account that DEMONSTRABLY has a card. `as string` used to hide
    // the other case entirely: an account without one would have asked the
    // server for «/publishers/null/...». The type now refuses to compile it.
    mutationFn: (user: PublicUser & { publisherId: string }) =>
      publishersApi.resendInvite(user.publisherId),
    onSuccess: (_data, user) => {
      setInvitedIds((prev) => [...prev, user.id]);
      qc.invalidateQueries({ queryKey: ['users'] });
    },
  });

  const nameMutation = useMutation({
    meta: { inlineError: true },
    // The same endpoint the publisher's card uses. One implementation, two
    // doors: two implementations is how «Дать доступ» and this screen came to
    // behave differently in the first place.
    mutationFn: () =>
      usersApi.changeLoginName(nameFor!.id, newLoginName.trim().toLowerCase()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK_USERS });
      setNameFor(null);
      setNewLoginName('');
    },
  });

  const passMutation = useMutation({
    meta: { inlineError: true },
    mutationFn: () => usersApi.resetPassword(passFor!.id, newPassword.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      setPassFor(null);
      setNewPassword('');
    },
  });
  const linkMut = useMutation({
    mutationFn: (publisherId: string) =>
      usersApi.linkPublisher(linkFor!.id, publisherId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK_USERS });
      qc.invalidateQueries({ queryKey: ['publishers'] });
      setLinkFor(null);
    },
  });

  return (
    <View style={styles.container}>
      <KeyboardScroll
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={usersQuery.isRefetching}
            onRefresh={() => usersQuery.refetch()}
          />
        }
      >
        <View style={styles.headerBar}>
          <Text style={styles.headerTitle}>{t('admin.users.title')}</Text>
          {usersQuery.error ? null : (
          <Text style={styles.headerSubtitle}>
            {t('admin.users.countSummary', { count: users.length })}
          </Text>
          )}
        </View>

        {usersQuery.error ? null : (
          <Pressable
            onPress={() => setStageNew(true)}
            style={({ pressed }) => [styles.stageEntry, pressed && { opacity: 0.9 }]}
            accessibilityRole="button"
          >
            <View style={styles.stageEntryIcon}>
              <Ionicons name="tv-outline" size={24} color="#e0f2fe" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.stageEntryTitle}>{t('stage.admin.entryTitle')}</Text>
              <Text style={styles.stageEntrySub}>{t('stage.admin.entrySub')}</Text>
            </View>
            <Ionicons name="add" size={22} color="#67e8f9" />
          </Pressable>
        )}

        {view === 'all' && stages.length > 0 ? (
          <View style={styles.stageSection}>
            <Text style={styles.stageSectionTitle}>{t('stage.admin.listTitle')}</Text>
            <View style={styles.stageList}>
              {stages.map((u, i) => (
                <Pressable
                  key={u.id}
                  onPress={() => setStageFor(u)}
                  style={({ pressed }) => [styles.stageRow, i > 0 && styles.stageRowLine, pressed && { opacity: 0.7 }]}
                  accessibilityRole="button"
                  accessibilityLabel={u.displayLabel ?? u.loginName ?? ''}
                >
                  <View style={styles.stageRowIcon}>
                    <Ionicons name="tv-outline" size={19} color="#0e7490" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.stageRowTitle} numberOfLines={1}>
                      {u.displayLabel ?? t('admin.users.roles.stage')}
                    </Text>
                    <Text style={styles.stageRowSub} numberOfLines={1}>
                      {u.loginName}
                      {' · '}
                      {u.online
                        ? t('admin.users.online')
                        : u.lastSeenAt || u.lastLoginAt
                          ? formatRelativeTime(u.lastSeenAt ?? u.lastLoginAt, t)
                          : t('stage.admin.notYet')}
                      {u.isActive ? '' : ` · ${t('admin.users.status.inactive')}`}
                    </Text>
                  </View>
                  {u.online ? <PresenceDot /> : null}
                  <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
                </Pressable>
              ))}
            </View>
            <Text style={styles.stageSectionTitle}>{t('stage.admin.peopleTitle')}</Text>
          </View>
        ) : null}

        {usersQuery.error ? null : (
        <View style={styles.noteCard}>
          <Ionicons
            name="information-circle-outline"
            size={18}
            color="#0369a1"
          />
          <Text style={styles.noteText}>
            {t('admin.users.readOnlyNote')}
          </Text>
        </View>
        )}

        {/* «Кому помочь» is the question this screen is opened with on a bad
            day, and it took scrolling eight screens of accounts to answer.
            Two views of one list; the second is amber only when it has
            somebody in it. */}
        {usersQuery.error || usersQuery.isLoading || users.length === 0 ? null : (
          <View style={styles.viewRow}>
            <Pressable
              onPress={() => setView('all')}
              style={[styles.viewChip, view === 'all' && styles.viewChipOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: view === 'all' }}
              {...ariaPressed(view === 'all')}
            >
              <Text
                style={[
                  styles.viewChipText,
                  view === 'all' && styles.viewChipTextOn,
                ]}
              >
                {t('admin.users.help.all', { count: users.length })}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setView('help')}
              style={[
                styles.viewChip,
                needHelp.length > 0 && styles.viewChipAmber,
                view === 'help' && styles.viewChipOn,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: view === 'help' }}
              {...ariaPressed(view === 'help')}
            >
              <Text
                style={[
                  styles.viewChipText,
                  needHelp.length > 0 && styles.viewChipTextAmber,
                  view === 'help' && styles.viewChipTextOn,
                ]}
              >
                {t('admin.users.help.needHelp', { count: needHelp.length })}
              </Text>
            </Pressable>
          </View>
        )}

        {orphans.length > 0 && (
          <View style={styles.orphanCard}>
            <View style={styles.orphanHead}>
              <Ionicons name="alert-circle" size={16} color="#92400e" />
              <Text style={styles.orphanTitle}>
                {t('admin.users.orphans.title', { count: orphans.length })}
              </Text>
            </View>
            <Text style={styles.orphanBody}>
              {t('admin.users.orphans.body')}
            </Text>
          </View>
        )}

        {/* A refusal or a failure is said as itself — not in the server's
            English, and not followed by «0 пользователей · Нет
            пользователей» as if the list were empty (28 September). */}
        {usersQuery.isLoading ? (
          <ActivityIndicator size="large" style={{ marginTop: 32 }} />
        ) : usersQuery.error ? (
          <LoadFailure
            error={usersQuery.error}
            onRetry={() => void usersQuery.refetch()}
          />
        ) : users.length === 0 ? (
          <Text style={styles.empty}>{t('admin.users.noUsers')}</Text>
        ) : shown.length === 0 ? (
          <View style={styles.helpNone}>
            <Ionicons name="checkmark-circle" size={22} color="#16a34a" />
            <Text style={styles.helpNoneTitle}>
              {t('admin.users.help.none')}
            </Text>
            <Text style={styles.helpNoneHint}>
              {t('admin.users.help.noneHint')}
            </Text>
          </View>
        ) : (
          shown.map((u) => (
            <UserCard
              key={u.id}
              user={u}
              reason={reasonOf.get(u.id) ?? null}
              isSelf={u.id === currentUser?.id}
              onLink={() => setLinkFor(u)}
              onEditStage={() => setStageFor(u)}
              onSetPassword={() => {
                setNewPassword('');
                setPassFor(u);
              }}
              onEditName={() => {
                nameMutation.reset();
                setNewLoginName(u.loginName ?? '');
                setNameFor(u);
              }}
              onInvite={() => {
                if (u.publisherId) {
                  inviteMutation.mutate({ ...u, publisherId: u.publisherId });
                }
              }}
              inviting={
                inviteMutation.isPending &&
                inviteMutation.variables?.id === u.id
              }
              invited={invitedIds.includes(u.id)}
            />
          ))
        )}
      </KeyboardScroll>

      <StageNewSheet visible={stageNew} onClose={() => setStageNew(false)} />
      <StageEditSheet user={stageFor} onClose={() => setStageFor(null)} />

      <Sheet
        visible={!!linkFor}
        onClose={() => setLinkFor(null)}
        variant="bottom"
        fills
        title={t('admin.users.orphans.sheetTitle')}
        closeLabel={t('common.close')}
      >
        <View style={styles.linkBody}>
          <Text style={styles.linkHint}>
            {t('admin.users.orphans.sheetHint', { email: linkFor?.email ?? '' })}
          </Text>
          {linkMut.isError ? (
            <Text style={styles.linkError}>
              {extractErrorMessage(linkMut.error)}
            </Text>
          ) : null}
          <PublisherSelector
            includeInactive
            boxed
            label={t('admin.users.orphans.sheetTitle')}
            value={null}
            onChange={(id) => {
              if (id) linkMut.mutate(id);
            }}
          />
        </View>
      </Sheet>

      <Sheet
        visible={!!nameFor}
        onClose={() => setNameFor(null)}
        title={t('admin.users.loginName.sheetTitle')}
        // A question with one answer: a small window with «Cancel», not a
        // full screen with both «Done» and «Save» and no margins (walk,
        // 23 October 2026).
        variant="centered"
        closeLabel={t('common.cancel')}
      >
        <View style={{ gap: 12, padding: 16 }}>
          <Text style={styles.sheetHint}>
            {t('admin.users.loginName.sheetHint')}
          </Text>
          <TextInput
            style={styles.passInput}
            value={newLoginName}
            onChangeText={setNewLoginName}
            placeholder={nameFor?.loginName ?? ''}
            placeholderTextColor="#94a3b8"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {loginNameProblem(newLoginName) ? (
            <Text style={styles.errorText}>
              {t(`loginName.problem.${loginNameProblem(newLoginName)}`, {
                min: LOGIN_NAME_MIN,
                max: LOGIN_NAME_MAX,
              })}
            </Text>
          ) : null}
          {nameMutation.isError ? (
            <Text style={styles.errorText}>
              {loginNameRefusal(nameMutation.error, t) ??
                extractErrorMessage(nameMutation.error)}
            </Text>
          ) : null}
          <Pressable
            style={[
              styles.sheetBtn,
              (!!loginNameProblem(newLoginName) || nameMutation.isPending) &&
                styles.sheetBtnOff,
            ]}
            disabled={
              !!loginNameProblem(newLoginName) || nameMutation.isPending
            }
            onPress={() => nameMutation.mutate()}
          >
            <Text style={styles.sheetBtnText}>{t('common.save')}</Text>
          </Pressable>
        </View>
      </Sheet>

      <Sheet
        visible={!!passFor}
        onClose={() => setPassFor(null)}
        title={t('admin.users.noPassword.sheetTitle')}
        // A question with one answer: a small window with «Cancel», not a
        // full screen with both «Done» and «Save» and no margins (walk,
        // 23 October 2026).
        variant="centered"
        closeLabel={t('common.cancel')}
      >
        <View style={{ gap: 12, padding: 16 }}>
          <Text style={styles.sheetHint}>
            {t('admin.users.noPassword.sheetHint', {
              email: passFor?.email ?? '',
            })}
          </Text>
          <TextInput
            style={styles.passInput}
            value={newPassword}
            onChangeText={setNewPassword}
            placeholder={t('admin.users.noPassword.placeholder', {
              count: PASSWORD_MIN_LENGTH,
            })}
            placeholderTextColor="#94a3b8"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {passMutation.isError ? (
            <Text style={styles.errorText}>
              {extractErrorMessage(passMutation.error)}
            </Text>
          ) : null}
          <PasswordRules password={newPassword} />
          <Pressable
            style={[
              styles.passBtn,
              !!passwordProblem(newPassword.trim()) && { opacity: 0.5 },
            ]}
            disabled={
              !!passwordProblem(newPassword.trim()) || passMutation.isPending
            }
            onPress={() => passMutation.mutate()}
          >
            <Text style={styles.passBtnText}>{t('common.save')}</Text>
          </Pressable>
        </View>
      </Sheet>
    </View>
  );
}

function UserCard({
  user,
  isSelf,
  onLink,
  onEditStage,
  onSetPassword,
  onEditName,
  onInvite,
  inviting,
  invited,
  reason,
}: {
  user: PublicUser;
  /** The screen on the stage: its name and menu digits. */
  onEditStage: () => void;
  /** Why this person needs help getting in, if they do — lib/access-help.ts. */
  reason: HelpReason | null;
  isSelf: boolean;
  onLink: () => void;
  onSetPassword: () => void;
  onEditName: () => void;
  onInvite: () => void;
  inviting: boolean;
  invited: boolean;
}) {
  const { t } = useTranslation();
  // The login role collapses unbaptized publishers, students and "none" all
  // into 'publisher'. On this list, show the real appointment for those so a
  // Student doesn't read as a Publisher. Admin (an explicit elevation) and the
  // elder/MS/publisher appointments keep their role badge.
  const override =
    user.role !== 'admin' &&
    (user.appointment === 'unbaptized_publisher' ||
      user.appointment === 'student' ||
      user.appointment === 'none')
      ? user.appointment
      : null;
  const roleColor = override
    ? APPOINTMENT_OVERRIDE[override]
    : ROLE_COLORS[user.role];
  const roleLabel = override
    ? t(`publishers.appointment.${override}`)
    : t(`admin.users.roles.${user.role}`);

  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'long',
    });
  const reasonText = !reason
    ? null
    : reason === 'failed' && user.lastFailedLoginAt
      ? t('admin.users.help.reason.failed', {
          when: new Date(user.lastFailedLoginAt).toLocaleString(i18n.language, {
            day: 'numeric',
            month: 'long',
            hour: '2-digit', hour12: false,
            minute: '2-digit',
          }),
          why: t(
            `publisherAccess.failedReason.${
              FAILED_REASONS.includes(user.lastFailedLoginReason ?? '')
                ? user.lastFailedLoginReason
                : 'other'
            }`,
          ),
        })
      : t(`admin.users.help.reason.${reason}`, {
          date: user.inviteExpiresAt ? day(user.inviteExpiresAt) : '',
        });

  return (
    <View
      style={[
        styles.userCard,
        !user.isActive && styles.userCardInactive,
        reason && reason !== 'codeWaiting' && styles.userCardHelp,
      ]}
    >
      <View style={styles.userCardHeader}>
        <View style={{ flex: 1 }}>
          {/* Whose account this is. The list named accounts by what is typed
              to sign in, and a helper looks for a person. */}
          {user.publisherName ? (
            <Pressable
              onPress={() =>
                router.push(`/publishers/${user.publisherId}` as never)
              }
              hitSlop={6}
              style={styles.personRow}
              accessibilityRole="link"
              accessibilityLabel={t('admin.users.help.openCardOf', {
                name: user.publisherName,
              })}
            >
              <Text style={styles.personName} numberOfLines={1}>
                {user.publisherName}
              </Text>
              <Ionicons name="chevron-forward" size={15} color="#94a3b8" />
            </Pressable>
          ) : user.role === 'stage' ? (
            <Pressable
              onPress={onEditStage}
              hitSlop={6}
              style={styles.personRow}
              accessibilityRole="button"
              accessibilityLabel={t('stage.admin.editTitle')}
            >
              <Text style={styles.personName} numberOfLines={2}>
                {user.displayLabel ?? t('admin.users.roles.stage')}
              </Text>
              <Ionicons name="pencil-outline" size={14} color="#0369a1" />
            </Pressable>
          ) : null}
          <View style={styles.emailRow}>
            <Pressable
              onPress={onEditName}
              hitSlop={6}
              style={styles.nameBtn}
            >
              <Text
                style={styles.userEmail}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {user.loginName ?? user.email ?? '—'}
              </Text>
              <Ionicons name="pencil-outline" size={13} color="#0369a1" />
            </Pressable>
            {isSelf && (
              <View style={styles.selfBadge}>
                <Text style={styles.selfBadgeText}>{t('admin.users.you')}</Text>
              </View>
            )}
          </View>
          {user.online ? (
            <View style={styles.presenceRow}>
              <PresenceDot />
              <Text style={styles.onlineText}>{t('admin.users.online')}</Text>
            </View>
          ) : (
            <Text style={styles.lastLogin}>
              {formatRelativeTime(user.lastSeenAt ?? user.lastLoginAt, t)}
            </Text>
          )}
        </View>
        <View style={[styles.roleChip, { backgroundColor: roleColor.bg }]}>
          <Text style={[styles.roleChipText, { color: roleColor.fg }]}>
            {roleLabel}
          </Text>
        </View>
      </View>

      {/* Why this person cannot get in, in the words that decide what the
          helper does next — and the way to where it is done. */}
      {reasonText ? (
        <View style={styles.helpRow}>
          <Ionicons
            name={reason === 'codeWaiting' ? 'time-outline' : 'alert-circle-outline'}
            size={15}
            color="#92400e"
          />
          <Text style={styles.helpText}>{reasonText}</Text>
        </View>
      ) : null}
      {/* Said on the row itself, not only in the summary above: a person
          scanning the list should see which account is the broken one without
          counting. */}
      {!user.publisherId && user.role !== 'stage' && (
        <View style={styles.orphanRow}>
          <Ionicons name="link-outline" size={14} color="#92400e" />
          <Text style={styles.orphanRowText}>
            {t('admin.users.orphans.badge')}
          </Text>
          <Pressable onPress={onLink} hitSlop={8}>
            <Text style={styles.orphanFix}>{t('admin.users.orphans.fix')}</Text>
          </Pressable>
        </View>
      )}

      {/* The account exists, is switched on — and simply has no password. The
          login page cannot say so without turning itself into a way of testing
          addresses, so it is said here, to the one person who can fix it. */}
      {/* Not decoration: a brother on a browser gets no notifications and has
          no build to update, and until now nothing on this screen said so. */}
      {user.lastClient ? (
        <View style={styles.clientRow}>
          <Ionicons
            name={
              user.lastClient.kind === 'app'
                ? 'phone-portrait-outline'
                : 'globe-outline'
            }
            size={13}
            color="#64748b"
          />
          <Text style={styles.clientText}>
            {t(`admin.users.client.${user.lastClient.platform}`)}
            {/* Android reports an API level, not a version — «36» means
                Android 16. A raw number here would be plausible and wrong. */}
            {(() => {
              const { platform, os, kind } = user.lastClient;
              // A system version belongs to a phone with our app on it. A
              // browser's own version is the BROWSER's, not the system's, and
              // saying it here would answer a question nobody asked.
              if (!os || kind !== 'app') return '';
              if (platform === 'android') {
                const name = androidVersionName(os);
                return name ? ` ${name}` : '';
              }
              return platform === 'ios' ? ` ${os}` : '';
            })()}
            {' · '}
            {t(`admin.users.client.${user.lastClient.kind}`)}
            {/* Only the installed app has a build to name; a browser is
                always on the newest one by its nature. */}
            {user.lastClient.kind === 'app' && user.lastClient.appVersion
              ? ` ${user.lastClient.appVersion}`
              : ''}
          </Text>
          {/* The reason for showing a version at all: this is the person to
              help, and now it takes a glance instead of a conversation. */}
          {user.lastClient.kind === 'app' && user.lastClient.outdated ? (
            <View style={styles.oldBuild}>
              <Text style={styles.oldBuildText}>
                {t('admin.users.client.outdated')}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {!user.hasPassword && (
        <View style={styles.noPassRow}>
          <Ionicons name="key-outline" size={14} color="#92400e" />
          <Text style={styles.orphanRowText}>
            {/* «Пароль не задан» on its own could not say whether this person
                is waiting on a code that still works or on one that died
                three weeks ago — and it was the second case for five people
                here, with nothing on any screen to show it. */}
            {/* …unless the line above has just said it. */}
            {reasonText ? '' : inviteState(user, t)}
          </Text>
          {/* Seen here, fixed here. The invitation used to live only on the
              publisher's card, so the one place that showed the problem was
              not the place that could solve it. */}
          {user.publisherId ? (
            <Pressable onPress={onInvite} hitSlop={8} disabled={inviting}>
              <Text style={styles.orphanFix}>
                {invited
                  ? t('admin.users.noPassword.invited')
                  : inviting
                    ? t('admin.users.noPassword.inviting')
                    : t('admin.users.noPassword.invite')}
              </Text>
            </Pressable>
          ) : null}
          <Pressable onPress={onSetPassword} hitSlop={8}>
            <Text style={styles.orphanFix}>
              {t('admin.users.noPassword.fix')}
            </Text>
          </Pressable>
        </View>
      )}

      {!user.isActive && (
        <View style={styles.inactiveBanner}>
          <Ionicons name="ban" size={14} color="#991b1b" />
          <Text style={styles.inactiveText}>
            {t('admin.users.status.inactive')}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  clientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 4,
  },
  clientText: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b' },
  oldBuild: {
    backgroundColor: '#fffbeb',
    borderColor: '#fde68a',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  oldBuildText: { fontFamily: 'Manrope_400Regular', fontSize: 11, color: '#92400e' },
  noPassRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  sheetHint: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#475569', lineHeight: 19 },
  stageEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginHorizontal: 16,
    marginBottom: 14,
    paddingVertical: 16,
    paddingLeft: 18,
    paddingRight: 16,
    borderRadius: 18,
    backgroundColor: '#0b1220',
    shadowColor: '#0b1220',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  stageEntryIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: '#0e7490', alignItems: 'center', justifyContent: 'center' },
  stageEntryTitle: { fontFamily: 'Manrope_700Bold', fontSize: 16, color: '#f8fafc' },
  stageEntrySub: { fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 18, color: '#94a3b8', marginTop: 2 },
  stageSection: { marginHorizontal: 16, gap: 8, marginBottom: 2 },
  stageSectionTitle: { fontFamily: 'Manrope_700Bold', fontSize: 12, letterSpacing: 0.8, color: '#64748b', textTransform: 'uppercase', marginHorizontal: 4, marginTop: 4 },
  stageList: { backgroundColor: '#ffffff', borderRadius: 16, borderWidth: 1, borderColor: '#e2e8f0', overflow: 'hidden' },
  stageRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13 },
  stageRowLine: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  stageRowIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: '#ecfeff', alignItems: 'center', justifyContent: 'center' },
  stageRowTitle: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0f172a' },
  stageRowSub: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#64748b', marginTop: 1 },
  nameBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  sheetBtn: {
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  sheetBtnOff: { opacity: 0.5 },
  sheetBtnText: {
    color: '#fff',
    fontSize: 15,
    fontFamily: 'Manrope_600SemiBold',
  },
  passInput: {
    fontFamily: 'Manrope_400Regular',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#0f172a',
  },
  passBtn: {
    backgroundColor: '#0ea5e9',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  passBtnText: { color: '#fff', fontSize: 15, fontFamily: 'Manrope_700Bold' },
  orphanCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
    gap: 5,
  },
  orphanHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  orphanTitle: {
    flexShrink: 1,
    fontSize: 13,
    color: '#92400e',
    fontFamily: 'Manrope_700Bold',
  },
  orphanBody: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#78350f', lineHeight: 18 },
  orphanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  orphanRowText: { fontFamily: 'Manrope_400Regular', flex: 1, fontSize: 12.5, color: '#92400e' },
  orphanFix: {
    fontSize: 13,
    color: '#0369a1',
    fontFamily: 'Manrope_700Bold',
  },
  linkBody: { padding: 16, gap: 10 },
  linkHint: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#475569', lineHeight: 19 },
  linkError: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#dc2626' },
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  headerBar: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 },
  headerTitle: { fontSize: 22, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  headerSubtitle: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b', marginTop: 2 },
  noteCard: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    backgroundColor: '#e0f2fe',
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 12,
    borderRadius: 10,
  },
  noteText: { fontFamily: 'Manrope_400Regular', flex: 1, fontSize: 13, color: '#075985', lineHeight: 19 },
  errorBox: {
    backgroundColor: '#fef2f2',
    marginHorizontal: 16,
    padding: 12,
    borderRadius: 10,
  },
  errorText: { fontFamily: 'Manrope_400Regular', color: '#991b1b', fontSize: 14 },
  empty: { fontFamily: 'Manrope_400Regular', textAlign: 'center', color: '#94a3b8', marginTop: 32, fontSize: 14 },
  userCard: {
    backgroundColor: '#fff',
    marginHorizontal: 16,
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 14,
  },
  userCardInactive: { opacity: 0.6 },
  userCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  userCardHelp: { borderColor: '#fcd34d' },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 3,
    marginBottom: 2,
  },
  personName: {
    fontSize: 16,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
    flexShrink: 1,
  },
  viewRow: {
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
  },
  viewChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#fff',
  },
  viewChipAmber: { borderColor: '#fcd34d', backgroundColor: '#fffbeb' },
  viewChipOn: { borderColor: '#0e7490', backgroundColor: '#0e7490' },
  viewChipText: {
    fontSize: 13.5,
    color: '#334155',
    fontFamily: 'Manrope_600SemiBold',
  },
  viewChipTextAmber: { color: '#92400e' },
  viewChipTextOn: { color: '#fff' },
  helpRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#fffbeb',
  },
  helpText: { fontFamily: 'Manrope_400Regular', flex: 1, fontSize: 13.5, lineHeight: 19, color: '#92400e' },
  helpNone: { alignItems: 'center', gap: 6, marginTop: 36, paddingHorizontal: 32 },
  helpNoneTitle: {
    fontSize: 16,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
  },
  helpNoneHint: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, lineHeight: 19, color: '#64748b', textAlign: 'center' },
  emailRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  userEmail: {
    fontSize: 15,
    color: '#0f172a',
    fontFamily: 'Manrope_500Medium',
    flexShrink: 1,
  },
  selfBadge: {
    backgroundColor: '#e0f2fe',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  selfBadgeText: { fontSize: 10, color: '#0369a1', fontFamily: 'Manrope_700Bold',},
  lastLogin: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b', marginTop: 3 },
  presenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 3,
  },
  onlineText: { fontSize: 12, color: '#16a34a', fontFamily: 'Manrope_600SemiBold',},
  roleChip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  roleChipText: { fontSize: 11, fontFamily: 'Manrope_700Bold', textTransform: 'uppercase' },
  inactiveBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  inactiveText: { fontSize: 12, color: '#991b1b', fontFamily: 'Manrope_500Medium',},
});
