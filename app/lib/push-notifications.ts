import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { pushApi } from './api';
import { useAuth } from './auth';
import { rememberPushToken } from './push-token-store';
import { getCurrentLanguage, type SupportedLanguage } from './i18n';

/**
 * Where this device stands with notifications.
 *
 * Both ways this can fail — the device refusing a token, and the server
 * refusing the registration — used to end in a console warning, which in a
 * real build nobody ever sees. «Уведомления не приходят» then gives not one
 * clue as to why. The state is kept here so the settings screen can simply
 * say what happened.
 */
export type PushState =
  | { kind: 'idle' }
  | { kind: 'unsupported' } // web: expo-notifications is native-only
  | { kind: 'denied' } // the person said no, or the system did
  | { kind: 'no_token'; error: string } // the device would not issue one
  | { kind: 'not_registered'; error: string } // the server would not take it
  | { kind: 'registered'; token: string };

let pushState: PushState = { kind: 'idle' };
const listeners = new Set<() => void>();

function setPushState(next: PushState): void {
  pushState = next;
  for (const l of listeners) l();
}

/** Read the current state in a component; re-renders when it changes. */
export function usePushState(): PushState {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => pushState,
    () => pushState,
  );
}

function describe(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? 'unknown');
}

// Show notifications in foreground (banner + sound, no badge)
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * NEWS ABOUT A PERSON — a brother or sister becoming irregular or inactive —
 * goes through a channel of its own, whose content a LOCKED phone does not
 * show (20 October 2026). The elders asked to be told who it is; a phone on
 * a table at home must not tell everybody. Unlocked, the notification reads
 * «Иванов Пётр: Активный → Нерегулярный»; locked, it shows only that the app
 * has something.
 *
 * The server names the person only to a phone that reports this channel
 * (`deviceInfo.channels`), so a phone where making it failed keeps the old
 * text, without the name. Android only: iOS has no channels.
 */
const PEOPLE_CHANNEL = 'people';

const PEOPLE_CHANNEL_NAME: Record<SupportedLanguage, string> = {
  ru: 'Изменения статуса возвещателей',
  en: 'Publisher status changes',
  de: 'Statusänderungen von Verkündigern',
};

async function ensurePeopleChannel(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const made = await Notifications.setNotificationChannelAsync(PEOPLE_CHANNEL, {
      name: PEOPLE_CHANNEL_NAME[getCurrentLanguage()] ?? PEOPLE_CHANNEL_NAME.ru,
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      sound: 'default',
    });
    return made != null;
  } catch (err) {
    console.warn('[Push] people channel not made:', err);
    return false;
  }
}

async function getPushToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    setPushState({ kind: 'unsupported' });
    return null;
  }

  const { status: existing } = await Notifications.getPermissionsAsync();
  let finalStatus = existing;

  if (existing !== 'granted') {
    const { status: requested } = await Notifications.requestPermissionsAsync();
    finalStatus = requested;
  }

  if (finalStatus !== 'granted') {
    setPushState({ kind: 'denied' });
    return null;
  }

  try {
    // The project is named explicitly. It can usually be read out of the
    // manifest, but "usually" is how a build ends up silently without
    // notifications, and the documented form costs nothing.
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      (Constants as { easConfig?: { projectId?: string } }).easConfig
        ?.projectId;
    const tokenResponse = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    return tokenResponse.data;
  } catch (err) {
    // On Android this is where a build without Firebase configuration lands:
    // the device cannot issue a token at all, so nothing is ever registered
    // and nothing ever arrives.
    setPushState({ kind: 'no_token', error: describe(err) });
    console.warn('[Push] getExpoPushTokenAsync failed:', err);
    return null;
  }
}

/**
 * Hook for push notification setup on authenticated screens.
 *
 *   1. Requests permission (idempotent)
 *   2. Gets Expo push token
 *   3. POSTs token to /push-tokens with device info
 *   4. Listens for taps → navigates to publisher-history
 *
 * No-op on web (expo-notifications is native-only).
 * Hook order is unconditional; the *effects* are gated.
 */
/** Whatever the server put in `data`; every field is optional by nature. */
type NotificationData = Record<string, string | undefined>;

