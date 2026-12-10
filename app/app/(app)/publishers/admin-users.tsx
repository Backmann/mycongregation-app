import { KeyboardScroll } from '../../../components/KeyboardScroll';
import React, { useMemo, useState } from 'react';
import { LoadFailure } from '../../../components/LoadFailure';
import {
  Pressable,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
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
  extractErrorMessage,
  notificationsApi,
  usersApi,
} from '../../../lib/api';
import { passwordProblem, PASSWORD_MIN_LENGTH } from '../../../lib/password';
import { PasswordRules } from '../../../components/PasswordRules';
import { StageEditSheet, StageNewSheet } from '../../../components/StageScreenSheets';
import i18n from '../../../lib/i18n';
import { helpRank, helpReason } from '../../../lib/access-help';
import type { HelpReason } from '../../../lib/access-help';
import { failsScreen } from '../../../lib/screen-failure';
import { ariaPressed } from '../../../lib/aria';
import { SIDE_NAV_FROM } from '../../../lib/screen-width';
import {
  adminWarning,
  avatarColor,
  bellState,
  noEmail,
  passes,
  people,
  summary,
} from '../../../lib/users-screen';
import type { BellState, Filter } from '../../../lib/users-screen';
import { UserDetail } from '../../../components/users/UserDetail';
import { NoLogin } from '../../../components/users/NoLogin';
import { Avatar } from '../../../components/users/Avatar';

/**
 * «Пользователи» — release 2 «Экран» (R-25, 10 December 2026; mockup
 * https://claude.ai/artifact/YBVKHHEp6JkVjPq7ZnwvPB). Who has a sign-in, who
 * needs help getting in, whose card has none — and, opened from a row, one
 * person's sign-in with the way to help him in. The access form itself is
 * the card's (PublisherAccessContent): two doors, one implementation.
 */

const QK_USERS = ['users'] as const;

/** The refusals the server names — anything else reads «причина не записана». */
const FAILED_REASONS = ['wrong_password', 'no_password', 'disabled', 'code_expired'];

/** Why this person needs help, in the words that decide what to do next. */
function reasonText(
  user: PublicUser,
  reason: HelpReason | null,
  t: (k: string, o?: Record<string, unknown>) => string,
): string | null {
  if (!reason) return null;
  if (reason === 'failed' && user.lastFailedLoginAt) {
    return t('admin.users.help.reason.failed', {
      when: new Date(user.lastFailedLoginAt).toLocaleString(i18n.language, {
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        hour12: false,
        minute: '2-digit',
      }),
      why: t(
        `publisherAccess.failedReason.${
          FAILED_REASONS.includes(user.lastFailedLoginReason ?? '')
            ? user.lastFailedLoginReason
            : 'other'
        }`,
      ),
    });
  }
  return t(`admin.users.help.reason.${reason}`, {
    date: user.inviteExpiresAt
      ? new Date(user.inviteExpiresAt).toLocaleDateString(i18n.language, {
          day: 'numeric',
          month: 'long',
        })
      : '',
  });
}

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

/**
 * The role as this list should say it. The sign-in role folds unbaptized
 * publishers, students and «none» into «publisher»; a pioneer reads as one.
 */
function roleOf(
  user: PublicUser,
  t: (k: string, o?: Record<string, unknown>) => string,
): string {
  if (user.role === 'admin') return t('admin.users.roles.admin');
  if (
    user.role !== 'stage' &&
    (user.appointment === 'unbaptized_publisher' ||
      user.appointment === 'student' ||
      user.appointment === 'none')
  ) {
    return t(`publishers.appointment.${user.appointment}`);
  }
  return t(`admin.users.roles.${user.role}`);
}

type Tab = 'all' | 'help' | 'noLogin';

