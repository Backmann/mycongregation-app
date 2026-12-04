import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useUndo } from '../../lib/undo';
import { confirm } from '../ConfirmHost';
import {
  extractErrorMessage,
  announcementsApi,
  type Announcement,
  type AnnouncementKind,
  type AnnouncementMeeting,
  type AnnouncementSuggestion,
} from '../../lib/api';
import { reportSuccess } from '../../lib/error-bus';
import { BRAND } from '../../lib/header';
import { ANN } from './ReadList';
import { afterFirstLine, firstLine } from '../../lib/announcements';

/** Which meeting a new announcement goes to: one of the week's, or both. */
type Target = AnnouncementKind | 'both';

/**
 * What is open for writing (R-01; the wide screen, 4 December 2026):
 * an announcement to change, a new one for a meeting, or a suggestion of the
 * app's taken in one's own words.
 */
export type DraftTarget =
  | { mode: 'edit'; item: Announcement & { kind: AnnouncementKind }; n: number; of: number }
  | { mode: 'new'; kind: AnnouncementKind | null }
  | { mode: 'suggestion'; suggestion: AnnouncementSuggestion };

/** A stable name for what is open — the draft is filled once per name. */
export function draftKey(target: DraftTarget | null): string | null {
  if (!target) return null;
  if (target.mode === 'edit') return `edit:${target.item.id}`;
  if (target.mode === 'new') return `new:${target.kind ?? ''}`;
  return `sug:${target.suggestion.key}`;
}

/**
 * ONE DRAFT for the phone's sheet and the wide pane, so crossing 1024 loses
 * nothing (the rule of components/ListDetail.tsx). The words, the letter, the
 * meeting; whether anything is unsaved; save and delete.
 *
 * `onSaved` gets the ids written — the screen opens the first of them, so
 * after «Сохранить» the pane shows what was stored.
 */
