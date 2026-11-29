import { KeyboardScroll } from '../../../components/KeyboardScroll';
import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { KIND_LOOK, KindKey, mayKeepEvent } from '../../../lib/event-view';
import { usePermissions } from '../../../lib/permissions';
import { router, useLocalSearchParams } from 'expo-router';
import { useMayOpen } from '../../../lib/useMayOpen';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { specialEventsApi } from '../../../lib/api';
import {
  eventErrorMessage,
  invalidateAfterEventChange,
} from '../../../lib/special-event-effects';
import {
  EventFormValue,
  emptyEventForm,
  CIRCUIT_OVERSEER_VISIT_TYPE,
  meetingPayload,
} from '../../../components/SpecialEventForm';
import { EventFormScreen } from '../../../components/EventFormScreen';

export default function NewSpecialEventScreen() {
  const { t } = useTranslation();
  const mayOpen = useMayOpen();
  const qc = useQueryClient();
  const perms = usePermissions();
  // The kinds these rights may make: the cleaning coordinator the general
  // cleaning only (R-09) — then there is nothing to choose.
  const choices = CHOICES.filter((k) => mayKeepEvent(perms, k));
  // A door may name the kind and the day — the cleaning week opens the
  // general cleaning on its own Saturday. Read only when these rights may make it.
  // The Memorial's campaign task (R-40) also names the last day and the title;
  // each is only a start, the form keeps every field editable.
  const params = useLocalSearchParams<{
    kind?: string;
    date?: string;
    endDate?: string;
    title?: string;
  }>();
  const asked = choices.find((k) => k === params.kind) ?? null;
  // A door that names a kind these rights may NOT make carries nothing over:
  // not the kind, not its day, not its title. Before, the one kind left was
  // taken instead — the cleaning week's door opened a CAMPAIGN on the
  // cleaning Saturday for the service overseer (review of 29 November).
  const refused = typeof params.kind === 'string' && params.kind !== '' && !asked;
  const only = asked ?? (!refused && choices.length === 1 ? choices[0] : null);
  const isDay = (v: unknown): v is string =>
    typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const askedDate = !refused && isDay(params.date) ? params.date : '';
  const askedEnd =
    askedDate && isDay(params.endDate) && params.endDate >= askedDate ? params.endDate : '';
  const askedTitle =
    !refused && typeof params.title === 'string' ? params.title.trim().slice(0, 200) : '';
  const [form, setForm] = useState<EventFormValue>(() => {
    if (!only) return emptyEventForm();
    const start = startForm(only, t);
    return {
      ...start,
      date: askedDate,
      endDate: askedEnd,
      title: askedTitle || start.title,
    };
  });
  // The kind first (27 September): what follows depends on it, and a form
  // that asked everything of everyone made the visit and the convention look
  // alike.
  const [picked, setPicked] = useState(!!only);
  const pick = (kind: (typeof CHOICES)[number]) => {
    setForm(startForm(kind, t));
    setPicked(true);
  };

  const mutation = useMutation({
    mutationFn: () =>
      specialEventsApi.create({
        title: form.title.trim(),
        type: form.type.trim() || undefined,
        date: form.date.trim(),
        endDate: form.endDate.trim() || undefined,
        time: form.time.trim() || undefined,
        timeEnd: form.timeEnd.trim() || undefined,
        address: form.address.trim() || undefined,
        mapUrl: form.mapUrl.trim() || undefined,
        programUrl: form.programUrl.trim() || undefined,
        note: form.note.trim() || undefined,
        ...meetingPayload(form),
        coFirstName: form.coFirstName.trim() || undefined,
        coLastName: form.coLastName.trim() || undefined,
        coWifeName: form.coWifeName.trim() || undefined,
        coWifeComes:
          form.type.trim() === CIRCUIT_OVERSEER_VISIT_TYPE
            ? form.coWifeComes
            : undefined,
        coRole:
          form.type.trim() === CIRCUIT_OVERSEER_VISIT_TYPE
            ? form.coRole
            : undefined,
        coAccommodationAddress: form.coAccommodationAddress.trim() || undefined,
        coMidweekDow:
          form.type.trim() === CIRCUIT_OVERSEER_VISIT_TYPE
            ? form.coMidweekDow
            : undefined,
        auxReducedHours:
          form.type.trim() === 'campaign' ? form.auxReducedHours : undefined,
        // In the hall or elsewhere: the Memorial only (27 November 2026).
        elsewhere:
          form.type.trim() === 'memorial' ? form.elsewhere : undefined,
      }),
    // The new event opens — not the list it was made from: that is where
    // the next thing to do with it (the visit schedule, the programme link)
    // is.
    onSuccess: (created) => {
      invalidateAfterEventChange(qc);
      router.replace(`/special-events/${created.id}` as never);
    },
  });

  if (!picked) {
    return (
      <KeyboardScroll contentContainerStyle={styles.container}>
        <Text style={styles.chooseTitle}>{t('specialEvents.create.title')}</Text>
        <Text style={styles.chooseSub}>{t('specialEvents.create.subtitle')}</Text>
        <View style={styles.choices}>
          {choices.map((k, i) => {
            const look = KIND_LOOK[k as KindKey];
            return (
              <Pressable
                key={k}
                onPress={() => pick(k)}
                style={({ pressed }) => [
                  styles.choice,
                  i > 0 && styles.choiceBorder,
                  pressed && { backgroundColor: '#f8fafc' },
                ]}
              >
                <View style={[styles.choiceIcon, { backgroundColor: look.soft }]}>
                  <Ionicons name={look.icon as never} size={20} color={look.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceName}>
                    {k === 'other'
                      ? t('specialEvents.create.other')
                      : t(`specialEvents.types.${k}`)}
                  </Text>
                  <Text style={styles.choiceHint}>
                    {t(`specialEvents.create.hint.${k}`)}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
              </Pressable>
            );
          })}
        </View>
        {/* The note is for everybody who makes events; the way into the log
            only for whoever the log is for — the body coordinator who is not
            the talk coordinator was sent onto a refusal (6 October). */}
        {mayOpen('/talk-coordinator/log') ? (
          <Pressable
            style={styles.talkNote}
            onPress={() => router.push('/talk-coordinator/log' as never)}
          >
            <Text style={styles.talkNoteText}>
              {t('specialEvents.create.specialTalk')}{' '}
              <Text style={styles.talkNoteLink}>
                {t('specialEvents.create.openLog')}
              </Text>
            </Text>
          </Pressable>
        ) : (
          <View style={styles.talkNote}>
            <Text style={styles.talkNoteText}>
              {t('specialEvents.create.specialTalk')}
            </Text>
          </View>
        )}
      </KeyboardScroll>
    );
  }

  return (
    <EventFormScreen
      value={form}
      onChange={setForm}
      isNew
      saving={mutation.isPending}
      errorText={mutation.isError ? eventErrorMessage(mutation.error, t) : null}
      onSave={() => mutation.mutate()}
    />
  );
}

