import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Sheet } from '../Sheet';
import { WIDE_FROM } from '../../lib/screen-width';
import {
  extractErrorMessage,
  publishersApi,
  serviceReportsApi,
  type Publisher,
} from '../../lib/api';
import { reportSuccess } from '../../lib/error-bus';
import { arrivalMonths } from '../../lib/new-card-arrival';
import { monthName } from '../../lib/aux-application';
import { monthYear } from '../../lib/month-genitive';
import { invalidateMembership } from '../reports/BeforeMember';

/** YYYY-MM of today, on this device. */
function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * «Стал(а) некрещёным возвещателем» on a student's card (R-41, 10 December
 * 2026). The same card — no second one, no duplicate: his parts, history and
 * group stay with him. His ministry begins with the month of his first
 * report; «в нашем собрании с» is cleared — he came from nowhere — so that
 * report counts in the S-1. The first report may be typed in here at once.
 */
export function BecomePublisherSheet({
  publisher,
  visible,
  onClose,
}: {
  publisher: Publisher;
  visible: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const qc = useQueryClient();
  const sister = publisher.gender === 'sister';
  const g = sister ? 'sister' : 'brother';
  const months = arrivalMonths(thisMonth());
  const [month, setMonth] = useState<string | null>(null);
  const [withReport, setWithReport] = useState(true);
  const [served, setServed] = useState(true);
  const [studies, setStudies] = useState('0');
  // The month being collected cannot be the current one: a report is for a
  // month that has ended.
  const reportable = !!month && month < thisMonth();
  // The card changed but the report did not go (independent check): said
  // here, in place, with the way to file it — never lost with the sheet.
  const [reportFailed, setReportFailed] = useState<string | null>(null);

  const go = useMutation({
    meta: { inlineError: true },
    mutationFn: async () => {
      await publishersApi.becomePublisher(publisher.id, month!);
      if (withReport && reportable) {
        try {
          await serviceReportsApi.submit({
            reportMonth: month!,
            publisherId: publisher.id,
            servedThisMonth: served,
            bibleStudies: parseInt(studies || '0', 10) || 0,
          });
        } catch (e) {
          return { reportError: extractErrorMessage(e) };
        }
      }
      return { reportError: null };
    },
    onSuccess: (r) => {
      invalidateMembership(qc);
      void qc.invalidateQueries({ queryKey: ['publisher', publisher.id] });
      if (r.reportError) {
        setReportFailed(r.reportError);
        return;
      }
      reportSuccess(
        t(`publishers.become.done.${g}`, { name: publisher.displayName }),
      );
      onClose();
    },
  });

  const reportMonthWord = month ? monthName(month, i18n.language, false) : '';
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      variant={width >= WIDE_FROM ? 'centered' : 'bottom'}
      title={t(`publishers.become.title.${g}`)}
      subtitle={t('publishers.become.subtitle')}
      closeLabel={t('common.cancel')}
    >
      <View style={s.body}>
        <View style={{ gap: 8 }}>
          <Text style={s.label}>{t('publishers.become.month')}</Text>
          <View style={s.chips} accessibilityRole="radiogroup">
            {months.map((m) => {
              const on = month === m;
              return (
                <Pressable
                  key={m}
                  onPress={() => setMonth(m)}
                  style={[s.chip, on && s.chipOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  aria-checked={on}
                >
                  <Text style={[s.chipText, on && s.chipTextOn]}>
                    {monthName(m, i18n.language, false)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {month && reportable ? (
          <View style={s.report}>
            <View style={s.row}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.rowTitle}>
                  {t('publishers.become.reportNow', { month: reportMonthWord })}
                </Text>
                <Text style={s.rowSub}>{t('publishers.become.reportNowSub')}</Text>
              </View>
              <Switch
                value={withReport}
                onValueChange={setWithReport}
                accessibilityLabel={t('publishers.become.reportNow', { month: reportMonthWord })}
                aria-checked={withReport}
                accessibilityState={{ checked: withReport }}
              />
            </View>
            {withReport ? (
              <View style={s.fields}>
                <View style={s.field}>
                  <Text style={s.fieldLabel}>{t('publishers.become.served')}</Text>
                  <View style={s.yesNo} accessibilityRole="radiogroup">
                    {[true, false].map((v) => (
                      <Pressable
                        key={String(v)}
                        onPress={() => setServed(v)}
                        style={[s.yn, served === v && s.ynOn]}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: served === v }}
                        aria-checked={served === v}
                      >
                        <Text style={[s.ynText, served === v && s.ynTextOn]}>
                          {t(v ? 'common.yes' : 'common.no')}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
                <View style={s.field}>
                  <Text style={s.fieldLabel}>{t('publishers.become.studies')}</Text>
                  <TextInput
                    value={studies}
                    onChangeText={(v) => setStudies(v.replace(/\D/g, '').slice(0, 3))}
                    keyboardType="number-pad"
                    style={s.input}
                    accessibilityLabel={t('publishers.become.studies')}
                  />
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        {month ? (
          <View style={s.what}>
            <Text style={s.kicker}>{t('publishers.become.whatTitle')}</Text>
            {[
              t('publishers.become.what1', { month: monthYear(month, i18n.language) }),
              t('publishers.become.what2', { month: monthYear(month, i18n.language) }),
              t('publishers.become.what3'),
            ].map((line) => (
              <View key={line} style={s.whatRow}>
                <Ionicons name="checkmark" size={16} color="#0f766e" aria-hidden />
                <Text style={s.whatText}>{line}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={s.hint}>{t('publishers.become.pickMonth')}</Text>
        )}

        {go.isError ? <Text style={s.error}>{extractErrorMessage(go.error)}</Text> : null}
        {reportFailed ? (
          <View style={s.failed} accessibilityRole="alert">
            <Text style={s.failedTitle}>
              {t('publishers.become.reportFailed', { month: reportMonthWord })}
            </Text>
            <Text style={s.failedBody}>{reportFailed}</Text>
            <Pressable
              onPress={() => {
                onClose();
                router.push(
                  `/service-reports/new?publisherId=${publisher.id}&reportMonth=${month}` as never,
                );
              }}
              style={({ pressed }) => [s.confirm, pressed && { opacity: 0.85 }]}
              accessibilityRole="button"
            >
              <Text style={s.confirmText}>{t('publishers.become.fileReport')}</Text>
            </Pressable>
          </View>
        ) : null}
        {reportFailed ? null : (
        <Pressable
          onPress={() => go.mutate()}
          disabled={!month || go.isPending}
          style={({ pressed }) => [
            s.confirm,
            !month && s.confirmOff,
            pressed && { opacity: 0.85 },
          ]}
          accessibilityRole="button"
          accessibilityState={{ disabled: !month || go.isPending }}
        >
          {go.isPending ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={[s.confirmText, !month && s.confirmTextOff]}>
              {t('publishers.become.confirm')}
            </Text>
          )}
        </Pressable>
        )}
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  body: { gap: 16, paddingBottom: 8 },
  label: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#0f172a' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: '#0e7490', borderColor: '#0e7490' },
  chipText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#0f172a' },
  chipTextOn: { color: '#fff' },
  report: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 14,
    padding: 12,
    gap: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowTitle: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#0f172a' },
  rowSub: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b', marginTop: 2 },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: {
    flexGrow: 1,
    flexBasis: 140,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    padding: 10,
    gap: 6,
  },
  fieldLabel: { fontFamily: 'Manrope_600SemiBold', fontSize: 12, color: '#64748b' },
  yesNo: { flexDirection: 'row', gap: 6 },
  yn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ynOn: { backgroundColor: '#0f766e', borderColor: '#0f766e' },
  ynText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#334155' },
  ynTextOn: { color: '#fff' },
  input: {
    minHeight: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 10,
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 16,
    color: '#0f172a',
  },
  what: { gap: 6 },
  kicker: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 11,
    letterSpacing: 0.6,
    color: '#64748b',
    textTransform: 'uppercase',
  },
  whatRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  whatText: { flex: 1, fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#334155' },
  hint: { fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#64748b' },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c' },
  failed: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  failedTitle: { fontFamily: 'Manrope_800ExtraBold', fontSize: 14, color: '#991b1b' },
  failedBody: { fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#7f1d1d' },
  confirm: {
    minHeight: 52,
    borderRadius: 14,
    backgroundColor: '#0f766e',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmOff: { backgroundColor: '#e2e8f0' },
  confirmText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: '#fff' },
  confirmTextOff: { color: '#64748b' },
});
