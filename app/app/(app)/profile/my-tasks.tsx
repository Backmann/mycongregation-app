import { View, Text, ScrollView, StyleSheet, ActivityIndicator, Pressable } from 'react-native';
import { taskTitle } from '../../../lib/task-title';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { ElderTask, extractErrorMessage, meApi } from '../../../lib/api';
import { LoadFailure } from '../../../components/LoadFailure';
import { dayLabel } from '../../../lib/day-label';
import { failsScreen } from '../../../lib/screen-failure';
import { useUndo } from '../../../lib/undo';
import { recipientTitle, shortName } from '../../../lib/task-recipients';

/**
 * What has been put on me — and my own «Сделано» (R-12, 4 December 2026).
 *
 * The elders' section stays the elders': a brother has no business reading
 * what the body is working through. But a task given to him is his to do,
 * and until now he could not even say he had done it — only an elder could
 * close it, and on the live site not one task was ever closed by the one who
 * did it. So the doer marks it himself, with «Отменить» for a slip; the body
 * sees who and when, and may reopen it.
 *
 * His part is what he is reached through: his own name, his group, his
 * office. Where each recipient marks its own, the task stays here until all
 * have, with his part shown done; where one is enough, his «Сделано» closes
 * it for everybody.
 */
export default function MyTasksScreen() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const offerUndo = useUndo();

  const query = useQuery({
    throwOnError: failsScreen,
    queryKey: ['me', 'tasks'],
    queryFn: () => meApi.tasks(),
  });

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['me', 'tasks'] });
    await qc.invalidateQueries({ queryKey: ['me', 'pending'] });
    await qc.invalidateQueries({ queryKey: ['tasks'] });
  };

  const undo = useMutation({
    meta: { inlineError: true },
    mutationFn: (v: { id: string; keys?: string[] }) => meApi.taskUndone(v.id, v.keys),
    onSettled: refresh,
  });
  const done = useMutation({
    meta: { inlineError: true },
    mutationFn: (id: string) => meApi.taskDone(id),
    onSuccess: async (task) => {
      await refresh();
      offerUndo({
        message:
          task.status === 'done' ? t('tasks.mine.doneClosed') : t('tasks.mine.doneMine'),
        // Only what this press marked — not a part marked earlier.
        undo: () => undo.mutateAsync({ id: task.id, keys: task.marked }),
        icon: 'checkmark-circle-outline',
      });
    },
  });

  const today = dayjs().format('YYYY-MM-DD');
  const fmt = (iso: string) => dayLabel(iso, i18n.language, today);

  const titleOf = (task: ElderTask): string => taskTitle(task, t, i18n.language);

  const when = (task: ElderTask): string => {
    if (!task.dueDate) return '';
    const days = dayjs(task.dueDate).diff(dayjs(today), 'day');
    if (days < 0) return t('tasks.lateByDays', { count: -days });
    if (days === 0) return t('tasks.dueToday');
    if (days === 1) return t('tasks.dueTomorrow');
    if (days <= 7) return t('tasks.dueInDays', { count: days });
    return fmt(task.dueDate) + (task.dueTime ? ` · ${task.dueTime}` : '');
  };

  /**
   * «Группа 2» — what his «Сделано» is for, when it is not just his name:
   * the parts still open, or, once done, all of them.
   */
  const forWhat = (task: ElderTask): string | null => {
    const all = (task.recipients ?? []).filter((r) => task.mine?.includes(r.key));
    const open = all.filter((r) => !r.done);
    const mine = task.myDone || open.length === 0 ? all : open;
    if (mine.length === 0 || mine.every((r) => r.kind === 'publisher')) return null;
    return mine
      .filter((r) => r.kind !== 'publisher')
      .map((r) => recipientTitle(r, t))
      .join(', ');
  };

  /** Who else it is for, and how it counts as done. */
  const others = (task: ElderTask): string => {
    const list = (task.recipients ?? []).filter((r) => !task.mine?.includes(r.key));
    if (list.length === 0) return '';
    const names = list
      .map((r) =>
        r.kind === 'publisher'
          ? shortName(r.publisher)
          : recipientTitle(r, t),
      )
      .filter(Boolean)
      .join(', ');
    const rule =
      task.completion === 'each' ? t('tasks.completion.eachShort') : t('tasks.completion.anyShort');
    return t('tasks.mine.alsoFor', { names, rule });
  };

  /** «Группа 1 — уже отмечено» — the parts marked, where each marks its own. */
  const othersDone = (task: ElderTask): string[] =>
    task.completion === 'each'
      ? (task.recipients ?? [])
          // Every part already marked — his own office too, when he is
          // reached through several and has not finished all of them.
          .filter((r) => r.done && (!task.myDone || !task.mine?.includes(r.key)))
          .map((r) => t('tasks.mine.otherDone', { name: recipientTitle(r, t) }))
      : [];

  if (query.isLoading) {
    return <ActivityIndicator style={{ marginTop: 40 }} />;
  }
  if (query.error) {
    return <LoadFailure error={query.error} onRetry={() => query.refetch()} />;
  }

  const tasks = query.data ?? [];
  const failed = done.error ?? undo.error;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {tasks.length === 0 ? (
        <Text style={styles.empty}>{t('tasks.noneMine')}</Text>
      ) : (
        tasks.map((task) => {
          const late = !!task.dueDate && task.dueDate < today && !task.myDone;
          const part = forWhat(task);
          const also = others(task);
          const busy =
            (done.isPending && done.variables === task.id) ||
            (undo.isPending && undo.variables?.id === task.id);
          return (
            <View key={task.id} style={[styles.card, late && styles.cardLate]}>
              <Text style={styles.title}>{titleOf(task)}</Text>
              {when(task) || part ? (
                <View style={styles.whenRow}>
                  <Ionicons name="time-outline" size={14} color={late ? '#A32D2D' : '#64748b'} />
                  <Text style={[styles.when, late && styles.whenLate]}>
                    {[part, when(task)].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              ) : null}
              {also ? <Text style={styles.also}>{also}</Text> : null}
              {task.details ? <Text style={styles.details}>{task.details}</Text> : null}
              {othersDone(task).map((line) => (
                <View key={line} style={styles.otherRow}>
                  <Ionicons name="checkmark-circle" size={14} color="#15803d" />
                  <Text style={styles.otherText}>{line}</Text>
                </View>
              ))}

              {task.myDone ? (
                <View style={styles.doneState}>
                  <Ionicons name="checkmark-circle" size={18} color="#15803d" />
                  <Text style={styles.doneStateText}>
                    {part ? t('tasks.mine.partDoneFor', { what: part }) : t('tasks.mine.partDone')}
                  </Text>
                  <Pressable
                    // The card takes back the whole of his part.
                    onPress={() => undo.mutate({ id: task.id })}
                    disabled={busy}
                    hitSlop={8}
                    accessibilityRole="button"
                  >
                    <Text style={styles.undoLink}>{t('common.undo')}</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  onPress={() => done.mutate(task.id)}
                  disabled={busy}
                  style={({ pressed }) => [styles.doneBtn, (pressed || busy) && { opacity: 0.75 }]}
                  accessibilityRole="button"
                  testID={`my-task-done-${task.id}`}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Ionicons name="checkmark" size={18} color="#fff" />
                  )}
                  <Text style={styles.doneBtnText}>
                    {part ? t('tasks.mine.markFor', { what: part }) : t('tasks.mine.mark')}
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })
      )}
      {failed ? <Text style={styles.error}>{extractErrorMessage(failed)}</Text> : null}
      {tasks.length > 0 ? <Text style={styles.note}>{t('tasks.mine.note')}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  content: { padding: 16, gap: 10, paddingBottom: 40 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e8edf3',
  },
  cardLate: { borderColor: '#F09595' },
  title: {
    fontSize: 15,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
    lineHeight: 21,
  },
  whenRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  when: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b', flexShrink: 1 },
  whenLate: { color: '#A32D2D' },
  also: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#64748b', marginTop: 4, lineHeight: 18 },
  details: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, color: '#475569', lineHeight: 19, marginTop: 8 },
  otherRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  otherText: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: '#15803d', flexShrink: 1 },
  doneBtn: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0e7490',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  doneBtnText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#fff', flexShrink: 1 },
  doneState: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#f0fdf4',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  doneStateText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: '#166534' },
  undoLink: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#0e7490', textTransform: 'uppercase' },
  error: { fontFamily: 'Manrope_500Medium', fontSize: 13, color: '#A32D2D', textAlign: 'center' },
  empty: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#64748b', textAlign: 'center', marginTop: 32 },
  note: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#94a3b8', marginTop: 6, lineHeight: 18 },
});
