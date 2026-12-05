import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { KeyboardScroll } from '../../../components/KeyboardScroll';
import { LoadFailure } from '../../../components/LoadFailure';
import { NoAccess } from '../../../components/NoAccess';
import { DateField } from '../../../components/DateField';
import { extractErrorMessage, territoriesApi, type TerritoryReconcile } from '../../../lib/api';
import { failsScreen } from '../../../lib/screen-failure';
import { daysBetween } from '../../../lib/desk';
import { addDaysISO, formatDayShort, formatMonthYear } from '../../../lib/territory-view';
import { BRAND, INK, LINE, MUTED } from '../../../components/reports/ReportBits';

type Line = TerritoryReconcile['lines'][number];
type Kind = 'held' | 'worked' | 'back';
interface Answer {
  kind: Kind;
  /** The new day it is due, or the day (a month's first) it ended. */
  day: string;
  monthOnly: boolean;
  /** For «Отменить» of «Ещё у него»: the day it was due before. */
  wasDue: string | null;
}

const LATE = '#c2410c';

/**
 * «Сверка перенесённых записей» (4 December 2026, R-68; mockup board 5):
 * the open lines that came over from the paper S-13 with their day passed,
 * or with none written. The territory servant asks the holder and answers
 * each: still with him (a new day), worked, or back — on a day, or only
 * the month when that is all anyone remembers. Nothing is sent to the
 * holders; every answer can be taken back here, and all of it shows in
 * «Что происходит».
 */
