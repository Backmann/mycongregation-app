import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useUndo } from '../../lib/undo';
import { Sheet } from '../Sheet';
import { DateField } from '../DateField';
import {
  extractErrorMessage,
  territoriesApi,
  type TerritoryAssignmentRow,
  type TerritoryMethod,
} from '../../lib/api';
import { formatDateISO } from '../../lib/dates';
import { addDaysISO } from '../../lib/territory-view';
import { BRAND, INK, LINE, MUTED } from '../reports/ReportBits';

export type AssignmentAction = 'complete' | 'return' | 'extend' | 'edit' | 'end';

export const METHODS: TerritoryMethod[] = ['door_to_door', 'letters', 'campaign', 'other'];

/**
 * One sheet for what is done to a territory already given out
 * (11 November 2026):
 *  - complete — «Участок пройден»: the day and how it was worked;
 *  - return — «Вернуть без обработки»: the day (the S-13 keeps the «worked»
 *    column empty);
 *  - extend — «Нужно ещё время»: the holder asks once for a month (no day to
 *    pick), a keeper sets any later day;
 *  - edit — a keeper's correction of the dates or the method, or removing a
 *    line made by mistake (current service year; the server checks);
 *  - end — a keeper's «Обработан или вернули в другой день…» (4 December
 *    2026): one sheet for both, switched at the top; on a line just ended
 *    by a tap («Изменить» in the strip) it corrects that end.
 */
