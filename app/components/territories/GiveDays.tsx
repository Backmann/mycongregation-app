import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { DateField } from '../DateField';
import { addDaysISO, formatDayShort, TERM_DAYS } from '../../lib/territory-view';
import { giveDue, giveProblem, keptFromOf, type GiveProblem } from '../../lib/territory-record';
import { MUTED } from '../reports/ReportBits';

/**
 * The two days of «Выдать» (4 December 2026, R-50): since when, and until
 * when. The territory servant may give it out on an earlier day — bringing
 * the record over from paper, he says since when it has been in someone's
 * hands. One hook and one block for both forms (the territory card and
 * «Выдача и приём»), so the two cannot say different things.
 *
 * The day to return it by follows the day given out until he sets it
 * himself; when four months from that day have run out, it is a month from
 * today (lib/territory-record giveDue), and the form says so.
 */
export function useGiveDays(today: string, giveFrom: string | null | undefined) {
  const first = giveDue(today, today, addDaysISO, TERM_DAYS).dueOn;
  const [assignedOn, setAssignedOn] = useState(today);
  const [dueOn, setDueOn] = useState(first);
  const [touched, setTouched] = useState(false);
  const auto = assignedOn ? giveDue(assignedOn, today, addDaysISO, TERM_DAYS) : null;
  const problem: GiveProblem | null = giveProblem({ assignedOn, dueOn }, today, giveFrom);
  return {
    assignedOn,
    dueOn,
    /** The four-month day that has passed, while the day is the form's own. */
    ranOut: !touched && auto ? auto.ranOut : null,
    problem,
    /** Sent to the server only when not today: today is its own default. */
    earlier: assignedOn && assignedOn < today ? assignedOn : undefined,
    setAssignedOn: (v: string) => {
      setAssignedOn(v);
      if (!touched && v) setDueOn(giveDue(v, today, addDaysISO, TERM_DAYS).dueOn);
    },
    setDueOn: (v: string) => {
      setTouched(true);
      setDueOn(v);
    },
    reset: () => {
      setAssignedOn(today);
      setDueOn(first);
      setTouched(false);
    },
  };
}

export type GiveDaysState = ReturnType<typeof useGiveDays>;

export function GiveDays({
  days,
  today,
  giveFrom,
  dueLabel,
  afterDue,
  notesBelow = true,
}: {
  days: GiveDaysState;
  today: string;
  giveFrom: string | null | undefined;
  dueLabel: string;
  /** Under the day to return it by (the form's «4 месяца»). */
  afterDue?: ReactNode;
  /**
   * The warning and the refusal under the fields. A sheet whose button is
   * fixed at its foot puts them there instead (<GiveNotes>), where they are
   * seen beside the button they explain — under the fields a phone hides
   * them below the edge (stand walk, 4 December 2026).
   */
  notesBelow?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const day = (iso: string) => formatDayShort(iso, i18n.language);
  const earlier = !!days.assignedOn && days.assignedOn < today;
  const kept = keptFromOf(today);
  const back = giveFrom && giveFrom > kept ? giveFrom : null;
  const p = days.problem;
  return (
    <View style={s.wrap}>
      <DateField label={t('territories.assign.givenOn')} value={days.assignedOn} onChange={days.setAssignedOn} />
      {earlier && !p ? <Text style={s.hint}>{t('territories.assign.earlier')}</Text> : null}
      {earlier && back && !p ? <Text style={s.hint}>{t('territories.assign.from', { date: day(back) })}</Text> : null}
      <View style={s.due}>
        <DateField label={dueLabel} value={days.dueOn} onChange={days.setDueOn} />
        {afterDue}
      </View>
      {notesBelow ? <GiveNotes days={days} /> : null}
    </View>
  );
}

/** Why the day to return it by is not four months on, or why «Выдать» waits. */
export function GiveNotes({ days }: { days: GiveDaysState }) {
  const { t, i18n } = useTranslation();
  const day = (iso: string) => formatDayShort(iso, i18n.language);
  const p = days.problem;
  if (p) {
    const words =
      p.kind === 'tooOld' || p.kind === 'beforeBack'
        ? t(`territories.assign.problem.${p.kind}`, { date: day(p.from) })
        : t(`territories.assign.problem.${p.kind}`);
    return <Text style={s.problem}>{words}</Text>;
  }
  if (!days.ranOut) return null;
  return (
    <View style={s.warn}>
      <Ionicons name="alert-circle-outline" size={16} color={WARN} />
      <Text style={s.warnText}>{t('territories.assign.ranOut', { date: day(days.ranOut) })}</Text>
    </View>
  );
}

const WARN = '#92400e';

const s = StyleSheet.create({
  wrap: { marginTop: 16, gap: 6 },
  due: { marginTop: 8, gap: 4 },
  hint: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, lineHeight: 17 },
  warn: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'flex-start',
    backgroundColor: '#fffbeb',
    borderRadius: 10,
    padding: 8,
    marginTop: 4,
  },
  warnText: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: WARN, lineHeight: 17 },
  problem: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c', lineHeight: 18 },
});
