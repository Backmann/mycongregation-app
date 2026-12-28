import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { extractErrorMessage, journalApi, refusalWords, type JournalEntry } from '../../lib/api';
import { fieldLabel, readValue } from '../../lib/journal-words';
import { Sheet } from '../Sheet';

/**
 * Why a deletion cannot come back: the restore's own refusal, worded by the
 * table every refusal uses, else the journal's reason.
 */
export function restoreRefusalText(
  why: { reason: string; refusal?: { status: number; body: unknown } },
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  return (
    (why.refusal ? refusalWords(why.refusal.status, why.refusal.body) : null) ??
    t(`journal.restoreNo.${why.reason}`, {
      defaultValue: t('journal.restoreNo.refused'),
    })
  );
}

/**
 * «Вернуть как было» — shown before it is done, never instead of.
 *
 * Two things the reader needs and only the server knows: what exactly would
 * change, and whether anybody has edited the record since. The second is a
 * warning and not a wall — the elder reading a week-old entry usually knows
 * what stood there better than the app does, and that was Lionel's call.
 */
export function RevertSheet({
  entry,
  names,
  onClose,
}: {
  entry: JournalEntry;
  /** An id among the values is a person's: the window printed it bare. */
  names: Record<string, string>;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  // A deletion comes back whole, through the restore the undo bar uses
  // (3 December 2026); an edit puts fields back.
  const deletion = entry.action === 'DELETE';
  const plan = useQuery({
    queryKey: ['journal', entry.id, 'revert'],
    queryFn: () => journalApi.revertPlan(entry.id),
  });
  const apply = useMutation({
    meta: { inlineError: true },
    mutationFn: () => journalApi.revert(entry.id),
    onSuccess: async () => {
      // A deletion brought back belongs to its own screen too (the absence,
      // the task, the group): every list is asked again, not only the
      // journal (review, 3 December 2026). An edit put back likewise.
      await qc.invalidateQueries();
      onClose();
    },
  });

  const shown = (field: string, v: unknown) =>
    readValue(v, names, t, i18n.language, { entityType: entry.entityType, field }) ?? t('journal.structured');

  return (
    <Sheet
      visible
      onClose={onClose}
      variant="bottom"
      title={t(deletion ? 'journal.restoreTitle' : 'journal.revert')}
      footer={
        plan.data?.supported ? (
          <Pressable
            style={styles.revertGo}
            disabled={apply.isPending}
            onPress={() => apply.mutate()}
          >
            <Text style={styles.revertGoText}>
              {t(deletion ? 'journal.restore' : 'journal.revertDo')}
            </Text>
          </Pressable>
        ) : null
      }
    >
      {plan.isLoading ? (
        <ActivityIndicator style={{ marginVertical: 20 }} />
      ) : plan.error ? (
        <Text style={styles.revertNo}>{extractErrorMessage(plan.error)}</Text>
      ) : !plan.data?.supported ? (
        <Text style={styles.revertNo}>
          {deletion
            ? restoreRefusalText(
                { reason: plan.data?.reason ?? 'refused', refusal: plan.data?.refusal },
                t,
              )
            : (t(`journal.revertNo.${plan.data?.reason ?? 'entityNotSupported'}`, {
                  defaultValue: t('journal.revertNo.entityNotSupported'),
                }))}
        </Text>
      ) : deletion ? (
        <>
          <Text style={styles.revertNo}>{t('journal.restoreBody')}</Text>
          {apply.isError ? (
            <Text style={styles.revertNo}>
              {extractErrorMessage(apply.error)}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          {plan.data.changedAfter > 0 ? (
            <View style={styles.revertWarn}>
              <Ionicons name="alert-circle" size={16} color="#b45309" />
              <Text style={styles.revertWarnText}>
                {t('journal.revertTouchedSince', {
                  count: plan.data.changedAfter,
                })}
              </Text>
            </View>
          ) : null}
          {plan.data.fields.map((f) => (
            <View key={f.field} style={styles.change}>
              <Text style={styles.changeLabel}>
                {fieldLabel(entry.entityType, f.field, t, i18n.language)}
              </Text>
              <Text style={styles.changeValue}>
                <Text style={styles.was}>{shown(f.field, f.from)}</Text>
                {'  →  '}
                <Text style={styles.now}>{shown(f.field, f.to)}</Text>
              </Text>
            </View>
          ))}
          {apply.isError ? (
            <Text style={styles.revertNo}>
              {extractErrorMessage(apply.error)}
            </Text>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  revertWarn: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#fffbeb',
    borderColor: '#fde68a',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  revertWarnText: { fontFamily: 'Manrope_400Regular', flex: 1, fontSize: 13, color: '#92400e', lineHeight: 18 },
  revertNo: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#64748b', lineHeight: 19 },
  revertGo: {
    backgroundColor: '#0ea5e9',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  revertGoText: { color: '#fff', fontSize: 15, fontFamily: 'Manrope_700Bold' },
  change: { marginTop: 4 },
  changeLabel: {
    fontSize: 11,
    color: '#94a3b8',
    fontFamily: 'Manrope_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  changeValue: { fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#334155' },
  was: { color: '#94a3b8', textDecorationLine: 'line-through' },
  now: { color: '#0f172a', fontFamily: 'Manrope_600SemiBold' },
});