export function AssignmentSheet({
  action,
  assignment,
  keeps,
  awaitsRecut = false,
  endKind = 'completed',
  mayKeep = true,
  onClose,
}: {
  action: AssignmentAction | null;
  /** For `end`: which of the two the sheet opens on. */
  endKind?: 'completed' | 'returned';
  /**
   * He may be given it again: false for someone who left or is not given
   * new territories — «оставить у него» is not offered (independent review).
   */
  mayKeep?: boolean;
  assignment: Pick<
    TerritoryAssignmentRow,
    'id' | 'assignedOn' | 'dueOn' | 'completedOn' | 'returnedOn' | 'method' | 'extended'
  > | null;
  /** A keeper: may pick the day of an extension, and correct. */
  keeps: boolean;
  /**
   * A decided re-cutting waits for this territory (17 November 2026): it
   * goes back to the territory servant, not «kept for working again».
   */
  awaitsRecut?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const offerUndo = useUndo();
  const { width } = useWindowDimensions();
  const today = formatDateISO(new Date());
  const [day, setDay] = useState(today);
  const [due, setDue] = useState('');
  const [method, setMethod] = useState<TerritoryMethod>('door_to_door');
  const [assigned, setAssigned] = useState('');
  const [end, setEnd] = useState<'open' | 'completed' | 'returned'>('open');
  // «Что дальше» after «Участок обработан» (17 November 2026, book ch. 9
  // §33): back to the territory servant, or kept for working again.
  const [again, setAgain] = useState(false);
  // A re-cutting decided while the sheet is open: the one choice left is
  // the one shown as chosen (independent review, 17 November 2026).
  useEffect(() => {
    if (awaitsRecut || !mayKeep) setAgain(false);
  }, [awaitsRecut, mayKeep]);
  const [error, setError] = useState<string | null>(null);
  // Removing asks twice: the first tap only turns the button red.
  const [sure, setSure] = useState(false);

  // `end`: worked or back, switched at the top of the sheet.
  const [ending, setEnding] = useState<'completed' | 'returned'>('completed');
  useEffect(() => {
    if (!action || !assignment) return;
    setError(null);
    setSure(false);
    setAgain(false);
    setEnding(endKind);
    setDay(
      action === 'edit' || action === 'end'
        ? (assignment.completedOn ?? assignment.returnedOn ?? today)
        : today,
    );
    // Correcting keeps the day it is due; extending offers a month on from
    // that day — or from today when it has passed (12 November 2026: the
    // correction used to move the day by itself).
    const base = assignment.dueOn && assignment.dueOn > today ? assignment.dueOn : today;
    setDue(action === 'edit' ? (assignment.dueOn ?? '') : addDaysISO(base, 30));
    setMethod(assignment.method ?? 'door_to_door');
    setAssigned(assignment.assignedOn);
    setEnd(assignment.completedOn ? 'completed' : assignment.returnedOn ? 'returned' : 'open');
  }, [action, assignment, today, endKind]);

  const done = () => {
    void qc.invalidateQueries({ queryKey: ['territories'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: async () => {
      if (!assignment) return null;
      if (action === 'complete') {
        return territoriesApi.complete(assignment.id, {
          completedOn: day,
          method,
          ...(again && !awaitsRecut ? { again: true } : {}),
        });
      }
      if (action === 'return') {
        return territoriesApi.giveBack(assignment.id, { returnedOn: day });
      }
      if (action === 'end') {
        // Already ended by a tap: the end corrected in place, unless it is
        // to be kept for working again — that is a new line from the day.
        const ended = !!(assignment.completedOn || assignment.returnedOn);
        if (ending === 'returned') {
          return ended
            ? territoriesApi.editAssignment(assignment.id, { returnedOn: day })
            : territoriesApi.giveBack(assignment.id, { returnedOn: day });
        }
        const keep = again && !awaitsRecut && mayKeep;
        if (ended && !keep) {
          return territoriesApi.editAssignment(assignment.id, { completedOn: day, method });
        }
        if (!ended) {
          return territoriesApi.complete(assignment.id, {
            completedOn: day,
            method,
            ...(keep ? { again: true } : {}),
          });
        }
        // Kept for working again after a tap: the end undone (its marks
        // back), then worked with a new line. Refused — the end as it was,
        // never a line left held by accident (independent review).
        await territoriesApi.unend(assignment.id);
        try {
          return await territoriesApi.complete(assignment.id, { completedOn: day, method, again: true });
        } catch (e) {
          try {
            await (assignment.completedOn
              ? territoriesApi.complete(assignment.id, {
                  completedOn: assignment.completedOn,
                  method: assignment.method ?? 'door_to_door',
                })
              : territoriesApi.giveBack(assignment.id, { returnedOn: assignment.returnedOn ?? undefined }));
          } catch {
            // Not put back either: said plainly — the territory is held
            // again, and the screen shows it so (review, 4 December 2026).
            throw new Error(`${extractErrorMessage(e)} ${t('territories.action.end.leftHeld')}`);
          }
          throw e;
        }
      }
      if (action === 'extend') {
        return territoriesApi.extend(assignment.id, keeps ? { dueOn: due } : {});
      }
      return territoriesApi.editAssignment(assignment.id, {
        assignedOn: assigned,
        ...(end === 'open'
          ? { reopen: true, ...(due ? { dueOn: due } : {}) }
          : end === 'completed'
            ? { completedOn: day, method }
            : { returnedOn: day }),
      });
    },
    onSuccess: done,
    onError: (e) => {
      setError(extractErrorMessage(e));
      // Whatever got through shows as it is now.
      void qc.invalidateQueries({ queryKey: ['territories'] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => territoriesApi.removeAssignment(id).then(() => id),
    onSuccess: (id) => {
      done();
      // The same line comes back with its walk marks, and a meeting that
      // lost the territory gets it again (lib/undo.tsx; 2 December 2026).
      offerUndo({
        message: t('undo.lineRemoved'),
        undo: async () => {
          await territoriesApi.restoreAssignment(id);
          await qc.invalidateQueries({ queryKey: ['territories'] });
        },
      });
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });

  if (!action || !assignment) return null;
  const busy = save.isPending || remove.isPending;
  const title = t(`territories.action.${action}.title`);
  // Worked, as `complete` asks it; back, as `return`.
  const worked = action === 'complete' || (action === 'end' && ending === 'completed');
  const back = action === 'return' || (action === 'end' && ending === 'returned');
  const holderExtends = action === 'extend' && !keeps;

  return (
    <Sheet
      visible
      title={title}
      onClose={onClose}
      closeLabel={t('common.cancel')}
      variant={width >= 900 ? 'centered' : 'bottom'}
      footer={
        <View style={s.foot}>
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Pressable
            onPress={() => save.mutate()}
            disabled={busy}
            style={[s.go, busy && s.goOff]}
            accessibilityRole="button"
          >
            {save.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={s.goText}>{t(`territories.action.${action}.confirm`)}</Text>
            )}
          </Pressable>
          {action === 'edit' && keeps ? (
            <Pressable
              onPress={() => (sure ? remove.mutate(assignment.id) : setSure(true))}
              disabled={busy}
              style={[s.remove, sure && s.removeSure]}
              accessibilityRole="button"
            >
              <Text style={[s.removeText, sure && s.removeTextSure]}>
                {sure ? t('territories.action.edit.removeSure') : t('territories.action.edit.remove')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      }
    >
      {holderExtends ? (
        <Text style={s.lead}>
          {assignment.extended
            ? t('territories.action.extend.already')
            : t('territories.action.extend.once')}
        </Text>
      ) : null}

      {action === 'edit' ? (
        <>
          <DateField label={t('territories.action.edit.assigned')} value={assigned} onChange={setAssigned} />
          <View style={s.chips}>
            {(['open', 'completed', 'returned'] as const).map((k) => (
              <Pressable
                key={k}
                onPress={() => setEnd(k)}
                style={[s.chip, end === k && s.chipOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: end === k }}
                aria-checked={end === k}
              >
                <Text style={[s.chipText, end === k && s.chipTextOn]}>
                  {t(`territories.action.edit.${k}`)}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      {action === 'end' ? (
        <View style={s.chips} accessibilityRole="radiogroup">
          {(['completed', 'returned'] as const).map((k) => (
            <Pressable
              key={k}
              onPress={() => setEnding(k)}
              style={[s.chip, s.chipWide, ending === k && s.chipOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: ending === k }}
              aria-checked={ending === k}
            >
              <Text style={[s.chipText, ending === k && s.chipTextOn]}>
                {t(`territories.action.end.${k}`)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {worked || back || (action === 'edit' && end !== 'open') ? (
        <DateField
          label={
            back || (action === 'edit' && end === 'returned')
              ? t('territories.action.returnedOn')
              : t('territories.action.completedOn')
          }
          value={day}
          onChange={setDay}
        />
      ) : null}

      {(action === 'extend' && keeps) || (action === 'edit' && end === 'open') ? (
        <DateField label={t('territories.action.dueOn')} value={due} onChange={setDue} />
      ) : null}

      {worked || (action === 'edit' && end === 'completed') ? (
        <View style={s.methods}>
          <Text style={s.label}>{t('territories.action.method')}</Text>
          <View style={s.chips}>
            {METHODS.map((m) => (
              <Pressable
                key={m}
                onPress={() => setMethod(m)}
                style={[s.chip, method === m && s.chipOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: method === m }}
                aria-checked={method === m}
              >
                <Text style={[s.chipText, method === m && s.chipTextOn]}>
                  {t(`territories.method.${m}`)}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {worked ? (
        <View style={s.methods}>
          <Text style={s.label}>{t('territories.action.complete.next')}</Text>
          {awaitsRecut ? (
            <Text style={s.lead}>{t('territories.action.complete.awaitsRecut')}</Text>
          ) : null}
          {(awaitsRecut || !mayKeep ? ([false] as const) : ([false, true] as const)).map((k) => (
            <Pressable
              key={String(k)}
              onPress={() => setAgain(k)}
              style={[s.option, again === k && s.optionOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: again === k }}
              aria-checked={again === k}
            >
              <Text style={[s.optionTitle, again === k && s.optionTitleOn]}>
                {/* The keeper is not the one who gives it back (4 December 2026). */}
                {keeps
                  ? t(k ? 'territories.action.complete.againKeeper' : 'territories.action.complete.backKeeper')
                  : t(k ? 'territories.action.complete.again' : 'territories.action.complete.back')}
              </Text>
              <Text style={[s.optionHint, again === k && s.optionHintOn]}>
                {keeps
                  ? t(k ? 'territories.action.complete.againHint' : 'territories.action.complete.backKeeperHint')
                  : t(k ? 'territories.action.complete.againHint' : 'territories.action.complete.backHint')}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {back ? <Text style={s.lead}>{t('territories.action.return.hint')}</Text> : null}
    </Sheet>
  );
}

const s = StyleSheet.create({
  lead: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: MUTED, lineHeight: 19, marginBottom: 10 },
  label: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: INK, marginBottom: 8 },
  methods: { marginTop: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: LINE },
  chipWide: { flex: 1, alignItems: 'center', paddingVertical: 10 },
  chipOn: { backgroundColor: BRAND, borderColor: BRAND },
  chipText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: INK },
  chipTextOn: { color: '#fff' },
  option: { borderWidth: 1, borderColor: LINE, borderRadius: 14, padding: 12, marginBottom: 8, backgroundColor: '#fff' },
  optionOn: { borderColor: BRAND, backgroundColor: BRAND },
  optionTitle: { fontFamily: 'Manrope_700Bold', fontSize: 14.5, color: INK },
  optionTitleOn: { color: '#fff' },
  optionHint: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, marginTop: 3, lineHeight: 17 },
  optionHintOn: { color: '#d9ecef' },
  foot: { gap: 8 },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c' },
  go: { backgroundColor: BRAND, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  goOff: { opacity: 0.45 },
  goText: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#fff' },
  remove: { paddingVertical: 10, alignItems: 'center' },
  removeSure: { backgroundColor: '#b91c1c', borderRadius: 14 },
  removeText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#b91c1c' },
  removeTextSure: { color: '#fff' },
});
