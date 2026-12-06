import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Redirect, router } from 'expo-router';
import {
  NotificationCategory,
  NotificationReachRow,
  notificationsApi,
} from '../../../lib/api';
import { usePermissions } from '../../../lib/permissions';
import { LoadError } from '../../../components/LoadError';
import { failsScreen } from '../../../lib/screen-failure';

/**
 * Who the congregation's notifications reach — and why not the rest.
 *
 * «Брату не пришло» could be answered, until now, only by a query against the
 * database. The list is ordered the way one would go and speak to people:
 * whoever cannot be reached and has a part coming is at the top, and each line
 * says the cause in words that tell what to do about it.
 *
 * For an administrator only: it names people and what their devices do.
 */
export default function NotificationReachScreen() {
  const { t, i18n } = useTranslation();
  const perms = usePermissions();
  const query = useQuery({
    throwOnError: failsScreen,
    queryKey: ['notifications', 'reach'],
    queryFn: () => notificationsApi.reach(),
    enabled: perms.isAdmin,
  });
  // How much the congregation was told (R-42): counts only. A failure here
  // leaves the list itself standing.
  const volume = useQuery({
    queryKey: ['notifications', 'volume'],
    queryFn: () => notificationsApi.volume(),
    enabled: perms.isAdmin,
  });

  if (!perms.isAdmin) return <Redirect href="/profile" />;
  if (query.isError && !query.data) {
    return <LoadError onRetry={() => query.refetch()} />;
  }
  const data = query.data;
  if (!data) return <View style={s.container} />;

  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'short',
    });

  const platformOf = (r: NotificationReachRow): string | null => {
    if (!r.platform) return null;
    const key = `${r.platform}_${r.clientKind ?? 'browser'}`;
    const known = [
      'android_app',
      'android_browser',
      'ios_browser',
      'ios_app',
      'mac_browser',
      'windows_browser',
    ];
    // A device we cannot name says nothing worth a line of its own.
    return known.includes(key) ? t(`notifyDevice.reach.platform.${key}`) : null;
  };

  const lineOf = (r: NotificationReachRow): string => {
    const parts: string[] = [];
    if (r.reason) {
      parts.push(t(`notifyDevice.reach.reasons.${r.reason}`));
      // The device matters only where it explains the cause.
      const platform = platformOf(r);
      if (platform && r.reason !== 'no_login' && r.reason !== 'never_opened') {
        parts.push(platform);
      }
    } else {
      const platform = platformOf(r);
      if (platform) parts.push(platform);
    }
    if (r.upcoming > 0) {
      parts.push(t('notifyDevice.reach.upcoming', { count: r.upcoming }));
    }
    if (r.lastTest) {
      parts.push(
        t(
          r.lastTest.status === 'sent'
            ? 'notifyDevice.reach.lastTest'
            : 'notifyDevice.reach.lastTestFailed',
          { date: day(r.lastTest.at) },
        ),
      );
    }
    return parts.join(' · ');
  };

  // What to do about it (R-40): a letter already stands in, there is no
  // address to write to, or there is no login and so no road at all.
  const remedyOf = (
    r: NotificationReachRow,
  ): { text: string; warn: boolean; card: boolean } | null => {
    if (r.receives) return null;
    if (!r.hasLogin) {
      return { text: t('notifyDevice.reach.nothingAtAll'), warn: true, card: true };
    }
    return r.letters
      ? { text: t('notifyDevice.reach.byLetter'), warn: false, card: false }
      : { text: t('notifyDevice.reach.noMail'), warn: true, card: true };
  };

  const v = volume.data;
  const volumeRows: (NotificationCategory | 'other')[] = [
    'assignments',
    'cleaning',
    'ministry',
    'events',
    'reports',
    'admin',
    'other',
  ];
  const volumeMax = v
    ? Math.max(1, ...volumeRows.map((k) => v.byCategory[k] ?? 0))
    : 1;

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      <View style={s.summary}>
        <Text style={s.summaryTitle}>
          {t('notifyDevice.reach.summary', {
            receiving: data.receiving,
            total: data.total,
          })}
        </Text>
        <Text style={s.summarySub}>
          {data.unreachable === 0
            ? t('notifyDevice.reach.allGood')
            : t('notifyDevice.reach.summaryRest', {
                count: data.unreachable,
                parts: data.unreachableWithParts,
              })}
        </Text>
      </View>

      {v ? (
        <View style={s.summary}>
          <Text style={s.summaryTitle}>
            {t('notifyDevice.reach.volumeTitle', { days: v.days })}
          </Text>
          <View style={s.metrics}>
            <View style={s.metric}>
              <Text style={s.metricLabel}>{t('notifyDevice.reach.sent')}</Text>
              <Text style={s.metricValue}>{v.total}</Text>
            </View>
            <View style={s.metric}>
              <Text style={s.metricLabel}>
                {t('notifyDevice.reach.undelivered')}
              </Text>
              <Text style={s.metricValue}>{v.undelivered}</Text>
            </View>
          </View>
          {volumeRows
            .filter((k) => (v.byCategory[k] ?? 0) > 0)
            .map((k) => (
              <View key={k} style={s.barRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.barLabel}>
                    {t(`notifyDevice.reach.categories.${k}`)}
                  </Text>
                  <View style={s.barTrack}>
                    <View
                      style={[
                        s.bar,
                        { width: `${Math.round((v.byCategory[k] / volumeMax) * 100)}%` },
                      ]}
                    />
                  </View>
                </View>
                <Text style={s.barValue}>{v.byCategory[k]}</Text>
              </View>
            ))}
          {v.people > 0 ? (
            <Text style={s.summarySub}>
              {t('notifyDevice.reach.perPerson', {
                average: v.averagePerPerson.toLocaleString(i18n.language),
                most: v.mostForOne,
              })}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={s.card}>
        {data.rows.map((r, idx) => (
          <View key={r.publisherId} style={[s.row, idx > 0 && s.rowDivided]}>
            <View style={{ flex: 1 }}>
              <Text style={s.name}>{r.displayName}</Text>
              <Text style={s.line}>{lineOf(r)}</Text>
              {(() => {
                const remedy = remedyOf(r);
                if (!remedy) return null;
                return (
                  <>
                    <Text style={[s.remedy, remedy.warn ? s.remedyWarn : s.remedyOk]}>
                      {remedy.text}
                    </Text>
                    {remedy.card ? (
                      <Pressable
                        onPress={() =>
                          router.push(`/publishers/${r.publisherId}` as never)
                        }
                        accessibilityRole="button"
                        style={({ pressed }) => [s.cardButton, pressed && { opacity: 0.7 }]}
                      >
                        <Text style={s.cardButtonText}>
                          {t('notifyDevice.reach.openCard')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                );
              })()}
            </View>
            <View style={[s.pill, r.receives ? s.pillOk : s.pillNo]}>
              <Text
                style={[s.pillText, r.receives ? s.pillTextOk : s.pillTextNo]}
              >
                {t(r.receives ? 'notifyDevice.reach.yes' : 'notifyDevice.reach.no')}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  content: { padding: 16, gap: 12 },
  summary: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  summaryTitle: {
    fontSize: 16,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
  },
  summarySub: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#64748b', lineHeight: 19 },
  card: { backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 14 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  rowDivided: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e2e8f0',
  },
  name: {
    fontSize: 15,
    color: '#0f172a',
    fontFamily: 'Manrope_600SemiBold',
  },
  line: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#64748b', marginTop: 2, lineHeight: 17 },
  remedy: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, marginTop: 3, lineHeight: 17 },
  remedyWarn: { color: '#b45309' },
  remedyOk: { color: '#15803d' },
  cardButton: {
    alignSelf: 'flex-start',
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  cardButtonText: { fontFamily: 'Manrope_600SemiBold', fontSize: 12.5, color: '#0369a1' },
  metrics: { flexDirection: 'row', gap: 8, marginTop: 6, marginBottom: 4 },
  metric: { flex: 1, backgroundColor: '#f1f5f9', borderRadius: 10, padding: 10 },
  metricLabel: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b' },
  metricValue: { fontFamily: 'Manrope_700Bold', fontSize: 20, color: '#0f172a' },
  barRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, marginTop: 6 },
  barLabel: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#475569', marginBottom: 3 },
  barTrack: { height: 6, borderRadius: 3, backgroundColor: '#e2e8f0', overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3, backgroundColor: '#0ea5e9' },
  barValue: { fontFamily: 'Manrope_600SemiBold', fontSize: 12.5, color: '#0f172a', minWidth: 28, textAlign: 'right' },
  pill: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  pillOk: { backgroundColor: '#dcfce7' },
  pillNo: { backgroundColor: '#fee2e2' },
  pillText: { fontSize: 11.5, fontFamily: 'Manrope_600SemiBold' },
  pillTextOk: { color: '#166534' },
  pillTextNo: { color: '#b91c1c' },
});