export default function TerritoryReconcileScreen() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const qc = useQueryClient();
  const accessQ = useQuery({
    queryKey: ['territories', 'access'],
    queryFn: () => territoriesApi.access(),
    throwOnError: failsScreen,
  });
  const open = !!accessQ.data?.keeps && !!accessQ.data?.verified;
  const q = useQuery({
    queryKey: ['territories', 'reconcile'],
    queryFn: () => territoriesApi.reconcile(),
    enabled: open,
    throwOnError: failsScreen,
  });
  // The lines as they were when the screen opened: an answered one leaves
  // the server's list, and stays here with its answer and «Отменить».
  const [lines, setLines] = useState<Line[] | null>(null);
  useEffect(() => {
    if (!q.data) return;
    setLines((had) => {
      if (!had) return q.data.lines;
      const known = new Set(had.map((l) => l.assignmentId));
      return [...had, ...q.data.lines.filter((l) => !known.has(l.assignmentId))];
    });
  }, [q.data]);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [openId, setOpenId] = useState<string | null>(null);

  if (accessQ.isLoading || (open && (q.isLoading || (q.data && !lines)))) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={BRAND} />
      </View>
    );
  }
  if (accessQ.error) return <LoadFailure error={accessQ.error} onRetry={() => accessQ.refetch()} />;
  if (!open) return <NoAccess />;
  if (q.error || !q.data || !lines) return <LoadFailure error={q.error} onRetry={() => q.refetch()} />;
  const today = q.data.today;
  const done = Object.values(answers);
  const count = (k: Kind) => done.filter((a) => a.kind === k).length;

  return (
    <KeyboardScroll style={s.screen} contentContainerStyle={s.content}>
      <View style={s.lead}>
        <Text style={s.leadText}>{t('territories.reconcile.lead')}</Text>
      </View>
      {lines.length ? (
        <View style={s.progress}>
          <Text style={s.progressBig}>
            {t('territories.reconcile.progress', { done: done.length, total: lines.length })}
          </Text>
          {done.length ? (
            <Text style={s.sub}>
              {[
                count('held') ? t('territories.reconcile.countHeld', { count: count('held') }) : null,
                count('worked') ? t('territories.reconcile.countWorked', { count: count('worked') }) : null,
                count('back') ? t('territories.reconcile.countBack', { count: count('back') }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          ) : null}
          <View style={s.bar}>
            <View style={[s.barFill, { width: `${Math.round((done.length * 100) / lines.length)}%` }]} />
          </View>
        </View>
      ) : (
        <View style={s.card}>
          <Text style={s.muted}>{t('territories.reconcile.none')}</Text>
        </View>
      )}

      {lines.map((l) => (
        <LineCard
          key={l.assignmentId}
          line={l}
          today={today}
          lang={lang}
          answer={answers[l.assignmentId] ?? null}
          expanded={openId === l.assignmentId}
          onExpand={() => setOpenId(openId === l.assignmentId ? null : l.assignmentId)}
          onAnswered={(a) => {
            setAnswers((m) => ({ ...m, [l.assignmentId]: a }));
            setOpenId(null);
            void qc.invalidateQueries({ queryKey: ['territories'] });
          }}
          onUndone={() => {
            setAnswers((m) => {
              const { [l.assignmentId]: _gone, ...rest } = m;
              return rest;
            });
            void qc.invalidateQueries({ queryKey: ['territories'] });
          }}
        />
      ))}

      <View style={s.note}>
        <Ionicons name="notifications-outline" size={15} color={MUTED} style={{ marginTop: 1 }} />
        <Text style={s.noteText}>{t('territories.reconcile.weekly')}</Text>
      </View>
    </KeyboardScroll>
  );
}

function LineCard({
  line,
  today,
  lang,
  answer,
  expanded,
  onExpand,
  onAnswered,
  onUndone,
}: {
  line: Line;
  today: string;
  lang: string;
  answer: Answer | null;
  expanded: boolean;
  onExpand: () => void;
  onAnswered: (a: Answer) => void;
  onUndone: () => void;
}) {
  const { t } = useTranslation();
  const day = (iso: string) => formatDayShort(iso, lang);
  const [kind, setKind] = useState<Kind>('worked');
  // Worked or back: the day it was due is the likeliest, if it came.
  const likely = line.dueOn && line.dueOn <= today && line.dueOn >= line.assignedOn ? line.dueOn : today;
  const [endDay, setEndDay] = useState(likely);
  const [monthOnly, setMonthOnly] = useState(false);
  const [newDue, setNewDue] = useState(addDaysISO(today, 30));
  const [error, setError] = useState<string | null>(null);
  const firstOf = (iso: string) => `${iso.slice(0, 7)}-01`;

  const save = useMutation({
    mutationFn: async (): Promise<Answer> => {
      if (kind === 'held') {
        await territoriesApi.editAssignment(line.assignmentId, { dueOn: newDue });
        return { kind, day: newDue, monthOnly: false, wasDue: line.dueOn };
      }
      const on = monthOnly ? firstOf(endDay) : endDay;
      const body = monthOnly ? { monthOnly: true } : {};
      const r =
        kind === 'worked'
          ? await territoriesApi.complete(line.assignmentId, { completedOn: on, ...body })
          : await territoriesApi.giveBack(line.assignmentId, { returnedOn: on, ...body });
      return {
        kind,
        day: (kind === 'worked' ? r.completedOn : r.returnedOn) ?? on,
        monthOnly,
        wasDue: line.dueOn,
      };
    },
    onSuccess: (a) => {
      setError(null);
      onAnswered(a);
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });
  const undo = useMutation({
    mutationFn: () =>
      answer?.kind === 'held'
        ? territoriesApi.editAssignment(line.assignmentId, { dueOn: answer.wasDue })
        : // The server's undo: the line from paper may end years back,
          // past what a correction may reach (independent review).
          territoriesApi.unend(line.assignmentId),
    onSuccess: () => {
      setError(null);
      onUndone();
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });

  const late = line.dueOn ? daysBetween(line.dueOn, today) : null;
  const shown = (a: Answer) => (a.monthOnly ? formatMonthYear(a.day, lang) : day(a.day));

  if (answer) {
    return (
      <View style={[s.card, s.answered]}>
        <Ionicons name="checkmark-circle" size={20} color="#15803d" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.number}>{line.number}</Text>
          <Text style={s.sub}>
            {answer.kind === 'held'
              ? t('territories.reconcile.doneHeld', { name: line.holderName, date: day(answer.day) })
              : t(answer.kind === 'worked' ? 'territories.reconcile.doneWorked' : 'territories.reconcile.doneBack', {
                  date: shown(answer),
                })}
          </Text>
          {error ? <Text style={s.error}>{error}</Text> : null}
        </View>
        <Pressable
          onPress={() => undo.mutate()}
          disabled={undo.isPending}
          hitSlop={8}
          accessibilityRole="button"
        >
          {undo.isPending ? (
            <ActivityIndicator color={BRAND} />
          ) : (
            <Text style={s.link}>{t('territories.reconcile.undo')}</Text>
          )}
        </Pressable>
      </View>
    );
  }

  return (
    <View style={s.card}>
      <Pressable
        onPress={onExpand}
        style={s.head}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={s.titleRow}>
            <Text style={s.number}>{line.number}</Text>
            <Text style={s.pill}>{t('territories.reconcile.fromPaper')}</Text>
          </View>
          <Text style={[s.sub, s.lateText]}>
            {late === null
              ? t('territories.reconcile.noDue')
              : t('territories.reconcile.lateBy', { count: late })}
          </Text>
          <Text style={s.sub}>
            {[
              line.forGroupName ? `${line.forGroupName} · ${line.holderName}` : line.holderName,
              t('territories.reconcile.given', { date: day(line.assignedOn) }),
              line.dueOn ? t('territories.reconcile.wasDue', { date: day(line.dueOn) }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
        {expanded ? (
          <Ionicons name="chevron-up" size={18} color={MUTED} />
        ) : (
          <Text style={s.check}>{t('territories.reconcile.check')}</Text>
        )}
      </Pressable>

      {expanded ? (
        <View style={s.body}>
          <View style={s.choices} accessibilityRole="radiogroup">
            {(['held', 'worked', 'back'] as const).map((k) => (
              <Pressable
                key={k}
                onPress={() => {
                  setKind(k);
                  setError(null);
                }}
                style={[s.choice, kind === k && s.choiceOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: kind === k }}
                aria-checked={kind === k}
              >
                <Text style={[s.choiceTitle, kind === k && s.choiceTitleOn]} numberOfLines={1}>
                  {t(`territories.reconcile.${k}`)}
                </Text>
                <Text style={[s.choiceHint, kind === k && s.choiceHintOn]} numberOfLines={1}>
                  {t(`territories.reconcile.${k}Hint`)}
                </Text>
              </Pressable>
            ))}
          </View>

          {kind === 'held' ? (
            <>
              <DateField label={t('territories.reconcile.newDue')} value={newDue} onChange={setNewDue} />
              <Text style={s.hint}>{t('territories.reconcile.heldNote', { name: line.holderName })}</Text>
            </>
          ) : (
            <>
              <DateField
                label={t(kind === 'worked' ? 'territories.reconcile.workedOn' : 'territories.reconcile.backOn')}
                value={endDay}
                onChange={setEndDay}
              />
              <Pressable
                onPress={() => setMonthOnly((v) => !v)}
                style={s.toggle}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: monthOnly }}
                aria-checked={monthOnly}
              >
                <Ionicons
                  name={monthOnly ? 'checkbox' : 'square-outline'}
                  size={20}
                  color={monthOnly ? BRAND : '#94a3b8'}
                />
                <Text style={s.toggleText}>{t('territories.reconcile.monthOnly')}</Text>
              </Pressable>
              <Text style={s.hint}>
                {monthOnly && endDay
                  ? t('territories.reconcile.monthOnlyNote', { month: formatMonthYear(firstOf(endDay), lang) })
                  : t('territories.reconcile.monthOnlyHint')}
              </Text>
            </>
          )}
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Pressable
            onPress={() => save.mutate()}
            disabled={save.isPending || (kind === 'held' ? !newDue : !endDay)}
            style={({ pressed }) => [s.go, (pressed || save.isPending) && { opacity: 0.8 }]}
            accessibilityRole="button"
          >
            {save.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={s.goText}>{t('territories.reconcile.save')}</Text>
            )}
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const shadow = {
  shadowColor: '#0f172a',
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
};

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f1f5f9' },
  content: { padding: 16, paddingBottom: 60, gap: 10, width: '100%', maxWidth: 640, alignSelf: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  lead: { backgroundColor: '#ecfeff', borderRadius: 16, padding: 14 },
  leadText: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: INK, lineHeight: 20 },
  progress: { backgroundColor: '#fff', borderRadius: 18, padding: 14, gap: 6, ...shadow },
  progressBig: { fontFamily: 'Manrope_800ExtraBold', fontSize: 17, color: INK },
  bar: { height: 6, borderRadius: 999, backgroundColor: '#e2e8f0', overflow: 'hidden', marginTop: 4 },
  barFill: { height: '100%', backgroundColor: BRAND },
  card: { backgroundColor: '#fff', borderRadius: 18, padding: 14, ...shadow },
  answered: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  number: { fontFamily: 'Manrope_800ExtraBold', fontSize: 16, color: INK },
  pill: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 11,
    color: MUTED,
    backgroundColor: '#f1f5f9',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  sub: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, lineHeight: 18, marginTop: 2 },
  lateText: { color: LATE, fontFamily: 'Manrope_700Bold' },
  muted: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: MUTED },
  check: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 13,
    color: BRAND,
    borderWidth: 1,
    borderColor: BRAND,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
    overflow: 'hidden',
  },
  body: { marginTop: 12, gap: 10, borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 12 },
  choices: { flexDirection: 'row', gap: 6 },
  choice: { flex: 1, borderWidth: 1, borderColor: LINE, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 8, alignItems: 'center' },
  choiceOn: { backgroundColor: BRAND, borderColor: BRAND },
  choiceTitle: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: INK },
  choiceTitleOn: { color: '#fff' },
  choiceHint: { fontFamily: 'Manrope_500Medium', fontSize: 11, color: MUTED, marginTop: 1 },
  choiceHintOn: { color: '#d9ecef' },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 2 },
  toggleText: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: INK },
  hint: { fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED, lineHeight: 17 },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c', marginTop: 4 },
  go: { backgroundColor: BRAND, borderRadius: 14, paddingVertical: 13, alignItems: 'center' },
  goText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 14.5, color: '#fff' },
  link: { fontFamily: 'Manrope_800ExtraBold', fontSize: 13.5, color: BRAND },
  note: { flexDirection: 'row', gap: 8, paddingHorizontal: 4, marginTop: 6 },
  noteText: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED, lineHeight: 17 },
});
