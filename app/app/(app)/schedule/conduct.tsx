import { goBack } from '../../../components/NavHistory';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useUndo } from '../../../lib/undo';
import { notify } from '../../../lib/error-bus';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import {
  Assignment,
  assignmentsApi,
  conductLiveApi,
  ConductLiveAnswer,
  conductRunsApi,
  ConductRunSegment,
  extractErrorMessage,
  meApi,
  meetingSettingsApi,
  publishersApi,
  serverClockOffset,
  specialEventsApi,
} from '../../../lib/api';
import { weekRules } from '../../../lib/week-rules';
import {
  fromWire,
  isConductOverseer,
  isSilent,
  keptRunIsNewer,
  lastMoment,
  liveMode,
  runLeftHanging,
  LIVE_POLL_MS,
  toWire,
  linkLost,
  offlineRunStands,
  wirePartMin,
} from '../../../lib/conduct-live';
import { usePermissions } from '../../../lib/permissions';
import { useAuth } from '../../../lib/auth';
import { buildMidweekRunOrder, buildWeekendRunOrder, RunSegment, totalRunMinutes } from '../../../lib/run-order';
import { partDisplay, songFromTitle } from '../../../lib/part-display';
import { useSongLengths, useSongsMap } from '../../../lib/songs';
import { failsScreen } from '../../../lib/screen-failure';
import { keptMeetingRows } from '../../../lib/offline-keep-rules';
import { keptMe, keptPieces } from '../../../lib/offline-keep';
import { KeptNotice } from '../../../components/ConnectionState';
import { ConductSummaryData, mmss } from '../../../components/ConductSummary';
import { ConductReport } from '../../../components/ConductReport';
import { QuickReplaceSheet } from '../../../components/QuickReplaceSheet';
import { confirm } from '../../../components/ConfirmHost';
import { formatDateISO, parseISODate, startOfWeekMonday } from '../../../lib/dates';
import { ReadList } from '../../../components/announcements/ReadList';
import { readsAnnouncements } from '../../../lib/announcements';
import { ConductStage, STAGE_SECTION_COLORS, type StagePart } from '../../../components/ConductStage';
import {
  demoFrame,
  endDriftSec,
  rehearsalAnchor,
  FLEX_FROM_SEC,
  flexKindOf,
  correctionOf,
  betweenSec,
  stepDueMs,
  workingClock,
  counselShares,
  projectRun,
  quoteOnce,
  ownSecOf,
  startLagSec,
  stageCatchingUp,
  isFlexible,
  minutesAfterCut,
  quotedSong,
  settingLabel,
  songIsProgrammes,
  songLength,
  songStepSec,
  stageTone,
  untilStartSec,
  warnSecFor,
} from '../../../lib/conduct-stage';
import { resolveSubsection, SUBSECTIONS } from '../../../lib/parts';
import {
  EMPTY_RUN as EMPTY,
  ENTRANCE_AUTO_MS,
  inCounsel,
  isExpiredRecord,
  beginPart,
  inEntrance,
  reconcileKeys,
  readRunRecord,
  settleEntrance,
  snapshot,
  undoRun,
  recordPrefix,
  RUN_RECORD_VERSION,
  RunState,
  writeRunRecord,
} from '../../../lib/conduct-run-record';
import { effectiveVersionFor } from '../../../lib/meeting-schedule';
import { HeaderMenu } from '../../../components/HeaderMenu';
import { HEADER_ICON } from '../../../lib/header';
import { tapSaved } from '../../../lib/haptics';
import { NoAccess } from '../../../components/NoAccess';
import { useMeetingMoves } from '../../../lib/useMeetingMoves';
import { ConductPicker } from '../../../components/ConductPicker';
import { GuestStaysCard } from '../../../components/ClosingPrayer';
import { closingPrayerOf, prayerLine, prayerPeople } from '../../../lib/closing-prayer';
import {
  addDrop,
  tickDrop,
  type DropUnderWay,
  autoPhase,
  autoRun,
  beganChoices,
  HOLD_FROM_MS,
  isTryOut,
  jumpTo,
  keepsTime,
  moveStart,
  programmeAt,
  programmeStartMs,
  programmeSteps,
} from '../../../lib/conduct-auto';

/**
 * CONDUCT MODE — what the chairman keeps open on a tablet while the midweek
 * meeting runs.
 *
 * THE CLOCK IS NOT SHOWN. Planned times lie the moment a meeting slips: a part
 * that starts four minutes late still shows 19:06 on the sheet, and a chairman
 * reading that number is worse off than one reading nothing. What he needs is
 * how long THIS part has left and how far the meeting as a whole has drifted,
 * so that is what the screen says.
 *
 * WHILE IT RUNS, IT LIVES ON THIS DEVICE: a half-finished run left on the
 * server would show up on somebody else's screen as fact. But it DOES live
 * there: an iPad that reloads the tab mid-meeting (Safari does, coming back
 * from the background) would otherwise lose the count with no way back.
 *
 * WHEN IT ENDS, IT GOES TO THE SERVER FOR SEVEN DAYS (14 October 2026).
 * Lionel wanted the chairman — and the elders — to see afterwards who had
 * how much time, and decided it is kept a week and then deleted. The
 * server checks who sends it and who reads it (conduct-runs).
 *
 * THE STUDENT COUNTS DOWN FROM THE PROGRAMME'S OWN MINUTES. A four-minute
 * reading shows 4:00, not 5:00: the fifth minute is the chairman's counsel.
 *
 * VARIANT A (15 October 2026). When the student is done the chairman taps
 * «Закончено»: the part's clock stops, the screen shows whom the counsel is
 * for, and the counsel counts UP — it starts nothing by itself. «Следующая»
 * (with the names to announce on it) starts the next part. Until then the
 * counsel ran a minute on its own and started the next part itself; on
 * 14 October all three counsels ran ~1:13 and that minute had to be overtaken
 * by hand every time. A discussion led by an elder has no counsel: after it
 * the button is «Следующая» straight away.
 *
 * THE MINUTES COME FROM lib/run-order.ts and THE NAMES FROM lib/part-display.ts,
 * the same two places the schedule sheet reads. The chairman announces what he
 * sees here out loud; if it differed from the sheet by a word, one of the two
 * would be wrong in front of the whole congregation.
 *
 * WHO MAY RUN IT: the chairman named in this week's programme, the
 * timekeeper named in its duties («Ведущий времени»), and an admin — ONE of
 * them at a time. Not the elders in general — two people advancing the same
 * parts would help nobody. The elders may READ the result once it is saved,
 * through the 4th day after the meeting.
 *
 * LIVE (15 October 2026). Lionel: a brother keeps the time so the chairman
 * does not have to lead and tap at once. The one who runs it sends every tap
 * to the server (conduct-live); the chairman's iPad and every appointed
 * brother who opens the screen WATCH the same run, asking every two seconds.
 * With a timekeeper named, the chairman opens watching; «Взять ведение» moves
 * the taps to him (or back) and the server refuses the other's from then on.
 * With no answer from the server at all, the screen runs on the device as
 * before — the meeting does not wait for the network (lib/conduct-live.ts).
 */

/** What is read of a kept duty: whose place it is, and which. */
interface KeptDuty {
  weekStartDate: string;
  eventType: string;
  dutyType: string;
  publisherId: string | null;
}

/** An HTTP status out of a failed request, if there was one. */
function statusOf(e: unknown): number | undefined {
  return (e as { response?: { status?: number } } | null)?.response?.status;
}

/** A first answer about Live waited for at most this long before the screen opens without it. */
const LIVE_FIRST_WAIT_MS = 4000;

// THE RUN AS KEPT ON THE DEVICE — its shape, every older shape and how they
// are read, and how a run follows a programme that changed under it — lives
// in lib/conduct-run-record.ts (15 October 2026).

/** One second, the only cadence this screen needs. */
const TICK_MS = 1000;

/** After a tap the big button does not answer for this long (a double tap). */
const TAP_LOCK_MS = 1500;
/** How long an early «Закончено» waits for its second tap. */
const EARLY_ARM_MS = 4000;
/** A bounce of the finger is no second tap. */
const EARLY_BOUNCE_MS = 600;
/** How long «Вернуть» stands out after a tap. */
const UNDO_LOUD_MS = 10_000;
/** Ending a part before this share of its minutes is «early». */
const EARLY_SHARE = 1 / 3;
/** …and never earlier than this many seconds. */
const EARLY_MIN_SEC = 20;
/* The last stretch of a part (amber) — lib/conduct-stage.ts warnSecFor. */
/** A counsel shorter than this was no counsel — it is not shown. */
const MIN_COUNSEL_SEC = 3;

function storageKey(week: string, kind: 'midweek' | 'weekend') {
  return `${recordPrefix(kind)}${week}`;
}

/** «20:46» — the device's local time. */
function clockOf(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** «19:00» + 105 min → «20:45». */
function addMinutes(hhmm: string, minutes: number): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return null;
  const total = Number(m[1]) * 60 + Number(m[2]) + minutes;
  const h = Math.floor(total / 60) % 24;
  return `${String(h).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** m:ss, or −m:ss once a part has run over. */
function formatCountdown(seconds: number): string {
  const over = seconds < 0;
  const s = Math.abs(Math.round(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${over ? '−' : ''}${mm}:${String(ss).padStart(2, '0')}`;
}

/** The state as it stood, to come back to with «Вернуть». */
/**
 * The run before a tap, keeping ONE more step under it (22 October 2026):
 * «Вернуть» goes back two taps, so a second mistaken tap does not lock in
 * the first.
 */

/**
 * `stageCheckAt` — the screen on the stage (app/stage.tsx) starts «Проверить
 * экран» from its own menu, opened with its digits: it has no header with
 * this screen's menu in it.
 */
