import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import type { BeganKind } from '../lib/conduct-auto';

/**
 * «ЧТО СЕЙЧАС ИДЁТ?» (R-84, 29 December 2026). The meeting began by itself
 * and the one who keeps the time came later — or he keeps it and missed a
 * tap or two. Two questions, both answered by looking at the stage: which
 * part is on, and when it began. Nothing is guessed in his place; what the
 * programme says is on now is only marked.
 *
 * The rules are lib/conduct-auto.ts (beganChoices, jumpTo).
 */
export interface PickerRow {
  index: number;
  /** The programme's hour of the part, «19:16». */
  time: string;
  label: string;
  person: string | null;
}

export function ConductPicker({
  title,
  lead,
  rows,
  programmeIndex,
  overrun,
  choicesOf,
  onPick,
  onNotYet,
  onClose,
}: {
  title: string;
  lead: string;
  rows: PickerRow[];
  /** Where the programme is now. */
  programmeIndex: number | null;
  /** The programme's end has passed: the last parts are the likely ones. */
  overrun: boolean;
  choicesOf: (index: number) => { kind: BeganKind; atMs: number }[];
  onPick: (index: number, choice: { kind: BeganKind; atMs: number }) => void;
  /** «Ещё не началась» — only before anybody has run it. */
  onNotYet: (() => void) | null;
  /** Back to the running meeting — only when one runs. */
  onClose: (() => void) | null;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [kind, setKind] = useState<BeganKind | null>(null);

  // Three before the programme's place and two after it: a meeting is rarely
  // further off, and a phone shows six without scrolling.
  const near = programmeIndex ?? (overrun ? rows[rows.length - 1] : rows[0])?.index ?? 0;
  const short = rows.filter((r) => r.index >= near - 3 && r.index <= near + 2);
  // Once chosen, only the chosen one: on a phone the second question and the
  // button must not lie below the edge.
  const chosenRow = rows.find((r) => r.index === picked) ?? null;
  const shown = chosenRow ? [chosenRow] : all || short.length === 0 ? rows : short;

  const choices = picked === null ? [] : choicesOf(picked);
  const chosen = choices.find((c) => c.kind === kind) ?? null;
  const pick = (index: number) => {
    setPicked(index);
    // By the programme is the likely answer only for the part the programme has now.
    const options = choicesOf(index);
    setKind(
      options.length === 1
        ? options[0].kind
        : index === programmeIndex && options.some((c) => c.kind === 'programme')
          ? 'programme'
          : null,
    );
  };
  const timeOf = (index: number) => rows.find((r) => r.index === index)?.time ?? '';

  return (
    <View style={s.card} testID="conduct-picker">
      <Text style={s.title}>{title}</Text>
      <Text style={s.lead}>{lead}</Text>
      <View style={s.list}>
        {shown.map((r) => {
          const on = picked === r.index;
          return (
            <Pressable
              key={r.index}
              style={[s.row, on && s.rowOn]}
              onPress={() => pick(r.index)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              aria-checked={on}
              testID={`conduct-pick-${r.index}`}
            >
              <Text style={s.time}>{r.time}</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>{r.label}</Text>
                {r.person ? <Text style={s.person}>{r.person}</Text> : null}
                {r.index === programmeIndex ? <Text style={s.mark}>{t('conduct.auto.byProgrammeNow')}</Text> : null}
              </View>
              <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? '#0369a1' : '#94a3b8'} />
            </Pressable>
          );
        })}
      </View>
      {chosenRow ? (
        <Pressable style={s.ghost} onPress={() => setPicked(null)} accessibilityRole="button">
          <Text style={s.ghostText}>{t('conduct.auto.another')}</Text>
        </Pressable>
      ) : !all && shown.length < rows.length ? (
        <Pressable style={s.ghost} onPress={() => setAll(true)} accessibilityRole="button">
          <Text style={s.ghostText}>{t('conduct.auto.showAll')}</Text>
        </Pressable>
      ) : null}
      {picked !== null ? (
        <View style={s.when}>
          <Text style={s.whenTitle}>{t('conduct.auto.whenTitle')}</Text>
          <View style={s.chips}>
            {choices.map((c) => {
              const on = c.kind === kind;
              return (
                <Pressable
                  key={c.kind}
                  style={[s.chip, on && s.chipOn]}
                  onPress={() => setKind(c.kind)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  aria-checked={on}
                  testID={`conduct-began-${c.kind}`}
                >
                  <Text style={[s.chipText, on && s.chipTextOn]}>
                    {c.kind === 'programme'
                      ? t('conduct.auto.began.programme', { time: timeOf(picked) })
                      : t(`conduct.auto.began.${c.kind}`)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      {picked !== null ? (
      <Pressable
        style={[s.primary, !chosen && s.primaryOff]}
        disabled={!chosen || picked === null}
        onPress={() => {
          if (chosen && picked !== null) onPick(picked, chosen);
        }}
        accessibilityRole="button"
        testID="conduct-pick-go"
      >
        <Text style={s.primaryText}>{t('conduct.auto.go')}</Text>
      </Pressable>
      ) : null}
      {onNotYet ? (
        <Pressable style={s.ghost} onPress={onNotYet} accessibilityRole="button">
          <Text style={s.ghostText}>{t('conduct.auto.notBegun')}</Text>
        </Pressable>
      ) : null}
      {onClose ? (
        <Pressable style={s.ghost} onPress={onClose} accessibilityRole="button">
          <Text style={s.ghostText}>{t('common.cancel')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 16,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  title: { fontFamily: 'Manrope_700Bold', fontSize: 24, lineHeight: 30, color: '#0f172a' },
  lead: { fontFamily: 'Manrope_400Regular', fontSize: 15, lineHeight: 21, color: '#475569', marginTop: 4 },
  list: { marginTop: 14, gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  rowOn: { borderColor: '#0369a1', backgroundColor: '#f0f9ff' },
  time: { width: 44, fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#475569', fontVariant: ['tabular-nums'] },
  label: { fontFamily: 'Manrope_700Bold', fontSize: 16, lineHeight: 21, color: '#0f172a' },
  person: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#475569', marginTop: 1 },
  mark: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#0369a1', marginTop: 2 },
  when: { marginTop: 16 },
  whenTitle: { fontFamily: 'Manrope_700Bold', fontSize: 16, color: '#0f172a' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: {
    minHeight: 46,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  chipOn: { borderColor: '#0369a1', backgroundColor: '#0369a1' },
  chipText: { fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#0f172a' },
  chipTextOn: { color: '#ffffff' },
  primary: { backgroundColor: '#0f766e', borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 16 },
  primaryOff: { opacity: 0.45 },
  primaryText: { fontFamily: 'Manrope_700Bold', fontSize: 19, color: '#ffffff' },
  ghost: { minHeight: 46, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  ghostText: { fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#0369a1' },
});