export function useAnnouncementDraft(
  target: DraftTarget | null,
  week: string,
  meetings: AnnouncementMeeting[],
  onSaved: (ids: string[]) => void,
  onRemoved: () => void,
) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const offerUndo = useUndo();
  const [text, setText] = useState('');
  const [letter, setLetter] = useState(false);
  /** A letter's title, kept apart while editing; saved as its first line. */
  const [title, setTitle] = useState('');
  const [where, setWhere] = useState<Target>('midweek');
  /** A suggestion may go to one meeting or both, each ticked. */
  const [kinds, setKinds] = useState<AnnouncementKind[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  const key = draftKey(target);
  const initial = useMemo(() => {
    if (!target) return null;
    if (target.mode === 'edit') {
      const isLetter = target.item.isLetter;
      return {
        text: isLetter ? afterFirstLine(target.item.text) : target.item.text,
        title: isLetter ? firstLine(target.item.text) : '',
        letter: isLetter,
        where: target.item.kind as Target,
        kinds: [] as AnnouncementKind[],
      };
    }
    if (target.mode === 'new') {
      return {
        text: '',
        title: '',
        letter: false,
        where: (target.kind ?? meetings[0]?.kind ?? 'midweek') as Target,
        kinds: [] as AnnouncementKind[],
      };
    }
    return {
      text: target.suggestion.text,
      title: '',
      letter: false,
      where: 'midweek' as Target,
      kinds: target.suggestion.defaultKinds,
    };
    // `meetings` only gives a new one its first meeting; the stored words of
    // the one open are what «unsaved» is measured from, so a save that
    // changes them moves the measure with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, target?.mode === 'edit' ? `${target.item.isLetter}:${target.item.text}` : '']);

  // Filled from what was opened, once per opening.
  if (initial && key !== loadedFor) {
    setLoadedFor(key);
    setText(initial.text);
    setTitle(initial.title);
    setLetter(initial.letter);
    setWhere(initial.where);
    setKinds(initial.kinds);
  }
  if (!target && loadedFor !== null) setLoadedFor(null);

  const ready = !!initial && loadedFor === key;
  const dirty =
    ready &&
    (text.trim() !== initial.text.trim() ||
      title.trim() !== initial.title.trim() ||
      letter !== initial.letter ||
      where !== initial.where ||
      [...kinds].sort().join() !== [...initial.kinds].sort().join());

  /** The words as stored: a letter is its title on the first line, then the letter. */
  const words = letter ? `${title.trim()}\n${text.trim()}`.trim() : text.trim();

  const saveMut = useMutation({
    // Shown in place, under the button.
    meta: { inlineError: true },
    mutationFn: async (): Promise<string[]> => {
      if (!target) return [];
      if (target.mode === 'edit') {
        await announcementsApi.update(target.item.id, { text: words, isLetter: letter });
        return [target.item.id];
      }
      if (target.mode === 'suggestion') {
        const made = await announcementsApi.takeSuggestion({
          weekStartDate: week,
          key: target.suggestion.key,
          kinds,
          text: text.trim(),
        });
        return made.map((a) => a.id);
      }
      const targets: AnnouncementKind[] = where === 'both' ? meetings.map((m) => m.kind) : [where];
      const ids: string[] = [];
      for (const k of targets) {
        const a = await announcementsApi.create({ weekStartDate: week, eventType: k, text: words, isLetter: letter });
        ids.push(a.id);
      }
      return ids;
    },
    onSuccess: async (ids) => {
      reportSuccess(target?.mode === 'edit' ? t('announcements.edit.saved') : t('announcements.edit.added'));
      await qc.invalidateQueries({ queryKey: ['announcements'] });
      // What was saved is what is open now: «unsaved» is measured from it.
      if (target?.mode === 'edit') setLoadedFor(null);
      onSaved(ids);
    },
  });

  const removeMut = useMutation({
    mutationFn: (id: string) => announcementsApi.remove(id).then(() => id),
    onSuccess: async (id) => {
      await qc.invalidateQueries({ queryKey: ['announcements'] });
      onRemoved();
      // The words exist nowhere else: «Отменить» brings them back (undo
      // stage 2, 3 December 2026).
      offerUndo({
        message: t('undo.announcementRemoved'),
        undo: async () => {
          await announcementsApi.restore(id);
          await qc.invalidateQueries({ queryKey: ['announcements'] });
        },
      });
    },
  });

  const askRemove = async () => {
    if (target?.mode !== 'edit') return;
    const ok = await confirm({
      title: t('announcements.edit.deleteTitle'),
      body: t('announcements.edit.deleteBody'),
      confirmLabel: t('announcements.edit.delete'),
      danger: true,
    });
    if (ok) removeMut.mutate(target.item.id);
  };

  const canSave =
    ready &&
    !saveMut.isPending &&
    (target?.mode === 'suggestion'
      ? kinds.length > 0 && text.trim().length > 0
      : letter
        ? title.trim().length > 0 && text.trim().length > 0
        : text.trim().length > 0);

  /** For «Сохранить изменения?»: true when it went through. */
  const save = useCallback(async () => {
    try {
      await saveMut.mutateAsync();
      return true;
    } catch {
      return false;
    }
  }, [saveMut]);
  /** «Не сохранять»: back to what was opened. */
  const discard = useCallback(() => setLoadedFor(null), []);

  /** Switching the letter off keeps every word: the title goes back on top. */
  const switchLetter = (on: boolean) => {
    if (!on && title.trim()) {
      setText((x) => `${title.trim()}\n${x}`.trim());
      setTitle('');
    }
    if (on && !title && text.includes('\n')) {
      setTitle(firstLine(text));
      setText(afterFirstLine(text));
    }
    setLetter(on);
  };
  const toggleKind = (k: AnnouncementKind) =>
    setKinds((now) => (now.includes(k) ? now.filter((x) => x !== k) : [...now, k]));

  return {
    target,
    meetings,
    text,
    setText,
    title,
    setTitle,
    letter,
    switchLetter,
    where,
    setWhere,
    kinds,
    toggleKind,
    words,
    dirty,
    canSave,
    save,
    discard,
    saveMut,
    removeMut,
    askRemove,
  };
}

export type AnnouncementDraft = ReturnType<typeof useAnnouncementDraft>;

/**
 * The fields themselves — the same in the sheet and in the pane: the meeting
 * (for a new one), the letter, the words, and who may read them.
 */
export function AnnouncementFields({
  d,
  dayLabel,
  suggestionDay,
}: {
  d: AnnouncementDraft;
  /** «Ср, 2 дек.» for a meeting. */
  dayLabel: (m: AnnouncementMeeting) => string;
  /** «Ср, 2 дек.» for a date of a suggestion's meeting. */
  suggestionDay: (iso: string) => string;
}) {
  const { t } = useTranslation();
  const target = d.target;
  if (!target) return null;

  if (target.mode === 'suggestion') {
    const sg = target.suggestion;
    return (
      <View style={s.body}>
        <View style={s.from}>
          <Ionicons name="sparkles-outline" size={18} color="#075985" />
          <Text style={s.fromText}>
            {t('announcements.suggest.from', { topic: t(`announcements.suggest.topic.${sg.topic}`) })}
          </Text>
        </View>
        <View style={{ gap: 8 }}>
          <Text style={s.label} nativeID="sug-text-label">
            {t('announcements.suggest.yourWords')}
          </Text>
          <TextInput
            accessibilityLabelledBy="sug-text-label"
            style={s.input}
            value={d.text}
            onChangeText={d.setText}
            multiline
            textAlignVertical="top"
            maxLength={19800}
          />
          <Text style={s.hintLine}>{t('announcements.suggest.wordsHint')}</Text>
        </View>
        <View style={{ gap: 8 }}>
          <Text style={s.label}>{t('announcements.edit.meeting')}</Text>
          <View style={s.segment}>
            {sg.meetings.map((m) => {
              const on = d.kinds.includes(m.kind);
              return (
                <Pressable
                  key={m.kind}
                  onPress={() => d.toggleKind(m.kind)}
                  style={[s.segBtn, s.segRow, on && s.segOn]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  aria-checked={on}
                >
                  <Ionicons name={on ? 'checkbox' : 'square-outline'} size={18} color={on ? BRAND : '#64748b'} />
                  <Text style={[s.segText, on && s.segTextOn]}>{suggestionDay(m.date)}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <Text style={s.hintLine}>{t('announcements.suggest.onceHint')}</Text>
      </View>
    );
  }

  const editing = target.mode === 'edit';
  const choices: { key: Target; label: string }[] = [
    ...d.meetings.map((m) => ({ key: m.kind as Target, label: dayLabel(m) })),
    ...(d.meetings.length > 1 && !editing ? [{ key: 'both' as Target, label: t('announcements.edit.both') }] : []),
  ];

  return (
    <View style={s.body}>
      {!editing && choices.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text style={s.label}>{t('announcements.edit.meeting')}</Text>
          <View style={s.segment}>
            {choices.map((c) => (
              <Pressable
                key={c.key}
                onPress={() => d.setWhere(c.key)}
                style={[s.segBtn, d.where === c.key && s.segOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: d.where === c.key }}
                aria-checked={d.where === c.key}
              >
                <Text style={[s.segText, d.where === c.key && s.segTextOn]}>{c.label}</Text>
              </Pressable>
            ))}
          </View>
          {d.where === 'both' ? <Text style={s.hintLine}>{t('announcements.edit.bothHint')}</Text> : null}
        </View>
      ) : null}

      <View style={[s.letterRow, d.letter && s.letterRowOn]}>
        <Ionicons name="mail-open-outline" size={22} color={d.letter ? ANN.fg : '#64748b'} />
        <View style={{ flex: 1 }}>
          <Text style={s.letterTitle}>{t('announcements.edit.letter')}</Text>
          <Text style={s.letterSub}>{t('announcements.edit.letterSub')}</Text>
        </View>
        <Switch
          value={d.letter}
          onValueChange={d.switchLetter}
          trackColor={{ true: BRAND, false: '#cbd5e1' }}
          accessibilityLabel={t('announcements.edit.letter')}
        />
      </View>

      {d.letter ? (
        <View style={{ gap: 8 }}>
          <Text style={s.label} nativeID="ann-title-label">
            {t('announcements.edit.letterTitle')}
          </Text>
          <TextInput
            accessibilityLabelledBy="ann-title-label"
            style={[s.input, s.titleInput]}
            value={d.title}
            onChangeText={(x) => d.setTitle(x.replace(/\n/g, ' '))}
            placeholder={t('announcements.edit.letterTitlePlaceholder')}
            placeholderTextColor="#64748b"
            maxLength={200}
          />
        </View>
      ) : null}

      <View style={{ gap: 8 }}>
        <Text style={s.label} nativeID="ann-text-label">
          {d.letter ? t('announcements.edit.letterText') : t('announcements.edit.text')}
        </Text>
        <TextInput
          accessibilityLabelledBy="ann-text-label"
          style={[s.input, d.letter && s.letterInput]}
          value={d.text}
          onChangeText={d.setText}
          multiline
          textAlignVertical="top"
          placeholder={d.letter ? t('announcements.edit.letterPlaceholder') : t('announcements.edit.placeholder')}
          placeholderTextColor="#64748b"
          maxLength={19800}
        />
      </View>
    </View>
  );
}

/** «Как увидит председатель» in words — where there is no room for the picture. */
export function PreviewWords({ letter }: { letter: boolean }) {
  const { t } = useTranslation();
  return (
    <View style={s.preview}>
      <Text style={s.previewLbl}>{t('announcements.edit.preview')}</Text>
      <Text style={s.previewText}>
        {letter ? t('announcements.edit.previewLetter') : t('announcements.edit.previewPlain')}
      </Text>
    </View>
  );
}

/** Who may read it, and how long it is kept. */
export function PrivacyNote() {
  const { t } = useTranslation();
  return (
    <View style={s.note}>
      <Ionicons name="lock-closed-outline" size={18} color="#475569" />
      <Text style={s.noteText}>{t('announcements.edit.privacy')}</Text>
    </View>
  );
}

/** Delete (for one that exists) and the save itself. */
export function AnnouncementFooter({ d, inline }: { d: AnnouncementDraft; inline?: boolean }) {
  const { t } = useTranslation();
  const editing = d.target?.mode === 'edit';
  const label =
    d.target?.mode === 'suggestion' ? t('announcements.suggest.add') : t('announcements.edit.save');
  return (
    <View style={s.footerWrap}>
      {d.saveMut.error ? <Text style={s.error}>{extractErrorMessage(d.saveMut.error)}</Text> : null}
      <View style={s.footer}>
        {editing ? (
          <Pressable
            style={s.deleteBtn}
            onPress={() => void d.askRemove()}
            accessibilityRole="button"
            accessibilityLabel={t('announcements.edit.delete')}
          >
            <Ionicons name="trash-outline" size={20} color="#b91c1c" />
          </Pressable>
        ) : null}
        {inline && editing && !d.dirty ? (
          // Nothing to save: said as a state, not offered as a button.
          <View style={s.savedState}>
            <Ionicons name="checkmark" size={18} color="#15803d" />
            <Text style={s.savedText}>{t('announcements.wide.saved')}</Text>
          </View>
        ) : (
          <Pressable
            style={[s.saveBtn, !d.canSave && s.saveOff]}
            disabled={!d.canSave}
            onPress={() => void d.save()}
            accessibilityRole="button"
          >
            <Text style={s.saveText}>{label}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  body: { gap: 18, paddingBottom: 8 },
  label: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 11,
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: '#475569',
  },
  segment: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 4, borderRadius: 14, backgroundColor: '#f1f4f8' },
  segBtn: { flexGrow: 1, minHeight: 44, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  segRow: { flexDirection: 'row', gap: 8 },
  segOn: { backgroundColor: '#fff', shadowColor: '#0f172a', shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#475569' },
  segTextOn: { fontFamily: 'Manrope_800ExtraBold', color: '#0f172a' },
  input: {
    minHeight: 170,
    borderWidth: 1.5,
    borderColor: BRAND,
    borderRadius: 16,
    padding: 14,
    fontFamily: 'Manrope_500Medium',
    fontSize: 17,
    lineHeight: 25,
    color: '#0f172a',
  },
  letterRowOn: { backgroundColor: ANN.bg },
  titleInput: { minHeight: 52, fontFamily: 'Manrope_700Bold' },
  letterInput: { minHeight: 240 },
  hintLine: { fontFamily: 'Manrope_500Medium', fontSize: 13, lineHeight: 19, color: '#475569' },
  from: { flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10, borderRadius: 12, backgroundColor: '#e0f2fe' },
  fromText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: '#075985' },
  preview: { gap: 4, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0' },
  previewLbl: { fontFamily: 'Manrope_800ExtraBold', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', color: '#475569' },
  previewText: { fontFamily: 'Manrope_500Medium', fontSize: 13, lineHeight: 19, color: '#334155' },
  letterRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 14, borderRadius: 14, backgroundColor: '#f6f8fb' },
  letterTitle: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0f172a' },
  letterSub: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#475569' },
  note: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noteText: { flex: 1, fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#475569' },
  footerWrap: { gap: 8 },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c' },
  footer: { flexDirection: 'row', gap: 10 },
  deleteBtn: { width: 52, minHeight: 52, borderRadius: 14, backgroundColor: '#fef2f2', alignItems: 'center', justifyContent: 'center' },
  saveBtn: { flex: 1, minHeight: 52, borderRadius: 14, backgroundColor: BRAND, alignItems: 'center', justifyContent: 'center' },
  saveOff: { opacity: 0.5 },
  saveText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: '#fff' },
  savedState: { flex: 1, minHeight: 52, flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 6 },
  savedText: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#15803d' },
});

export { ANN };
