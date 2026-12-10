import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Sheet } from '../Sheet';
import { WIDE_FROM } from '../../lib/screen-width';
import {
  extractErrorMessage,
  publishersApi,
  serviceReportsApi,
  type BeforeMemberCard,
} from '../../lib/api';
import { usePermissions } from '../../lib/permissions';
import { reportSuccess } from '../../lib/error-bus';
import { memberSinceFix } from '../../lib/new-card-arrival';
import { monthGenitive, monthYear } from '../../lib/month-genitive';

/**
 * Cards whose reports begin before «в нашем собрании с» (R-41, 10 December
 * 2026) — for the secretary's «Нужно сделать». Such a report is left out of
 * the S-1. Either the month is wrong (a new publisher, made «с нами с этого
 * месяца»), or it is right (a transfer whose earlier months stay with the
 * old congregation): the secretary says which, in one tap.
 */
export function useBeforeMember() {
  const { canEditPublishers } = usePermissions();
  const q = useQuery({
    queryKey: ['service-reports', 'before-member'],
    queryFn: () => serviceReportsApi.beforeMember(),
    enabled: canEditPublishers,
    staleTime: 5 * 60 * 1000,
  });
  return canEditPublishers ? (q.data ?? []) : [];
}

/** Everything that counts people for a month, asked again after a decision. */
export function invalidateMembership(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ['service-reports'] });
  void qc.invalidateQueries({ queryKey: ['publishers'] });
  void qc.invalidateQueries({ queryKey: ['publisher'] });
}

export function BeforeMemberSheet({
  visible,
  onClose,
  cards,
}: {
  visible: boolean;
  onClose: () => void;
  cards: BeforeMemberCard[];
}) {
  const { t, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const qc = useQueryClient();
  const month = (ym: string) => monthYear(ym, i18n.language);
  const fix = useMutation({
    mutationFn: (c: BeforeMemberCard) =>
      publishersApi.update(c.publisherId, {
        memberSince: memberSinceFix(c.firstReportMonth),
      }),
    onSuccess: (_d, c) => {
      reportSuccess(
        t('reports.beforeMember.fixed', {
          name: c.name,
          month: monthGenitive(c.firstReportMonth, i18n.language),
        }),
      );
      invalidateMembership(qc);
    },
  });
  const ok = useMutation({
    mutationFn: (c: BeforeMemberCard) => serviceReportsApi.beforeMemberOk(c.publisherId),
    onSuccess: (_d, c) => {
      reportSuccess(t('reports.beforeMember.kept', { name: c.name }));
      invalidateMembership(qc);
    },
  });
  const busy = (c: BeforeMemberCard) =>
    (fix.isPending && fix.variables?.publisherId === c.publisherId) ||
    (ok.isPending && ok.variables?.publisherId === c.publisherId);
  const error = fix.error ?? ok.error;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      variant={width >= WIDE_FROM ? 'centered' : 'bottom'}
      title={t('reports.beforeMember.title')}
      subtitle={t('reports.beforeMember.subtitle')}
    >
      <View style={s.list}>
        {cards.length === 0 ? (
          <Text style={s.done}>{t('reports.beforeMember.none')}</Text>
        ) : null}
        {cards.map((c) => (
          <View key={c.publisherId} style={s.card}>
            <View style={s.head}>
              <View style={s.icon} aria-hidden>
                <Ionicons name="document-text-outline" size={18} color="#b45309" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.name}>{c.name}</Text>
                <Text style={s.line}>
                  {t('reports.beforeMember.line', {
                    report: month(c.firstReportMonth),
                    since: monthGenitive(c.memberSince, i18n.language),
                  })}
                </Text>
              </View>
            </View>
            {busy(c) ? (
              <ActivityIndicator style={{ marginVertical: 12 }} />
            ) : (
              <View style={s.buttons}>
                <Pressable
                  onPress={() => fix.mutate(c)}
                  style={({ pressed }) => [s.primary, pressed && { opacity: 0.85 }]}
                  accessibilityRole="button"
                >
                  <Text style={s.primaryText}>
                    {t('reports.beforeMember.fix', {
                      month: monthGenitive(c.firstReportMonth, i18n.language),
                    })}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => ok.mutate(c)}
                  style={({ pressed }) => [s.second, pressed && { backgroundColor: '#f8fafc' }]}
                  accessibilityRole="button"
                >
                  <Text style={s.secondText}>{t('reports.beforeMember.keep')}</Text>
                </Pressable>
              </View>
            )}
          </View>
        ))}
        {error ? <Text style={s.error}>{extractErrorMessage(error)}</Text> : null}
        <Text style={s.fine}>{t('reports.beforeMember.fine')}</Text>
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  list: { gap: 12, paddingBottom: 8 },
  done: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#047857' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#fde68a',
    padding: 14,
    gap: 12,
  },
  head: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#fef3c7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: '#0f172a' },
  line: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 13,
    lineHeight: 19,
    color: '#475569',
    marginTop: 2,
  },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  primary: {
    flexGrow: 1,
    flexBasis: 150,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#0f766e',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  primaryText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 14, color: '#fff', textAlign: 'center' },
  second: {
    flexGrow: 1,
    flexBasis: 150,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  secondText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#334155', textAlign: 'center' },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c' },
  fine: { fontFamily: 'Manrope_400Regular', fontSize: 12, lineHeight: 17, color: '#64748b' },
});

