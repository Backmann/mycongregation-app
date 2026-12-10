import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import {
  MeetingSettingsVersion,
  SpecialEvent,
  SpecialMeetingInput,
  extractErrorMessage,
  specialEventsApi,
  specialMeetingsApi,
} from '../lib/api';
import { Sheet } from './Sheet';
import { KeyboardScroll } from './KeyboardScroll';
import { confirm } from './ConfirmHost';
import { useUndo } from '../lib/undo';
import { useMemorialSheet } from '../lib/useMemorialSheet';
import { usePermissions } from '../lib/permissions';
import { weekRules, type MeetingKind } from '../lib/week-rules';
import { effectiveVersionFor } from '../lib/meeting-schedule';
import { useMeetingMoves } from '../lib/useMeetingMoves';
import { addDays, formatDateISO, startOfWeekMonday } from '../lib/dates';
import { invalidateAfterEventChange } from '../lib/special-event-effects';
import { langName, programmeEnd, SPECIAL_LANGS, SPECIAL_PART } from '../lib/special-meeting';
import { SPECIAL_ACCENT } from './SpecialMeetingBlock';
import { ariaPressed } from '../lib/aria';

const mondayOf = (iso: string) => formatDateISO(startOfWeekMonday(new Date(`${iso}T00:00:00`)));

/** The visit's days, one by one (a visit is a few days at most). */
function daysOf(visit: SpecialEvent): string[] {
  const out: string[] = [];
  const last = visit.endDate ?? visit.date;
  for (let d = visit.date; d <= last && out.length < 14; d = formatDateISO(addDays(new Date(`${d}T00:00:00`), 1))) {
    out.push(d);
  }
  return out;
}

/**
 * «Встреча собрания» on a branch visit's page (special-events R-12): the
 * special meeting of the visit — or, for those who write it, the way to add
 * one. The meeting is a child of the visit: its days are the visit's.
 */
