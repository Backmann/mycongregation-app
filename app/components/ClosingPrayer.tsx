import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { isAxiosError } from 'axios';
import {
  assignmentsApi,
  conductLiveApi,
  extractErrorMessage,
  meetingSettingsApi,
  publishersApi,
  serverClockOffset,
  specialEventsApi,
  type Assignment,
  type ConductLiveAnswer,
  type Paginated,
} from '../lib/api';
import { closingPrayerOf, type ClosingPrayer } from '../lib/closing-prayer';
import { programmeStartMs } from '../lib/conduct-auto';
import { formatDateISO, startOfWeekMonday } from '../lib/dates';
import { effectiveVersionFor } from '../lib/meeting-schedule';
import { getPartLabel } from '../lib/parts';
import { refreshProgramme } from '../lib/programme-refresh';
import { useMeetingMoves } from '../lib/useMeetingMoves';
import { weekRules } from '../lib/week-rules';

/**
 * «ДОКЛАДЧИК ОСТАНЕТСЯ?» (R-87, 29 December 2026). Asked of the chairman on
 * Home on the meeting's day — he receives the guest and knows — and, while he
 * has not said, of the timekeeper during the study. One answer is enough, and
 * it may be changed. With no answer the stage shows both names.
 */
export function GuestStaysCard({
  week,
  closing,
  secondName,
  now,
}: {
  week: string;
  closing: Extract<ClosingPrayer, { who: 'guest' }>;
  secondName: string | null;
  /** «остался?» while the meeting closes, «останется?» before it. */
  now: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const say = useMutation({
    mutationFn: (stays: boolean | null) => conductLiveApi.guestStays(week, stays, closing.about),
    onSettled: () =>
      Promise.all([
        refreshProgramme(qc),
        qc.invalidateQueries({ queryKey: ['closing-prayer', week] }),
        qc.invalidateQueries({ queryKey: ['conduct-assignments', week, 'weekend'] }),
      ]),
  });
  const asked = closing.stays === null;
  const title = asked
    ? t(now ? 'closingPrayer.askNow' : 'closingPrayer.ask')
    : closing.stays
      ? t('closingPrayer.prays', { name: closing.guest })
      : secondName
        ? t('closingPrayer.prays', { name: secondName })
        : t('closingPrayer.decide');
  return (
    <View style={[styles.card, asked && styles.asked]}>
      <Text style={styles.over}>{getPartLabel('weekend_closing_prayer')}</Text>
      <Text style={styles.title}>{title}</Text>
      {asked ? <Text style={styles.guest}>{closing.guest}</Text> : null}
      <Text style={styles.sub}>
        {asked
          ? secondName
            ? t('closingPrayer.ifNo', { name: secondName })
            : t('closingPrayer.ifNoNobody')
          : t(closing.stays ? 'closingPrayer.stays' : 'closingPrayer.leaves')}
      </Text>
      {asked ? (
        <View style={styles.row}>
          {([true, false] as const).map((stays) => (
            <Pressable
              key={String(stays)}
              style={[styles.button, styles.half, say.isPending && styles.busy]}
              disabled={say.isPending}
              onPress={() => say.mutate(stays)}
              accessibilityRole="button"
            >
              <Text style={styles.buttonText}>
                {t(stays ? (now ? 'closingPrayer.yesNow' : 'closingPrayer.yes') : now ? 'closingPrayer.noNow' : 'closingPrayer.no')}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <Pressable
          style={[styles.button, say.isPending && styles.busy]}
          disabled={say.isPending}
          onPress={() => say.mutate(null)}
          accessibilityRole="button"
        >
          <Text style={[styles.buttonText, styles.link]}>{t('closingPrayer.change')}</Text>
        </Pressable>
      )}
      {say.isError ? (
        <Text style={styles.failed} accessibilityRole="alert">
          {isAxiosError(say.error) && say.error.response ? extractErrorMessage(say.error) : t('closingPrayer.failed')}
        </Text>
      ) : null}
    </View>
  );
}

/** How long after its hour the weekend meeting is surely over. */
const MEETING_MS = 120 * 60_000;

/** The chairman's own, on Home, on the day of the weekend meeting he chairs. */
export function GuestStaysHome() {
  const week = formatDateISO(startOfWeekMonday(new Date()));
  // What ConductLiveCard has asked already: who the server says he is.
  const { data: live } = useQuery<ConductLiveAnswer>({
    queryKey: ['conduct-live-home', week, 'weekend'],
    queryFn: () => conductLiveApi.get(week, 'weekend'),
    enabled: false,
  });
  const { data: settings } = useQuery({
    queryKey: ['meeting-settings'],
    queryFn: () => meetingSettingsApi.getOverview(),
    staleTime: 60 * 60 * 1000,
  });
  const moves = useMeetingMoves();
  const { data: events } = useQuery({
    queryKey: ['special-events', 'all'],
    queryFn: () => specialEventsApi.list({ all: true }),
    staleTime: 60 * 60 * 1000,
  });
  const meeting = weekRules({
    weekStartISO: week,
    version: effectiveVersionFor(settings?.versions, week),
    events: events ?? [],
    moves,
  }).meetingOf('weekend');
  const start = programmeStartMs(meeting.time, meeting.date, serverClockOffset());
  const mine =
    !!live?.roles?.isChairman &&
    meeting.held &&
    meeting.date === formatDateISO(new Date()) &&
    (start === null || Date.now() < start + MEETING_MS);
  const { data: rows } = useQuery<Paginated<Assignment>>({
    queryKey: ['closing-prayer', week],
    queryFn: () => assignmentsApi.list({ weekStart: week, eventType: 'weekend', limit: 200 }),
    enabled: mine,
    // The timekeeper may have answered meanwhile, or the guest been replaced.
    refetchInterval: 60_000,
  });
  const { data: people } = useQuery({
    queryKey: ['publishers', 'roster'],
    queryFn: () => publishersApi.roster(),
    staleTime: 5 * 60 * 1000,
    enabled: mine,
  });
  const closing = useMemo(
    () => closingPrayerOf((rows?.data ?? []).filter((r) => r.weekStartDate.slice(0, 10) === week)),
    [rows, week],
  );
  if (!mine || closing?.who !== 'guest') return null;
  const second = people?.data.find((p) => p.id === closing.secondId)?.displayName ?? null;
  return <GuestStaysCard week={week} closing={closing} secondName={second} now={false} />;
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#ffffff', borderRadius: 16, borderWidth: 1, borderColor: '#e2e8f0', padding: 16, gap: 6 },
  asked: { backgroundColor: '#fffbeb', borderColor: '#fcd34d' },
  over: { fontSize: 13, fontFamily: 'Manrope_600SemiBold', color: '#475569' },
  title: { fontSize: 19, lineHeight: 26, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  guest: { fontSize: 16, lineHeight: 22, fontFamily: 'Manrope_600SemiBold', color: '#0369a1' },
  sub: { fontSize: 14, lineHeight: 20, fontFamily: 'Manrope_400Regular', color: '#475569' },
  row: { flexDirection: 'row', gap: 10, marginTop: 4 },
  button: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  half: { flex: 1 },
  busy: { opacity: 0.5 },
  buttonText: { fontSize: 15, fontFamily: 'Manrope_700Bold', color: '#0f172a', textAlign: 'center' },
  link: { color: '#0369a1' },
  failed: { fontSize: 14, lineHeight: 20, fontFamily: 'Manrope_600SemiBold', color: '#b91c1c' },
});