/** The form as a kind opens it. */
function startForm(kind: (typeof CHOICES)[number], t: (k: string) => string): EventFormValue {
  const isOther = kind === 'other';
  return {
    ...emptyEventForm(),
    type: isOther ? '' : kind,
    title: isOther ? '' : t(`specialEvents.types.${kind}`),
    // A branch representative's day usually changes the meeting rather
    // than cancelling it — the form opens on that answer.
    meetingMode: kind === 'branch_representative_visit' ? 'changed' : 'usual',
  };
}

const CHOICES = [
  'circuit_overseer_visit',
  'circuit_assembly',
  'regional_convention',
  'memorial',
  'branch_representative_visit',
  'campaign',
  // For the invited only (10 November 2026).
  'kingdom_ministry_school_elders',
  'kingdom_ministry_school_servants',
  'pioneer_special_meeting',
  'general_cleaning',
  'other',
] as const;

const styles = StyleSheet.create({
  container: { padding: 16, backgroundColor: '#f8fafc' },
  chooseTitle: {
    fontSize: 24,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#0f172a',
  },
  chooseSub: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#64748b', marginTop: 4, marginBottom: 14 },
  choices: {
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
  },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  choiceBorder: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  choiceIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceName: {
    fontSize: 16,
    fontFamily: 'Manrope_700Bold',
    color: '#0f172a',
  },
  choiceHint: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b', marginTop: 2, lineHeight: 18 },
  talkNote: {
    marginTop: 16,
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#fdf4ff',
    borderWidth: 1,
    borderColor: '#f5d0fe',
  },
  talkNoteText: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#86198f', lineHeight: 20 },
  talkNoteLink: { fontFamily: 'Manrope_700Bold' },
});