export default function AdminUsersScreen() {
  const { t } = useTranslation();
  const { user: currentUser } = useAuth();
  const { width } = useWindowDimensions();
  // A table and a panel beside it from the narrowest wide layout on (R-25).
  const wide = width >= SIDE_NAV_FROM;

  const usersQuery = useQuery({
    throwOnError: failsScreen,
    queryKey: QK_USERS,
    queryFn: () => usersApi.list(),
    refetchInterval: 30_000,
  });
  // Why notifications do not reach somebody — the same report as «Кого
  // достигают уведомления»: one source, two screens. Optional: the list
  // stands without it.
  const reachQuery = useQuery({
    queryKey: ['notifications', 'reach'],
    queryFn: () => notificationsApi.reach(),
  });
  const noLoginQuery = useQuery({
    queryKey: ['users', 'without-login'],
    queryFn: () => usersApi.withoutLogin(),
  });

  const users = useMemo(() => {
    // By the person's name: the list is read to find somebody. Accounts with
    // no card go last — they have no name to be found by.
    const rows = [...(usersQuery.data ?? [])];
    return rows.sort((a, b) => {
      if (!!a.publisherName !== !!b.publisherName) return a.publisherName ? -1 : 1;
      return (a.publisherName ?? a.loginName ?? a.email ?? '').localeCompare(
        b.publisherName ?? b.loginName ?? b.email ?? '',
        i18n.language,
      );
    });
  }, [usersQuery.data]);
  const reachOf = useMemo(
    () => new Map((reachQuery.data?.rows ?? []).map((r) => [r.publisherId, r])),
    [reachQuery.data],
  );
  // Who cannot get in — lib/access-help.ts. Most urgent first.
  const needHelp = useMemo(() => {
    const now = Date.now();
    return users
      .map((u) => ({ user: u, reason: helpReason(u, now) }))
      .filter((r): r is { user: PublicUser; reason: HelpReason } => !!r.reason)
      .sort(
        (a, b) =>
          helpRank(a.reason) - helpRank(b.reason) ||
          (b.user.lastFailedLoginAt ?? '').localeCompare(a.user.lastFailedLoginAt ?? ''),
      );
  }, [users]);
  const reasonOf = useMemo(
    () => new Map(needHelp.map((r) => [r.user.id, r.reason])),
    [needHelp],
  );
  const sum = useMemo(() => summary(users), [users]);
  const warning = useMemo(() => adminWarning(users), [users]);

  const [tab, setTab] = useState<Tab>('all');
  const [filter, setFilter] = useState<Filter | null>(null);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A table only where its four columns have room — measured, not guessed:
  // with the panel open a 1024 window leaves the list a phone's width.
  const [listWidth, setListWidth] = useState(0);

  const stages = users.filter((u) => u.role === 'stage');
  const orphans = users.filter((u) => !u.publisherId && u.role !== 'stage');
  const shown = useMemo(() => {
    const now = Date.now();
    const q = search.trim().toLocaleLowerCase(i18n.language);
    const base =
      tab === 'help' ? needHelp.map((r) => r.user) : people(users);
    return base.filter(
      (u) =>
        (tab !== 'all' || passes(u, filter, now)) &&
        (!q ||
          [u.publisherName, u.loginName, u.email]
            .filter(Boolean)
            .some((v) => v!.toLocaleLowerCase(i18n.language).includes(q))),
    );
  }, [users, needHelp, tab, filter, search]);
  const selected = users.find((u) => u.id === selectedId) ?? null;

  const qc = useQueryClient();
  const [linkFor, setLinkFor] = useState<PublicUser | null>(null);
  const [passFor, setPassFor] = useState<PublicUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  // The screen on the stage (20 October 2026): made here, it has no card.
  const [stageNew, setStageNew] = useState(false);
  const [stageFor, setStageFor] = useState<PublicUser | null>(null);

  const passMutation = useMutation({
    meta: { inlineError: true },
    mutationFn: () => usersApi.resetPassword(passFor!.id, newPassword.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK_USERS });
      setPassFor(null);
      setNewPassword('');
    },
  });
  const linkMut = useMutation({
    mutationFn: (publisherId: string) => usersApi.linkPublisher(linkFor!.id, publisherId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK_USERS });
      qc.invalidateQueries({ queryKey: ['publishers'] });
      setLinkFor(null);
    },
  });

  const seenText = (u: PublicUser) =>
    u.online ? t('admin.users.online') : formatRelativeTime(u.lastSeenAt ?? u.lastLoginAt, t);

  const detail = selected ? (
    <UserDetail
      user={selected}
      reach={selected.publisherId ? reachOf.get(selected.publisherId) : undefined}
      roleLabel={roleOf(selected, t)}
      seenText={seenText(selected)}
      isSelf={selected.id === currentUser?.id}
      onLink={() => setLinkFor(selected)}
      onSetPassword={() => {
        setNewPassword('');
        setPassFor(selected);
      }}
    />
  ) : null;

  const table = wide && listWidth >= 640;
  const ready = !usersQuery.error && !usersQuery.isLoading && users.length > 0;
  const noLoginCount = noLoginQuery.data?.count ?? null;

  const list = (
    <KeyboardScroll
      style={{ flex: 1 }}
      contentContainerStyle={[styles.content, wide && styles.contentWide]}
      refreshControl={
        <RefreshControl
          refreshing={usersQuery.isRefetching}
          onRefresh={() => {
            void usersQuery.refetch();
            void reachQuery.refetch();
            void noLoginQuery.refetch();
          }}
        />
      }
    >
      {ready ? (
        <View style={styles.tiles}>
          <Tile value={sum.logins} label={t('admin.users.tiles.logins', { count: sum.logins })} />
          <Tile value={sum.thisWeek} label={t('admin.users.tiles.thisWeek')} />
          {noLoginCount !== null ? (
            <Tile
              value={noLoginCount}
              label={t('admin.users.tiles.noLogin')}
              warm={noLoginCount > 0}
              onPress={() => setTab('noLogin')}
            />
          ) : null}
        </View>
      ) : null}

      {ready && tab !== 'noLogin' ? (
        <View style={styles.search}>
          <Ionicons name="search" size={18} color="#64748b" />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={t('admin.users.search')}
            placeholderTextColor="#94a3b8"
            style={styles.searchInput}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={t('admin.users.search')}
          />
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel={t('admin.users.searchClear')}>
              <Ionicons name="close-circle" size={18} color="#94a3b8" />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {ready ? (
        <View style={styles.tabs} accessibilityRole="tablist">
          {(
            [
              ['all', t('admin.users.help.all', { count: sum.logins })],
              ['help', t('admin.users.help.needHelp', { count: needHelp.length })],
              ...(noLoginCount !== null
                ? [['noLogin', t('admin.users.tabs.noLogin', { count: noLoginCount })]]
                : []),
            ] as [Tab, string][]
          ).map(([key, label]) => (
            <Pressable
              key={key}
              onPress={() => setTab(key)}
              style={[styles.tab, tab === key && styles.tabOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === key }}
              aria-selected={tab === key}
            >
              <Text
                style={[
                  styles.tabText,
                  key === 'help' && needHelp.length > 0 && styles.tabTextAmber,
                  tab === key && styles.tabTextOn,
                ]}
                numberOfLines={2}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {ready && tab === 'all' ? (
        <View style={styles.chips}>
          {(
            [
              ['noEmail', sum.noEmail],
              ['longAway', sum.longAway],
              ['browserOnly', sum.browserOnly],
            ] as [Filter, number][]
          ).map(([key, count]) => (
            <Pressable
              key={key}
              onPress={() => setFilter(filter === key ? null : key)}
              style={[styles.chip, filter === key && styles.chipOn]}
              accessibilityRole="button"
              {...ariaPressed(filter === key)}
            >
              <Text style={[styles.chipText, filter === key && styles.chipTextOn]}>
                {t(`admin.users.filter.${key}`, { count })}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* Only when it is true (R-25): at most one administrator was in for
          thirty days. The mockup's first draft said it of a site with 3 of 3. */}
      {ready && warning ? (
        <View style={styles.adminWarn}>
          <Ionicons name="warning-outline" size={20} color="#c2410c" />
          <Text style={styles.adminWarnText}>
            {warning.total === 1
              ? t('admin.users.adminWarning.only')
              : warning.seen === 0
                ? t('admin.users.adminWarning.none', { total: warning.total })
                : t('admin.users.adminWarning.one', { total: warning.total })}
          </Text>
        </View>
      ) : null}

      {ready && orphans.length > 0 && tab === 'all' ? (
        <View style={styles.orphanCard}>
          <View style={styles.orphanHead}>
            <Ionicons name="alert-circle" size={16} color="#92400e" />
            <Text style={styles.orphanTitle}>
              {t('admin.users.orphans.title', { count: orphans.length })}
            </Text>
          </View>
          <Text style={styles.orphanBody}>{t('admin.users.orphans.body')}</Text>
        </View>
      ) : null}

      {usersQuery.isLoading ? (
        <ActivityIndicator size="large" style={{ marginTop: 32 }} />
      ) : usersQuery.error ? (
        <LoadFailure error={usersQuery.error} onRetry={() => void usersQuery.refetch()} />
      ) : users.length === 0 ? (
        <Text style={styles.empty}>{t('admin.users.noUsers')}</Text>
      ) : tab === 'noLogin' ? (
        noLoginQuery.data ? (
          <NoLogin report={noLoginQuery.data} />
        ) : noLoginQuery.error ? (
          <LoadFailure error={noLoginQuery.error} onRetry={() => void noLoginQuery.refetch()} />
        ) : (
          <ActivityIndicator style={{ marginTop: 24 }} />
        )
      ) : shown.length === 0 ? (
        search.trim() ? (
          <View style={styles.helpNone}>
            <Text style={styles.helpNoneTitle}>
              {t('admin.users.searchNone', { query: search.trim() })}
            </Text>
            <Text style={styles.helpNoneHint}>{t('admin.users.searchNoneHint')}</Text>
          </View>
        ) : (
          <View style={styles.helpNone}>
            <View style={styles.okCircle}>
              <Ionicons name="checkmark" size={24} color="#15803d" />
            </View>
            <Text style={styles.helpNoneTitle}>
              {tab === 'help' ? t('admin.users.help.none') : t('admin.users.filterNone')}
            </Text>
            {tab === 'help' ? (
              <Text style={styles.helpNoneHint}>{t('admin.users.help.noneHint')}</Text>
            ) : null}
          </View>
        )
      ) : (
        <View style={styles.listCard}>
          {table ? (
            <View style={[styles.tableRow, styles.tableHead]}>
              <Text style={[styles.th, { flex: 3 }]}>{t('admin.users.table.person')}</Text>
              <Text style={[styles.th, { flex: 2 }]}>{t('admin.users.table.device')}</Text>
              <Text style={[styles.th, { flex: 1.3 }]}>{t('admin.users.table.notify')}</Text>
              <Text style={[styles.th, { flex: 1.4 }]}>{t('admin.users.table.seen')}</Text>
            </View>
          ) : null}
          {shown.map((u, i) => (
            <UserRow
              key={u.id}
              user={u}
              first={i === 0}
              wide={table}
              selected={wide && u.id === selectedId}
              role={roleOf(u, t)}
              seen={seenText(u)}
              reason={reasonOf.get(u.id) ?? null}
              bell={bellState(u.publisherId ? reachOf.get(u.publisherId) : undefined)}
              isSelf={u.id === currentUser?.id}
              onPress={() => setSelectedId(u.id)}
            />
          ))}
        </View>
      )}

      {/* The screens on the stage: not people, so after them (20 October 2026). */}
      {ready && tab === 'all' ? (
        <View style={styles.stageSection}>
          {stages.length > 0 ? (
            <>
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
            </>
          ) : null}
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
        </View>
      ) : null}
    </KeyboardScroll>
  );

  return (
    <View style={styles.container}>
      {wide ? (
        <View style={styles.wideRow}>
          <View
            style={{ flex: 1, minWidth: 0 }}
            onLayout={(e) => setListWidth(e.nativeEvent.layout.width)}
          >
            {list}
          </View>
          {selected ? (
            <View style={styles.panel}>
              <View style={styles.panelHead}>
                <Pressable
                  onPress={() => setSelectedId(null)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('common.close')}
                  style={styles.panelClose}
                >
                  <Ionicons name="close" size={22} color="#64748b" />
                </Pressable>
              </View>
              <KeyboardScroll contentContainerStyle={styles.panelBody}>{detail}</KeyboardScroll>
            </View>
          ) : null}
        </View>
      ) : (
        list
      )}

      {!wide ? (
        <Sheet
          visible={!!selected}
          onClose={() => setSelectedId(null)}
          variant="bottom"
          fills
          title={t('admin.users.detail.title')}
          closeLabel={t('common.done')}
        >
          <View style={{ padding: 16, paddingBottom: 32 }}>{detail}</View>
        </Sheet>
      ) : null}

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
            <Text style={styles.linkError}>{extractErrorMessage(linkMut.error)}</Text>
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
        visible={!!passFor}
        onClose={() => setPassFor(null)}
        title={t('admin.users.noPassword.sheetTitle')}
        variant="centered"
        closeLabel={t('common.cancel')}
      >
        <View style={{ gap: 12, padding: 16 }}>
          <Text style={styles.sheetHint}>
            {t('admin.users.noPassword.sheetHint', { email: passFor?.email ?? '' })}
          </Text>
          <TextInput
            style={styles.passInput}
            value={newPassword}
            onChangeText={setNewPassword}
            placeholder={t('admin.users.noPassword.placeholder', { count: PASSWORD_MIN_LENGTH })}
            placeholderTextColor="#94a3b8"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {passMutation.isError ? (
            <Text style={styles.errorText}>{extractErrorMessage(passMutation.error)}</Text>
          ) : null}
          <PasswordRules password={newPassword} />
          <Pressable
            style={[styles.passBtn, !!passwordProblem(newPassword.trim()) && { opacity: 0.5 }]}
            disabled={!!passwordProblem(newPassword.trim()) || passMutation.isPending}
            onPress={() => passMutation.mutate()}
          >
            <Text style={styles.passBtnText}>{t('common.save')}</Text>
          </Pressable>
        </View>
      </Sheet>
    </View>
  );
}

function Tile({
  value,
  label,
  warm,
  onPress,
}: {
  value: number;
  label: string;
  warm?: boolean;
  onPress?: () => void;
}) {
  const inner = (
    <>
      <Text style={[styles.tileValue, warm && styles.tileValueWarm]}>{value}</Text>
      <Text style={[styles.tileLabel, warm && styles.tileLabelWarm]} numberOfLines={1}>
        {label}
      </Text>
    </>
  );
  return onPress ? (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.tile, warm && styles.tileWarm, pressed && { opacity: 0.85 }]}
      accessibilityRole="button"
      accessibilityLabel={`${value} ${label}`}
    >
      {inner}
    </Pressable>
  ) : (
    <View style={styles.tile} accessible accessibilityLabel={`${value} ${label}`}>
      {inner}
    </View>
  );
}

const BELL: Record<BellState, { icon: keyof typeof Ionicons.glyphMap; color: string }> = {
  ok: { icon: 'notifications-outline', color: '#15803d' },
  blocked: { icon: 'notifications-off-outline', color: '#b45309' },
  off: { icon: 'notifications-outline', color: '#94a3b8' },
};

function UserRow({
  user,
  first,
  wide,
  selected,
  role,
  seen,
  reason,
  bell,
  isSelf,
  onPress,
}: {
  user: PublicUser;
  first: boolean;
  wide: boolean;
  selected: boolean;
  role: string;
  seen: string;
  reason: HelpReason | null;
  bell: BellState | null;
  isSelf: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const name = user.publisherName ?? user.loginName ?? user.email ?? '—';
  const pioneer = user.pioneer === true;
  const client = user.lastClient
    ? [
        t(`admin.users.client.${user.lastClient.platform}`),
        user.lastClient.kind === 'app' && user.lastClient.outdated
          ? t('admin.users.client.outdated')
          : user.lastClient.kind === 'app' && user.lastClient.appVersion
            ? `${t('admin.users.client.app')} ${user.lastClient.appVersion}`
            : t(`admin.users.client.${user.lastClient.kind}`),
      ].join(' · ')
    : null;
  const clientWarn = !!user.lastClient?.outdated && user.lastClient.kind === 'app';
  // Said on the row, not only behind it: which reason decides what the
  // helper does next (a new code, a password, a card).
  const why = reasonText(user, reason, t);
  const flags = [
    !user.isActive ? t('admin.users.status.inactive') : null,
    user.isActive && noEmail(user) ? t('admin.users.row.noEmail') : null,
    !user.publisherId ? t('admin.users.orphans.badge') : null,
    reason && reason !== 'codeWaiting' && !why ? t('admin.users.row.needsHelp') : null,
  ].filter(Boolean) as string[];
  const bellIcon = bell ? (
    <Ionicons
      name={BELL[bell].icon}
      size={20}
      color={BELL[bell].color}
      accessibilityLabel={t(`admin.users.bell.${bell}`)}
    />
  ) : null;
  const label = `${name}, ${role}, ${seen}${flags.length ? `, ${flags.join(', ')}` : ''}${
    bell ? `, ${t(`admin.users.bell.${bell}`)}` : ''
  }`;

  const who = (
    <View style={styles.who}>
      <Avatar name={name} color={avatarColor(user.id)} size={wide ? 34 : 40} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.rowName} numberOfLines={1}>
          {name}
          {pioneer ? <Text style={styles.pioneer}>{`  ${t('admin.users.row.pioneer')}`}</Text> : null}
          {isSelf ? <Text style={styles.selfMark}>{`  ${t('admin.users.you')}`}</Text> : null}
        </Text>
        <Text style={styles.rowSub} numberOfLines={2}>
          {wide ? [user.loginName, role].filter(Boolean).join(' · ') : null}
          {!wide ? (
            <>
              {role}
              {' · '}
              <Text style={user.online ? styles.online : undefined}>{seen}</Text>
            </>
          ) : null}
          {flags.length > 0 && !wide ? <Text style={styles.flag}>{` · ${flags.join(' · ')}`}</Text> : null}
        </Text>
        {wide && flags.length > 0 ? (
          <Text style={[styles.rowSub, styles.flag]} numberOfLines={1}>
            {flags.join(' · ')}
          </Text>
        ) : null}
        {why ? (
          <Text style={[styles.rowSub, styles.why]} numberOfLines={3}>
            {why}
          </Text>
        ) : null}
        {!wide && client ? (
          <Text style={[styles.rowClient, clientWarn && styles.flag]} numberOfLines={1}>
            {client}
          </Text>
        ) : null}
      </View>
    </View>
  );

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        wide ? styles.tableRow : styles.row,
        !first && styles.rowLine,
        selected && styles.rowSelected,
        !user.isActive && { opacity: 0.6 },
        pressed && { backgroundColor: '#f8fafc' },
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {wide ? (
        <>
          <View style={{ flex: 3, minWidth: 0 }}>{who}</View>
          <Text style={[styles.td, { flex: 2 }, clientWarn && styles.flag]}>{client ?? '—'}</Text>
          <View style={{ flex: 1.3, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {bellIcon}
            {bell ? (
              <Text style={[styles.td, { color: BELL[bell].color }]} numberOfLines={2}>
                {t(`admin.users.bell.${bell}`)}
              </Text>
            ) : null}
          </View>
          <Text style={[styles.td, { flex: 1.4 }, user.online && styles.online]}>{seen}</Text>
        </>
      ) : (
        <>
          <View style={{ flex: 1, minWidth: 0 }}>{who}</View>
          {bellIcon}
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheetHint: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#475569', lineHeight: 19 },
  stageEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginHorizontal: 0,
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
  stageSection: { marginHorizontal: 0, gap: 8, marginBottom: 2 },
  stageSectionTitle: { fontFamily: 'Manrope_700Bold', fontSize: 12, letterSpacing: 0.8, color: '#64748b', textTransform: 'uppercase', marginHorizontal: 4, marginTop: 4 },
  stageList: { backgroundColor: '#ffffff', borderRadius: 16, borderWidth: 1, borderColor: '#e2e8f0', overflow: 'hidden' },
  stageRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13 },
  stageRowLine: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  stageRowIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: '#ecfeff', alignItems: 'center', justifyContent: 'center' },
  stageRowTitle: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0f172a' },
  stageRowSub: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#64748b', marginTop: 1 },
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
    marginHorizontal: 0,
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
  linkBody: { padding: 16, gap: 10 },
  linkHint: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#475569', lineHeight: 19 },
  linkError: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#dc2626' },
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  errorText: { fontFamily: 'Manrope_400Regular', color: '#991b1b', fontSize: 14 },
  empty: { fontFamily: 'Manrope_400Regular', textAlign: 'center', color: '#94a3b8', marginTop: 32, fontSize: 14 },
  helpNone: { alignItems: 'center', gap: 6, marginTop: 36, paddingHorizontal: 32 },
  helpNoneTitle: {
    fontSize: 16,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
  },
  helpNoneHint: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, lineHeight: 19, color: '#64748b', textAlign: 'center' },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  contentWide: { paddingHorizontal: 28, paddingTop: 24 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  tileWarm: { backgroundColor: '#fff7ed' },
  tileValue: { fontFamily: 'Manrope_800ExtraBold', fontSize: 22, color: '#0f172a' },
  tileValueWarm: { color: '#9a3412' },
  tileLabel: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b' },
  tileLabelWarm: { color: '#9a3412' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 14,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Manrope_400Regular',
    fontSize: 15,
    color: '#0f172a',
    paddingVertical: 10,
  },
  tabs: { flexDirection: 'row', backgroundColor: '#e2e8f0', borderRadius: 14, padding: 3 },
  tab: {
    flex: 1,
    minHeight: 40,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  tabOn: {
    backgroundColor: '#fff',
    shadowColor: '#0f172a',
    shadowOpacity: 0.08,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  tabText: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#334155', textAlign: 'center' },
  tabTextAmber: { color: '#b45309', fontFamily: 'Manrope_600SemiBold' },
  tabTextOn: { fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#fff',
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: '#0e7490', borderColor: '#0e7490' },
  chipText: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#0f172a' },
  chipTextOn: { color: '#fff', fontFamily: 'Manrope_600SemiBold' },
  adminWarn: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: '#fff7ed',
    borderWidth: 1,
    borderColor: '#fed7aa',
    borderRadius: 16,
    padding: 14,
  },
  adminWarnText: { flex: 1, fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#9a3412' },
  okCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#dcfce7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  rowLine: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  rowSelected: { backgroundColor: '#ecfeff' },
  tableRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  tableHead: { paddingVertical: 10 },
  th: { fontFamily: 'Manrope_700Bold', fontSize: 11, letterSpacing: 0.4, color: '#64748b', textTransform: 'uppercase' },
  td: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#334155' },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowName: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0f172a' },
  pioneer: { fontFamily: 'Manrope_800ExtraBold', fontSize: 11, color: '#15803d', letterSpacing: 0.4 },
  selfMark: { fontFamily: 'Manrope_600SemiBold', fontSize: 11, color: '#0369a1' },
  rowSub: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#475569' },
  online: { color: '#15803d', fontFamily: 'Manrope_600SemiBold' },
  flag: { color: '#b45309', fontFamily: 'Manrope_600SemiBold' },
  why: { color: '#92400e', marginTop: 2, lineHeight: 18 },
  rowClient: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b' },
  wideRow: { flex: 1, flexDirection: 'row' },
  panel: {
    width: 380,
    backgroundColor: '#fff',
    borderLeftWidth: 1,
    borderLeftColor: '#e2e8f0',
  },
  panelHead: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 8, paddingTop: 8 },
  panelClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  panelBody: { padding: 20, paddingTop: 0, paddingBottom: 40 },
});
