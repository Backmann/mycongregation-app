import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Sheet } from '../Sheet';
import { confirm } from '../ConfirmHost';
import { DateField } from '../DateField';
import { extractErrorMessage, territoriesApi, type TerritoryDetail } from '../../lib/api';
import { formatDateISO } from '../../lib/dates';
import { keptFromOf, linesFromOf } from '../../lib/territory-record';
import { addDaysISO, formatDayShort } from '../../lib/territory-view';
import { BRAND, INK, LINE, MUTED } from '../reports/ReportBits';

type Kind = 'city' | 'suburb' | 'village';
const KINDS: Kind[] = ['city', 'suburb', 'village'];

/**
 * «Карточка участка» (12 November 2026, mockup «Карточка»): what the
 * territory servant corrects by hand — the number, the place, the kind of
 * area as the S-12 asks it, a note only the section sees (sealed on the
 * server). A new number shows on every line of the S-13 at once; the old one
 * stays in the journal. At the bottom: out of use, only while nobody holds
 * it. The outline has an editor of its own.
 */
export function TerritoryCardSheet({
  territory,
  held,
  visible,
  onClose,
}: {
  territory: TerritoryDetail;
  /** Somebody holds it now: it cannot go out of use. */
  held: boolean;
  visible: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  // «Последняя обработка до …» (4 December 2026, R-68): the day last worked
  // before the service years the S-13 keeps names for, from the paper sheet,
  // with no name. Within the five years lines are kept; later than that it
  // is a line of the S-13 («Добавить прошлую запись»).
  const today = formatDateISO(new Date());
  const keptFrom = keptFromOf(today);
  const linesFrom = linesFromOf(today);
  const lastBefore = territory.lastCompletedOn && territory.lastCompletedOn < keptFrom ? territory.lastCompletedOn : '';
  // One truth for «last worked» (7 December 2026): a line of the S-13 that
  // ended worked no earlier than this day says it already — every count takes
  // the later of the two. The day is not erased (a cut, a join and the nightly
  // rule write it too, and a line can be taken back); the field just yields.
  const lineLast =
    territory.assignments
      .map((a) => a.completedOn)
      .filter((d): d is string => !!d && (!territory.workedFrom || d >= territory.workedFrom))
      .sort()
      .pop() ?? null;
  const yieldsTo = lineLast && (!territory.lastCompletedOn || lineLast >= territory.lastCompletedOn) ? lineLast : null;
  const [last, setLast] = useState('');
  const [number, setNumber] = useState('');
  const [locality, setLocality] = useState('');
  const [kind, setKind] = useState<Kind | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setNumber(territory.number);
    setLocality(territory.locality ?? '');
    setKind(territory.kind);
    setNote(territory.note ?? '');
    setLast(lastBefore);
    setError(null);
  }, [visible, territory, lastBefore]);

  // Only a day changed here is held to the window: an older one brought in
  // from paper stays as it is and does not stop the rest being saved.
  const lastWrong = !!last && last !== lastBefore && (last < linesFrom || last >= keptFrom);
  const ready = !!number.trim() && !busy && !lastWrong;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await territoriesApi.editCard(territory.id, {
        number: number.trim(),
        locality: locality.trim() || null,
        kind,
        note: note.trim() || null,
        // Only when changed: a later day of the S-13 is not overwritten by
        // an empty field.
        ...(!yieldsTo && last !== lastBefore ? { lastCompletedOn: last || null } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['territories'] });
      onClose();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    const ok = await confirm({
      title: t('territories.card.archiveTitle', { number: territory.number }),
      body: t('territories.card.archiveBody'),
      confirmLabel: t('territories.card.archive'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await territoriesApi.archive(territory.id);
      await qc.invalidateQueries({ queryKey: ['territories'] });
      onClose();
      router.replace('/cart/territories');
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      title={t('territories.card.title')}
      subtitle={territory.number}
      onClose={onClose}
      closeLabel={t('common.cancel')}
      variant={width >= 900 ? 'centered' : 'bottom'}
      footer={
        <View style={s.foot}>
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Pressable
            onPress={() => void save()}
            disabled={!ready}
            style={[s.go, !ready && s.goOff]}
            accessibilityRole="button"
          >
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.goText}>{t('common.save')}</Text>}
          </Pressable>
          {held ? (
            <Text style={s.hint}>{t('territories.card.archiveHeld')}</Text>
          ) : (
            <Pressable onPress={() => void archive()} disabled={busy} style={s.del} accessibilityRole="button">
              <Text style={s.delText}>{t('territories.card.archive')}</Text>
            </Pressable>
          )}
        </View>
      }
    >
      <Text style={s.label}>{t('territories.card.number')}</Text>
      <TextInput
        value={number}
        onChangeText={setNumber}
        accessibilityLabel={t('territories.card.number')}
        autoCorrect={false}
        autoCapitalize="none"
        maxLength={40}
        style={s.input}
      />
      <Text style={s.hint}>{t('territories.card.numberHint')}</Text>

      <Text style={s.label}>{t('territories.card.locality')}</Text>
      <TextInput
        value={locality}
        onChangeText={setLocality}
        accessibilityLabel={t('territories.card.locality')}
        maxLength={120}
        style={s.input}
      />

      <Text style={s.label}>{t('territories.card.kind')}</Text>
      <View style={s.chips} accessibilityRole="radiogroup">
        {KINDS.map((k) => (
          <Pressable
            key={k}
            onPress={() => setKind(kind === k ? null : k)}
            style={[s.chip, kind === k && s.chipOn]}
            accessibilityRole="radio"
            accessibilityState={{ checked: kind === k }}
            aria-checked={kind === k}
          >
            <Text style={[s.chipText, kind === k && s.chipTextOn]}>{t(`territories.card.kinds.${k}`)}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={s.label}>{t('territories.card.lastWorked')}</Text>
      {yieldsTo ? (
        <Text style={s.hint}>{t('territories.card.lastWorkedByLine', { date: formatDayShort(yieldsTo, lang) })}</Text>
      ) : (
        <>
          <DateField value={last} onChange={setLast} />
          <Text style={[s.hint, lastWrong && s.wrong]}>
            {t('territories.card.lastWorkedRange', {
              from: formatDayShort(linesFrom, lang),
              to: formatDayShort(addDaysISO(keptFrom, -1), lang),
            })}
          </Text>
          <Text style={s.hint}>{t('territories.card.lastWorkedHint')}</Text>
        </>
      )}

      <Text style={s.label}>{t('territories.card.note')}</Text>
      <TextInput
        value={note}
        onChangeText={setNote}
        accessibilityLabel={t('territories.card.note')}
        multiline
        maxLength={2000}
        style={[s.input, s.note]}
      />
      <View style={s.sealed}>
        <Ionicons name="lock-closed-outline" size={13} color={MUTED} />
        <Text style={s.hintInline}>{t('territories.card.noteHint')}</Text>
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: INK, marginTop: 14, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: LINE,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Manrope_500Medium',
    fontSize: 14,
    color: INK,
    backgroundColor: '#fff',
  },
  note: { minHeight: 80, textAlignVertical: 'top' },
  hint: { fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED, marginTop: 5, lineHeight: 16 },
  wrong: { color: '#b91c1c', fontFamily: 'Manrope_700Bold' },
  hintInline: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED, lineHeight: 16 },
  sealed: { flexDirection: 'row', gap: 5, alignItems: 'center', marginTop: 5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: LINE, backgroundColor: '#fff' },
  chipOn: { backgroundColor: BRAND, borderColor: BRAND },
  chipText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: INK },
  chipTextOn: { color: '#fff' },
  foot: { gap: 8 },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c' },
  go: { backgroundColor: BRAND, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  goOff: { opacity: 0.45 },
  goText: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#fff' },
  del: { paddingVertical: 10, alignItems: 'center' },
  delText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#b91c1c' },
});