/**
 * On the report screen, filing for someone else (R-41): the month comes
 * before his «в нашем собрании с», so the report would not count in the S-1.
 * Said before saving, not after; the secretary settles it here in one tap,
 * anyone else is told whom to ask.
 */
export function NotYetMemberWarning({
  publisherId,
  reportMonth,
  memberSince,
}: {
  publisherId: string;
  /** YYYY-MM or YYYY-MM-DD */
  reportMonth: string;
  /** YYYY-MM; null for one who may not read the card's dates. */
  memberSince: string | null;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { canEditPublishers } = usePermissions();
  const report = monthGenitive(reportMonth, i18n.language);
  const since = memberSince ? monthGenitive(memberSince, i18n.language) : null;
  const fix = useMutation({
    mutationFn: () =>
      publishersApi.update(publisherId, { memberSince: memberSinceFix(reportMonth) }),
    onSuccess: () => {
      reportSuccess(t('reports.notYetMember.fixedShort', { month: report }));
      void qc.invalidateQueries({ queryKey: ['report-form'] });
      invalidateMembership(qc);
    },
  });
  const keep = useMutation({
    mutationFn: () => serviceReportsApi.beforeMemberOk(publisherId),
    onSuccess: () => {
      reportSuccess(t('reports.notYetMember.keptShort'));
      invalidateMembership(qc);
    },
  });
  const busy = fix.isPending || keep.isPending;
  return (
    <View style={w.box} accessibilityRole="alert">
      <View style={w.head}>
        <View style={w.icon} aria-hidden>
          <Ionicons name="alert-circle-outline" size={18} color="#fff" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={w.title}>
            {t('reports.notYetMember.title', { month: monthYear(reportMonth, i18n.language) })}
          </Text>
          <Text style={w.body}>
            {since
              ? t('reports.notYetMember.body', { since })
              : t('reports.notYetMember.bodyNoMonth')}
          </Text>
        </View>
      </View>
      {canEditPublishers && since ? (
        keep.isSuccess ? (
          <Text style={w.body}>{t('reports.notYetMember.keptShort')}</Text>
        ) : busy ? (
          <ActivityIndicator style={{ marginVertical: 8 }} />
        ) : (
          <>
            <Text style={w.ask}>{t('reports.notYetMember.ask')}</Text>
            <Pressable
              onPress={() => fix.mutate()}
              style={({ pressed }) => [w.primary, pressed && { opacity: 0.85 }]}
              accessibilityRole="button"
            >
              <Text style={s.primaryText}>{t('reports.notYetMember.fix', { month: report })}</Text>
            </Pressable>
            <Pressable
              onPress={() => keep.mutate()}
              style={({ pressed }) => [w.second, pressed && { backgroundColor: '#fffbeb' }]}
              accessibilityRole="button"
            >
              <Text style={w.secondText}>
                {t('reports.notYetMember.keep', { month: monthYear(reportMonth, i18n.language) })}
              </Text>
            </Pressable>
            <Text style={w.fine}>{t('reports.notYetMember.fine')}</Text>
          </>
        )
      ) : (
        <Text style={w.fine}>{t('reports.notYetMember.askSecretary')}</Text>
      )}
      {fix.error || keep.error ? (
        <Text style={s.error}>{extractErrorMessage(fix.error ?? keep.error)}</Text>
      ) : null}
    </View>
  );
}

const w = StyleSheet.create({
  box: {
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fcd34d',
    borderRadius: 16,
    padding: 14,
    gap: 10,
    marginBottom: 16,
  },
  head: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  icon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#d97706',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: '#78350f' },
  body: { fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#92400e', marginTop: 2 },
  ask: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#78350f' },
  primary: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: '#0f766e',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  second: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#fcd34d',
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  secondText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#78350f', textAlign: 'center' },
  fine: { fontFamily: 'Manrope_400Regular', fontSize: 12, lineHeight: 17, color: '#92400e' },
});