interface NotificationRoute {
  path: string;
  params: Record<string, string>;
}

/**
 * Where a notification leads when it is tapped.
 *
 * Only ONE of the thirteen kinds was answered here — a publisher status
 * change — and everything else opened wherever the app happened to be, so a
 * reminder about a task, a duty, cleaning or a visiting speaker took the
 * reader nowhere in particular.
 */
export function routeForNotification(
  data: NotificationData,
): NotificationRoute | null {
  // <<< NOTIFICATION ROUTES — one table, two copies. The service worker is
  // loaded by the browser on its own and cannot import from lib/, so this
  // block is duplicated on purpose; scripts/check-notification-routes.mjs
  // compares the two and fails the gate if they ever drift apart.
  switch (data.type) {
    // The history explains WHY the status changed — which months were
    // missed — and that is what the reader of this notification wants. The
    // card shows the person as a whole, most of which is beside the point.
    case 'publisher_status_change':
      return data.publisherId
        ? {
            path: '/service-reports/publisher-history',
            params: { publisherId: data.publisherId },
          }
        : null;
    // taskId travels with these, but there is no screen that opens one task
    // by id. His own list is the closest true answer.
    case 'task_assigned':
    // «Задача на завтра» was missing from this list from the start, so the
    // one reminder a brother has a whole evening to act on led nowhere.
    case 'task_tomorrow':
    case 'task_soon':
    case 'task_overdue':
      return { path: '/profile/my-tasks', params: {} };
    case 'agenda_approved':
    case 'elders_meeting_tomorrow':
      return {
        path: '/tasks/agenda',
        params: data.meetingId ? { meetingId: data.meetingId } : {},
      };
    case 'report_reminder':
      if (data.scope === 'overseer')
        return { path: '/service-reports/group', params: {} };
      if (data.scope === 'secretary')
        return { path: '/service-reports', params: {} };
      return {
        path: '/service-reports/new',
        params: data.reportMonth ? { reportMonth: data.reportMonth } : {},
      };
    // A part published or changed, a meeting moved: the week, on THAT
    // meeting. They all led to the Memorial's place in the week (4 November
    // 2026), because they shared its case below.
    case 'schedule_published':
    case 'schedule_changed':
      return {
        path: '/schedule',
        params: data.weekStartDate
          ? {
              week: data.weekStartDate,
              ...(data.eventType === 'midweek' ||
              data.eventType === 'weekend' ||
              data.eventType === 'memorial' ||
              data.eventType === 'special'
                ? { meeting: data.eventType }
                : {}),
            }
          : {},
      };
    // The Memorial has no screen of its own on purpose: its programme opens
    // in the week, in the place of the meeting it took away.
    case 'memorial_published':
    case 'memorial_tomorrow':
      return {
        path: '/schedule',
        params: data.weekStartDate ? { week: data.weekStartDate, meeting: 'memorial' } : {},
      };
    // A visit's special meeting (R-12): its programme, in its week.
    case 'special_published':
    case 'special_tomorrow':
      return {
        path: '/schedule',
        params: data.weekStartDate ? { week: data.weekStartDate, meeting: 'special' } : {},
      };
    // An event opens its own page: what it is, when, where, and what it
    // changes for the meetings. Without an id, the list of events.
    case 'special_event':
      return data.eventId
        ? { path: `/special-events/${data.eventId}`, params: {} }
        : { path: '/special-events', params: {} };
    // A special talk is a talk of the weekend meeting: it opens that meeting.
    case 'special_talk':
      return {
        path: '/schedule',
        params: data.weekStartDate ? { week: data.weekStartDate, meeting: 'weekend' } : {},
      };
    // A new sign-in, by a code (3 December 2026): «Где вы вошли», where it
    // can be ended if it was not him.
    case 'sign_in_new':
      return { path: '/profile', params: {} };
    // An administrator made or unmade (users audit, 6 December 2026). The
    // server marks the notice of an administrator (`list`): his tap opens
    // the list of sign-ins, where the role is seen and put right. The
    // others told — the coordinator of the body of elders who is not one,
    // a person no longer one — open their profile.
    case 'admin_changed':
      return data.list
        ? { path: '/publishers/admin-users', params: {} }
        : { path: '/profile', params: {} };
    case 'field_service_meeting':
      return { path: '/cart/field-service', params: {} };
    // The stand: everything about a week opens that week; the permit of a
    // place running out opens the places (2 November 2026).
    case 'cart_published':
    case 'cart_dobor_request':
    case 'cart_cancel':
    case 'cart_open':
    case 'cart_assigned':
    case 'cart_changed':
    case 'cart_unassigned':
    case 'cart_crew_changed':
    case 'cart_partner_cancel':
    case 'cart_place_free':
    case 'cart_shift_cancelled':
    case 'cart_shift_restored':
    case 'cart_signup_reminder':
    case 'cart_collect_due':
    case 'cart_unpublished':
      return { path: '/cart/witnessing', params: data.weekStart ? { week: data.weekStart } : {} };
    case 'cart_permit':
      return { path: '/cart/locations', params: {} };
    // A talk one of ours gives in another congregation. It stands on Home,
    // among his own things, with the address of the hall.
    case 'outgoing_talk':
      return { path: '/home', params: {} };
    // A trip of ours that needs a brother or came into question: the journal,
    // whose banner leads to it (23 October 2026).
    case 'talk_exchange_attention':
      // The weekly summary opens «Внимание» (26 October 2026).
      return {
        path: '/talk-coordinator/log',
        params: data.view === 'attention' ? { view: 'attention' } : {},
      };
    // A «Местные потребности» part still without a topic: the coordinator's
    // reminder opens the screen with the weeks ahead (28 October 2026).
    case 'local_needs_reminder':
      return { path: '/local-needs', params: {} };
    // An application to serve as an auxiliary pioneer (29 October 2026): the
    // committee and an elder in an open place open it; a withdrawal carries
    // no id and opens Home — it may reach an elder who does not keep the list. Its approval opens one's own screen.
    case 'aux_application':
      return data.applicationId
        ? { path: `/cart/aux-application/${data.applicationId}`, params: {} }
        : { path: '/home', params: {} };
    case 'aux_application_approved':
      return { path: '/cart/my-aux', params: {} };
    // A publisher ended his own «until cancelled»: «Служение», where the
    // committee's door to the list stands (a door that asks the screen).
    case 'aux_stopped':
      return { path: '/cart', params: {} };
    // The annual meeting with the pioneers: the conducting elder opens it,
    // with who is invited; a pioneer finds it on Home.
    case 'pioneer_meeting':
      return data.role === 'c' && data.meetingId
        ? { path: '/service-reports/pioneer-meeting', params: { id: data.meetingId } }
        : { path: '/home', params: {} };
    // What is his at a circuit overseer's visit — assigned, changed, taken
    // away: Home, where his lines of the visit stand (18 November 2026).
    case 'co_visit':
      return { path: '/home', params: {} };
    // The folder for the circuit overseer (S-61): the S-62, open items, the
    // files to delete — the folder of that visit.
    case 'co_visit_folder':
      return data.eventId
        ? { path: `/special-events/folder/${data.eventId}`, params: {} }
        : { path: '/special-events', params: {} };
    // Today's meeting still without its attendance figure (20:00): the card
    // on Home takes it in one field.
    case 'attendance_due':
      return { path: '/home', params: {} };
    // A quarter of an hour before the meeting, to whoever keeps its time.
    case 'timekeeper_soon':
      return data.week
        ? { path: '/schedule/conduct', params: { week: data.week, kind: data.kind === 'weekend' ? 'weekend' : 'midweek' } }
        : { path: '/home', params: {} };
    // A month became auxiliary after his report came without hours.
    case 'aux_report_hours':
      return data.reportId
        ? { path: '/service-reports/new', params: { id: data.reportId } }
        : { path: '/cart/my-aux', params: {} };
    // Cleaning has its own screen: the reminder opens the week it is about.
    case 'cleaning_after_meeting':
    case 'cleaning_weekly_monday':
    case 'cleaning_weekly_planned':
    case 'cleaning_general_planned':
    // The weekly cleaning made visible (5 December 2026): the day chosen,
    // «choose the day», still no day — the week they are about.
    case 'cleaning_weekly_day':
    case 'cleaning_weekly_pick':
    case 'cleaning_weekly_no_day':
    case 'cleaning_weekly_covered':
    case 'cleaning_weekly_back':
      return {
        path: '/publishers/cleaning-week',
        params: data.weekStart ? { week: data.weekStart } : {},
      };
    // The evening digest is about the reader's own assignments.
    case 'assignment_reminder':
      return { path: '/home/my-assignments', params: {} };
    // A new kind of failure met in the app — the administrator's journal.
    case 'client_error':
      return { path: '/publishers/crashes', params: {} };
    // An old notice of arranging preparation (removed 19 November 2026):
    // still opens the part's card.
    case 'pair_prep':
      return { path: '/home/my-assignments', params: {} };
    // A territory given to him or due in two weeks: his territories; for the
    // territory servant, one to take back: the section.
    case 'territory':
      return { path: '/cart/my-territories', params: {} };
    case 'territory_keeper':
    // «Не посещать» addresses up for review: the card on the section.
    case 'territory_review':
      return { path: '/cart/territories', params: {} };
    // What a meeting still lacks, for whoever assembles it.
    case 'meeting_gaps':
      return {
        path: '/schedule/edit',
        params: data.weekStartDate ? { week: data.weekStartDate } : {},
      };
    // Assignments on a meeting that is not held: the week, to take them off.
    case 'meeting_not_held':
      return {
        path: '/schedule/edit',
        params: data.weekStartDate ? { week: data.weekStartDate } : {},
      };
    // «Отправить пробное» is sent from this screen; tapping it comes back.
    case 'test':
      return { path: '/profile/notifications', params: {} };
    default:
      return null;
  }
  // >>> NOTIFICATION ROUTES
}