export default function ConductScreen({
  stageCheckAt,
  onStageFinished,
}: {
  stageCheckAt?: number | null;
  /**
   * The screen on the stage is told when the meeting it watches has ended
   * (the run's end, ms) — or that it has not, after an «Вернуть» — and shows
   * its own calm screen instead of the result (21 October 2026).
   */
  onStageFinished?: (done: { endedAt: number | null } | null) => void;
} = {}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ week?: string; kind?: string; practice?: string }>();
  // THE STAGE SCREEN SHOWING A REHEARSAL (R-73, 22 November 2026): app/stage.tsx
  // opens this screen with ?practice=1, and it watches the rehearsal's row.
  const watchingRehearsal = params.practice === '1';
  const week = typeof params.week === 'string' ? params.week : '';
  // WHICH MEETING (18 October 2026): the midweek one, or the weekend one with
  // ?kind=weekend. Everything below that names «the meeting» takes it.
  const kind: 'midweek' | 'weekend' = params.kind === 'weekend' ? 'weekend' : 'midweek';
  const weekend = kind === 'weekend';
  const { width } = useWindowDimensions();
  const wide = width >= 900;

  // WITH NO SIGNAL IN THE HALL (9 October 2026): the meeting's rows as kept on
  // the device with the programme of the coming weeks (lib/offline-keep.ts).
  // Read once, when the screen opens — they are what was there to begin with.
  // Read from what is KEPT (not the query cache, which lets go of an answer
  // nobody has looked at for five minutes) — every piece, this Monday's and
  // the ones before it that still reach this week.
  const kept = useMemo(
    () => (week ? keptMeetingRows(keptPieces<Assignment>('assignments', user?.id), week, kind) : null),
    [week, user?.id, kind],
  );

  const assignmentsQuery = useQuery({
    // «Не удалось загрузить» only when nothing is kept for this meeting.
    throwOnError: (error, query) => !kept && failsScreen(error, query),
    queryKey: ['conduct-assignments', week, kind],
    // The server's filter semantics for weekStart are not relied on here: we
    // ask for the week and then keep only the rows that say they belong to it.
    queryFn: () =>
      assignmentsApi.list({ weekStart: week, eventType: kind, limit: 200 }),
    enabled: week.length > 0,
    // Asked every time the screen opens: a fresh answer ends «показано то, что было».
    refetchOnMount: 'always',
  });
  const meQuery = useQuery({
    queryKey: ['me-publisher'],
    queryFn: () => meApi.publisher(),
  });
  // Names from the roster: open to every member (the full directory is not —
  // a chairman who is not an elder saw no names), and kept on the device.
  const rosterQuery = useQuery({
    queryKey: ['publishers', 'roster'],
    queryFn: () => publishersApi.roster(),
    staleTime: 5 * 60 * 1000,
  });

  // The meeting's start time, for «по программе 20:44». Open to every member
  // and kept on the device for a hall with no signal (lib/offline-keep-rules).
  const settingsQuery = useQuery({
    queryKey: ['meeting-settings'],
    queryFn: () => meetingSettingsApi.getOverview(),
    staleTime: 60 * 60 * 1000,
  });

  // Until the server has answered on this screen, the newest of what is kept:
  // the feed read at noon knows a replacement this screen's own answer from
  // Monday does not (review, 29 December 2026).
  const [openedAt] = useState(() => Date.now());
  const askedNow = !!assignmentsQuery.data && assignmentsQuery.dataUpdatedAt >= openedAt;
  const fromKept = !askedNow && !!kept && (!assignmentsQuery.data || kept.at > assignmentsQuery.dataUpdatedAt);
  const rows: Assignment[] = useMemo(
    () =>
      assignmentsQuery.data && !fromKept
        ? assignmentsQuery.data.data.filter((a) => a.weekStartDate === week && !a.deletedAt)
        : (kept?.rows ?? []),
    [assignmentsQuery.data, week, kept, fromKept],
  );

  const segments: RunSegment[] = useMemo(
    () =>
      (weekend ? buildWeekendRunOrder : buildMidweekRunOrder)(
        rows.map((a) => ({
          id: a.id,
          partKey: a.partKey,
          partDurationMin: a.partDurationMin,
          partTitle: a.partTitle,
          partOrder: a.partOrder,
        })),
      ),
    [rows, weekend],
  );

  const segKeys = useMemo(() => segments.map((s) => s.key), [segments]);

  const byId = useMemo(() => {
    const m = new Map<string, Assignment>();
    for (const a of rows) m.set(a.id, a);
    return m;
  }, [rows]);

  /**
   * WHERE ANOTHER BROTHER COMES OUT (Lionel, 22 October 2026). «Следующая»
   * there calls him up — «Выходит: …» — and his own clock begins with
   * «Начал», or by itself after thirty seconds; the walk to the stage is
   * nobody's minutes. Not when the same brother goes on (the study
   * conductor after the song he announced).
   */
  const entranceAt = useMemo(() => {
    const personOf = (seg: RunSegment): string | null => {
      const row =
        weekend && seg.key === 'weekend_song'
          ? rows.find((a) => a.partKey === 'watchtower_conductor')
          : seg.assignmentId
            ? byId.get(seg.assignmentId)
            : undefined;
      const who = [row?.publisherId, row?.assistantPublisherId, row?.speakerName]
        .filter((x): x is string => !!x)
        .sort()
        .join('+');
      return who || null;
    };
    // WHO WALKS UP (Lionel, 22 October 2026): after the public talk the
    // chairman comes back for the thanks and announcements; after them the
    // study conductor comes up and announces his song. So the chairman's
    // words are called up too when someone else stood there — not after a
    // song, which he himself announced — and so is the song before the study.
    // A midweek song is announced by whoever is already on the stage.
    return segments.map((seg, i) => {
      if (i === 0) return false;
      const prev = segments[i - 1];
      if (seg.soft && !(weekend && seg.key === 'weekend_song')) return false;
      if (seg.chairmanWords && prev.soft) return false;
      const who = personOf(seg);
      return !!who && who !== personOf(prev);
    });
  }, [segments, rows, byId, weekend]);

  const songTitles = useSongsMap();
  // Each song's length and what finished meetings taught (R-76, R-77): a song
  // step is counted as its recording plus its prayer, not as five minutes.
  const { lengths: songLengths, ready: songLengthsReady } = useSongLengths();
  const averagesQuery = useQuery({
    queryKey: ['conduct-averages', kind],
    queryFn: () => conductRunsApi.averages(kind),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const nameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of rosterQuery.data?.data ?? []) m.set(p.id, p.displayName);
    return m;
  }, [rosterQuery.data]);

  const chairmanRow = rows.find((a) => a.partKey === (weekend ? 'weekend_chairman' : 'midweek_chairman'));
  // Who is asking: the server's answer, or — with no signal — one's own card
  // as kept (who, never the contacts). Without it every chairman read «you
  // are not the chairman» in a hall with no signal.
  const keptMyId = keptMe(user?.id)?.id ?? null;
  const myPublisherId = meQuery.data?.publisher?.id ?? keptMyId;
  const thisWeek = formatDateISO(startOfWeekMonday(new Date()));
  const pastWeek = !!week && week < thisWeek;

  // THE MEETING IS OVER once its day has passed — not only once its week has
  // (16 October 2026). A run started on a phone the evening after the
  // meeting, as a try-out, sat in a counsel overnight; the next morning it
  // went to the server as the meeting «as it runs» and was nearly saved as
  // the result in place of Wednesday's. After the day the screen only shows
  // the result; the server refuses the rest (conduct-runs/meeting-day).
  // The same key the duties sheet reads the events by.
  const moves = useMeetingMoves();
  const eventsQuery = useQuery({
    queryKey: ['special-events', 'all'],
    queryFn: () => specialEventsApi.list({ all: true }),
    staleTime: 60 * 60 * 1000,
  });
  const meeting = useMemo(
    () =>
      week
        ? weekRules({
            weekStartISO: week,
            version: effectiveVersionFor(settingsQuery.data?.versions, week),
            events: eventsQuery.data ?? [],
            moves,
          }).meetingOf(kind)
        : null,
    [week, settingsQuery.data, eventsQuery.data, moves, kind],
  );
  const meetingDay = meeting?.date ?? null;
  // A meeting that is not held at all (a convention week, the one the
  // Memorial takes, a flagged event) has nothing to conduct — the screen
  // treats it as over rather than offering to start it (4 November 2026).
  const notHeld = !!meeting?.date && !meeting.held;
  // Over by the calendar: the run's own data (an unfinished run let go, a
  // finished one queued and sent) follows only this. An event that says «not
  // held» must never wipe or hold back a run already made — it may be entered
  // by mistake, or after the evening (review, 4 November 2026).
  const pastMeeting =
    pastWeek || (!!meetingDay && meetingDay < formatDateISO(new Date()));
  const meetingOver = pastMeeting || notHeld;
  // BEFORE THE MEETING'S DAY ONLY A REHEARSAL (R-73): the server runs the
  // meeting itself only on its day, so «Начать» here begins a rehearsal.
  const beforeDay = !!meetingDay && meetingDay > formatDateISO(new Date());

  // THE MEETING AS IT RUNS, from the server — and who this account is for it
  // (the timekeeper is named in the duties, which this screen does not read).
  // Asked every two seconds; not at all for a past week. A refusal (a
  // publisher who is not appointed) or an older server stops the asking.
  const queryClient = useQueryClient();
  const offerUndo = useUndo();
  const liveKey = useMemo(() => ['conduct-live', week, kind, watchingRehearsal], [week, kind, watchingRehearsal]);
  const liveQuery = useQuery({
    queryKey: liveKey,
    queryFn: () => conductLiveApi.get(week, kind, watchingRehearsal),
    enabled: week.length > 0 && !meetingOver,
    retry: false,
    staleTime: 0,
    refetchInterval: (q) => {
      const st = statusOf(q.state.error);
      return st === 403 || st === 404 ? false : LIVE_POLL_MS;
    },
  });
  // A change to the programme while the meeting runs — a brother put in at
  // the last minute — is on every screen at the next ask (22 October 2026):
  // the answer says when the programme last changed, and a newer one is read.
  const programmeStamp = liveQuery.data?.programmeStamp ?? null;
  const seenStamp = useRef<string | null>(null);
  useEffect(() => {
    if (!programmeStamp) return;
    if (seenStamp.current !== null && seenStamp.current !== programmeStamp) {
      void queryClient.invalidateQueries({ queryKey: ['conduct-assignments', week, kind] });
    }
    seenStamp.current = programmeStamp;
  }, [programmeStamp, queryClient, week, kind]);

  // Back on screen — the phone woken from the pocket, the app brought up: ask
  // at once, not at the next tick. The chairman opens it when he wants, and
  // what it shows must be the meeting as it is (Lionel, 18 October 2026). On
  // the web the library asks by itself when the page is seen again.
  const refetchLive = liveQuery.refetch;
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && week && !meetingOver) void refetchLive();
    });
    return () => sub.remove();
  }, [refetchLive, week, meetingOver]);
  // The server refuses this account (another was named), or knows no Live:
  // what was kept from before no longer counts.
  const refused = [403, 404].includes(statusOf(liveQuery.error) ?? 0);
  // HEARD ON THIS SCREEN, or only kept on the device from before (review, 29
  // December 2026)? What is kept is shown and says who one is; only an answer
  // heard now decides who runs the meeting, and only then is a run sent up,
  // taken over from the server or let go.
  const heard = !refused && !!liveQuery.data && liveQuery.dataUpdatedAt >= openedAt;
  // An answer kept from earlier says nothing of a meeting whose day is over.
  const liveData = meetingOver || refused ? null : (liveQuery.data ?? null);
  const live = liveData?.live ?? null;
  const roles = liveData?.roles ?? null;
  // The first answer is waited for — briefly: with no signal the screen opens
  // without it, as before Live.
  const [liveGaveUp, setLiveGaveUp] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setLiveGaveUp(true), LIVE_FIRST_WAIT_MS);
    return () => clearTimeout(id);
  }, []);
  /** An answer from put/take carries no roles: keep the ones read before. */
  const putLive = useCallback(
    (ans: ConductLiveAnswer) => {
      queryClient.setQueryData<ConductLiveAnswer>(liveKey, (old) => ({ ...ans, roles: ans.roles ?? old?.roles }));
      // «Главная» knows it too, at once: it asks once a minute, and a meeting
      // just finished must not stand there as running.
      if (!watchingRehearsal)
        queryClient.setQueryData<ConductLiveAnswer>(['conduct-live-home', week, kind], (old) => (old ? { ...old, live: ans.live } : old));
    },
    [queryClient, liveKey, week, kind, watchingRehearsal],
  );

  const isAdmin = user?.role === 'admin';
  const isChairman =
    !!chairmanRow?.publisherId && chairmanRow.publisherId === myPublisherId;
  // The timekeeper is named in the duties, and the server says so. With no
  // signal and no answer kept, the duties kept with the programme say it: a
  // named timekeeper read «Нет доступа» in a hall with no signal (stand,
  // 29 December 2026).
  const keptDuties = useMemo(() => {
    if (!week) return null;
    return (
      keptPieces<KeptDuty>('duties', user?.id)
        .sort((a, b) => b.at - a.at)
        .find((p) => p.from <= week && p.to > week) ?? null
    );
  }, [week, user?.id]);
  const mayRunHere = ((): boolean => {
    if (heard) return !!roles?.mayRun;
    if (refused) return false;
    // The newer of the two kept says it: he may have been named, or replaced, since.
    if (keptDuties && (!roles || keptDuties.at > liveQuery.dataUpdatedAt))
      return keepsTime(
        keptDuties.rows.filter((d) => d.weekStartDate === week && d.eventType === kind),
        myPublisherId,
      );
    return !!roles?.mayRun;
  })();
  const canRun = isChairman || isAdmin || mayRunHere;
  // The result is read by the admins, the counsel brother and the Life and
  // Ministry overseer — not by the chairman afterwards: he sees it here when
  // the meeting ends (the server says the same, common/conduct-overseer.ts).
  const perms = usePermissions();
  const { responsibilities } = perms;
  const canRead = isConductOverseer(user?.role, responsibilities, kind);
  // «Приехал другой докладчик» — on the meeting day, for those who answer
  // for the talks (Lionel, 23 October 2026): in a minute, from here.
  const [replaceOpen, setReplaceOpen] = useState(false);
  const mayReplaceSpeaker =
    weekend && perms.canCoordinatePublicTalks && !!meetingDay && meetingDay === formatDateISO(new Date());

  // The saved result — what an elder reads, and what a chairman sees again
  // on another device. Never kept on the device (lib/offline-keep-rules).
  const runQuery = useQuery({
    queryKey: ['conduct-run', week, kind],
    queryFn: () => conductRunsApi.get(week, kind),
    enabled: week.length > 0 && canRead,
    retry: 1,
  });

  // --- ход встречи ---------------------------------------------------
  const [state, setState] = useState<RunState>(EMPTY);
  const [now, setNow] = useState(() => Date.now());
  const loadedFor = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    // Read once the programme is on screen: an old record is understood
    // against the segments it was timed on (lib/conduct-run-record.ts).
    const key = storageKey(week, kind);
    if (!week || segKeys.length === 0 || loadedFor.current === key) return;
    loadedFor.current = key;
    AsyncStorage.getItem(key)
      .then((raw) => {
        if (loadedFor.current !== key) return;
        // Поднимаем ход КАК ЕСТЬ, вместе со временем начала части. Встреча
        // идёт по стенным часам и не останавливается оттого, что вкладка
        // перезагрузилась; обнулять отсчёт значило бы врать. Сбросить можно
        // в меню «⋯» — «Начать заново».
        const at = Date.now();
        if (isExpiredRecord(raw, week, at)) {
          // A run left on this device for over a week: gone.
          AsyncStorage.removeItem(key).catch(() => undefined);
          return;
        }
        const { state: kept, verdict } = readRunRecord(raw, segKeys, at);
        if (verdict === 'legacy-dropped' || verdict === 'unreadable') {
          AsyncStorage.removeItem(key).catch(() => undefined);
        } else if (verdict === 'legacy-continued' || (raw !== null && !raw.includes(`"v":${RUN_RECORD_VERSION}`))) {
          // Written back at once in the current shape.
          AsyncStorage.setItem(key, writeRunRecord(kept)).catch(() => undefined);
        }
        setState(kept);
      })
      .catch(() => {
        // Хранилище может не ответить — на ходе встречи это не сказывается.
      })
      .finally(() => {
        if (loadedFor.current === key) setLoaded(true);
      });
  }, [week, segKeys, kind]);

  const persist = useCallback(
    (next: RunState) => {
      if (!week) return;
      AsyncStorage.setItem(storageKey(week, kind), writeRunRecord(next)).catch(() => {
        // Не удалось сохранить — встреча всё равно идёт.
      });
    },
    [week, kind],
  );

  const apply = useCallback(
    (next: RunState) => {
      setState(next);
      persist(next);
    },
    [persist],
  );

  // ТРЕНИРОВКА (15 октября 2026). Председатель проходит встречу дома, как на
  // сцене, — и ничего не остаётся: ход живёт только в памяти этого экрана, на
  // сервер не уходит, настоящий ход недели (если он есть) не трогается и
  // возвращается, как только тренировка закончена или экран закрыт. Иначе
  // пробная встреча, доведённая до «Завершить», семь дней висела бы итогом у
  // старейшин.
  const [practice, setPractice] = useState<RunState | null>(null);
  // THE REHEARSAL'S SIGN OF LIFE (23 November 2026). The device that runs a
  // rehearsal asks the server about the meeting itself (liveQuery), so its
  // own rehearsal row heard from it only when it tapped: twenty seconds into
  // a counsel the stage took it for gone and greyed out. While it rehearses,
  // it also asks for its rehearsal row — the server marks it seen there.
  useQuery({
    queryKey: ['conduct-live', week, kind, 'rehearsal-alive'],
    queryFn: () => conductLiveApi.get(week, kind, true),
    enabled: week.length > 0 && !!practice && !watchingRehearsal,
    retry: false,
    staleTime: 0,
    refetchInterval: (q) => {
      const st = statusOf(q.state.error);
      return st === 403 || st === 404 ? false : LIVE_POLL_MS;
    },
  });
  // THE MEETING COMES BEFORE ITS REHEARSAL (R-84): one still on at the hour
  // ends by itself, and the screen turns to the meeting.
  const [rehearsalCut, setRehearsalCut] = useState(false);
  const practising = !!practice;
  const practiceBegan = useRef<number | null>(null);
  const startsAtLocal = meeting?.held && meetingDay === formatDateISO(new Date()) ? programmeStartMs(meeting.time, meetingDay, serverClockOffset()) : null;
  useEffect(() => {
    if (!practising) {
      practiceBegan.current = null;
      return;
    }
    practiceBegan.current ??= Date.now();
    // One begun once the meeting is over is let be.
    if (startsAtLocal === null || practiceBegan.current >= startsAtLocal) return;
    const id = setTimeout(
      () => {
        setPractice(null);
        setRehearsalCut(true);
      },
      Math.max(0, startsAtLocal - Date.now()),
    );
    return () => clearTimeout(id);
    // The offset moves by milliseconds with every answer: the minute is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practising, startsAtLocal === null ? null : Math.round(startsAtLocal / 1000)]);
  // «Проверить экран»: when it began (this device only, nothing saved).
  const [check, setCheck] = useState<number | null>(null);
  useEffect(() => {
    if (stageCheckAt) setCheck(stageCheckAt);
  }, [stageCheckAt]);
  // After «Взять ведение» from the chairman's screen: keep that screen, with buttons.
  const [stageRun, setStageRun] = useState(false);
  // Whether the screen is being kept awake — «Проверить экран» says so.
  const [awakeOk, setAwakeOk] = useState<boolean | null>(null);

  // WHO TAPS ON THIS DEVICE (lib/conduct-live.ts liveMode). Watching, the run
  // shown is the controller's, read from the server and moved to this
  // device's clock; nothing of it is kept here.
  const offset =
    serverClockOffset() || (liveData && liveQuery.dataUpdatedAt ? liveData.serverNowMs - liveQuery.dataUpdatedAt : 0);
  // THE MEETING BEGINS BY ITSELF (R-84, lib/conduct-auto.ts): on its own day,
  // when it is held, at the hour the week rules give. Every device works it
  // out for itself — with no signal too — and nothing is written until
  // somebody taps.
  // Not before the events are known (or cannot be): a convention week would
  // seem to have its meeting.
  const eventsKnown = !!eventsQuery.data || eventsQuery.isError || liveGaveUp;
  const startMs =
    !watchingRehearsal && eventsKnown && meeting?.held && meetingDay === formatDateISO(new Date())
      ? programmeStartMs(meeting.time, meetingDay, offset)
      : null;
  const autoSteps = useMemo(
    () => (startMs === null || segments.length === 0 ? null : programmeSteps(segments.map((x) => x.minutes), startMs)),
    [startMs, segments],
  );
  // A run tried out earlier today is not the meeting (isTryOut).
  const tryOut = (r: RunState, partMin: number | null) =>
    isTryOut({ run: r, lastMs: lastMoment(r), hanging: runLeftHanging(r, now, partMin), startMs, nowMs: now });
  const liveRun = useMemo(() => (live ? fromWire(live.state, offset) : null) ?? EMPTY, [live, offset]);
  const watched = live && tryOut(liveRun, wirePartMin(live.state)) ? EMPTY : liveRun;
  const ownIsTryOut = tryOut(state, segments[state.index]?.minutes ?? null);
  const own = ownIsTryOut ? EMPTY : state;
  // A row in which the meeting is not begun — «Ещё не начинаем» on another
  // device, a try-out — makes nobody the one who runs it: the first tap does.
  const claimable = !!live && !live.mine && watched.meetingStartedAt === null;
  // «Взять ведение» with no signal: this device goes on by itself.
  const [runAnyway, setRunAnyway] = useState(false);
  const keptRunning =
    !heard &&
    !runAnyway &&
    !!live &&
    !live.mine &&
    watched.meetingStartedAt !== null &&
    watched.finishedAt === null &&
    !runLeftHanging(watched, Date.now(), null);
  const mode = liveMode({
    practice: !!practice,
    canRunLocally: canRun,
    answered: heard,
    live: claimable ? null : live,
    roles,
    localStarted: own.meetingStartedAt !== null,
    beforeDay: beforeDay && !watchingRehearsal,
    keptRunning,
  });
  const watching = mode === 'watch';
  // A forgotten «Начал» has begun the part by itself (lib/conduct-run-record
  // settleEntrance): the same answer on every device, from the same run.
  // «Ещё не начинаем» said on another device holds here too — unless this
  // one has said something later.
  const othersWord = claimable && own.meetingStartedAt === null && !keptRunIsNewer(own, watched);
  const base = practice ?? (watching || othersWord ? watched : own);
  const phase = autoPhase({
    steps: practice ? null : autoSteps,
    nowMs: now,
    openedAtMs: openedAt,
    started: base.meetingStartedAt !== null,
    heldFromMs: base.heldFrom ?? null,
    watching: watching || !canRun,
  });
  const stored = phase === 'first' && startMs !== null ? autoRun(startMs, segKeys) : base;
  const run = settleEntrance(stored, now);
  const applyRun = useCallback(
    (next: RunState) => {
      if (practice) setPractice(next);
      else apply(next);
    },
    [practice, apply],
  );

  // THE REHEARSAL ON THE STAGE SCREEN (R-73, Lionel 22 November 2026: «как
  // будто встреча идёт сейчас… как взаимодействует наш лэптоп, ведение
  // встречи и экран»). Every step of it goes to its own row on the server —
  // never the meeting's, and never kept as a result — and the stage shows it.
  // The first write takes the row (a rehearsal left from before is this
  // one's now); a write that fails is a step the stage misses, the next one
  // carries the whole run. Ended or left: an empty run, the stage waits again.
  const rehearsalEpoch = useRef<number | null>(null);
  const rehearsalOn = useRef(false);
  const rehearsalTarget = useRef({ week, kind });
  useEffect(() => {
    rehearsalTarget.current = { week, kind };
  }, [week, kind]);
  useEffect(() => {
    if (!week || !canRun || watchingRehearsal) return;
    if (!practice) {
      if (rehearsalOn.current && rehearsalEpoch.current !== null) {
        void conductLiveApi
          .put({ weekStartDate: week, epoch: rehearsalEpoch.current, state: {} }, kind, true)
          .catch(() => undefined);
      }
      rehearsalOn.current = false;
      rehearsalEpoch.current = null;
      return;
    }
    rehearsalOn.current = true;
    const wire =
      practice.meetingStartedAt === null
        ? {}
        : { ...toWire(practice, serverClockOffset()), partMin: segments[practice.index]?.minutes ?? null };
    const epoch = rehearsalEpoch.current;
    const call =
      epoch === null
        ? conductLiveApi.take(week, kind, { state: wire })
        : conductLiveApi.put({ weekStartDate: week, epoch, state: wire }, kind, true);
    call
      .then((ans) => {
        if (ans.live) rehearsalEpoch.current = ans.live.epoch;
      })
      .catch(() => {
        rehearsalEpoch.current = null;
      });
  }, [practice, week, kind, canRun, watchingRehearsal, segments]);
  useEffect(
    () => () => {
      // The screen closed with a rehearsal on: the stage stops showing it.
      const epoch = rehearsalEpoch.current;
      if (!rehearsalOn.current || epoch === null) return;
      const { week: w, kind: k } = rehearsalTarget.current;
      void conductLiveApi.put({ weekStartDate: w, epoch, state: {} }, k, true).catch(() => undefined);
    },
    [],
  );

  // THE PROGRAMME CHANGED UNDER A RUNNING MEETING — the kept rows were
  // replaced by the server's, and a part came or went. The run follows by
  // key, not by position (lib/conduct-run-record.ts reconcileKeys).
  useEffect(() => {
    if (!loaded || segKeys.length === 0) return;
    setState((s) => {
      const n = reconcileKeys(s, segKeys, Date.now());
      if (n !== s) persist(n);
      return n;
    });
    setPractice((p) => (p ? reconcileKeys(p, segKeys, Date.now()) : p));
  }, [loaded, segKeys, persist]);

  const counselling = inCounsel(run);
  const entering = inEntrance(run);
  const ticking =
    run.finishedAt === null && (run.startedAt !== null || run.pausedAt !== null || counselling || entering);
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [ticking]);

  // Awake while the meeting runs — and while this device watches a meeting
  // somebody else runs, even before the first part has started (17 October
  // 2026): the chairman's iPad waiting for the timekeeper went dark before.
  // And during «Проверить экран», which shows that it is.
  // On the meeting's day the timekeeper's phone waits awake too (29 December
  // 2026): it went dark before the start, and the start was forgotten.
  const waiting =
    !watching && canRun && !practice && !meetingOver && base.meetingStartedAt === null && meetingDay === formatDateISO(new Date()) && phase !== 'ended';
  const keepAwake = ticking || waiting || (watching && !meetingOver) || check !== null;
  // The chairman's screen shows the wall clock and the time to the start,
  // before anything ticks.
  // A chairman who took the taps over from the timekeeper keeps his screen —
  // also after reopening it (the server says the taps are his now).
  // The timekeeper's own second device (his phone while the iPad taps) is not
  // the chairman's: it watches on the timekeeper's screen (18 October 2026).
  const onStage =
    (watching && !live?.mineElsewhere) || stageRun || 
    // The chairman's, or an admin's — not that of a brother who ran it before another was named.
    (!!live?.mine && !!roles?.hasTimekeeper && !roles?.isTimekeeper && (isChairman || isAdmin));
  const stageClockOn = onStage || waiting;
  useEffect(() => {
    if (!stageClockOn || ticking) return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [stageClockOn, ticking]);
  // THE HOUR MUST COME ON AN OPEN SCREEN (review, 29 December 2026): one that
  // shows the result of a try-out has no clock of its own going, and stood on
  // it past the start.
  const slowClock = startMs !== null && !ticking && !stageClockOn;
  useEffect(() => {
    if (!slowClock) return;
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, [slowClock]);
  // «Проверить экран» runs on its own clock.
  useEffect(() => {
    if (check === null) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [check]);

  // Экран не должен гаснуть, пока идёт встреча.
  //
  // В ПРИЛОЖЕНИИ (8 октября 2026). Раньше здесь было написано, что
  // expo-keep-awake «в дереве пока нет» и для него нужна новая сборка APK. Это
  // было неверно: модуль приходит вместе с самим expo и уже вшит в
  // установленную сборку — он стоит в списке автоподключения
  // (`npx expo-modules-autolinking resolve -p android`) и в отпечатке
  // (node_modules/expo-keep-awake/android). Значит, это доезжает по воздуху.
  //
  // Подключается ЛЕНИВО и под try: модуль при подключении сразу ищет свою
  // нативную часть и бросает исключение, если её нет. Сборка, где её вдруг не
  // окажется, должна просто гаснуть, как раньше, а не терять весь экран.
  useEffect(() => {
    if (Platform.OS === 'web' || !keepAwake) return;
    const TAG = 'conduct-mode';
    let keep: {
      activateKeepAwakeAsync: (tag?: string) => Promise<void>;
      deactivateKeepAwake: (tag?: string) => Promise<void>;
    } | null = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      keep = require('expo-keep-awake');
      void keep
        ?.activateKeepAwakeAsync(TAG)
        .then(() => setAwakeOk(true))
        .catch(() => setAwakeOk(false));
    } catch {
      keep = null;
      setAwakeOk(false);
    }
    return () => {
      void keep?.deactivateKeepAwake(TAG).catch(() => undefined);
    };
  }, [keepAwake]);
  // В браузере — его собственным средством.
  //
  // БРАУЗЕР СНИМАЕТ ЗАПРЕТ САМ (17 октября 2026), как только страница уходит
  // из виду: пришло уведомление, экран мигнул блокировкой, переключили
  // вкладку. Раньше запрет брался один раз при старте — после первого такого
  // случая экран гас посреди встречи. Теперь он берётся заново, когда
  // страница снова видна. И запрет, пришедший уже после ухода с экрана,
  // сразу отпускается, а не остаётся висеть.
  useEffect(() => {
    if (Platform.OS !== 'web' || !keepAwake) return;
    type Lock = { release: () => Promise<void>; addEventListener?: (t: 'release', f: () => void) => void };
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<Lock> } };
    if (!nav.wakeLock) {
      setAwakeOk(false); // старый Safari — просто без этого
      return;
    }
    let lock: Lock | null = null;
    let done = false;
    const take = () => {
      if (done || lock || document.visibilityState !== 'visible') return;
      nav.wakeLock
        ?.request('screen')
        .then((l) => {
          if (done) {
            l.release().catch(() => undefined);
            return;
          }
          lock = l;
          setAwakeOk(true);
          l.addEventListener?.('release', () => {
            if (lock === l) lock = null;
          });
        })
        .catch(() => {
          // Отказ (например, режим энергосбережения) — без этого.
          setAwakeOk(false);
        });
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') take();
    };
    take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => undefined);
      lock = null;
    };
  }, [keepAwake]);

  const finished = run.index >= segments.length && segments.length > 0;
  const current = finished ? null : (segments[run.index] ?? null);
  const next = finished ? null : (segments[run.index + 1] ?? null);
  const afterNext = finished ? null : (segments[run.index + 2] ?? null);

  // A song step by its song (R-77): the number from its programme row.
  const songSecOf = (seg: RunSegment): number | null => {
    if (!songIsProgrammes(seg.key, segKeys)) return null;
    const title = seg.assignmentId ? byId.get(seg.assignmentId)?.partTitle : null;
    const n = /(?:Песня|Song|Lied)\s*№?\s*(\d{1,3})/iu.exec(title ?? '')?.[1];
    return n ? (songLengths.get(parseInt(n, 10)) ?? null) : null;
  };
  // What the programme has no minute for, as this congregation takes it (R-81).
  const between = betweenSec(averagesQuery.data ?? null);
  const stepSec = (seg: RunSegment): number =>
    songStepSec(seg.key, songSecOf(seg), averagesQuery.data ?? null) ??
    seg.partMin * 60 + (seg.counselMin > 0 ? between.counsel : 0);
  const walkBefore = (i: number): number => (entranceAt[i] ? between.walk : 0);
  // THE LINK IS LOST, THE CLOCK IS NOT (29 December 2026): the part goes on by
  // the same wall clock here. Its own time up, the screen goes on by the
  // programme (projectRun) — a tap it has not heard of may have come long ago.
  const offline = !!liveData && linkLost({ lastGoodAtMs: liveQuery.dataUpdatedAt, nowMs: Date.now(), controllerSilent: false });
  // The device that runs it has gone silent: its taps do not arrive either.
  // Once «Завершить» is pressed the device that ran it rightly goes quiet:
  // that is the end of the meeting, not a lost timekeeper (21 October 2026 —
  // «Ведущий не на связи с 20:44» stood over the finished meeting).
  const runEnded = run.finishedAt !== null;
  const controllerGone =
    !!live &&
    !live.mine &&
    // Nobody runs a meeting not begun: whoever held it, or tried it out, may be away.
    !claimable &&
    !offline &&
    !runEnded &&
    // As of the last answer: one kept from before says nothing of now.
    isSilent(live.controllerSeenAt, liveQuery.dataUpdatedAt + offset);
  const lost = watching && !!live && run.meetingStartedAt !== null && !runEnded && (offline || controllerGone);
  // HOW THE HALL'S WI-FI DID (R-84): each stretch the running device had no
  // link, counted into the result — a number, no names (tickDrop).
  const drop = useRef<DropUnderWay | null>(null);
  const runsHere = !watching && !practice && canRun && state.meetingStartedAt !== null && state.finishedAt === null;
  const askFails = liveQuery.fetchStatus === 'paused' || liveQuery.errorUpdatedAt > liveQuery.dataUpdatedAt;
  useEffect(() => {
    if (!runsHere) {
      drop.current = null;
      return;
    }
    const { cur, over } = tickDrop(drop.current, askFails, now);
    drop.current = cur;
    if (over !== null)
      setState((s) => {
        const n = { ...s, link: addDrop(s.link, over) };
        persist(n);
        return n;
      });
  }, [now, askFails, runsHere, persist]);
  const dueMs = current ? stepDueMs(current, run, stepSec(current), between.counsel, ENTRANCE_AUTO_MS) : null;
  // Everything below is worked out by this clock, not by `now`.
  const clk = workingClock(now, lost, dueMs);

  const counselElapsed = counselling && run.counselFrom !== null ? Math.max(0, (clk - run.counselFrom) / 1000) : 0;
  const currentElapsed =
    run.carried + (run.startedAt !== null && clk > run.startedAt ? (clk - run.startedAt) / 1000 : 0);
  const isStudent = !!current && current.counselMin > 0;

  /**
   * ОТСТАВАНИЕ. Сделанные части сравниваются со своими минутами вместе с
   * минутой совета; пока совет идёт, в план входит только прошедшая его часть.
   * Пауза — время встречи, которого не было в программе, и потому идёт в
   * отставание, а не в чью-то часть. Перерасход ТЕКУЩЕЙ части входит в
   * отставание, её опережение — нет: пока часть идёт, сэкономленное может уйти
   * обратно, просроченное не вернётся.
   */
  const done = segments.slice(0, run.index);
  let plannedSoFar = done.reduce((sum, s) => sum + (s.partMin + s.counselMin) * 60, 0);
  let actualSoFar = done.reduce((sum, _s, i) => sum + (run.spent[i] ?? 0) + (run.counsel[i] ?? 0), 0);
  actualSoFar += run.pausedSec + (run.pausedAt !== null ? (clk - run.pausedAt) / 1000 : 0);
  // The walk to the platform is meeting time the programme has no minute for.
  const entranceElapsed = entering && run.enteringFrom != null ? Math.max(0, (clk - run.enteringFrom) / 1000) : 0;
  actualSoFar += entranceElapsed;
  if (counselling && current) {
    plannedSoFar += current.partMin * 60 + Math.min(counselElapsed, current.counselMin * 60);
    actualSoFar += (run.spent[run.index] ?? 0) + counselElapsed;
  }
  const currentOverrun = current && !counselling ? Math.max(0, currentElapsed - current.partMin * 60) : 0;
  const driftRaw = actualSoFar - plannedSoFar + currentOverrun;
  const driftSec = Math.round(driftRaw);
  const started = run.meetingStartedAt !== null;

  /**
   * ОКОНЧАНИЕ ≈ — сейчас плюс то, что осталось по программе: остаток текущей
   * части (не меньше нуля — сверх времени уже прошло), её совет, все
   * следующие части. Председатель так видит, когда встреча кончится, а не
   * абстрактное «отстаём на 2 минуты». Рядом мелко — когда по программе:
   * время начала из настроек встреч плюс вся программа.
   */
  const remainingSec = current
    ? (lost && dueMs !== null
        ? // To the moment it has to be over, whatever it is in now: the forecast stands still.
          (dueMs - clk) / 1000
        : counselling
        ? Math.max(0, between.counsel - counselElapsed)
        : current.soft
          ? Math.max(0, stepSec(current) - currentElapsed)
          : Math.max(0, current.partMin * 60 - currentElapsed) + (current.counselMin > 0 ? between.counsel : 0)) +
      (entering && !(lost && dueMs !== null) ? Math.max(0, between.walk - entranceElapsed) : 0) +
      segments.slice(run.index + 1).reduce((sum, s, i) => sum + walkBefore(run.index + 1 + i) + stepSec(s), 0)
    : 0;
  // The hour the rules give — an event's changed hour included.
  // A rehearsal is measured from its own start (R-73): as if the meeting were now.
  const anchor = practice || watchingRehearsal ? rehearsalAnchor(run.meetingStartedAt) : null;
  const meetingTime = anchor?.time ?? meeting?.time ?? null;
  const plannedEnd = meetingTime ? addMinutes(meetingTime, totalRunMinutes(segments)) : null;
  // Behind or ahead of the programme's END — a late start counts (18 October 2026).
  // As things go now, before any correction: what the correction takes up.
  const lagDriftSec = endDriftSec(clk + remainingSec * 1000, plannedEnd, anchor?.day ?? meetingDay, driftSec);

  /**
   * TIME WITH A CORRECTION (R-74). The lag goes to the flexible parts still
   * ahead (flexPlan). The part under way keeps the cut it got when it began:
   * the lag as it stood then is the lag now less the part's own overtime —
   * one number for the whole part, after a reload too. The rest of the lag
   * goes to the parts after it. No correction until the song lengths and the
   * averages are in: without them the forecast, and every cut, would jump.
   */
  const forecastReady = songLengthsReady && averagesQuery.isFetched;
  const curFlex = !!current && !counselling && isFlexible(current);
  // Its overtime and its pauses, off the end: the lag when it began. From the
  // unrounded end, so the cut does not flicker on a rounding edge.
  const curOwnSec = curFlex && current ? ownSecOf(current.partMin, currentElapsed, run.starts[run.index] ?? null, clk) : 0;
  const lagAtStartDriftSec = startLagSec(clk, remainingSec, curOwnSec, plannedEnd, anchor?.day ?? meetingDay, driftRaw);
  const correcting = started && !finished && forecastReady;
  const correction = correctionOf(
    segments,
    run.index,
    curFlex,
    currentElapsed,
    correcting ? lagDriftSec : null,
    correcting ? lagAtStartDriftSec : null,
  );
  const { lagSec, curCut, rest: restPlan, futureCut, curCutLeft, hasCuts } = correction;
  const cutOf = (i: number): number => (i === run.index ? curCut : i > run.index ? (restPlan.cut.get(i) ?? 0) : 0);
  const remainingAdjSec = Math.max(0, remainingSec - curCutLeft - futureCut);
  const endsAtAdj = clockOf(new Date(clk + remainingAdjSec * 1000));
  // The end as it will be if the cuts are kept — what the chairman works to.
  const shownDriftSec = endDriftSec(clk + remainingAdjSec * 1000, plannedEnd, anchor?.day ?? meetingDay, driftSec);
  // «отставание 1:47 · здесь −0:30, изучение −1:00»: where the lag is taken.
  // Called at render: keyLabel is declared further down.
  const correctionLineOf = (): string | null => {
    // Nothing to take it from (no flexible parts left, or seconds only): the
    // plain «позже на …» says it all.
    if (lagSec < FLEX_FROM_SEC || !hasCuts) return null;
    const where: string[] = [];
    if (curCut > 0) where.push(t('conduct.flex.here', { cut: mmss(curCut) }));
    // The two largest, by a short word of their kind: «изучение −2:10».
    const biggest = [...restPlan.cut].sort((a, b) => b[1] - a[1]).slice(0, 2);
    for (const [i, c] of biggest) {
      where.push(t('conduct.flex.there', { part: t(`conduct.flex.kind.${flexKindOf(segments[i])}`), cut: mmss(c) }));
    }
    if (restPlan.cut.size > biggest.length) where.push(t('conduct.flex.more'));
    return t('conduct.flex.line', { lag: mmss(lagSec), where: where.join(', ') });
  };

  // ONE TAP, ONE STEP. The big button changes its meaning under the finger
  // («Закончено» → «Следующая»), so a double tap on stage would skip the
  // counsel. For 1.5 s after a tap the big button does not answer — and says
  // so by fading.
  const lockedUntil = useRef(0);
  const [locked, setLocked] = useState(false);
  // «НАЖАТО РАНО» (Lionel, 22 October 2026): ending a part in its first
  // third asks for a second tap within EARLY_ARM_MS; the button says so.
  const [armedUntil, setArmedUntil] = useState<number | null>(null);
  // The last tap — «Вернуть» stands out for UNDO_LOUD_MS after it.
  const [lastTapAt, setLastTapAt] = useState<number | null>(null);
  const guarded = (fn: () => void, early = false) => () => {
    const at = Date.now();
    if (at < lockedUntil.current) return;
    if (early && !(armedUntil !== null && at < armedUntil)) {
      setArmedUntil(at + EARLY_ARM_MS);
      setNow(at);
      // Not 1.5 s: the second, meant tap may follow quickly — but not a bounce.
      lockedUntil.current = at + EARLY_BOUNCE_MS;
      setTimeout(() => setNow(Date.now()), EARLY_ARM_MS + 50);
      return;
    }
    setArmedUntil(null);
    setLastTapAt(at);
    setTimeout(() => setNow(Date.now()), UNDO_LOUD_MS + 50);
    lockedUntil.current = at + TAP_LOCK_MS;
    setLocked(true);
    setTimeout(() => setLocked(false), TAP_LOCK_MS);
    // The hand on the stage knows it took without the eyes leaving the hall.
    tapSaved();
    fn();
  };

  const start = () => {
    const at = Date.now();
    const begun = { ...EMPTY, startedAt: at, meetingStartedAt: at, starts: [at], keys: [...segKeys], prev: snapshot(run) };
    if (beforeDay && !practice) {
      setPractice(begun);
      return;
    }
    applyRun(begun);
  };
  // BEFORE THE HOUR, OR AFTER THE MEETING, «Начать сейчас» asks first
  // (R-84): try-outs begun this way stood in the way of the meeting itself.
  const startNow = async () => {
    // Even a minute before: a try-out begun at 18:46 and left was the meeting at 19:00.
    const early = startMs !== null && Date.now() < startMs;
    if ((early || phase === 'ended') && meeting?.time) {
      const ok = await confirm({
        title: t(early ? 'conduct.auto.earlyTitle' : 'conduct.auto.lateTitle'),
        body: early ? t('conduct.auto.earlyBody', { time: meeting.time }) : t('conduct.auto.lateBody'),
        confirmLabel: t('conduct.auto.startNow'),
      });
      if (!ok) return;
    }
    start();
  };
  /** «Ещё не начинаем»: the meeting waits, on every screen; the start is a tap again. */
  const hold = () => {
    setPicking(false);
    applyRun({ ...EMPTY, heldFrom: Date.now(), prev: null });
  };
  const unhold = () => {
    if (othersWord) {
      // Said on another device: this one says that the meeting begins after all.
      void conductLiveApi
        .take(week, kind, undefined, { state: toWire({ ...EMPTY, releasedAt: Date.now() }, serverClockOffset()) }, live?.updatedAt)
        .then(putLive)
        .catch((e) => {
          // Somebody has said or begun something since: see what, do not blame the link.
          if (statusOf(e) === 409) void liveQuery.refetch();
          else setTakeFailed(true);
        });
      return;
    }
    applyRun({ ...EMPTY, releasedAt: Date.now() });
  };
  // «Началась позже? Исправить»: while the first step runs since the hour.
  const [fixing, setFixing] = useState(false);
  const beganByItself =
    !practice &&
    !watching &&
    startMs !== null &&
    run.index === 0 &&
    run.startedAt !== null &&
    run.meetingStartedAt !== null &&
    Math.abs(run.meetingStartedAt - startMs) < 2000;
  const fixStart = (at: number) => {
    setFixing(false);
    applyRun({ ...moveStart(run, at), prev: snapshot(run) });
  };
  // «Сейчас идёт другая часть»: the question, asked by hand.
  const [picking, setPicking] = useState(false);
  const pickStep = (index: number, choice: { kind: 'programme' | 'now' | 'two' | 'five'; atMs: number }) => {
    if (startMs === null) return;
    setPicking(false);
    setLastTapAt(Date.now());
    tapSaved();
    applyRun(
      jumpTo(phase === 'ask' ? EMPTY : run, {
        index,
        atMs: choice.atMs,
        kind: choice.kind,
        startMs,
        keys: segKeys,
        plannedSec: segments.map((x) => x.partMin * 60),
      }),
    );
  };
  const closePause = (at: number) =>
    run.pausedSec + (run.pausedAt !== null ? (at - run.pausedAt) / 1000 : 0);
  const resume = () => {
    const at = Date.now();
    applyRun({ ...run, startedAt: at, pausedAt: null, pausedSec: closePause(at), prev: snapshot(run) });
  };

  /** «Закончено» — the student is done; the counsel begins and counts up. */
  const finishPart = () => {
    if (!current) return;
    const at = Date.now();
    const spent = [...run.spent];
    spent[run.index] = currentElapsed;
    applyRun({
      ...run,
      spent,
      carried: 0,
      startedAt: null,
      pausedSec: closePause(at),
      pausedAt: null,
      counselFrom: at,
      prev: snapshot(run),
    });
  };

  /**
   * «Следующая» — after the counsel, or after a part with none. The next part
   * starts NOW: nothing starts by itself (variant A, 15 October 2026 — on
   * 14 October all three counsels ran ~1:13 and the minute that started the
   * next part by itself had to be overtaken by hand every time).
   */
  const advance = () => advanceAt(Date.now());
  /** «Следующая» as if tapped at `at` — now, or a forgotten «Завершить» (finishLate). */
  const advanceAt = (at: number) => {
    if (!current) return;
    const spent = [...run.spent];
    const counsel = [...run.counsel];
    if (counselling && run.counselFrom !== null) {
      counsel[run.index] = Math.max(0, (at - run.counselFrom) / 1000);
    } else {
      spent[run.index] = run.carried + (run.startedAt !== null && at > run.startedAt ? (at - run.startedAt) / 1000 : 0);
      counsel[run.index] = null;
    }
    const nextIndex = run.index + 1;
    const last = nextIndex >= segments.length;
    // Another brother comes out: he is called now, his clock begins later.
    const calls = !last && !!entranceAt[nextIndex];
    // When each part began — so the result can place the pauses between them.
    const starts = run.starts.slice(0, nextIndex);
    while (starts.length < nextIndex) starts.push(null);
    if (!last) starts.push(calls ? null : at);
    // Ended with no link: that stretch goes into the result with the rest.
    const dropped = last && !practice ? tickDrop(drop.current, false, Date.now()).over : null;
    applyRun({
      ...run,
      index: nextIndex,
      spent,
      counsel,
      starts,
      carried: 0,
      pausedSec: closePause(at),
      pausedAt: null,
      counselFrom: null,
      enteringFrom: calls ? at : null,
      startedAt: last || calls ? null : at,
      finishedAt: last ? at : null,
      saved: false,
      pending: null,
      ...(dropped !== null ? { link: addDrop(run.link, dropped) } : {}),
      prev: snapshot(run),
    });
  };

  /** «Начал»: the brother called up has begun; his clock starts now. */
  const begin = () => {
    if (!entering) return;
    applyRun({ ...beginPart(run, Date.now()), prev: snapshot(run) });
  };

  /**
   * «ЗАВЕРШИТЬ» FORGOTTEN (Lionel, 18 October 2026): the last part was begun
   * and nobody tapped again. Finished when that part was due to end — its own
   * minutes after it began — not «now», which may be the evening. Offered
   * only on the last part: a run that stopped earlier says nothing true about
   * the rest of the meeting, and is let go instead (dropHanging).
   */
  const lateEndAt = (): number | null => {
    if (!current || run.index !== segments.length - 1) return null;
    if (run.startedAt === null) return run.pausedAt;
    return run.startedAt + Math.max(0, current.partMin * 60 - run.carried) * 1000;
  };
  const finishLate = () => {
    const at = lateEndAt();
    if (at !== null) advanceAt(at);
  };
  const dropHanging = async () => {
    const ok = await confirm({
      title: t('conduct.hanging.dropTitle'),
      body: t('conduct.hanging.dropBody'),
      confirmLabel: t('conduct.hanging.drop'),
      danger: true,
    });
    if (ok) applyRun(EMPTY);
  };

  // What to do once the taps are here (ownHanging on the other device).
  const [afterTake, setAfterTake] = useState<'finish' | 'drop' | null>(null);
  useEffect(() => {
    if (!afterTake || mode !== 'run') return;
    const what = afterTake;
    setAfterTake(null);
    if (what === 'finish') finishLate();
    else void dropHanging();
    // finishLate and dropHanging read the run just taken over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [afterTake, mode, state]);

  /** One tap back: a tap pressed too early must not cost anybody time. */
  const undo = () => {
    const back = undoRun(stored, Date.now());
    if (!back) return;
    applyRun(back);
    setLastTapAt(null);
  };

  /**
   * «Начать заново». In practice only this device's run. For real (25 October
   * 2026) it wipes on the server too — the result and the run — so a run
   * tried out on the meeting's day leaves nothing behind and the meeting can
   * be run from the start; refused once the day is over (the result is then
   * the meeting's), and then nothing is wiped here either.
   */
  const reset = async () => {
    const ok = await confirm({
      title: practice ? t('conduct.againTitle') : t('conduct.wipe.title'),
      body: practice ? t('conduct.practice.againBody') : t('conduct.wipe.body'),
      confirmLabel: practice ? t('conduct.again') : t('conduct.wipe.confirm'),
      danger: true,
    });
    if (!ok) return;
    let wipedAt: string | undefined;
    if (!practice) {
      try {
        wipedAt = (await conductRunsApi.drop(week, kind)).wipedAt;
      } catch (e) {
        notify(t('conduct.wipe.failed'), extractErrorMessage(e));
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['conduct-run', week, kind] });
      void queryClient.invalidateQueries({ queryKey: liveKey });
    }
    // The empty run is not sent up over the wipe: until the meeting is
    // begun again there is nothing to say (3 December 2026, the stand).
    if (!practice) pushedRef.current = JSON.stringify(toWire(EMPTY, 0));
    applyRun(EMPTY);
    if (!wipedAt) return;
    const at = wipedAt;
    // The seconds of a meeting cannot be timed again: «Отменить» brings the
    // wiped run back from the server (undo stage 2, 3 December 2026). This
    // device's empty run must not go up over it, and the server's must be
    // taken again: the empty run counts as already sent, nothing as known.
    offerUndo({
      message: t('undo.runWiped'),
      undo: async () => {
        pushedRef.current = JSON.stringify(toWire(EMPTY, 0));
        knownUpdatedAt.current = null;
        await conductRunsApi.restore(week, kind, at);
        await queryClient.invalidateQueries({ queryKey: ['conduct-run', week, kind] });
        await queryClient.invalidateQueries({ queryKey: liveKey });
      },
    });
  };

  // --- live: the controller's taps to the server ----------------------
  /** The run (in this device's time) the server last took from us. */
  const pushedRef = useRef<string | null>(null);
  /** The server's updatedAt we know of — older answers do not move us back. */
  const knownUpdatedAt = useRef<string | null>(null);
  const pushingRef = useRef(false);
  const wasMine = useRef(false);
  const [pushTick, setPushTick] = useState(0);
  const [takenBy, setTakenBy] = useState<string | null>(null);
  const [takeFailed, setTakeFailed] = useState(false);
  // Before the meeting's day the meeting itself is not sent (R-73): the server
  // would refuse it, and asking again after each refusal is a loop.
  const controlling = heard && !practice && !meetingOver && !beforeDay && !watchingRehearsal && mode === 'run';

  // Every change of the run goes up. A failure is tried again on the next
  // ask (every two seconds) — not at once, which would hammer a dead network.
  useEffect(() => {
    if (!controlling || !loaded) return;
    if (live && !live.mine && !claimable) return;
    if (ownIsTryOut) return; // not the meeting's
    // Whether the run kept here is one is not known yet: nothing goes over another's word.
    if (claimable && !eventsKnown) return;
    // nothing to say yet
    if ((!live || claimable) && state.meetingStartedAt === null && (state.heldFrom == null || othersWord)) return;
    const json = JSON.stringify(toWire(state, 0));
    if (json === pushedRef.current || pushingRef.current) return;
    // Just opened, with a run kept here and one on the server: an older kept
    // run is not sent up — the server's is taken below (18 October 2026).
    if (pushedRef.current === null && live && !claimable && !keptRunIsNewer(state, fromWire(live.state, serverClockOffset()))) return;
    pushingRef.current = true;
    // Beside the run: how long the part on screen is, for the home card.
    const wire = { ...toWire(state, serverClockOffset()), partMin: segments[state.index]?.minutes ?? null };
    (claimable
      ? // The first tap over a row in which the meeting is not begun.
        // Only as it was last seen: he may have begun since.
        conductLiveApi.take(week, kind, undefined, { state: wire }, live?.updatedAt)
      : conductLiveApi.put({ weekStartDate: week, epoch: live ? live.epoch : 0, state: wire }, kind)
    )
      .then((ans) => {
        pushedRef.current = json;
        wasMine.current = true;
        if (ans.live) knownUpdatedAt.current = ans.live.updatedAt;
        putLive(ans);
        setPushTick((n) => n + 1);
      })
      .catch((e) => {
        // Somebody took it over: the next answer says who, and this device watches.
        if (statusOf(e) === 409) void liveQuery.refetch();
      })
      .finally(() => {
        pushingRef.current = false;
      });
    // liveQuery is a new object every render; its two moments are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlling, loaded, state, live, claimable, eventsKnown, othersWord, ownIsTryOut, week, pushTick, putLive, liveQuery.dataUpdatedAt, liveQuery.errorUpdatedAt]);

  // OURS ON THE SERVER IS NEWER THAN OURS HERE — the same account on another
  // device, or this one reloaded: taken from the server, unless there are
  // taps here it has not had yet (those go up next).
  useEffect(() => {
    if (!heard || !loaded || practice || !live?.mine) return;
    if (knownUpdatedAt.current !== null && live.updatedAt <= knownUpdatedAt.current) return;
    knownUpdatedAt.current = live.updatedAt;
    wasMine.current = true;
    const here = JSON.stringify(toWire(state, 0));
    const theirs = fromWire(live.state, serverClockOffset()) ?? EMPTY;
    // Taps here the server has not had: after a push, anything changed since;
    // on opening, a kept run only if it is the later one (keptRunIsNewer —
    // the phone's half-hour-old run went up over the iPad's, 18 October).
    const dirty = pushedRef.current !== null ? here !== pushedRef.current : keptRunIsNewer(state, theirs);
    if (dirty) return;
    const next: RunState = { ...theirs, link: state.link ?? null, prev: null };
    pushedRef.current = JSON.stringify(toWire(next, 0));
    apply(next);
    // state is read, not followed: a tap here must not pull the server's back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heard, live, loaded, practice, apply]);

  const sendingOwn = useRef(false);
  // SOMEBODY ELSE RUNS IT NOW. What this device counted is no longer the
  // meeting: it is let go, so it can neither come back as «Продолжить» nor be
  // sent as the result.
  useEffect(() => {
    if (!heard || !loaded || practice || !live || live.mine || claimable) return;
    if (
      state.meetingStartedAt !== null &&
      !meetingOver &&
      canRun &&
      offlineRunStands({
        own: state,
        theirs: watched,
        theirsPartMin: wirePartMin(live.state),
        controllerSilent: isSilent(live.controllerSeenAt, liveQuery.dataUpdatedAt + offset),
        nowMs: Date.now(),
      })
    ) {
      // The other's was abandoned: this one goes up in its place.
      if (sendingOwn.current) return;
      sendingOwn.current = true;
      conductLiveApi
        .take(week, kind, undefined, { state: { ...toWire(state, offset), partMin: segments[state.index]?.minutes ?? null } })
        .then((ans) => {
          pushedRef.current = JSON.stringify(toWire(state, 0));
          wasMine.current = true;
          if (ans.live) knownUpdatedAt.current = ans.live.updatedAt;
          putLive(ans);
        })
        .catch(() => undefined)
        .finally(() => {
          sendingOwn.current = false;
        });
      return;
    }
    // Also a run counted here with no signal while another device ran it: said, not dropped in silence.
    if (wasMine.current || state.meetingStartedAt !== null) {
      wasMine.current = false;
      // To another of this account's devices: not «Ведение взял Лионель» to Lionel.
      setTakenBy(live.mineElsewhere ? '' : (live.controllerName ?? t('conduct.live.someone')));
    }
    if (state.meetingStartedAt !== null) {
      pushedRef.current = null;
      apply(EMPTY);
    }
    // Asked again with every answer while the own run waits to go up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heard, live, claimable, loaded, practice, state.meetingStartedAt, apply, t, liveQuery.dataUpdatedAt]);

  /** «Взять ведение»: the taps move to this device; the server refuses the other's. */
  const takeOver = async () => {
    // Not begun: the first tap decides, so no promise about another's taps.
    const who = claimable || !live ? null : live.controllerName;
    const ok = await confirm({
      title: t('conduct.live.takeTitle'),
      body: live?.mineElsewhere && !claimable
        ? t('conduct.live.takeBodyElsewhere')
        : who
          ? t('conduct.live.takeBody', { name: who })
          : t('conduct.live.takeBodyNobody'),
      confirmLabel: t('conduct.live.take'),
    });
    if (!ok) return;
    await takeNow();
  };
  /** The take itself — also without asking, for this account's own hanging run. */
  const takeNow = async (): Promise<boolean> => {
    try {
      const ans = await conductLiveApi.take(week, kind);
      setTakeFailed(false);
      setTakenBy(null);
      if (ans.live) {
        const next: RunState = { ...(fromWire(ans.live.state, serverClockOffset()) ?? EMPTY), prev: null };
        knownUpdatedAt.current = ans.live.updatedAt;
        pushedRef.current = JSON.stringify(toWire(next, 0));
        wasMine.current = true;
        apply(next);
      }
      putLive(ans);
      if (watching && !roles?.isTimekeeper) setStageRun(true);
      return true;
    } catch (e) {
      // No signal, and what this device last knew was another's run: he has
      // said that he takes it, so it goes on here from where it was known.
      if (!heard && canRun && statusOf(e) === undefined) {
        if (watched.meetingStartedAt !== null && watched.finishedAt === null) apply({ ...watched, prev: null });
        setRunAnyway(true);
        return true;
      }
      setTakeFailed(true);
      return false;
    }
  };

  // --- итог ----------------------------------------------------------
  const local: ConductSummaryData | null = useMemo(() => {
    if (!finished || run.finishedAt === null || run.meetingStartedAt === null) return null;
    // Parts timed by the version before 14 October hold the counsel minute
    // inside: they are compared with part + counsel, and carry no counsel.
    const legacy = new Set(run.legacyKeys);
    const missed = new Set(run.missed);
    const meetingStart = run.meetingStartedAt;
    const segs: ConductRunSegment[] = segments.map((s, i) => {
      // The weekend song is the study conductor's line (19 October 2026): it is
      // his name the result shows, not the song's empty one.
      const row =
        weekend && s.key === 'weekend_song'
          ? rows.find((a) => a.partKey === 'watchtower_conductor')
          : s.assignmentId
            ? byId.get(s.assignmentId)
            : undefined;
      const old = legacy.has(s.key);
      const counselSec = run.counsel[i];
      const began = run.starts[i];
      return {
        key: s.key,
        assignmentId: s.assignmentId,
        publisherIds: [row?.publisherId, row?.assistantPublisherId].filter(
          (x): x is string => !!x,
        ),
        plannedSec: (s.partMin + (old ? s.counselMin : 0)) * 60,
        actualSec: Math.round(run.spent[i] ?? 0),
        // A counsel of a moment is no counsel: «Следующая» pressed straight
        // after «Закончено» — a discussion the workbook did not mark, say.
        counselSec:
          !old && s.counselMin > 0 && counselSec != null && counselSec >= MIN_COUNSEL_SEC
            ? Math.round(counselSec)
            : null,
        // When the part began, seconds from the meeting's start — where the
        // pauses between parts fell (16 October 2026). Null when not known.
        startSec:
          typeof began === 'number' && !missed.has(s.key) ? Math.max(0, Math.round((began - meetingStart) / 1000)) : null,
        ...(missed.has(s.key) ? { measured: false } : {}),
      };
    });
    return {
      segments: segs,
      totalSec: Math.round((run.finishedAt - run.meetingStartedAt) / 1000),
      plannedSec: totalRunMinutes(segments) * 60,
      startedAt: new Date(run.meetingStartedAt).toISOString(),
      ...(practice || watching ? {} : { linkDrops: run.link?.n ?? 0, linkDropSec: run.link?.sec ?? 0 }),
    };
  }, [finished, run, segments, byId, weekend, rows, practice, watching]);

  // Kept with the run until it reaches the server, so it can go from any
  // screen the moment there is a signal (lib/conduct-resend.ts).
  // Only the device whose taps counted: a watcher's `local` is somebody else's run.
  useEffect(() => {
    if (practice || watching || pastMeeting || !local || state.saved || state.pending || state.finishedAt === null) return;
    apply({ ...state, pending: local });
  }, [practice, watching, pastMeeting, local, state, apply]);

  // A RUN LEFT UNFINISHED PAST THE MEETING'S DAY is not the meeting: it is
  // let go. A FINISHED one waiting to be sent stays — the hall may have had
  // no signal, and lib/conduct-resend.ts sends it when there is one.
  useEffect(() => {
    if (!loaded || !pastMeeting || state.meetingStartedAt === null || state.finishedAt !== null) return;
    setState(EMPTY);
    AsyncStorage.removeItem(storageKey(week, kind)).catch(() => undefined);
  }, [loaded, pastMeeting, state.meetingStartedAt, state.finishedAt, week]);

  const save = useMutation({
    mutationFn: (data: ConductSummaryData) =>
      conductRunsApi.save({ weekStartDate: week, ...data, ...(weekend ? { eventType: 'weekend' as const } : {}) }),
    onSuccess: () => {
      setState((s) => {
        const n = { ...s, saved: true, pending: null };
        persist(n);
        return n;
      });
      if (canRead) void runQuery.refetch();
    },
  });
  // Sent once when the meeting ends — and again on the next opening if it
  // did not reach the server (no signal in the hall). Never from practice.
  const triedFor = useRef<number | null>(null);
  // The server ANSWERED and said no — not the same as no signal, and saying
  // «нет связи» for it (as on 16 October) sends a man looking for Wi-Fi.
  const saveRefused = statusOf(save.error) !== undefined;
  useEffect(() => {
    if (practice || watching || pastMeeting || !local || state.saved || !canRun || state.finishedAt === null) return;
    if (triedFor.current === state.finishedAt) return;
    triedFor.current = state.finishedAt;
    save.mutate(local);
  }, [practice, watching, pastMeeting, local, state.saved, state.finishedAt, canRun, save]);

  const titleOf = (id: string | null) => (id ? (byId.get(id)?.partTitle ?? null) : null);
  /** The programme's counsel after a part, seconds — the report's plan for it. */
  const counselPlannedOf = useCallback(
    (key: string) => {
      const seg = segments.find((s) => s.key === key);
      return seg ? seg.counselMin * 60 : null;
    },
    [segments],
  );

  const chairmanName = chairmanRow?.publisherId ? (nameById.get(chairmanRow.publisherId) ?? null) : null;
  /**
   * How a part is named and whom it shows, on every conduct screen.
   *
   * The weekend as Lionel set it out (18 October 2026):
   *   13:00  the chairman — song and prayer
   *   13:05  the public talk
   *   13:35  the chairman again — thanks for the talk, announcements; he
   *          calls the study conductor, who announces song 129 (19 October:
   *          the song is the conductor's, said on the screen)
   *   13:40  the study itself, sixty minutes, no song inside
   *   14:40  the conductor announces the closing song and who prays
   * In the circuit overseer's week: the study 13:40–14:10 with no reader,
   * his concluding talk 14:10–14:40, then he announces the song and prayer.
   * The schedule's own names («Вступительная молитва», «Песня 129») said
   * nothing about who stands there, and put the song in the wrong place.
   */
  const runViewBase = (seg: RunSegment): SegView => {
    const row = seg.assignmentId ? byId.get(seg.assignmentId) : undefined;
    const d = partDisplay(seg.key, row?.partTitle ?? null);
    const names = [row?.publisherId, row?.assistantPublisherId]
      .map((id) => (id ? nameById.get(id) : null))
      .filter((x): x is string => !!x);
    // A visiting speaker — the public talk, the circuit overseer's talk — has
    // no card: his name as the programme keeps it.
    const person =
      names.length > 0
        ? names.join(' · ')
        : row?.speakerName
          ? [row.speakerName, row.speakerCongregation].filter(Boolean).join(' · ')
          : null;
    if (!weekend) {
      // STEPS OF THEIR OWN (Lionel, 22 October 2026): song and prayer, then
      // the chairman's words — and at the end the other way round. The song
      // is in the prayer's imported title («Песня 88 и молитва | …»).
      if (seg.key === 'midweek_opening_prayer' || seg.key === 'midweek_closing_prayer') {
        const opening = seg.key === 'midweek_opening_prayer';
        // In the circuit overseer's week the closing song is a row of its own,
        // the later of two midweek songs — the visit took it off the prayer,
        // and he picks it (co-visit-template on the server).
        const midSongs = rows
          .filter((a) => a.partKey === 'mid_song')
          .sort((a, b) => (a.partOrder ?? 0) - (b.partOrder ?? 0));
        const ownClosing = !opening && midSongs.length > 1 ? midSongs[midSongs.length - 1].partTitle : null;
        const song = ownClosing
          ? songFromTitle(ownClosing)
          : row?.partTitle
            ? songFromTitle(row.partTitle)
            : null;
        // The chairman announces the song; who prays, when it is another.
        const prayer = person && person !== chairmanName ? t('conduct.weekendRun.prayerBy', { name: person }) : null;
        return {
          label: song
            ? t('conduct.midweekRun.songAndPrayer', { song })
            : t(opening ? 'conduct.midweekRun.opening' : 'conduct.midweekRun.closing'),
          subtitle: null,
          person: [chairmanName, prayer].filter(Boolean).join(' · ') || null,
          song: null,
        };
      }
      if (seg.key === 'midweek_opening_words' || seg.key === 'midweek_closing_words') {
        return {
          label: t(seg.key === 'midweek_opening_words' ? 'conduct.midweekRun.openingWords' : 'conduct.midweekRun.closingWords'),
          subtitle: null,
          person,
          song: null,
        };
      }
      // The congregation Bible study: who conducts and who reads.
      if (seg.key === 'cbs_conductor' && person) {
        const reader = rows.find((a) => a.partKey === 'cbs_reader');
        const readerName = reader?.publisherId ? nameById.get(reader.publisherId) : null;
        return {
          label: d.label,
          subtitle: d.subtitle ?? null,
          person: readerName
            ? t('conduct.stage.wtPeople', { conductor: person, reader: readerName })
            : t('conduct.stage.wtConductor', { conductor: person }),
          song: null,
        };
      }
      return { label: d.label, subtitle: d.subtitle ?? null, person, song: null };
    }
    const songOf = (key: string) => {
      const r = rows.find((a) => a.partKey === key);
      return r ? partDisplay(key, r.partTitle ?? null).label : null;
    };
    // Two weekend songs in a visit week: before the study, and the closing one
    // after the overseer's talk — told apart by the programme's order.
    const weekendSongs = rows
      .filter((a) => a.partKey === 'weekend_song')
      .sort((a, b) => (a.partOrder ?? 0) - (b.partOrder ?? 0));
    const songLabel = (r: (typeof rows)[number] | undefined) =>
      r ? partDisplay('weekend_song', r.partTitle ?? null).label : null;
    if (seg.key === 'weekend_opening_prayer') {
      const prayer = person && person !== chairmanName ? t('conduct.weekendRun.prayerBy', { name: person }) : null;
      // The opening song's own row; else the number in the prayer's title.
      const prayerRow = rows.find((a) => a.partKey === 'weekend_opening_prayer');
      const song = songOf('weekend_opening_song') ?? (prayerRow?.partTitle ? songFromTitle(prayerRow.partTitle) : null);
      return {
        label: song ? t('conduct.weekendRun.openingSong', { song }) : t('conduct.weekendRun.opening'),
        subtitle: null,
        person: [chairmanName, prayer].filter(Boolean).join(' · ') || null,
        song: null,
      };
    }
    // Who stands up after the chairman (Lionel, 19 October 2026): the study
    // conductor announces the song before the study and, after it, the
    // closing song and who prays. In the circuit overseer's week it is he who
    // announces the closing song and the prayer, after his talk.
    const nameOfRow = (key: string) => {
      const r = rows.find((a) => a.partKey === key);
      return (r?.publisherId ? nameById.get(r.publisherId) : null) ?? r?.speakerName ?? null;
    };
    const conductor = nameOfRow('watchtower_conductor');
    // Variant A (Lionel, 19 October 2026): the chairman's line has no song in
    // it — he thanks, announces and calls the conductor; the song is the
    // conductor's own line, the first thing he says.
    if (seg.key === 'weekend_announcements') {
      return { label: t('conduct.weekendRun.between'), subtitle: null, person: chairmanName, song: null };
    }
    // He welcomes and introduces the speaker (variant A, 22 October 2026).
    if (seg.key === 'weekend_opening_words') {
      return { label: t('conduct.midweekRun.openingWords'), subtitle: null, person: chairmanName, song: null };
    }
    if (seg.key === 'weekend_song') {
      return {
        label: songLabel(weekendSongs[0]) ?? t('conduct.weekendRun.song'),
        subtitle: null,
        person: conductor,
        song: null,
      };
    }
    if (seg.key === 'weekend_closing_prayer') {
      const coWeek = segments.some((x) => x.key === 'co_concluding_talk');
      const announcer = coWeek ? nameOfRow('co_concluding_talk') : conductor;
      // THREE SONGS (Lionel, 19 October 2026): before the talk, before the
      // study, after it. The third is kept where the import puts it — in the
      // closing prayer's own title, «Песня 151 и молитва» (lib/wt-parser.ts);
      // in a visit week it may be a second weekend song of its own.
      const numberIn = (title: string | null | undefined) => /(\d{1,3})/.exec(title ?? '')?.[1] ?? null;
      const closingNo =
        (weekendSongs.length > 1 ? numberIn(weekendSongs[weekendSongs.length - 1].partTitle) : null) ??
        numberIn(rows.find((a) => a.partKey === 'weekend_closing_prayer')?.partTitle);
      // The guest who spoke, or the second brother when he has left (R-87).
      const closing = closingPrayerOf(rows);
      const whoPrays = closing ? prayerLine(closing, (id) => nameById.get(id), t) : person;
      const closingSong = closingNo ? t('conduct.weekendRun.songNo', { n: closingNo }) : null;
      return {
        label: closingSong ? t('conduct.weekendRun.closingSong', { song: closingSong }) : t('conduct.weekendRun.closing'),
        subtitle: null,
        person:
          [
            announcer ? t('conduct.weekendRun.announcedBy', { name: announcer }) : null,
            whoPrays ? t('conduct.weekendRun.prayerBy', { name: whoPrays }) : null,
          ]
            .filter(Boolean)
            .join(' · ') || null,
        song: null,
      };
    }
    // The talk, the study, the overseer's talk: what it is on top, its theme
    // under it (25 October 2026) — the bare theme said nothing of the part.
    const named: Record<string, string> = {
      public_talk_speaker: 'conduct.weekendRun.publicTalk',
      watchtower_conductor: 'conduct.weekendRun.watchtower',
      co_concluding_talk: 'conduct.weekendRun.coTalk',
    };
    if (named[seg.key]) {
      const theme = row?.partTitle?.trim() ? d.label : null;
      return { label: t(named[seg.key]), subtitle: null, person, song: null, theme };
    }
    return { label: d.label, subtitle: d.subtitle ?? null, person, song: null };
  };
  /**
   * THE SONG'S NAME (Lionel, 22 October 2026): a song step names its song by
   * number in its label; the catalog (Программа → песни) gives the words.
   */
  const runView = (seg: RunSegment): SegView => {
    const base = runViewBase(seg);
    const row = seg.assignmentId ? byId.get(seg.assignmentId) : undefined;
    const v = row?.setting ? { ...base, setting: settingLabel(t, row.setting) } : base;
    if (!seg.soft) return v;
    const n = /(\d{1,3})/.exec(v.label)?.[1];
    const name = n ? songTitles.get(parseInt(n, 10)) : undefined;
    // «Песня 90 «…» · 2:56» — its length beside its words (R-77).
    const len = n && songIsProgrammes(seg.key, segKeys) ? songLengths.get(parseInt(n, 10)) : undefined;
    return name ? { ...v, song: name, songLen: len ? songLength(len) : null } : v;
  };
  /**
   * How a step heads a card. A midweek song is the song first, then who
   * prays (22 October 2026 — «молитва: …» stood above the song as if it
   * were the part); the weekend keeps the chairman first, as approved.
   */
  // One order on both meetings since 25 October 2026: what is on, then who.
  const headView = (seg: RunSegment): SegView => runView(seg);
  /** A segment key as the run sheet names it — also for a part that is gone. */
  const keyLabel = (key: string) => {
    const seg = segments.find((s) => s.key === key);
    if (seg) return runView(seg).label;
    // A result saved while the weekend opening was two steps (22–25 October).
    if (key === 'weekend_opening_words') return t('conduct.midweekRun.openingWords');
    return partDisplay(key, null).label;
  };
  /** Who a part shows when its card names nobody (the result's table, the weekend). */
  const keyPerson = (key: string) => {
    const seg = segments.find((s) => s.key === key);
    return seg ? runView(seg).person : null;
  };
  /** «Анна Вебер · Мария Кох — Начинаем разговор»: what the chairman announces. */
  const announce = (seg: RunSegment) => {
    const v = runView(seg);
    // «Заключительная песня и молитва · молитва: …», not the prayer before the part.
    if ((weekend && seg.key === 'weekend_closing_prayer') || (!weekend && seg.soft))
      return [v.label, v.person].filter(Boolean).join(' · ');
    return v.person ? `${v.person} — ${v.label}` : v.label;
  };
  const changedNote = run.changed ? (
    <View style={styles.changedNote}>
      <Text style={styles.changedTitle}>{t('conduct.changed.title')}</Text>
      {run.changed.added.length > 0 ? (
        <Text style={styles.changedLine}>
          {t('conduct.changed.added', { parts: run.changed.added.map(keyLabel).join(', ') })}
        </Text>
      ) : null}
      {run.changed.removed.length > 0 ? (
        <Text style={styles.changedLine}>
          {t('conduct.changed.removed', { parts: run.changed.removed.map(keyLabel).join(', ') })}
        </Text>
      ) : null}
      <Text style={styles.changedLine}>{t('conduct.changed.note')}</Text>
    </View>
  ) : null;
  const legacyNote =
    run.legacyKeys.length > 0 ? (
      <Text style={styles.keepNote}>{t('conduct.result.legacyNote', { n: run.legacyKeys.length })}</Text>
    ) : null;
  const practiceNote = practice ? (
    <View style={styles.practiceNote}>
      <Ionicons name="school-outline" size={18} color="#075985" />
      <Text style={styles.practiceText}>{t('conduct.practice.banner')}</Text>
      {/* The way out is on the banner itself: in the header it would be a
          lone cap icon before the practice has begun, which says nothing. */}
      <Pressable onPress={() => setPractice(null)} hitSlop={8} accessibilityRole="button">
        <Text style={styles.practiceEnd}>{t('conduct.practice.endShort')}</Text>
      </Pressable>
    </View>
  ) : null;
  const nameOf = (id: string) => nameById.get(id) ?? null;

  // The remote result is what a reader sees; the menu is the runner's.
  const remote = runQuery.data ?? null;
  // An appointed brother watching a meeting that is running sees it run.
  // By the programme too, before anybody taps (R-84) — if the server lets him watch.
  const watchingLive = watching && !meetingOver && (!!live || (phase === 'programme' && !!liveData));
  const showLocal = !meetingOver && !!local && (canRun || !!practice || watchingLive);
  // The screen on the stage (app/stage.tsx) is opened only on the meeting's
  // day and only to watch: before the timekeeper starts it shows the
  // chairman's «Начало в 19:00», never a result it may not read.
  const stageDisplay = user?.role === 'stage';
  const reading =
    !stageDisplay && !showLocal && !practice && !watchingLive && (!canRun || meetingOver);

  // AFTER «ЗАВЕРШИТЬ», THE STAGE IS NOT A READER (21 October 2026). The
  // screen at the lectern used to turn into the whole result — every
  // brother's minutes, on a laptop anybody passing can look at, while the
  // result is the admins', the counsel brother's and the overseer's to read
  // (Lionel, 16 October 2026) — headed by «Ведущий не на связи», since the
  // timekeeper's device had rightly gone quiet. app/stage.tsx shows the
  // clock and the next meeting instead, with the time this one ended.
  // Not run in the app at all, and its end by the programme has passed: the
  // stage goes back to the clock instead of counting a delay all evening
  // (22 October 2026 — «Начало задерживается +211:58»).
  const stageEnded = stageDisplay && showLocal && local ? run.finishedAt : null;
  const notRunAndOver =
    stageDisplay &&
    run.meetingStartedAt === null &&
    (untilStartSec(plannedEnd, meetingDay, now) ?? 1) < 0;
  useEffect(() => {
    if (!stageDisplay) return;
    onStageFinished?.(stageEnded !== null ? { endedAt: stageEnded } : notRunAndOver ? { endedAt: null } : null);
  }, [stageDisplay, stageEnded, notRunAndOver, onStageFinished]);

  // «⋯» in the header: practice, and «Начать заново» — away from «Вернуть»,
  // which is pressed often, while this wipes the meeting.
  const navigation = useNavigation();
  // From its hour on there is the meeting itself, and no rehearsal of it.
  const meetingHour = !!autoSteps && now >= autoSteps[0].startMs && now < autoSteps[autoSteps.length - 1].endMs;
  const menuOpen = (canRun || watching) && !reading && segments.length > 0;
  useEffect(() => {
    navigation.setOptions({
      headerRight: !menuOpen
        ? undefined
        : () => (
            <HeaderMenu
              title={t('conduct.title')}
              color={HEADER_ICON}
              items={[
                check === null
                  ? {
                      key: 'check',
                      icon: 'tv-outline' as const,
                      title: t('conduct.stage.check.menu'),
                      subtitle: t('conduct.stage.check.menuHint'),
                      onPress: () => setCheck(Date.now()),
                    }
                  : {
                      key: 'check-end',
                      icon: 'tv-outline' as const,
                      title: t('conduct.stage.check.end'),
                      subtitle: t('conduct.stage.check.sub'),
                      onPress: () => setCheck(null),
                    },
                ...(canRun ? [
                practice
                  ? {
                      key: 'practice-end',
                      icon: 'school-outline' as const,
                      title: t('conduct.practice.end'),
                      subtitle: t('conduct.practice.endHint'),
                      onPress: () => setPractice(null),
                    }
                  : meetingHour
                  ? null
                  : {
                      key: 'practice',
                      icon: 'school-outline' as const,
                      title: t('conduct.practice.start'),
                      subtitle: t('conduct.practice.hint'),
                      onPress: () => setPractice(EMPTY),
                    },
                ].filter((x) => x !== null) : []),
                // A tap or two missed (R-84): say what is on, the taps go on from there.
                ...(canRun && !watching && !practice && startMs !== null && phase === 'none' && run.finishedAt === null
                  ? [
                      {
                        key: 'other-part',
                        icon: 'swap-vertical-outline' as const,
                        title: t('conduct.auto.otherPart'),
                        subtitle: t('conduct.auto.otherPartHint'),
                        onPress: () => setPicking(true),
                      },
                    ]
                  : []),
                // Practice: this device's run. For real: until the day is over,
                // also from another device once that run has ended there (a
                // trial finished on the iPad, wiped from the phone).
                ...(canRun &&
                (practice
                  ? !watching && run.meetingStartedAt !== null
                  : !meetingOver &&
                    ((run.meetingStartedAt !== null && phase !== 'first') || !!runQuery.data) &&
                    (!watching || run.finishedAt !== null))
                  ? [
                      {
                        key: 'again',
                        icon: 'refresh' as const,
                        title: practice ? t('conduct.again') : t('conduct.wipe.menu'),
                        subtitle: practice ? t('conduct.againHint') : t('conduct.wipe.hint'),
                        onPress: () => void reset(),
                        tint: '#b91c1c',
                        tintBg: '#fee2e2',
                      },
                    ]
                  : []),
              ]}
            />
          ),
    });
    // reset is recreated each render; what it reads is in the deps below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation, menuOpen, practice, run.meetingStartedAt, run.finishedAt, watching, check, canRun, t, meetingOver, runQuery.data, phase, meetingHour, startMs === null]);

  // The line that says who runs the meeting and whether everybody is there.
  const serverNowEst = Date.now() + offset;
  // Begun, never finished, no tap for longer than any part (18 October 2026).
  const hanging =
    !practice && check === null && segments.length > 0 && runLeftHanging(run, now, current ? current.minutes : null);
  const hangingSince = hanging ? lastMoment(run) : null;
  // The step's end with its cut: from there on by the forecast.
  const knownEndMs = lost && dueMs !== null ? dueMs - (curFlex ? curCut : 0) * 1000 : null;
  const projected =
    knownEndMs === null
      ? null
      : projectRun(
          segments.map((seg, i) => ({ walkSec: walkBefore(i), lenSec: stepSec(seg) - cutOf(i) })),
          run.index,
          knownEndMs,
          now,
        );
  // Its time up and the link lost: a student has had his, and his counsel is given.
  const counselDue =
    lost && !projected && !!current && current.counselMin > 0 && !counselling && !entering && currentElapsed >= current.partMin * 60;
  // Grey, and words: a run nobody has touched for far too long, its programme over.
  // — and, on a watching screen that is not the stage's, the part whose time is up.
  const unsure = watching && ((!onStage && (!!projected || counselDue)) || (hanging && (!projected || projected.over)));
  const onForecast = projected && !(projected.over && hanging) ? projected : null;
  const projectedEndMs = projected
    ? projected.endsAtMs +
      segments
        .slice(projected.index + 1)
        .reduce((ms, seg, i) => ms + (walkBefore(projected.index + 1 + i) + stepSec(seg) - cutOf(projected.index + 1 + i)) * 1000, 0)
    : null;
  const liveLines: { text: string; tone: 'live' | 'warn' | 'muted' }[] = [];
  if (!practice && liveData) {
    if (offline) {
      const at = clockOf(new Date(liveQuery.dataUpdatedAt));
      liveLines.push({
        text: watching ? (heard ? t('conduct.live.offlineWatch', { time: at }) : t('conduct.stage.linkNone')) : t('conduct.live.offlineRun'),
        tone: 'warn',
      });
    }
    if (hanging && watching && hangingSince !== null)
      liveLines.push({ text: t('conduct.hanging.watch', { time: clockOf(new Date(hangingSince)) }), tone: 'warn' });
    if (takenBy !== null && watching)
      liveLines.push({
        text: takenBy === '' ? t('conduct.live.takenElsewhere') : t('conduct.live.taken', { name: takenBy }),
        tone: 'muted',
      });
    // Going on here with no signal: the kept answer still names another.
    const onOwn = !watching && !heard && state.meetingStartedAt !== null;
    if (onOwn && !live?.mine) liveLines.push({ text: t('conduct.live.runningYou'), tone: 'muted' });
    else if (live?.mine) {
      liveLines.push({ text: t('conduct.live.runningYou'), tone: 'live' });
      // Whether the chairman looks is his affair (Lionel, 18 October 2026): he
      // opens the screen when he wants, and it must then simply be right. No
      // warning when his phone is off — only a quiet line while he looks.
      if (!roles?.isChairman && chairmanName && !isSilent(live.chairmanSeenAt, serverNowEst)) {
        liveLines.push({ text: t('conduct.live.chairmanWatching', { name: chairmanName }), tone: 'muted' });
      }
    } else if (live && runEnded && run.finishedAt !== null) {
      liveLines.push({ text: t('conduct.live.ended', { time: clockOf(new Date(run.finishedAt)) }), tone: 'muted' });
    } else if (live && !claimable) {
      const name = live.controllerName ?? t('conduct.live.someone');
      const silent = controllerGone;
      // No green dot for a device that has stopped answering — nor while
      // this one cannot hear the server: then nobody knows.
      liveLines.push({
        text: live.mineElsewhere ? t('conduct.live.runningYouElsewhere') : t('conduct.live.runningBy', { name }),
        tone: silent || offline ? 'muted' : 'live',
      });
      if (silent) {
        const since = clockOf(new Date(Date.parse(live.controllerSeenAt) - offset));
        liveLines.push({ text: t('conduct.live.controllerSilent', { time: since }), tone: 'warn' });
      }
    } else if (watching && phase !== 'programme') {
      liveLines.push({
        text: roles?.timekeeperName
          ? t('conduct.live.waitingTimekeeper', { name: roles.timekeeperName })
          : t('conduct.live.waitingNobody'),
        tone: 'muted',
      });
    }
    // Why it is he: he was given the Zoom, not this (R-86).
    if (roles?.isTimekeeper && roles.timekeeperReserve && base.meetingStartedAt === null && !watching && phase !== 'ended')
      liveLines.push({ text: t(phase === 'before' ? 'conduct.live.standIn' : 'conduct.live.standInWhy'), tone: 'muted' });
    if (takeFailed) liveLines.push({ text: t('conduct.live.takeFailed'), tone: 'warn' });
  }
  if (rehearsalCut && !practice) liveLines.push({ text: t('conduct.auto.rehearsalCut'), tone: 'muted' });
  const liveStrip =
    liveLines.length > 0 ? (
      <View style={styles.liveStrip}>
        {liveLines.map((l, i) => (
          <View key={i} style={styles.liveLine}>
            {l.tone === 'live' ? <View style={styles.liveDot} /> : null}
            <Text style={[styles.liveText, l.tone === 'warn' && styles.liveWarn, l.tone === 'muted' && styles.liveMuted]}>
              {l.text}
            </Text>
          </View>
        ))}
      </View>
    ) : null;
  // A watcher may take the taps over only if he is one of the three hands.
  const takeButton =
    watching && canRun && !practice && liveData ? (
      <Pressable style={styles.ghostBtn} onPress={() => void takeOver()} accessibilityRole="button">
        <Ionicons name="hand-left-outline" size={18} color="#0369a1" />
        <Text style={styles.ghostBtnText}>{t('conduct.live.take')}</Text>
      </Pressable>
    ) : null;

  // --- что показывать -------------------------------------------------
  // On the stage these states keep its dark ground — a white screen at the
  // lectern in a dimmed hall stands out (29 October 2026).
  if (!week) {
    return <Notice text={t('conduct.noWeek')} dark={stageDisplay} />;
  }
  if (
    (assignmentsQuery.isLoading && !kept) ||
    // The stage's account has no card to wait for.
    (meQuery.isLoading && !keptMyId && !stageDisplay && !liveGaveUp) ||
    // What was kept may be hours old: the first answer is waited for a moment
    // before anything is counted from it.
    (!heard && !meetingOver && !liveQuery.isError && !liveGaveUp)
  ) {
    return (
      <View style={[styles.center, stageDisplay && styles.stageDark]}>
        <ActivityIndicator color={stageDisplay ? '#94a3b8' : '#0ea5e9'} />
      </View>
    );
  }
  if (segments.length === 0) {
    return <Notice text={t('conduct.noProgramme')} dark={stageDisplay} />;
  }

  // The result: this device's own run, or the one saved on the server.
  if (reading) {
    // Said the way every refusal is (audit, 22 October 2026), with who may.
    // Never answered, and nothing kept: not «no access» — it is not known yet.
    // The asking goes on, and the screen opens by itself.
    if (!canRead && !meetingOver && !liveData && statusOf(liveQuery.error) === undefined)
      return <Notice text={t('conduct.noSignalYet')} />;
    if (!canRead)
      return (
        <View style={styles.center}>
          <NoAccess
            hint={meetingOver ? t(weekend ? 'conduct.result.notYoursWeekend' : 'conduct.result.notYours') : t('conduct.notChairman')}
          />
        </View>
      );
    if (runQuery.isLoading) {
      return (
        <View style={styles.center}>
          <ActivityIndicator color="#0ea5e9" />
        </View>
      );
    }
    if (!remote) return <Notice text={t('conduct.result.none')} />;
    return (
      <ScrollView
        key={`${week}-${kind}`}
        style={styles.container}
        contentContainerStyle={styles.content}
      >
        <View testID="conduct-top" style={styles.topMark} />
        <View style={styles.resultWrap}>
          <Text style={styles.overline}>{t('conduct.result.title')}</Text>
          <ConductReport data={remote} titleOf={titleOf} keyLabelOf={weekend ? keyLabel : undefined} keyPersonOf={weekend ? keyPerson : undefined} noteKey={weekend ? 'conduct.report.noteWeekend' : undefined} nameOf={nameOf} chairmanName={chairmanName} counselPlannedOf={counselPlannedOf} wide={wide} />
          <Text style={styles.keepNote}>{t(weekend ? 'conduct.result.keepWeekend' : 'conduct.result.keep')}</Text>
        </View>
      </ScrollView>
    );
  }

  if (stageDisplay && showLocal && local) {
    // app/stage.tsx covers this with its own screen; nothing of the result.
    return <View style={{ flex: 1, backgroundColor: '#0b1220' }} />;
  }

  if (showLocal && local) {
    return (
      <ScrollView
        key={`${week}-${kind}`}
        style={styles.container}
        contentContainerStyle={styles.content}
      >
        <View testID="conduct-top" style={styles.topMark} />
        <View style={styles.resultWrap}>
          {practiceNote}
          {liveStrip}
          <Text style={styles.overline}>{t('conduct.finished')}</Text>
          {changedNote}
          <ConductReport data={local} titleOf={titleOf} keyLabelOf={weekend ? keyLabel : undefined} keyPersonOf={weekend ? keyPerson : undefined} noteKey={weekend ? 'conduct.report.noteWeekend' : undefined} nameOf={nameOf} chairmanName={chairmanName} counselPlannedOf={counselPlannedOf} wide={wide} />
          {legacyNote}
          {practice ? (
            <Text style={styles.keepNote}>{t('conduct.practice.notSaved')}</Text>
          ) : watching ? (
            <Text style={styles.keepNote}>
              {remote ? t(weekend ? 'conduct.result.savedWeekend' : 'conduct.result.saved') : t('conduct.live.resultByController')}
            </Text>
          ) : (
            <Text style={[styles.keepNote, save.isError && styles.keepNoteError]}>
              {state.saved
                ? t(weekend ? 'conduct.result.savedWeekend' : 'conduct.result.saved')
                : save.isError
                  ? saveRefused
                    ? t('conduct.result.refused', { reason: extractErrorMessage(save.error) })
                    : t('conduct.result.notSaved')
                  : t('conduct.result.saving')}
            </Text>
          )}
          {!practice && !watching && save.isError && !saveRefused && !state.saved ? (
            <Pressable style={styles.ghostBtn} onPress={() => save.mutate(local)}>
              <Text style={styles.ghostBtnText}>{t('conduct.result.retry')}</Text>
            </Pressable>
          ) : null}
          <View style={styles.rowBtns}>
            {run.prev && !watching ? (
              <Pressable style={styles.ghostBtn} onPress={undo}>
                <Ionicons name="arrow-undo" size={16} color="#0369a1" />
                <Text style={styles.ghostBtnText}>{t('conduct.undo')}</Text>
              </Pressable>
            ) : null}
            {practice ? (
              <Pressable style={styles.ghostBtn} onPress={() => setPractice(null)}>
                <Text style={styles.ghostBtnText}>{t('conduct.practice.end')}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </ScrollView>
    );
  }

  // The countdown, and what it means in words as well as colour: about one man
  // in twelve tells amber from red badly, and a minus alone is easy to miss.
  // A flexible part counts down from its corrected minutes (R-74).
  const left = current ? current.partMin * 60 - (curFlex ? curCut : 0) - currentElapsed : 0;
  const tone = current ? stageTone(left, current.partMin) : 'calm';
  // The counsel nobody told of runs from the end of his part.
  const counselBar = counselShares(
    counselDue && current && run.startedAt !== null
      ? Math.max(0, (now - run.startedAt) / 1000 + run.carried - current.partMin * 60)
      : counselElapsed,
    between.walk,
  );
  const counselLong = !unsure && counselling && counselBar.long;
  const big = [wide ? styles.countdownWide : styles.countdown, unsure && styles.countdownStale];
  // Instead of «сверх времени» on a screen that does not know.
  const unsureLine = unsure ? <Text style={[styles.stateLine, styles.unsureLine]}>{t('conduct.live.unsure')}</Text> : null;
  // HELD (18 October 2026): the countdown stood in red for twenty minutes and
  // only the small «Продолжить» said that it was not counting.
  const pausedText = started && !counselling && run.pausedAt !== null ? t('conduct.pausedSince', { time: clockOf(new Date(run.pausedAt)) }) : null;

  // BEFORE THE START (R-84): when it begins and that it does so by itself —
  // and, for a rehearsal or another day, only when.
  const untilStart = !started ? untilStartSec(meetingTime, meetingDay, now) : null;
  const soonSec = startMs !== null ? Math.ceil((startMs - now) / 1000) : null;
  const startLine =
    started || !meetingTime
      ? null
      : phase === 'before'
        ? t('conduct.auto.beginsAt', { time: meetingTime })
        : phase === 'held'
          ? t('conduct.auto.held')
          : phase === 'ended'
            ? t('conduct.auto.ended', { time: plannedEnd ?? '' })
            : untilStart !== null && untilStart > 0 && untilStart <= 6 * 3600
              ? t('conduct.startsIn', { time: meetingTime, in: inWords(untilStart, t) })
              : t('conduct.startsAt', { time: meetingTime });
  // What has to be true for the start to need nobody: said before it.
  const stageSeenAt = roles?.stageSeenAt ?? null;
  const ready: { ok: boolean; text: string }[] =
    phase === 'before'
      ? [
          { ok: rows.length > 0, text: t('conduct.auto.readyProgramme') },
          ...(heard
            ? [
                stageSeenAt && !isSilent(stageSeenAt, liveQuery.dataUpdatedAt + offset)
                  ? { ok: true, text: t('conduct.auto.readyStage') }
                  : { ok: false, text: t('conduct.auto.noStage') },
              ]
            : [{ ok: false, text: t('conduct.auto.noLink') }]),
          // Said only once it is known.
          ...(awakeOk === null
            ? []
            : [awakeOk ? { ok: true, text: t('conduct.auto.readyAwake') } : { ok: false, text: t('conduct.auto.mayDarken') }]),
        ]
      : [];

  const fixBlock = (
    <View style={styles.fix}>
      <Text style={styles.fixText}>{t('conduct.auto.beganAt', { time: meetingTime ?? '' })}</Text>
      {fixing ? (
        <View style={styles.fixChoices}>
          {(
            [
              ['now', 0],
              ['two', 2],
              ['five', 5],
            ] as const
          )
            .filter(([, m]) => startMs !== null && now - m * 60_000 > startMs)
            .map(([k, m]) => (
              <Pressable key={k} style={styles.fixChip} onPress={() => fixStart(Date.now() - m * 60_000)} accessibilityRole="button">
                <Text style={styles.fixChipText}>{t(`conduct.auto.began.${k}`)}</Text>
              </Pressable>
            ))}
          <Pressable
            style={styles.fixChip}
            onPress={() => {
              setFixing(false);
              hold();
            }}
            accessibilityRole="button"
          >
            <Text style={styles.fixChipText}>{t('conduct.auto.notBegun')}</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable onPress={() => setFixing(true)} hitSlop={10} accessibilityRole="button">
          <Text style={styles.fixLink}>{t('conduct.auto.fix')}</Text>
        </Pressable>
      )}
    </View>
  );

  const nowCard = current ? (
    !started ? (
      <View style={styles.nowCard}>
        <Text style={styles.overline}>{startLine ?? t('conduct.first')}</Text>
        {phase === 'before' && soonSec !== null ? (
          <>
            <Text style={big}>{soonSec <= 3600 ? mmss(soonSec) : inWords(soonSec, t)}</Text>
            <Text style={styles.stateLine}>{t('conduct.auto.nothingToTap')}</Text>
            <View style={styles.ready}>
              {ready.map((x) => (
                <View key={x.text} style={styles.readyRow}>
                  <Ionicons name={x.ok ? 'checkmark-circle' : 'alert-circle-outline'} size={20} color={x.ok ? '#15803d' : '#b45309'} />
                  <Text style={styles.readyText}>{x.text}</Text>
                </View>
              ))}
            </View>
          </>
        ) : phase === 'held' ? (
          <Text style={styles.heldText}>{t('conduct.auto.heldNote')}</Text>
        ) : phase === 'ended' ? (
          <Text style={styles.heldText}>{t('conduct.auto.endedNote')}</Text>
        ) : (
          <SegmentHeadline view={headView(current)} big whatFirst />
        )}
      </View>
    ) : counselling ? (
      <View style={[styles.nowCard, styles.counselCard]}>
        <Text style={styles.overline}>
          {t('conduct.counsel.title', { part: keyLabel(current.key) })}
        </Text>
        <CounselledHeadline row={current.assignmentId ? byId.get(current.assignmentId) : undefined} nameById={nameById} />
        {(() => {
          const lesson = current.assignmentId ? byId.get(current.assignmentId)?.lesson : null;
          return lesson ? (
            <View style={styles.lessonRow}>
              <Text style={styles.lessonLabel}>{t('conduct.counsel.lesson')}</Text>
              <Text style={styles.lessonValue}>{lesson}</Text>
            </View>
          ) : null;
        })()}
        <Text style={styles.subtitle}>
          {t('conduct.counsel.took', { time: mmss(run.spent[run.index] ?? 0) })}
        </Text>
        <Text style={[...big, counselLong && styles.toneSoon]}>{mmss(counselElapsed)}</Text>
        <View style={styles.counselBar}>
          <View style={[styles.counselPiece, { flex: 1 }]}>
            <View style={styles.counselTrack}>
              <View style={[styles.counselFill, { width: `${Math.round(counselBar.walk * 100)}%`, backgroundColor: '#64748b' }]} />
            </View>
            <Text style={styles.counselWord}>{t('conduct.counsel.walk')}</Text>
          </View>
          <View style={[styles.counselPiece, { flex: 3 }]}>
            <View style={styles.counselTrack}>
              <View
                style={[
                  styles.counselFill,
                  { width: `${Math.round(counselBar.minute * 100)}%`, backgroundColor: counselLong ? '#d97706' : '#0369a1' },
                ]}
              />
            </View>
            <Text style={styles.counselWord}>{t('conduct.counsel.minute')}</Text>
          </View>
        </View>
        {counselLong ? <Text style={[styles.stateLine, styles.toneSoon]}>{t('conduct.counsel.long')}</Text> : null}
        {unsureLine}
        <Text style={styles.planned}>{t('conduct.counsel.note')}</Text>
      </View>
    ) : entering ? (
      // «ПЕРЕХОД · ВЫХОДИТ» (Lionel, 22 October 2026): the brother is on his
      // way; his minutes begin with «Начал», or by themselves after 30 s.
      <View style={styles.nowCard}>
        <Text style={styles.overline}>{t('conduct.entrance.overline')}</Text>
        <SegmentHeadline view={headView(current)} big whatFirst />
        {/* NO RUNNING SECONDS while he walks up (Lionel, 25 October 2026):
            they looked as if something were already being counted. The part's
            own minutes stand still, grey, as on the chairman's screen; the walk
            itself is still kept and shown in the result as «переход». */}
        {current.soft ? null : (
          <Text style={[...big, styles.countdownPaused]}>{mmss(current.partMin * 60)}</Text>
        )}
        {unsureLine}
        <Text style={styles.planned}>
          {t(current.soft ? 'conduct.entrance.noteSong' : 'conduct.entrance.note', { minutes: current.partMin })}
        </Text>
      </View>
    ) : current.soft ? (
      // A SONG: up from zero, no amber, no red (Lionel, 22 October 2026).
      <View style={styles.nowCard}>
        <Text style={styles.overline}>{t('conduct.now')}</Text>
        <SegmentHeadline view={headView(current)} big whatFirst />
        <Text style={[...big, styles.countdownPaused]}>{mmss(currentElapsed)}</Text>
        {unsureLine}
        <Text style={styles.planned}>{t('conduct.soft.note', { minutes: current.partMin })}</Text>
        {beganByItself ? fixBlock : null}
      </View>
    ) : (
      <View style={styles.nowCard}>
        <Text style={styles.overline}>{isStudent ? t('conduct.nowStudent') : t('conduct.now')}</Text>
        <SegmentHeadline view={headView(current)} big whatFirst />
        <Text
          style={[
            ...big,
            !unsure && !pausedText && tone === 'soon' && styles.toneSoon,
            !unsure && !pausedText && tone === 'over' && styles.toneOver,
            !unsure && !!pausedText && styles.countdownPaused,
          ]}
        >
          {formatCountdown(left)}
        </Text>
        {unsureLine}
        {!unsure && pausedText ? (
          <View style={styles.pausedLine}>
            <Ionicons name="pause" size={18} color="#475569" />
            <Text style={[styles.stateLine, styles.pausedText]}>{pausedText}</Text>
          </View>
        ) : null}
        {!unsure && !pausedText && started && tone === 'soon' ? (
          <Text style={[styles.stateLine, styles.toneSoon]}>
            {current && warnSecFor(current.partMin) >= 60 ? t('conduct.stage.lastMinute') : t('conduct.lastSeconds')}
          </Text>
        ) : null}
        {!unsure && !pausedText && started && tone === 'over' ? (
          <Text style={[styles.stateLine, styles.toneOver]}>{t('conduct.overtime')}</Text>
        ) : null}
        {curFlex && curCut > 0 ? (
          <Text style={[styles.stateLine, styles.flexLine]}>{t('conduct.flex.cut', { cut: mmss(curCut) })}</Text>
        ) : null}
        <Text style={styles.planned}>
          {isStudent
            ? t('conduct.plannedThenCounsel', { minutes: current.partMin, counsel: current.counselMin })
            : t('conduct.planned', { minutes: current.partMin })}
        </Text>
      </View>
    )
  ) : null;

  // What the big button does now, and whom it calls next.
  const last = run.index === segments.length - 1;
  const primaryBase: { label: string; sub: string | null; onPress: () => void } = !started
    ? beforeDay && !practice
      ? { label: t('conduct.practice.startLabel'), sub: t('conduct.practice.beforeDay'), onPress: start }
      : { label: t('conduct.start'), sub: practice ? null : t('conduct.startSub'), onPress: start }
    : entering && current
      ? {
          label: current.soft
            ? t('conduct.entrance.beginSong')
            : t('conduct.entrance.begin', { time: mmss(current.partMin * 60) }),
          // That it starts by itself — said once, without seconds ticking.
          sub: t(current.soft ? 'conduct.entrance.autoSong' : 'conduct.entrance.auto'),
          onPress: begin,
        }
    : isStudent && !counselling
      ? { label: t('conduct.partDone'), sub: null, onPress: finishPart }
      : current
        ? // BOTH MEETINGS (Lionel, 25 October 2026): the button says what has
          // just happened in the hall — «Закончил», «Совет закончился»,
          // «Песня закончилась», «Молитва закончилась». What comes next is
          // said once, under it. A student's own part keeps «Закончено»: a
          // sister gives it as often as a brother.
          {
            label: last
              ? t('conduct.done.prayer')
              : counselling
                ? t('conduct.done.counsel')
                : current.key === 'weekend_opening_prayer' || current.chairmanWords
                  ? t('conduct.done.chairman')
                  : current.key === 'midweek_opening_prayer'
                    ? t('conduct.done.prayer')
                    : current.soft
                      ? t('conduct.done.song')
                      : t('conduct.done.part'),
            sub: last ? t('conduct.done.prayerSub') : null,
            onPress: advance,
          }
      : last
        ? { label: t('conduct.finish'), sub: null, onPress: advance }
        : {
            label: t('conduct.nextPart'),
            // «Выходит: …» when the tap calls a brother up to the stage.
            sub: next
              ? entranceAt[run.index + 1]
                ? t('conduct.entrance.callsUp', { who: announce(next) })
                : announce(next)
              : null,
            onPress: advance,
          };
  // A part ended in its first third (never a song: they run as they run).
  const earlyEnd =
    started &&
    !!current &&
    !current.soft &&
    !entering &&
    !counselling &&
    run.startedAt !== null &&
    currentElapsed < Math.max(EARLY_MIN_SEC, current.partMin * 60 * EARLY_SHARE);
  const armed = earlyEnd && armedUntil !== null && now < armedUntil;
  const primary = armed
    ? {
        ...primaryBase,
        label: t('conduct.early.again', { time: mmss(currentElapsed) }),
        sub: t('conduct.early.hint', { minutes: current?.partMin ?? 0 }),
      }
    : primaryBase;
  const pressPrimary = guarded(primary.onPress, earlyEnd);
  const undoLoud = !!run.prev && lastTapAt !== null && now - lastTapAt < UNDO_LOUD_MS;

  const controls = (
    <View style={styles.controls}>
      {watching ? (
        takeButton
      ) : phase === 'before' || phase === 'ended' ? (
        // It begins by itself: no big button to forget. The two exceptions, small.
        <View style={styles.rowBtns}>
          {phase === 'before' && startMs !== null && startMs - now <= HOLD_FROM_MS ? (
            <Pressable style={styles.holdBtn} onPress={hold} accessibilityRole="button">
              <Text style={styles.holdText}>{t('conduct.auto.notYet')}</Text>
              <Text style={styles.holdHint}>{t('conduct.auto.notYetHint')}</Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.ghostBtn} onPress={() => void startNow()} accessibilityRole="button">
            <Text style={styles.ghostBtnText}>{t('conduct.auto.startNow')}</Text>
          </Pressable>
        </View>
      ) : (
      <Pressable
        style={[
          styles.primaryBtn,
          (!started || entering) && styles.primaryBtnBegin,
          started && !entering && last && styles.primaryBtnEnd,
          armed && styles.primaryBtnArmed,
          locked && !armed && styles.primaryBtnLocked,
        ]}
        onPress={pressPrimary}
        accessibilityRole="button"
      >
        <Text style={styles.primaryBtnText}>{primary.label}</Text>
        {primary.sub ? (
          <Text style={styles.primaryBtnSub}>
            {primary.sub}
          </Text>
        ) : null}
      </Pressable>
      )}

      {phase === 'held' && !watching && startMs !== null && now < startMs ? (
        <Pressable style={styles.ghostBtn} onPress={unhold} accessibilityRole="button">
          <Text style={styles.ghostBtnText}>{t('conduct.auto.unhold', { time: meetingTime ?? '' })}</Text>
        </Pressable>
      ) : null}

      {started && !watching ? (
        <View style={styles.rowBtns}>
          {/* NO PAUSE (Lionel, 18 October 2026): the meeting goes by the wall
              clock — start on time, and then as it goes. A pause tapped by
              mistake held the countdown for twenty minutes that day. A run
              held by an app from before still gets «Продолжить». */}
          {!counselling && run.pausedAt !== null ? (
            <Pressable style={styles.ghostBtn} onPress={resume}>
              <Ionicons name="play" size={18} color="#0369a1" />
              <Text style={styles.ghostBtnText}>{t('conduct.resume')}</Text>
            </Pressable>
          ) : null}
          {run.prev ? (
            // Loud for ten seconds after a tap: a mistake is noticed then.
            <Pressable style={[styles.ghostBtn, undoLoud && styles.undoLoud]} onPress={undo} accessibilityRole="button">
              <Ionicons name="arrow-undo" size={undoLoud ? 18 : 16} color={undoLoud ? '#92400e' : '#0369a1'} />
              <Text style={[styles.ghostBtnText, undoLoud && styles.undoLoudText]}>
                {undoLoud ? t('conduct.undoLoud') : t('conduct.undo')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {started ? (
        <View style={styles.endBlock}>
          <Text style={styles.endLine}>
            {t('conduct.endsAt')} <Text style={styles.endTime}>{endsAtAdj}</Text>
            {plannedEnd ? <Text style={styles.endPlanned}>{`  ${t('conduct.byProgramme', { time: plannedEnd })}`}</Text> : null}
          </Text>
          <Text style={[styles.drift, unsure ? styles.driftOk : driftStyle(shownDriftSec)]}>{driftLabel(shownDriftSec, t)}</Text>
          {!unsure && correctionLineOf() ? <Text style={styles.flexNote}>{correctionLineOf()}</Text> : null}
        </View>
      ) : null}
    </View>
  );

  // What comes next, said once, under the button — also during the counsel:
  // the button no longer names it (25 October 2026).
  // Before the start it is the first step that comes.
  const early = phase === 'before' || phase === 'held';
  const upcoming = phase === 'ended' ? null : early ? current : next;
  // «Докладчик остался?» (R-87): from the study on, to whoever runs the
  // meeting here, until somebody has said; then the answer, to be changed.
  const guestAsk = (() => {
    if (!weekend || practice || meetingOver || beforeDay || finished || !roles?.mayRun) return null;
    const at = phase === 'programme' && autoSteps ? programmeAt(autoSteps, now) : run.meetingStartedAt !== null ? run.index : null;
    const study = segKeys.indexOf('watchtower_conductor');
    if (at === null || study < 0 || at < study) return null;
    const closing = closingPrayerOf(rows);
    if (closing?.who !== 'guest') return null;
    return (
      <View style={{ marginTop: 16 }}>
        <GuestStaysCard
          week={week}
          closing={closing}
          secondName={closing.secondId ? (nameById.get(closing.secondId) ?? null) : null}
          now
        />
      </View>
    );
  })();

  const upNext = upcoming ? (
    <View style={styles.nextCard}>
      <Text style={styles.overline}>{t(early ? 'conduct.stage.first' : 'conduct.next')}</Text>
      <SegmentHeadline view={headView(upcoming)} whatFirst comesOut={!early && !!entranceAt[run.index + 1]} />
    </View>
  ) : null;

  const sheet = (
    <View style={styles.sheet}>
      <Text style={styles.overline}>{t('conduct.runSheet')}</Text>
      {segments.map((s, i) => {
        const v = runView(s);
        const person = v.person;
        return (
          <View
            key={`${s.key}-${i}`}
            style={[styles.sheetRow, i < run.index && styles.sheetRowDone]}
          >
            <Text style={styles.sheetMin}>
              {cutOf(i) > 0 ? (
                // R-74: the programme's minutes struck through, the corrected under them.
                <>
                  <Text style={styles.sheetMinWas}>{s.partMin}</Text>
                  {'\n'}
                  <Text style={styles.sheetMinCut}>{minutesAfterCut(s.partMin, cutOf(i))}</Text>
                </>
              ) : (
                s.partMin
              )}
              {s.counselMin > 0 ? <Text style={styles.sheetCounsel}>{` +${s.counselMin}`}</Text> : null}
            </Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.sheetLabel}>
                {v.label}
                {i === run.index && counselling ? (
                  <Text style={styles.sheetCounselNow}>{` · ${t('conduct.counsel.short')}`}</Text>
                ) : null}
              </Text>
              {/* Every song by its number AND its name (25 October 2026). */}
              {v.song ? <Text style={styles.sheetSong}>{quotedSong(t, v.song, v.songLen)}</Text> : null}
              {v.theme ? <Text style={styles.sheetSong}>{quoteOnce(t, v.theme)}</Text> : null}
              {person ? <Text style={styles.sheetPerson}>{person}</Text> : null}
              {s.key === 'public_talk_speaker' && mayReplaceSpeaker ? (
                <Pressable
                  style={styles.replaceBtn}
                  onPress={() => setReplaceOpen(true)}
                  accessibilityRole="button"
                >
                  <Ionicons name="swap-horizontal" size={18} color="#ffffff" />
                  <Text style={styles.replaceBtnText}>{t('quickReplace.action')}</Text>
                </Pressable>
              ) : null}
            </View>
            {i === run.index && !finished ? (
              <Ionicons name="caret-forward" size={16} color="#0ea5e9" />
            ) : null}
          </View>
        );
      })}
      {/* The counsel minute is a midweek thing; the weekend has no student part. */}
      {segments.some((x) => x.counselMin > 0) ? <Text style={styles.sheetNote}>{t('conduct.counselNote')}</Text> : null}
    </View>
  );

  // ── THE CHAIRMAN'S SCREEN AT THE LECTERN (18 October 2026) ──────────────
  // components/ConductStage.tsx. On a device that watches the timekeeper's
  // taps, after «Взять ведение» from it, and in «Проверить экран».
  /** The closing step at the weekend: whom the conductor announces (R-87). */
  const closingPraysOn = (seg: RunSegment): StagePart['prays'] => {
    const closing = weekend && seg.key === 'weekend_closing_prayer' ? closingPrayerOf(rows) : null;
    if (!closing) return null;
    const who = prayerPeople(closing, (id) => nameById.get(id));
    const study = rows.find((a) => a.partKey === 'watchtower_conductor')?.publisherId;
    const announcer = study ? nameById.get(study) : null;
    return {
      name: who.name ?? t('closingPrayer.nobody'),
      second: who.second?.name ?? null,
      announcer: announcer ? t('conduct.weekendRun.announcedBy', { name: announcer }) : null,
    };
  };
  const stagePart = (seg: RunSegment | null | undefined): StagePart | null => {
    if (!seg) return null;
    const row = seg.assignmentId ? byId.get(seg.assignmentId) : undefined;
    // The chairman's words are no part of the programme's sections: the
    // opening ones stand with the opening, the concluding ones and the last
    // song with the close — no heading (22 October 2026).
    const sub =
      seg.key === 'midweek_closing_words' || seg.key === 'midweek_closing_prayer'
        ? 'closing'
        : resolveSubsection(
            seg.key === 'midweek_opening_words'
              ? 'midweek_opening_prayer'
              : seg.key === 'weekend_opening_words'
                ? 'weekend_opening_prayer'
                : seg.key,
          );
    const v = runView(seg);
    let person = v.person;
    // A visiting speaker has no card: his name and congregation as the
    // programme keeps them (18 October 2026).
    if (seg.key === 'public_talk_speaker' && !person && row?.speakerName) {
      person = [row.speakerName, row.speakerCongregation].filter(Boolean).join(' · ');
    }
    // The study: who conducts and who reads — no reader in the week of the
    // circuit overseer's visit (Lionel, 18 October 2026).
    if (seg.key === 'watchtower_conductor') {
      const reader = rows.find((a) => a.partKey === 'watchtower_reader');
      const readerName = reader?.publisherId ? nameById.get(reader.publisherId) : null;
      const coWeek = segments.some((x) => x.key === 'co_concluding_talk');
      person = person
        ? readerName && !coWeek
          ? t('conduct.stage.wtPeople', { conductor: person, reader: readerName })
          : t('conduct.stage.wtConductor', { conductor: person })
        : null;
    }
    return {
      // The closing group borrows the opening's name in the schedule (lib/parts.ts) — not here.
      // The chairman's thanks after the talk is no «Вступление».
      section:
        seg.key !== 'weekend_announcements' && sub !== 'closing' && SUBSECTIONS[sub] ? t(SUBSECTIONS[sub].i18nKey) : null,
      sectionColor: STAGE_SECTION_COLORS[sub] ?? '#94a3b8',
      // The chairman announces the theme: it stays the title there.
      title: v.theme ?? v.label,
      person,
      minutes: seg.partMin,
      // R-74: what the correction takes off this step.
      cutSec: cutOf(segments.indexOf(seg)),
      soft: !!seg.soft,
      song: v.song,
      songLen: v.songLen ?? null,
      setting: v.setting ?? null,
      lesson: row?.lesson ?? null,
      prays: closingPraysOn(seg),
    };
  };
  const stageHeading = (() => {
    const day = meetingDay
      ? parseISODate(meetingDay).toLocaleDateString(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' })
      : null;
    const name = weekend ? t('conduct.stage.weekend') : t('conduct.stage.midweek');
    return day ? `${name} · ${day}` : name;
  })();
  const stageClock = clockOf(new Date(now));
  const stageDrift = (sec: number) => ({
    text: driftLabel(sec, t),
    tone: (Math.abs(sec) < 60 ? 'ok' : sec > 0 ? 'behind' : 'ahead') as 'ok' | 'behind' | 'ahead',
  });

  if (check !== null) {
    const frame = demoFrame(segments, now - check);
    const idx = frame.phase === 'done' ? segments.length - 1 : frame.index;
    const seg = segments[idx];
    const counsel = frame.phase === 'counsel';
    const nextSeg = segments[idx + 1];
    return (
      <ConductStage
        heading={stageHeading}
        clock={stageClock}
        who={null}
        banner={null}
        phase={counsel ? 'counsel' : 'part'}
        startAt={meetingTime}
        untilStart={null}
        current={stagePart(seg)}
        counselFor={counsel ? (() => { const sp = stagePart(seg); return sp ? { title: sp.title, person: sp.person } : null; })() : null}
        leftSec={frame.phase === 'part' ? frame.leftSec : 0}
        unsure={false}
        paused={null}
        next={stagePart(nextSeg)}
        then={counsel ? null : stagePart(segments[idx + 2])}
        endsAt={null}
        plannedEnd={plannedEnd}
        drift={null}
        onTake={null}
        controls={null}
        check={{
          online: liveData ? !offline : liveQuery.isError ? false : null,
          awake: awakeOk,
          done: frame.phase === 'done',
          onEnd: () => setCheck(null),
          onAgain: () => setCheck(Date.now()),
        }}
      />
    );
  }

  // THE ANNOUNCEMENTS, at the step where the chairman reads them (R-01, 24
  // November 2026): the closing words on a weekday, after the talk at the
  // weekend. The list asks the server itself and shows nothing to whoever it
  // is not for (the timekeeper, the stage screen's own account).
  const annKind = readsAnnouncements(current?.key);
  // A rehearsal shows the list to read through, and ticks nothing.
  const announcementsHere = annKind ? (
    <View style={{ marginTop: 16, marginBottom: 16 }}>
      <ReadList week={week} kind={annKind} hideWhenEmpty tick={!practice} />
    </View>
  ) : null;

  // THIS ACCOUNT'S OWN HANGING RUN, OPENED ON ITS OTHER DEVICE (19 October
  // 2026): finished or dropped right here — the taps are taken over without
  // asking first, it is the same brother; before, he had to «Взять ведение»
  // and only then saw the way to finish.
  const ownHanging = hanging && (!watching || !!live?.mineElsewhere);
  const lateEnd = ownHanging ? lateEndAt() : null;
  const hangingCard = (
    <View style={styles.hangingCard}>
      <Text style={styles.hangingTitle}>{t('conduct.hanging.title')}</Text>
      <Text style={styles.hangingText}>
        {lateEnd !== null
          ? t('conduct.hanging.lastPart', { part: current ? runView(current).label : '' })
          : t('conduct.hanging.stopped', {
              part: current ? runView(current).label : '',
              time: hangingSince !== null ? clockOf(new Date(hangingSince)) : '',
            })}
      </Text>
      {lateEnd !== null ? (
        <Pressable
          style={styles.hangingPrimary}
          onPress={() => (watching ? void takeNow().then((ok) => ok && setAfterTake('finish')) : finishLate())}
          accessibilityRole="button"
        >
          <Text style={styles.hangingPrimaryText}>{t('conduct.hanging.finish', { time: clockOf(new Date(lateEnd)) })}</Text>
        </Pressable>
      ) : null}
      <Pressable
        style={styles.ghostBtn}
        onPress={() => void (watching ? takeNow().then((ok) => ok && setAfterTake('drop')) : dropHanging())}
        accessibilityRole="button"
      >
        <Ionicons name="trash-outline" size={18} color="#b91c1c" />
        <Text style={[styles.ghostBtnText, { color: '#b91c1c' }]}>{t('conduct.hanging.drop')}</Text>
      </Pressable>
    </View>
  );

  // «ЧТО СЕЙЧАС ИДЁТ?» (R-84): the one who may run it came late, or says
  // himself that another part is on.
  if (!watching && canRun && !practice && autoSteps && startMs !== null && (phase === 'ask' || (picking && phase === 'none' && !finished))) {
    const asked = phase === 'ask';
    let at = 0;
    const pickRows = segments.map((seg, i) => {
      const time = meetingTime ? (addMinutes(meetingTime, at) ?? '') : '';
      at += seg.minutes;
      const v = runView(seg);
      return { index: i, time, label: v.label, person: v.person };
    });
    return (
      <ScrollView key={`${week}-${kind}-pick`} style={styles.container} contentContainerStyle={styles.content}>
        <View testID="conduct-top" style={styles.topMark} />
        {liveStrip}
        <ConductPicker
          title={t('conduct.auto.askTitle')}
          lead={asked ? t('conduct.auto.askLead', { time: meetingTime ?? '' }) : t('conduct.auto.otherLead')}
          rows={asked ? pickRows : pickRows.filter((x) => x.index >= run.index)}
          programmeIndex={programmeAt(autoSteps, now)}
          overrun={now >= autoSteps[autoSteps.length - 1].endMs}
          choicesOf={(index) => beganChoices({ index, steps: autoSteps, run: asked ? null : run, nowMs: now })}
          onPick={pickStep}
          onNotYet={asked ? hold : null}
          onClose={asked ? null : () => setPicking(false)}
        />
      </ScrollView>
    );
  }

  // The one who ran a hanging run finishes it on the timekeeper's screen.
  if (!practice && onStage && !ownHanging) {
    // One without a card runs it: «другой брат», never the name of him who was to.
    const whoName = live && !claimable ? (live.controllerName ?? t('conduct.live.someone')) : (roles?.timekeeperName ?? null);
    const lostAt = controllerGone && live ? Date.parse(live.controllerSeenAt) - offset : liveQuery.dataUpdatedAt;
    const who = lost
      ? {
          // Opened with no signal: when the link went is not known.
          text: !heard
            ? t('conduct.stage.linkNone')
            : t(controllerGone ? 'conduct.stage.keeperLost' : 'conduct.stage.linkLost', { time: clockOf(new Date(lostAt)) }),
          tone: 'lost' as const,
        }
      : !watching
      ? { text: t('conduct.stage.youRun'), tone: 'mine' as const }
      : phase === 'programme'
        ? { text: t('conduct.stage.byItself'), tone: 'muted' as const }
      : whoName
        ? {
            text: live?.mineElsewhere ? t('conduct.stage.youRunElsewhere') : t('conduct.stage.runBy', { name: whoName }),
            tone: (offline || controllerGone || !live || claimable ? 'muted' : 'live') as 'muted' | 'live',
          }
        : null;
    const banner = watchingRehearsal
      ? t('conduct.practice.stageBanner')
      : lost && !unsure
        ? null
        : watching && hanging && hangingSince !== null
        ? t('conduct.hanging.watch', { time: clockOf(new Date(hangingSince)) })
        : watching && offline
        ? t('conduct.live.offlineWatch', { time: clockOf(new Date(liveQuery.dataUpdatedAt)) })
        : watching && controllerGone && live
          ? t('conduct.live.controllerSilent', { time: clockOf(new Date(Date.parse(live.controllerSeenAt) - offset)) })
          : null;
    const lastPart = run.index === segments.length - 1;
    // Nobody has tapped: where the programme is now, and until when.
    const byProgramme = phase === 'programme' && autoSteps ? programmeAt(autoSteps, now) : null;
    const programmeClock = (upTo: number) =>
      meetingTime ? addMinutes(meetingTime, segments.slice(0, upTo + 1).reduce((n, x) => n + x.minutes, 0)) : null;
    const controls =
      !watching && (phase === 'before' || phase === 'ended')
        ? null
        :
      !watching && started
        ? {
            primary: {
              label: primary.label,
              sub: entering || armed ? primary.sub : isStudent && !counselling ? null : lastPart ? null : next ? (stagePart(next)?.title ?? null) : null,
              onPress: pressPrimary,
              locked: locked && !armed,
            },
            // No pause; only a run held by an app from before is let go on.
            pause: !counselling && run.pausedAt !== null ? { label: t('conduct.resume'), onPress: resume } : null,
            undo: run.prev ? { label: undoLoud ? t('conduct.undoLoud') : t('conduct.undo'), onPress: undo } : null,
          }
        : !watching
          ? { primary: { label: beforeDay && !practice ? t('conduct.practice.startLabel') : t('conduct.start'), sub: beforeDay && !practice ? t('conduct.practice.beforeDay') : null, onPress: guarded(start), locked }, pause: null, undo: null }
          : null;
    return (
      <ConductStage
        heading={stageHeading}
        clock={stageClock}
        who={who}
        banner={banner}
        phase={byProgramme !== null ? 'projected' : !started ? 'before' : onForecast ? 'projected' : counselDue || counselling ? 'counsel' : entering ? 'entrance' : 'part'}
        startAt={meetingTime}
        held={phase === 'held'}
        untilStart={!started ? untilStartSec(meetingTime, meetingDay, now) : null}
        current={stagePart(byProgramme !== null ? segments[byProgramme] : onForecast ? segments[onForecast.index] : current)}
        until={byProgramme !== null ? programmeClock(byProgramme) : onForecast ? clockOf(new Date(onForecast.endsAtMs)) : null}
        nobodyRuns={byProgramme !== null}
        counselFor={
          counselDue || counselling
            ? (() => {
                const sp = stagePart(current);
                return sp
                  ? {
                      title: sp.title,
                      person: sp.person,
                      lesson: sp.lesson ?? null,
                      bar: current && current.counselMin > 0 ? counselBar : undefined,
                    }
                  : null;
              })()
            : null
        }
        leftSec={left}
        unsure={unsure}
        paused={pausedText}
        next={stagePart(byProgramme !== null ? segments[byProgramme + 1] : !started ? segments[0] : onForecast ? segments[onForecast.index + 1] : next)}
        then={counselling || counselDue ? null : stagePart(byProgramme !== null ? segments[byProgramme + 2] : !started ? segments[1] : onForecast ? segments[onForecast.index + 2] : afterNext)}
        endsAt={onForecast && projectedEndMs !== null ? clockOf(new Date(projectedEndMs)) : started ? endsAtAdj : null}
        plannedEnd={plannedEnd}
        drift={
          started && !onForecast
            ? stageCatchingUp(correction, shownDriftSec)
              ? // On the stage only the word and the figure: the cuts stand on
                // the parts themselves (23 November 2026: the whole line
                // squeezed «по программе» into a column, in red). Only while
                // the cuts do cover the lag; past that the plain «позже на …».
                { text: t('conduct.flex.stage', { lag: mmss(lagSec) }), tone: 'ok' as const }
              : stageDrift(shownDriftSec)
            : null
        }
        onTake={watching && canRun && liveData ? () => void takeOver() : null}
        controls={controls}
        check={null}
        extra={(() => {
          const here = byProgramme !== null ? readsAnnouncements(segments[byProgramme]?.key) : annKind;
          return here ? <ReadList week={week} kind={here} hideWhenEmpty tick={!practice} /> : null;
        })()}
      />
    );
  }

  return (
    // A key per meeting (26 October 2026): the same screen opened by a link
    // for another meeting is reused, and kept the place it was scrolled to —
    // the new meeting opened halfway down.
    <ScrollView
      key={`${week}-${kind}`}
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      {/* The top of the screen, for the phone check that a meeting opened by
          a link starts here (maestro/conduct-switch.yaml). */}
      <View testID="conduct-top" style={styles.topMark} />
      {practiceNote}
      {liveStrip}
      {fromKept && kept ? (
        <KeptNotice
          queries={[
            {
              data: kept.rows,
              isError: true,
              error: assignmentsQuery.error,
              dataUpdatedAt: kept.at,
            },
          ]}
          onRetry={() => void assignmentsQuery.refetch()}
          style={{ marginHorizontal: 0, marginTop: 0, marginBottom: 12 }}
        />
      ) : null}
      <View style={wide ? styles.twoCol : undefined}>
        <View style={wide ? styles.colMain : undefined}>
          {changedNote}
          {/* A hanging run: the card says what happened; a red «−176:10» under it would only shout. */}
          {ownHanging ? hangingCard : nowCard}
          {/* On a phone the list comes before the button: read it, then
              «Председатель закончил» under it — the order of the evening. */}
          {wide ? null : announcementsHere}
          {ownHanging ? null : controls}
          {guestAsk}
          {upNext}
        </View>
        {/* On a wide screen it takes the side column's top, beside the clock. */}
        <View style={wide ? styles.colSide : undefined}>
          {wide ? announcementsHere : null}
          {sheet}
        </View>
      </View>
      {mayReplaceSpeaker ? (
        <QuickReplaceSheet
          visible={replaceOpen}
          weekStartDate={week}
          replacesGuest={rows.some((a) => a.partKey === 'public_talk_speaker' && !a.publisherId && !!a.speakerName?.trim())}
          currentName={(() => {
            // The man alone, without his congregation: «… — did not come».
            const r = rows.find((a) => a.partKey === 'public_talk_speaker');
            return (r?.publisherId ? nameById.get(r.publisherId) : null) ?? r?.speakerName ?? null;
          })()}
          onClose={() => setReplaceOpen(false)}
          onDone={() => void queryClient.invalidateQueries({ queryKey: ['conduct-assignments', week, kind] })}
        />
      ) : null}
    </ScrollView>
  );
}

/** The one being counselled — the student; the assistant beside him. */
function CounselledHeadline({
  row,
  nameById,
}: {
  row: Assignment | undefined;
  nameById: Map<string, string>;
}) {
  const person = row?.publisherId ? nameById.get(row.publisherId) : null;
  const assistant = row?.assistantPublisherId ? nameById.get(row.assistantPublisherId) : null;
  if (!person) return null;
  return <Text style={styles.personBig}>{assistant ? `${person} · ${assistant}` : person}</Text>;
}

/** Имя человека крупнее названия: вслух объявляют прежде всего его. */
interface SegView {
  label: string;
  subtitle: string | null;
  person: string | null;
  /** A song step: the song's name from the catalog. */
  song: string | null;
  /** Its recording's length, «2:56» (R-77) — beside the quoted name, not in it. */
  songLen?: string | null;
  /** The weekend talk's or study's own theme, under the part's name. */
  theme?: string | null;
  /** A student part's setting, «Проповедь по домам» (23 November 2026). */
  setting?: string | null;
}

function SegmentHeadline({
  view,
  big,
  whatFirst,
  comesOut,
}: {
  view: SegView;
  big?: boolean;
  /**
   * The weekend (Lionel, 25 October 2026): what is on, then who — on every
   * step the same, so the eye does not look for it anew.
   */
  whatFirst?: boolean;
  /** «выходит …» before the name: another brother goes to the lectern. */
  comesOut?: boolean;
}) {
  const { t } = useTranslation();
  if (whatFirst) {
    return (
      <View>
        <Text style={big ? styles.whatBig : styles.whatSmall}>{view.label}</Text>
        {view.setting ? <Text style={styles.subtitle}>{view.setting}</Text> : null}
        {view.theme ? <Text style={big ? styles.songBig : styles.songSmall}>{quoteOnce(t, view.theme)}</Text> : null}
        {view.song ? <Text style={big ? styles.songBig : styles.songSmall}>{quotedSong(t, view.song, view.songLen)}</Text> : null}
        {view.subtitle ? <Text style={styles.subtitle}>{view.subtitle}</Text> : null}
        {view.person ? (
          <Text style={big ? styles.whoBig : styles.whoSmall}>
            {comesOut ? t('conduct.comesOutWho', { who: view.person }) : view.person}
          </Text>
        ) : null}
      </View>
    );
  }
  return (
    <View>
      {view.person ? <Text style={big ? styles.personBig : styles.personSmall}>{view.person}</Text> : null}
      {/* With nobody named, the step's own name heads the card (a song). */}
      <Text style={view.person ? (big ? styles.partBig : styles.partSmall) : big ? styles.personBig : styles.personSmall}>
        {view.label}
      </Text>
      {view.setting ? <Text style={styles.subtitle}>{view.setting}</Text> : null}
      {view.song ? <Text style={big ? styles.songBig : styles.songSmall}>{quotedSong(t, view.song, view.songLen)}</Text> : null}
      {view.subtitle ? <Text style={styles.subtitle}>{view.subtitle}</Text> : null}
    </View>
  );
}

function Notice({
  text,
  action,
  dark,
}: {
  text: string;
  action?: { label: string; onPress: () => void };
  /** The screen on the stage: its dark ground. */
  dark?: boolean;
}) {
  return (
    <View style={[styles.center, dark && styles.stageDark]}>
      <Text style={[styles.notice, dark && styles.noticeDark]}>{text}</Text>
      {action ? (
        <Pressable style={styles.ghostBtn} onPress={action.onPress}>
          <Text style={styles.ghostBtnText}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** «через 1 ч 05 мин», «через 12 мин». */
function inWords(sec: number, t: TFunction): string {
  const m = Math.ceil(sec / 60);
  return m >= 60
    ? t('conduct.inHours', { h: Math.floor(m / 60), m: String(m % 60).padStart(2, '0') })
    : t('conduct.inMinutes', { m });
}

function driftLabel(sec: number, t: TFunction): string {
  const minutes = Math.round(Math.abs(sec) / 60);
  if (minutes === 0) return t('conduct.onTime');
  return sec > 0
    ? t('conduct.behind', { minutes })
    : t('conduct.ahead', { minutes });
}

function driftStyle(sec: number) {
  if (Math.abs(sec) < 60) return styles.driftOk;
  return sec > 0 ? styles.driftBehind : styles.driftAhead;
}

const styles = StyleSheet.create({
  topMark: { height: 1, marginBottom: -1 },
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  content: { padding: 16, paddingBottom: 48 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
    backgroundColor: '#f8fafc',
  },
  // Full width up to the cap: shrunk to its text, the card moved and narrowed
  // from step to step (seen on the stand, 25 October 2026).
  twoCol: { flexDirection: 'row', gap: 20, width: '100%', maxWidth: 1000, alignSelf: 'center' },
  colMain: { flex: 3 },
  colSide: { flex: 2 },

  nowCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  nextCard: {
    backgroundColor: '#f1f5f9',
    borderRadius: 14,
    padding: 16,
    marginTop: 12,
  },
  overline: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 12,
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: '#64748b',
    marginBottom: 8,
  },
  personBig: { fontSize: 30, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  // The weekend's headline: the part, then the brother in blue.
  whatBig: { fontSize: 28, lineHeight: 34, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  whatSmall: { fontSize: 18, lineHeight: 23, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  whoBig: { fontSize: 22, lineHeight: 28, fontFamily: 'Manrope_600SemiBold', color: '#0369a1', marginTop: 6 },
  whoSmall: { fontSize: 15, lineHeight: 20, fontFamily: 'Manrope_600SemiBold', color: '#0369a1', marginTop: 3 },
  personSmall: { fontSize: 20, fontFamily: 'Manrope_600SemiBold', color: '#0f172a' },
  partBig: { fontFamily: 'Manrope_400Regular', fontSize: 26, color: '#334155', marginTop: 4 },
  partSmall: { fontFamily: 'Manrope_400Regular', fontSize: 16, color: '#475569', marginTop: 2 },
  subtitle: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#64748b', marginTop: 4 },
  // The counsel's lesson (23 November 2026): what the counsellor speaks on.
  lessonRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, marginTop: 8 },
  lessonLabel: { fontFamily: 'Manrope_500Medium', fontSize: 14, color: '#64748b' },
  lessonValue: { fontFamily: 'Manrope_700Bold', fontSize: 20, color: '#0f172a' },
  songBig: { fontFamily: 'Manrope_500Medium', fontSize: 17, color: '#334155', marginTop: 4 },
  songSmall: { fontFamily: 'Manrope_500Medium', fontSize: 14, color: '#334155', marginTop: 2 },
  // Half as big again as on 14 October: read at a glance from the lectern.
  countdown: {
    fontSize: 84,
    fontFamily: 'Manrope_700Bold',
    color: '#0369a1',
    marginTop: 8,
    fontVariant: ['tabular-nums'],
  },
  countdownWide: {
    fontSize: 128,
    lineHeight: 136,
    fontFamily: 'Manrope_700Bold',
    color: '#0369a1',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  // The watcher lost the signal: the number is a guess and looks like one.
  countdownStale: { color: '#94a3b8' },
  unsureLine: { color: '#64748b' },
  countdownPaused: { color: '#94a3b8' },
  hangingCard: {
    backgroundColor: '#fffbf5',
    borderColor: '#fed7aa',
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 10,
    marginBottom: 12,
  },
  hangingTitle: { fontFamily: 'Manrope_700Bold', fontSize: 17, color: '#9a3412' },
  hangingText: { fontFamily: 'Manrope_400Regular', fontSize: 15, color: '#7c2d12', lineHeight: 21 },
  hangingPrimary: { backgroundColor: '#0ea5e9', borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  hangingPrimaryText: { fontFamily: 'Manrope_700Bold', fontSize: 17, color: '#ffffff' },
  pausedLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pausedText: { color: '#475569' },
  toneSoon: { color: '#b45309' },
  toneOver: { color: '#b91c1c' },
  stateLine: { fontFamily: 'Manrope_700Bold', fontSize: 16, marginTop: 2 },
  // R-74: «с поправкой −0:30» under a flexible part's countdown, and the lag line.
  flexLine: { color: '#0369a1', fontSize: 15 },
  flexNote: { textAlign: 'center', fontSize: 13.5, fontFamily: 'Manrope_500Medium', color: '#475569', marginTop: 4 },
  counselBar: { flexDirection: 'row', gap: 6, marginTop: 6, marginBottom: 8 },
  counselPiece: { gap: 4 },
  counselTrack: { height: 10, borderRadius: 5, backgroundColor: '#dbe4ee', overflow: 'hidden' },
  counselFill: { height: 10, borderRadius: 5 },
  counselWord: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#52637a' },
  counselCard: { backgroundColor: '#f0f9ff', borderColor: '#bae6fd' },
  planned: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b' },

  controls: { marginTop: 16, gap: 10 },
  primaryBtn: {
    backgroundColor: '#0ea5e9',
    borderRadius: 14,
    paddingVertical: 18,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#ffffff', fontSize: 22, fontFamily: 'Manrope_700Bold' },
  // Something begins (the meeting, «Начал»): green; the meeting's end: violet.
  primaryBtnBegin: { backgroundColor: '#0f766e' },
  primaryBtnEnd: { backgroundColor: '#7c3aed' },
  primaryBtnSub: {
    color: '#ffffff',
    fontSize: 15,
    fontFamily: 'Manrope_600SemiBold',
    opacity: 0.92,
    marginTop: 2,
    textAlign: 'center',
    paddingHorizontal: 12,
  },
  // The 1.5 s after a tap when the button does not answer — and shows it.
  primaryBtnLocked: { opacity: 0.55 },
  primaryBtnArmed: { backgroundColor: '#d97706' },
  undoLoud: {
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#f59e0b',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  undoLoudText: { color: '#92400e', fontFamily: 'Manrope_700Bold' },
  ghostBtn: {
    flexDirection: 'row',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtnText: { color: '#0369a1', fontSize: 15, fontFamily: 'Manrope_600SemiBold' },

  drift: { textAlign: 'center', fontSize: 15, fontFamily: 'Manrope_600SemiBold', marginTop: 2 },
  endBlock: { marginTop: 4 },
  endLine: { textAlign: 'center', fontFamily: 'Manrope_400Regular', fontSize: 16, color: '#334155' },
  endTime: { fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  endPlanned: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#94a3b8' },
  driftOk: { color: '#64748b' },
  driftBehind: { color: '#b91c1c' },
  driftAhead: { color: '#15803d' },

  sheet: { marginTop: 20 },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e2e8f0',
  },
  sheetRowDone: { opacity: 0.45 },
  sheetMinWas: { textDecorationLine: 'line-through', color: '#94a3b8' },
  sheetMinCut: { fontFamily: 'Manrope_700Bold', color: '#0369a1' },
  sheetMin: {
    fontFamily: 'Manrope_400Regular',
    width: 40,
    textAlign: 'right',
    fontSize: 13,
    color: '#64748b',
    fontVariant: ['tabular-nums'],
  },
  sheetLabel: { fontFamily: 'Manrope_400Regular', fontSize: 15, color: '#0f172a' },
  sheetSong: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: '#475569', marginTop: 1 },
  sheetPerson: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b' },
  replaceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#ea580c',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginTop: 8,
    minHeight: 46,
  },
  replaceBtnText: { color: '#ffffff', fontSize: 15, fontFamily: 'Manrope_800ExtraBold' },
  sheetCounsel: { fontFamily: 'Manrope_400Regular', fontSize: 11, color: '#94a3b8' },
  sheetCounselNow: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0369a1' },
  sheetNote: { fontFamily: 'Manrope_400Regular', fontSize: 12, color: '#94a3b8', marginTop: 8 },
  rowBtns: { flexDirection: 'row', justifyContent: 'center', gap: 16, flexWrap: 'wrap' },
  resultWrap: { width: '100%', maxWidth: 1180, alignSelf: 'center' },
  keepNote: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b', marginTop: 10, textAlign: 'center' },
  keepNoteError: { color: '#b91c1c' },

  ready: { marginTop: 14, gap: 8 },
  readyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  readyText: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 15, lineHeight: 20, color: '#334155' },
  heldText: { fontFamily: 'Manrope_600SemiBold', fontSize: 18, lineHeight: 25, color: '#0f172a' },
  holdBtn: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#ffffff',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  holdText: { fontFamily: 'Manrope_700Bold', fontSize: 17, color: '#0f172a' },
  holdHint: { fontFamily: 'Manrope_400Regular', fontSize: 13, color: '#64748b', marginTop: 1 },
  fix: { marginTop: 14, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 12, gap: 6 },
  fixText: { fontFamily: 'Manrope_500Medium', fontSize: 14, color: '#475569' },
  fixLink: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0369a1' },
  fixChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fixChip: { borderWidth: 1, borderColor: '#bae6fd', borderRadius: 12, minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  fixChipText: { fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#0369a1' },

  notice: { fontFamily: 'Manrope_400Regular', fontSize: 16, color: '#475569', textAlign: 'center' },
  stageDark: { backgroundColor: '#0b1220' },
  noticeDark: { color: '#94a3b8', fontSize: 20, lineHeight: 28 },

  practiceNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#e0f2fe',
    borderColor: '#7dd3fc',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  practiceText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#075985' },
  practiceEnd: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0369a1', paddingHorizontal: 4 },
  changedNote: {
    backgroundColor: '#fffbeb',
    borderColor: '#fcd34d',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    gap: 2,
  },
  liveStrip: {
    width: '100%',
    maxWidth: 1000,
    alignSelf: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#e2e8f0',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
    gap: 4,
  },
  liveLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#16a34a' },
  liveText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#0f172a' },
  liveWarn: { color: '#b45309' },
  liveMuted: { fontFamily: 'Manrope_400Regular', color: '#475569' },
  changedTitle: { fontFamily: 'Manrope_600SemiBold', fontSize: 15, color: '#92400e' },
  changedLine: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#78350f' },
});
