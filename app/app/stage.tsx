import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../lib/auth';
import {
  assignmentsApi,
  authApi,
  conductLiveApi,
  meetingSettingsApi,
  publishersApi,
  serverClockOffset,
  specialEventsApi,
} from '../lib/api';
import { addDays, formatDateISO, parseISODate, startOfWeekMonday } from '../lib/dates';
import { effectiveVersionFor } from '../lib/meeting-schedule';
import { weekRules, type MeetingKind } from '../lib/week-rules';
import { programmeStartMs } from '../lib/conduct-auto';
import ConductScreen from './(app)/schedule/conduct';
import { StageChrome } from '../components/ConductStage';
import { useMeetingMoves } from '../lib/useMeetingMoves';

/**
 * THE SCREEN ON THE STAGE (20 October 2026).
 *
 * The laptop at the lectern signs in with an account of its own, role
 * `stage` (made in User management, components/StageScreenSheets.tsx). It
 * lands here and nowhere else (app/index.tsx, app/(app)/_layout.tsx):
 *
 *  - on a meeting's day: the chairman's screen of that meeting, watching the
 *    timekeeper (app/(app)/schedule/conduct.tsx, which the account reaches
 *    as a watcher — the server lets it read the meeting and nothing else,
 *    server common/stage.ts);
 *  - between meetings: the clock and the next meeting.
 *
 * No tabs, no menus of the app. One small button opens this screen's own
 * menu, and only with the digits the brothers who set it up know — checked by
 * the server, a few tries a minute — so a child tapping the laptop gets
 * nowhere (Lionel: «чтобы ничего лишнего… не увидел»).
 */

const KINDS: MeetingKind[] = ['midweek', 'weekend'];
/** The menu closes itself when nobody touches it. */
const MENU_IDLE_MS = 20_000;

function statusOf(e: unknown): number | undefined {
  return (e as { response?: { status?: number } } | null)?.response?.status;
}


/** How often the hall screen asks again what day and hour each meeting is. */
const STAGE_RULES_REFRESH_MS = 2 * 60 * 1000;
/** How often the hall's screen asks whether a rehearsal runs (R-73). */
const STAGE_PRACTICE_POLL_MS = 3000;
/** From its hour the hall's screen belongs to the meeting for this long. */
const MEETING_MS = 2 * 60 * 60 * 1000;