export function usePushNotifications() {
  const { user } = useAuth();
  const router = useRouter();
  const registeredRef = useRef<string | null>(null);

  // Coming back to the app asks again while the phone is not registered:
  // somebody sent to the system settings to allow notifications returns here,
  // and the answer used to stay «запрещены» until the app was restarted.
  const [wake, setWake] = useState(0);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && pushState.kind !== 'registered') {
        setWake((n) => n + 1);
      }
    });
    return () => sub.remove();
  }, []);

  // Register token whenever a user is present
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!user) {
      // Signed out: the server has dropped this phone's token (see signOut),
      // so whoever signs in next must be registered afresh. The ref used to
      // survive the sign-out, and a second person on the same phone was then
      // never registered at all — «same token, already done».
      registeredRef.current = null;
      return;
    }
    // The screen on the stage gets no notifications (app/stage.tsx).
    if (user.role === 'stage') return;

    let cancelled = false;
    const mark = `${user.id}:`;

    (async () => {
      const token = await getPushToken();
      if (cancelled || !token) return;
      rememberPushToken(token);
      // Already registered for THIS person.
      if (registeredRef.current === mark + token) {
        setPushState({ kind: 'registered', token });
        return;
      }

      try {
        const people = await ensurePeopleChannel();
        if (cancelled) return;
        await pushApi.register(token, {
          platform: Platform.OS,
          osVersion: Platform.Version != null ? String(Platform.Version) : null,
          ...(people ? { channels: [PEOPLE_CHANNEL] } : {}),
        });
        registeredRef.current = mark + token;
        setPushState({ kind: 'registered', token });
      } catch (err) {
        setPushState({ kind: 'not_registered', error: describe(err) });
        console.warn('[Push] Backend registration failed:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, wake]);

  // Tap handler — works whether app is foreground, background, or killed
  const queryClient = useQueryClient();
  useEffect(() => {
    if (Platform.OS === 'web') return;

    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as
        | NotificationData
        | undefined;

      const route = routeForNotification(data ?? {});
      if (route) {
        router.push({
          // The route table is checked by the gate (check-notification-routes).
          pathname: route.path as never,
          params: route.params,
        });
      }
    });

    return () => {
      subscription.remove();
    };
  }, [router, queryClient]);
}
