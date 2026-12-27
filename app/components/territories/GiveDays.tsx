import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { DateField } from '../DateField';
import { addDaysISO, formatDayShort, TERM_DAYS } from '../../lib/territory-view';
import { giveDue, giveProblem, type GiveFrom, type GiveProblem } from '../../lib/territory-record';
import { MUTED } from '../reports/ReportBits';

/**
 * The two days of «Выдать» (4 December 2026, R-50): since when, and until
 * when. The territory servant may give it out on an earlier day — bringing
 * the record over from paper, he says since when it has been in someone's
 * hands. One hook and one block for both forms (the territory card and
 * «Выдача и приём»), so the two cannot say different things.
 *
 * The day to return it by follows the day given out until he sets it
 * himself: four months on, never sooner than a month from today
 * (lib/territory-record giveDue), and the form says when it is not four
 * months on and why.
 */
export function useGiveDays(today: string, giveFrom: GiveFrom | null | undefined) {
  // What the keeper picked; null — the form's own day, which follows today
  // (the congregation's, once the server has said it) and the day given out.
  const [picked, setPicked] = useState<string | null>(null);
  const [duePicked, setDuePicked] = useState<string | null>(null);
  const assignedOn = picked ?? today;
  const auto = assignedOn ? giveDue(assignedOn, today, addDaysISO, TERM_DAYS) : null;
  const dueOn = duePicked ?? auto?.dueOn ?? '';
  const problem: GiveProblem | null = giveProblem({ assignedOn, dueOn }, today, giveFrom);
  return {
    assignedOn,
    dueOn,
    /** The four-month day too near or past, while the day is the form's own. */
    soon: duePicked === null && auto ? auto.soon : null,
    problem,
    /** Sent to the server only when not today: today is its own default. */
    earlier: assignedOn && assignedOn < today ? assignedOn : undefined,
    setAssignedOn: (v: string) => setPicked(v),
    setDueOn: (v: string) => setDuePicked(v),
    reset: () => {
      setPicked(null);
      setDuePicked(null);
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
  sideBySide = false,
}: {
  days: GiveDaysState;
  today: string;
  giveFrom: GiveFrom | null | undefined;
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
  /** The two days beside each other: at a sheet's foot height is dear. */
  sideBySide?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const day = (iso: string) => formatDayShort(iso, i18n.language);
  const earlier = !!days.assignedOn && days.assignedOn < today;
  // Why not earlier, said only for a reason of this territory's own.
  const bound = giveFrom && giveFrom.why !== 'kept' ? giveFrom : null;
  const p = days.problem;
  const given = (
    <DateField label={t('territories.assign.givenOn')} value={days.assignedOn} onChange={days.setAssignedOn} />
  );
  const due = (
    <>
      <DateField label={dueLabel} value={days.dueOn} onChange={days.setDueOn} />
      {afterDue}
    </>
  );
  return (
    <View style={sideBySide ? s.tight : s.wrap}>
      {sideBySide ? (
        <View style={s.pair}>
          <View style={s.half}>{given}</View>
          <View style={s.half}>{due}</View>
        </View>
      ) : (
        given
      )}
      {earlier && !p ? <Text style={s.hint}>{t('territories.assign.earlier')}</Text> : null}
      {earlier && bound && !p ? (
        <Text style={s.hint}>
          {t(bound.why === 'shape' ? 'territories.assign.fromShape' : 'territories.assign.from', {
            date: day(bound.on),
          })}
        </Text>
      ) : null}
      {sideBySide ? null : <View style={s.due}>{due}</View>}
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
      'from' in p
        ? t(`territories.assign.problem.${p.kind}`, { date: day(p.from) })
        : t(`territories.assign.problem.${p.kind}`);
    return <Text style={s.problem}>{words}</Text>;
  }
  if (!days.soon) return null;
  return (
    <View style={s.warn}>
      <Ionicons name="alert-circle-outline" size={16} color={WARN} />
      <Text style={s.warnText}>{t('territories.assign.soon', { date: day(days.soon) })}</Text>
    </View>
  );
}

const WARN = '#92400e';

const s = StyleSheet.create({
  wrap: { marginTop: 16, gap: 6 },
  tight: { gap: 6 },
  pair: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, minWidth: 0, gap: 4 },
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