export function SpecialMeetingSection({
  visit,
  versions,
}: {
  visit: SpecialEvent;
  versions: MeetingSettingsVersion[] | undefined;
}) {
  const { t, i18n } = useTranslation();
  const perms = usePermissions();
  const canWrite = perms.canEditMemorial;
  const eventsQ = useQuery({
    queryKey: ['special-events', 'all'],
    queryFn: () => specialEventsApi.list({ all: true }),
    staleTime: 60_000,
  });
  const meeting =
    (eventsQ.data ?? []).find((e) => e.type === 'special_meeting' && e.parentEventId === visit.id && !e.deletedAt) ??
    null;
  const [editing, setEditing] = useState(false);
  const today = formatDateISO(new Date());
  const visitOver = (visit.endDate ?? visit.date) < today;

  if (eventsQ.isLoading) return null;
  if (!meeting && (!canWrite || (visitOver && !perms.isAdmin))) return null;

  return (
    <View style={styles.section} testID="special-meeting-section">
      <Text style={styles.sectionTitle}>{t('specialMeeting.sectionTitle')}</Text>
      {meeting ? (
        <MeetingCard meeting={meeting} canWrite={canWrite} onEdit={() => setEditing(true)} lang={i18n.language} />
      ) : (
        <Pressable
          onPress={() => setEditing(true)}
          style={({ pressed }) => [styles.addCard, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
          testID="special-meeting-add"
        >
          <Ionicons name="add-circle" size={22} color={SPECIAL_ACCENT} />
          <View style={{ flex: 1 }}>
            <Text style={styles.addTitle}>{t('specialMeeting.add')}</Text>
            <Text style={styles.addHint}>{t('specialMeeting.addHint')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
        </Pressable>
      )}
      {editing ? (
        <SpecialMeetingEditor
          visit={visit}
          meeting={meeting}
          versions={versions}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </View>
  );
}

function MeetingCard({
  meeting,
  canWrite,
  onEdit,
  lang,
}: {
  meeting: SpecialEvent;
  canWrite: boolean;
  onEdit: () => void;
  lang: string;
}) {
  const { t } = useTranslation();
  const { data } = useMemorialSheet(meeting.id);
  const lines = (data?.items ?? []).filter((i) => i.section === 'programme');
  const talk = lines.find((l) => l.partKey === SPECIAL_PART.TALK);
  const end = programmeEnd(lines, meeting.time);
  const d = new Date(`${meeting.date}T00:00:00`);
  const published = !!meeting.memorialPublishedAt;
  const language = langName(meeting.translateTo, t);
  const place = meeting.elsewhere ? meeting.address || t('home.placeLater') : t('specialMeeting.hall');
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/schedule', params: { week: mondayOf(meeting.date), meeting: 'special' } })}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
      accessibilityRole="button"
      testID="special-meeting-card"
    >
      <View style={styles.dateTile}>
        <Text style={styles.dateNum}>{d.getDate()}</Text>
        <Text style={styles.dateDow}>{d.toLocaleDateString(lang, { weekday: 'short' })}</Text>
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.cardTitle}>
          {t('specialMeeting.title')}
          {meeting.time ? ` · ${meeting.time}${end ? `–${end}` : ''}` : ''}
        </Text>
        {talk ? (
          <Text style={styles.cardLine}>
            {data?.event.theme ? `${data.event.theme} · ` : ''}
            {t('specialMeeting.talkMinutes', { label: talk.label, n: talk.durationMinutes ?? 0 })}
          </Text>
        ) : null}
        <Text style={styles.cardSub}>
          {[place, language ? t('specialMeeting.withTranslation', { lang: language }) : null]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Text style={styles.cardSub}>
          {meeting.replacesKind
            ? t(`specialMeeting.feedInstead.${meeting.replacesKind}`)
            : t('specialMeeting.feedExtra')}
          {meeting.invitedCongregations?.length
            ? ` · ${t('specialMeeting.invitedLine', { names: meeting.invitedCongregations.join(', ') })}`
            : ''}
        </Text>
        <View style={styles.chips}>
          {canWrite ? (
            <Text style={[styles.chip, published ? styles.chipOk : styles.chipDraft]}>
              {t(published ? 'specialMeeting.chipReady' : 'specialMeeting.chipDraft')}
            </Text>
          ) : null}
          <Text style={[styles.chip, styles.chipPlain]}>
            {meeting.cleaningAfter === false ? t('specialMeeting.cleaningOff') : t('specialMeeting.chipCleaning')}
          </Text>
        </View>
        {meeting.note ? <Text style={styles.cardNote}>{meeting.note}</Text> : null}
        {canWrite ? (
          <Pressable onPress={onEdit} hitSlop={8} accessibilityRole="button" testID="special-meeting-edit">
            <Text style={styles.editLink}>{t('specialMeeting.edit')}</Text>
          </Pressable>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
    </Pressable>
  );
}

/**
 * The meeting's day, hour, place and what it means for the week — the
 * mockup's «Добавить встречу собрания». The programme itself is filled on
 * the Programme screen, where every meeting is.
 */
export function SpecialMeetingEditor({
  visit,
  meeting,
  versions,
  onClose,
}: {
  visit: SpecialEvent;
  meeting: SpecialEvent | null;
  versions: MeetingSettingsVersion[] | undefined;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const offerUndo = useUndo();
  const moves = useMeetingMoves();
  const days = daysOf(visit);
  const lang = i18n.language;
  const [date, setDate] = useState(meeting?.date ?? days.find((d) => new Date(`${d}T00:00:00`).getDay() === 6) ?? days[0]);
  const [time, setTime] = useState(meeting?.time ?? '');
  const [elsewhere, setElsewhere] = useState(!!meeting?.elsewhere);
  const [address, setAddress] = useState(meeting?.address ?? '');
  const [replaces, setReplaces] = useState<MeetingKind | null>(meeting?.replacesKind ?? null);
  const initialLang = meeting?.translateTo ?? null;
  const [translate, setTranslate] = useState(meeting ? !!initialLang : true);
  const [language, setLanguage] = useState<string>(initialLang ?? 'de');
  const [otherLang, setOtherLang] = useState(
    initialLang && !(SPECIAL_LANGS as readonly string[]).includes(initialLang) ? initialLang : '',
  );
  const [invited, setInvited] = useState<string[]>(meeting?.invitedCongregations ?? []);
  const [invitedDraft, setInvitedDraft] = useState('');
  const [cleaning, setCleaning] = useState(meeting ? meeting.cleaningAfter !== false : true);
  const [note, setNote] = useState(meeting?.note ?? '');
  const [error, setError] = useState<string | null>(null);

  const rules = useMemo(() => {
    const week = mondayOf(date);
    return weekRules({
      weekStartISO: week,
      version: effectiveVersionFor(versions, week) ?? null,
      events: [],
      moves,
    });
  }, [date, versions, moves]);
  const kinds = (['midweek', 'weekend'] as MeetingKind[]).filter((k) => rules.meetingOf(k).held);
  const timeOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(time.trim());
  const langValue = !translate ? null : language === 'other' ? otherLang.trim() || null : language;
  const valid = timeOk && (!elsewhere || address.trim().length > 0) && (!translate || !!langValue);

  const input = (): SpecialMeetingInput => ({
    date,
    time: time.trim(),
    elsewhere,
    address: elsewhere ? address.trim() : null,
    replacesKind: replaces && kinds.includes(replaces) ? replaces : null,
    translateTo: langValue,
    invitedCongregations: invited.length ? invited : null,
    cleaningAfter: cleaning,
    note: note.trim() || null,
  });

  const saveM = useMutation({
    mutationFn: () => (meeting ? specialMeetingsApi.update(meeting.id, input()) : specialMeetingsApi.create(visit.id, input())),
    onSuccess: (sheet) => {
      invalidateAfterEventChange(qc);
      void qc.invalidateQueries({ queryKey: ['memorial'] });
      onClose();
      // A new meeting's programme is the next thing to do — where every
      // meeting's programme is.
      if (!meeting) router.push({ pathname: '/schedule', params: { week: mondayOf(sheet.event.date), meeting: 'special' } });
    },
    onError: (e) => setError(extractErrorMessage(e) || t('specialMeeting.saveFailed')),
  });
  const meetingId = meeting?.id ?? '';
  const removeM = useMutation({
    mutationFn: () => specialMeetingsApi.remove(meetingId),
    onSuccess: () => {
      invalidateAfterEventChange(qc);
      onClose();
      offerUndo({
        message: t('specialMeeting.removed'),
        undo: async () => {
          await specialMeetingsApi.restore(meetingId);
          invalidateAfterEventChange(qc);
          void qc.invalidateQueries({ queryKey: ['memorial'] });
        },
      });
    },
    onError: (e) => setError(extractErrorMessage(e) || t('specialMeeting.saveFailed')),
  });

  const dm = (iso: string) => new Date(`${iso}T00:00:00`);
  const midweekDate = rules.meetingOf('midweek').date;
  const weekendDate = rules.meetingOf('weekend').date;
  const kindSub = (k: MeetingKind) => {
    const d = k === 'midweek' ? midweekDate : weekendDate;
    return d ? dm(d).toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  };

  return (
    <Sheet
      visible
      title={meeting ? t('specialMeeting.editTitle') : t('specialMeeting.add')}
      subtitle={t('specialMeeting.editSub', {
        visit: t('specialEvents.types.branch_representative_visit'),
      })}
      onClose={onClose}
      fills
      closeLabel={t('common.cancel')}
      footer={
        <View style={{ gap: 6 }}>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable
            disabled={!valid || saveM.isPending}
            onPress={() => {
              setError(null);
              saveM.mutate();
            }}
            style={[styles.saveBtn, (!valid || saveM.isPending) && { opacity: 0.5 }]}
            accessibilityRole="button"
            testID="special-meeting-save"
          >
            {saveM.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.saveText}>{meeting ? t('common.save') : t('specialMeeting.createDraft')}</Text>
            )}
          </Pressable>
          {!meeting ? <Text style={styles.footHint}>{t('specialMeeting.createHint')}</Text> : null}
        </View>
      }
    >
      <KeyboardScroll pad={false} contentContainerStyle={styles.form}>
        <Text style={styles.label}>{t('specialMeeting.day')}</Text>
        <View style={styles.row}>
          {days.map((d) => {
            const on = d === date;
            return (
              <Pressable
                key={d}
                onPress={() => setDate(d)}
                style={[styles.dayChip, on && styles.dayChipOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                {...ariaPressed(on)}
              >
                <Text style={[styles.dayDow, on && styles.onText]}>
                  {dm(d).toLocaleDateString(lang, { weekday: 'short' })}
                </Text>
                <Text style={[styles.dayNum, on && styles.onText]}>{dm(d).getDate()}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.hint}>{t('specialMeeting.dayHint')}</Text>

        <Text style={styles.label}>{t('specialMeeting.start')}</Text>
        <TextInput
          value={time}
          onChangeText={(v) => setTime(v.replace(/[^0-9:]/g, '').slice(0, 5))}
          placeholder="16:00"
          placeholderTextColor="#94a3b8"
          style={[styles.input, styles.timeInput, time.length > 0 && !timeOk && styles.inputBad]}
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          testID="special-meeting-time"
        />
        <Text style={styles.hint}>{t('specialMeeting.endByProgramme')}</Text>

        <Text style={styles.label}>{t('specialMeeting.place')}</Text>
        <View style={styles.row}>
          <Choice
            on={!elsewhere}
            title={t('specialMeeting.hall')}
            onPress={() => {
              setElsewhere(false);
              setCleaning(true);
            }}
          />
          <Choice
            on={elsewhere}
            title={t('specialMeeting.elsewhere')}
            onPress={() => {
              setElsewhere(true);
              setCleaning(false);
            }}
          />
        </View>
        {elsewhere ? (
          <TextInput
            value={address}
            onChangeText={setAddress}
            placeholder={t('specialMeeting.addressPlaceholder')}
            placeholderTextColor="#94a3b8"
            style={styles.input}
            maxLength={500}
          />
        ) : null}

        <Text style={styles.label}>{t('specialMeeting.weekMeetings')}</Text>
        <View style={{ gap: 8 }}>
          <Choice
            on={!replaces}
            title={t('specialMeeting.extra')}
            sub={t('specialMeeting.extraSub')}
            onPress={() => setReplaces(null)}
          />
          {kinds.map((k) => (
            <Choice
              key={k}
              on={replaces === k}
              title={t(`specialMeeting.instead.${k}`)}
              sub={kindSub(k)}
              onPress={() => setReplaces(k)}
            />
          ))}
        </View>
        {replaces ? <Text style={styles.warn}>{t('specialMeeting.insteadNote')}</Text> : null}

        <View style={styles.toggleRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.toggleTitle}>{t('specialMeeting.translation')}</Text>
            <Text style={styles.hint}>{t('specialMeeting.translationSub')}</Text>
          </View>
          <Switch value={translate} onValueChange={setTranslate} />
        </View>
        {translate ? (
          <>
            <View style={styles.row}>
              {[...SPECIAL_LANGS, 'other'].map((code) => (
                <Pressable
                  key={code}
                  onPress={() => setLanguage(code)}
                  style={[styles.chipBtn, language === code && styles.chipBtnOn]}
                  accessibilityRole="button"
                >
                  <Text style={[styles.chipBtnText, language === code && styles.onText]}>
                    {code === 'other' ? t('specialMeeting.otherLang') : t(`specialMeeting.lang.${code}`)}
                  </Text>
                </Pressable>
              ))}
            </View>
            {language === 'other' ? (
              <TextInput
                value={otherLang}
                onChangeText={setOtherLang}
                placeholder={t('specialMeeting.otherLangPlaceholder')}
                placeholderTextColor="#94a3b8"
                style={styles.input}
                maxLength={40}
              />
            ) : null}
            <Text style={styles.hint}>{t('specialMeeting.interpreterHint')}</Text>
          </>
        ) : null}

        <Text style={styles.label}>{t('specialMeeting.invited')}</Text>
        <View style={styles.row}>
          {invited.map((name) => (
            <Pressable
              key={name}
              onPress={() => setInvited(invited.filter((x) => x !== name))}
              style={styles.invitedChip}
              accessibilityRole="button"
              accessibilityLabel={t('specialMeeting.invitedRemove', { name })}
            >
              <Text style={styles.invitedText}>{name}</Text>
              <Ionicons name="close" size={14} color="#475569" />
            </Pressable>
          ))}
        </View>
        {invited.length < 10 ? (
          <View style={styles.addRow}>
            <TextInput
              value={invitedDraft}
              onChangeText={setInvitedDraft}
              placeholder={t('specialMeeting.invitedPlaceholder')}
              placeholderTextColor="#94a3b8"
              style={[styles.input, { flex: 1 }]}
              maxLength={80}
              onSubmitEditing={() => {
                const v = invitedDraft.trim();
                if (v && !invited.includes(v)) setInvited([...invited, v]);
                setInvitedDraft('');
              }}
            />
            <Pressable
              disabled={!invitedDraft.trim()}
              onPress={() => {
                const v = invitedDraft.trim();
                if (v && !invited.includes(v)) setInvited([...invited, v]);
                setInvitedDraft('');
              }}
              style={[styles.addBtn, !invitedDraft.trim() && { opacity: 0.4 }]}
              accessibilityRole="button"
            >
              <Ionicons name="add" size={20} color="#fff" />
            </Pressable>
          </View>
        ) : null}

        <View style={styles.toggleRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.toggleTitle}>{t('specialMeeting.cleaning')}</Text>
            <Text style={styles.hint}>
              {cleaning ? t('specialMeeting.cleaningOn') : t('specialMeeting.cleaningOff')}
            </Text>
          </View>
          <Switch value={cleaning} onValueChange={setCleaning} />
        </View>

        <Text style={styles.label}>{t('specialMeeting.note')}</Text>
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder={t('specialMeeting.notePlaceholder')}
          placeholderTextColor="#94a3b8"
          style={[styles.input, { minHeight: 64 }]}
          multiline
          maxLength={2000}
        />

        {meeting ? (
          <Pressable
            onPress={async () => {
              const ok = await confirm({
                title: t('specialMeeting.removeTitle'),
                body: t('specialMeeting.removeBody'),
                confirmLabel: t('specialMeeting.removeConfirm'),
                danger: true,
              });
              if (ok) removeM.mutate();
            }}
            style={styles.removeRow}
            accessibilityRole="button"
          >
            <Ionicons name="trash-outline" size={16} color="#dc2626" />
            <Text style={styles.removeText}>{t('specialMeeting.remove')}</Text>
          </Pressable>
        ) : null}
      </KeyboardScroll>
    </Sheet>
  );
}

function Choice({ on, title, sub, onPress }: { on: boolean; title: string; sub?: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.choice, on && styles.choiceOn]}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
    >
      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={18} color={on ? SPECIAL_ACCENT : '#94a3b8'} />
      <View style={{ flex: 1 }}>
        <Text style={styles.choiceTitle}>{title}</Text>
        {sub ? <Text style={styles.choiceSub}>{sub}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8, marginTop: 8 },
  sectionTitle: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 11,
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  addCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#a5b4fc',
    backgroundColor: '#eef2ff',
    borderRadius: 14,
    padding: 14,
  },
  addTitle: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#312e81' },
  addHint: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#4f46e5', marginTop: 2, lineHeight: 17 },
  card: {
    flexDirection: 'row',
    gap: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    borderLeftWidth: 4,
    borderLeftColor: SPECIAL_ACCENT,
  },
  dateTile: {
    width: 48,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#eef2ff',
    alignSelf: 'flex-start',
  },
  dateNum: { fontFamily: 'Manrope_800ExtraBold', fontSize: 20, color: SPECIAL_ACCENT },
  dateDow: { fontFamily: 'Manrope_700Bold', fontSize: 11, color: '#4f46e5', textTransform: 'uppercase' },
  cardTitle: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0f172a' },
  cardLine: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#334155' },
  cardSub: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b', lineHeight: 17 },
  cardNote: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#475569', lineHeight: 17 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  chip: {
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  chipOk: { backgroundColor: '#dcfce7', color: '#15803d' },
  chipDraft: { backgroundColor: '#fef3c7', color: '#b45309' },
  chipPlain: { backgroundColor: '#f1f5f9', color: '#475569' },
  editLink: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: SPECIAL_ACCENT, marginTop: 4 },
  form: { gap: 10, padding: 16, paddingBottom: 24 },
  label: { fontFamily: 'Manrope_700Bold', fontSize: 12, color: '#475569', marginTop: 6 },
  hint: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#94a3b8', lineHeight: 17 },
  warn: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#b45309', lineHeight: 17 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  dayChip: {
    minWidth: 56,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#fff',
  },
  dayChipOn: { backgroundColor: SPECIAL_ACCENT, borderColor: SPECIAL_ACCENT },
  dayDow: { fontFamily: 'Manrope_700Bold', fontSize: 11, color: '#64748b', textTransform: 'uppercase' },
  dayNum: { fontFamily: 'Manrope_800ExtraBold', fontSize: 18, color: '#0f172a' },
  onText: { color: '#fff' },
  input: {
    fontFamily: 'Manrope_400Regular',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#0f172a',
    backgroundColor: '#fff',
  },
  inputBad: { borderColor: '#f87171' },
  timeInput: { width: 96, textAlign: 'center' },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#fff',
    flexGrow: 1,
  },
  choiceOn: { borderColor: SPECIAL_ACCENT, borderWidth: 2, backgroundColor: '#eef2ff' },
  choiceTitle: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#0f172a' },
  choiceSub: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b', marginTop: 2 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
  toggleTitle: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#0f172a' },
  chipBtn: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#fff',
  },
  chipBtnOn: { backgroundColor: SPECIAL_ACCENT, borderColor: SPECIAL_ACCENT },
  chipBtnText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#334155' },
  invitedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f1f5f9',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  invitedText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#334155' },
  addRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  addBtn: { backgroundColor: SPECIAL_ACCENT, borderRadius: 10, padding: 10 },
  saveBtn: { backgroundColor: SPECIAL_ACCENT, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  saveText: { color: '#fff', fontFamily: 'Manrope_700Bold', fontSize: 15 },
  footHint: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#64748b', textAlign: 'center' },
  error: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#dc2626' },
  removeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 10, marginTop: 6 },
  removeText: { fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#dc2626' },
});