export default function StageScreen() {
  const { t, i18n } = useTranslation();
  const { user, isLoading, signOut } = useAuth();
  const params = useLocalSearchParams<{ week?: string; kind?: string; practice?: string }>();

  // The day, re-read every half minute: the screen stays open for weeks.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const today = formatDateISO(now);

  const isStage = user?.role === 'stage';
  // What decides the day and the hour is asked again every few minutes
  // (7 November 2026). The screen stays open for days and the app never
  // refetches on focus, so a meeting moved this morning, a special event
  // added or new settings reached the hall only after someone reloaded it —
  // the tablet would have waited for Sunday 10:00 while the hall met on
  // Saturday evening.
  const settingsQuery = useQuery({
    queryKey: ['meeting-settings'],
    queryFn: () => meetingSettingsApi.getOverview(),
    staleTime: 60 * 60 * 1000,
    enabled: isStage,
    refetchInterval: isStage ? STAGE_RULES_REFRESH_MS : false,
  });
  const moves = useMeetingMoves({ refetchInterval: isStage ? STAGE_RULES_REFRESH_MS : undefined });
  const eventsQuery = useQuery({
    queryKey: ['special-events', 'all'],
    queryFn: () => specialEventsApi.list({ all: true }),
    staleTime: 60 * 60 * 1000,
    enabled: isStage,
    refetchInterval: isStage ? STAGE_RULES_REFRESH_MS : false,
  });

  /** The meetings of this week and the next three, by their real day. */
  const meetings = useMemo(() => {
    if (!settingsQuery.data) return [];
    const out: { week: string; kind: MeetingKind; date: string; time: string | null }[] = [];
    const monday = startOfWeekMonday(now);
    for (let w = 0; w < 4; w++) {
      const week = formatDateISO(addDays(monday, w * 7));
      const rules = weekRules({
        weekStartISO: week,
        version: effectiveVersionFor(settingsQuery.data.versions, week),
        events: eventsQuery.data ?? [],
        moves,
      });
      for (const kind of KINDS) {
        // Only a meeting that is HELD (4 November 2026): the hall screen
        // used to open a «meeting of today» in a convention week, and the
        // meeting the Memorial takes on its usual day.
        const m = rules.meetingOf(kind);
        if (m.date && m.held) out.push({ week, kind, date: m.date, time: m.time });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }, [settingsQuery.data, eventsQuery.data, moves, now]);

  const todays = meetings.find((m) => m.date === today) ?? null;
  const next = meetings.find((m) => m.date > today) ?? null;

  // A REHEARSAL ON THE HALL'S SCREEN (R-73, Lionel 22 November 2026: «как
  // будто встреча идёт сейчас… как взаимодействует наш лэптоп, ведение
  // встречи и экран»). The server gives the latest rehearsal under two hours
  // old — and none while a meeting of today runs: that one always comes
  // first. Shown once it has begun; an ended one is an empty run.
  const rehearsalQuery = useQuery({
    queryKey: ['stage-practice'],
    queryFn: () => conductLiveApi.stagePractice(),
    enabled: isStage,
    retry: false,
    refetchInterval: isStage ? STAGE_PRACTICE_POLL_MS : false,
  });
  const rehearsal = rehearsalQuery.data?.practice ?? null;
  const rehearsalBegun =
    !!rehearsal && typeof (rehearsal.live.state as { meetingStartedAt?: unknown } | null)?.meetingStartedAt === 'number';
  // …and from the hour of today's meeting on there is only the meeting
  // (R-84): it begins by itself, so the server has no run of it to go by.
  const todayStart = todays ? programmeStartMs(todays.time, todays.date, serverClockOffset()) : null;
  const meetingHour = todayStart !== null && Date.now() >= todayStart && Date.now() < todayStart + MEETING_MS;
  const rehearses = rehearsalBegun && !meetingHour;
  const rWeek = rehearses ? rehearsal.weekStartDate : null;
  const rKind = rehearses ? (rehearsal.kind as MeetingKind) : null;
  const target = useMemo(
    () =>
      rWeek && rKind
        ? { week: rWeek, kind: rKind, practice: '1' as const }
        : todays
          ? { week: todays.week, kind: todays.kind, practice: '0' as const }
          : null,
    [rWeek, rKind, todays],
  );

  // The meeting of the day — or the rehearsal — is opened in place: its
  // screen reads ?week&kind (&practice=1).
  useEffect(() => {
    if (!target) return;
    if (params.week !== target.week || params.kind !== target.kind || params.practice !== target.practice) {
      router.setParams({ week: target.week, kind: target.kind, practice: target.practice });
    }
  }, [target, params.week, params.kind, params.practice]);

  // The meeting of the day has ended (its run's end, ms): the clock and the
  // next meeting again, with the time it ended — never its result.
  const [done, setDone] = useState<{ endedAt: number | null } | null>(null);
  const onStageFinished = useCallback((d: { endedAt: number | null } | null) => setDone(d), []);
  useEffect(() => {
    setDone(null);
  }, [target?.week, target?.kind, target?.practice]);
  const insets = useSafeAreaInsets();
  // Whether the meeting's screen shows our menu in its header right now.
  const [chromeShown, setChromeShown] = useState(false);
  const chrome = useMemo(() => ({ shown: setChromeShown }), []);

  // ── the menu, behind the digits ───────────────────────────────────────
  const [menu, setMenu] = useState<'closed' | 'pin' | 'open'>('closed');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkAt, setCheckAt] = useState<number | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeMenu = useCallback(() => {
    setMenu('closed');
    setPin('');
    setPinError(null);
  }, []);
  const touch = useCallback(() => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(closeMenu, MENU_IDLE_MS);
  }, [closeMenu]);
  useEffect(() => {
    if (menu === 'closed') {
      if (idle.current) clearTimeout(idle.current);
      return;
    }
    touch();
    return () => {
      if (idle.current) clearTimeout(idle.current);
    };
  }, [menu, touch]);

  const unlock = async () => {
    if (busy) return;
    setBusy(true);
    setPinError(null);
    try {
      await authApi.stageUnlock(pin);
      setMenu('open');
    } catch (e) {
      setPinError(statusOf(e) === 429 ? t('stage.screen.tooMany') : t('stage.screen.wrongPin'));
    } finally {
      setPin('');
      setBusy(false);
      touch();
    }
  };

  if (isLoading) {
    return (
      <View style={[s.root, s.centre]}>
        <ActivityIndicator color="#94a3b8" />
      </View>
    );
  }
  if (!user) return <Redirect href="/(auth)/login" />;
  // A person never lands here: this is the stage screen's whole app.
  if (!isStage) return <Redirect href={'/(app)/home'} />;

  const label = user.displayLabel ?? t('stage.screen.title');
  const showMeeting =
    !!target && params.week === target.week && params.kind === target.kind && params.practice === target.practice;

  // In the header, beside the clock, clear of the status bar: on a phone the
  // old corner button sat under it and could not be found (21 October 2026).
  const menuButton = (
    <Pressable
      onPress={() => setMenu('pin')}
      style={({ pressed }) => [s.menuBtn, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={t('stage.screen.menu')}
      hitSlop={6}
    >
      <Ionicons name="ellipsis-horizontal" size={22} color="#cbd5e1" />
    </Pressable>
  );
  const ended = showMeeting && done !== null;

  return (
    <View style={s.root}>
      {showMeeting ? (
        // Kept mounted after the end, out of sight: an «Вернуть» on the
        // timekeeper's device brings the meeting back.
        <View style={ended ? { display: 'none' } : { flex: 1 }}>
          <StageChrome.Provider value={{ menu: menuButton, topInset: insets.top, shown: chrome.shown }}>
            {/* A new screen for the rehearsal and for the meeting: nothing of one
                is carried into the other. */}
            <ConductScreen
              key={`${target?.week}-${target?.kind}-${target?.practice}`}
              stageCheckAt={checkAt}
              onStageFinished={onStageFinished}
            />
          </StageChrome.Provider>
        </View>
      ) : null}
      {!showMeeting || ended ? (
        <Idle
          label={label}
          now={now}
          next={next}
          loading={settingsQuery.isLoading}
          language={i18n.language}
          menu={menuButton}
          topInset={insets.top}
          endedAt={ended ? (done?.endedAt ?? null) : null}
        />
      ) : null}

      {/* The meeting's screen in a state without its header (loading, no
          programme, no chairman…): the way out stays, top right. */}
      {showMeeting && !ended && !chromeShown ? (
        <View style={[s.floatMenu, { top: 16 + insets.top }]} testID="stage-float-menu">
          {menuButton}
        </View>
      ) : null}

      {menu !== 'closed' ? (
        <View style={s.overlay} onTouchStart={touch}>
          <View style={s.dialog}>
            <Text style={s.dialogTitle}>{t('stage.screen.menu')}</Text>
            {menu === 'pin' ? (
              <>
                <Text style={s.dialogText}>{t('stage.screen.pinHint')}</Text>
                <TextInput
                  style={s.pin}
                  value={pin}
                  onChangeText={(v) => {
                    setPin(v.replace(/\D/g, '').slice(0, 8));
                    touch();
                  }}
                  onSubmitEditing={() => void unlock()}
                  keyboardType="number-pad"
                  secureTextEntry
                  autoFocus
                  accessibilityLabel={t('stage.screen.pin')}
                  placeholder={t('stage.screen.pin')}
                  placeholderTextColor="#64748b"
                />
                {pinError ? <Text style={s.pinError}>{pinError}</Text> : null}
                <Pressable
                  onPress={() => void unlock()}
                  disabled={pin.length < 4 || busy}
                  style={[s.action, (pin.length < 4 || busy) && { opacity: 0.5 }]}
                  accessibilityRole="button"
                >
                  <Text style={s.actionText}>{t('stage.screen.open')}</Text>
                </Pressable>
              </>
            ) : (
              <>
                {showMeeting ? (
                  <Pressable
                    onPress={() => {
                      setCheckAt(Date.now());
                      closeMenu();
                    }}
                    style={s.action}
                    accessibilityRole="button"
                  >
                    <Text style={s.actionText}>{t('stage.screen.check')}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => void signOut()}
                  style={[s.action, s.actionDanger]}
                  accessibilityRole="button"
                >
                  <Text style={[s.actionText, { color: '#fca5a5' }]}>{t('stage.screen.signOut')}</Text>
                </Pressable>
              </>
            )}
            <Pressable onPress={closeMenu} style={s.back} accessibilityRole="button">
              <Text style={s.backText}>
                {/* «Вернуться к встрече» only where a meeting is on screen. */}
                {showMeeting && !ended ? t('stage.screen.back') : t('stage.screen.close')}
              </Text>
            </Pressable>
            <Text style={s.small}>{t('stage.screen.closesItself')}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** Between meetings: the clock, and what comes next. */
function Idle({
  label,
  now,
  next,
  loading,
  language,
  menu,
  topInset,
  endedAt,
}: {
  label: string;
  now: Date;
  next: { week: string; kind: MeetingKind; date: string; time: string | null } | null;
  loading: boolean;
  language: string;
  menu: ReactNode;
  topInset: number;
  /** Today's meeting has ended, at this moment (ms). */
  endedAt: number | null;
}) {
  const { t } = useTranslation();
  // A laptop at the lectern, and since 21 October also a phone: the clock and
  // the card follow the width instead of overflowing it.
  const { width } = useWindowDimensions();
  const narrow = width < 700;
  const clockSize = narrow ? Math.max(72, Math.min(150, width * 0.3)) : 180;
  // The minute, not the half minute the day is read at.
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 5_000);
    return () => clearInterval(id);
  }, []);

  const rows = useQuery({
    queryKey: ['stage-next', next?.week, next?.kind],
    queryFn: () => assignmentsApi.list({ weekStart: next!.week, eventType: next!.kind, limit: 200 }),
    enabled: !!next,
    staleTime: 10 * 60 * 1000,
  });
  const roster = useQuery({
    queryKey: ['publishers', 'roster'],
    queryFn: () => publishersApi.roster(),
    staleTime: 5 * 60 * 1000,
  });

  // The meeting's own hour from the week rules — an event «with changes» included.
  const time = next?.time ?? null;
  const chairmanId = rows.data?.data.find(
    (a) => a.weekStartDate === next?.week && a.partKey === `${next?.kind}_chairman`,
  )?.publisherId;
  const chairman = chairmanId ? roster.data?.data.find((p) => p.id === chairmanId)?.displayName ?? null : null;

  return (
    <View style={[s.root, s.idle, narrow && s.idleNarrow, { paddingTop: (narrow ? 22 : 28) + topInset }]}>
      <View style={s.header}>
        <View style={s.brandRow}>
          <View style={s.brand}>
            <Text style={s.brandText}>C</Text>
          </View>
          <Text style={s.headerLabel} numberOfLines={1}>
            {label}
          </Text>
        </View>
        <View style={s.headRight}>
          {narrow ? null : (
            <View style={s.pill}>
              <Ionicons name="eye-outline" size={17} color="#94a3b8" />
              <Text style={s.pillText}>{t('stage.screen.viewOnly')}</Text>
            </View>
          )}
          {menu}
        </View>
      </View>

      <View style={s.centreCol}>
        {endedAt !== null ? (
          <View style={s.endedPill}>
            <Ionicons name="checkmark-circle" size={20} color="#4ade80" />
            <Text style={s.endedText}>
              {t('stage.screen.ended', {
                time: new Date(endedAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hour12: false }),
              })}
            </Text>
          </View>
        ) : null}
        <Text style={[s.bigClock, { fontSize: clockSize, lineHeight: clockSize, letterSpacing: narrow ? -2 : -5 }]}>
          {clock.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hour12: false })}
        </Text>
        <Text style={s.date}>
          {now.toLocaleDateString(language, { weekday: 'long', day: 'numeric', month: 'long' })}
        </Text>
        {loading ? null : next ? (
          <View style={[s.nextCard, narrow && s.nextCardNarrow]}>
            <Text style={s.nextHead}>{t('stage.screen.next')}</Text>
            <Text style={s.nextTitle}>
              {t(next.kind === 'weekend' ? 'stage.screen.weekend' : 'stage.screen.midweek', {
                day: parseISODate(next.date).toLocaleDateString(language, {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                }),
              })}
            </Text>
            <Text style={s.nextSub}>
              {[time ? t('stage.screen.startsAt', { time }) : null, chairman ? t('stage.screen.chairman', { name: chairman }) : null]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        ) : (
          <Text style={s.date}>{t('stage.screen.noNext')}</Text>
        )}
        <Text style={s.small}>{t('stage.screen.opensItself')}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b1220' },
  centre: { alignItems: 'center', justifyContent: 'center' },
  idle: { paddingHorizontal: 40, paddingTop: 28, paddingBottom: 32 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 24, minHeight: 44 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 14, flexShrink: 1 },
  brand: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#0e7490', alignItems: 'center', justifyContent: 'center' },
  brandText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 20, color: '#ffffff' },
  headerLabel: { fontFamily: 'Manrope_600SemiBold', fontSize: 17, color: '#cbd5e1', flexShrink: 1 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#121b2e',
    borderWidth: 1,
    borderColor: '#22304a',
  },
  pillText: { fontFamily: 'Manrope_600SemiBold', fontSize: 16, color: '#cbd5e1' },
  centreCol: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  bigClock: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 180,
    lineHeight: 180,
    color: '#e2e8f0',
    fontVariant: ['tabular-nums'],
    letterSpacing: -5,
  },
  date: { fontFamily: 'Manrope_500Medium', fontSize: 26, color: '#94a3b8', textAlign: 'center' },
  nextCard: {
    marginTop: 30,
    backgroundColor: '#121b2e',
    borderWidth: 1,
    borderColor: '#22304a',
    borderRadius: 20,
    paddingHorizontal: 34,
    paddingVertical: 24,
    minWidth: 520,
    maxWidth: '100%',
  },
  nextHead: { fontFamily: 'Manrope_700Bold', fontSize: 14, letterSpacing: 1.6, color: '#94a3b8', textTransform: 'uppercase' },
  nextTitle: { fontFamily: 'Manrope_700Bold', fontSize: 30, color: '#f1f5f9', marginTop: 12 },
  nextSub: { fontFamily: 'Manrope_500Medium', fontSize: 21, color: '#94a3b8', marginTop: 8 },
  small: { fontFamily: 'Manrope_500Medium', fontSize: 16, color: '#8592a8', textAlign: 'center' },
  // The screen's own menu, in its header row beside the clock — big enough
  // to find, plain enough not to be read as part of the meeting.
  menuBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#121b2e',
    borderWidth: 1,
    borderColor: '#22304a',
  },
  headRight: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  idleNarrow: { paddingHorizontal: 22 },
  nextCardNarrow: { minWidth: 0, alignSelf: 'stretch', paddingHorizontal: 22, paddingVertical: 20 },
  endedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#0b2e22',
    marginBottom: 6,
  },
  endedText: { fontFamily: 'Manrope_700Bold', fontSize: 17, color: '#86efac' },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(3,7,18,0.86)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  dialog: {
    width: 520,
    maxWidth: '100%',
    backgroundColor: '#121b2e',
    borderWidth: 1,
    borderColor: '#2c3b57',
    borderRadius: 22,
    paddingHorizontal: 32,
    paddingVertical: 30,
    gap: 14,
  },
  dialogTitle: { fontFamily: 'Manrope_700Bold', fontSize: 26, color: '#f8fafc' },
  dialogText: { fontFamily: 'Manrope_400Regular', fontSize: 17, lineHeight: 25, color: '#94a3b8' },
  pin: {
    height: 52,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2c3b57',
    backgroundColor: '#0b1220',
    color: '#f1f5f9',
    paddingHorizontal: 16,
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 22,
    letterSpacing: 6,
  },
  pinError: { fontFamily: 'Manrope_600SemiBold', fontSize: 16, color: '#fca5a5' },
  action: {
    height: 50,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2c3b57',
    backgroundColor: '#1a2740',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionDanger: { backgroundColor: 'transparent', borderColor: '#7f1d1d' },
  actionText: { fontFamily: 'Manrope_600SemiBold', fontSize: 17, color: '#e2e8f0' },
  floatMenu: { position: 'absolute', right: 16 },
  back: { height: 46, alignItems: 'center', justifyContent: 'center' },
  backText: { fontFamily: 'Manrope_600SemiBold', fontSize: 17, color: '#94a3b8' },
});
