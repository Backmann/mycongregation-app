import axios, { AxiosError } from "axios";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { storage } from "./storage";
import { openedFromIcon } from "./this-place";
import { renewalRetryDelayMs, sessionVerdict } from "./session-verdict";
import type { ApplyParsedPayload } from "./mwb-parser";
import type { ProgrammeFiles } from "./programme-files";
import type { AgendaChanges } from "./home-changes";
import i18n from "./i18n";
import { requestErrorText } from "./error-text";
import { refusalText, type RefusalTools } from "./refusal-text";
import { bestOffset, LIVE_REQUEST_TIMEOUT_MS, offsetSample } from "./conduct-live";
import type { LiveRoles } from "./conduct-live";
import { deviceId } from "./device-id";
import type { NumberRanges, Side } from "./division";

function resolveApiUrl(): string {
  const url = process.env.EXPO_PUBLIC_API_URL;
  if (url) return url;
  if (__DEV__) {
    console.warn(
      "[api] EXPO_PUBLIC_API_URL not set; using http://localhost:3000/api (dev only)",
    );
    return "http://localhost:3000/api";
  }
  throw new Error(
    "EXPO_PUBLIC_API_URL must be set for production builds. " +
      "Add it to .env.production before running expo export.",
  );
}

const API_URL = resolveApiUrl();

/**
 * Where the tokens live.
 *
 * On the web the refresh token is no longer kept here at all — it travels in an
 * httpOnly cookie that the browser attaches to /api/auth by itself and that no
 * script can read. The access token stays in a plain variable rather than
 * localStorage: it lasts fifteen minutes and dies with the tab, so a cross-site
 * script has a small window instead of a month-long key to the account.
 *
 * The price is that a page reload starts with no token at all, so the app has
 * to exchange the cookie for a fresh one before it knows who you are — see the
 * silent restore in lib/auth.tsx.
 *
 * On a device none of this applies: expo-secure-store puts both tokens in the
 * Keychain/Keystore, which is stronger than any cookie, so that path is
 * untouched.
 */
const USE_COOKIE_AUTH = Platform.OS === "web";

/** Web clients declare cookie mode; the server never has to guess. */
const AUTH_MODE_HEADER = "X-Auth-Mode";

let memoryAccessToken: string | null = null;

async function getAccessToken(): Promise<string | null> {
  return USE_COOKIE_AUTH ? memoryAccessToken : storage.getItem(TOKEN_KEY);
}

async function setAccessToken(token: string): Promise<void> {
  if (USE_COOKIE_AUTH) {
    memoryAccessToken = token;
    return;
  }
  await storage.setItem(TOKEN_KEY, token);
}

export const TOKEN_KEY = "mycongregation.token";
export const REFRESH_TOKEN_KEY = "mycongregation.refresh_token";

/**
 * Decode JWT payload (no signature verification) to check if the token is
 * about to expire. Returns true if exp is within the buffer or if the token
 * is malformed (treat as expired so caller refreshes).
 */
function isTokenExpiringSoon(token: string, bufferSec = 180): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    if (typeof payload.exp !== "number") return false;
    return Date.now() >= payload.exp * 1000 - bufferSec * 1000;
  } catch {
    return true;
  }
}

export const api = axios.create({
  baseURL: API_URL,
  timeout: 60_000,
  // Without this the browser would not attach the refresh cookie. It is
  // scoped to /api/auth, so it rides along with nothing else.
  withCredentials: USE_COOKIE_AUTH,
});

/**
 * Who we are, said outright instead of left to be guessed.
 *
 * A React Native app signs its requests `okhttp/4.x` and mentions no platform
 * at all — which is why «Управление пользователями» showed «Неизвестно ·
 * приложение» for every phone in the congregation. The server could not have
 * done better with what it was given; the fact was never in the string.
 *
 * The app version is the useful half: an administrator can see who is still on
 * an old build and needs help updating, rather than asking each brother.
 *
 * Nothing here identifies a device — no model, no serial, no advertising id.
 * A platform, its version, and our own build number.
 */
export function clientDescription(): string | null {
  // Nothing on the web, and that is the right answer rather than a gap.
  //
  // A browser has no platform of its own to state, «version of the system» is
  // «0.0.0» there, and «version of the app» means nothing when there is
  // nothing installed — which is how a row came to read «Неизвестно 0.0.0 ·
  // браузер 1.1.0». The user-agent, meanwhile, describes a browser honestly:
  // Windows, iPhone, Mac. So the web says nothing and lets the server read the
  // agent, which is the one client that string was always good for.
  //
  // One thing the agent cannot say, and so the site does: that it was opened
  // from its own icon — «На экран „Домой“» on an iPhone. To the phone that is
  // a separate browser with a separate sign-in, and «Где вы вошли» has to be
  // able to tell the two apart (lib/this-place.ts).
  if (Platform.OS === "web") return openedFromIcon() ? "kind=homescreen" : null;

  const platform = Platform.OS === "android" ? "android" : "ios";

  // Read at CALL time, not when this module loads. Computed once at load, the
  // description came out with «platform=android» and empty os and app — the
  // platform is known from the first instant, the build's own details are not
  // necessarily so. A function costs nothing per request and removes the
  // question of what is ready when.
  const os = Platform.Version == null ? "" : String(Platform.Version);
  const version =
    Constants.expoConfig?.version ??
    // Older shapes of the same fact, for builds where expoConfig is not the
    // one carrying it.
    (Constants as { manifest?: { version?: string } }).manifest?.version ??
    (Constants as { expoVersion?: string }).expoVersion ??
    "";

  return [
    `platform=${platform}`,
    "kind=app",
    `os=${os}`,
    `app=${version}`,
  ].join("; ");
}

api.interceptors.request.use(async (config) => {
  // Sent on every request, so a session started before this existed starts
  // describing itself the moment the app is opened again.
  const described = clientDescription();
  if (described) config.headers.set("X-Client", described);
  if (USE_COOKIE_AUTH && config.url?.includes("/auth/")) {
    config.headers.set(AUTH_MODE_HEADER, "cookie");
  }
  let token = await getAccessToken();

  // Proactive refresh: if AT is close to expiry, refresh BEFORE sending the
  // request. This avoids the 401-then-refresh-then-retry round-trip that
  // causes brief UI flashes. Excludes /auth/* endpoints to avoid recursion.
  const isAuthEndpoint =
    config.url?.includes("/auth/refresh") ||
    config.url?.includes("/auth/login") ||
    config.url?.includes("/auth/bootstrap");

  /**
   * On the web the access token lives in MEMORY, so a page reload starts with
   * none at all — while the refresh cookie is still perfectly good. The very
   * first request therefore went out bare, earned a 401, and only then got
   * refreshed and retried. It worked; it just announced a failure in the
   * console of every reload, and taught whoever opened the console to ignore
   * red lines.
   *
   * So: no token, but a session that can be revived — revive it first.
   */
  if (!token && !isAuthEndpoint && USE_COOKIE_AUTH && mayHaveSession()) {
    if (!refreshPromise) {
      refreshPromise = performRefresh().finally(() => {
        refreshPromise = null;
      });
    }
    try {
      token = await refreshPromise;
    } catch {
      // No usable session after all — let the request go and be refused
      // properly, the way a signed-out visitor should be.
    }
  }

  if (token && !isAuthEndpoint && isTokenExpiringSoon(token)) {
    if (!refreshPromise) {
      refreshPromise = performRefresh().finally(() => {
        refreshPromise = null;
      });
    }
    try {
      token = await refreshPromise;
    } catch {
      // Keep old token; response interceptor will handle the resulting 401.
    }
  }

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// ---------- Types ----------

/**
 * `stage` is the screen on the stage (20 October 2026): a laptop at the
 * lectern that shows the meeting as it runs and nothing else — not a person,
 * no card (app/stage.tsx; the server refuses it everything else).
 */
export type UserRole = "admin" | "elder" | "ministerial_servant" | "publisher" | "stage";

export interface AuthUser {
  id: string;
  /** Where letters go, or null — an account need not have an address. */
  email: string | null;
  /**
   * What this person types to sign in. Shown to them, because until now the
   * app had no way of telling anybody their own name — and on the day they
   * sign out or change phone, it is the one thing they need.
   */
  loginName: string | null;
  /** A stage screen's own name (role `stage`); null for a person. */
  displayLabel?: string | null;
  role: UserRole;
  congregationId: string;
  canViewPrivateData: boolean;
  /**
   * Whether this account may reach the platform-level backups. Sent as a
   * capability rather than as the underlying owner flag, which is deliberately
   * invisible: the interface only needs to know whether to offer the screen.
   * Absent on older responses, and absent means no.
   */
  canManageBackups?: boolean;
  /**
   * Whether this account reads the failures met in the app — those of every
   * congregation, so whoever runs the platform only (15 November 2026).
   * Absent means no.
   */
  canSeeCrashes?: boolean;
  /**
   * The language the account is kept in — the one its letters are written in.
   * Taken by a device where nobody has chosen a language (lib/i18n.ts
   * adoptLanguage). Absent on answers from an older server.
   */
  uiLanguage?: string;
}

export interface LoginResponse {
  accessToken: string;
  /** Absent in cookie mode — the server put it in an httpOnly cookie instead. */
  refreshToken?: string;
  user: AuthUser;
  /** The first time this account has ever got in — see lib/welcome.ts. */
  firstSignIn?: boolean;
}

/** One place the account is signed in right now — see lib/this-place.ts. */
export interface SignedInPlace {
  platform: string | null;
  kind: string | null;
  os: string | null;
  appVersion: string | null;
  since: string;
  lastActiveAt: string;
  /** The one this request came from. */
  current: boolean;
  /**
   * Which sign-in this is, to end it from here — «Выйти там» (3 December
   * 2026). Absent from an older server.
   */
  id?: string;
}

/** Why a card needs no sign-in — a word from a list, never free text (R-25). */
export type NotNeededReason = "no_device" | "child" | "declined";

/** A card with no sign-in, as the users screen lists it (R-25). */
export interface WithoutLoginRow {
  publisherId: string;
  displayName: string;
  appointment: string;
  groupName: string | null;
  /** Monday of the nearest week with a published part of his, or null. */
  nextPartWeek: string | null;
  notNeeded: { reason: NotNeededReason; until: string; expired: boolean } | null;
}

export interface WithoutLoginReport {
  /** Without a sign-in, the marked ones left out — the screen's number. */
  count: number;
  /** Marked «Вход не нужен», still within their year. */
  notNeeded: number;
  rows: WithoutLoginRow[];
}

/** A code for signing in on another device, as the device showing it sees it. */
export interface SignInCodeMade {
  id: string;
  /** «K7QM-3XPD». Only in this answer: the server keeps a hash. */
  code: string;
  expiresAt: string;
}

export interface SignInCodeStatus {
  id: string;
  state: "waiting" | "used" | "expired" | "cancelled";
  expiresAt: string;
  usedAt: string | null;
  usedPlatform: string | null;
  usedKind: string | null;
  /** The sign-in the code made, while it can still be ended. */
  sessionId: string | null;
}

/**
 * Admin-side projection of a User account (Phase 1 RBAC).
 * Excludes sensitive fields (passwordHash) and soft-delete metadata.
 * Returned from the admin /users endpoints.
 */
export interface PublicUser {
  id: string;
  /** Where letters go, or null — most of this congregation has no address. */
  email: string | null;
  /** What this person types to sign in. */
  loginName: string | null;
  /** A stage screen's own name (role `stage`); null for a person. */
  displayLabel?: string | null;
  role: UserRole;
  isActive: boolean;
  uiLanguage: string;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  online: boolean;
  createdAt: string;
  updatedAt: string;
  appointment: PublisherAppointment | null;
  /** Of the linked card, or null when the account has none. */
  gender: Gender | null;
  /**
   * The publisher card this account speaks for, or null.
   *
   * Null means the person can sign in and then find every personal screen
   * closed — report, assignments, group all hang off the card.
   */
  publisherId: string | null;
  /**
   * Whether a password has ever been set.
   *
   * An account can be created and invited, and the invitation link is what
   * sets the password. Until then the person is told «Invalid credentials» —
   * the same words as a wrong password — and nobody could tell the two apart.
   */
  hasPassword: boolean;
  /**
   * When the outstanding invitation code stops working, or null when there is
   * none.
   *
   * «Пароль не задан» alone could not say whether the person is waiting on a
   * code that still works or on one that died three weeks ago — and five
   * people were in the second state with nothing on screen to show it.
   */
  inviteExpiresAt: string | null;
  /** The name on the account's card — whose it is. Absent from an older server. */
  publisherName?: string | null;
  /** A regular, special or missionary pioneer — the users list only (R-25). */
  pioneer?: boolean;
  /**
   * The last refusal, when it came after the last time the person got in —
   * see lib/access-help.ts. Absent from an older server.
   */
  lastFailedLoginAt?: string | null;
  lastFailedLoginReason?: string | null;
  /**
   * What this person last signed in from — platform, app or browser, when.
   *
   * The question it answers is «кто ещё не поставил приложение»: on a browser
   * no push notification reaches him. Null until he signs in again — older
   * sessions never recorded it.
   */
  lastClient: {
    platform: "android" | "ios" | "windows" | "mac" | "other";
    kind: "app" | "browser";
    /** OS version as the client stated it; null when it did not say. */
    os: string | null;
    /** Which build of ours; null in a browser. */
    appVersion: string | null;
    /** Whether that build is behind the one being handed out. */
    outdated: boolean | null;
    at: string | null;
  } | null;
}

export interface CreateUserInput {
  email?: string;
  password: string;
  role: UserRole;
  uiLanguage?: string;
  /** A stage screen (role `stage`): its name, what it signs in with, its menu digits. */
  displayLabel?: string;
  loginName?: string;
  stagePin?: string;
}

export type Gender = "brother" | "sister";
export type PublisherAppointment =
  | "elder"
  | "ministerial_servant"
  | "publisher"
  | "unbaptized_publisher"
  | "student"
  | "none";
export type SpiritualStatus = "other_sheep" | "anointed" | "unknown";
export type PioneerType = "none" | "regular" | "special" | "missionary";
export type RemovalReason = "moved" | "disfellowshipped" | "died" | "other";

export type Capabilities = Record<string, boolean>;

export interface Publisher {
  id: string;
  congregationId: string;
  userId: string | null;
  serviceGroupId: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string;
  displayName: string;
  gender: Gender;
  birthDate: string | null;
  mobilePhone: string | null;
  email: string | null;
  address: string | null;
  /** Asked not to be on the territory servant's map (R-75); absent where contacts are not shown. */
  homeOffMap?: boolean;
  isActive: boolean;
  /** Computed status — present only for admins/elders (pastoral information). */
  status?: PublisherStatus;

  // Circumstances the annual report asks about — pastoral, so the server
  // omits them entirely for anyone who is not an admin or an elder.
  isDeaf?: boolean;
  isBlind?: boolean;
  isImprisoned?: boolean;
  appointment: PublisherAppointment;
  baptismDate: string | null;
  spiritualStatus: SpiritualStatus;
  ministryStartDate: string | null;
  /** In our congregation since — first day of the month; null: long here. */
  memberSince?: string | null;
  pioneerType: PioneerType;
  /**
   * Whether a permanent pioneer's service has actually begun. Sent instead of
   * pioneerSince (which is private) to callers who may not see personal dates,
   * so a pioneer type starting next month is not read as "already serving".
   */
  pioneerActive?: boolean;
  pioneerSince: string | null;
  /**
   * A special pioneer's or missionary's monthly hours when not the usual
   * 100: 90, or null. Private — elders and admins only.
   */
  pioneerMonthGoal?: number | null;
  notes: string | null;
  capabilities: Capabilities;
  /**
   * The public talks this brother gives, by outline number — kept by the talk
   * coordinator (ourSpeakersApi.setTalks). Old servers may leave it out.
   */
  publicTalkNumbers?: number[];
  removalReason: RemovalReason | null;
  removedAt: string | null;
  removedNote: string | null;
  restoredAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  lastEditedByName?: string | null;
  /** Whether the publisher serves as an auxiliary pioneer this month (card badge). */
  isAuxiliaryPioneerNow?: boolean;
  /** Yearly contact check: when confirmed, and by whom (self or secretary). */
  contactsConfirmedAt?: string | null;
  contactsConfirmedByUserId?: string | null;
  contactsConfirmedByName?: string | null;
}

export interface CreatePublisherInput {
  firstName: string;
  middleName?: string;
  lastName: string;
  gender: Gender;
  birthDate?: string;
  mobilePhone?: string;
  email?: string;
  address?: string;
  homeOffMap?: boolean;
  serviceGroupId?: string | null;
  userId?: string;
  isActive?: boolean;
  appointment?: PublisherAppointment;
  baptismDate?: string;
  spiritualStatus?: SpiritualStatus;
  ministryStartDate?: string;
  /**
   * In our congregation since (1 November 2026): a day of the month he came;
   * null — long in the congregation; left out on a new card — this month.
   */
  memberSince?: string | null;
  pioneerType?: PioneerType;
  pioneerSince?: string;
  /** 100 (the usual) or 90 — special pioneers and missionaries only. */
  pioneerMonthGoal?: number | null;
  /**
   * Editing only: when the card stops being a pioneer's, his last month,
   * YYYY-MM (30 October 2026). Left out, the server takes this month.
   */
  pioneerEndMonth?: string;
  notes?: string;
  // Circumstances the annual congregation report asks about. The server
  // sends these only to admins and elders.
  isDeaf?: boolean;
  isBlind?: boolean;
  isImprisoned?: boolean;
  capabilities?: Capabilities;
}
export type UpdatePublisherInput = Partial<CreatePublisherInput>;

export interface ServiceGroup {
  id: string;
  congregationId: string;
  name: string;
  overseerPublisherId: string | null;
  assistantPublisherId: string | null;
  /** Resolved by the server, independent of group membership. */
  overseer?: Publisher | null;
  assistant?: Publisher | null;
  meetingLocation: string | null;
  notes: string | null;
  /**
   * Твоя ли это группа.
   *
   * Считает сервер: своя группа известна ему по карточке возвещателя,
   * привязанной ко входу. Приложение без этого признака не отличало свою от
   * чужой — и обычный возвещатель тыкался в чужую, получая отказ без
   * объяснения.
   */
  mine?: boolean;
  /** How many people the group has, as this reader would be shown it (28 October 2026). */
  memberCount?: number;
  /** Pioneers already serving — sent only to readers with private access. */
  pioneerCount?: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}
export interface CreateServiceGroupInput {
  name: string;
  overseerPublisherId?: string | null;
  assistantPublisherId?: string | null;
  meetingLocation?: string;
  notes?: string;
}
export type UpdateServiceGroupInput = Partial<CreateServiceGroupInput>;

// ---------- Assignment types ----------

export type EventType =
  | "midweek"
  | "weekend"
  /** The Memorial — a meeting like the other two, and treated as one. */
  | "memorial"
  /** A branch visit's special meeting (R-12) — a meeting of its own kind too. */
  | "special"
  | "cleaning"
  | "av_duty"
  | "public_witnessing";

export type AssignmentStatus = "draft" | "published" | "cancelled";

export interface Assignment {
  id: string;
  congregationId: string;
  weekStartDate: string;
  eventType: EventType;
  partKey: string;
  partOrder: number;
  partTitle: string | null;
  /**
   * A student part's lesson for the counsel and its setting, as the workbook
   * gives them (23 November 2026; server assignments.lesson / .setting).
   * Absent from a server before that day.
   */
  /**
   * The part's whole text from the workbook (23 November 2026): the title
   * keeps its beginning, cut at a word. Absent from a server before that day.
   */
  partText?: string | null;
  importedTitle?: string | null;
  lesson?: string | null;
  setting?: 'house' | 'informal' | 'public' | null;
  partDurationMin: number | null;
  publisherId: string | null;
  assistantPublisherId: string | null;
  status: AssignmentStatus;
  notes: string | null;
  changedSincePublish: boolean;
  publicTalkId: string | null;
  /**
   * Специальная речь: темы нет в каталоге, она в `partTitle`. Ставится из
   * журнала речей и снимается выбором речи из каталога.
   */
  specialTalk?: boolean;
  speakerName: string | null;
  speakerCongregation: string | null;
  /** The guest's directory card (weekend public talk). */
  visitingSpeakerId?: string | null;
  /**
   * The weekend talk's own entry in the journal «К нам», which owns who
   * speaks (23 October 2026). The line shows that entry.
   */
  talkExchangeId?: string | null;
  /**
   * On the weekend's closing prayer (R-87): the guest speaker stays for it,
   * or leaves; and which guest that was said of (lib/closing-prayer.ts).
   * Absent from a server before 30 December 2026.
   */
  speakerStays?: boolean | null;
  speakerStaysFor?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  ruleWarnings?: {
    code: string;
    publisherName: string;
    partKey?: string;
    capability?: string;
  }[];
}

export interface CreateAssignmentInput {
  weekStartDate: string;
  eventType: EventType;
  partKey: string;
  partOrder?: number;
  partTitle?: string;
  partDurationMin?: number;
  publisherId?: string | null;
  assistantPublisherId?: string | null;
  status?: AssignmentStatus;
  notes?: string;
  publicTalkId?: string | null;
  speakerName?: string | null;
  speakerCongregation?: string | null;
  /** A guest picked from the directory by his card (weekend public talk). */
  visitingSpeakerId?: string | null;
  /**
   * A correction of a programme that is already the record (a week after
   * its meeting) — honoured only for an administrator or the coordinator of
   * the body of elders (13 October 2026).
   */
  retroactive?: boolean;
}
export type UpdateAssignmentInput = Partial<CreateAssignmentInput>;

/** How one meeting's programme stands (server: AssignmentsController.locks). */
export interface ProgrammeLock {
  /** The meeting's own day (the week's Sunday when it had none). */
  meetingDate: string;
  /** The last day its programme may still change, inclusive. */
  editableUntil: string;
  /** The meeting has taken place. */
  held: boolean;
  /** Past `editableUntil`: the record. */
  frozen: boolean;
}

export interface ProgrammeLocks {
  weekStartDate: string;
  meetings: Record<"midweek" | "weekend" | "memorial", ProgrammeLock>;
  /** This reader may correct a frozen programme after the fact. */
  mayFixAfterwards: boolean;
}

// ---------- Schedule import types ----------

export interface WeekImportSummary {
  weekStartDate: string;
  weekEndDate: string;
  biblePassage: string;
  created: number;
  updated: number;
  skipped: number;
  /** The congregation holds no such meeting that week; nothing was applied. */
  notHeld?: boolean;
  /** The week's programme is already the record; nothing was applied. */
  frozen?: boolean;
}

/**
 * What the server has to tell whoever loaded the file — as data, so the
 * sentence is built here, in the reader's language. Its own finished
 * sentences (`warnings`) are English and stay only for a server that does
 * not send these yet.
 */
export type ImportNotice =
  | {
      code: 'meeting_not_held';
      weekStartDate: string;
      meeting: 'midweek' | 'weekend';
      parts: number;
    }
  | {
      /** Its meeting was held more than a week ago: the programme is the record. */
      code: 'week_frozen';
      weekStartDate: string;
      meeting: 'midweek' | 'weekend';
      parts: number;
      editableUntil: string;
    }
  | { code: 'unclassified_part'; weekStartDate: string; title: string | null }
  /** Titles a person had changed, left as they were (24 October 2026). */
  | { code: 'kept_by_hand'; weekStartDate: string; parts: number }
  /** Empty numbered parts the workbook does not have, removed. */
  | { code: 'empty_parts_removed'; weekStartDate: string; parts: number };

export interface ImportResult {
  epubFile: string;
  year: number;
  weeksImported: number;
  partsCreated: number;
  partsUpdated: number;
  partsSkipped: number;
  /** Of the skipped, assigned parts that took their lesson or setting (23.11.2026). */
  lessonsSet?: number;
  unclassifiedParts: number;
  weeks: WeekImportSummary[];
  errors: string[];
  warnings: string[];
  /** Absent from a server older than 5 October 2026. */
  notices?: ImportNotice[];
}

// ---------- Public talks types ----------

export interface PublicTalk {
  /**
   * The date from which this talk is no longer to be given, or null while it
   * is still in use. A talk retired by hand before this existed has none.
   */
  retiredFrom?: string | null;
  /** The last day of a temporary restriction, or null when it is for good. */
  retiredUntil?: string | null;
  /** The announcement or letter this came from. */
  retiredReason?: string | null;
  id: string;
  number: number;
  title: string;
  isActive: boolean;
  /** Last time this talk was given in the current congregation. */
  lastGivenAt: string | null;
  /** Speaker name (publisher full name or invited speaker name). */
  lastGivenBy: string | null;
  /** Nearest upcoming (current/future week) scheduled delivery, if any. */
  nextGivenAt: string | null;
  /** Speaker for the upcoming delivery (publisher or invited speaker name). */
  nextGivenBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePublicTalkInput {
  number: number;
  title: string;
  isActive?: boolean;
}
export type UpdatePublicTalkInput = Partial<CreatePublicTalkInput>;

// ---------- Songs types ----------

export interface Song {
  id: string;
  number: number;
  title: string;
  isActive: boolean;
  /** The recording's length in seconds (R-77); null — counted by the median. */
  durationSec?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSongInput {
  number: number;
  title: string;
  isActive?: boolean;
}
export type UpdateSongInput = Partial<CreateSongInput>;

/** What a catalogue import changed. */
export interface TalkImportResult extends BulkImportResult {
  added: Array<{ number: number; title: string }>;
  renamed: Array<{ number: number; from: string; to: string }>;
  /** Active talks the pasted list never mentions — nothing is retired for you. */
  missing: Array<{ number: number; title: string }>;
  invalidLines: string[];
}

/** One week where a talk is still planned after it stops being given. */
export interface ScheduledUse {
  publicTalkId: string;
  weekStartDate: string;
  /** The day the talk is actually given — the Sunday, not the week's Monday. */
  meetingDate: string;
  speakerName: string | null;
  speakerCongregation: string | null;
  /** The weekend programme, a speaker coming to us, or one of ours going out. */
  source: "programme" | "incoming" | "outgoing";
}

/**
 * A talk no longer given that is still promised on its day (28 September) —
 * the programme, a speaker coming to us, or one of ours travelling with it.
 */
export interface RestrictedUse extends ScheduledUse {
  talkNumber: number;
  talkTitle: string;
  restriction:
    | { state: "withdrawn"; from: string }
    | { state: "paused"; from: string; until: string }
    | { state: "removed" };
  publisherName: string | null;
  hostCongregationName: string | null;
}

/** What retiring a list of numbers would mean, before it is done. */
export interface RetirementPreview {
  talks: Array<{
    number: number;
    title: string;
    alreadyRetired: boolean;
    scheduled: ScheduledUse[];
  }>;
  /** Numbers the catalogue has never heard of — a typo, or a stale catalogue. */
  unknownNumbers: number[];
  scheduled: ScheduledUse[];
}

/** One decision about the catalogue: an import, a retirement, or a lifting. */
export interface CatalogueEvent {
  at: string;
  actorName: string | null;
  kind: "import" | "retire" | "lift";
  numbers: number[];
  count: number;
  /** An import only: of the talks loaded, how many were new or changed. */
  created?: number;
  updated?: number;
  from: string | null;
  until: string | null;
  reason: string | null;
}

/** Who ran the last import of a catalogue, and when. */
export interface LastImport {
  at: string;
  actorName: string | null;
  detail: Record<string, unknown> | null;
}

export interface BulkImportResult {
  parsed: number;
  created: number;
  updated: number;
  unchanged: number;
  invalid: number;
  examples: Array<{ number: number; title: string }>;
  /** The numbers that were not there before. */
  addedNumbers: number[];
  /** Both wordings, so a rename can be checked rather than trusted. */
  renamed: Array<{ number: number; from: string; to: string }>;
  /**
   * Songs the congregation has that the pasted list never mentions — an import
   * never removes anything, so a songbook that dropped a song used to leave it
   * standing and say nothing.
   */
  missingNumbers: number[];
  /** The lines that could not be read, not merely how many. */
  invalidLines: string[];
}

// ---------- Service report types ----------

export interface ServiceReport {
  id: string;
  congregationId: string;
  publisherId: string;
  reportMonth: string; // ISO date, always YYYY-MM-01
  servedThisMonth: boolean | null;
  hoursReported: number | null;
  bibleStudies: number;
  notes: string | null;
  submittedAt: string;
  submittedById: string | null;
  submittedByName?: string | null;
  submittedOnBehalfOf: boolean;
  lastEditedAt: string | null;
  lastEditedById: string | null;
  lastEditedByName: string | null;
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface SubmitServiceReportInput {
  reportMonth: string; // YYYY-MM or YYYY-MM-DD
  /**
   * Optional: when an admin/elder submits on behalf of another publisher.
   * Omit (or set to caller's own publisher id) for self-submission.
   */
  publisherId?: string;
  servedThisMonth?: boolean;
  hoursReported?: number;
  bibleStudies?: number;
  notes?: string;
  /**
   * «В этом месяце он был подсобным пионером» — set only while filling a paper
   * S-21 card into the app.
   *
   * The server refuses hours for a month with no auxiliary service behind it,
   * and the month a paper card tells you about is exactly the one the app has
   * never heard of. Sending the two apart would let the connection break
   * between them and leave a month of pioneer service with no report in it, so
   * the mark travels with the hours and the server writes both or neither.
   */
  auxiliaryPioneerThisMonth?: boolean;
}

export interface UpdateServiceReportInput {
  servedThisMonth?: boolean;
  hoursReported?: number;
  bibleStudies?: number;
  notes?: string;
}

export interface AuditLogEntry {
  id: string;
  action: "UPDATE" | "CREATE" | "DELETE";
  actorUserId: string;
  actorName: string | null;
  changedFields: string[];
  before: Record<string, any> | null;
  after: Record<string, any> | null;
  createdAt: string;
}

/**
 * A report that was TAKEN BACK, and who took it.
 *
 * A softly removed row drops out of an ordinary query without a word, so a
 * corrected mistake read exactly like «не сдавал» — different facts. The
 * mistake is shown where it was made, with a way to put it back.
 */
export interface RemovedReportMark {
  id: string;
  removedAt: string;
  removedByName: string | null;
}

export interface PublisherHistoryEntry {
  reportMonth: string;
  report:
    | (ServiceReport & { canEdit: boolean; lastEditedByName: string | null })
    | null;
  removedReport: RemovedReportMark | null;
  /**
   * Which form THIS month wants: hours, or «did he share».
   *
   * Answered per month by the server, because today's card is the wrong place
   * to ask — a sister who became a regular pioneer in March needs the plain
   * question for February and hours for March.
   */
  wantsHours: boolean;
}

export interface PublisherHistoryResponse {
  publisher: {
    id: string;
    displayName: string;
    /** Elders and admins only (31 October 2026); absent for anyone else. */
    status?: PublisherStatus | null;
    statusManuallyOverridden?: boolean;
    isPioneer: boolean;
    pioneerType: PioneerType;
    pioneerSince: string | null;
    /** May the reader file a report for this person. */
    canManage: boolean;
  };
  /** The month this person's history begins at; earlier months read as blank. */
  startsFrom: string | null;
  /**
   * May THIS reader mark a month as auxiliary-pioneer service while filling.
   *
   * Filling a card is open to a group overseer as well; appointing auxiliary
   * pioneers is not. He sees the mark greyed instead of meeting a refusal at
   * the end of a column of typing.
   */
  canMarkAuxiliary: boolean;
  timeline: PublisherHistoryEntry[];
  /** His service year as a regular pioneer; `elders` only for elders. */
  pioneerYear?: PioneerYearCard | null;
}

export interface GroupReportsResponse {
  reportMonth: string;
  scopeLabel: string;
  closed: boolean;
  myGroupId: string | null;
  publishers: GroupReportRow[];
}

export interface GroupReportRow {
  publisherId: string;
  displayName: string;
  groupId: string | null;
  groupName: string | null;
  isPioneer: boolean;
  consecutiveMissing: number;
  report: ServiceReport | null;
  removedReport: RemovedReportMark | null;
  canManage: boolean;
}

/**
 * 'auxiliary' is not a PioneerType: auxiliary pioneering is a period a
 * publisher serves, not a property of the publisher, so the server works it
 * out per month. The field keeps its old name for compatibility.
 */
export type ServiceSummaryCategoryKey = "auxiliary" | PioneerType;

export interface ServiceReportSummaryCategory {
  pioneerType: ServiceSummaryCategoryKey;
  count: number;
  hours: number | null;
  bibleStudies: number;
  /**
   * A block of the S-1 form. Special pioneers and missionaries are not: they
   * report to the branch themselves (instruction, point 14). Absent from a
   * server older than 30 October 2026 — see onS1Form.
   */
  onForm?: boolean;
}

/** Is this line a block of the S-1 form? */
export function onS1Form(c: ServiceReportSummaryCategory): boolean {
  return c.onForm ?? (c.pioneerType !== "special" && c.pioneerType !== "missionary");
}

/** A late report of an earlier month, counted on this month's sheet. */
export interface CarriedInReport {
  publisherId: string;
  name: string;
  /** The month the report is for, YYYY-MM-01. */
  reportMonth: string;
  category: ServiceSummaryCategoryKey;
}

/** A report of this month handed in after the month was sent. */
export interface LateOutReport {
  publisherId: string;
  name: string;
  filedAt: string;
  /**
   * The month whose sheet takes it, YYYY-MM-01 — null when it went into no
   * sheet (handed in before late reports were carried over).
   */
  carriedTo: string | null;
  /** True when that month is already sent with it. */
  carriedKept: boolean;
}

export interface S21MonthRow {
  reportMonth: string;
  servedThisMonth: boolean | null;
  hoursReported: number | null;
  bibleStudies: number;
  notes: string | null;
  wasAuxiliaryPioneer: boolean;
}

export interface S21DataResponse {
  serviceYear: number;
  publisher: {
    id: string;
    firstName: string;
    lastName: string;
    displayName: string;
    gender: Gender;
    birthDate: string | null;
    baptismDate: string | null;
    spiritualStatus: SpiritualStatus;
    appointment: PublisherAppointment;
    pioneerType: PioneerType;
  };
  months: S21MonthRow[];
  /** What the months' «Примечания» carry besides the reports' notes. */
  remarks?: S21Remark[];
  /** Point 9: the decision that frees THIS year of the norm. */
  noQuota?: string | null;
}

export interface S21Remark {
  /** YYYY-MM */
  month: string;
  kind: 'pioneerFrom' | 'pioneerUntil' | 'noQuota' | 'noQuotaEnded';
  pioneerType: PioneerType;
  date?: string;
}

/** Where the collection of the month's reports stands — the home card. */
export interface ReportCollection {
  reportMonth: string;
  scope: "congregation" | "group";
  expected: number;
  received: number;
  deadline: string;
  pastDeadline: boolean;
  closed: boolean;
}

export interface ServiceReportSummary {
  reportMonth: string;
  categories: ServiceReportSummaryCategory[];
  totalActivePublishers: number;
  totalInactivePublishers: number;
  /**
   * Members the records cannot answer for at the end of the month — nothing
   * entered, or silent while the six months asked about reach back before
   * the records. Named, not counted. Absent on an older server.
   */
  inactiveUnknown?: { id: string; name: string }[];
  /** Late reports of earlier months this month's sheet takes in. */
  carriedIn?: CarriedInReport[];
  /** This month's reports handed in after it was sent, and where they go. */
  lateOut?: LateOutReport[];
  averages: {
    pioneerHours: number;
    bibleStudies: number;
    submittedPct: number;
    activePct: number;
  };
  closed: boolean;
  /**
   * What went to the branch for this month, when it did: the figures above
   * are then the ones kept at closing, not worked out afresh. Absent on an
   * older server; null when the month was never kept.
   */
  sent?: SentMeta | null;
  /** The lines where what was sent and what the reports say now differ. */
  drift?: MonthlyDrift[];
  /**
   * What was entered after the month was kept, by whom it concerns.
   * `notCounted`: a report of this month handed in late as «did not share».
   */
  late?: (LateFact & { name: string; notCounted?: boolean })[];
}

/** One month on the three totals cards (S-21), as it went to the branch. */
export interface S21TotalsMonth {
  /** YYYY-MM. */
  month: string;
  /**
   * closed — closed but never kept (sheets began 1 October 2026): figures are
   * the reports as they are now.
   */
  state:
    | "sent"
    | "frozen"
    | "collecting"
    | "closed"
    | "open"
    | "none"
    | "future";
  /** Card 1: regular, special pioneers and missionaries in the field. */
  pioneers: {
    count: number;
    hours: number;
    studies: number;
    /** Of the count: special pioneers and missionaries. */
    directToBranch: number;
  };
  /** Card 2: auxiliary pioneers. */
  auxiliary: { count: number; hours: number; studies: number };
  /** Card 3: all other publishers. */
  publishers: { count: number; studies: number };
  /** Late reports of earlier months counted in this month, per card. */
  late: { pioneers: number; auxiliary: number; publishers: number };
}

export interface S21Totals {
  /** Named by its end: 2027 is September 2026–August 2027. */
  serviceYear: number;
  /** The month whose reports are being handed in now, YYYY-MM. */
  collecting: string;
  months: S21TotalsMonth[];
}

/** Who kept a sheet as sent, and when. */
export interface SentMeta {
  /** false — nobody saved it; the app froze its own figures. */
  confirmed: boolean;
  sentOn: string | null;
  savedByName: string | null;
  savedAt: string;
  updatedAt: string;
}

/** Something entered after a sheet was sent that bears on it. */
export interface LateFact {
  publisherId: string;
  kind:
    | "report_filed"
    | "report_changed"
    | "report_withdrawn"
    | "report_restored"
    | "departure_entered"
    | "card_created";
  /** When it was entered. */
  at: string;
  reportMonth?: string;
  /** For a departure: the day the person left. */
  day?: string;
}

export interface MonthlyDrift {
  /** publishers, publishersStudies, auxiliary, auxiliaryHours, …, active, inactive */
  key: string;
  sent: number | null;
  now: number | null;
  people: { id: string; name: string; change: "added" | "removed" }[];
}

export interface ClosureStatus {
  reportMonth: string;
  closed: boolean;
  closedAt: string | null;
  canManage: boolean;
}

export interface Paginated<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

// ---------- Helpers ----------

function cleanPayload<T extends Record<string, any>>(input: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(input).filter(([_, v]) => v !== "" && v !== undefined),
  ) as Partial<T>;
}

// ---------- Endpoints ----------

export const authApi = {
  /**
   * Sign in with a login name OR an address — the field on screen takes both,
   * and the server tells them apart by the @.
   *
   * `email` is sent alongside for one release only: a server that has not yet
   * learned the new field still reads it, so nobody is locked out during the
   * hour between the two deploys.
   */
  async login(login: string, password: string): Promise<LoginResponse> {
    const { data } = await api.post<LoginResponse>("/auth/login", {
      login,
      email: login,
      password,
    });
    return data;
  },

  /**
   * Ends this device's session on the server. Best effort: if the call fails
   * we still clear the tokens locally, because the person asked to sign out.
   */
  async logout(refreshToken?: string): Promise<void> {
    try {
      await axios.post(
        `${API_URL}/auth/logout`,
        refreshToken ? { refreshToken } : {},
        {
          timeout: 10_000,
          // In cookie mode the browser carries the token and the server
          // clears the cookie in its reply — so this call matters more here
          // than it did before: without it the cookie would outlive the
          // sign-out.
          withCredentials: USE_COOKIE_AUTH,
          headers: USE_COOKIE_AUTH
            ? { [AUTH_MODE_HEADER]: "cookie" }
            : undefined,
        },
      );
    } catch {
      // Offline or already expired — nothing more we can do from here.
    }
  },
  async me(): Promise<AuthUser> {
    const { data } = await api.get<AuthUser>("/auth/me");
    return data;
  },
  /** The stage screen's menu opens with its digits — checked by the server. */
  async stageUnlock(pin: string): Promise<void> {
    await api.post("/auth/stage/unlock", { pin });
  },
  /**
   * Self-service password change (Phase 1 follow-up — all roles).
   * Server returns 400 BadRequest if currentPassword is incorrect (NOT 401,
   * so the response interceptor will not trigger a refresh/logout cycle).
   */
  async changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    await api.patch("/auth/me/password", { currentPassword, newPassword });
  },
  /** Public: always resolves OK regardless of whether the email exists. */
  /** Takes a login name or an address — a person may remember either. */
  async forgotPassword(login: string): Promise<void> {
    await api.post("/auth/forgot-password", { login, email: login });
  },
  /** Public: sets a new password using a token from the reset email. */
  /**
   * Set a password from a link — and come back signed in.
   *
   * The server hands over a session here because it already knows who this
   * is: the link came from the person's own mailbox and the password is the
   * one he just chose. Sending him on to a sign-in form to type both again
   * was the whole first impression of the app for an invited brother.
   */
  async resetPassword(token: string, password: string): Promise<LoginResponse> {
    const { data } = await api.post<LoginResponse>("/auth/reset-password", {
      token,
      password,
    });
    return data;
  },

  /**
   * Finish an invitation from inside the app.
   *
   * Answers with a session for the same reason resetPassword does: the code
   * came out of the person's own mailbox, and the password is the one just
   * chosen. Sending him to a sign-in form to type both again is exactly the
   * step this whole path exists to remove.
   */
  /**
   * Finish an invitation with the code and nothing else.
   *
   * The address used to be required — and for the people this door was built
   * for, the ones with no address at all, that made it unusable. The code
   * identifies the account on its own.
   */
  /** The language this account's letters and notifications are written in. */
  async setUiLanguage(uiLanguage: string): Promise<void> {
    await api.patch("/auth/me", { uiLanguage });
  },

  /** Where I am signed in — «это устройство» first. */
  async sessions(): Promise<SignedInPlace[]> {
    const { data } = await api.get<SignedInPlace[]>("/auth/sessions");
    return data;
  },

  /** «Выйти там»: one of my sign-ins elsewhere, ended from here. */
  async signOutPlace(id: string): Promise<void> {
    await api.delete(`/auth/sessions/${id}`);
  },

  /**
   * «Выйти на всех других устройствах»: every sign-in but this one, at once
   * (users audit, 6 December 2026).
   */
  async signOutOthers(): Promise<{ ended: number }> {
    const { data } = await api.post<{ ended: number }>(
      "/auth/sessions/end-others",
    );
    return data;
  },

  /**
   * A code to sign in on another device: ten minutes, once. A new one ends
   * the one before it.
   */
  async makeSignInCode(): Promise<SignInCodeMade> {
    const { data } = await api.post<SignInCodeMade>("/auth/sign-in-codes");
    return data;
  },
  /** Asked every few seconds by the screen showing the code. */
  async signInCodeStatus(id: string): Promise<SignInCodeStatus> {
    const { data } = await api.get<SignInCodeStatus>(
      `/auth/sign-in-codes/${id}`,
    );
    return data;
  },
  async cancelSignInCode(id: string): Promise<void> {
    await api.delete(`/auth/sign-in-codes/${id}`);
  },
  /** Would this code let one in — without spending it. */
  async checkSignInCode(code: string): Promise<{ expiresAt: string }> {
    const { data } = await api.post<{ expiresAt: string }>(
      "/auth/code/check",
      { code },
    );
    return data;
  },
  /** Spends the code here, and signs this device in. */
  async redeemSignInCode(code: string): Promise<LoginResponse> {
    const { data } = await api.post<LoginResponse>("/auth/code/redeem", {
      code,
    });
    return data;
  },

  async redeemInvite(code: string, password: string): Promise<LoginResponse> {
    const { data } = await api.post<LoginResponse>("/auth/invite/redeem", {
      code,
      password,
    });
    return data;
  },

  /**
   * Ask for a fresh invitation code.
   *
   * Resolves the same way whether or not the address is known — the server
   * will not say, and neither should this. A fresh code also returns the five
   * attempts that were spent, which is the point for whoever needs it.
   */
  async resendInvite(login: string): Promise<void> {
    // Both fields, same value: the server tells a name from an address by the
    // @, and an older server that only understands `email` still gets one.
    await api.post("/auth/invite/resend", { login, email: login });
  },
};

/**
 * Admin user management (Phase 1 RBAC — every endpoint is admin-only on the server).
 * Mirrors UsersController in mycongregation-server.
 */
export const usersApi = {
  /**
   * A code to sign somebody in, made by an administrator: thirty minutes,
   * once, without touching the password. Journalled; the person is told.
   */
  async signInCodeFor(userId: string): Promise<SignInCodeMade> {
    const { data } = await api.post<SignInCodeMade>(
      `/users/${userId}/sign-in-code`,
    );
    return data;
  },
  /**
   * «Выйти на всех устройствах» for somebody — a lost phone (users audit,
   * 6 December 2026). The password stays; he is told.
   */
  async endAllSessions(userId: string): Promise<{ ended: number }> {
    const { data } = await api.post<{ ended: number }>(
      `/users/${userId}/sessions/end`,
    );
    return data;
  },
  /** Where this person is signed in — the places only (users audit, 6 December 2026). */
  async sessionsOf(userId: string): Promise<SignedInPlace[]> {
    const { data } = await api.get<SignedInPlace[]>(`/users/${userId}/sessions`);
    return data;
  },
  /** «Выйти там» on one device of his; the others stay (R-25). */
  async endSessionFor(userId: string, placeId: string): Promise<{ ended: number }> {
    const { data } = await api.post<{ ended: number }>(
      `/users/${userId}/sessions/${placeId}/end`,
    );
    return data;
  },
  /** Cards with no sign-in, and «Вход не нужен» (users screen, R-25). */
  async withoutLogin(): Promise<WithoutLoginReport> {
    const { data } = await api.get<WithoutLoginReport>("/users/without-login");
    return data;
  },
  async markNotNeeded(
    publisherId: string,
    reason: NotNeededReason,
  ): Promise<{ reason: NotNeededReason; until: string }> {
    const { data } = await api.put<{ reason: NotNeededReason; until: string }>(
      `/users/without-login/${publisherId}/not-needed`,
      { reason },
    );
    return data;
  },
  async clearNotNeeded(publisherId: string): Promise<void> {
    await api.delete(`/users/without-login/${publisherId}/not-needed`);
  },
  async list(): Promise<PublicUser[]> {
    const { data } = await api.get<PublicUser[]>("/users");
    return data;
  },
  async create(input: CreateUserInput): Promise<PublicUser> {
    const { data } = await api.post<PublicUser>("/users", cleanPayload(input));
    return data;
  },
  /** A stage screen's name and its menu digits. */
  async updateStage(
    id: string,
    input: { displayLabel?: string; stagePin?: string },
  ): Promise<PublicUser> {
    const { data } = await api.patch<PublicUser>(`/users/${id}/stage`, cleanPayload(input));
    return data;
  },
  async updateRole(id: string, role: UserRole): Promise<PublicUser> {
    const { data } = await api.patch<PublicUser>(`/users/${id}/role`, { role });
    return data;
  },
  async deactivate(id: string): Promise<PublicUser> {
    const { data } = await api.patch<PublicUser>(`/users/${id}/deactivate`);
    return data;
  },
  async activate(id: string): Promise<PublicUser> {
    const { data } = await api.patch<PublicUser>(`/users/${id}/activate`);
    return data;
  },
  async resetPassword(id: string, password: string): Promise<void> {
    await api.post(`/users/${id}/reset-password`, { password });
  },
  /**
   * Correct what somebody types to sign in.
   *
   * The old name stops working at once, so this belongs BEFORE the person has
   * been told what their name is — the screen says as much.
   */
  async changeLoginName(id: string, loginName: string): Promise<PublicUser> {
    const { data } = await api.patch<PublicUser>(`/users/${id}/login-name`, {
      loginName,
    });
    return data;
  },
  /**
   * Who else already signs in with this address.
   *
   * Asked by the grant-access form while the elder types, so it can say what
   * granting access here will do to somebody ELSE before it does it.
   */
  async whoElseUsesEmail(
    email: string,
  ): Promise<{ loginName: string | null; displayName: string | null }[]> {
    const { data } = await api.get<
      { loginName: string | null; displayName: string | null }[]
    >("/users/email-in-use", { params: { email } });
    return data;
  },
  /** Point an account at a publisher card, or clear the link with null. */
  async linkPublisher(
    id: string,
    publisherId: string | null,
  ): Promise<PublicUser> {
    const { data } = await api.patch<PublicUser>(`/users/${id}/publisher`, {
      publisherId,
    });
    return data;
  },
};

export type ResponsibilityType =
  | "body_coordinator"
  | "body_coordinator_assistant"
  | "life_ministry_overseer"
  | "wt_study_conductor"
  | "wt_study_conductor_backup"
  | "public_talk_coordinator"
  | "public_talk_coordinator_assistant"
  | "adviser"
  | "secretary"
  | "service_overseer"
  | "service_overseer_assistant"
  | "accounts_servant"
  | "public_witnessing"
  | "cleaning_coordinator"
  | "duties_coordinator"
  | "attendance_recorder"
  | "attendance_recorder_assistant"
  | "territory_servant"
  | "territory_servant_assistant";

export interface Responsibility {
  id: string;
  congregationId: string;
  type: ResponsibilityType;
  userId: string;
  assignedBy: string | null;
  assignedAt: string;
  /** The holder's name — his card's, or his login name if he has no card. */
  holderName: string | null;
  /** Who granted it. Null for records written before this was shown. */
  assignedByName: string | null;
}

/**
 * A responsibility as everybody is told it: which duty and who carries it.
 * «Who appointed him and when» is the administrator's record and the server
 * gives it to the administrator alone.
 */
export type PublicResponsibility = Pick<
  Responsibility,
  "type" | "userId" | "holderName"
>;

export const responsibilitiesApi = {
  async list(): Promise<PublicResponsibility[]> {
    const { data } =
      await api.get<PublicResponsibility[]>("/responsibilities");
    return data;
  },
  /** The same request as an administrator makes it: the record whole. */
  async listWithRecord(): Promise<Responsibility[]> {
    const { data } = await api.get<Responsibility[]>("/responsibilities");
    return data;
  },
  async assign(input: {
    type: ResponsibilityType;
    userId: string;
  }): Promise<Responsibility> {
    const { data } = await api.post<Responsibility>("/responsibilities", input);
    return data;
  },
  async revoke(type: ResponsibilityType, userId: string): Promise<void> {
    await api.delete(`/responsibilities/${type}/${userId}`);
  },
};

export interface MeetingSettingsVersion {
  id: string;
  congregationId: string;
  effectiveFrom: string;
  midweekDow: number;
  midweekTime: string;
  weekendDow: number;
  weekendTime: string;
  address: string;
  microphoneSlots: number;
}

export interface MeetingSettingsOverview {
  congregation: {
    id: string;
    name: string;
    timezone: string | null;
    assignmentAutomationEnabled: boolean;
  };
  versions: MeetingSettingsVersion[];
  effective: MeetingSettingsVersion | null;
}

export interface UpsertMeetingSettingsInput {
  effectiveFrom: string;
  midweekDow: number;
  midweekTime: string;
  weekendDow: number;
  weekendTime: string;
  address: string;
  microphoneSlots?: number;
  /** Seen what this does to weeks already begun, and agreed (server past-impact). */
  confirmPast?: boolean;
}

/** What saving a schedule version would change in weeks already begun. */
export interface SchedulePastImpact {
  weeks: number;
  from: string | null;
  to: string | null;
  changes: {
    field:
      | "midweekDow"
      | "midweekTime"
      | "weekendDow"
      | "weekendTime"
      | "address"
      | "microphoneSlots";
    was: string;
    becomes: string;
  }[];
  /** Attendance already recorded on a weekday the meeting moves away from. */
  attendanceOnMovedDays: number;
}

export const meetingSettingsApi = {
  async impactOfVersion(
    input: UpsertMeetingSettingsInput,
  ): Promise<SchedulePastImpact> {
    const { data } = await api.post<SchedulePastImpact>(
      "/meeting-settings/impact",
      input,
    );
    return data;
  },
  async getOverview(): Promise<MeetingSettingsOverview> {
    const { data } =
      await api.get<MeetingSettingsOverview>("/meeting-settings");
    return data;
  },
  async updateCongregation(input: {
    name?: string;
    timezone?: string;
    assignmentAutomationEnabled?: boolean;
  }): Promise<void> {
    await api.patch("/meeting-settings/congregation", input);
  },
  async upsertVersion(
    input: UpsertMeetingSettingsInput,
  ): Promise<MeetingSettingsVersion> {
    const { data } = await api.post<MeetingSettingsVersion>(
      "/meeting-settings",
      input,
    );
    return data;
  },
  async removeVersion(id: string): Promise<void> {
    await api.delete(`/meeting-settings/${id}`);
  },
  /** «Отменить» after a delete: the same version, if not yet in force. */
  async restoreVersion(id: string): Promise<void> {
    await api.post(`/meeting-settings/${id}/restore`);
  },
};

export type DutyType =
  | "security"
  | "attendant"
  | "microphone"
  | "av"
  | "zoom"
  | "stage"
  | "ventilation"
  | "timekeeper"
  | "custom";

export type DutyWarning =
  "already_on_duty" | "has_program_part" | "capability_off";

export interface Duty {
  id: string;
  congregationId: string;
  weekStartDate: string;
  eventType: EventType;
  dutyType: DutyType;
  slotIndex: number;
  /**
   * Where this duty sits on the sheet — moved by hand, kept on the server.
   *
   * Rows of ONE place share it: «Стоянка» is three rows and they move
   * together, because the number inside a place means nothing to anybody.
   */
  sortOrder: number;
  customLabel: string | null;
  publisherId: string | null;
  notes: string | null;
}

export interface DutyWithWarnings {
  duty: Duty;
  warnings: DutyWarning[];
}

/** Which kind of meeting a congregation's places belong to. */
export type PlaceKind = "midweek" | "weekend";

/**
 * A place the congregation keeps at its meetings (27 October 2026) — the
 * template a new duty sheet is cut from. A predefined place is known by its
 * type, the congregation's own by its name.
 */
export interface DutyPlace {
  /** Set for a kept place; a renamed one is known by it. */
  id?: string | null;
  dutyType: DutyType;
  customLabel: string | null;
  count: number;
  notes: string | null;
  /** For an own place: whose card qualifies (`duty_<type>`), null — any brother. */
  capability: string | null;
}

export interface DutyPlacesView {
  /** False while the congregation keeps none: the places are the code's list. */
  stored: boolean;
  places: DutyPlace[];
  /** The places of the latest meeting held — what «взять с последней встречи» offers. */
  latestSheet: { weekStartDate: string; places: DutyPlace[] } | null;
}

export interface DutyPlacesChange {
  /** Meetings ahead whose sheets change. */
  meetings: number;
  /** People left on a place the template no longer has room for. */
  kept: {
    weekStartDate: string;
    date: string | null;
    label: string;
    dutyType: DutyType;
    customLabel: string | null;
    publisherId: string;
    publisherName: string | null;
  }[];
  places: DutyPlace[];
}

export interface MonthDutyRow {
  /** Null while the meeting has no sheet: the place comes from the template. */
  id: string | null;
  dutyType: DutyType;
  customLabel: string | null;
  slotIndex: number;
  sortOrder: number;
  notes: string | null;
  publisherId: string | null;
  capability: string | null;
  /** False for a place only this meeting has. */
  inTemplate: boolean;
}

export interface MonthDutyMeeting {
  weekStartDate: string;
  eventType: EventType | null;
  date: string;
  time: string | null;
  held: boolean;
  notHeld: "congress" | "memorial" | "event" | null;
  locked: boolean;
  hasSheet: boolean;
  rows: MonthDutyRow[];
  partPublisherIds: string[];
  /** How far its programme is filled (the «Собрание» count); null when not held. */
  programme: { loaded: boolean; assigned: number; total: number; missing: string[] } | null;
}

export interface MonthOfDuties {
  month: string;
  meetings: MonthDutyMeeting[];
  load: {
    publisherId: string;
    duties: number;
    parts: number;
    lastDutyBefore: string | null;
  }[];
}

/** The congregation's places at its meetings. */
export const dutyPlacesApi = {
  async get(kind: PlaceKind): Promise<DutyPlacesView> {
    const { data } = await api.get<DutyPlacesView>(`/duties/places/${kind}`);
    return data;
  },
  async preview(kind: PlaceKind, places: DutyPlace[]): Promise<DutyPlacesChange> {
    const { data } = await api.post<DutyPlacesChange>(
      `/duties/places/${kind}/preview`,
      { places },
    );
    return data;
  },
  async save(kind: PlaceKind, places: DutyPlace[]): Promise<DutyPlacesChange> {
    const { data } = await api.put<DutyPlacesChange>(`/duties/places/${kind}`, {
      places,
    });
    return data;
  },
};

export interface ActivityItem {
  weekStartDate: string;
  eventType: string;
  kind: "part" | "duty";
  partKey?: string;
  partTitle?: string | null;
  role?: "primary" | "assistant";
  /** The part itself (servers from 20 November 2026). */
  assignmentId?: string;
  /** The other side of the pair on that part, if any. */
  partnerId?: string | null;
  dutyType?: string;
  slotIndex?: number;
  customLabel?: string | null;
}

export interface PublisherActivity {
  publisherId: string;
  items: ActivityItem[];
}

export interface PartSuggestion {
  publisherId: string;
  /** Last week (before the target week) they led one of the parts. */
  lastPrimaryAt: string | null;
  /** Last week they assisted on one of the parts. */
  lastAssistantAt: string | null;
  /** Most recent distinct assistants when they led (newest first, max 3). */
  recentAssistants: { publisherId: string; weekStartDate: string }[];
}

export const publisherActivityApi = {
  async getActivity(params: {
    weekStart: string;
    weeks?: number;
    /** Weeks after this one as well — the planned programme. */
    ahead?: number;
  }): Promise<PublisherActivity[]> {
    const { data } = await api.get("/publisher-activity", { params });
    return data;
  },
  async getSuggestions(params: {
    weekStart: string;
    partKeys: string[];
    weeks?: number;
  }): Promise<PartSuggestion[]> {
    const { data } = await api.get("/publisher-activity/suggestions", {
      params: {
        weekStart: params.weekStart,
        partKeys: params.partKeys.join(","),
        weeks: params.weeks,
      },
    });
    return data;
  },
};

export interface Hall {
  id: string;
  name: string;
  address: string;
  isDefault: boolean;
}

export const hallsApi = {
  async list(): Promise<Hall[]> {
    const { data } = await api.get<Hall[]>("/halls");
    return data;
  },
  async create(input: {
    name: string;
    address: string;
    isDefault?: boolean;
  }): Promise<Hall> {
    const { data } = await api.post<Hall>("/halls", input);
    return data;
  },
  async update(
    id: string,
    input: { name?: string; address?: string; isDefault?: boolean },
  ): Promise<Hall> {
    const { data } = await api.patch<Hall>(`/halls/${id}`, input);
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/halls/${id}`);
  },
  /** «Отменить» after a delete: the same hall. */
  async restore(id: string): Promise<void> {
    await api.post(`/halls/${id}/restore`);
  },
};

// ---- Public talk coordinator: external congregations + visiting speakers ----
export interface ExternalCongregation {
  id: string;
  name: string;
  city: string | null;
  contactName: string | null;
  contactPhone: string | null;
  note: string | null;
  address: string | null;
  meetingDow: number | null;
  meetingTime: string | null;
  mapUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VisitingSpeaker {
  id: string;
  firstName: string;
  lastName: string | null;
  externalCongregationId: string | null;
  externalCongregation: ExternalCongregation | null;
  phone: string | null;
  note: string | null;
  talkNumbers: number[];
  /**
   * Карточку завело приложение, а не человек.
   *
   * Так помечается брат, впервые встреченный именем в программе: визит должен
   * попасть в его историю, значит карточка обязана существовать. У неё нет ни
   * собрания, ни телефона, ни репертуара — и на экране это надо показывать,
   * иначе справочник выглядит заполненным, а он нет.
   */
  autoCreated?: boolean;
  /**
   * Районный старейшина, а не брат, которого приглашают.
   *
   * Его публичная речь в неделю визита — тоже запись «К нам», и история у
   * карточки обычная. Но в списках, по которым решают, кого позвать, ей не
   * место: он приезжает сам. Ставит пометку визит; руками — если районный
   * уже был заведён как обычный докладчик. Нет у сервера старше 5 октября.
   */
  circuitOverseer?: boolean;
  /**
   * Кем он приезжал в последний раз — районным или его заместителем. Считает
   * сервер, по визитам; есть только у помеченных карточек.
   */
  circuitRole?: "overseer" | "substitute";
  /** Карточка объединена с другой — ссылка на оставшуюся. */
  mergedIntoId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Карточка, объединённая с другой, — как её показывает оставшаяся. */
export interface MergedSpeakerCard {
  id: string;
  firstName: string;
  lastName: string | null;
  /** Когда объединили; пусто у объединённых до 5 октября 2026. */
  mergedAt: string | null;
  /** Сколько визитов с неё переехало; пусто, если это не было записано. */
  visits: number | null;
  /** Объединённые раньше не помнят, что с них ушло, — их не разобрать. */
  canUnmerge: boolean;
}

export const externalCongregationsApi = {
  async list(): Promise<ExternalCongregation[]> {
    const { data } = await api.get<ExternalCongregation[]>(
      "/external-congregations",
    );
    return data;
  },
  async create(input: {
    name: string;
    city?: string | null;
    contactName?: string | null;
    contactPhone?: string | null;
    note?: string | null;
    address?: string | null;
    meetingDow?: number | null;
    meetingTime?: string | null;
    mapUrl?: string | null;
  }): Promise<ExternalCongregation> {
    const { data } = await api.post<ExternalCongregation>(
      "/external-congregations",
      input,
    );
    return data;
  },
  async update(
    id: string,
    input: Partial<{
      name: string;
      city: string | null;
      contactName: string | null;
      contactPhone: string | null;
      note: string | null;
      address: string | null;
      meetingDow: number | null;
      meetingTime: string | null;
      mapUrl: string | null;
    }>,
  ): Promise<ExternalCongregation> {
    const { data } = await api.patch<ExternalCongregation>(
      `/external-congregations/${id}`,
      input,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/external-congregations/${id}`);
  },
  /** «Отменить» after a delete: the same congregation, its speakers still on it. */
  async restore(id: string): Promise<void> {
    await api.post(`/external-congregations/${id}/restore`);
  },
};

/** Our own brothers who give public talks (1 December 2026). */
export const ourSpeakersApi = {
  /**
   * His whole repertoire, as the coordinator keeps it: the list replaces the
   * one before. The server keeps each number once, in order, and journals it.
   */
  async setTalks(
    publisherId: string,
    talkNumbers: number[],
    /** The list the screen started from: a changed one refuses the save. */
    previous?: number[],
  ): Promise<{ publisherId: string; talkNumbers: number[] }> {
    const { data } = await api.put<{ publisherId: string; talkNumbers: number[] }>(
      `/our-speakers/${publisherId}/talks`,
      { talkNumbers, previous },
    );
    return data;
  },
};

export const visitingSpeakersApi = {
  /**
   * Два имени — один брат.
   *
   * `keepId` остаётся, `mergeId` становится следом со ссылкой на него: визиты
   * и слоты программы переезжают, репертуар складывается. Какая карточка
   * остаётся — решает человек: тёзки бывают.
   */
  async merge(keepId: string, mergeId: string): Promise<VisitingSpeaker> {
    const { data } = await api.post<VisitingSpeaker>(
      `/visiting-speakers/${keepId}/merge/${mergeId}`,
    );
    return data;
  },
  async list(): Promise<VisitingSpeaker[]> {
    const { data } = await api.get<VisitingSpeaker[]>("/visiting-speakers");
    return data;
  },
  /** Карточки, объединённые с этой, и можно ли каждую разобрать. */
  async merged(keepId: string): Promise<MergedSpeakerCard[]> {
    const { data } = await api.get<MergedSpeakerCard[]>(
      `/visiting-speakers/${keepId}/merged`,
    );
    return data;
  },
  /**
   * Это были разные братья: объединённой карточке возвращается ровно то, что
   * с неё переехало. Пара после этого запоминается как «разные братья».
   */
  async unmerge(keepId: string, mergedId: string): Promise<VisitingSpeaker> {
    const { data } = await api.post<VisitingSpeaker>(
      `/visiting-speakers/${keepId}/unmerge/${mergedId}`,
    );
    return data;
  },
  /** Пары карточек, про которые уже сказано «это разные братья». */
  async distinctPairs(): Promise<Array<[string, string]>> {
    const { data } = await api.get<Array<[string, string]>>(
      "/visiting-speakers/distinct-pairs",
    );
    return data;
  },
  async markDistinct(firstId: string, secondId: string): Promise<void> {
    await api.post("/visiting-speakers/distinct-pairs", { firstId, secondId });
  },
  async create(input: {
    firstName: string;
    lastName?: string | null;
    externalCongregationId?: string | null;
    phone?: string | null;
    note?: string | null;
    talkNumbers?: number[];
    circuitOverseer?: boolean;
  }): Promise<VisitingSpeaker> {
    const { data } = await api.post<VisitingSpeaker>(
      "/visiting-speakers",
      input,
    );
    return data;
  },
  async update(
    id: string,
    input: Partial<{
      firstName: string;
      lastName: string | null;
      externalCongregationId: string | null;
      phone: string | null;
      note: string | null;
      talkNumbers: number[];
      circuitOverseer: boolean;
    }>,
  ): Promise<VisitingSpeaker> {
    const { data } = await api.patch<VisitingSpeaker>(
      `/visiting-speakers/${id}`,
      input,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/visiting-speakers/${id}`);
  },
  /** «Отменить» after a deletion: the server brings it back with what went with it. */
  async restore(id: string): Promise<void> {
    await api.post(`/visiting-speakers/${id}/restore`);
  },

};

// ---- Public talk exchange log (incoming + outgoing) ----
export type TalkExchangeDirection = "incoming" | "outgoing";
/**
 * `did_not_happen` — визит, который был назначен и не состоялся.
 *
 * Не считается в «когда был последний раз» и в среднем промежутке, но остаётся
 * видимым: по нему решают, звать ли брата снова.
 */
export type TalkExchangeStatus = "tentative" | "confirmed" | "did_not_happen";

export interface TalkExchange {
  id: string;
  direction: TalkExchangeDirection;
  date: string;
  status: TalkExchangeStatus;
  publicTalkId: string | null;
  /** Тема специальной речи; тогда номера из каталога нет. */
  specialTheme?: string | null;
  visitingSpeakerId: string | null;
  speakerName: string | null;
  speakerCongregation: string | null;
  hospitalityPublisherId: string | null;
  publisherId: string | null;
  hostCongregationId: string | null;
  linkedAbsenceId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  /** The weekend was cancelled; the entry waits, marked (23 October 2026). */
  meetingCancelled?: boolean;
  /** Who made it: a person in the journal, or the app from a typed name. */
  origin?: 'journal' | 'programme';
  /** The circuit visit this is the overseer's own entry of (25 October 2026). */
  circuitVisitId?: string | null;
  /** The circuit visit that set this guest aside (25 October 2026). */
  setAsideBy?: string | null;
  /**
   * The guest's opening song (25 October 2026). The programme's opening-song
   * line follows it, and it follows the line.
   */
  openingSong?: number | null;
  /** Transient: set on create/update when an occupied program slot was not overwritten. */
  programConflict?: boolean;
  /**
   * Transient: the week's programme is already the record (a week after the
   * meeting) — the entry was saved, the programme was left as it was.
   */
  programmeFrozen?: boolean;
}

/** A guest set aside by a circuit visit, with his name as the journal gives it. */
export type SetAsideGuest = TalkExchange & { name: string | null };

export interface TalkExchangeInput {
  direction: TalkExchangeDirection;
  date: string;
  status?: TalkExchangeStatus;
  publicTalkId?: string | null;
  specialTheme?: string | null;
  visitingSpeakerId?: string | null;
  speakerName?: string | null;
  speakerCongregation?: string | null;
  hospitalityPublisherId?: string | null;
  publisherId?: string | null;
  hostCongregationId?: string | null;
  note?: string | null;
  openingSong?: number | null;
  overwriteProgram?: boolean;
}

/** A trip of ours that needs someone (23 October 2026). */
export interface TalkAttentionItem {
  id: string;
  date: string;
  reason: 'needs_brother' | 'absence' | 'departed';
  hostCongregationId: string | null;
  publisherId: string | null;
}

/**
 * One of our own weekends that needs somebody (25 October 2026): nobody
 * booked, no lunch bag for the guest, his opening song sung at the study.
 */
export interface IncomingAttentionItem {
  reason:
    | 'needs_guest'
    | 'no_lunch'
    | 'song_repeat'
    /** A visit without its talk, from 4 weeks before (26 October 2026). */
    | 'needs_talk'
    /** A guest's opening song not known, from 2 weeks before. */
    | 'needs_song';
  weekStartDate: string;
  date: string;
  entryId: string | null;
  guest: string | null;
  song: number | null;
  studySongs: number[];
}

/** The weekend songs of a week ahead, as the programme holds them. */
export interface WeekSongs {
  weekStartDate: string;
  opening: number | null;
  study: number[];
}

export const talkExchangeApi = {
  /**
   * Our weekends that need somebody. A server without the list yet answers
   * 404 — then there is nothing to show, rather than a broken screen.
   */
  async incomingAttention(): Promise<IncomingAttentionItem[]> {
    try {
      const { data } = await api.get<IncomingAttentionItem[]>(
        '/talk-exchange/attention/incoming',
      );
      return data;
    } catch (e) {
      if ((e as { response?: { status?: number } })?.response?.status === 404) return [];
      throw e;
    }
  },
  /** The Watchtower study's songs of the weekends ahead. */
  async weekSongs(): Promise<WeekSongs[]> {
    try {
      const { data } = await api.get<WeekSongs[]>('/talk-exchange/week-songs');
      return data;
    } catch (e) {
      if ((e as { response?: { status?: number } })?.response?.status === 404) return [];
      throw e;
    }
  },
  async get(id: string): Promise<TalkExchange> {
    const { data } = await api.get<TalkExchange>(`/talk-exchange/${id}`);
    return data;
  },
  async attention(): Promise<TalkAttentionItem[]> {
    const { data } = await api.get<TalkAttentionItem[]>('/talk-exchange/attention');
    return data;
  },
  /** Guests set aside by circuit visits still standing (25 October 2026). */
  async setAside(): Promise<SetAsideGuest[]> {
    const { data } = await api.get<SetAsideGuest[]>('/talk-exchange/set-aside');
    return data;
  },
  /** «Перенести»: a guest set aside by a visit goes to another weekend. */
  async moveAside(id: string, weekStartDate: string): Promise<TalkExchange> {
    const { data } = await api.post<TalkExchange>(
      `/talk-exchange/${id}/move-aside`,
      { weekStartDate },
    );
    return data;
  },
  async attentionAck(id: string, reason: 'absence' | 'departed'): Promise<void> {
    await api.post(`/talk-exchange/${id}/attention-ack`, { reason });
  },
  /** Special talks — date, theme, speaker — for the events screen. */
  async specialTalks(): Promise<
    {
      id: string;
      date: string;
      theme: string;
      speaker: string | null;
      speakerCongregation: string | null;
    }[]
  > {
    const { data } = await api.get("/talk-exchange/special-talks");
    return data;
  },
  /**
   * Rebuild the journal from the weekend programme, from a date onwards.
   *
   * For the weeks before the two-way sync existed: the programme knows who
   * came, the journal does not, and only one of them can be believed.
   */
  /**
   * Приехал другой брат.
   *
   * Одно действие: прежний визит закрывается как несостоявшийся и остаётся в
   * истории, новый занимает слот программы немедленно — председатель читает со
   * сцены то, что там написано.
   */
  async replaceSpeaker(input: {
    weekStartDate: string;
    visitingSpeakerId?: string;
    publisherId?: string;
    speakerName?: string;
    speakerCongregation?: string;
    reason?: string;
  }): Promise<{ closed: string | null; entry: TalkExchange | null }> {
    const { data } = await api.post<{
      closed: string | null;
      entry: TalkExchange | null;
    }>("/talk-exchange/replace-speaker", input);
    return data;
  },

  /**
   * Он всё-таки приехал — или на кнопку нажали по ошибке.
   *
   * Возвращает закрытый визит и убирает запись заменившего, если та не несёт
   * собственной работы координатора.
   */
  async undoReplacement(
    id: string,
  ): Promise<{ restored: string; removed: string | null }> {
    const { data } = await api.post<{
      restored: string;
      removed: string | null;
    }>(`/talk-exchange/${id}/undo-replacement`);
    return data;
  },

  async rebuildFromProgramme(from: string): Promise<{
    weeks: number;
    created: number;
    /** Визиты, впервые обретшие хозяина: запись была, связи с карточкой не было. */
    linked: number;
  }> {
    const { data } = await api.post<{
      weeks: number;
      created: number;
      linked: number;
    }>("/talk-exchange/rebuild-from-programme", { from });
    return data;
  },
  async list(): Promise<TalkExchange[]> {
    const { data } = await api.get<TalkExchange[]>("/talk-exchange");
    return data;
  },
  async create(input: TalkExchangeInput): Promise<TalkExchange> {
    const { data } = await api.post<TalkExchange>("/talk-exchange", input);
    return data;
  },
  async update(
    id: string,
    input: Partial<TalkExchangeInput>,
  ): Promise<TalkExchange> {
    const { data } = await api.patch<TalkExchange>(
      `/talk-exchange/${id}`,
      input,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/talk-exchange/${id}`);
  },
  /** «Отменить» after a deletion: the server brings it back with what went with it. */
  async restore(id: string): Promise<TalkExchange> {
    const { data } = await api.post<TalkExchange>(`/talk-exchange/${id}/restore`);
    return data;
  },

};

export const dutiesApi = {
  async setMicrophoneSlots(microphoneSlots: number): Promise<void> {
    await api.patch("/duties/microphone-slots", { microphoneSlots });
  },
  async list(
    params: {
      weekStart?: string;
      weekEnd?: string;
      eventType?: EventType;
    } = {},
  ): Promise<Duty[]> {
    const { data } = await api.get<Duty[]>("/duties", { params });
    return data;
  },
  async generate(input: {
    weekStartDate: string;
    eventType: EventType;
  }): Promise<Duty[]> {
    const { data } = await api.post<Duty[]>("/duties/generate", input);
    return data;
  },
  async assign(
    id: string,
    input: { publisherId: string | null; notes?: string },
  ): Promise<DutyWithWarnings> {
    const { data } = await api.patch<DutyWithWarnings>(
      `/duties/${id}/assign`,
      input,
    );
    return data;
  },
  async createCustom(input: {
    weekStartDate: string;
    eventType: EventType;
    customLabel: string;
    publisherId?: string | null;
  }): Promise<DutyWithWarnings> {
    const { data } = await api.post<DutyWithWarnings>("/duties/custom", input);
    return data;
  },
  async removeDuty(id: string): Promise<void> {
    await api.delete(`/duties/${id}`);
  },
  /**
   * «Отменить» after the bin or «remove place» (1 December 2026): the very
   * rows come back, with the warnings an assignment would give.
   */
  async restore(
    id: string,
  ): Promise<{ duties: Duty[]; warnings: DutyWarning[] }> {
    const { data } = await api.post<{ duties: Duty[]; warnings: DutyWarning[] }>(
      `/duties/${id}/restore`,
    );
    return data;
  },
  /**
   * Rename a PLACE — every row of it.
   *
   * «Стоянка» is three rows sharing a label; renaming one would split the
   * group in two. Own places only: a predefined duty takes its name from the
   * translations, and writing over it would break the language for everybody
   * else.
   */
  async renamePlace(id: string, customLabel: string): Promise<Duty[]> {
    const { data } = await api.patch<Duty[]>(`/duties/${id}/label`, {
      customLabel,
    });
    return data;
  },
  /** Move a PLACE up or down the sheet; its rows move together. */
  async movePlace(id: string, direction: "up" | "down"): Promise<Duty[]> {
    const { data } = await api.patch<Duty[]>(`/duties/${id}/move`, {
      direction,
    });
    return data;
  },
  /** Remove a place with everybody at it — the bin takes off one person. */
  async removePlace(id: string): Promise<void> {
    await api.delete(`/duties/${id}/place`);
  },
  /** Every meeting of a month with its places, and who carries how much. */
  async month(month: string): Promise<MonthOfDuties> {
    const { data } = await api.get<MonthOfDuties>("/duties/month", {
      params: { month },
    });
    return data;
  },
  /**
   * Put a person at a place of a meeting that may have no sheet yet: the
   * server cuts the sheet first, then fills the place's `ordinal`-th row.
   */
  async assignPlace(input: {
    weekStartDate: string;
    eventType: EventType;
    dutyType: DutyType;
    customLabel?: string | null;
    ordinal: number;
    publisherId: string | null;
  }): Promise<DutyWithWarnings> {
    const { data } = await api.post<DutyWithWarnings>(
      "/duties/assign-place",
      input,
    );
    return data;
  },
};

export interface FieldServiceMeeting {
  id: string;
  congregationId: string;
  weekStartDate: string;
  dayOfWeek: number; // 1=Mon .. 7=Sun
  startTime: string; // "HH:MM"
  address: string;
  conductorPublisherId: string | null;
  topic: string | null;
  sourceUrl: string | null;
  /**
   * A short word for everyone about what is different this time — «зал на
   * ремонте, собираемся у входа в парк». Drawn in amber wherever the meeting
   * is drawn; absent on an ordinary meeting (13 October 2026).
   */
  notice?: string | null;
  isGeneral: boolean;
  /** Whose meeting this is; null when it belongs to no one group. */
  serviceGroupId: string | null;
  /** The service overseer is visiting this group's meeting. */
  serviceOverseerVisit: boolean;
  serviceOverseerPublisherId: string | null;
  serviceOverseerAssistantId: string | null;
  /**
   * When the congregation was told. Null is a DRAFT — a month prepared and
   * not yet announced; the server gives drafts only to those who may plan,
   * and only when asked (`drafts: true`). Absent from a server older than
   * October 2026: treated as announced.
   */
  publishedAt?: string | null;
  /**
   * When it was called off (13 October 2026); null or absent for a meeting
   * that holds. Sent only when the list was asked `cancelled: true` — a
   * cancelled meeting stays in sight, crossed out with its reason.
   */
  cancelledAt?: string | null;
  /** The short reason under the crossed-out line. */
  cancelReason?: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * The date this announced meeting was on before its last move (16 October
   * 2026); null when never moved, and for drafts.
   */
  movedFromDate?: string | null;
  /**
   * CLIENT ONLY — set on the stand-in this app draws on a moved meeting's
   * old day (lib/field-moves.ts): the date it moved TO. Such a stand-in is
   * also `cancelledAt`, so everything that counts meetings that hold leaves
   * it out; it is never sent to the server.
   */
  movedTo?: string;
  /**
   * What has gone wrong since the meeting was planned (24 October 2026):
   * sent to planners only, and only for a meeting with something to say.
   */
  attention?: FieldServiceProblem[];
}

/** See FieldServiceAttentionService on the server. */
export type FieldServiceProblem =
  | "conductor_absent"
  | "conductor_not_conductor"
  | "conductor_removed"
  | "group_removed"
  | "assembly"
  | "co_visit";

/** A draft, or announced. An old server never sends the field. */
export function isFieldServiceDraft(m: FieldServiceMeeting): boolean {
  return m.publishedAt === null;
}

/** Called off — drawn crossed out, never counted as a meeting that holds. */
export function isFieldServiceCancelled(m: FieldServiceMeeting): boolean {
  return !!m.cancelledAt;
}

export interface CreateFieldServiceMeetingInput {
  /**
   * The planner saw the conflicts on that day — the same meeting there
   * already, or the conductor busy — and saves anyway (16 October 2026).
   */
  confirmConflicts?: boolean;
  weekStartDate: string;
  dayOfWeek: number;
  startTime: string;
  address: string;
  conductorPublisherId?: string | null;
  topic?: string | null;
  sourceUrl?: string | null;
  notice?: string | null;
  isGeneral?: boolean;
  serviceGroupId?: string | null;
  serviceOverseerVisit?: boolean;
  serviceOverseerPublisherId?: string | null;
  serviceOverseerAssistantId?: string | null;
  /** When false, the conductor is not push-notified about this change. */
  notifyConductor?: boolean;
  /** Part of a month still being prepared: seen by the planners, told to
   * nobody until the month is published. */
  draft?: boolean;
}

export type UpdateFieldServiceMeetingInput = Partial<
  Omit<CreateFieldServiceMeetingInput, "draft">
> & {
  /**
   * When the day, the hour or the place of an announced meeting changes:
   * false keeps the news from the group or congregation it is for. Those
   * assigned to it are told regardless (unless `notifyConductor` is false).
   */
  notifyAudience?: boolean;
};

/** Why a brother stands where he stands in the «Кто ведёт» list. */
export type ConductorReason =
  | "never_led"
  | "last_led"
  | "upcoming"
  | "group_overseer"
  | "group_assistant"
  | "leads_that_day"
  | "absent"
  /** A group's overseer or assistant without the conductor switch. */
  | "not_conductor";

export interface ConductorCandidate {
  publisherId: string;
  name: string;
  reason: ConductorReason;
  lastDate: string | null;
  /** Free to be picked; the others are shown so the planner may overrule. */
  free: boolean;
}

export type ConductorRule = "group_overseer" | "rotation" | "none";

export const fieldServiceApi = {
  async list(
    /**
     * `weekEnd` is EXCLUSIVE; given with weekStart it reads as a span.
     * `drafts` asks for the month being prepared as well — honoured by the
     * server only for a planner; everybody else gets the announced schedule.
     */
    params: {
      weekStart?: string;
      weekEnd?: string;
      drafts?: boolean;
      /**
       * Include the cancelled meetings. Asked ONLY where a meeting is drawn
       * and can be drawn crossed out; everywhere a meeting is counted or
       * checked, a cancelled one is not a meeting at all.
       */
      cancelled?: boolean;
    } = {},
  ): Promise<FieldServiceMeeting[]> {
    const { drafts, cancelled, ...rest } = params;
    const query: Record<string, string> = { ...rest } as Record<string, string>;
    if (drafts) query.drafts = "1";
    if (cancelled) query.cancelled = "1";
    const { data } = await api.get<FieldServiceMeeting[]>(
      "/field-service-meetings",
      { params: query },
    );
    return data;
  },
  /**
   * Call an announced meeting off: it stays in sight, crossed out with the
   * reason; those assigned are told, and — unless `notifyAudience` is false —
   * everyone it concerns.
   */
  async cancel(
    id: string,
    input: { reason?: string | null; notifyAudience?: boolean },
  ): Promise<FieldServiceMeeting> {
    const { data } = await api.post<FieldServiceMeeting>(
      `/field-service-meetings/${id}/cancel`,
      input,
    );
    return data;
  },
  /** Bring a cancelled meeting back; told the same way. */
  async restore(
    id: string,
    input: { notifyAudience?: boolean } = {},
  ): Promise<FieldServiceMeeting> {
    const { data } = await api.post<FieldServiceMeeting>(
      `/field-service-meetings/${id}/restore`,
      input,
    );
    return data;
  },
  /**
   * «Отменить» after a delete (30 November 2026): the same meeting comes
   * back — not `restore`, which brings back a CANCELLED one.
   */
  async undelete(
    id: string,
    input: { confirmConflicts?: boolean } = {},
  ): Promise<FieldServiceMeeting> {
    const { data } = await api.post<FieldServiceMeeting>(
      `/field-service-meetings/${id}/undelete`,
      input,
    );
    return data;
  },
  /** Announce a month: its drafts become meetings, each person told once. */
  async publish(input: {
    year: number;
    month: number;
  }): Promise<{ published: number; notified: number }> {
    const { data } = await api.post<{ published: number; notified: number }>(
      "/field-service-meetings/publish",
      input,
    );
    return data;
  },
  /** Who could conduct on a day, best first, each with his reason. */
  /**
   * What else is on between two days, both included — the pioneer school,
   * the events. For the planners (13 October 2026): said, never acted on.
   */
  async hallBusy(params: { from: string; to: string }): Promise<HallBusy[]> {
    const { data } = await api.get<HallBusy[]>("/field-service-meetings/hall-busy", {
      params,
    });
    return data;
  },

  async suggestConductor(params: {
    date: string;
    serviceGroupId?: string | null;
    conductorRule?: ConductorRule;
    excludeMeetingId?: string | null;
  }): Promise<ConductorCandidate[]> {
    const q: Record<string, string> = { date: params.date };
    if (params.serviceGroupId) q.serviceGroupId = params.serviceGroupId;
    if (params.conductorRule) q.conductorRule = params.conductorRule;
    if (params.excludeMeetingId) q.excludeMeetingId = params.excludeMeetingId;
    const { data } = await api.get<ConductorCandidate[]>(
      "/field-service-meetings/suggest-conductor",
      { params: q },
    );
    return data;
  },
  async create(
    input: CreateFieldServiceMeetingInput,
  ): Promise<FieldServiceMeeting> {
    const { data } = await api.post<FieldServiceMeeting>(
      "/field-service-meetings",
      input,
    );
    return data;
  },
  async update(
    id: string,
    input: UpdateFieldServiceMeetingInput,
  ): Promise<FieldServiceMeeting> {
    const { data } = await api.patch<FieldServiceMeeting>(
      `/field-service-meetings/${id}`,
      input,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/field-service-meetings/${id}`);
  },
};

export interface ConductorStat {
  conductorPublisherId: string;
  total: number;
  lastDate: string | null;
  nextDate: string | null;
}

export interface TopicHistoryEntry {
  topic: string;
  lastDate: string;
}

export const fieldServiceStatsApi = {
  async conductorStats(): Promise<ConductorStat[]> {
    const { data } = await api.get<ConductorStat[]>(
      "/field-service-meetings/conductor-stats",
    );
    return data;
  },
  async topicHistory(): Promise<TopicHistoryEntry[]> {
    const { data } = await api.get<TopicHistoryEntry[]>(
      "/field-service-meetings/topic-history",
    );
    return data;
  },
};

export interface FieldServiceMonthTheme {
  id: string;
  congregationId: string;
  year: number;
  month: number; // 1-12
  theme: string;
}

export const fieldServiceMonthThemeApi = {
  async list(): Promise<FieldServiceMonthTheme[]> {
    const { data } = await api.get<FieldServiceMonthTheme[]>(
      "/field-service-month-themes",
    );
    return data;
  },
  async upsert(input: {
    year: number;
    month: number;
    theme: string;
  }): Promise<FieldServiceMonthTheme | null> {
    const { data } = await api.put<FieldServiceMonthTheme | null>(
      "/field-service-month-themes",
      input,
    );
    return data;
  },
};

export interface FieldServiceTemplateSlot {
  id: string;
  congregationId: string;
  position: number;
  ordinal: number; // 1-5 — the first of `ordinals`, kept for the old editor
  dayOfWeek: number; // 1=Mon..7=Sun
  startTime: string; // "HH:MM"
  /** Null since October 2026: a group's meeting at the group's own place. */
  address: string | null;
  // The new shape (server since October 2026); absent from an older server.
  ordinals?: number[];
  lastOnly?: boolean;
  serviceGroupId?: string | null;
  /** Without a group: the congregation's own (true) or the groups' on their own (false). Absent from an older server: general. */
  isGeneral?: boolean;
  conductorRule?: ConductorRule;
}

/**
 * One rule of the template, as the window writes it (October 2026): which
 * occurrences (`ordinals`, and/or the last), whose meeting (`serviceGroupId`,
 * null for everybody), where (`address`, or null for the group's own place)
 * and who conducts. The server also still takes the old `{ordinal, …}`.
 */
export interface TemplateSlotInput {
  ordinals: number[];
  lastOnly?: boolean;
  dayOfWeek: number;
  startTime: string;
  address?: string | null;
  serviceGroupId?: string | null;
  /** No group: the congregation's own (true) or the groups each on their own (false). */
  isGeneral?: boolean;
  conductorRule?: ConductorRule;
}

export type FieldServicePrepareLead = "2w" | "1m" | "2m";
export type FieldServiceUnpublishedPolicy = "publish_7d" | "remind";

/** The congregation's switches for preparing its months. */
export interface FieldServiceSettings {
  congregationId: string;
  skipAssemblies: boolean;
  coVisitFromSchedule: boolean;
  autoPrepare: boolean;
  prepareLead: FieldServicePrepareLead;
  autoPickConductors: boolean;
  unpublishedPolicy: FieldServiceUnpublishedPolicy;
  updatedAt: string;
}

export type FieldServicePlannedStatus =
  | "create"
  | "exists"
  | "assembly"
  | "co_visit"
  | "past"
  /** The slot's group was removed: the row sleeps (24 October 2026). */
  | "group_removed"
  /** A meeting like it was deleted or moved off that day by hand. */
  | "removed"
  /** The congregation's meeting already stands that day at another time
   * and place; `existingId` is it. */
  | "differs";

/** One slot's date in the month being prepared, with what happens to it. */
export interface FieldServicePlannedRow {
  date: string;
  dayOfWeek: number;
  startTime: string;
  address: string;
  serviceGroupId: string | null;
  /** Absent from an older server: a group-less row is the general one. */
  isGeneral?: boolean;
  groupName: string | null;
  conductorRule: ConductorRule;
  status: FieldServicePlannedStatus;
  /** With `exists`, `assembly`, `co_visit`: what stands in the way; with
   * `group_removed` the group's name; with `differs` «time · place». */
  because: string | null;
  /** With `differs`: the meeting that stands there. */
  existingId?: string | null;
  conductor: ConductorCandidate | null;
  noConductor: "rule_none" | "nobody_free" | "no_overseer" | null;
  /** What else is on that day; absent from an older server. */
  busy?: HallBusy[];
}

/**
 * Something else on a day — the pioneer school or an event (13 October
 * 2026). `hard` ones (an assembly, the circuit overseer's week) are already
 * rules of the month preparation; the rest are only said.
 */
export interface HallBusy {
  date: string;
  kind: "pioneer_school" | "event";
  eventType: string | null;
  title: string;
  place: string | null;
  startTime: string | null;
  endTime: string | null;
  hard: boolean;
}

export interface FieldServiceMonthPreview {
  year: number;
  month: number;
  rows: FieldServicePlannedRow[];
  existing: {
    id: string;
    date: string;
    startTime: string;
    address: string;
    serviceGroupId: string | null;
    conductorPublisherId: string | null;
    serviceOverseerVisit: boolean;
    published: boolean;
  }[];
}

export interface FieldServicePrepareResult {
  created: number;
  withoutConductor: number;
  skipped: {
    exists: number;
    assembly: number;
    co_visit: number;
    past: number;
    group_removed?: number;
    removed?: number;
    differs?: number;
  };
}

export const fieldServiceTemplateApi = {
  async getSlots(): Promise<FieldServiceTemplateSlot[]> {
    const { data } = await api.get<FieldServiceTemplateSlot[]>(
      "/field-service-template",
    );
    return data;
  },
  async replaceSlots(
    slots: TemplateSlotInput[],
  ): Promise<FieldServiceTemplateSlot[]> {
    const { data } = await api.put<FieldServiceTemplateSlot[]>(
      "/field-service-template",
      { slots },
    );
    return data;
  },
  async getSettings(): Promise<FieldServiceSettings> {
    const { data } = await api.get<FieldServiceSettings>(
      "/field-service-template/settings",
    );
    return data;
  },
  async updateSettings(
    input: Partial<
      Omit<FieldServiceSettings, "congregationId" | "updatedAt">
    >,
  ): Promise<FieldServiceSettings> {
    const { data } = await api.patch<FieldServiceSettings>(
      "/field-service-template/settings",
      input,
    );
    return data;
  },
  /** The month as it will be — nothing written. */
  async preview(input: {
    year: number;
    month: number;
    pickConductors?: boolean;
  }): Promise<FieldServiceMonthPreview> {
    const { data } = await api.post<FieldServiceMonthPreview>(
      "/field-service-template/preview",
      input,
    );
    return data;
  },
  /** The month written as drafts; publishing it is a separate step. */
  async prepare(input: {
    year: number;
    month: number;
    pickConductors?: boolean;
  }): Promise<FieldServicePrepareResult> {
    const { data } = await api.post<FieldServicePrepareResult>(
      "/field-service-template/prepare",
      input,
    );
    return data;
  },
  /** The empty conductors of a draft month, each by its slot's rule. */
  async fillConductors(input: { year: number; month: number }): Promise<{
    filled: number;
    left: { id: string; date: string; why: "nobody_free" | "no_overseer" }[];
    ruleNone: number;
  }> {
    const { data } = await api.post<{
      filled: number;
      left: { id: string; date: string; why: "nobody_free" | "no_overseer" }[];
      ruleNone: number;
    }>("/field-service-template/fill-conductors", input);
    return data;
  },
};

export type CleaningSlotType = "after_meeting" | "thorough" | "general";

export interface CleaningAssignment {
  id: string;
  congregationId: string;
  weekStartDate: string;
  slotType: CleaningSlotType;
  serviceGroupId: string | null;
  /** Hall-plan window numbers for the weekly thorough cleaning. */
  windows: number[] | null;
  /** When the assigned group plans to do the thorough cleaning (ISO). */
  thoroughPlannedAt: string | null;
  /**
   * «Убрано» (cleaning R-06): when, by whom, what ran out. Missing from
   * servers before 5 December 2026.
   */
  doneAt?: string | null;
  doneByUserId?: string | null;
  shortage?: string | null;
  /**
   * Who said «Убрано», by name, and whether he leads the group — or the
   * coordinator did, after a word with the group (cleaning R-14).
   */
  doneBy?: { name: string | null; leader: boolean } | null;
  createdAt: string;
  updatedAt: string;
}

/** One week of «Заполнить квартал» (cleaning R-05). */
export interface CleaningFillWeek {
  weekStartDate: string;
  /** Null: no meeting that week, nothing to clean after. */
  afterMeeting: { serviceGroupId: string | null; existing: boolean } | null;
  thorough: { serviceGroupId: string | null; existing: boolean };
  /** A general cleaning covers the week: no weekly cleaning (R-11). */
  general?: { eventId: string; date: string; time: string | null } | null;
}

export interface CleaningWeek {
  assignments: CleaningAssignment[];
  suggestedAfterMeetingGroupId: string | null;
}

/**
 * How far along a meeting's programme is, as the SERVER counts it.
 *
 * Open only to those who assemble the programme; anyone else gets a 403, so
 * ask for it only when the permissions say the door will answer.
 */
export interface ReadinessProgramme {
  /** False when no programme has been imported for this meeting at all. */
  loaded: boolean;
  assigned: number;
  total: number;
  /** Part keys still without a person — name them with getPartLabel. */
  missing: string[];
  /** The closing prayer among the missing is the second brother's place (R-87). */
  secondPrayer?: true;
  /**
   * The server says nothing about the programme to this reader (the duties
   * coordinator): the four fields above are empty on purpose.
   */
  withheld?: true;
}

export interface ReadinessDuties {
  /** False when the week's duties have not been generated yet. */
  created: boolean;
  assigned: number;
  total: number;
}

export interface ReadinessMeeting {
  date: string;
  kind: "midweek" | "weekend";
  programme: ReadinessProgramme;
  duties: ReadinessDuties;
}

export interface ReadinessWeek {
  weekStart: string;
  /** Empty in a convention week: the congregation holds no meetings. */
  meetings: ReadinessMeeting[];
}

export const readinessApi = {
  /** `weekEnd` is EXCLUSIVE, as in every other range here. */
  async list(weekStart: string, weekEnd: string): Promise<ReadinessWeek[]> {
    const { data } = await api.get<ReadinessWeek[]>("/readiness", {
      params: { weekStart, weekEnd },
    });
    return data;
  },
};

/**
 * What stands under each door of the «Собрание» contents (27 September) —
 * the server gives each person only what the screen behind a door would.
 * Absent keys mean «not for you»; the row keeps its plain description then.
 */
export interface CongregationSummary {
  today: string;
  programme?: { windowWeeks: number; notReady: number; loadedUntil: string | null };
  duties: {
    next: { date: string; kind: "midweek" | "weekend"; assigned: number; total: number } | null;
  };
  talks: {
    nextIncoming: { date: string; speaker: string | null; congregation: string | null } | null;
  };
  tasks?: { open: number; overdue: number };
  absences: {
    readAll: boolean;
    awayNow: number | null;
    mine: { startDate: string; endDate: string | null } | null;
  };
  cleaning: {
    thisWeek: { afterMeeting: string | null; thorough: string | null; meetingsHeld: boolean };
    mine: { weekStart: string; slot: string; plannedAt: string | null } | null;
    /**
     * The own group's weekly cleaning this week or next (cleaning R-01).
     * Missing from servers before 5 December 2026.
     */
    weekly?: {
      weekStart: string;
      plannedAt: string | null;
      windows: number[];
      doneAt: string | null;
      /** What ran out, as the one who said «Убрано» wrote it (R-14). */
      shortage?: string | null;
      /** Who said «Убрано» (R-14). */
      doneBy?: { name: string | null; leader: boolean } | null;
      /** He may choose the day and say «Убрано»: the group's leaders, the coordinator, admin (R-02, R-14). */
      canPick: boolean;
      /** A general cleaning covers that week (cleaning R-11). */
      general?: { eventId: string; date: string; time: string | null } | null;
    } | null;
  };
  meetingPlace: {
    midweekDow: number;
    midweekTime: string;
    weekendDow: number;
    weekendTime: string;
  } | null;
  publishers?: { count: number };
  myGroup: { name: string; overseerName: string | null } | null;
  groups: { count: number };
}

export const congregationSummaryApi = {
  async get(): Promise<CongregationSummary> {
    const { data } = await api.get<CongregationSummary>("/congregation-summary");
    return data;
  },
};

export const cleaningApi = {
  /**
   * Many weeks at once — rows only, no round-robin hint (that is for whoever
   * assigns a group to ONE week). `weekEnd` is exclusive.
   */
  async range(weekStart: string, weekEnd: string): Promise<CleaningAssignment[]> {
    const { data } = await api.get<CleaningAssignment[]>("/cleaning/range", {
      params: { weekStart, weekEnd },
    });
    return data;
  },
  async getWeek(weekStart: string): Promise<CleaningWeek> {
    const { data } = await api.get<CleaningWeek>("/cleaning", {
      params: { weekStart },
    });
    return data;
  },
  async setSlot(input: {
    weekStartDate: string;
    slotType: CleaningSlotType;
    serviceGroupId?: string | null;
    windows?: number[] | null;
  }): Promise<CleaningAssignment> {
    const { data } = await api.put<CleaningAssignment>("/cleaning", input);
    return data;
  },
  /** Set (or clear with null) the day the group plans the thorough cleaning. */
  async planThorough(input: {
    weekStartDate: string;
    plannedAt: string | null;
  }): Promise<CleaningAssignment> {
    const { data } = await api.patch<CleaningAssignment>(
      "/cleaning/thorough-plan",
      input,
    );
    return data;
  },
  /** Set (or clear) the date/time of the general cleaning (coordinator only). */
  async planGeneral(input: {
    weekStartDate: string;
    plannedAt: string | null;
  }): Promise<CleaningAssignment> {
    const { data } = await api.patch<CleaningAssignment>(
      "/cleaning/general-plan",
      input,
    );
    return data;
  },
  async clearSlot(
    weekStartDate: string,
    slotType: CleaningSlotType,
  ): Promise<void> {
    await api.delete("/cleaning", { params: { weekStartDate, slotType } });
  },
  /** «Убрано», or taken back; `shortage` — what ran out (cleaning R-06). */
  async markDone(input: {
    weekStartDate: string;
    done: boolean;
    shortage?: string | null;
  }): Promise<CleaningAssignment> {
    const { data } = await api.patch<CleaningAssignment>(
      "/cleaning/thorough-done",
      input,
    );
    return data;
  },
  /** «Заполнить квартал»: what it would write, nothing written (R-05). */
  async fillPreview(from: string): Promise<CleaningFillWeek[]> {
    const { data } = await api.get<CleaningFillWeek[]>("/cleaning/fill-preview", {
      params: { from },
    });
    return data;
  },
  /** Writes what was kept of the preview, into empty weeks only. */
  async fill(
    items: { weekStartDate: string; slotType: CleaningSlotType; serviceGroupId: string }[],
  ): Promise<{ written: number; skipped: number }> {
    const { data } = await api.post<{ written: number; skipped: number }>(
      "/cleaning/fill",
      { items },
    );
    return data;
  },
};

/** A cleaning instruction picture and its signed address (cleaning R-10). */
export interface GuideImageLink {
  name: string;
  sha256: string;
  /** Relative to the API base: `/guide-images/file/<name>?v=…&exp=…&sig=…`. */
  url: string;
}

export const guideImagesApi = {
  async list(): Promise<GuideImageLink[]> {
    const { data } = await api.get<GuideImageLink[]>("/guide-images");
    return data;
  },
  /** The full address of a picture, for the image loader. */
  absolute(url: string): string {
    return `${String(api.defaults.baseURL ?? "").replace(/\/$/, "")}${url}`;
  },
};

/** The four kinds of equipment the branch offers (S-80). */
export type CartLocationKind = "cart" | "stand" | "kiosk" | "table";

export interface CartLocation {
  id: string;
  congregationId: string;
  name: string;
  address: string | null;
  kind: CartLocationKind;
  /** Where the equipment is fetched from. */
  equipmentAt: string | null;
  /** The town's permit holds until this day. */
  permitUntil: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCartLocationInput {
  name: string;
  address?: string | null;
  kind?: CartLocationKind;
  equipmentAt?: string;
  permitUntil?: string | null;
  isActive?: boolean;
}

export type UpdateCartLocationInput = Partial<CreateCartLocationInput>;

export const cartLocationsApi = {
  async list(includeInactive = false): Promise<CartLocation[]> {
    const { data } = await api.get<CartLocation[]>("/cart-locations", {
      params: includeInactive ? { includeInactive: "true" } : {},
    });
    return data;
  },
  async create(input: CreateCartLocationInput): Promise<CartLocation> {
    const { data } = await api.post<CartLocation>("/cart-locations", input);
    return data;
  },
  async update(
    id: string,
    input: UpdateCartLocationInput,
  ): Promise<CartLocation> {
    const { data } = await api.patch<CartLocation>(
      `/cart-locations/${id}`,
      input,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/cart-locations/${id}`);
  },
  /** «Отменить» after a delete: the same place. */
  async restore(id: string): Promise<void> {
    await api.post(`/cart-locations/${id}/restore`);
  },
};

export interface CoVisitItem {
  id: string;
  kind: string;
  forWife: boolean;
  withWife: boolean;
  itemDate: string;
  startTime: string | null;
  placeKind: string | null;
  cartLocationId: string | null;
  cartLocationName: string | null;
  placeText: string | null;
  assigneePublisherId: string | null;
  assigneeName: string | null;
  assigneePhone: string | null;
  assigneeAddress: string | null;
  assigneeText: string | null;
  note: string | null;
  sortOrder: number;
  /**
   * A shepherding call read by someone who is not an elder: when it is, and
   * nothing of who goes or to whom (18 November 2026). Absent from a server
   * older than that.
   */
  restricted?: boolean;
}

/**
 * Creating a co-visit row. `specialEventId` says which visit it belongs to —
 * meaningful once, at creation.
 */
export interface CoVisitItemInput {
  specialEventId?: string;
  kind?: string;
  forWife?: boolean;
  withWife?: boolean;
  itemDate?: string;
  startTime?: string | null;
  placeKind?: string | null;
  cartLocationId?: string | null;
  placeText?: string | null;
  assigneePublisherId?: string | null;
  assigneeText?: string | null;
  note?: string | null;
  sortOrder?: number;
}

/**
 * Changing an existing row — everything except which visit it belongs to.
 *
 * A separate type on purpose: the server refuses `specialEventId` here, and
 * refuses the WHOLE request when it arrives. One shared type let the screens
 * send it without anything noticing until a button silently stopped working.
 */
export type CoVisitItemUpdate = Omit<CoVisitItemInput, "specialEventId">;

export interface MyCoVisitItem extends CoVisitItem {
  serviceWith?: "co" | "wife" | "joint";
}

export interface MyCoVisit {
  visit: { id: string; title: string; date: string; endDate: string | null };
  items: MyCoVisitItem[];
}

export interface CoHostStat {
  publisherId: string;
  kind: string;
  total: number;
  lastDate: string | null;
  nextDate: string | null;
}

/**
 * The field-service meetings of an upcoming circuit-overseer visit, as
 * everyone may see them. During a visit that week's field service is planned
 * in the visit schedule rather than the regular section, and the full item
 * list is elder-only (it also holds hosts, addresses and phones) — so the
 * server exposes just when and where. NOT who is assigned: on a visit item
 * that is the brother going out in service WITH the overseer, not a conductor.
 */
export interface CoVisitFieldServiceMeeting {
  id: string;
  itemDate: string;
  startTime: string | null;
  place: string | null;
}

export interface CoVisitFieldServiceWeek {
  visit: { id: string; title: string; date: string; endDate: string | null };
  meetings: CoVisitFieldServiceMeeting[];
}

/**
 * The Memorial programme.
 *
 * One row type covers the whole sheet — the fixed parts, the brothers passing
 * the emblems, the attendants — because a line is a label, a person and a note
 * in all three. Which group it belongs to is `section`.
 */
export type MemorialSection = "programme" | "emblems" | "duty";

export interface MemorialItem {
  id: string;
  specialEventId: string;
  section: MemorialSection;
  /** Set only on the fixed programme parts; null for zones and duties. */
  partKey: string | null;
  /** What the sheet says: «Молитва за хлеб», «Левый ряд», «Стоянка». */
  label: string;
  sortOrder: number;
  publisherId: string | null;
  /** A speaker from another congregation, written by hand. */
  personText: string | null;
  /** A NUMBER, not «Песня N»: the sheet is read in whatever language. */
  songNumber: number | null;
  note: string | null;
  /**
   * A special meeting's line (R-12): how long it runs — the times of the
   * sheet follow from it. Null for the Memorial's lines and a chairman's.
   * Absent from a server before 10 December 2026.
   */
  durationMinutes?: number | null;
  deletedAt: string | null;
}

export interface MemorialSheet {
  event: {
    id: string;
    /** 'memorial' or 'special_meeting' (R-12): one sheet for both. */
    type?: string;
    date: string;
    time: string | null;
    address: string | null;
    /** Held elsewhere; with no address yet «место уточняется». */
    elsewhere?: boolean;
    theme: string | null;
    themeUrl: string | null;
    /** Null while the programme is a draft and nobody has been told. */
    publishedAt: string | null;
    /** A special meeting only (R-12): the visit it belongs to. */
    parentEventId?: string | null;
    /** The meeting of the week it stands in for; null — an extra one. */
    replacesKind?: "midweek" | "weekend" | null;
    /** The language the talk is interpreted into; null — none. */
    translateTo?: string | null;
    invitedCongregations?: string[];
    /** The week's after-meeting group cleans after it. */
    cleaningAfter?: boolean;
    note?: string | null;
  };
  items: MemorialItem[];
  /**
   * True for a reader who does not prepare it while it is a draft: no lines,
   * no theme — «the programme is being prepared» (24 September).
   */
  preparing?: boolean;
  /** False once the evening has passed: read it, do not rewrite it. */
  editable: boolean;
}

export const memorialApi = {
  /** Every Memorial on record, newest first. */
  async list(): Promise<SpecialEvent[]> {
    const { data } = await api.get<SpecialEvent[]>("/memorial");
    return data;
  },
  async sheet(id: string): Promise<MemorialSheet> {
    const { data } = await api.get<MemorialSheet>(`/memorial/${id}`);
    return data;
  },
  /** Fill an empty Memorial from last year's, or from the template. */
  async prepare(id: string): Promise<MemorialSheet> {
    const { data } = await api.post<MemorialSheet>(`/memorial/${id}/prepare`);
    return data;
  },
  async addLine(
    id: string,
    input: {
      section: MemorialSection;
      label: string;
      partKey?: string | null;
      note?: string | null;
      durationMinutes?: number | null;
    },
  ): Promise<MemorialItem> {
    const { data } = await api.post<MemorialItem>(
      `/memorial/${id}/lines`,
      input,
    );
    return data;
  },
  async updateLine(
    lineId: string,
    input: {
      label?: string;
      publisherId?: string | null;
      personText?: string | null;
      songNumber?: number | null;
      note?: string | null;
      durationMinutes?: number | null;
    },
  ): Promise<MemorialItem> {
    const { data } = await api.patch<MemorialItem>(
      `/memorial/lines/${lineId}`,
      input,
    );
    return data;
  },
  async reorder(
    id: string,
    section: MemorialSection,
    orderedIds: string[],
  ): Promise<MemorialItem[]> {
    const { data } = await api.post<MemorialItem[]>(`/memorial/${id}/reorder`, {
      section,
      orderedIds,
    });
    return data;
  },
  async removeLine(lineId: string): Promise<void> {
    await api.delete(`/memorial/lines/${lineId}`);
  },
  async restoreLine(lineId: string): Promise<void> {
    await api.post(`/memorial/lines/${lineId}/restore`);
  },
  async setTheme(
    id: string,
    theme: string | null,
    themeUrl: string | null,
  ): Promise<MemorialSheet> {
    const { data } = await api.patch<MemorialSheet>(`/memorial/${id}/theme`, {
      theme,
      themeUrl,
    });
    return data;
  },
  /** Say the sheet is ready — the one moment everyone learns at once. */
  async publish(id: string): Promise<MemorialSheet> {
    const { data } = await api.post<MemorialSheet>(`/memorial/${id}/publish`);
    return data;
  },
};

/** What the editor of a special meeting sends (special-events R-12). */
export interface SpecialMeetingInput {
  date?: string;
  time?: string | null;
  elsewhere?: boolean;
  address?: string | null;
  replacesKind?: "midweek" | "weekend" | null;
  translateTo?: string | null;
  invitedCongregations?: string[] | null;
  cleaningAfter?: boolean;
  note?: string | null;
  theme?: string | null;
}

/**
 * A branch visit's special meeting (special-events R-12): kept through its
 * own door; its programme is the Memorial's sheet (`memorialApi`).
 */
export const specialMeetingsApi = {
  async create(visitId: string, input: SpecialMeetingInput): Promise<MemorialSheet> {
    const { data } = await api.post<MemorialSheet>("/special-meetings", { visitId, ...input });
    return data;
  },
  async update(id: string, input: SpecialMeetingInput): Promise<MemorialSheet> {
    const { data } = await api.patch<MemorialSheet>(`/special-meetings/${id}`, input);
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/special-meetings/${id}`);
  },
  async restore(id: string): Promise<MemorialSheet> {
    const { data } = await api.post<MemorialSheet>(`/special-meetings/${id}/restore`);
    return data;
  },
};

/** How a person would hear of his lines of a visit. */
export type CoReach = "device" | "email" | "none" | "no_login";

export interface CoVisitPublication {
  publishedAt: string | null;
  noticedAt: string | null;
  /** An edit not yet told: when it goes. */
  dueAt: string | null;
  rows: {
    publisherId: string;
    name: string;
    reach: CoReach;
    /** What he would get now; null — nothing new for him. */
    title: string | null;
    body: string | null;
  }[];
  /**
   * People left out of `rows` for a reader who is not an elder: all they
   * hold is a shepherding call. Absent from an older server.
   */
  eldersOnly?: number;
  /** Lines with a name typed as text: nobody the app can reach. */
  textOnly: { date: string; time: string | null; kind: string; text: string }[];
}

export interface CoVisitTemplatePreview {
  /** The week has no item yet — the only week a template is laid on. */
  empty: boolean;
  source: {
    id: string;
    date: string;
    endDate: string | null;
    coFirstName: string | null;
    coLastName: string | null;
  } | null;
  total: number;
  /** Items whose weekday the new visit does not have. */
  skipped: number;
  days: { date: string; count: number }[];
}

export const coVisitItemsApi = {
  /** Hosting rotation across all visits (lunches / lunch boxes). */
  async hostStats(): Promise<CoHostStat[]> {
    const { data } = await api.get<CoHostStat[]>("/co-visit-items/host-stats");
    return data;
  },

  /** The signed-in member's own slice of upcoming CO visits (any role). */
  async mine(): Promise<MyCoVisit[]> {
    const { data } = await api.get<MyCoVisit[]>("/co-visit-items/mine");
    return data;
  },
  /** Field-service meetings of upcoming visits — visible to everyone. */
  async fieldService(): Promise<CoVisitFieldServiceWeek[]> {
    const { data } = await api.get<CoVisitFieldServiceWeek[]>(
      "/co-visit-items/field-service",
    );
    return data;
  },
  /** Where the visit's publishing stands, and who would hear what now. */
  async publication(specialEventId: string): Promise<CoVisitPublication> {
    const { data } = await api.get<CoVisitPublication>("/co-visit-items/publication", {
      params: { specialEventId },
    });
    return data;
  },
  /** Publish the week: from now on it is seen and speaks for itself. */
  async publish(specialEventId: string): Promise<{ publishedAt: string; told: number }> {
    const { data } = await api.post<{ publishedAt: string; told: number }>(
      "/co-visit-items/publish",
      { specialEventId },
    );
    return data;
  },
  /**
   * What «start from the last visit» would create for an empty visit week:
   * the source visit and how many items fall on each day (17 November 2026).
   */
  async templatePreview(specialEventId: string): Promise<CoVisitTemplatePreview> {
    const { data } = await api.get<CoVisitTemplatePreview>("/co-visit-items/template", {
      params: { specialEventId },
    });
    return data;
  },
  /** Fill the empty week from the last visit — the form of it, no person. */
  async applyTemplate(
    specialEventId: string,
  ): Promise<{ created: number; skipped: number; sourceId: string }> {
    const { data } = await api.post<{ created: number; skipped: number; sourceId: string }>(
      "/co-visit-items/template",
      { specialEventId },
    );
    return data;
  },
  async list(specialEventId: string): Promise<CoVisitItem[]> {
    const { data } = await api.get<CoVisitItem[]>("/co-visit-items", {
      params: { specialEventId },
    });
    return data;
  },
  async create(input: CoVisitItemInput): Promise<CoVisitItem> {
    const { data } = await api.post<CoVisitItem>("/co-visit-items", input);
    return data;
  },
  async update(id: string, input: CoVisitItemUpdate): Promise<CoVisitItem> {
    const { data } = await api.patch<CoVisitItem>(
      `/co-visit-items/${id}`,
      input,
    );
    return data;
  },
  /** Is the reader an elder — who sees and plans shepherding calls? */
  async reader(): Promise<{ elder: boolean }> {
    const { data } = await api.get<{ elder: boolean }>("/co-visit-items/reader");
    return data;
  },
  /** The overseer's wife does not come: clear her rows out of the week. */
  async clearWife(
    specialEventId: string,
  ): Promise<{ removed: string[]; unjoined: string[] }> {
    const { data } = await api.post<{ removed: string[]; unjoined: string[] }>(
      "/co-visit-items/clear-wife",
      { specialEventId },
    );
    return data;
  },
  /** Undo `clearWife`: exactly the rows it touched. */
  async unclearWife(
    specialEventId: string,
    done: { removed: string[]; unjoined: string[] },
  ): Promise<void> {
    // Only the two lists: the server refuses any field it does not know.
    await api.post("/co-visit-items/clear-wife/undo", {
      specialEventId,
      removed: done.removed,
      unjoined: done.unjoined,
    });
  },
  /** Put a removed item back — the same right as removing it. */
  async restore(id: string): Promise<void> {
    await api.post(`/co-visit-items/${id}/restore`);
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/co-visit-items/${id}`);
  },
};

export type CartWeekStatus = "draft" | "collecting" | "published";

export interface PartnerHint {
  partnerId: string;
  name: string;
  count: number;
  lastDate: string;
}

/** A span of a day at the stand, «HH:MM» on the half-hour. */
export interface CartSpan {
  startTime: string;
  endTime: string;
}

export interface CartPersonSpan extends CartSpan {
  id: string;
  publisherId: string | null;
  name: string;
  external: boolean;
  gender?: Gender | null;
  /** Away that day — only whoever arranges is told. */
  absent?: boolean;
  /** His card was removed since he was put on; whoever arranges only. */
  gone?: boolean;
}

export interface CartWishView extends CartSpan {
  id: string;
  publisherId: string;
  name: string;
  /** Only whoever arranges reads it. */
  withWhomNote?: string | null;
  /** Whom he chose from the list (whoever arranges reads it). */
  withPublishers?: { id: string; name: string }[];
  /** Asked after publication: a request for free time. */
  late?: boolean;
  /** Left after the last day for signing up (7 November 2026): taken, marked. */
  afterDeadline?: boolean;
  absent?: boolean;
}

export interface CartDayView extends CartSpan {
  id: string;
  date: string;
  locationId: string;
  locationName: string;
  locationKind: CartLocationKind;
  equipmentAt: string | null;
  cancellations: (CartSpan & { id: string; reason: string | null })[];
  over: boolean;
  locked: boolean;
  myRequests: (CartSpan & {
    id: string;
    withWhomNote: string | null;
    withPublishers?: { id: string; name: string }[];
  })[];
  mine: (CartSpan & { id: string })[];
  wishes?: CartWishView[];
  plan?: CartPersonSpan[];
  warnings?: {
    alone: CartSpan[];
    brotherSister: CartSpan[];
    longDay: { name: string; minutes: number }[];
    /** A convention, an assembly or the Memorial that very day; older servers say nothing. */
    events?: { type: string | null; title: string }[];
  };
}

export interface CartWeekView {
  id: string;
  weekStartDate: string;
  status: CartWeekStatus;
  signupUntil: string | null;
  canManage: boolean;
  canApply: boolean;
  memo: string | null;
  days: CartDayView[];
}

export interface BuildCartWeekInput {
  weekStartDate: string;
  startTime: string;
  endTime: string;
  daysOfWeek: number[];
  locationIds: string[];
}

export interface CartStanding {
  publisherId: string;
  pioneer: boolean;
  missedWeeks: number;
  recentDays: number;
  lastDate: string | null;
}

export interface CartArchive {
  from: string;
  to: string;
  days: {
    date: string;
    place: string;
    kind: CartLocationKind;
    people: { name: string; startTime: string; endTime: string }[];
    minutes: number;
  }[];
  totals: {
    days: number;
    minutes: number;
    people: number;
    byPlace: { place: string; days: number; minutes: number }[];
    calledOff: {
      date: string;
      place: string;
      startTime: string;
      endTime: string;
      reason: string | null;
    }[];
  };
}

export interface CartCopySource {
  weekStartDate: string;
  days: { weekday: number; locationName: string; startTime: string; endTime: string }[];
}

/** Where the section begins, and the nearest open sign-up of this reader. */
export interface CartNearest {
  weekStartDate: string | null;
  signup: { weekStartDate: string; signupUntil: string | null; asked: boolean } | null;
}

export const cartWeeksApi = {
  async nearest(): Promise<CartNearest> {
    const { data } = await api.get<CartNearest>("/cart-weeks/nearest");
    return data;
  },
  /** The last day for signing up, moved while sign-up is open; null — none. */
  async setSignupUntil(id: string, signupUntil: string | null): Promise<void> {
    await api.patch(`/cart-weeks/${id}/signup-until`, { signupUntil });
  },
  async getWeek(weekStart: string): Promise<CartWeekView | null> {
    const { data } = await api.get<CartWeekView | null>("/cart-weeks", {
      params: { weekStart },
    });
    return data || null;
  },
  async build(
    input: BuildCartWeekInput,
  ): Promise<{ id: string; added?: number; skippedPast?: number }> {
    const { data } = await api.post<{ id: string; added?: number; skippedPast?: number }>(
      "/cart-weeks",
      input,
    );
    return data;
  },
  async copy(weekStartDate: string): Promise<{ added: number; skippedPast?: number }> {
    const { data } = await api.post<{ added: number; skippedPast?: number }>(
      "/cart-weeks/copy",
      { weekStartDate },
    );
    return data;
  },
  /** What «Повторить прошлую неделю» would bring here, or null. */
  async copySource(weekStart: string): Promise<CartCopySource | null> {
    const { data } = await api.get<CartCopySource | "" | null>(
      "/cart-weeks/copy-source",
      { params: { weekStart } },
    );
    return data && typeof data === "object" && "weekStartDate" in data ? data : null;
  },
  async open(id: string, signupUntil?: string): Promise<void> {
    await api.post(`/cart-weeks/${id}/open`, signupUntil ? { signupUntil } : {});
  },
  async publish(id: string): Promise<void> {
    await api.post(`/cart-weeks/${id}/publish`);
  },
  async suggest(id: string): Promise<{ added: number }> {
    const { data } = await api.post<{ added: number }>(`/cart-weeks/${id}/suggest`);
    return data;
  },
  async standing(id: string): Promise<Record<string, CartStanding>> {
    const { data } = await api.get<Record<string, CartStanding>>(
      `/cart-weeks/${id}/standing`,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/cart-weeks/${id}`);
  },
  /** «Отменить» after deleting a week nobody asked for: the very week. */
  async undeleteWeek(id: string): Promise<void> {
    await api.post(`/cart-weeks/${id}/restore`);
  },
  async setMemo(memo: string | null): Promise<void> {
    await api.put("/cart-weeks/memo", { memo });
  },
  async archive(from?: string, to?: string): Promise<CartArchive> {
    const { data } = await api.get<CartArchive>("/cart-weeks/archive", {
      params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
    });
    return data;
  },
  /** «С кем»: whom the stand is open to — names only. */
  async partners(): Promise<{ id: string; name: string }[]> {
    const { data } = await api.get<{ id: string; name: string }[]>(
      "/cart-weeks/partners",
    );
    return data;
  },
  async pairings(weeks?: number): Promise<Record<string, PartnerHint[]>> {
    const { data } = await api.get<Record<string, PartnerHint[]>>(
      "/cart-weeks/pairings",
      { params: weeks ? { weeks } : {} },
    );
    return data;
  },
  async request(
    dayId: string,
    span: CartSpan & { withWhomNote?: string; withPublisherIds?: string[] },
  ): Promise<void> {
    await api.post(`/cart/days/${dayId}/requests`, span);
  },
  async withdraw(requestId: string): Promise<void> {
    await api.delete(`/cart/requests/${requestId}`);
  },
  async assign(
    dayId: string,
    body: CartSpan & { publisherId?: string; externalName?: string },
  ): Promise<void> {
    await api.post(`/cart/days/${dayId}/assignments`, body);
  },
  async changeTime(assignmentId: string, span: CartSpan): Promise<void> {
    await api.patch(`/cart/assignments/${assignmentId}`, span);
  },
  async unassign(assignmentId: string): Promise<void> {
    await api.delete(`/cart/assignments/${assignmentId}`);
  },
  async cancelMine(assignmentId: string): Promise<void> {
    await api.delete(`/cart/assignments/${assignmentId}/mine`);
  },
  async dayHours(dayId: string, span: CartSpan): Promise<void> {
    await api.patch(`/cart/days/${dayId}`, span);
  },
  async deleteDay(dayId: string): Promise<void> {
    await api.delete(`/cart/days/${dayId}`);
  },
  /** «Отменить» after deleting a day of the layout: the very day. */
  async undeleteDay(dayId: string): Promise<void> {
    await api.post(`/cart/days/${dayId}/restore`);
  },
  async cancelDay(
    dayId: string,
    body: Partial<CartSpan> & { reason?: string },
  ): Promise<void> {
    await api.post(`/cart/days/${dayId}/cancel`, body);
  },
  async restore(cancellationId: string): Promise<void> {
    await api.delete(`/cart/cancellations/${cancellationId}`);
  },
};

export type PublisherStatus = "active" | "irregular" | "inactive";

export interface AccessSummary {
  hasAccess: boolean;
  email: string | null;
  /** What this person types to sign in. */
  loginName: string | null;
  /** What it would be if generated from the card now — the starting point. */
  suggestedLoginName: string;
  isActive: boolean | null;
  role: "admin" | "elder" | "ministerial_servant" | "publisher" | null;
  lastLoginAt: string | null;
  canViewPrivateData: boolean | null;
  /**
   * Present ONLY in the answer to granting access or asking for a fresh code —
   * never when simply reading the card. Only a hash of it is stored, so this
   * is the one moment it can be shown.
   */
  inviteCode?: string;
  /** Where the letter went, or null when there was nowhere to send it. */
  inviteSentTo?: string | null;
  inviteExpiresAt?: string;
  /**
   * An invitation still waiting to be used, if any — present every time the
   * card is read, unlike inviteCode.
   *
   * «Invited yesterday, not got round to it» and «the code expired, issue
   * another» used to look identical from here: an account with no last login.
   */
  invitePendingUntil?: string | null;
  /** Whether a password has ever been set — i.e. whether they ever got in. */
  hasPassword?: boolean;
  /**
   * The last time this account was turned away at the door, if that was
   * after the last time it got in — and which of four reasons. Null when
   * there is none; absent from a server that does not record it yet.
   */
  lastFailedLoginAt?: string | null;
  lastFailedLoginReason?: string | null;
  /** Where the account is signed in right now. Absent from an older server. */
  signedIn?: SignedInPlace[];
}

export interface GrantAccessInput {
  email?: string;
  /** Correct the generated name before anybody is told what it is. */
  loginName?: string;
  /**
   * Also write this address onto the publisher's card — asked for, never
   * assumed: a mailbox borrowed for one letter is not somebody's contact
   * address, and the card's address is what the elders read as one.
   */
  saveEmailToCard?: boolean;
  password?: string;
  isAdmin?: boolean;
  /** When true, create the account without a password and email an
   * invitation link so the person sets their own password. */
  sendInvite?: boolean;
}

export interface UpdateAccessInput {
  /** Where letters go — may be an address another account also uses. */
  email?: string;
  /** What this person types to sign in. The old name stops working at once. */
  loginName?: string;
  password?: string;
  isAdmin?: boolean;
  isActive?: boolean;
  canViewPrivateData?: boolean;
}

/**
 * WHY a badge says what it says — worked out beside the rule itself, so the
 * explanation cannot drift from the decision.
 */
export interface StatusReasons {
  status: PublisherStatus;
  windowFrom: string | null;
  windowTo: string | null;
  expected: number;
  served: number;
  startMonth: string | null;
  restarted: boolean;
  sixthSilentMonth: string | null;
  sixthSilentServiceYear: number | null;
  manuallyOverridden: boolean;
}

/** Answer of GET /publishers/:id/removal-impact. */
export interface RemovalImpact {
  account: {
    active: boolean;
    role: UserRole;
    closable: boolean;
    /** Why it cannot be closed (OWNER_PROTECTED, LAST_ACTIVE_ADMIN, …). */
    refusal: string | null;
  } | null;
  responsibilities: string[];
}

/** A spell of regular, special or missionary pioneering (30 October 2026). */
export interface PioneerHistorySpell {
  id: string;
  kind: PioneerType;
  /** YYYY-MM */
  start: string;
  /** YYYY-MM; null for the spell running now — it follows the card. */
  end: string | null;
  months: number;
  /** Point 9: the day the elders decided, and the day it was taken back. */
  noQuotaDecidedOn?: string | null;
  noQuotaEndedOn?: string | null;
}

export interface PioneerHistory {
  /** Newest first. */
  spells: PioneerHistorySpell[];
  /** Every permanent month, counted once, up to this month. */
  totalMonths: number;
  /** The earliest month the app knows of. */
  knownFrom: string | null;
  /** Points 1 and 2 of point 9, as far as the app knows. */
  eligibility?: {
    age: number | null;
    ageOk: boolean;
    servedMonths: number;
    yearsOk: boolean;
    knownFrom: string | null;
    eligible: boolean;
  };
}

export interface PastPioneerSpellInput {
  kind: PioneerType;
  start: string;
  end: string;
}

export const publishersApi = {
  /** "These contacts are still correct" — for a publisher who doesn't use the app. */
  async confirmContacts(id: string): Promise<Publisher> {
    const { data } = await api.post<Publisher>(
      `/publishers/${id}/contacts/confirm`,
    );
    return data;
  },
  async list(params?: {
    search?: string;
    limit?: number;
    offset?: number;
    includeRemoved?: boolean;
  }): Promise<Paginated<Publisher>> {
    const { data } = await api.get<Paginated<Publisher>>("/publishers", {
      params,
    });
    return data;
  },
  /**
   * Names-only roster (id + displayName) for resolving assignment names on
   * schedules. Open to every member; rows carry ONLY those two fields even
   * though they are typed as Publisher for drop-in use in name maps.
   */
  async roster(): Promise<{ data: Publisher[] }> {
    const { data } = await api.get<{ data: Publisher[] }>("/publishers/roster");
    return data;
  },
  async getById(id: string): Promise<Publisher> {
    const { data } = await api.get<Publisher>(`/publishers/${id}`);
    return data;
  },
  async explainStatus(id: string): Promise<StatusReasons> {
    const { data } = await api.get<StatusReasons>(
      `/publishers/${id}/status-explained`,
    );
    return data;
  },
  async create(input: CreatePublisherInput): Promise<Publisher> {
    const { data } = await api.post<Publisher>(
      "/publishers",
      cleanPayload(input),
    );
    return data;
  },
  async update(id: string, input: UpdatePublisherInput): Promise<Publisher> {
    const { data } = await api.patch<Publisher>(
      `/publishers/${id}`,
      cleanPayload(input),
    );
    return data;
  },
  /** What marking the card departed would take with it (23 October 2026). */
  async removalImpact(id: string): Promise<RemovalImpact> {
    const { data } = await api.get<RemovalImpact>(
      `/publishers/${id}/removal-impact`,
    );
    return data;
  },
  /** The pioneer kind was written down wrong: corrected for all its months. */
  /** The pioneer history on the card: every permanent spell and the sum. */
  async pioneerHistory(id: string): Promise<PioneerHistory> {
    const { data } = await api.get<PioneerHistory>(
      `/publishers/${id}/pioneer-history`,
    );
    return data;
  },
  /**
   * What ending his pioneering with this last month would meet: months
   * already sent with him on a pioneer line, and later reports with hours.
   */
  async pioneerEndImpact(
    id: string,
    lastMonth: string,
  ): Promise<{ sentAsPioneer: string[]; reportedHours: string[] }> {
    const { data } = await api.get<{
      sentAsPioneer: string[];
      reportedHours: string[];
    }>(`/publishers/${id}/pioneer-end-impact`, { params: { lastMonth } });
    return data;
  },
  /** Point 9: he serves without the hours requirement from this decision. */
  async setPioneerNoQuota(id: string, decidedOn: string): Promise<PioneerHistory> {
    const { data } = await api.put<PioneerHistory>(
      `/publishers/${id}/pioneer-no-quota`,
      { decidedOn },
    );
    return data;
  },
  /** The decision taken back: this year stays free, then the norm returns. */
  async endPioneerNoQuota(id: string): Promise<PioneerHistory> {
    const { data } = await api.delete<PioneerHistory>(
      `/publishers/${id}/pioneer-no-quota`,
    );
    return data;
  },
  /** A past spell, copied in from the paper S-21 (the secretary). */
  async addPastPioneerSpell(
    id: string,
    input: PastPioneerSpellInput,
  ): Promise<PioneerHistory> {
    const { data } = await api.post<PioneerHistory>(
      `/publishers/${id}/pioneer-history`,
      input,
    );
    return data;
  },
  async updatePastPioneerSpell(
    id: string,
    spellId: string,
    input: PastPioneerSpellInput,
  ): Promise<PioneerHistory> {
    const { data } = await api.patch<PioneerHistory>(
      `/publishers/${id}/pioneer-history/${spellId}`,
      input,
    );
    return data;
  },
  async removePastPioneerSpell(
    id: string,
    spellId: string,
  ): Promise<PioneerHistory> {
    const { data } = await api.delete<PioneerHistory>(
      `/publishers/${id}/pioneer-history/${spellId}`,
    );
    return data;
  },
  /** «Отменить» after removing a past spell: the same months come back. */
  async restorePastPioneerSpell(
    id: string,
    spellId: string,
  ): Promise<PioneerHistory> {
    const { data } = await api.post<PioneerHistory>(
      `/publishers/${id}/pioneer-history/${spellId}/restore`,
    );
    return data;
  },
  /**
   * A student starts to report (R-41): the same card becomes an unbaptized
   * publisher's, ministry from the month of the first report.
   */
  async becomePublisher(id: string, firstReportMonth: string): Promise<Publisher> {
    const { data } = await api.post<Publisher>(
      `/publishers/${id}/become-publisher`,
      { firstReportMonth },
    );
    return data;
  },
  async correctPioneerKind(
    id: string,
    pioneerType: PioneerType,
  ): Promise<Publisher> {
    const { data } = await api.post<Publisher>(
      `/publishers/${id}/pioneer-kind-correction`,
      { pioneerType },
    );
    return data;
  },
  async remove(
    id: string,
    body: {
      reason: RemovalReason;
      date?: string;
      note?: string;
    },
  ): Promise<Publisher> {
    const { data } = await api.post<Publisher>(
      `/publishers/${id}/remove`,
      body,
    );
    return data;
  },
  async restore(id: string): Promise<Publisher> {
    const { data } = await api.post<Publisher>(`/publishers/${id}/restore`);
    return data;
  },
  async purge(id: string): Promise<void> {
    await api.delete(`/publishers/${id}`);
  },
  async overrideStatus(
    id: string,
    status: PublisherStatus,
  ): Promise<Publisher> {
    const { data } = await api.patch<Publisher>(`/publishers/${id}/status`, {
      status,
    });
    return data;
  },
  async clearOverride(id: string): Promise<Publisher> {
    const { data } = await api.delete<Publisher>(
      `/publishers/${id}/status-override`,
    );
    return data;
  },
  async getAccess(id: string): Promise<AccessSummary> {
    const { data } = await api.get<AccessSummary>(`/publishers/${id}/access`);
    return data;
  },
  async grantAccess(
    id: string,
    input: GrantAccessInput,
  ): Promise<AccessSummary> {
    const { data } = await api.post<AccessSummary>(
      `/publishers/${id}/access`,
      input,
    );
    return data;
  },
  async updateAccess(
    id: string,
    input: UpdateAccessInput,
  ): Promise<AccessSummary> {
    const { data } = await api.patch<AccessSummary>(
      `/publishers/${id}/access`,
      input,
    );
    return data;
  },
  /** Call back an invitation that has not been used, without issuing another. */
  async revokeInvite(id: string): Promise<AccessSummary> {
    const { data } = await api.post<AccessSummary>(
      `/publishers/${id}/access/revoke-invite`,
    );
    return data;
  },
  /**
   * Issue a fresh code — and say whether a letter should go with it.
   *
   * `post` omitted means yes, which is what every older caller expects.
   */
  async resendInvite(id: string, post?: boolean): Promise<AccessSummary> {
    const { data } = await api.post<AccessSummary>(
      `/publishers/${id}/access/resend-invite`,
      post === undefined ? {} : { post },
    );
    return data;
  },
};

export interface GroupVisitRow {
  serviceGroupId: string;
  name: string;
  visitsThisYear: number;
  /** Already made — planned ones excluded. Absent from an older server. */
  madeThisYear?: number;
  lastVisitDate: string | null;
  lastVisitBy: string | null;
  nextVisitDate: string | null;
  /** The visits of the year asked about, oldest first. */
  visitsInYear?: { date: string; by: string | null }[];
}

/** Which groups the service overseer has visited, and which still wait. */
export const serviceOverseerApi = {
  async groupVisits(serviceYear?: number) {
    const { data } = await api.get<{
      serviceYear: number;
      /** The year of the oldest visit on record. */
      earliestYear?: number;
      groups: GroupVisitRow[];
    }>("/service-overseer/group-visits", {
      params: serviceYear ? { serviceYear } : undefined,
    });
    return data;
  },
};

export const serviceGroupsApi = {
  async list(params?: {
    search?: string;
    includeRemoved?: boolean;
  }): Promise<Paginated<ServiceGroup>> {
    const { data } = await api.get<Paginated<ServiceGroup>>("/service-groups", {
      params,
    });
    return data;
  },
  async getById(id: string): Promise<ServiceGroup> {
    const { data } = await api.get<ServiceGroup>(`/service-groups/${id}`);
    return data;
  },
  async getPublishers(id: string): Promise<Paginated<Publisher>> {
    const { data } = await api.get<Paginated<Publisher>>(
      `/service-groups/${id}/publishers`,
    );
    return data;
  },
  async addPublishers(id: string, publisherIds: string[]): Promise<void> {
    await api.post(`/service-groups/${id}/publishers`, { publisherIds });
  },
  async removePublisher(id: string, publisherId: string): Promise<void> {
    await api.delete(`/service-groups/${id}/publishers/${publisherId}`);
  },
  async create(input: CreateServiceGroupInput): Promise<ServiceGroup> {
    const { data } = await api.post<ServiceGroup>(
      "/service-groups",
      cleanPayload(input),
    );
    return data;
  },
  async update(
    id: string,
    input: UpdateServiceGroupInput,
  ): Promise<ServiceGroup> {
    const { data } = await api.patch<ServiceGroup>(
      `/service-groups/${id}`,
      cleanPayload(input),
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/service-groups/${id}`);
  },
  /** What removing the group touches in field service (24 October 2026). */
  async removalImpact(
    id: string,
  ): Promise<{ slots: number; drafts: number; published: number }> {
    const { data } = await api.get<{
      slots: number;
      drafts: number;
      published: number;
    }>(`/service-groups/${id}/removal-impact`);
    return data;
  },
  async restore(id: string): Promise<ServiceGroup> {
    const { data } = await api.post<ServiceGroup>(
      `/service-groups/${id}/restore`,
    );
    return data;
  },
};

// ---------- Special events ----------

export interface SpecialEvent {
  id: string;
  congregationId: string;
  title: string;
  /**
   * An event for the invited only (lib/invitations.ts): how many are
   * invited — sent to those who keep the events, absent for anyone else.
   */
  invitedCount?: number | null;
  /** An event for the invited only: whether it is this person's invitation. */
  invited?: boolean;
  type: string | null;
  date: string;
  endDate: string | null;
  time: string | null;
  timeEnd: string | null;
  address: string | null;
  /**
   * Somewhere other than the hall; with no address yet «место уточняется»,
   * never the hall's address (27 November 2026). Absent from an older server.
   */
  elsewhere?: boolean;
  mapUrl: string | null;
  programUrl: string | null;
  /**
   * What a circuit visit has actually done to each meeting of its week
   * (25 October 2026). null for a visit saved before this was kept.
   */
  programmeApplied?: { midweek: boolean; weekend: boolean } | null;
  note: string | null;
  coFirstName: string | null;
  coLastName: string | null;
  coWifeName: string | null;
  /**
   * A circuit overseer's visit: his wife comes on THIS visit. Her outings
   * and «together with his wife» exist only then (18 November 2026). Absent
   * from a server older than that.
   */
  coWifeComes?: boolean;
  coRole: string | null;
  coAccommodationAddress: string | null;
  coAccommodationPublisherId: string | null;
  coMidweekDow: number | null;
  replacesMeeting: boolean;
  /**
   * Как идёт встреча собрания в день события — у визита представителя
   * филиала и «Другого»: как обычно, с изменениями, встречи нет («none» —
   * это и есть replacesMeeting).
   */
  meetingMode?: MeetingMode;
  /** A campaign only: auxiliary pioneers may take 15 hours in its months. */
  auxReducedHours?: boolean;
  /** «С изменениями»: что меняется, время и место встречи в этот день. */
  meetingNote?: string | null;
  meetingTime?: string | null;
  meetingAddress?: string | null;
  /** The Memorial's programme is out (null — still a draft). */
  memorialPublishedAt?: string | null;
  /**
   * A branch visit's special meeting (R-12, type 'special_meeting'): the
   * visit it belongs to, the meeting it stands in for (null — an extra one),
   * the language of the interpretation, the congregations invited, whether
   * the week's group cleans after it. Absent from older servers.
   */
  parentEventId?: string | null;
  replacesKind?: "midweek" | "weekend" | null;
  translateTo?: string | null;
  invitedCongregations?: string[] | null;
  cleaningAfter?: boolean;
  /** A circuit overseer's visit: null while its week is a draft. */
  coPublishedAt?: string | null;
  createdAt: string;
  /**
   * A general cleaning done (cleaning R-12): when, and what ran out. Missing
   * from servers before 5 December 2026.
   */
  cleaningDoneAt?: string | null;
  cleaningShortage?: string | null;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CreateSpecialEventInput {
  /** A campaign only (29 October 2026). */
  auxReducedHours?: boolean;
  /** The Memorial held elsewhere (27 November 2026). */
  elsewhere?: boolean;
  title: string;
  type?: string;
  date: string;
  endDate?: string;
  time?: string;
  timeEnd?: string;
  address?: string;
  mapUrl?: string;
  programUrl?: string;
  note?: string;
  coFirstName?: string;
  coLastName?: string;
  coWifeName?: string | null;
  coWifeComes?: boolean;
  coRole?: string | null;
  coAccommodationAddress?: string;
  coAccommodationPublisherId?: string | null;
  coMidweekDow?: number;
  replacesMeeting?: boolean;
  meetingMode?: MeetingMode;
  meetingNote?: string | null;
  meetingTime?: string | null;
  meetingAddress?: string | null;
}

export type MeetingMode = "usual" | "changed" | "none";

/**
 * A change to an event. `null` CLEARS a field; a key left out stays as it is.
 * The form used to turn an emptied field into «left out», so a time, an end
 * day, an address or a note, once written, could never be taken away again —
 * saving said nothing and kept the old value.
 */
export type UpdateSpecialEventInput = {
  [K in keyof CreateSpecialEventInput]?: CreateSpecialEventInput[K] | null;
} & {
  /** Tell a new title, note or programme link too (28 December 2026). */
  tell?: boolean;
};

export type CircuitOverseerRole = "overseer" | "substitute";

export interface CircuitOverseer {
  id: string;
  congregationId: string;
  firstName: string;
  lastName: string;
  wifeName: string | null;
  role: CircuitOverseerRole;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCircuitOverseerInput {
  firstName: string;
  lastName: string;
  wifeName?: string | null;
  role?: CircuitOverseerRole;
  isPrimary?: boolean;
}

export type UpdateCircuitOverseerInput = Partial<CreateCircuitOverseerInput>;

function cleanEventPayload(
  input: CreateSpecialEventInput | UpdateSpecialEventInput,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).filter(([, v]) => v !== "" && v !== undefined),
  );
}

export interface Absence {
  id: string;
  congregationId: string;
  publisherId: string;
  /**
   * Поездка «От нас», из которой следует это отсутствие.
   *
   * Null — человек завёл его сам. Номер поездки означает, что убрать его
   * отдельно нельзя: брат в этот день у чужого собрания, и отменять надо
   * поездку.
   */
  talkExchangeId?: string | null;
  /** The pioneer school's duty this absence comes from — the reason itself. */
  pioneerSchoolDutyId?: string | null;
  /**
   * The event for the invited it comes from (19 November 2026): the Kingdom
   * Ministry School marks its brothers away. Changed with the event only.
   */
  specialEventId?: string | null;
  /** That event's kind, sent with it so the reason can be named. */
  specialEventType?: string | null;
  startDate: string;
  endDate: string | null;
  note: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  publisher?: {
    id: string;
    displayName: string;
    firstName: string;
    lastName: string;
  } | null;
}

export interface CreateAbsenceInput {
  publisherId: string;
  startDate: string;
  endDate?: string;
  note?: string;
}

export type UpdateAbsenceInput = Partial<CreateAbsenceInput>;

export type MyAssignmentKind =
  | "meeting"
  | "duty"
  | "cleaning"
  | "cart"
  | "field_service"
  | "outgoing_talk"
  | "talk_exchange_attention"
  | "co_lunch"
  /** The lunch bag one brings for the guest speaker (26 October 2026). */
  | "guest_lunch"
  /**
   * The annual meeting of the elders with the pioneers (30 October 2026):
   * `label` «invited» or «conduct»; `partnerName` — who conducts it.
   */
  | "pioneer_meeting"
  /**
   * A day he serves at the pioneer school (19 November 2026): `label` the
   * school's title, `schoolDuties` his duties of the day.
   */
  | "pioneer_school";

export interface MyAssignmentItem {
  kind: MyAssignmentKind;
  /**
   * The same assignment's id in the server's agenda, or its first part —
   * Home ties «изменено» to its rows by it (lib/home-changes.ts). Missing
   * from servers before 9 November 2026.
   */
  agendaId?: string;
  /** A part's whole text, when its title keeps only the beginning (23.11.2026). */
  text?: string;
  sortDate: string;
  weekStartDate?: string;
  dayOfWeek?: number;
  date?: string;
  eventType?: string;
  time?: string;
  timeEnd?: string;
  endTime?: string;
  label: string;
  /** Duty slot number (microphones are numbered 1..n on screen). */
  slotIndex?: number;
  windows?: number[];
  thoroughPlannedAt?: string;
  /**
   * The weekly cleaning marked «Убрано» (cleaning R-14): when. Shown done
   * everywhere it is shown (12 December 2026).
   */
  doneAt?: string;
  location?: string;
  mapUrl?: string;
  congregationName?: string;
  asAssistant?: boolean;
  /**
   * The weekend's closing prayer (R-87): «second» — his only if the guest
   * speaker does not stay; «free» — the guest stays; «too» — he gives the
   * talk and prays at the end.
   */
  closingPrayer?: 'second' | 'free' | 'too';
  /** The other person in a pair, by name. */
  partnerName?: string;
  /**
   * The same people one by one where there may be two — those who conduct
   * the meeting with the pioneers (9 November 2026).
   */
  partnerNames?: string[];
  /** Field-service visit: he comes as the service overseer's assistant. */
  asOverseerAssistant?: boolean;
  /** Field-service visit: whose group is being visited. */
  groupName?: string;
  /** This field-service meeting IS the service overseer's visit. */
  serviceOverseerVisit?: boolean;
  /** Field-service visit: the other man of the pair, by name. */
  visitWithName?: string;
  /** Field service: the meeting's notice for everyone. */
  notice?: string | null;
  note?: string;
  partKey?: string;
  partOrder?: number;
  /** Pioneer school: his duties of the day (`slot` 1-based where numbered). */
  schoolDuties?: { type: string; slot?: number; label?: string }[];
}

export interface MyAssignmentsResponse {
  publisherId: string | null;
  items: MyAssignmentItem[];
}

export interface MyPublisherLite {
  id: string;
  displayName: string;
  firstName: string;
  lastName: string;
  pioneerType: string | null;
  /** Own appointment — not private; the roster shows it to everyone anyway. */
  appointment: string | null;
  /** Own: 'brother' | 'sister' — the application's words follow it. Absent from older servers. */
  gender?: string | null;
  serviceGroupId: string | null;
  /** Own contacts — the publisher keeps these up to date themselves. */
  mobilePhone: string | null;
  email: string | null;
  address: string | null;
  /** Own wish: the home is not on the territory map (R-75); absent from an older server. */
  homeOffMap?: boolean;
  /** Yearly check: when the contacts were last confirmed, and by whom. */
  contactsConfirmedAt: string | null;
  contactsConfirmedByUserId: string | null;
  contactsConfirmedByName: string | null;
}

export interface MyPublisherIdentityResponse {
  publisher: MyPublisherLite | null;
}

export interface BackupStatus {
  available: boolean;
  count: number;
  latest: { name: string; size: number; modifiedAt: string } | null;
}

/** One failure met in the app, as the journal keeps it (server ClientError). */
export interface ClientErrorRow {
  id: string;
  day: string;
  platform: string;
  appCommit: string | null;
  route: string;
  role: string | null;
  source: 'screen' | 'uncaught';
  message: string;
  stack: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
  /** Which event caught it; null from older builds (15 November 2026). */
  event?: "error" | "rejection" | "handler" | "screen" | null;
  /** Whether the device thought it was online; null: not told. */
  online?: boolean | null;
  /** The file and line the browser names. */
  place?: string | null;
  /** Seconds from the app's start. */
  sinceStartS?: number | null;
  /** A request that did not get through — the network's, not the app's. */
  network?: boolean;
}

export const clientErrorsApi = {
  /** Admin only — the last thirty days, the latest first. */
  async list(): Promise<ClientErrorRow[]> {
    const { data } = await api.get<ClientErrorRow[]>("/client-errors");
    return data;
  },
};

// ── «Договориться о подготовке» (10 November 2026) ─────────────────────

export interface PairAgreementView {
  status: "proposed" | "agreed" | "declined";
  /** after | before | service | self */
  kind: string;
  date: string | null;
  time: string | null;
  meeting: "midweek" | "weekend" | null;
  proposedByMe: boolean;
  proposedAt: string;
  answeredAt: string | null;
}


export const backupsApi = {
  /** Admin only — status of the encrypted DB backups produced by the cron. */
  async status(): Promise<BackupStatus> {
    const { data } = await api.get<BackupStatus>("/admin/backups");
    return data;
  },
  /** Admin only — fetch one encrypted backup file as a Blob (web download). */
  async download(name: string): Promise<Blob> {
    const { data } = await api.get(
      `/admin/backups/${encodeURIComponent(name)}`,
      { responseType: "blob" },
    );
    return data as Blob;
  },
};

/** Weeks where the signed-in publisher has something on (week drawer marks). */
export interface MyWeekMarks {
  weekStartDate: string;
  midweekParts: boolean;
  midweekDuties: boolean;
  weekendParts: boolean;
  weekendDuties: boolean;
  cleaning: boolean;
  fieldService: boolean;
}

/** What a person hears about; every category is on unless switched off. */
export interface NotificationPreferences {
  assignments: boolean;
  ministry: boolean;
  cleaning: boolean;
  reports: boolean;
  admin: boolean;
  /** The congregation's events: new, changed, cancelled, and the evening before. */
  events: boolean;
}

export type NotificationCategory = keyof NotificationPreferences;

/**
 * Categories nobody can switch off: one's own assignments and one's group's
 * cleaning (notifications R-37, 6 December 2026). The server holds the same
 * list (ALWAYS_ON_CATEGORIES); the gate compares them. One per line, quoted.
 */
export const ALWAYS_ON_CATEGORIES: readonly NotificationCategory[] = [
  'assignments',
  'cleaning',
];

/**
 * What is waiting for the signed-in person — contacts to confirm, tasks that
 * are due. Not to be confused with PendingAttendance, which is about meetings
 * whose figure has not been entered. The report is NOT here: it has a card of
 * its own on the home screen. A task carries the title a brother gave it.
 */
export interface MePendingItem {
  /** 'aux_application': an application waiting for this brother's answer (29 October 2026); `title` is the applicant's name. */
  /** 'territory_review': «не посещать» addresses up for review (12 November 2026); `title` is how many. */
  kind:
    | "contacts"
    | "task"
    | "aux_application"
    | "territory"
    | "territory_review"
    // The weekly cleaning (cleaning R-03, R-05, 5 December 2026): «choose the
    // day» for the group's leaders, empty weeks for the coordinator.
    | "cleaning_day"
    | "cleaning_gaps"
    // No general cleaning before the Memorial / in the coming year (R-13).
    | "cleaning_general_missing";
  id?: string;
  title?: string;
  /** A task the app raised: its kind and period, from which its name is written. */
  taskKind?: string | null;
  taskPeriod?: string | null;
  dueOn: string | null;
  overdue: boolean;
}

export interface MePending {
  items: MePendingItem[];
  /** How many did not fit under the server's ceiling. */
  more: number;
}

/** One thing the app told me — see the server's InboxService. */
export interface InboxItem {
  id: string;
  title: string;
  body: string;
  /** What a tap opens: the payload the notification itself carried. */
  data: Record<string, unknown>;
  kind: string;
  at: string;
  /** Whether any device of mine took it. */
  delivered: boolean;
}

export interface Inbox {
  /** Up to when I have read the list; null when never opened. */
  seenAt: string | null;
  items: InboxItem[];
}

/**
 * The person's calendar subscription (server: /me/calendar-feed, 8 November
 * 2026). `url` is the secret link a phone's calendar reads; `webcalUrl` the
 * same link for a one-tap subscribe on Apple devices.
 */
export interface CalendarFeedOptions {
  mine: boolean;
  events: boolean;
  names: boolean;
}
export interface CalendarFeedView {
  connected: boolean;
  url: string | null;
  webcalUrl: string | null;
  options: CalendarFeedOptions;
  createdAt: string | null;
  lastFetchedAt: string | null;
  /** google, apple, outlook or other — as far as the calendar's request said. */
  lastClient: string | null;
  /** Why it stopped when it was switched off for the person, e.g. sessions_ended. */
  revokedReason: string | null;
}

export const meApi = {
  /** What changed in one's own coming assignments since Home was last seen. */
  async agendaChanges(): Promise<AgendaChanges> {
    const { data } = await api.get<AgendaChanges>("/me/agenda/changes");
    return data;
  },
  /** Home was seen: the marks go out on every device. */
  async agendaSeen(): Promise<void> {
    await api.post("/me/agenda/seen");
  },
  async calendarFeed(): Promise<CalendarFeedView> {
    const { data } = await api.get<CalendarFeedView>("/me/calendar-feed");
    return data;
  },
  /** Connects, or returns the link already there. */
  async connectCalendarFeed(): Promise<CalendarFeedView> {
    const { data } = await api.post<CalendarFeedView>("/me/calendar-feed");
    return data;
  },
  async rotateCalendarFeed(): Promise<CalendarFeedView> {
    const { data } = await api.post<CalendarFeedView>(
      "/me/calendar-feed/rotate",
    );
    return data;
  },
  async setCalendarFeedOptions(
    patch: Partial<CalendarFeedOptions>,
  ): Promise<CalendarFeedView> {
    const { data } = await api.patch<CalendarFeedView>(
      "/me/calendar-feed",
      patch,
    );
    return data;
  },
  async disconnectCalendarFeed(): Promise<CalendarFeedView> {
    const { data } = await api.delete<CalendarFeedView>("/me/calendar-feed");
    return data;
  },
  /** «Мои уведомления»: what I was told lately, newest first. */
  async inbox(): Promise<Inbox> {
    const { data } = await api.get<Inbox>("/me/inbox");
    return data;
  },
  /** I have opened the list — the dot on the bell goes out everywhere. */
  async inboxSeen(): Promise<void> {
    await api.post("/me/inbox/seen");
  },
  async pending(): Promise<MePending> {
    const { data } = await api.get<MePending>("/me/pending");
    return data;
  },
  /** «Отправить пробное»: one notification to my own devices, now. */
  async testNotification(device: {
    token?: string | null;
    endpoint?: string | null;
  }): Promise<NotificationTestResult> {
    const { data } = await api.post<NotificationTestResult>(
      "/me/notifications/test",
      // The device that asks, so the answer comes to IT.
      {
        ...(device.token ? { token: device.token } : {}),
        ...(device.endpoint ? { endpoint: device.endpoint } : {}),
      },
    );
    return data;
  },
  /** How often my own assignments are recalled. */
  async reminderLadder(): Promise<{ ladder: ReminderLadder }> {
    const { data } = await api.get<{ ladder: ReminderLadder }>(
      "/me/reminder-ladder",
    );
    return data;
  },
  async setReminderLadder(
    ladder: ReminderLadder,
  ): Promise<{ ladder: ReminderLadder }> {
    const { data } = await api.patch<{ ladder: ReminderLadder }>(
      "/me/reminder-ladder",
      { ladder },
    );
    return data;
  },
  /**
   * Whether the phone app is already registered for me. Asked by the site in
   * a browser on Android before it offers to install the app.
   */
  async devices(): Promise<{ app: boolean }> {
    const { data } = await api.get<{ app: boolean }>("/me/devices");
    return data;
  },
  /** What this device says about notifications — for the admin's list. */
  async reportPushState(state: DevicePushState): Promise<void> {
    await api.post("/me/push-state", { state });
  },
  async notificationPreferences(): Promise<NotificationPreferences> {
    const { data } = await api.get<NotificationPreferences>(
      "/me/notification-preferences",
    );
    return data;
  },
  async setNotificationPreference(
    category: NotificationCategory,
    enabled: boolean,
  ): Promise<NotificationPreferences> {
    const { data } = await api.patch<NotificationPreferences>(
      "/me/notification-preferences",
      { category, enabled },
    );
    return data;
  },
  async weeks(): Promise<MyWeekMarks[]> {
    const { data } = await api.get<MyWeekMarks[]>("/me/weeks");
    return data;
  },
  async assignments(): Promise<MyAssignmentsResponse> {
    const { data } = await api.get<MyAssignmentsResponse>("/me/assignments");
    return data;
  },
  async updateContacts(input: {
    mobilePhone?: string | null;
    email?: string | null;
    address?: string | null;
    homeOffMap?: boolean;
  }): Promise<MyPublisherIdentityResponse> {
    const { data } = await api.patch<MyPublisherIdentityResponse>(
      "/me/publisher/contacts",
      input,
    );
    return data;
  },
  async confirmContacts(): Promise<MyPublisherIdentityResponse> {
    const { data } = await api.post<MyPublisherIdentityResponse>(
      "/me/publisher/contacts/confirm",
    );
    return data;
  },
  /** The open tasks put on ME — the tasks section itself stays with elders. */
  async tasks(): Promise<ElderTask[]> {
    const { data } = await api.get<ElderTask[]>("/me/tasks");
    return data;
  },
  /** «Сделано» for my part of a task (R-12). */
  async taskDone(id: string): Promise<ElderTask> {
    const { data } = await api.post<ElderTask>(`/me/tasks/${id}/done`);
    return data;
  },
  /**
   * «Отменить» after it: with `keys`, only the recipients that «Сделано»
   * marked; without, the whole of my part.
   */
  async taskUndone(id: string, keys?: string[]): Promise<ElderTask> {
    const { data } = await api.delete<ElderTask>(`/me/tasks/${id}/done`, {
      params: keys?.length ? { keys: keys.join(",") } : undefined,
    });
    return data;
  },
  async publisher(): Promise<MyPublisherIdentityResponse> {
    const { data } =
      await api.get<MyPublisherIdentityResponse>("/me/publisher");
    return data;
  },
  /** GDPR Art. 15/20 — download the signed-in user's own data as JSON. */
  async exportData(): Promise<unknown> {
    const { data } = await api.get<unknown>("/me/export");
    return data;
  },
  /** GDPR Art. 17 — erase own account (anonymises the publisher record). */
  async eraseAccount(password: string): Promise<void> {
    await api.post("/me/erase", { password });
  },
};

export const absencesApi = {
  async list(params?: {
    publisherId?: string;
    all?: boolean;
    includeRemoved?: boolean;
  }): Promise<Absence[]> {
    const { data } = await api.get<Absence[]>("/absences", {
      params: {
        publisherId: params?.publisherId || undefined,
        all: params?.all ? "true" : undefined,
        includeRemoved: params?.includeRemoved ? "true" : undefined,
      },
    });
    return data;
  },
  async getById(id: string): Promise<Absence> {
    const { data } = await api.get<Absence>(`/absences/${id}`);
    return data;
  },
  async create(input: CreateAbsenceInput): Promise<Absence> {
    const { data } = await api.post<Absence>("/absences", cleanPayload(input));
    return data;
  },
  async update(id: string, input: UpdateAbsenceInput): Promise<Absence> {
    const { data } = await api.patch<Absence>(
      `/absences/${id}`,
      cleanPayload(input),
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/absences/${id}`);
  },
  async restore(id: string): Promise<Absence> {
    const { data } = await api.post<Absence>(`/absences/${id}/restore`);
    return data;
  },
};

export interface LocalNeedsTopic {
  id: string;
  congregationId: string;
  title: string;
  notes: string | null;
  speakerPublisherId: string | null;
  usedWeek: string | null;
  /** The meeting part this topic became, when placed from the schedule. */
  usedAssignmentId: string | null;
  createdById: string | null;
  /** Who wrote it down — the name of his card (28 October 2026). */
  createdByName?: string | null;
  /** Minutes the topic is meant for — to match the part's minutes. */
  durationMin?: number | null;
  /**
   * The week chosen for it while that week's programme is not imported yet.
   * Only a note: the screen offers «Поставить» once the week exists.
   */
  plannedWeek?: string | null;
  /** Each week it was given, newest first, for two years. */
  uses?: LocalNeedsUse[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  speaker?: {
    id: string;
    displayName: string;
    firstName: string;
    lastName: string;
  } | null;
}

export interface LocalNeedsSpeaker {
  id: string;
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
}

export interface LocalNeedsUse {
  weekStartDate: string;
  /** The day it was given — the midweek meeting of that week. */
  meetingDate?: string | null;
  /** The part's minutes, as it stands now or as it was. */
  durationMin?: number | null;
  /** The part, while it still exists. */
  assignmentId: string | null;
  partKey: string | null;
  speaker: LocalNeedsSpeaker | null;
}

/** A week of the programme ahead with its «В жизни христианина» parts. */
export interface LocalNeedsWeek {
  weekStartDate: string;
  meetingDate: string | null;
  parts: {
    id: string;
    partKey: string;
    partTitle: string | null;
    partDurationMin: number | null;
    /** The workbook's «Местные потребности» part. */
    localNeeds: boolean;
    /** The topic standing on this part. */
    topicId: string | null;
    speaker: LocalNeedsSpeaker | null;
  }[];
}

export interface CreateLocalNeedsTopicInput {
  title: string;
  notes?: string | null;
  speakerPublisherId?: string | null;
  usedWeek?: string | null;
  plannedWeek?: string | null;
  durationMin?: number | null;
}

export type UpdateLocalNeedsTopicInput = Partial<CreateLocalNeedsTopicInput>;

export const localNeedsApi = {
  async list(params?: {
    onlyPlanned?: boolean;
    includeRemoved?: boolean;
  }): Promise<LocalNeedsTopic[]> {
    const { data } = await api.get<LocalNeedsTopic[]>("/local-needs", {
      params: {
        onlyPlanned: params?.onlyPlanned ? "true" : undefined,
        includeRemoved: params?.includeRemoved ? "true" : undefined,
      },
    });
    return data;
  },
  async getById(id: string): Promise<LocalNeedsTopic> {
    const { data } = await api.get<LocalNeedsTopic>(`/local-needs/${id}`);
    return data;
  },
  async create(input: CreateLocalNeedsTopicInput): Promise<LocalNeedsTopic> {
    const { data } = await api.post<LocalNeedsTopic>(
      "/local-needs",
      cleanPayload(input),
    );
    return data;
  },
  async update(
    id: string,
    input: UpdateLocalNeedsTopicInput,
  ): Promise<LocalNeedsTopic> {
    const { data } = await api.patch<LocalNeedsTopic>(
      `/local-needs/${id}`,
      cleanPayload(input),
    );
    return data;
  },
  /**
   * Mark a topic as used. With no week the SERVER decides, from the
   * congregation's own clock — the screen used to compute it from the device,
   * which is a different week for a phone set to another timezone.
   */
  async markUsed(
    id: string,
    input?: { week?: string; assignmentId?: string },
  ): Promise<LocalNeedsTopic> {
    const { data } = await api.post<LocalNeedsTopic>(
      `/local-needs/${id}/used`,
      cleanPayload(input ?? {}),
    );
    return data;
  },
  /** The programme's weeks ahead, with their «В жизни христианина» parts. */
  async weeks(): Promise<LocalNeedsWeek[]> {
    const { data } = await api.get<LocalNeedsWeek[]>("/local-needs/weeks");
    return data;
  },
  /**
   * Put the topic into a week: on a part (`assignmentId`) — the «Местные
   * потребности» one or another «В жизни христианина» — or as one more part.
   */
  async place(
    id: string,
    input: { weekStartDate: string; assignmentId?: string; durationMin?: number },
  ): Promise<LocalNeedsTopic> {
    const { data } = await api.post<LocalNeedsTopic>(
      `/local-needs/${id}/place`,
      cleanPayload(input),
    );
    return data;
  },
  /** Back to the plan: no week, and no part it belongs to. */
  async markPlanned(id: string): Promise<LocalNeedsTopic> {
    const { data } = await api.delete<LocalNeedsTopic>(
      `/local-needs/${id}/used`,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/local-needs/${id}`);
  },
  async restore(id: string): Promise<LocalNeedsTopic> {
    const { data } = await api.post<LocalNeedsTopic>(
      `/local-needs/${id}/restore`,
    );
    return data;
  },
};

// ---------- Pioneer Service School ----------

export interface PioneerSchool {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  hallName: string | null;
  hallAddress: string | null;
  startTime: string | null;
  endTime: string | null;
  microphoneSlots: number;
  notes: string | null;
}

/**
 * What may be SENT about a school — never the whole entity.
 *
 * `Partial<PioneerSchool>` stood here, and that is the type of what the server
 * RETURNS: it carries `id`. Hand a fetched school straight back and the server
 * refuses the request whole, because `id` is not a field it accepts in a body.
 */
export type PioneerSchoolInput = Partial<Omit<PioneerSchool, "id">>;

export interface PioneerSchoolHelper {
  id: string;
  firstName: string;
  lastName: string;
  congregationName: string | null;
  publisherId: string | null;
}

export interface PioneerSchoolDuty {
  id: string;
  dutyType: "av" | "microphone" | "ventilation" | "custom";
  slotIndex: number;
  customLabel: string | null;
  helperId: string | null;
  helperName: string | null;
  helperCongregation: string | null;
  /** He is off the list of brothers, but still standing on this day. */
  helperRemoved: boolean;
  /** 'away' | 'busyAtMeeting' | 'twoMicrophones' — advice, never a refusal. */
  warnings: string[];
}

/** Same reasoning as PioneerSchoolInput: a body is not an entity. */
export type PioneerSchoolHelperInput = Partial<Omit<PioneerSchoolHelper, "id">>;

export interface PioneerSchoolDay {
  id: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  duties: PioneerSchoolDuty[];
}

export interface PioneerSchoolFull {
  school: PioneerSchool;
  days: PioneerSchoolDay[];
}

export const pioneerSchoolApi = {
  async list(): Promise<PioneerSchool[]> {
    const { data } = await api.get<PioneerSchool[]>("/pioneer-school");
    return data;
  },
  async get(id: string): Promise<PioneerSchoolFull> {
    const { data } = await api.get<PioneerSchoolFull>(`/pioneer-school/${id}`);
    return data;
  },
  async create(input: PioneerSchoolInput): Promise<PioneerSchool> {
    const { data } = await api.post<PioneerSchool>("/pioneer-school", input);
    return data;
  },
  async update(id: string, input: PioneerSchoolInput): Promise<PioneerSchool> {
    const { data } = await api.patch<PioneerSchool>(
      `/pioneer-school/${id}`,
      input,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/pioneer-school/${id}`);
  },
  async updateDay(
    id: string,
    dayId: string,
    input: { startTime?: string | null; endTime?: string | null },
  ): Promise<PioneerSchoolDay> {
    const { data } = await api.patch<PioneerSchoolDay>(
      `/pioneer-school/${id}/days/${dayId}`,
      input,
    );
    return data;
  },
  async assignDuty(
    id: string,
    dutyId: string,
    helperId: string | null,
  ): Promise<void> {
    await api.patch(`/pioneer-school/${id}/duties/${dutyId}`, { helperId });
  },
  async addCustomDuty(
    id: string,
    input: { dayId: string; customLabel: string },
  ): Promise<void> {
    await api.post(`/pioneer-school/${id}/duties`, input);
  },
  async removeCustomDuty(id: string, dutyId: string): Promise<void> {
    await api.delete(`/pioneer-school/${id}/duties/${dutyId}`);
  },
  /** «Отменить» right after removing a school's own role (10 minutes). */
  async restoreCustomDuty(id: string, dutyId: string): Promise<void> {
    await api.post(`/pioneer-school/${id}/duties/${dutyId}/restore`);
  },
  async load(id: string): Promise<Record<string, number>> {
    const { data } = await api.get<Record<string, number>>(
      `/pioneer-school/${id}/load`,
    );
    return data;
  },
  async listHelpers(): Promise<PioneerSchoolHelper[]> {
    const { data } = await api.get<PioneerSchoolHelper[]>(
      "/pioneer-school/helpers",
    );
    return data;
  },
  async createHelper(
    input: Omit<PioneerSchoolHelper, "id">,
  ): Promise<PioneerSchoolHelper> {
    const { data } = await api.post<PioneerSchoolHelper>(
      "/pioneer-school/helpers",
      cleanPayload(input),
    );
    return data;
  },
  async updateHelper(
    id: string,
    input: PioneerSchoolHelperInput,
  ): Promise<PioneerSchoolHelper> {
    const { data } = await api.patch<PioneerSchoolHelper>(
      `/pioneer-school/helpers/${id}`,
      input,
    );
    return data;
  },
  /**
   * Removes a helper and answers with the places from today on that it took
   * off him (24 October 2026); an older server answers with nothing.
   */
  async removeHelper(id: string): Promise<{ dutyId: string; date: string }[]> {
    const { data } = await api.delete<
      { cleared?: { dutyId: string; date: string }[] } | ""
    >(`/pioneer-school/helpers/${id}`);
    return (data && typeof data === "object" && data.cleared) || [];
  },
  /** His places ahead, for the words of the confirmation. */
  async helperRemovalImpact(
    id: string,
  ): Promise<{ duties: number; dates: string[] }> {
    const { data } = await api.get<{ duties: number; dates: string[] }>(
      `/pioneer-school/helpers/${id}/removal-impact`,
    );
    return data;
  },
  /**
   * Take back a removal — the row was only hidden. `dutyIds`: the places the
   * removal took off, given back where nobody has been put since.
   */
  async restoreHelper(id: string, dutyIds: string[] = []): Promise<void> {
    await api.post(
      `/pioneer-school/helpers/${id}/restore`,
      dutyIds.length ? { dutyIds } : {},
    );
  },
};

/**
 * A meeting moved for ONE week to another day or hour of that week
 * (4 November 2026). The server keeps one per meeting per week; the week rules
 * (lib/week-rules.ts) are the one reader.
 */
export interface MeetingMove {
  id: string;
  weekStartDate: string;
  eventType: "midweek" | "weekend";
  date: string;
  time: string;
  /** Null: at the Kingdom Hall, as the settings give it. */
  address: string | null;
  movedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingMoveResult {
  move: MeetingMove | null;
  from: { date: string; time: string | null };
  to: { date: string; time: string | null; address: string | null };
  past: boolean;
  attendanceMoved: boolean;
}

/** Before a move: who is told, and who with a part there is away that day. */
export interface MeetingMovePreview {
  members: number;
  ownNotice: number;
  away: {
    name: string;
    items: (
      | { kind: "meeting"; label: string; asAssistant: boolean }
      | { kind: "duty"; label: string; slotIndex?: number }
    )[];
  }[];
}

export const meetingMovesApi = {
  /** For the confirm screen; only for whoever may move that meeting. */
  async preview(
    week: string,
    kind: "midweek" | "weekend",
    date: string,
  ): Promise<MeetingMovePreview> {
    const { data } = await api.get<MeetingMovePreview>(
      `/meeting-moves/${week}/${kind}/preview`,
      { params: { date } },
    );
    return data;
  },
  /** Every move (or from a week on). Read by every member: the rules need them. */
  async list(fromWeek?: string): Promise<MeetingMove[]> {
    const { data } = await api.get<MeetingMove[]>("/meeting-moves", {
      params: { from: fromWeek },
    });
    return data;
  },
  async move(
    week: string,
    kind: "midweek" | "weekend",
    body: { date: string; time: string; address?: string | null },
  ): Promise<MeetingMoveResult> {
    const { data } = await api.put<MeetingMoveResult>(
      `/meeting-moves/${week}/${kind}`,
      body,
    );
    return data;
  },
  async moveBack(
    week: string,
    kind: "midweek" | "weekend",
  ): Promise<MeetingMoveResult> {
    const { data } = await api.delete<MeetingMoveResult>(
      `/meeting-moves/${week}/${kind}`,
    );
    return data;
  },
};

/** Assignments on a meeting that is not held (server: not-held). */
export type MeetingNotHeldReason = "congress" | "memorial" | "replaced";
export interface NotHeldMeeting {
  weekStartDate: string;
  eventType: "midweek" | "weekend";
  /** Its usual day. */
  date: string | null;
  reason: MeetingNotHeldReason;
  event: {
    id: string;
    type: string;
    title: string;
    date: string;
    endDate: string | null;
  } | null;
  parts: {
    id: string;
    partKey: string;
    label: string;
    people: string[];
    /** A guest speaker: «name · congregation». */
    guest: string | null;
  }[];
  duties: { id: string; dutyType: string; label: string; person: string | null }[];
  canParts: boolean;
  canDuties: boolean;
}
export interface NotHeldRestorable {
  clearanceId: string;
  weekStartDate: string;
  eventType: "midweek" | "weekend";
  clearedAt: string;
  parts: number;
  duties: number;
  /** The meeting is held again: the offer to give back. */
  heldAgain: boolean;
}
export interface NotHeldView {
  meetings: NotHeldMeeting[];
  restorable: NotHeldRestorable[];
}

export const notHeldApi = {
  /** Only what the reader may act on; empty for everybody else. */
  async view(): Promise<NotHeldView> {
    const { data } = await api.get<NotHeldView>("/not-held");
    return data;
  },
  async clear(body: {
    weekStartDate: string;
    eventType: "midweek" | "weekend";
    parts: boolean;
    duties: boolean;
  }): Promise<{ clearanceId: string; parts: number; duties: number }> {
    const { data } = await api.post<{
      clearanceId: string;
      parts: number;
      duties: number;
    }>("/not-held/clear", body);
    return data;
  },
  async restore(
    clearanceId: string,
  ): Promise<{ parts: number; duties: number; skipped: string[] }> {
    const { data } = await api.post<{
      parts: number;
      duties: number;
      skipped: string[];
    }>(`/not-held/restore/${clearanceId}`);
    return data;
  },
};

/** One invited person busy on an event's days (GET /special-events/busy). */
export interface BusyInvited {
  publisherId: string;
  date: string;
  endDate: string;
  type: string;
}

export const specialEventsApi = {
  /** «Убрано» after a general cleaning, with what ran out (cleaning R-12). */
  async markCleaningDone(
    id: string,
    input: { done: boolean; shortage?: string | null },
  ): Promise<SpecialEvent> {
    const { data } = await api.patch<SpecialEvent>(
      `/special-events/${id}/cleaning-done`,
      input,
    );
    return data;
  },
  /**
   * Who of the invited is busy when, between two days (10 November 2026) —
   * for those who plan; an empty list for anyone else.
   */
  async busy(from: string, to: string): Promise<BusyInvited[]> {
    const { data } = await api.get<BusyInvited[]>("/special-events/busy", {
      params: { from, to },
    });
    return data;
  },
  /** How many an event of this kind would invite on this day — for its form. */
  async invitedCount(type: string, date: string): Promise<number> {
    const { data } = await api.get<{ count: number }>(
      "/special-events/invited-count",
      { params: { type, date } },
    );
    return data.count;
  },
  /**
   * Upcoming events by default; `all` for everything ever recorded; `since`
   * for a window — some of the past without the whole of it.
   */
  async list(params?: {
    all?: boolean;
    includeRemoved?: boolean;
    since?: string;
  }): Promise<SpecialEvent[]> {
    const { data } = await api.get<SpecialEvent[]>("/special-events", {
      params: {
        all: params?.all ? "true" : undefined,
        includeRemoved: params?.includeRemoved ? "true" : undefined,
        since: params?.since,
      },
    });
    return data;
  },
  /**
   * From this week's Monday on (4 November 2026). «Upcoming» alone dropped an
   * event already over THIS week — a Saturday assembly by the Sunday, a
   * weekday Memorial by the day after — and the screens that read it then
   * drew the week's meetings as though nothing had happened.
   */
  async fromThisWeek(): Promise<SpecialEvent[]> {
    const d = new Date();
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return specialEventsApi.list({ since: `${d.getFullYear()}-${mm}-${dd}` });
  },
  async getById(id: string): Promise<SpecialEvent> {
    const { data } = await api.get<SpecialEvent>(`/special-events/${id}`);
    return data;
  },
  async create(input: CreateSpecialEventInput): Promise<SpecialEvent> {
    const { data } = await api.post<SpecialEvent>(
      "/special-events",
      cleanEventPayload(input),
    );
    return data;
  },
  async update(
    id: string,
    input: UpdateSpecialEventInput,
  ): Promise<SpecialEvent> {
    const { data } = await api.patch<SpecialEvent>(
      `/special-events/${id}`,
      cleanEventPayload(input),
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/special-events/${id}`);
  },
  async restore(id: string): Promise<SpecialEvent> {
    const { data } = await api.post<SpecialEvent>(
      `/special-events/${id}/restore`,
    );
    return data;
  },
  /**
   * Where the circuit overseer stays — the visit schedule's own door, open to
   * the service overseer and his assistant as well. An empty address clears.
   */
  async updateAccommodation(
    id: string,
    input: {
      coAccommodationPublisherId?: string | null;
      coAccommodationAddress?: string | null;
    },
  ): Promise<SpecialEvent> {
    const body: Record<string, unknown> = {};
    if (input.coAccommodationPublisherId !== undefined)
      body.coAccommodationPublisherId = input.coAccommodationPublisherId;
    if (input.coAccommodationAddress !== undefined)
      body.coAccommodationAddress = input.coAccommodationAddress?.trim()
        ? input.coAccommodationAddress.trim()
        : null;
    const { data } = await api.patch<SpecialEvent>(
      `/special-events/${id}/accommodation`,
      body,
    );
    return data;
  },
};

export const circuitOverseersApi = {
  async list(): Promise<CircuitOverseer[]> {
    const { data } = await api.get<CircuitOverseer[]>("/circuit-overseers");
    return data;
  },
  async create(input: CreateCircuitOverseerInput): Promise<CircuitOverseer> {
    const { data } = await api.post<CircuitOverseer>("/circuit-overseers", {
      firstName: input.firstName,
      lastName: input.lastName,
      wifeName: input.wifeName ?? null,
      role: input.role ?? "overseer",
      isPrimary: input.isPrimary ?? false,
    });
    return data;
  },
  async update(
    id: string,
    input: UpdateCircuitOverseerInput,
  ): Promise<CircuitOverseer> {
    const { data } = await api.patch<CircuitOverseer>(
      `/circuit-overseers/${id}`,
      input,
    );
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/circuit-overseers/${id}`);
  },
  /** «Отменить» after a delete: the same overseer, primary again if he was. */
  async restore(id: string): Promise<void> {
    await api.post(`/circuit-overseers/${id}/restore`);
  },
};

/** A week the schedule can be opened at, as the week drawer lists them. */
export interface PublishedWeek {
  weekStartDate: string;
  hasMidweek: boolean;
  hasWeekend: boolean;
  /**
   * The evening, when a published Memorial takes one of the two meetings that
   * week. The list shows THIS day rather than the weekday of a meeting that is
   * not being held.
   */
  memorialDate: string | null;
}

export const assignmentsApi = {
  async publishedWeeks(): Promise<PublishedWeek[]> {
    const { data } = await api.get<PublishedWeek[]>("/assignments/weeks");
    return data;
  },
  async list(params?: {
    weekStart?: string;
    weekEnd?: string;
    eventType?: EventType;
    status?: AssignmentStatus;
    publisherId?: string;
    partKey?: string;
    includeRemoved?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<Paginated<Assignment>> {
    const { data } = await api.get<Paginated<Assignment>>("/assignments", {
      params,
    });
    return data;
  },
  async getById(id: string): Promise<Assignment> {
    const { data } = await api.get<Assignment>(`/assignments/${id}`);
    return data;
  },
  /**
   * Swap or move the weekend public-talk contents between two weeks (the
   * booked speaker arrived on a different date). 'swap' exchanges the weeks,
   * 'move' fills the target and clears the source. The "К нам" journal is
   * re-synced server-side for both weeks.
   */
  async swapPublicTalk(input: {
    sourceWeekStartDate: string;
    targetWeekStartDate: string;
    mode: "swap" | "move";
  }): Promise<{ source: Assignment; target: Assignment }> {
    const { data } = await api.post<{ source: Assignment; target: Assignment }>(
      "/assignments/public-talk/swap",
      { eventType: "weekend", ...input },
    );
    return data;
  },
  async create(input: CreateAssignmentInput): Promise<Assignment> {
    const { data } = await api.post<Assignment>(
      "/assignments",
      cleanPayload(input),
    );
    return data;
  },
  async bulkCreate(
    inputs: CreateAssignmentInput[],
    opts: { retroactive?: boolean } = {},
  ): Promise<Assignment[]> {
    const { data } = await api.post<Assignment[]>("/assignments/bulk", {
      assignments: inputs.map(({ retroactive: _r, ...i }) => cleanPayload(i)),
      ...(opts.retroactive ? { retroactive: true } : {}),
    });
    return data;
  },
  /**
   * How the week's meetings stand — held, until when they may change, the
   * record — and whether this reader may correct them afterwards. The
   * screens draw from this; they never count the days themselves.
   */
  async locks(weekStart: string): Promise<ProgrammeLocks> {
    const { data } = await api.get<ProgrammeLocks>("/assignments/locks", {
      params: { weekStart },
    });
    return data;
  },
  /** Flip every draft of one meeting (week + section) to published. */
  async publish(input: {
    weekStartDate: string;
    eventType: EventType;
    notify?: boolean;
    /** Places still empty when it was published, for the journal (R-16). */
    emptySeats?: number;
  }): Promise<{ published: number }> {
    const { data } = await api.post<{ published: number }>(
      "/assignments/publish",
      input,
    );
    return data;
  },
  /** Who an edit to a published meeting concerns, before anything is sent. */
  async pendingNotice(input: {
    weekStartDate: string;
    eventType: EventType;
  }): Promise<PendingNotice> {
    const { data } = await api.post<PendingNotice>(
      "/assignments/pending-notice",
      input,
    );
    return data;
  },
  /** The line on a published meeting's card: when its edits go out, to whom. */
  async noticeStatus(input: {
    weekStartDate: string;
    eventType: EventType;
  }): Promise<NoticeStatus> {
    const { data } = await api.post<NoticeStatus>(
      "/assignments/notice-status",
      input,
    );
    return data;
  },
  /** «Отправить вечером»: hold the edits for 18:00. */
  async noticeLater(input: {
    weekStartDate: string;
    eventType: EventType;
  }): Promise<NoticeStatus> {
    const { data } = await api.post<NoticeStatus>(
      "/assignments/notice-later",
      input,
    );
    return data;
  },
  async notifyChanges(input: {
    weekStartDate: string;
    eventType: EventType;
  }): Promise<{ notified: number }> {
    const { data } = await api.post<{ notified: number }>(
      "/assignments/notify-changes",
      input,
    );
    return data;
  },
  async update(id: string, input: UpdateAssignmentInput): Promise<Assignment> {
    const payload = Object.fromEntries(
      // Keep '' so a cleared field reaches the server; only drop undefined
      // (undefined means "field not part of this patch / no change").
      Object.entries(input).filter(([_, v]) => v !== undefined),
    );
    const { data } = await api.patch<Assignment>(`/assignments/${id}`, payload);
    return data;
  },
  async remove(id: string, opts: { retroactive?: boolean } = {}): Promise<void> {
    await api.delete(`/assignments/${id}`, {
      params: opts.retroactive ? { retroactive: "1" } : undefined,
    });
  },
  async restore(
    id: string,
    opts: { retroactive?: boolean } = {},
  ): Promise<Assignment> {
    const { data } = await api.post<Assignment>(
      `/assignments/${id}/restore`,
      opts.retroactive ? { retroactive: true } : undefined,
    );
    return data;
  },
};

export const scheduleImportApi = {
  /**
   * «Файлы программы»: week by week, which meetings have their programme
   * and whether a file wrote it. Two weeks back to 16 ahead by default.
   */
  async weeks(params?: { from?: string; count?: number }): Promise<ProgrammeFiles> {
    const { data } = await api.get<ProgrammeFiles>("/mwb-import/weeks", {
      params,
    });
    return data;
  },
  /**
   * Применяет программу, разобранную НА КЛИЕНТЕ: файл публикации
   * не загружается — отправляются только готовые назначения.
   */
  async apply(payload: ApplyParsedPayload): Promise<ImportResult> {
    const { data } = await api.post<ImportResult>("/mwb-import/apply", payload);
    return data;
  },
};

export const publicTalksApi = {
  async list(params?: {
    search?: string;
    includeInactive?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<Paginated<PublicTalk>> {
    const { data } = await api.get<Paginated<PublicTalk>>("/public-talks", {
      params,
    });
    return data;
  },
  async getById(id: string): Promise<PublicTalk> {
    const { data } = await api.get<PublicTalk>(`/public-talks/${id}`);
    return data;
  },
  async create(input: CreatePublicTalkInput): Promise<PublicTalk> {
    const { data } = await api.post<PublicTalk>("/public-talks", input);
    return data;
  },
  async update(id: string, input: UpdatePublicTalkInput): Promise<PublicTalk> {
    const { data } = await api.patch<PublicTalk>(
      `/public-talks/${id}`,
      cleanPayload(input),
    );
    return data;
  },
  async deactivate(id: string): Promise<PublicTalk> {
    const { data } = await api.delete<PublicTalk>(`/public-talks/${id}`);
    return data;
  },
  async reactivate(id: string): Promise<PublicTalk> {
    const { data } = await api.post<PublicTalk>(
      `/public-talks/${id}/reactivate`,
    );
    return data;
  },
  async bulkImport(text: string): Promise<TalkImportResult> {
    const { data } = await api.post<TalkImportResult>(
      "/public-talks/bulk-import",
      { text },
    );
    return data;
  },
  /**
   * Strike the listed talks out of the catalogue — a deliberate act, separate
   * from importing, because it answers «какие речи больше не говорим».
   */
  async retireMissing(input: {
    numbers: number[];
    from?: string;
    /** Set for a temporary pause; omitted when the talks go for good. */
    until?: string;
    /** «Объявления и напоминания, май 2026» — the grounds. */
    reason?: string;
  }): Promise<{ retired: number }> {
    const { data } = await api.post<{ retired: number }>(
      "/public-talks/retire-missing",
      input,
    );
    return data;
  },
  /**
   * Lift a restriction because a letter said so — with the letter named, the
   * same way it was named when the talks were set aside.
   */
  async liftRestriction(input: {
    numbers: number[];
    reason?: string;
  }): Promise<{ lifted: number }> {
    const { data } = await api.post<{ lifted: number }>(
      "/public-talks/lift-restriction",
      input,
    );
    return data;
  },
  /** Every decision about the catalogue, newest first. */
  async history(): Promise<CatalogueEvent[]> {
    const { data } = await api.get<CatalogueEvent[]>("/public-talks/history");
    return data;
  },
  /** Restricted talks still promised from today on. Read-only. */
  async restrictedScheduled(): Promise<RestrictedUse[]> {
    const { data } = await api.get<RestrictedUse[]>(
      "/public-talks/restricted-scheduled",
    );
    return data;
  },
  /** The last time talks were set aside, and on what grounds. */
  async lastRetirement(): Promise<LastImport | null> {
    const { data } = await api.get<LastImport | null>(
      "/public-talks/last-retirement",
    );
    return data;
  },
  /**
   * What retiring these talks would mean — titles, and the weeks where they
   * are still promised. Asking changes nothing.
   */
  async retirementPreview(input: {
    text?: string;
    numbers?: number[];
    from: string;
  }): Promise<RetirementPreview> {
    const { data } = await api.post<RetirementPreview>(
      "/public-talks/retirement-preview",
      input,
    );
    return data;
  },
  /** When the catalogue was last imported, and by whom. */
  async lastImport(): Promise<LastImport | null> {
    const { data } = await api.get<LastImport | null>(
      "/public-talks/last-import",
    );
    return data;
  },
};

export const songsApi = {
  async list(params?: {
    search?: string;
    includeInactive?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<Paginated<Song>> {
    const { data } = await api.get<Paginated<Song>>("/songs", { params });
    return data;
  },
  async create(input: CreateSongInput): Promise<Song> {
    const { data } = await api.post<Song>("/songs", input);
    return data;
  },
  async update(id: string, input: UpdateSongInput): Promise<Song> {
    const { data } = await api.patch<Song>(`/songs/${id}`, input);
    return data;
  },
  async bulkImport(text: string): Promise<BulkImportResult> {
    const { data } = await api.post<BulkImportResult>("/songs/bulk-import", {
      text,
    });
    return data;
  },
};

/**
 * The signed-in publisher's own standing for the month they should be
 * reporting now (the previous calendar month). `applicable` is false for
 * anyone who does not submit reports; then the card shows nothing.
 */
export interface MyReportStanding {
  applicable: boolean;
  reportMonth: string | null;
  submitted: boolean;
  reportId: string | null;
  /**
   * The last day this month can still be handed in or corrected, YYYY-MM-DD.
   * Answered by the server: the deadline has one authority over there, and a
   * second copy of it here is how the 10th and the 20th once disagreed.
   */
  closesOn: string | null;
  /** Days from today to `closesOn`; 0 on the last day, negative once past. */
  daysLeft: number | null;
  /**
   * The secretary has closed the month: only now is a missing report refused.
   * Past `closesOn` it is still taken; only a filed one can no longer be
   * corrected. Absent from servers before 28 September.
   */
  closed?: boolean;
  /** What was handed in for `reportMonth`. */
  report?: {
    servedThisMonth: boolean | null;
    hoursReported: number | null;
    bibleStudies: number;
    submittedAt: string;
    /** He may still correct it himself. */
    canEdit: boolean;
  } | null;
  /** The form `reportMonth` wants, and the studies hint. */
  form?: ReportFormVariant | null;
  /** His service year when he is a regular pioneer in it — goal only. */
  pioneerYear?: PioneerYearCard | null;
}

/** Which form a month wants — asked of the spells of THAT month (28 October 2026). */
export interface ReportFormVariant {
  reportMonth: string;
  wantsHours: boolean;
  /** Hours because of an auxiliary month. */
  auxiliary: boolean;
  /** Studies of the latest report before this month — offered, never filled. */
  lastStudies: number | null;
  lastStudiesMonth: string | null;
  submitted: boolean;
  /**
   * Filing for someone else: his «в нашем собрании с» (YYYY-MM) when this
   * month comes before it — the report would not count in the S-1 (R-41).
   */
  notYetMember?: string | null;
  /** The same, without the month: for one who may not read his card's dates. */
  notCounted?: boolean;
}

/** A card whose reports begin before «в нашем собрании с» (R-41). */
export interface BeforeMemberCard {
  publisherId: string;
  name: string;
  /** YYYY-MM */
  memberSince: string;
  /** YYYY-MM */
  firstReportMonth: string;
}

/**
 * A regular pioneer's service year, by the elders' review's own rule. The
 * `elders` figures (560) come only to elders, admins and the secretary.
 */
export interface PioneerYearCard {
  serviceYear: number;
  /**
   * 50 for each month of the year he is a regular pioneer (600 for a whole
   * year). Null when he serves without the norm (point 9) or his pioneering
   * ended within the year — then only his hours are shown.
   */
  goal: number | null;
  /** Point 9: the elders' decision, when this year is free of the norm. */
  noQuota?: string | null;
  /** YYYY-MM: his last month, when pioneering ended within the year. */
  endedIn?: string | null;
  /** YYYY-MM: his first month, when pioneering began within the year. */
  startedIn?: string | null;
  pace: number;
  hours: number;
  countedMonths: number;
  months: {
    reportMonth: string;
    state: 'reported' | 'zero' | 'missing' | 'collecting' | 'upcoming' | 'notPioneer';
    hours: number | null;
  }[];
  collectingMonth: string | null;
  elders?: {
    yearMinimum: number;
    expectedGoal: number | null;
    expectedMinimum: number | null;
    toGoal: number | null;
    toMinimum: number | null;
  };
}

/** Where one regular pioneer stands in the service year. */
/** One month of the review window on a pioneer's card. */
export interface PioneerMonthLine {
  reportMonth: string;
  /**
   * reported — hours came; zero — a report came without hours; missing — the
   * month is over and no report came; collecting — being handed in now;
   * upcoming — not reached; notPioneer — he was not a pioneer that month.
   */
  state: "reported" | "zero" | "missing" | "collecting" | "upcoming" | "notPioneer";
  hours: number | null;
  bibleStudies: number | null;
  note: string | null;
}

export interface PioneerYearRow {
  /** Point 9: the decision that frees this year of the norm — no measure. */
  noQuota?: string | null;
  /** Below the measure, 50+ and 15 years of pioneering: a hint for elders. */
  noQuotaHint?: { age: number; servedMonths: number } | null;
  publisherId: string;
  displayName: string;
  pioneerSince: string | null;
  /** Became a pioneer after the year began — the year's numbers do not apply. */
  startedMidYear: boolean;
  /** His pioneering ended inside the window — the last month he served. */
  endedIn?: string | null;
  hours: number;
  monthsReported: number;
  /** Hours per reported month — the tendency the total hides. */
  pace: number | null;
  /** Distances to 50 a month and to 560/12 a month, over the months counted. */
  toGoal: number | null;
  toMinimum: number | null;
  /** Left to 560 for the whole year, and per month still to come. */
  yearLeftToMinimum?: number | null;
  /** 560, or pro rata to his months of the year. */
  yearMinimum?: number;
  /** His months of the window that are over, and his measure over them. */
  countedMonths?: number;
  expectedMinimum?: number | null;
  expectedGoal?: number | null;
  perMonthToMinimum?: number | null;
  /** Месяцы без отчёта — не то же самое, что месяцы с нулём. */
  missingMonths: string[];
  /** Ниже мерки ОКОНЧАТЕЛЬНО: все посчитанные месяцы сданы. */
  short: boolean;
  /** Ниже мерки по сданному, но сдано не всё. */
  shortSoFar: boolean;
  /** Only months where something was written — credit hours live there. */
  notes: { reportMonth: string; note: string }[];
  /** Every month of the window, in the order the year runs. */
  months?: PioneerMonthLine[];
}

export interface PioneerYearReview {
  serviceYear: number;
  firstMonth: string;
  lastMonth: string;
  /** Last month looked at: August for the year, February mid-year. */
  throughMonth?: string;
  window?: "year" | "part";
  windowMonths?: number;
  /** Months of the window already over — what the measure is taken over. */
  monthsElapsed: number;
  windowComplete?: boolean;
  expectedGoal?: number;
  expectedMinimum?: number;
  /** The month still being collected, or null once the year is over. */
  collectingMonth: string | null;
  rows: PioneerYearRow[];
}

/**
 * A report together with WHOSE it is.
 *
 * The edit form used to fill its header from the reader's own card, so
 * somebody else's month appeared under the reader's name and pioneer badge.
 * The owner travels with the report now.
 */
export interface ReportWithOwner extends ServiceReport {
  publisherName: string | null;
  publisherIsPioneer: boolean;
}

export const serviceReportsApi = {
  async submit(input: SubmitServiceReportInput): Promise<ServiceReport> {
    const { data } = await api.post<ServiceReport>(
      "/service-reports",
      cleanPayload(input),
    );
    return data;
  },
  async listMy(): Promise<ServiceReport[]> {
    const { data } = await api.get<ServiceReport[]>("/service-reports/my");
    return data;
  },
  /** Which form a month wants (self, or `publisherId` for whoever may file for him). */
  async form(reportMonth: string, publisherId?: string): Promise<ReportFormVariant> {
    const { data } = await api.get<ReportFormVariant>("/service-reports/form", {
      params: { reportMonth: reportMonth.slice(0, 7), publisherId },
    });
    return data;
  },
  /** The caller's own report standing for the previous month. */
  async myStanding(): Promise<MyReportStanding> {
    const { data } = await api.get<MyReportStanding>(
      "/service-reports/my-standing",
    );
    return data;
  },
  /** Take a mistaken report back. Soft: it can be restored. */
  async remove(id: string): Promise<void> {
    await api.delete(`/service-reports/${id}`);
  },
  /** Put back a report taken away by mistake. */
  async restore(id: string): Promise<void> {
    await api.post(`/service-reports/${id}/restore`);
  },
  async getById(id: string): Promise<ReportWithOwner> {
    const { data } = await api.get<ReportWithOwner>(`/service-reports/${id}`);
    return data;
  },
  async update(
    id: string,
    input: UpdateServiceReportInput,
  ): Promise<ServiceReport> {
    const { data } = await api.patch<ServiceReport>(
      `/service-reports/${id}`,
      cleanPayload(input),
    );
    return data;
  },
  async findGroup(reportMonth: string): Promise<GroupReportsResponse> {
    const { data } = await api.get<GroupReportsResponse>(
      "/service-reports/group",
      {
        params: { reportMonth },
      },
    );
    return data;
  },
  async getAuditLog(reportId: string): Promise<AuditLogEntry[]> {
    const { data } = await api.get<AuditLogEntry[]>(
      `/service-reports/${reportId}/audit-log`,
    );
    return data;
  },
  async getHistoryForPublisher(
    publisherId: string,
    months: number = 12,
  ): Promise<PublisherHistoryResponse> {
    const { data } = await api.get<PublisherHistoryResponse>(
      `/service-reports/by-publisher/${publisherId}`,
      { params: { months } },
    );
    return data;
  },
  /** Cards whose reports begin before «в нашем собрании с» (R-41). */
  async beforeMember(): Promise<BeforeMemberCard[]> {
    const { data } = await api.get<BeforeMemberCard[]>(
      "/service-reports/before-member",
    );
    return data;
  },
  /** «Всё верно»: the earlier months stay with the old congregation. */
  async beforeMemberOk(publisherId: string): Promise<void> {
    await api.put(`/service-reports/before-member/${publisherId}/ok`);
  },
  /** Taken back: the card is asked about again. */
  async clearBeforeMemberOk(publisherId: string): Promise<void> {
    await api.delete(`/service-reports/before-member/${publisherId}/ok`);
  },
  async getCollection(): Promise<ReportCollection> {
    const { data } = await api.get<ReportCollection>(
      "/service-reports/collection",
    );
    return data;
  },
  /** The three totals cards (S-21) of a service year, as the months went. */
  async getS21Totals(year?: number): Promise<S21Totals> {
    const { data } = await api.get<S21Totals>("/service-reports/s21-totals", {
      params: year ? { year } : {},
    });
    return data;
  },
  async getSummary(reportMonth: string): Promise<ServiceReportSummary> {
    const { data } = await api.get<ServiceReportSummary>(
      "/service-reports/summary",
      { params: { reportMonth } },
    );
    return data;
  },
  /** The pioneers' standing in a service year — for the calendar task. */
  async getPioneerYearReview(
    year?: number,
    window?: "half" | "year",
  ): Promise<PioneerYearReview> {
    const { data } = await api.get<PioneerYearReview>(
      "/service-reports/pioneer-year-review",
      { params: { ...(year ? { year } : {}), ...(window ? { window } : {}) } },
    );
    return data;
  },
  async getS21Data(
    publisherId: string,
    year?: number,
  ): Promise<S21DataResponse> {
    const { data } = await api.get<S21DataResponse>(
      `/service-reports/s21/${publisherId}`,
      { params: year ? { year } : {} },
    );
    return data;
  },
  async getClosureStatus(reportMonth: string): Promise<ClosureStatus> {
    const { data } = await api.get<ClosureStatus>("/service-reports/closure", {
      params: { reportMonth },
    });
    return data;
  },
  async closeMonth(reportMonth: string): Promise<ClosureStatus> {
    const { data } = await api.post<ClosureStatus>("/service-reports/close", {
      reportMonth,
    });
    return data;
  },
  async reopenMonth(reportMonth: string): Promise<ClosureStatus> {
    const { data } = await api.post<ClosureStatus>("/service-reports/reopen", {
      reportMonth,
    });
    return data;
  },
};

/** What lib/refusal-text.ts needs to word a refusal in the reader's language. */
function refusalTools(): RefusalTools {
  return {
    say: (key, options) => i18n.t(key, options),
    has: (key) => i18n.exists(key),
    day: (iso) =>
      new Intl.DateTimeFormat(i18n.language, {
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      }).format(new Date(`${iso}T12:00:00Z`)),
    month: (ym) =>
      new Intl.DateTimeFormat(i18n.language, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${ym}-15T12:00:00Z`)),
    lang: i18n.language,
  };
}

/**
 * A refusal the server handed over inside an answer rather than as a failed
 * request — the restore check of a deletion in the journal (3 December
 * 2026) — worded by the same table as any other refusal.
 */
export function refusalWords(status: number, body: unknown): string | null {
  return refusalText(status, body, refusalTools());
}

export function extractErrorMessage(error: unknown): string {
  if (error instanceof AxiosError) {
    // The server's refusal by its code, in the reader's language
    // (lib/refusal-text.ts) — first, for any refusal (4xx): a code that came
    // without an English sentence beside it is still words for a person.
    const status = error.response?.status;
    const refused =
      typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429
        ? refusalText(status, error.response?.data, refusalTools())
        : null;
    if (refused) return refused;
    // What the server did not put into words is said here, in the reader's
    // language — never «Network Error» (lib/error-text.ts).
    const said = requestErrorText(error, (key, options) => i18n.t(key, options));
    if (said) return said;
    const msg = error.response?.data?.message;
    if (Array.isArray(msg)) return msg.join(", ");
    if (typeof msg === "string") return msg;
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return "Unknown error";
}

// ---------- Whether the server can be reached ----------
// Said by the one place that knows — the renewal of a session — so that the
// app can tell «нет связи» from «вас выбросило» and say the first out loud.
let onReachability: ((reached: boolean) => void) | null = null;

export function setOnReachability(
  callback: ((reached: boolean) => void) | null,
) {
  onReachability = callback;
}

function serverReached(reached: boolean) {
  onReachability?.(reached);
}

// ---------- Auth failure callback ----------
// AuthProvider registers a callback so the interceptor can clear UI state
// and navigate to /login when both access AND refresh tokens are dead.
let onAuthFailure: (() => void) | null = null;

export function setOnAuthFailure(callback: (() => void) | null) {
  onAuthFailure = callback;
}

// ---------- Token helpers ----------
export async function storeAuthTokens(
  accessToken: string,
  refreshToken?: string,
): Promise<void> {
  await setAccessToken(accessToken);
  // In cookie mode there is no refresh token to keep — that is the point.
  if (!USE_COOKIE_AUTH && refreshToken) {
    await storage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  }
}

export async function clearAuthTokens(): Promise<void> {
  memoryAccessToken = null;
  // Also wipe anything an older build of this app left in localStorage, so a
  // token from before the cookie switch does not linger where scripts can
  // reach it.
  await storage.removeItem(TOKEN_KEY);
  await storage.removeItem(REFRESH_TOKEN_KEY);
}

/**
 * True when a session might be restorable without asking for a password: on
 * the web that means "the browser may still hold the refresh cookie", which we
 * cannot see from here, so the only way to find out is to try.
 */
export function mayHaveSession(): boolean {
  return USE_COOKIE_AUTH;
}

// ---------- Refresh-token response interceptor ----------
// Deduplicates concurrent refresh attempts: while one refresh is in flight,
// all other 401s wait for the same promise and retry with the new token.
let refreshPromise: Promise<string> | null = null;

/**
 * Renew the session, asking again when the server could not be reached.
 *
 * One try used to be all there was, and its failure — a tunnel, a restart of
 * the server — ended the session. Now only a refusal ends it
 * (lib/session-verdict.ts), and a renewal that got no answer is repeated
 * inside the minute in which the server still takes a spent key for an
 * honest retry.
 */
async function performRefresh(): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      const token = await renewOnce();
      serverReached(true);
      return token;
    } catch (error) {
      if (sessionVerdict(error) === "refused") throw error;
      const wait = renewalRetryDelayMs(attempt);
      if (wait === null) {
        serverReached(false);
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

async function renewOnce(): Promise<string> {
  // On the web the token is not ours to send: the browser attaches the cookie.
  // On a device we still hand it over explicitly from secure storage.
  const refreshToken = USE_COOKIE_AUTH
    ? undefined
    : await storage.getItem(REFRESH_TOKEN_KEY);
  if (!USE_COOKIE_AUTH && !refreshToken) {
    throw new Error("No refresh token available");
  }
  // Raw axios call (not `api`) to bypass our own interceptors and avoid recursion
  const { data } = await axios.post<{
    accessToken: string;
    refreshToken?: string;
  }>(`${API_URL}/auth/refresh`, refreshToken ? { refreshToken } : {}, {
    timeout: 10_000,
    withCredentials: USE_COOKIE_AUTH,
    // X-Client belongs here above all. This call bypasses our interceptors
    // on purpose (it would recurse through them), and it is ALSO the only
    // moment a signed-in phone tells the server anything about itself: the
    // session's client details are written on sign-in and on refresh, and
    // nothing else. Without the header here, a phone that stays signed in
    // never reports what it is — which is exactly why «Управление
    // пользователями» kept showing «Неизвестно» for every phone.
    headers: {
      ...(clientDescription() ? { "X-Client": clientDescription()! } : {}),
      ...(USE_COOKIE_AUTH ? { [AUTH_MODE_HEADER]: "cookie" } : {}),
    },
  });
  await setAccessToken(data.accessToken);
  // The server rotates the refresh token on every use: the one we just sent is
  // now spent, and sending it again is read as a stolen token and signs the
  // account out everywhere. Storing the replacement is not optional.
  // The rotated token comes back in the body only on a device; in cookie mode
  // the server has already replaced the cookie and sends nothing here.
  //
  // The guard is on the mode, not on whether a token happens to be present. If
  // something between us and the server ever dropped the X-Auth-Mode header,
  // the reply would carry the token again and a plain presence check would
  // quietly write it back into localStorage — undoing the whole change without
  // a single visible symptom.
  if (!USE_COOKIE_AUTH) {
    if (data.refreshToken) {
      await storage.setItem(REFRESH_TOKEN_KEY, data.refreshToken);
    }
  } else if (data.refreshToken) {
    console.warn(
      "[auth] server returned a refresh token in cookie mode — the X-Auth-Mode header is not reaching it",
    );
  }
  return data.accessToken;
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const original = error.config as any;

    const is401 = error.response?.status === 401;
    const isAuthEndpoint =
      original?.url?.includes("/auth/refresh") ||
      original?.url?.includes("/auth/login") ||
      original?.url?.includes("/auth/bootstrap");

    if (is401 && original && !original._retry && !isAuthEndpoint) {
      original._retry = true;

      try {
        if (!refreshPromise) {
          refreshPromise = performRefresh().finally(() => {
            refreshPromise = null;
          });
        }
        const newAccessToken = await refreshPromise;

        if (original.headers) {
          original.headers.Authorization = `Bearer ${newAccessToken}`;
        }
        return api.request(original);
      } catch (renewal) {
        // The renewal failed — and WHY decides everything. Only a refusal
        // means the session is dead; a server that could not be reached says
        // nothing about it, and the keys stay where they are.
        if (sessionVerdict(renewal) === 'refused') {
          await clearAuthTokens();
          onAuthFailure?.();
          return Promise.reject(error);
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (error as any).sessionKept = true;
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  },
);

// =============================================================
// Push notifications (Phase G)
// =============================================================

export interface PushDeviceInfo {
  platform: string;
  osVersion?: string | null;
  /** Android channels the app has made; «people» lets the server name a person (lib/push-notifications). */
  channels?: string[];
}

/** What the server stores of a device's own account of itself. */
export type DevicePushState =
  | "ok"
  | "denied"
  | "off"
  | "not_installed"
  | "unsupported"
  | "no_token";

export interface NotificationTestResult {
  status: "sent" | "no_device" | "failed";
  channel: "phone" | "web" | null;
}

export type UnreachableReason =
  | "no_login"
  | "never_opened"
  | "not_installed"
  | "denied"
  | "off"
  | "unsupported"
  | "no_token"
  | "unknown";

export interface NotificationReachRow {
  publisherId: string;
  displayName: string;
  hasLogin: boolean;
  receives: boolean;
  reason: UnreachableReason | null;
  platform: string | null;
  clientKind: string | null;
  seenAt: string | null;
  phones: number;
  browsers: number;
  upcoming: number;
  /** A letter stands in for the device: a login with an address (R-40). */
  letters: boolean;
  lastTest: { at: string; status: string } | null;
}

export interface NotificationReach {
  total: number;
  receiving: number;
  unreachable: number;
  unreachableWithParts: number;
  rows: NotificationReachRow[];
}

export interface PendingNoticeRow {
  publisherId: string;
  displayName: string;
  tone: "assigned" | "removed";
  label: string;
  /** push — a device takes it; email — a letter; none — no way at all. */
  reach: "push" | "email" | "none";
  nextWord: string | null;
}

export interface PendingNotice {
  meetingDate: string | null;
  rows: PendingNoticeRow[];
  /** False when somebody would otherwise not hear before the meeting. */
  canWait: boolean;
  /** The first evening the ladder speaks of any of it, when waiting. */
  nextWord: string | null;
}

/** The server's answer for a published meeting's card (21 October 2026). */
export interface NoticeStatus {
  state: "none" | "pending" | "evening" | "sent";
  /** When the edits go out (pending, evening). */
  dueAt: string | null;
  /** The meeting is less than three hours away. */
  soon: boolean;
  /** «Отправить вечером» is on offer, and for when. */
  eveningAt: string | null;
  rows: PendingNoticeRow[];
  /** The last sending, today only. */
  sentAt: string | null;
  sentNames: string | null;
}

export type ReminderLadder = "full" | "short";

/** How much the congregation was told over the last days — counts only (R-42). */
export interface NotificationVolume {
  days: number;
  total: number;
  undelivered: number;
  byCategory: Record<NotificationCategory | "other", number>;
  people: number;
  averagePerPerson: number;
  mostForOne: number;
}

export const notificationsApi = {
  /** Admin only: who the congregation's notifications reach. */
  async reach(): Promise<NotificationReach> {
    const { data } = await api.get<NotificationReach>("/notifications/reach");
    return data;
  },
  /** Admin only: how much was said over the last 30 days. */
  async volume(): Promise<NotificationVolume> {
    const { data } = await api.get<NotificationVolume>("/notifications/volume");
    return data;
  },
};

export const pushApi = {
  register: async (
    token: string,
    deviceInfo: PushDeviceInfo,
  ): Promise<void> => {
    await api.post("/push-tokens", { token, deviceInfo });
  },
  unregister: async (token: string): Promise<void> => {
    await api.delete("/push-tokens", { data: { token } });
  },
};

// =============================================================
// Activity feed (Phase H)
// =============================================================

export type ActivityFeedEntryType =
  | "status_change"
  | "report_submitted"
  | "report_updated"
  | "override_applied"
  | "override_cleared"
  | "other";

export interface ActivityFeedEntry {
  id: string;
  type: ActivityFeedEntryType;
  occurredAt: string;
  actorName: string | null;
  targetType: "publisher" | "service_report" | "other";
  targetId: string;
  summary: string;
  publisherName?: string;
  reportMonth?: string;
  oldStatus?: string;
  newStatus?: string;
}

export interface ActivityFeedResponse {
  items: ActivityFeedEntry[];
  nextCursor: string | null;
}

export const activityApi = {
  list: async (opts: {
    limit?: number;
    before?: string;
  }): Promise<ActivityFeedResponse> => {
    const params: Record<string, any> = {};
    if (opts.limit != null) params.limit = opts.limit;
    if (opts.before != null) params.before = opts.before;
    const { data } = await api.get<ActivityFeedResponse>("/activity-feed", {
      params,
    });
    return data;
  },
};

// ---- Auxiliary pioneers (Служение → Подсобное пионерское служение) ----

export interface AuxPioneerMonthRow {
  id: string;
  publisherId: string;
  publisherName: string;
  startMonth: string;
  endMonth: string | null;
  untilCancelled: boolean;
  /** HIS goal this month: 15 when he took the reduced one, else 30. */
  hourGoal: number;
  /** Months of the period with 15 hours («YYYY-MM»); absent from older servers. */
  reducedMonths?: string[];
}

/** Why a month allows an auxiliary pioneer 15 hours (29 October 2026). */
export type AuxReducedReason = "march_april" | "memorial" | "co_visit" | "campaign";

export interface AuxPioneerJournalRow {
  id: string;
  publisherId: string;
  publisherName: string;
  startMonth: string;
  endMonth: string | null;
  untilCancelled: boolean;
  state: "upcoming" | "serving" | "finished";
  currentPioneerType: PioneerType;
}

/** One own enrolment period. */
export interface MyAuxPioneerPeriod {
  startMonth: string;
  endMonth: string | null;
  untilCancelled: boolean;
}

/**
 * The signed-in publisher's own standing around a month: the period covering
 * it, and the next one that has not started yet.
 */
export interface MyAuxPioneerStatus {
  serving: boolean;
  current: MyAuxPioneerPeriod | null;
  upcoming: MyAuxPioneerPeriod | null;
  /** His goal in the month asked about (29 October 2026); absent from older servers. */
  hourGoal?: number | null;
}

/** This month's auxiliary pioneers, as everybody is told: names only. */
export interface AuxPioneersServingNow {
  month: string;
  people: { publisherId: string; name: string }[];
}

export const auxiliaryPioneersApi = {
  /**
   * Who serves THIS month — the one answer about auxiliary pioneers given to
   * everybody. No month can be asked for; the server takes the
   * congregation's own. The two below are for those who keep the list.
   */
  async servingNow(): Promise<AuxPioneersServingNow> {
    const { data } = await api.get<AuxPioneersServingNow>(
      "/auxiliary-pioneers/serving-now",
    );
    return data;
  },
  async listForMonth(monthIso: string): Promise<{
    month: string;
    hourGoal: number;
    /** Why this month allows 15 hours; empty when it does not. Older servers leave it out. */
    reasons?: AuxReducedReason[];
    rows: AuxPioneerMonthRow[];
  }> {
    const { data } = await api.get("/auxiliary-pioneers", {
      params: { month: monthIso },
    });
    return data;
  },
  async journal(): Promise<AuxPioneerJournalRow[]> {
    const { data } = await api.get<AuxPioneerJournalRow[]>(
      "/auxiliary-pioneers/journal",
    );
    return data;
  },
  /**
   * The caller's OWN standing in a month — never the roster: whether they
   * serve in it, the period covering it, and the next one not yet started.
   */
  async mine(monthIso: string): Promise<MyAuxPioneerStatus> {
    const { data } = await api.get<MyAuxPioneerStatus>(
      "/auxiliary-pioneers/mine",
      { params: { month: monthIso } },
    );
    return data;
  },
  async create(input: {
    publisherId: string;
    startMonth: string;
    endMonth?: string;
    untilCancelled?: boolean;
    note?: string;
    /** Months taking 15 hours; left out, the server takes 15 wherever it is open. */
    reducedMonths?: string[];
  }): Promise<void> {
    await api.post("/auxiliary-pioneers", input);
  },
  /** One month's goal of a period — 15 or 30 — where the month allows 15. */
  async setNorm(id: string, month: string, hours: 15 | 30): Promise<void> {
    await api.patch(`/auxiliary-pioneers/${id}/norm`, { month, hours });
  },
  /** Which months from `from` to `to` allow 15 hours, and why. */
  async reducible(
    from: string,
    to: string,
  ): Promise<{ month: string; reasons: AuxReducedReason[] }[]> {
    const { data } = await api.get("/auxiliary-pioneers/reducible", {
      params: { from: from.slice(0, 7), to: to.slice(0, 7) },
    });
    return data;
  },
  async stop(id: string, endMonth?: string): Promise<void> {
    await api.patch(`/auxiliary-pioneers/${id}/stop`, { endMonth });
  },
  async update(
    id: string,
    input: {
      startMonth?: string;
      endMonth?: string;
      untilCancelled?: boolean;
      reducedMonths?: string[];
    },
  ): Promise<void> {
    await api.patch(`/auxiliary-pioneers/${id}`, input);
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/auxiliary-pioneers/${id}`);
  },
  /** «Отменить» after a delete: the same period comes back (30 November 2026). */
  async restore(id: string): Promise<void> {
    await api.post(`/auxiliary-pioneers/${id}/restore`);
  },
};

// ---- The S-205b application online (29 October 2026) ----

export type CommitteeSeat = "body_coordinator" | "secretary" | "service_overseer";
export const COMMITTEE_SEATS: CommitteeSeat[] = [
  "body_coordinator",
  "secretary",
  "service_overseer",
];

/** The applicant's own view: no brothers, no places. */
export interface MyAuxApplication {
  id: string;
  months: string[];
  untilCancelled: boolean;
  reducedMonths: string[];
  status: "pending" | "approved";
  createdAt: string;
  approvedAt: string | null;
  /** A brother has answered: it can no longer be changed. */
  answered: boolean;
}

export interface AuxSeatView {
  seat: CommitteeSeat;
  holders: { userId: string; name: string }[];
  open: boolean;
  openReason: "applicant" | "passed" | "absent" | "opened" | null;
  openedAt: string | null;
  approved: boolean;
  approvedAt: string | null;
  approverName: string | null;
  unfillable: boolean;
}

export interface AuxApplicationView {
  id: string;
  publisherId: string;
  publisherName: string;
  /** For the S-205b print: «спланировал» or «спланировала». */
  publisherGender?: string | null;
  groupName: string | null;
  months: string[];
  untilCancelled: boolean;
  reducedMonths: string[];
  status: "pending" | "approved";
  source: "app" | "paper";
  paperDate: string | null;
  createdAt: string;
  approvedAt: string | null;
  seats: AuxSeatView[];
  can: {
    approveSeat: CommitteeSeat | null;
    approveOpenSeats: CommitteeSeat[];
    pass: boolean;
    openSeats: CommitteeSeat[];
    withdraw: boolean;
  };
}

export interface AuxApplicationInput {
  months: string[];
  untilCancelled?: boolean;
  reducedMonths?: string[];
  confirmed: boolean;
}

export const auxApplicationsApi = {
  async mine(): Promise<{
    applications: MyAuxApplication[];
    committeeComplete: boolean;
    /** His reports for months now auxiliary, without hours (29 October 2026). */
    reportsWithoutHours?: { reportId: string; month: string }[];
  }> {
    const { data } = await api.get("/aux-applications/mine");
    return data;
  },
  /** He ends his own «until cancelled»; endMonth — the last month, YYYY-MM. */
  async stopMine(endMonth: string): Promise<{ endMonth: string | null }> {
    const { data } = await api.post("/aux-applications/stop-mine", { endMonth });
    return data;
  },
  async committee(): Promise<{ complete: boolean; missing: CommitteeSeat[] }> {
    const { data } = await api.get("/aux-applications/committee");
    return data;
  },
  async list(): Promise<AuxApplicationView[]> {
    const { data } = await api.get<AuxApplicationView[]>("/aux-applications");
    return data;
  },
  async get(id: string): Promise<AuxApplicationView> {
    const { data } = await api.get<AuxApplicationView>(`/aux-applications/${id}`);
    return data;
  },
  async apply(input: AuxApplicationInput): Promise<MyAuxApplication> {
    const { data } = await api.post("/aux-applications", input);
    return data;
  },
  async change(id: string, input: AuxApplicationInput): Promise<MyAuxApplication> {
    const { data } = await api.patch(`/aux-applications/${id}`, input);
    return data;
  },
  async takeBack(id: string): Promise<void> {
    await api.delete(`/aux-applications/${id}`);
  },
  async approve(id: string, seat?: CommitteeSeat): Promise<AuxApplicationView> {
    const { data } = await api.post(`/aux-applications/${id}/approve`, seat ? { seat } : {});
    return data;
  },
  async pass(id: string): Promise<AuxApplicationView> {
    const { data } = await api.post(`/aux-applications/${id}/pass`);
    return data;
  },
  async openSeat(id: string, seat: CommitteeSeat): Promise<AuxApplicationView> {
    const { data } = await api.post(`/aux-applications/${id}/open/${seat}`);
    return data;
  },
  async withdraw(id: string): Promise<void> {
    await api.post(`/aux-applications/${id}/withdraw`);
  },
  async paper(input: {
    publisherId: string;
    months: string[];
    untilCancelled?: boolean;
    reducedMonths?: string[];
    paperDate: string;
    signers: { seat: CommitteeSeat; userId?: string; name?: string }[];
  }): Promise<AuxApplicationView> {
    const { data } = await api.post("/aux-applications/paper", input);
    return data;
  },
  async forPublisher(publisherId: string): Promise<
    {
      id: string;
      months: string[];
      untilCancelled: boolean;
      reducedMonths: string[];
      source: "app" | "paper";
      paperDate: string | null;
      approvedAt: string | null;
      signers: string[];
    }[]
  > {
    const { data } = await api.get(`/aux-applications/publisher/${publisherId}`);
    return data;
  },
};

// ---------------------------------------------------- Подсобные по годам

/**
 * One month of one person in the history by service years (29 October 2026):
 * reported — hours came in; awaiting — begun, no hours yet; ahead — not
 * begun; pending — in an application still before the committee.
 */
export interface AuxCell {
  month: string;
  goal: 15 | 30;
  hours: number | null;
  state: "reported" | "awaiting" | "ahead" | "pending";
  untilCancelled: boolean;
}

export interface AuxYearRow {
  publisherId: string;
  name: string;
  untilCancelled: boolean;
  cells: AuxCell[];
  months: number;
  hours: number;
}

export interface AuxYearView {
  year: number;
  years: number[];
  months: string[];
  current: string;
  reducible: { month: string; reasons: AuxReducedReason[] }[];
  counts: { month: string; serving: number; pending: number }[];
  rows: AuxYearRow[];
  totals: { people: number; months: number; hours: number };
}

export interface AuxCardView {
  totalMonths: number;
  since: number | null;
  pending: {
    id: string;
    months: string[];
    untilCancelled: boolean;
    reducedMonths: string[];
  } | null;
  years: { year: number; cells: AuxCell[]; hours: number; paper: boolean }[];
}

export const auxYearApi = {
  async year(year?: number): Promise<AuxYearView> {
    const { data } = await api.get<AuxYearView>("/auxiliary-pioneers/year", {
      params: year ? { year } : {},
    });
    return data;
  },
  /** «С месяца по месяц», YYYY-MM, at most twelve months — for the print. */
  async range(from: string, to: string): Promise<AuxYearView> {
    const { data } = await api.get<AuxYearView>("/auxiliary-pioneers/range", {
      params: { from, to },
    });
    return data;
  },
  /** His own years — for «Моё подсобное служение» (2 December 2026). */
  async mine(): Promise<AuxCardView> {
    const { data } = await api.get<AuxCardView>("/auxiliary-pioneers/year/mine");
    return data;
  },
  async card(publisherId: string): Promise<AuxCardView> {
    const { data } = await api.get<AuxCardView>(
      `/auxiliary-pioneers/publisher/${publisherId}`,
    );
    return data;
  },
};

// ---------------------------------------------------------------- Журнал

export interface JournalPerson {
  id: string;
  name: string | null;
}

export interface JournalEntry {
  id: string;
  occurredAt: string;
  action: "CREATE" | "UPDATE" | "DELETE" | "RESTORE" | "VIEW" | "DOWNLOAD" | "DENY" | "PUBLISH";
  source: "user" | "system" | "computed";
  entityType: string;
  entityId: string;
  actor: JournalPerson | null;
  subject: JournalPerson | null;
  changedFields: string[];
  /** Values as they were before the change; null for events with no history. */
  before: Record<string, unknown> | null;
  /**
   * Whether «вернуть как было» would work on this entry.
   *
   * Decided by the server, which owns the list of what can come back — the app
   * used to show the button on every edit and let the sheet break the news.
   */
  canRevert?: boolean;
  /**
   * A deletion since taken back: when (3 December 2026). The return has its
   * own entry; this only says, on the deletion, that it is no longer so.
   */
  restoredAt?: string | null;
  /**
   * A deletion its restore refuses (the task raised again, the week taken
   * since): why, said on the entry instead of a button that would say no.
   */
  restoreRefusal?: { reason: string; refusal?: { status: number; body: unknown } };
  /**
   * Which item the entry is about — the meeting, the date, the part. Null when
   * it cannot be resolved (usually because the item has since been deleted).
   */
  context: {
    date?: string;
    eventType?: string;
    kind?: string;
    /** The meeting's own day; `date` is its week's Monday. */
    day?: string;
    title?: string;
    /** «2026-11»: a report's month. */
    month?: string;
  } | null;
  detail: Record<string, unknown> | null;
  /** Values cleared at the subject's request; the entry itself remains. */
  redacted: boolean;
}

export interface JournalPage {
  items: JournalEntry[];
  nextCursor: string | null;
  /** Ids mentioned anywhere on the page, mapped to readable names. */
  names: Record<string, string>;
}

export interface JournalFilters {
  limit?: number;
  before?: string;
  entityType?: string;
  action?: string;
  /** Everything about this person, by his card's id or his account's. */
  personId?: string;
  /** What this person changed himself. */
  doneBy?: string;
  actorUserId?: string;
  from?: string;
  to?: string;
  /** Only deletions that can still be brought back. */
  restorable?: "1";
}

export interface RevertPlan {
  supported: boolean;
  /**
   * notAnEdit | redacted | entityNotSupported | nothingRevertable | gone;
   * for a deletion also notLatest, or the restore's own refusal code.
   */
  reason?: string;
  /** A deletion the restore refuses: its refusal, as the restore sends it. */
  refusal?: { status: number; body: unknown };
  fields: { field: string; from: unknown; to: unknown }[];
  /** How many times the record was edited AFTER this entry. */
  changedAfter: number;
}

export interface AppVersionInfo {
  /** The newest build handed out, or null when nothing is announced. */
  current: string | null;
  /** The oldest build still able to talk to this server. */
  minimum: string | null;
  downloadUrl: string;
}

export const appVersionApi = {
  async get(): Promise<AppVersionInfo> {
    const { data } = await api.get<AppVersionInfo>("/app-version");
    return data;
  },
};

/**
 * Why a brother must not audit the accounts, per brother.
 *
 * Asked as the choice is made, so the answer arrives before the save rather
 * than as a refusal after it. Two of the three are refusals and one is advice.
 */
export const taskRulesApi = {
  async auditObjections(
    publisherIds: string[],
  ): Promise<Record<string, "isSecretary" | "keepsAccounts" | "didPrevious">> {
    if (publisherIds.length === 0) return {};
    const { data } = await api.get<
      Record<string, "isSecretary" | "keepsAccounts" | "didPrevious">
    >("/tasks/audit-objections", {
      params: { publisherIds: publisherIds.join(",") },
    });
    return data;
  },
};

/** Whether THIS person arranges the elders' meeting (coordinator, assistant, admin). */
export interface AgendaRights {
  mayBuild: boolean;
}

export const agendaApi = {
  async rights(meetingId: string): Promise<AgendaRights> {
    const { data } = await api.get<AgendaRights>(
      `/tasks/meetings/${meetingId}/rights`,
    );
    return data;
  },
  async approve(meetingId: string): Promise<EldersMeeting> {
    const { data } = await api.post<EldersMeeting>(
      `/tasks/meetings/${meetingId}/approve`,
    );
    return data;
  },
};

export const journalApi = {
  async list(filters: JournalFilters = {}): Promise<JournalPage> {
    const { data } = await api.get<JournalPage>("/journal", {
      params: filters,
    });
    return data;
  },
  /** Who changed anything, those who did most first. */
  async authors(): Promise<JournalPerson[]> {
    const { data } = await api.get<JournalPerson[]>("/journal/authors");
    return data;
  },
  /** Whose history can be asked for: those who left as well. */
  async people(): Promise<{ id: string; name: string; left: boolean }[]> {
    const { data } = await api.get<{ id: string; name: string; left: boolean }[]>("/journal/people");
    return data;
  },
  /** What a revert would change — asked before it is done. */
  async revertPlan(id: string): Promise<RevertPlan> {
    const { data } = await api.get<RevertPlan>(`/journal/${id}/revert`);
    return data;
  },
  async revert(id: string): Promise<void> {
    await api.post(`/journal/${id}/revert`);
  },
};

// ------------------------------------------------- Посещаемость встреч (S-3)

export type AttendanceKind = "midweek" | "weekend" | "memorial";
export type NotHeldReason = "weather" | "hall" | "other";

export interface AttendanceRow {
  date: string;
  eventType: AttendanceKind;
  /** Everyone present — in the hall and by video; what every form reads. */
  count: number | null;
  /** The part of `count` that joined by video; null when nobody said. */
  onlineCount?: number | null;
  notHeld: boolean;
  notHeldReason?: NotHeldReason | null;
  note?: string | null;
  /** False when the meeting happened but no figure has been entered yet. */
  recorded: boolean;
  /** Who entered the figure and when it was last written. */
  recordedByName?: string | null;
  recordedAt?: string | null;
  /** True when the figure was changed after it was first entered. */
  corrected?: boolean;
  /**
   * Recorded on a day that, by today's rules, has no meeting of this kind
   * (the visit's day changed or it was removed afterwards). Still counted.
   */
  offSchedule?: boolean;
}

export interface AttendanceMonth {
  month: string;
  midweek: AttendanceRow[];
  weekend: AttendanceRow[];
  midweekTotal: number;
  midweekAverage: number | null;
  weekendTotal: number;
  weekendAverage: number | null;
  /**
   * The Memorial, kept apart from the two — a line of its own, not a third
   * column: it happens once a year, and a column would stand empty for eleven
   * months. No average: one evening has nothing to be averaged against.
   */
  memorial: AttendanceRow[];
  memorialTotal: number;
  /**
   * A branch visit's special meeting that replaces nothing (R-12): counted
   * apart, never in the S-3 or the year's line. Absent from older servers.
   */
  special?: AttendanceRow[];
  specialTotal?: number;
  /** Meetings of the month that took place and have no figure yet. */
  midweekMissing?: number;
  weekendMissing?: number;
  midweekOnlineAverage?: number | null;
  weekendOnlineAverage?: number | null;
}

/** The year's line, counted on the server and nowhere else. */
export interface AttendanceYearly {
  midweekAverage: number | null;
  weekendAverage: number | null;
  midweekMonths: number;
  weekendMonths: number;
  midweekOnlineAverage: number | null;
  weekendOnlineAverage: number | null;
  expected: number;
  recorded: number;
}

export interface AttendanceYear {
  startYear: number;
  months: AttendanceMonth[];
  yearly?: AttendanceYearly;
  gaps?: { date: string; eventType: AttendanceKind }[];
  previous?: {
    months: {
      month: string;
      midweekAverage: number | null;
      weekendAverage: number | null;
    }[];
    midweekAverage: number | null;
    weekendAverage: number | null;
  } | null;
  /** What already went to the branch. */
  sent?: {
    annual: { midweekAverage: number | null; weekendAverage: number | null } | null;
    months: string[];
  };
}

/** A meeting already held with no figure yet. */
export interface PendingMeeting {
  date: string;
  eventType: AttendanceKind;
  /** The card's meeting: when it begins (4 November 2026). */
  startTime?: string | null;
  /** Minutes from the server's answer to the start; 0 once begun or with no time. */
  startsInMinutes?: number;
}

export interface PendingAttendance {
  /** Today's meetings open for a figure and still without one. */
  meetings: PendingMeeting[];
  /** Today's meetings that have one — «Записано: 96 · изменить». */
  recordedToday?: AttendanceRow[];
  /** Every meeting still without a figure (the closed year's too, to 20 September). */
  outstandingThisYear: number;
  /** Meetings before today without a figure; today's is the card's (4 November 2026). */
  owed?: number;
  outstandingPreviousYear?: number;
  /** The newest few of them. */
  gaps?: PendingMeeting[];
}

export interface AttendanceInput {
  date: string;
  eventType: AttendanceKind;
  count?: number;
  onlineCount?: number | null;
  notHeld?: boolean;
  notHeldReason?: NotHeldReason | null;
  note?: string | null;
  /** Nothing was recorded when the person began: tell him if somebody was first. */
  expectNew?: boolean;
  /** …or the stamp of the figure he was correcting. */
  expectedRecordedAt?: string;
}

export const attendanceApi = {
  async pending(): Promise<PendingAttendance> {
    const { data } = await api.get<PendingAttendance>(
      "/meeting-attendance/pending",
    );
    return data;
  },
  async serviceYear(startYear?: number): Promise<AttendanceYear> {
    const { data } = await api.get<AttendanceYear>(
      "/meeting-attendance/service-year",
      { params: startYear ? { startYear } : undefined },
    );
    return data;
  },
  async record(input: AttendanceInput): Promise<void> {
    await api.post("/meeting-attendance", input);
  },
  async remove(input: { date: string; eventType: AttendanceKind }): Promise<void> {
    await api.delete("/meeting-attendance", { params: input });
  },
  async move(input: {
    date: string;
    eventType: AttendanceKind;
    toDate: string;
  }): Promise<void> {
    await api.post("/meeting-attendance/move", input);
  },
};

// ------------------------------------------- Как прошла встреча (ведение)

/**
 * One part of a midweek meeting as the chairman's screen walked it — kept on
 * the server SEVEN DAYS, for the chairman and the elders (14 October 2026).
 */
export interface ConductRunSegment {
  key: string;
  assignmentId: string | null;
  /** Who took the part at the time: the speaker, then his assistant. */
  publisherIds: string[];
  /** The programme's own minutes, in seconds — no counsel minute. */
  plannedSec: number;
  actualSec: number;
  /** After a student part: seconds until the next part began. */
  counselSec: number | null;
  /**
   * When the part began, in seconds from the meeting's start (16 October
   * 2026) — where the pauses between parts fell. Absent in older results.
   */
  startSec?: number | null;
  /** False: nobody timed this part (R-85). Absent: measured. */
  measured?: boolean;
}

export interface ConductRun {
  weekStartDate: string;
  segments: ConductRunSegment[];
  /** Wall-clock seconds, first part to the end, pauses included. */
  totalSec: number;
  /** The programme's minutes for the whole meeting, in seconds. */
  plannedSec: number;
  /** When the first part began (16 October 2026); null in older results. */
  startedAt?: string | null;
  /** How often the running device lost the server, and its seconds (R-84). */
  linkDrops?: number | null;
  linkDropSec?: number | null;
  savedAt: string;
  /**
   * The last day it is kept (YYYY-MM-DD): the 4th day after the meeting, in
   * the congregation's calendar (28 October 2026). Absent from older servers.
   */
  keepUntil?: string;
}

/** What finished meetings taught the forecast (R-76): seconds, no names. */
export interface ConductAverages {
  prayer: number | null;
  songLead: number | null;
  walk: number | null;
  counsel: number | null;
  meetings: number;
}

export const conductRunsApi = {
  async averages(kind: ConductKindWire = "midweek"): Promise<ConductAverages> {
    const { data } = await api.get<{ averages: ConductAverages }>("/conduct-runs/averages", {
      params: { kind },
    });
    return data.averages;
  },
  /**
   * «Это была проба»: the result and the run of that week go, on the server,
   * until the meeting's day is over (25 October 2026).
   */
  async drop(
    week: string,
    kind: ConductKindWire = "midweek",
  ): Promise<{ result: boolean; run: boolean; wipedAt?: string }> {
    const { data } = await api.delete<{ result: boolean; run: boolean; wipedAt?: string }>("/conduct-runs", {
      params: kind === "weekend" ? { week, kind } : { week },
    });
    return data;
  },
  /** «Отменить» after a wipe: the result and run wiped at that moment come back. */
  async restore(week: string, kind: ConductKindWire, wipedAt: string): Promise<{ result: boolean; run: boolean }> {
    const { data } = await api.post<{ result: boolean; run: boolean }>("/conduct-runs/restore", null, {
      params: { week, kind, at: wipedAt },
    });
    return data;
  },
  /** Null when there is none, or it is older than seven days. */
  async get(week: string, kind: ConductKindWire = "midweek"): Promise<ConductRun | null> {
    const { data } = await api.get<{ run: ConductRun | null }>("/conduct-runs", {
      params: kind === "weekend" ? { week, kind } : { week },
    });
    return data.run;
  },
  async save(input: {
    weekStartDate: string;
    segments: ConductRunSegment[];
    totalSec: number;
    plannedSec: number;
    startedAt?: string | null;
    linkDrops?: number | null;
    linkDropSec?: number | null;
    /** The weekend meeting (18 October 2026); none — midweek. */
    eventType?: "weekend";
  }): Promise<void> {
    await api.put("/conduct-runs", input);
  },
};

/** The meeting as it runs — server conduct-live (15 October 2026). */
export interface ConductLive {
  weekStartDate: string;
  epoch: number;
  /** The run in SERVER time — read through lib/conduct-live.ts fromWire. */
  state: unknown;
  controllerUserId: string;
  controllerName: string | null;
  /** Whether THIS DEVICE's taps are the ones that count. */
  mine: boolean;
  /**
   * This account runs it on another of its devices (18 October 2026); absent
   * from a server before that.
   */
  mineElsewhere?: boolean;
  controllerSeenAt: string;
  chairmanSeenAt: string | null;
  updatedAt: string;
}

export interface ConductLiveAnswer {
  live: ConductLive | null;
  /** Only on a read: who the asker is for this meeting. */
  roles?: LiveRoles;
  /** When the meeting's programme last changed — a newer one is read at once. */
  programmeStamp?: string | null;
  serverNowMs: number;
}

/**
 * Every answer says what time it is on the server; the samples are kept here
 * and the screen shifts the run's times by the best of them.
 */
const clockSamples: { offset: number; rtt: number }[] = [];
export function serverClockOffset(): number {
  return bestOffset(clockSamples);
}
async function timed<T extends { serverNow: string }>(
  call: () => Promise<{ data: T }>,
): Promise<T & { serverNowMs: number }> {
  const sentAt = Date.now();
  const { data } = await call();
  const receivedAt = Date.now();
  const serverNowMs = Date.parse(data.serverNow);
  if (Number.isFinite(serverNowMs)) {
    clockSamples.push(offsetSample(sentAt, receivedAt, serverNowMs));
    if (clockSamples.length > 15) clockSamples.shift();
  }
  return { ...data, serverNowMs: Number.isFinite(serverNowMs) ? serverNowMs : receivedAt };
}

/**
 * Which meeting is run (18 October 2026). The midweek one is asked for as
 * before — no kind at all — so nothing changes on the wire for it.
 */
export type ConductKindWire = "midweek" | "weekend";

export const conductLiveApi = {
  /**
   * `practice`: the rehearsal of that meeting (R-73, 22 November 2026) — its
   * own row on the server, read by its runner and the stage screen.
   */
  async get(week: string, kind: ConductKindWire = "midweek", practice = false): Promise<ConductLiveAnswer> {
    const device = await deviceId();
    return timed(() =>
      api.get<{ live: ConductLive | null; roles: LiveRoles; programmeStamp?: string | null; serverNow: string }>(
        "/conduct-live",
        // Short: a hung ask must fail fast, so the next one goes out
        // (lib/conduct-live.ts LIVE_REQUEST_TIMEOUT_MS).
        {
          params: {
            ...(kind === "weekend" ? { week, kind, device } : { week, device }),
            ...(practice ? { practice: "1" } : {}),
          },
          timeout: LIVE_REQUEST_TIMEOUT_MS,
        },
      ),
    );
  },
  /** A tap of the controller. 409 CONDUCT_LIVE_NOT_YOURS: somebody else runs it now. */
  async put(
    input: { weekStartDate: string; epoch: number; state: unknown },
    kind: ConductKindWire = "midweek",
    practice = false,
  ): Promise<ConductLiveAnswer> {
    const device = await deviceId();
    return timed(() =>
      api.put<{ live: ConductLive; serverNow: string }>("/conduct-live", {
        ...(kind === "weekend" ? { ...input, eventType: kind, deviceId: device } : { ...input, deviceId: device }),
        // Said every time (R-73): the server holds the meeting itself to its
        // day only for an app that says which one it sends.
        practice,
      }),
    );
  },
  /** Whether the guest speaker stays for the closing prayer (R-87); null — not known after all. */
  async guestStays(weekStartDate: string, stays: boolean | null, about: string): Promise<{ stays: boolean | null }> {
    const { data } = await api.put<{ stays: boolean | null }>("/conduct-live/guest-stays", { weekStartDate, stays, about });
    return data;
  },
  /** «Взять ведение»: from now on this device's taps count. */
  async take(
    weekStartDate: string,
    kind: ConductKindWire = "midweek",
    rehearsal?: { state: unknown },
    /** The meeting as THIS device counted it with no signal goes on (R-82). */
    own?: { state: unknown },
    /**
     * A first tap over a row not begun (R-84): the row's updatedAt as last
     * seen. 409 if it has changed — somebody began meanwhile.
     */
    seenUpdatedAt?: string,
  ): Promise<ConductLiveAnswer> {
    const device = await deviceId();
    return timed(() =>
      api.post<{ live: ConductLive; serverNow: string }>("/conduct-live/take", {
        ...(kind === "weekend"
          ? { weekStartDate, eventType: kind, deviceId: device }
          : { weekStartDate, deviceId: device }),
        // A rehearsal begun on this device: its row is taken with its run.
        ...(rehearsal ? { practice: true, state: rehearsal.state } : { practice: false, ...(own ? { state: own.state } : {}) }),
        ...(seenUpdatedAt ? { seenUpdatedAt } : {}),
      }),
    );
  },
  /**
   * The rehearsal the stage screen shows when no meeting runs today (R-73):
   * the congregation's latest under two hours old, with its week — or null.
   */
  async stagePractice(): Promise<{
    practice: { weekStartDate: string; kind: ConductKindWire; live: ConductLive } | null;
    serverNowMs: number;
  }> {
    return timed(() =>
      api.get<{
        practice: { weekStartDate: string; kind: ConductKindWire; live: ConductLive } | null;
        serverNow: string;
      }>("/conduct-live/stage-practice", { timeout: LIVE_REQUEST_TIMEOUT_MS }),
    );
  },
};

// ------------------------------------------- Годовой отчёт собрания (S-10)

export interface CountedPublisher {
  id: string;
  name: string;
  /** The month that put them in this group, where one applies. */
  month?: string;
}

export interface MonthlyReporters {
  month: string;
  count: number;
}

export interface AnnualFigures {
  startYear: number;
  /** Reports received per month — the shape of the year, not a judgement. */
  monthlyReporters: MonthlyReporters[];
  active: CountedPublisher[];
  becameInactive: CountedPublisher[];
  reactivated: CountedPublisher[];
  /** Inactive as things stand — NOT the figure the form asks for. */
  inactiveNow: CountedPublisher[];
  /** Silent since the records begin: when their break started is on paper. */
  lapseUnknown: CountedPublisher[];
  deaf: CountedPublisher[];
  blind: CountedPublisher[];
  imprisoned: CountedPublisher[];
}

export const annualReportApi = {
  async figures(startYear?: number): Promise<AnnualFigures> {
    const { data } = await api.get<AnnualFigures>("/annual-report", {
      params: startYear ? { startYear } : undefined,
    });
    return data;
  },
  /** What went to the branch for the year, beside what the reports say now. */
  async sent(startYear: number): Promise<AnnualSentView> {
    const { data } = await api.get<AnnualSentView>("/annual-report/sent", {
      params: { startYear },
    });
    return data;
  },
  /** «This is what I sent» — saved, or corrected. */
  async saveSent(input: {
    startYear: number;
    sentOn: string;
    figures: AnnualNumbers;
  }): Promise<AnnualSentView> {
    const { data } = await api.put<AnnualSentView>(
      "/annual-report/sent",
      input,
    );
    return data;
  },
};

/** The S-10 lines that are lists of people. */
export type AnnualListKey =
  | "active"
  | "becameInactive"
  | "reactivated"
  | "deaf"
  | "blind"
  | "imprisoned";

export type AnnualNumberKey =
  | AnnualListKey
  | "midweekAverage"
  | "weekendAverage";

export type AnnualNumbers = Record<AnnualNumberKey, number | null>;

export interface AnnualDriftLine {
  key: AnnualNumberKey;
  sent: number | null;
  now: number | null;
  people: {
    id: string;
    name: string;
    change: "added" | "removed";
    reasons: LateFact[];
  }[];
}

export interface AnnualSentView {
  startYear: number;
  /** The day the app freezes its own figures if nobody saved: 20 October. */
  freezeOn: string;
  now: AnnualNumbers;
  sent:
    | null
    | (SentMeta & {
        figures: AnnualNumbers;
        members: Record<AnnualListKey, CountedPublisher[]>;
      });
  drift: AnnualDriftLine[];
  /** August's collection — absent on an older server. */
  lastMonth?: {
    month: string;
    expected: number;
    received: number;
    missing: { id: string; name: string; decidesActive: boolean }[];
  };
}

// ---- Задачи совета старейшин ------------------------------------------

export type TaskArea =
  | "ministry"
  | "teaching"
  | "organisation"
  | "announcements"
  | "accounts"
  | "other";

/**
 * Whom a task is for.
 *
 * The two bodies carry no names: the server resolves their members from
 * current responsibilities every time, so a task follows the office rather
 * than the brother who held it when it was written.
 */
export type TaskAssigneeKind =
  "people" | "service_committee" | "body_of_elders";

export type TaskCompletion = "any" | "each";

export type TaskRecipientKind =
  | "publisher"
  | "responsibility"
  | "service_group"
  | "service_committee"
  | "body_of_elders";

export interface TaskPersonName {
  id: string;
  firstName?: string;
  lastName?: string;
}

/** One recipient of a task, as the server resolved it (R-12). */
export interface TaskRecipient {
  kind: TaskRecipientKind;
  /** «p:<card>», «r:<responsibility>», «g:<group>», or the body's name. */
  key: string;
  /** For «publisher». */
  publisher?: TaskPersonName;
  /** For «responsibility»: its type. */
  responsibility?: string;
  /** For «service_group». */
  serviceGroupId?: string;
  name?: string | null;
  /** Whom it reaches today; for a brother by name, absent. */
  members?: TaskPersonName[];
  /** Nobody holds it now: the service committee stands in. */
  vacant?: boolean;
  /** Marked done for this recipient. */
  done: { by: string | null; at: string } | null;
}

/** «Кому» as the form sends it. */
export interface TaskRecipientInput {
  kind: TaskRecipientKind;
  publisherId?: string;
  responsibility?: string;
  serviceGroupId?: string;
}

export interface ElderTask {
  id: string;
  title: string;
  details: string | null;
  area: TaskArea;
  assigneePublisherId: string | null;
  assigneeKind: TaskAssigneeKind;
  /** Named brothers — empty for the two bodies, which are looked up. */
  assignees?: { id: string; firstName?: string; lastName?: string }[];
  /** Who it actually reaches, resolved by the server for the bodies too. */
  members?: { id: string; firstName?: string; lastName?: string }[];
  /**
   * Whom it is for, one by one, as the server resolved them today (R-12):
   * brothers by name, offices, groups, the committee, the body. Absent from
   * a server older than 4 December 2026.
   */
  recipients?: TaskRecipient[];
  /** One is enough, or each recipient marks its own (R-12). */
  completion?: TaskCompletion;
  /** For «each»: recipients marked, of how many. */
  progress?: { done: number; of: number };
  /** In «Мои задачи» only: the recipients I am reached through. */
  mine?: string[];
  /** In «Мои задачи» only: my part is done. */
  myDone?: boolean;
  /** After «Сделано»: the recipients that press marked. */
  marked?: string[];
  dueDate: string | null;
  /** «19:00» — what «two hours before» counts back from. */
  dueTime: string | null;
  /** Set only on the recurring things the app creates itself. */
  /**
   * Set only on tasks the app itself raised; null on everything a person
   * wrote. The words are written from this, in the reader's own language —
   * which is why a calendar task can never carry a name in its title.
   */
  kind:
    | "accounts_audit"
    | "pioneer_service_review"
    | "service_year_review"
    | "service_overseer_visits"
    | "annual_report_sent"
    | "field_service_month"
    | "pioneer_meeting"
    /** «Замена назначений»: an inactive publisher still holds something. */
    | "inactive_holds"
    /** «Администратор не старейшина» (1 November 2026). */
    | "admin_not_elder"
    /** «Возможно, одна и та же карточка» (1 November 2026). */
    | "possible_duplicate"
    /** Before a circuit assembly: the programme on the screens (period: its date). */
    | "assembly_screens"
    /** Before a regional convention: the 15 minutes before the campaign (period: its date). */
    | "campaign_part"
    /** A Memorial still without its hour or, elsewhere, its address (period: its date). */
    | "memorial_details"
    | "memorial_campaign"
    | null;
  /** Which turn of it — «2026-Q3», «2026». Two audits a year need telling apart. */
  kindPeriod: string | null;
  status: "open" | "done";
  doneAt: string | null;
  /**
   * Who closed it — resolved by the server from their publisher card, null for
   * an account with no card.
   */
  doneByName?: string | null;
  eldersMeetingId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertTaskInput {
  title?: string;
  details?: string | null;
  area?: TaskArea;
  assigneePublisherId?: string | null;
  assigneeKind?: TaskAssigneeKind;
  assigneePublisherIds?: string[];
  /** When sent, it decides whom (R-12); the old fields follow from it. */
  recipients?: TaskRecipientInput[];
  completion?: TaskCompletion;
  dueDate?: string | null;
  dueTime?: string | null;
  /** A period instead of a date; the server turns it into one on save. */
  dueInDays?: number;
  dueInMonths?: number;
  eldersMeetingId?: string | null;
  status?: "open" | "done";
}

export interface EldersMeeting {
  id: string;
  date: string;
  startTime: string | null;
  note: string | null;
  /** A hall from the list, OR a line of one's own — often it is somebody's home. */
  hallId: string | null;
  placeText: string | null;
  /** Who prays, so nobody is asked at the door. */
  openingPrayerPublisherId: string | null;
  closingPrayerPublisherId: string | null;
  /** Until this is set the agenda is the coordinator's alone. */
  approvedAt: string | null;
  approvedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgendaResult {
  meeting: EldersMeeting | null;
  onAgenda: ElderTask[];
  overdue: ElderTask[];
  dueSoon: ElderTask[];
}

/** Elders and admins only — the server refuses everyone else. */
/** One thing an inactive publisher still holds (1 November 2026). */
export interface InactiveHold {
  kind:
    | "part"
    | "duty"
    | "cart"
    | "field_service"
    | "talk"
    | "group"
    | "responsibility"
    | "territory";
  date: string | null;
  /** `date` is the Monday of the week, not the day itself. */
  week: boolean;
  label: string | null;
  code: string | null;
}

export interface TaskHistoryEntry {
  action: "CREATE" | "UPDATE" | "DELETE" | "RESTORE" | string;
  at: string;
  /** The person, by the name on his card; null for the app itself. */
  by: string | null;
  byApp: boolean;
  /** For a change: which fields moved (dueDate, dueTime, status, area, assignees, assigneeKind, kind). */
  fields: string[];
}

export const tasksApi = {
  /** Elders only: the two cards of a «Возможно, одна и та же карточка» task. */
  async possibleDuplicate(taskId: string) {
    const { data } = await api.get<{
      cards: PossibleDuplicateCard[];
      why: DuplicateWhy[];
    }>(`/tasks/${taskId}/possible-duplicate`);
    return data;
  },
  /** «Это разные люди» — remembered, and the task closes. */
  async possibleDuplicateDistinct(taskId: string) {
    await api.post(`/tasks/${taskId}/possible-duplicate/distinct`);
  },
  /** Elders only: whose account the «Администратор не старейшина» task is. */
  async adminNotElder(taskId: string) {
    const { data } = await api.get<{ name: string }>(
      `/tasks/${taskId}/admin-not-elder`,
    );
    return data;
  },
  /** Elders only: whose the «Замена назначений» task is, and what is left. */
  async inactiveHolds(taskId: string) {
    const { data } = await api.get<{ name: string; holds: InactiveHold[] }>(
      `/tasks/${taskId}/inactive-holds`,
    );
    return data;
  },
  async list(status?: "open" | "done") {
    const { data } = await api.get<ElderTask[]>("/tasks", {
      params: status ? { status } : undefined,
    });
    return data;
  },
  async create(input: UpsertTaskInput) {
    const { data } = await api.post<ElderTask>("/tasks", input);
    return data;
  },
  async update(id: string, input: UpsertTaskInput) {
    const { data } = await api.patch<ElderTask>(`/tasks/${id}`, input);
    return data;
  },
  /** Whom «Кому» reaches now, and who of them is not an elder — before saving. */
  async previewRecipients(recipients: TaskRecipientInput[]) {
    const { data } = await api.post<{
      recipients: TaskRecipient[];
      members: (TaskPersonName & { elder: boolean })[];
    }>("/tasks/recipients-preview", { recipients });
    return data;
  },
  async remove(id: string) {
    await api.delete(`/tasks/${id}`);
  },
  /** «Отменить» after a delete: the same task comes back. */
  async restore(id: string) {
    await api.post(`/tasks/${id}/restore`);
  },
  /**
   * Who set the task and what changed since, from the journal (3 December
   * 2026) — for every elder; no words of the task in it.
   */
  async history(id: string): Promise<TaskHistoryEntry[]> {
    const { data } = await api.get<TaskHistoryEntry[]>(`/tasks/${id}/history`);
    return data;
  },

  async meetings() {
    const { data } = await api.get<EldersMeeting[]>("/tasks/meetings");
    return data;
  },
  async createMeeting(input: {
    date: string;
    startTime?: string | null;
    note?: string | null;
    hallId?: string | null;
    placeText?: string | null;
  }) {
    const { data } = await api.post<EldersMeeting>("/tasks/meetings", input);
    return data;
  },
  async updateMeeting(
    id: string,
    input: {
      date?: string;
      startTime?: string | null;
      note?: string | null;
      hallId?: string | null;
      placeText?: string | null;
      openingPrayerPublisherId?: string | null;
      closingPrayerPublisherId?: string | null;
    },
  ) {
    const { data } = await api.patch<EldersMeeting>(
      `/tasks/meetings/${id}`,
      input,
    );
    return data;
  },
  /**
   * Removes a meeting. Its agenda items go with it; the answer says how many
   * there were and how many carried an outcome (absent from an older server).
   */
  async removeMeeting(
    id: string,
  ): Promise<{ date: string; agendaItems: number; agendaOutcomes: number } | null> {
    const { data } = await api.delete<
      { date: string; agendaItems: number; agendaOutcomes: number } | ""
    >(`/tasks/meetings/${id}`);
    return data || null;
  },

  async agenda(meetingId?: string) {
    const { data } = await api.get<AgendaResult>("/tasks/agenda", {
      params: meetingId ? { meetingId } : undefined,
    });
    return data;
  },
};

// ---------------------------------------------------------------- Мой учёт часов

/** One entry of a pioneer's own hours log (29 October 2026). */
export interface ServiceLogEntry {
  id: string;
  day: string; // YYYY-MM-DD
  minutes: number;
  kind: "field" | "credit";
  note: string | null;
}

export type ServiceLogRole =
  | "regular"
  | "special"
  | "missionary"
  | "aux"
  | "aux_pending";

export interface ServiceLogMonth {
  month: string; // YYYY-MM
  /** Null: his report does not ask for hours that month — no log. */
  role: ServiceLogRole | null;
  /** Entries may still be written, changed and removed. */
  open: boolean;
  goal: number | null;
  entries: ServiceLogEntry[];
  fieldMinutes: number;
  creditMinutes: number;
  reportHours: number;
  report: { hours: number | null; byOther: boolean } | null;
  today: string;
  /** The first month of the log in the congregation; null — off. */
  startsFrom?: string | null;
}

export interface ServiceLogEntryInput {
  day: string;
  minutes: number;
  kind: "field" | "credit";
  note?: string | null;
}

export const serviceLogApi = {
  async overview(): Promise<{ months: ServiceLogMonth[] }> {
    const { data } = await api.get("/service-log");
    return data;
  },
  async month(month?: string): Promise<ServiceLogMonth> {
    const { data } = await api.get("/service-log/month", {
      params: month ? { month } : {},
    });
    return data;
  },
  async put(id: string, input: ServiceLogEntryInput): Promise<ServiceLogEntry> {
    const { data } = await api.put(`/service-log/entries/${id}`, input);
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/service-log/entries/${id}`);
  },
};

/**
 * A sheet handed to the server for Safari to print (30 October 2026): iOS
 * does not print in an app opened from the Home Screen. The link lives ten
 * minutes and opens without signing in; the server serves it sandboxed.
 */
export const printDocsApi = {
  async create(html: string): Promise<string> {
    const { data } = await api.post<{ token: string }>("/print-docs", html, {
      headers: { "Content-Type": "text/html" },
    });
    return `${String(api.defaults.baseURL ?? "").replace(/\/$/, "")}/print-docs/${data.token}`;
  },
};

// ---- The annual meeting of the elders with the pioneers (S-211) ----------

export interface PioneerMeetingView {
  id: string;
  date: string;
  timeStart: string | null;
  timeEnd: string | null;
  place: string | null;
  note: string | null;
  serviceYear: number;
  /**
   * Those who conduct it, one or two (9 November 2026): a card — an elder or
   * a ministerial servant — or a name written by hand (id null).
   */
  conductors?: PioneerMeetingConductor[];
  /** The first of them; servers before 9 November 2026 send only this. */
  conductor: { id: string; name: string };
  /** The pioneers invited — those who conduct it are not among them. */
  invitedCount: number;
}

export interface PioneerMeetingConductor {
  id: string | null;
  name: string;
  appointment: string | null;
}

/** Who conducts it, from either server: the list, or the old one elder. */
export function meetingConductors(m: PioneerMeetingView): PioneerMeetingConductor[] {
  if (m.conductors) return m.conductors;
  return m.conductor.name
    ? [{ id: m.conductor.id || null, name: m.conductor.name, appointment: "elder" }]
    : [];
}

export type PioneerMeetingWarning =
  | { kind: "outsideSeason" }
  | { kind: "event"; eventType: string; title: string }
  | { kind: "conductorAway"; name?: string };

export interface PioneerMeetingDetail extends PioneerMeetingView {
  invited: { id: string; name: string; kind: string; away: boolean }[];
  warnings: PioneerMeetingWarning[];
  canManage: boolean;
}

export interface PioneerMeetingInput {
  date: string;
  timeStart?: string | null;
  timeEnd?: string | null;
  place?: string | null;
  /** One or two: a card, or a name written by hand. */
  conductors: { publisherId: string | null; name: string | null }[];
  note?: string | null;
}

export const pioneerMeetingsApi = {
  async list(): Promise<{ canManage: boolean; meetings: PioneerMeetingView[] }> {
    const { data } = await api.get<{ canManage: boolean; meetings: PioneerMeetingView[] }>(
      "/pioneer-meetings",
    );
    return data;
  },
  async get(id: string): Promise<PioneerMeetingDetail> {
    const { data } = await api.get<PioneerMeetingDetail>(`/pioneer-meetings/${id}`);
    return data;
  },
  async create(input: PioneerMeetingInput): Promise<PioneerMeetingDetail> {
    const { data } = await api.post<PioneerMeetingDetail>("/pioneer-meetings", input);
    return data;
  },
  async update(id: string, input: PioneerMeetingInput): Promise<PioneerMeetingDetail> {
    const { data } = await api.patch<PioneerMeetingDetail>(`/pioneer-meetings/${id}`, input);
    return data;
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/pioneer-meetings/${id}`);
  },
  /** «Отменить» after a delete: it stands again, and those told hear so. */
  async restore(id: string): Promise<PioneerMeetingDetail> {
    const { data } = await api.post<PioneerMeetingDetail>(`/pioneer-meetings/${id}/restore`);
    return data;
  },
};


// ---- Merging two cards of one person (1 November 2026) --------------------

export type DuplicateWhy = "name" | "email" | "phone";

export interface PossibleDuplicateCard {
  id: string;
  displayName: string;
  group: string | null;
  departed: boolean;
  createdAt: string;
  memberSince: string | null;
  hasAccount: boolean;
  reports: number;
}

export interface DuplicateCandidate {
  id: string;
  displayName: string;
  group: string | null;
  departed: boolean;
  memberSince: string | null;
  createdAt: string;
  /** Optional: an older server does not say (1 November 2026). */
  reports?: number;
  hasAccount?: boolean;
  why: DuplicateWhy[];
}

export interface MergeCardFacts {
  id: string;
  displayName: string;
  group: string | null;
  appointment: string;
  gender: string;
  birthDate: string | null;
  baptismDate: string | null;
  memberSince: string | null;
  createdAt: string;
  departed: boolean;
  reports: number;
  account: { userId: string; login: string | null; lastSeenAt: string | null } | null;
}

export interface MergeConflictOption {
  id: string;
  side: "kept" | "merged";
  facts: Record<string, string | number | boolean | null>;
}

export interface MergeConflict {
  key: string;
  kind: "report" | "pioneer_spells" | "auxiliary_pioneers";
  month: string | null;
  options: MergeConflictOption[];
}

export interface MergeFieldDiff {
  field: string;
  kept: unknown;
  merged: unknown;
  rule: "take" | "choose";
}

export interface MergePlan {
  kept: MergeCardFacts;
  merged: MergeCardFacts;
  /** table → rows that move */
  moves: Record<string, number>;
  /** table → rows that were the same fact twice and are joined */
  joined: Record<string, number>;
  conflicts: MergeConflict[];
  fields: MergeFieldDiff[];
  accounts: "none" | "move" | "choose";
  needsAdmin: boolean;
  countedTwice: string[];
  /** Somebody said these are two people — or undid their merge. */
  markedDistinct: boolean;
  blockers: string[];
  fingerprint: string;
}

export interface MergeRecord {
  id: string;
  createdAt: string;
  expiresAt: string;
  undoneAt: string | null;
  summary: Record<string, number>;
  mergedName: string | null;
  canUndo: boolean;
}

export const cardMergeApi = {
  /** Cards that may be the person being entered (secretary, admin). */
  async duplicates(q: {
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    exceptId?: string;
  }) {
    const { data } = await api.get<DuplicateCandidate[]>(
      "/card-merge/duplicates",
      { params: q },
    );
    return data;
  },
  /** The merge run and rolled back: exactly what the button would do. */
  async preview(input: {
    keptId: string;
    mergedId: string;
    keepUserId?: string;
  }) {
    const { data } = await api.post<MergePlan>("/card-merge/preview", input);
    return data;
  },
  async merge(input: {
    keptId: string;
    mergedId: string;
    fingerprint: string;
    choices?: Record<string, string>;
    fields?: Record<string, "kept" | "merged">;
    keepUserId?: string;
  }) {
    const { data } = await api.post<{ mergeId: string }>(
      "/card-merge",
      input,
    );
    return data;
  },
  async of(publisherId: string) {
    const { data } = await api.get<MergeRecord[]>(
      `/card-merge/of/${publisherId}`,
    );
    return data;
  },
  async undo(mergeId: string) {
    const { data } = await api.post<{
      restoredId: string;
      notReturned: Record<string, number>;
    }>(`/card-merge/${mergeId}/undo`);
    return data;
  },
};

// ---- Territories (11 November 2026) ----

export interface TerritoryGeometry {
  type: "Polygon" | "MultiPolygon";
  coordinates: unknown;
}

export interface TerritoryAccess {
  seesAll: boolean;
  keeps: boolean;
  /** Sees where the congregation's people live (R-75); absent from an older server. */
  homes?: boolean;
  verified: boolean;
  verifiedAt: string | null;
  territories: number;
  /** The congregation's map file is in place (the server's map job ran). */
  mapReady: boolean;
  /** May ask for a territory — «Мои участки» for him (17 November 2026). */
  mayAsk?: boolean;
  /** The territories the user has a part in: his own, his group's. */
  mine: {
    id: string;
    number: string;
    dueOn: string | null;
    mine: boolean;
    forGroupName: string | null;
  }[];
}

export type TerritoryMethod = "door_to_door" | "letters" | "campaign" | "other";

export interface TerritoryAssignmentRow {
  id: string;
  territoryId: string;
  publisherId: string | null;
  holderName: string;
  forGroupId: string | null;
  forGroupName: string | null;
  assignedOn: string;
  dueOn: string | null;
  completedOn: string | null;
  returnedOn: string | null;
  method: TerritoryMethod | null;
  extended: boolean;
  imported: boolean;
  /**
   * Ended because the keeper handed it on to someone else (17 November
   * 2026): `returnedOn` is the day; the S-13 reads «передан …».
   */
  transferred?: boolean;
  /**
   * Only the month of the end is known (4 December 2026, R-68): the day kept
   * is the month's first, the S-13 and the screens print the month alone.
   */
  endedMonthOnly?: boolean;
  createdAt?: string;
}

/** What happened to the territories (17 November 2026), one step. */
export type TerritoryHistoryKind =
  | "given"
  | "transferred"
  | "past"
  | "worked"
  | "returned"
  | "campaign"
  | "extended"
  | "corrected"
  | "removed"
  | "restored"
  | "territory";

export interface TerritoryHistoryItem {
  id: string;
  at: string;
  kind: TerritoryHistoryKind;
  entityType: string;
  territoryId: string | null;
  number: string | null;
  holder: string | null;
  fromHolder: string | null;
  forGroup: string | null;
  actor: string | null;
  detail: Record<string, unknown> | null;
}

/** The filters of «Что происходит» and of a territory's journal. */
export type TerritoryHistoryFilter = "given" | "back" | "fixes" | "territory";

export interface TerritoryNoCallRow {
  id: string;
  address: string;
  surname: string | null;
  notedOn: string;
  reviewOn?: string;
}

/** Where one stands (29 December 2026): a point a house; `missing` — not all, or none, found. */
export interface TerritoryNoCallPlace {
  id: string;
  at: [number, number][];
  missing: boolean;
}

/** A «не посещать» address up for review, with its territory. */
export interface TerritoryNoCallReview extends TerritoryNoCallRow {
  territoryId: string;
  number: string;
  reviewOn: string;
}

export interface TerritoryDetail {
  id: string;
  number: string;
  /**
   * The one holding it may keep it for working again (4 December 2026):
   * only yes or no, never why. Absent from an older server.
   */
  holderMayKeep?: boolean;
  locality: string | null;
  kind: "city" | "suburb" | "village" | null;
  /** Residential or business (12 November 2026); never mixed. */
  category?: TerritoryCategory;
  geometry: TerritoryGeometry;
  note: string | null;
  lastCompletedOn: string | null;
  /**
   * Last worked as the server counts it (12 November 2026): for a joined
   * territory only what was worked after the join.
   */
  lastWorkedOn?: string | null;
  /** Joined territories count work only from this day (see lastWorkedOn). */
  workedFrom?: string | null;
  /** Out of use since; null while in use. */
  archivedAt?: string | null;
  /** A decided re-cutting waits for it (17 November 2026); absent from an older server. */
  awaitsRecut?: boolean;
  assignments: TerritoryAssignmentRow[];
  noCalls: TerritoryNoCallRow[];
}

/** A territory as its holder or his group sees it. */
export interface MyTerritory {
  id: string;
  number: string;
  locality: string | null;
  /** A business territory comes with its list (13 November 2026). */
  category?: TerritoryCategory;
  geometry: TerritoryGeometry;
  assignment: {
    id: string;
    holderName: string;
    forGroupId: string | null;
    forGroupName: string | null;
    assignedOn: string;
    dueOn: string | null;
    extended: boolean;
    mine: boolean;
    /** A decided re-cutting waits for it (17 November 2026); absent from an older server. */
    awaitsRecut?: boolean;
  };
  /** A meeting for field service going out to it, the day before and on the day. */
  meeting: { id: string; date: string; startTime: string; address: string } | null;
  noCalls: TerritoryNoCallRow[];
}

export interface TerritorySummary {
  month: string;
  given: number;
  worked: number;
  returned: number;
  total: number;
  held: number;
  overdue: number;
  idle: number;
}

/** A meeting for field service the user conducts, with what it may go to. */
export interface MyServiceMeeting {
  id: string;
  date: string;
  startTime: string;
  address: string;
  serviceGroupId: string | null;
  territoryId: string | null;
  /**
   * The territory it had been sent to that is no longer the conductor's or
   * his group's (12 November 2026): taken off, a new one to choose.
   */
  dropped?: { number: string } | null;
  options: { territoryId: string; number: string; locality: string | null }[];
}

/** «Выдача и приём» (13 November 2026): everything the desk needs. */
export interface TerritoryReconcile {
  today: string;
  lines: {
    assignmentId: string;
    territoryId: string;
    number: string;
    locality: string | null;
    publisherId: string | null;
    holderName: string;
    forGroupName: string | null;
    assignedOn: string;
    dueOn: string | null;
  }[];
}

export interface TerritoryDesk {
  today: string;
  /**
   * The earliest day a territory may be given out, and why (4 December
   * 2026, R-50): `giveFromById` for one that came back, or got its present
   * borders, inside the kept years; else `giveFrom`. An older server leaves
   * both out.
   */
  giveFrom?: string;
  giveFromById?: Record<string, { on: string; why: 'back' | 'shape' }>;
  /**
   * A month before the S-13 lets go of a service year's names (17 November
   * 2026): on that day `count` lines will read «—». Null otherwise.
   */
  namesGo?: { on: string; count: number } | null;
  /** Open «Попросить участок», oldest first (17 November 2026). */
  /** askedOn: the day asked, in the congregation's own zone (an older server leaves it out). */
  requests?: { id: string; publisherId: string; createdAt: string; askedOn?: string }[];
  /** How far the overdue territories are worked, per cent, by territory id. */
  progress?: Record<string, number>;
  /** How the whole territory is covered in a year. */
  coverage?: { residential: TerritoryCoverage; business: TerritoryCoverage };
  people: {
    publisherId: string;
    name: string;
    pioneer: boolean;
    serviceGroupId: string | null;
    hasApp: boolean;
  }[];
  groups: { id: string; name: string; overseerPublisherId: string | null }[];
  out: {
    assignmentId: string;
    territoryId: string;
    number: string;
    locality: string | null;
    category: TerritoryCategory;
    /** Null: a line brought over without a card. */
    publisherId: string | null;
    holderName: string;
    forGroupId: string | null;
    forGroupName: string | null;
    assignedOn: string;
    dueOn: string | null;
    extended: boolean;
    paperWanted: boolean;
    /** A decided re-cutting waits for it (17 November 2026); absent from an older server. */
    awaitsRecut?: boolean;
    /** Brought over from the paper S-13 (4 December 2026). */
    imported?: boolean;
    /**
     * The holder left the congregation or lost his account (`left`, with the
     * day), or is not given new territories now (`paused`; elders' word —
     * shown only as «новые участки сейчас не выдаются»). Absent from an
     * older server.
     */
    holderState?: 'left' | 'paused' | null;
    leftOn?: string | null;
  }[];
  history: {
    publisherId: string;
    territoryId: string;
    assignedOn: string;
    completedOn: string | null;
    returnedOn: string | null;
  }[];
  /** Houses of the register in each territory; null before a register. */
  houses: Record<string, number> | null;
  /** «Не посещать» addresses per territory (only counts). */
  noCalls: Record<string, number>;
}

export interface TerritoryCandidates {
  territory: {
    id: string;
    number: string;
    locality: string | null;
    /**
     * The earliest day it may be given out (4 December 2026, R-50): the day
     * it last came back, the day it got its present borders, or the start
     * of the kept years; an older server leaves it out.
     */
    giveFrom?: string;
    giveFromWhy?: 'kept' | 'back' | 'shape';
  };
  /** The congregation's own day, which the form counts from (R-50). */
  today?: string;
  /** The first day whose names are kept (R-76); an older server leaves it out. */
  recordsFrom?: string;
  groups: { id: string; name: string; overseerPublisherId: string | null }[];
  people: {
    publisherId: string;
    name: string;
    pioneer: boolean;
    serviceGroupId: string | null;
    holds: string[];
    overdue: number;
    hadThisOn: string | null;
    /**
     * The day his last territory came back (R-76); null — no record since
     * `recordsFrom`, which is not «never». An older server leaves it out.
     */
    lastEndedOn?: string | null;
    /** The day he asked for a territory, while the request is open. */
    askedOn?: string | null;
    /** Sees his territories in the app; else a link or paper. */
    hasApp?: boolean;
  }[];
}

export interface TerritoryBoundary {
  id: string;
  geometry: TerritoryGeometry;
  description: { north?: string; east?: string; south?: string; west?: string } | null;
  validFrom: string | null;
  /** The branch's S-54 this boundary follows (17 November 2026). */
  s54On?: string | null;
}

/** «Охват за год» (17 November 2026). */
export interface TerritoryCoverage {
  total: number;
  within12: number;
  oneToTwo: number;
  overTwo: number;
  /** No record of ever being worked: unknown, not «two years» (an older server leaves it out). */
  noRecord?: number;
  sinceYear: number;
}

/** «Мои участки» beside the territories themselves (17 November 2026). */
export interface TerritoryMe {
  /** May ask the territory servant for a personal territory. */
  mayAsk: boolean;
  request: { id: string; createdAt: string } | null;
  /** His own territories past their day: no new request until done. */
  overdue: { number: string; dueOn: string | null }[];
  /** The territory servant to talk to. */
  keeper: string | null;
  past: {
    number: string;
    assignedOn: string;
    completedOn: string | null;
    returnedOn: string | null;
    transferred: boolean;
    method: TerritoryMethod | null;
    /** Only the month of the end is known (R-68); absent from an older server. */
    monthOnly?: boolean;
  }[];
  /** How far each territory he holds is worked, per cent; absent: unmarked. */
  progress: Record<string, number>;
}

/** «Не обработаны 2 года и дольше». */
export interface TerritoryLongUnworked {
  today: string;
  /** When the records in the app were confirmed: older days came over. */
  recordsFrom: string | null;
  /** Territories with no record of being worked: not in the list, to check by hand. */
  noRecord?: number;
  items: {
    territoryId: string;
    number: string;
    locality: string | null;
    category: TerritoryCategory;
    lastWorkedOn: string | null;
    heldSince: string | null;
  }[];
}

export type TerritoryCategory = "residential" | "business";

export interface TerritoryRow {
  id: string;
  number: string;
  locality: string | null;
  kind: "city" | "suburb" | "village" | null;
  category?: TerritoryCategory;
  geometry: TerritoryGeometry;
  /** Sent back with a boundary drawn again: a change in between is refused. */
  updatedAt?: string;
  lastCompletedOn: string | null;
  holder: {
    assignmentId: string;
    publisherId: string | null;
    name: string;
    forGroupName: string | null;
    assignedOn: string;
    dueOn: string | null;
    /** A group's territory whose holder no longer oversees the group. */
    handOnTo: { publisherId: string; name: string } | null;
    /** Waiting for its paper map to be printed (13 November 2026). */
    paperWanted?: boolean;
  } | null;
}

/** What a boundary drawn again does (12 November 2026), per territory. */
export interface TerritoryOutlineReport {
  territories: {
    id: string;
    number: string;
    held: boolean;
    /** Percent of its ground going elsewhere / new to it. */
    leaving: number;
    gaining: number;
    /**
     * Houses of the server's register (12 November 2026): in it before,
     * leaving, coming. Null until the register is built from the map.
     */
    houses?: { before: number; leaving: number; coming: number } | null;
    /** The share the 10% rule looks at: of its houses, else of its ground. */
    heldShare?: number;
    /** Held, and more than a tenth would go elsewhere: refused. */
    tooMuch: boolean;
    outsideBoundary: number;
  }[];
  /** New overlaps with territories of the same kind: refused. */
  overlaps: [string, string][];
}

export interface TerritoryOutlineBody {
  geometry: TerritoryGeometry;
  updatedAt: string;
  neighbours?: { id: string; geometry: TerritoryGeometry; updatedAt: string }[];
  /**
   * «Не посещать» addresses the new border puts in another of the changed
   * territories: moved with the save (13 November 2026).
   */
  noCallMoves?: { id: string; to: string }[];
}

/** A border saved or taken back: how many addresses moved, who was told. */
export type TerritoryOutlineSaved = TerritoryOutlineReport & {
  saved: number;
  noCallsMoved?: number;
  /** Numbers of the territories whose holder got a notification. */
  holdersTold?: string[];
};

/** A cut, a join, a new territory (12 November 2026, the editor's step 3). */
export interface TerritorySplitCheck {
  parts: { geometry: TerritoryGeometry; areaM2: number; houses: number | null }[];
  /** The part offered to keep the number: more houses, else larger. */
  keep: 0 | 1;
  newNumber: string;
  lastWorkedOn: string | null;
}

export interface TerritoryMergeCheck {
  geometry: TerritoryGeometry;
  houses: number | null;
  territories: {
    id: string;
    number: string;
    updatedAt: string;
    lastWorkedOn: string | null;
    houses: number | null;
    noCalls: number;
    held: boolean;
  }[];
  /** The older of the two dates; null when one was never worked. */
  lastWorkedOn: string | null;
}

export interface TerritoryNewCheck {
  geometry: TerritoryGeometry;
  areaM2: number;
  houses: number | null;
  /** Houses inside that no territory of this kind holds yet. */
  freeHouses: number | null;
  overlaps: string[];
  outsideBoundary: number;
}

export interface TerritoryChecks {
  hasBoundary: boolean;
  outsideBoundary: { number: string; share: number }[];
  overlapping: [string, string][];
  assignmentsWithoutCard: number;
}

/** A business on a business territory's list (13 November 2026). */
export type BusinessGroup = "shop" | "food" | "service" | "health" | "lodging" | "other";
export type BusinessVisitState = "visited" | "later";

export interface TerritoryBusinessRow {
  id: string;
  /** Its place in the walking order, from 1. */
  n: number;
  name: string;
  kind: string;
  group: BusinessGroup;
  lon: number | null;
  lat: number | null;
  fromMap: boolean;
  /** Taken from the map, and a newer map no longer has it (keepers). */
  gone?: boolean;
  visit: { state: BusinessVisitState; onDate: string } | null;
}

export interface TerritoryBusinessList {
  territoryId: string;
  number: string;
  /** The open assignment the marks belong to; null when not given out. */
  assignmentId: string | null;
  items: TerritoryBusinessRow[];
  visited: number;
}

export interface TerritoryBusinessSuggestion {
  builtAt: string | null;
  places: {
    osmId: string;
    name: string;
    kind: string;
    group: BusinessGroup;
    lon: number;
    lat: number;
  }[];
}

/** Houses no residential territory holds (13 November 2026). */
export interface TerritoryGaps {
  builtAt: string | null;
  hasBoundary: boolean;
  houses: number;
  /** Of those, inside a business territory (an estate looks like houses). */
  inBusiness: number;
  /** Spots found; the largest 40 are listed. */
  spotCount?: number;
  spots: {
    lon: number;
    lat: number;
    houses: number;
    inBusiness: number;
    near: string | null;
    nearId: string | null;
    nearMetres: number | null;
  }[];
}

export interface TerritoryImportAssignment {
  number: string;
  publisherId?: string;
  holderName: string;
  forGroupId?: string;
  assignedOn: string;
  completedOn?: string;
  returnedOn?: string;
  method?: "door_to_door" | "letters" | "campaign" | "other";
}

/** One building of a territory, as the keepers look at it (15 November 2026). */
export interface TerritoryHouse {
  key: string;
  lon: number;
  lat: number;
  areaM2: number;
  numbers: string | null;
  /** «Ahornweg 12»: its own official address; null when it has none. */
  label: string | null;
  /** Without an address of its own: the nearest one and how far. */
  near: { label: string; m: number } | null;
  /** The cadastre's word and what it means; null: the cadastre does not know it. */
  official: string | null;
  use: 'home' | 'not' | 'unsure' | null;
  /** Counted as a home now (the keepers' mark, else the rule). */
  home: boolean;
  /** What the rule says, without a mark. */
  byRule: boolean;
  /** The keepers' mark; null: none. */
  mark: boolean | null;
  /** A further piece of a building drawn in several: counted with this house. */
  pieceOf: string | null;
}

export interface TerritoryHomes {
  territory: { id: string; number: string };
  counts: { homes: number; notHomes: number; unsure: number; marked: number; gone: number };
  houses: TerritoryHouse[];
  /** Marks whose building is no longer on the map. */
  gone: { lon: number; lat: number; home: boolean; markedAt: string }[];
}

/** Where people live, for the territory servant alone: points and names, never an address (R-75). */
export interface MemberHomes {
  homes: { lon: number; lat: number; people: { id: string; name: string }[] }[];
  /** An address is written, but its house was not found with certainty. */
  notFound: { id: string; name: string; why: "address" | "town" | "house" | "place" }[];
  withoutAddress: number;
}

/** Who lives inside one territory's outline, for the same readers (R-75). */
export interface TerritoryPeople {
  /** `near`: not inside, but no other territory is nearer. */
  homes: (MemberHomes["homes"][number] & { near?: true })[];
  /** People whose home is not known: they may live here too. */
  unknown: number;
}

/** Is an address being typed on the map; `off`: no territories are kept here (R-78). */
export type AddressCheckResult =
  | { state: "off" }
  | { state: "found" }
  | {
      state: "unknown";
      why: MemberHomes["notFound"][number]["why"];
      suggestions: string[];
    };

export const territoriesApi = {
  /** In the body: an address does not belong in an address line. */
  checkAddress: async (address: string): Promise<AddressCheckResult> =>
    (await api.post<AddressCheckResult>("/territories/address-check", { address })).data,
  homesIn: async (id: string): Promise<TerritoryPeople> =>
    (await api.get<TerritoryPeople>(`/territories/${id}/member-homes`)).data,
  memberHomes: async (): Promise<MemberHomes> =>
    (await api.get<MemberHomes>("/territories/member-homes")).data,
  access: async (): Promise<TerritoryAccess> =>
    (await api.get<TerritoryAccess>("/territories/access")).data,
  list: async (): Promise<TerritoryRow[]> =>
    (await api.get<TerritoryRow[]>("/territories")).data,
  checks: async (): Promise<TerritoryChecks> =>
    (await api.get<TerritoryChecks>("/territories/checks")).data,
  gaps: async (): Promise<TerritoryGaps> =>
    (await api.get<TerritoryGaps>("/territories/gaps")).data,
  /** The buildings of a territory and the keepers' marks (keepers only). */
  homes: async (id: string): Promise<TerritoryHomes> =>
    (await api.get<TerritoryHomes>(`/territories/${id}/homes`)).data,
  /** A home, not a home, or (null) back to the rule. */
  markHome: async (id: string, body: { lon: number; lat: number; home: boolean | null }) =>
    (await api.put<TerritoryHomes>(`/territories/${id}/homes/mark`, body)).data,
  businesses: async (id: string): Promise<TerritoryBusinessList> =>
    (await api.get<TerritoryBusinessList>(`/territories/${id}/businesses`)).data,
  businessSuggest: async (id: string): Promise<TerritoryBusinessSuggestion> =>
    (await api.get<TerritoryBusinessSuggestion>(`/territories/${id}/businesses/suggest`)).data,
  addBusinesses: async (
    id: string,
    items: { osmId?: string; name?: string; kind?: string; lon?: number; lat?: number }[],
  ) => (await api.post<{ added: number }>(`/territories/${id}/businesses`, { items })).data,
  editBusiness: async (id: string, body: { name?: string; kind?: string }) =>
    (await api.patch<{ id: string }>(`/territories/businesses/${id}`, body)).data,
  removeBusiness: async (id: string) =>
    (await api.delete<{ removed: boolean }>(`/territories/businesses/${id}`)).data,
  /** «Отменить» after taking a business off the list (undo stage 3). */
  restoreBusiness: async (id: string) =>
    (await api.post<{ restored: boolean }>(`/territories/businesses/${id}/restore`)).data,
  markBusiness: async (id: string, state: BusinessVisitState | null) =>
    (await api.put<{ state: BusinessVisitState | null; onDate?: string }>(`/territories/businesses/${id}/mark`, { state })).data,
  importBoundary: async (body: {
    geometry: TerritoryGeometry;
    description?: { north?: string; east?: string; south?: string; west?: string };
    validFrom?: string;
  }) => (await api.post<{ id: string }>("/territories/import/boundary", body)).data,
  importTerritories: async (
    items: {
      number: string;
      locality?: string;
      geometry: TerritoryGeometry;
      lastCompletedOn?: string;
    }[],
  ) =>
    (
      await api.post<{ created: number; updated: number }>(
        "/territories/import/territories",
        { items },
      )
    ).data,
  importAssignments: async (items: TerritoryImportAssignment[]) =>
    (
      await api.post<{ saved: number; skipped: number }>(
        "/territories/import/assignments",
        { items },
      )
    ).data,
  importNoCalls: async (
    items: { number: string; address: string; surname?: string; notedOn: string }[],
  ) =>
    (await api.post<{ saved: number }>("/territories/import/no-calls", { items }))
      .data,
  reset: async () => (await api.post("/territories/import/reset")).data,
  verify: async () =>
    (await api.post<{ verifiedAt: string }>("/territories/verify")).data,
  /** «Мои участки»: past lines, request, progress (17 November 2026). */
  me: async () => (await api.get<TerritoryMe>("/territories/me")).data,
  ask: async () =>
    (await api.post<{ id: string; createdAt: string }>("/territories/requests", {})).data,
  cancelAsk: async () => (await api.delete<{ closed: number }>("/territories/requests/mine")).data,
  notNow: async (requestId: string) =>
    (await api.post<{ closed: number }>(`/territories/requests/${requestId}/not-now`, {})).data,
  longUnworked: async () =>
    (await api.get<TerritoryLongUnworked>("/territories/coverage/long")).data,
  setS54: async (s54On: string) =>
    (await api.patch<{ id: string; s54On: string }>("/territories/boundary/s54", { s54On })).data,
  previewBoundary: async (geometry: unknown) =>
    (await api.post<{ outside: string[] }>("/territories/boundary/preview", { geometry })).data,
  replaceBoundary: async (geometry: unknown, s54On: string, description?: Record<string, string>) =>
    (
      await api.post<{ id: string; s54On: string }>("/territories/boundary/replace", {
        geometry,
        ...(description && Object.keys(description).length ? { description } : {}),
        s54On,
      })
    ).data,
  boundary: async (): Promise<TerritoryBoundary | null> =>
    (await api.get<TerritoryBoundary | null>("/territories/boundary")).data || null,
  detail: async (id: string): Promise<TerritoryDetail> =>
    (await api.get<TerritoryDetail>(`/territories/${id}`)).data,
  /** The card by hand (12 November 2026): number, place, kind of area, note. */
  editCard: async (
    id: string,
    body: {
      number?: string;
      locality?: string | null;
      kind?: "city" | "suburb" | "village" | null;
      note?: string | null;
      /** Last worked before the kept service years, from paper; null clears. */
      lastCompletedOn?: string | null;
    },
  ) => (await api.patch(`/territories/${id}`, body)).data,
  /**
   * «Сверить перенесённые» (4 December 2026, R-68): open lines from the
   * paper S-13 whose day has passed or was never written. Keepers only.
   */
  reconcile: async (): Promise<TerritoryReconcile> =>
    (await api.get<TerritoryReconcile>("/territories/reconcile")).data,
  archive: async (id: string) => (await api.post(`/territories/${id}/archive`)).data,
  /** A boundary drawn again (12 November 2026): what it does, saving, undo. */
  checkOutline: async (id: string, body: TerritoryOutlineBody): Promise<TerritoryOutlineReport> =>
    (await api.post<TerritoryOutlineReport>(`/territories/${id}/outline/check`, body)).data,
  saveOutline: async (id: string, body: TerritoryOutlineBody) =>
    (await api.put<TerritoryOutlineSaved>(`/territories/${id}/outline`, body)).data,
  splitCheck: async (id: string, line: number[][]): Promise<TerritorySplitCheck> =>
    (await api.post<TerritorySplitCheck>(`/territories/${id}/split/check`, { line })).data,
  split: async (
    id: string,
    body: {
      line: number[][];
      keep: 0 | 1;
      newNumber: string;
      updatedAt: string;
      noCalls?: { id: string; part: 0 | 1 }[];
    },
  ) =>
    (
      await api.post<{ kept: { id: string; number: string }; made: { id: string; number: string } }>(
        `/territories/${id}/split`,
        body,
      )
    ).data,
  mergeCheck: async (id: string, otherId: string): Promise<TerritoryMergeCheck> =>
    (await api.post<TerritoryMergeCheck>(`/territories/${id}/merge/check`, { otherId })).data,
  merge: async (
    id: string,
    body: { otherId: string; keepId: string; updatedAt: string; otherUpdatedAt: string },
  ) =>
    (
      await api.post<{ kept: { id: string; number: string }; archived: { id: string; number: string } }>(
        `/territories/${id}/merge`,
        body,
      )
    ).data,
  newCheck: async (geometry: TerritoryGeometry, category: TerritoryCategory): Promise<TerritoryNewCheck> =>
    (await api.post<TerritoryNewCheck>("/territories/new/check", { geometry, category })).data,
  create: async (body: {
    number: string;
    locality?: string | null;
    kind?: "city" | "suburb" | "village" | null;
    category: TerritoryCategory;
    geometry: TerritoryGeometry;
  }) => (await api.post<{ id: string; number: string }>("/territories", body)).data,
  /**
   * The next free number like the example; a business territory with no
   * example gets the server's pattern for the congregation's language.
   */
  nextNumber: async (like: string | null, category: TerritoryCategory = "residential") =>
    (
      await api.get<{ number: string }>("/territories/next-number", {
        params: { ...(like ? { like } : {}), category },
      })
    ).data,
  undoReshape: async (id: string) =>
    (await api.post<{ reason: string; number: string }>(`/territories/${id}/reshape/undo`)).data,
  undoOutline: async (id: string) =>
    (await api.post<TerritoryOutlineSaved>(`/territories/${id}/outline/undo`)).data,
  restore: async (id: string) => (await api.post(`/territories/${id}/restore`)).data,
  archived: async (): Promise<
    { id: string; number: string; locality: string | null; category: TerritoryCategory; archivedAt: string }[]
  > => (await api.get("/territories/archived")).data,
  mine: async (): Promise<MyTerritory[]> =>
    (await api.get<MyTerritory[]>("/territories/mine")).data,
  desk: async (): Promise<TerritoryDesk> =>
    (await api.get<TerritoryDesk>("/territories/desk")).data,
  paper: async (assignmentId: string, wanted: boolean) =>
    (await api.put<{ id: string; paperWanted: boolean }>(`/territories/assignments/${assignmentId}/paper`, { wanted })).data,
  /** How far the territories are from his home (R-77); empty — his home is not known. */
  nearHome: async (publisherId: string): Promise<{ territories: { territoryId: string; km: number }[] }> =>
    (await api.get(`/territories/near-home/${publisherId}`, { timeout: 5_000 })).data,
  /** How far their homes are from it (R-76): the readers of «Где живут» only. */
  near: async (id: string): Promise<{ people: { publisherId: string; km: number }[] }> =>
    (await api.get(`/territories/${id}/near`, { timeout: 5_000 })).data,
  candidates: async (id: string): Promise<TerritoryCandidates> =>
    (await api.get<TerritoryCandidates>(`/territories/${id}/candidates`)).data,
  assign: async (
    id: string,
    body: {
      publisherId: string;
      forGroupId?: string;
      assignedOn?: string;
      dueOn?: string;
      /** Held back for a join of the re-cutting draft: given out anyway. */
      releaseHold?: boolean;
    },
  ) => (await api.post<TerritoryAssignmentRow>(`/territories/${id}/assign`, body)).data,
  complete: async (
    assignmentId: string,
    body: {
      completedOn?: string;
      method?: TerritoryMethod;
      again?: boolean;
      /** Only the month is known: completedOn is its first day (keepers). */
      monthOnly?: boolean;
    } = {},
  ) =>
    (
      await api.post<TerritoryAssignmentRow>(
        `/territories/assignments/${assignmentId}/complete`,
        body,
      )
    ).data,
  giveBack: async (
    assignmentId: string,
    body: { returnedOn?: string; monthOnly?: boolean } = {},
  ) =>
    (
      await api.post<TerritoryAssignmentRow>(
        `/territories/assignments/${assignmentId}/return`,
        body,
      )
    ).data,
  extend: async (assignmentId: string, body: { dueOn?: string } = {}) =>
    (
      await api.post<TerritoryAssignmentRow>(
        `/territories/assignments/${assignmentId}/extend`,
        body,
      )
    ).data,
  editAssignment: async (
    assignmentId: string,
    body: {
      assignedOn?: string;
      /** Null: no day (only to put back a line from paper as it came). */
      dueOn?: string | null;
      completedOn?: string;
      returnedOn?: string;
      method?: TerritoryMethod;
      reopen?: boolean;
      /** Who held it: a card … */
      publisherId?: string;
      /** … or «нет в списке», a name by hand. */
      holderName?: string;
      /** The group it was held for; null: his own. */
      forGroupId?: string | null;
      /** The end day given is a month's first: only the month is known. */
      monthOnly?: boolean;
    },
  ) =>
    (
      await api.patch<TerritoryAssignmentRow>(
        `/territories/assignments/${assignmentId}`,
        body,
      )
    ).data,
  /**
   * «Отменить» right after «Обработан» / «Вернуть» (4 December 2026): held
   * again as it was, its walk marks and meetings back; within ten minutes.
   */
  unend: async (assignmentId: string) =>
    (
      await api.post<TerritoryAssignmentRow>(
        `/territories/assignments/${assignmentId}/unend`,
      )
    ).data,
  removeAssignment: async (assignmentId: string) =>
    (await api.delete(`/territories/assignments/${assignmentId}`)).data,
  /** «Отменить» after removing a line, within minutes: the same line. */
  restoreAssignment: async (assignmentId: string) =>
    (await api.post(`/territories/assignments/${assignmentId}/restore`)).data,
  /** Where the «не посещать» addresses stand on the map; a 404 from an older server. */
  noCallPlaces: async (territoryId: string) =>
    (await api.get<TerritoryNoCallPlace[]>(`/territories/${territoryId}/no-call-places`)).data,
  /** The map of a territory, given out or not, for those who see all of them. */
  territoryViewLink: async (territoryId: string) =>
    (await api.post<{ path: string }>(`/territories/${territoryId}/view-link`)).data,
  /** A two-hour link to open the map in the phone's browser. */
  viewLink: async (assignmentId: string) =>
    (
      await api.post<{ path: string }>(
        `/territories/assignments/${assignmentId}/view-link`,
      )
    ).data,
  /** A link without login until the day it is due; replaces the last one. */
  shareLink: async (assignmentId: string) =>
    (
      await api.post<{ path: string; dueOn: string | null }>(
        `/territories/assignments/${assignmentId}/share-link`,
      )
    ).data,
  revokeShareLink: async (assignmentId: string) =>
    (await api.delete(`/territories/assignments/${assignmentId}/share-link`)).data,
  /** Fresh links (and, if asked, addresses) for printed territory maps. */
  addNoCall: async (
    territoryId: string,
    body: { address: string; surname?: string; notedOn?: string },
  ) =>
    (await api.post<TerritoryNoCallRow>(`/territories/${territoryId}/no-calls`, body))
      .data,
  editNoCall: async (
    id: string,
    /** territoryId: moved to a neighbour (a boundary drawn again). */
    body: { address?: string; surname?: string; notedOn?: string; territoryId?: string },
  ) => (await api.patch<TerritoryNoCallRow>(`/territories/no-calls/${id}`, body)).data,
  removeNoCall: async (id: string) =>
    (await api.delete(`/territories/no-calls/${id}`)).data,
  /** «Отменить» after a delete, within minutes: the same address. */
  restoreNoCall: async (id: string) =>
    (await api.post<TerritoryNoCallRow>(`/territories/no-calls/${id}/restore`)).data,
  keepNoCall: async (id: string) =>
    (await api.post<TerritoryNoCallRow>(`/territories/no-calls/${id}/keep`)).data,
  noCallsReview: async (): Promise<TerritoryNoCallReview[]> =>
    (await api.get<TerritoryNoCallReview[]>("/territories/no-calls/review")).data,
  printLinks: async (assignmentIds: string[], withNoCalls: boolean) =>
    (
      await api.post<
        {
          assignmentId: string;
          territoryId: string;
          path: string;
          dueOn: string | null;
          replacedLinkOf: string | null;
          noCalls: { address: string; surname: string | null }[];
        }[]
      >("/territories/print-links", { assignmentIds, withNoCalls })
    ).data,
  /** The S-13 of a kept service year, for printing. */
  s13: async (
    serviceYear?: number,
    category: TerritoryCategory = "residential",
  ): Promise<import("./s13").S13Data & { from: string; to: string }> =>
    (
      await api.get("/territories/s13", {
        params: { ...(serviceYear ? { serviceYear } : {}), category },
      })
    ).data,
  summary: async (month?: string): Promise<TerritorySummary> =>
    (
      await api.get<TerritorySummary>("/territories/summary", {
        params: month ? { month } : {},
      })
    ).data,
  campaign: async (territoryIds: string[], workedOn?: string) =>
    (
      await api.post<{ saved: number }>("/territories/campaign", {
        territoryIds,
        ...(workedOn ? { workedOn } : {}),
      })
    ).data,
  /** A line of the S-13 from before the app («начать учёт с бумаги»). */
  addPast: async (
    territoryId: string,
    body: {
      publisherId?: string;
      holderName?: string;
      forGroupId?: string;
      assignedOn: string;
      dueOn?: string;
      end: "completed" | "returned" | "open";
      endedOn?: string;
      method?: TerritoryMethod;
    },
  ) =>
    (await api.post<TerritoryAssignmentRow>(`/territories/${territoryId}/past`, body))
      .data,
  /** A territory's journal (with territoryId) or «Что происходит». */
  history: async (params: {
    territoryId?: string;
    filter?: TerritoryHistoryFilter;
    before?: string;
    limit?: number;
  }) =>
    (
      await api.get<{ items: TerritoryHistoryItem[]; nextCursor: string | null }>(
        "/territories/history",
        { params },
      )
    ).data,
  transfer: async (
    assignmentId: string,
    body: { toPublisherId?: string; on?: string; dueOn?: string } = {},
  ) =>
    (
      await api.post<TerritoryAssignmentRow>(
        `/territories/assignments/${assignmentId}/transfer`,
        body,
      )
    ).data,
  myMeetings: async (): Promise<MyServiceMeeting[]> =>
    (await api.get<MyServiceMeeting[]>("/territories/my-meetings")).data,
  setMeetingTerritory: async (meetingId: string, territoryId: string | null) =>
    (
      await api.put<{ id: string; territoryId: string | null }>(
        `/territories/meetings/${meetingId}`,
        { territoryId },
      )
    ).data,
  /** The page behind a link; no login. */
  shared: async (token: string): Promise<SharedTerritory> =>
    (await api.get<SharedTerritory>(`/territory-links/${encodeURIComponent(token)}`))
      .data,
  // ---- a territory divided between groups for a day (13 November 2026) ----
  division: async (territoryId: string): Promise<TerritoryDivision> =>
    (await api.get<TerritoryDivision>(`/territories/${territoryId}/division`)).data,
  divide: async (
    territoryId: string,
    parts: number,
    again = false,
    how: DivisionHow = {},
  ): Promise<TerritoryDivision> =>
    (
      await api.post<TerritoryDivision>(`/territories/${territoryId}/division`, {
        parts,
        ...(again ? { again } : {}),
        ...(how.mode ? { mode: how.mode } : {}),
        ...(how.smaller?.length ? { smaller: how.smaller } : {}),
      })
    ).data,
  /** A division as it would be, saved nowhere: to look before handing out. */
  previewDivision: async (
    territoryId: string,
    parts: number,
    how: DivisionHow = {},
  ): Promise<DivisionPreview> =>
    (
      await api.post<DivisionPreview>(`/territories/${territoryId}/division/preview`, {
        parts,
        ...(how.mode ? { mode: how.mode } : {}),
        ...(how.smaller?.length ? { smaller: how.smaller } : {}),
      })
    ).data,
  /** Today's division taken away: its links stop; the ticks stay. */
  removeDivision: async (divisionId: string): Promise<TerritoryDivision> =>
    (await api.delete<TerritoryDivision>(`/territories/divisions/${divisionId}`)).data,
  /** «Отменить» after taking the day's division away (undo stage 3). */
  restoreDivision: async (divisionId: string): Promise<TerritoryDivision> =>
    (await api.post<TerritoryDivision>(`/territories/divisions/${divisionId}/restore`)).data,
  /** A pair done early takes a street of a pair that has not started. */
  takeStreet: async (divisionId: string, key: string, to: number): Promise<TerritoryDivision> =>
    (await api.put<TerritoryDivision>(`/territories/divisions/${divisionId}/take`, { key, to })).data,
  moveStreet: async (divisionId: string, key: string, to: number): Promise<TerritoryDivision> =>
    (await api.put<TerritoryDivision>(`/territories/divisions/${divisionId}/move`, { key, to })).data,
  markStreet: async (divisionId: string, key: string, walked: boolean): Promise<TerritoryDivision> =>
    (await api.put<TerritoryDivision>(`/territories/divisions/${divisionId}/mark`, { key, walked })).data,
  /** A link without login to one part, good today only. */
  partLink: async (divisionId: string, n: number) =>
    (
      await api.post<{ path: string; day: string }>(
        `/territories/divisions/${divisionId}/parts/${n}/link`,
      )
    ).data,
  /** The page behind a part's link; no login. */
  sharedPart: async (token: string): Promise<SharedPart> =>
    (await api.get<SharedPart>(`/territory-parts/${encodeURIComponent(token)}`)).data,
  markSharedPart: async (token: string, key: string, walked: boolean): Promise<SharedPart> =>
    (
      await api.put<SharedPart>(`/territory-parts/${encodeURIComponent(token)}/mark`, {
        key,
        walked,
      })
    ).data,
  takeSharedStreet: async (token: string, key: string): Promise<SharedPart> =>
    (await api.put<SharedPart>(`/territory-parts/${encodeURIComponent(token)}/take`, { key })).data,
};

/** «Пары рядом» (the default): parts side by side from one start; «own»: apart. */
export type DivisionMode = 'near' | 'own';

export interface DivisionHow {
  mode?: DivisionMode;
  /** Parts (1-based) that asked to be smaller: about two thirds of a share. */
  smaller?: number[];
}

/** What a division would be: nothing saved. */
export interface DivisionPreview {
  mode: DivisionMode;
  start: [number, number] | null;
  /** «meeting»: the start is the meeting place found on the map. */
  startFrom: 'meeting' | 'middle';
  leftOut: number;
  houses: number;
  numbered: number;
  parts: DivisionPart[];
}

/** A street (or a piece of a long one) in a part of a division. */
export interface DivisionStreet {
  key: string;
  name: string;
  /** A piece of a long street: where it starts and ends, by crossing streets. */
  from: string | null;
  to: string | null;
  piece: number;
  pieces: number;
  /** A side of a main road; null: both sides. */
  side: Side | null;
  /** Its house numbers, lowest to highest; null when too few are known. */
  range: { from: string; to: string } | null;
  /**
   * Odd and even numbers each on their own, as on the doors (14 November
   * 2026); absent from a server before that.
   */
  ranges?: NumberRanges;
  houses: number;
  /** Entrances: a house with three numbers is three. */
  doors: number;
  lines: [number, number][][];
  /** Its houses, to draw as dots (public map data). */
  dots: [number, number][];
  walkedAt: string | null;
  /** The road to it from the street before or the start (14 November 2026); absent or null: not worked out. */
  link?: [number, number][] | null;
}

export interface DivisionPart {
  n: number;
  houses: number;
  doors: number;
  start: [number, number] | null;
  /** Asked to be smaller. */
  smaller: boolean;
  /** In walking order from the start. */
  streets: DivisionStreet[];
  /** Nothing walked yet: another pair may still take one of its streets. */
  untouched: boolean;
  /** The first `today` streets are about one outing (14 November 2026); absent or null: not worked out. */
  today?: number | null;
  /** In the app only: the «не посещать» addresses on its streets, and where when known. */
  noCalls?: { id: string; address: string; at: [number, number] | null }[];
}

/** Today's division of a territory between groups. */
export interface TerritoryDivision {
  number: string;
  locality: string | null;
  geometry: TerritoryGeometry;
  category?: string;
  assignmentId: string;
  day: string;
  houses: number;
  walked: number;
  lastWalkedAt: string | null;
  mayRedo: boolean;
  /** The holder and the keepers may mark the territory worked. */
  mayComplete?: boolean;
  split: null | {
    id: string;
    mode: DivisionMode;
    /** Where everyone sets off («пары рядом»). */
    start: [number, number] | null;
    parts: DivisionPart[];
    leftOut: number;
    byMe: boolean;
  };
}

/** One part behind a link without login: never an address or a name. */
export interface SharedPart {
  number: string;
  locality: string | null;
  geometry: TerritoryGeometry;
  day: string;
  parts: number;
  mode: DivisionMode;
  start: [number, number] | null;
  part: DivisionPart;
  /** The other pairs: a pair done early may take a street of one not started. */
  others: {
    n: number;
    untouched: boolean;
    streets: (Pick<DivisionStreet, 'key' | 'name' | 'range' | 'ranges' | 'side' | 'houses'> & {
      /** Drawn pale on the pair's map (14 November 2026); absent from an older server. */
      lines?: [number, number][][];
    })[];
  }[];
  noCalls: number;
  congregationId: string;
  mapReady: boolean;
}

/** What a page without login shows: one territory's outline and map. */
export interface SharedTerritory {
  number: string;
  locality: string | null;
  geometry: TerritoryGeometry;
  dueOn: string | null;
  congregationId: string;
  mapReady: boolean;
  /** How many «не посещать» addresses lie inside; the addresses never travel by link. */
  noCalls?: number;
}

// ── The draft of re-cutting the territories (15 November 2026) ──────────

/** How long a territory's walk may be, in the city and far out. */
export interface RecutMeasure {
  cityMaxKm: number;
  cityTargetKm: number;
  remoteMaxKm: number;
  remoteTargetKm: number;
  minKm: number;
  /** Minutes by car from the nearest hall where «far» begins. */
  remoteMinutes: number;
}

export type RecutVerdict =
  | { action: "cut"; parts: number; partKm: number }
  | { action: "merge" }
  | { action: "keep" };

/** One territory as the measure sees it. */
export interface RecutTerritory {
  id: string;
  number: string;
  homes: number | null;
  walkKm: number | null;
  driveMinutes: number | null;
  hall: string | null;
  cls: "city" | "far";
  /** The keepers' word over the minutes; null: by the minutes. */
  word: "city" | "far" | null;
  verdict: RecutVerdict | null;
  inProposal: boolean;
}

/** What stands between a proposal and applying it. */
export type RecutBlock = "notApproved" | "held" | "meeting" | "changed" | "gone" | "shape";

export interface RecutProposal {
  id: string;
  kind: "cut" | "merge";
  queue: number;
  state: "open" | "applied";
  territories: {
    id: string;
    number: string;
    held: boolean;
    meetingOn: string | null;
    changed: boolean;
    geometry: TerritoryGeometry | null;
  }[];
  lines: [number, number][][] | null;
  /** A cut: the lines first proposed (16 November 2026); null: drawn by hand. */
  suggestedLines?: [number, number][][] | null;
  /** A cut whose lines are no longer those first proposed. */
  movedByHand?: boolean;
  keep: number;
  numbers: string[] | null;
  keepId: string | null;
  /** As the lines cut the territory now; empty when they no longer can. */
  parts: {
    number: string;
    homes: number | null;
    /** Its walk (km), worked out in the background; null until then. */
    walkKm: number | null;
    geometry: TerritoryGeometry;
  }[];
  approvedAt: string | null;
  reopenedAt: string | null;
  appliedAt: string | null;
  /** The parts last changed by more than a tenth of the homes. */
  linesChangedAt?: string | null;
  /** Sent back with a save: a save over a newer one is refused. */
  updatedAt?: string;
  blocks: RecutBlock[];
  /**
   * About the border only; deleted once the proposal is applied or taken
   * out. Stale: given before the parts last changed much.
   */
  remarks: { mine: boolean; by: string; ok: boolean; text: string | null; at: string; stale?: boolean }[];
}

/** A cut as it is saved (16 November 2026). */
export interface RecutCutBody {
  kind: "cut";
  territoryIds: string[];
  lines: { points: [number, number][] }[];
  keep: number;
  numbers: string[];
  queue: number;
  baseUpdatedAt?: string;
}

/** Lines tried in the editor: what they would make; nothing saved. */
export interface RecutPreview {
  parts: { number: string; homes: number | null; walkKm: number | null; geometry: TerritoryGeometry }[];
  numbers: string[];
  keep: number;
  moved: number;
  changesMuch: boolean;
  reopens: boolean;
}

export interface RecutView {
  measure: RecutMeasure;
  metricsAt: string | null;
  computing: boolean;
  /** The walks of the parts are being worked out now. */
  walking?: boolean;
  halls: { name: string; found: boolean }[];
  territories: RecutTerritory[];
  /** The territory servant and his assistant draw and change. */
  canEdit: boolean;
  /** A member of the service committee records its decision. */
  canDecide: boolean;
  proposals: RecutProposal[];
}

/** What «Применить» would do now (16 November 2026, step 5 of the draft). */
export type RecutApplyBlock = "notApproved" | "gone" | "held" | "meeting" | "changed" | "shape" | "number";
export interface RecutApplyCheck {
  proposalId: string;
  kind: "cut" | "merge";
  updatedAt: string;
  blocks: RecutApplyBlock[];
  takenNumber: string | null;
  parts: { number: string; homes: number | null; keeps: boolean }[];
  lastWorkedOn: string | null;
  /** A cut: each address and the part the official addresses put it in; null — the keeper chooses. */
  noCalls: { id: string; address: string; part: number | null }[];
  /** A join: addresses kept once that were in two of its territories. */
  noCallsTwice: number;
  standing: { free: number; total: number; waiting: { number: string; since: string }[] } | null;
  holdIds: string[];
}

/** A territory of a decided proposal not applied yet: the keepers' screens. */
export interface RecutWaiting {
  territoryId: string;
  number: string;
  proposalId: string;
  kind: "cut" | "merge";
  numbers: string[];
  free: number;
  total: number;
  waiting: { number: string; since: string }[];
  /** Held back for the join: not to be given out. */
  hold: boolean;
  /** Free of all and nothing else in the way: it can be applied now. */
  ready: boolean;
}

export const recutApi = {
  view: async (): Promise<RecutView> => (await api.get<RecutView>("/territory-recut")).data,
  setMeasure: async (m: RecutMeasure): Promise<RecutView> =>
    (await api.put<RecutView>("/territory-recut/measure", m)).data,
  /** Starts working out the figures; the view says `computing` until they are in. */
  figures: async (): Promise<RecutView> => (await api.post<RecutView>("/territory-recut/figures")).data,
  setClass: async (territoryId: string, cls: "city" | "far" | null): Promise<RecutView> =>
    (await api.put<RecutView>(`/territory-recut/classes/${territoryId}`, { cls })).data,
  suggest: async (): Promise<RecutView & { suggested: { made: string[]; byHand: string[] } }> =>
    (await api.post<RecutView & { suggested: { made: string[]; byHand: string[] } }>("/territory-recut/suggest")).data,
  remove: async (id: string): Promise<RecutView> =>
    (await api.delete<RecutView>(`/territory-recut/proposals/${id}`)).data,
  /** «Отменить» after removing a proposal (undo stage 3): with its remarks. */
  restore: async (id: string): Promise<RecutView> =>
    (await api.post<RecutView>(`/territory-recut/proposals/${id}/restore`)).data,
  remark: async (id: string, body: { ok: boolean; text?: string }): Promise<RecutView> =>
    (await api.put<RecutView>(`/territory-recut/proposals/${id}/remark`, body)).data,
  unremark: async (id: string): Promise<RecutView> =>
    (await api.delete<RecutView>(`/territory-recut/proposals/${id}/remark`)).data,
  /** One queue at a time (17 November 2026). */
  approve: async (queue: number): Promise<RecutView> =>
    (await api.post<RecutView>("/territory-recut/approve", { queue })).data,
  update: async (id: string, body: RecutCutBody): Promise<RecutView> =>
    (await api.put<RecutView>(`/territory-recut/proposals/${id}`, body)).data,
  preview: async (id: string, lines: [number, number][][], signal?: AbortSignal): Promise<RecutPreview> =>
    (
      await api.post<RecutPreview>(
        `/territory-recut/proposals/${id}/preview`,
        { lines: lines.map((points) => ({ points })) },
        { signal },
      )
    ).data,
  /** Decided proposals not applied yet (keepers only). */
  waiting: async (): Promise<RecutWaiting[]> =>
    (await api.get<RecutWaiting[]>("/territory-recut/waiting")).data,
  applyCheck: async (id: string): Promise<RecutApplyCheck> =>
    (await api.get<RecutApplyCheck>(`/territory-recut/proposals/${id}/apply`)).data,
  apply: async (
    id: string,
    body: { updatedAt: string; noCalls?: { id: string; part: number }[] },
  ): Promise<{ kind: "cut" | "merge"; kept: string; made: string[]; archived: string[]; noCalls: number }> =>
    (await api.post(`/territory-recut/proposals/${id}/apply`, body)).data,
  unapply: async (id: string): Promise<{ kind: "cut" | "merge"; number: string }> =>
    (await api.post(`/territory-recut/proposals/${id}/unapply`)).data,
  hold: async (id: string, territoryId: string, hold: boolean): Promise<RecutWaiting[]> =>
    (await api.put<RecutWaiting[]>(`/territory-recut/proposals/${id}/hold`, { territoryId, hold })).data,
};

// ---- Announcements read at the meetings (24 November 2026) --------------
// Server: src/announcements. Writers: the coordinator of the body of elders,
// his assistant, the administrators; the chairman of a meeting reads its list.

export type AnnouncementKind = "midweek" | "weekend";

export interface Announcement {
  id: string;
  position: number;
  text: string;
  /** A letter pasted whole: shown large, to scroll through. */
  isLetter: boolean;
  /** Where it came from — «template», «task», «cleaning»…; null when written. */
  source: string | null;
  /** Put there by the guidelines themselves (R-05). */
  byRule: boolean;
  read: boolean;
  /** The day of the meeting it was first meant for, when moved on unread. */
  carriedFrom: string | null;
}

export interface AnnouncementMeeting {
  weekStartDate: string;
  kind: AnnouncementKind;
  /** The day it is held (visits and moves counted); null if not held. */
  date: string | null;
  time: string | null;
  /** For the writers: who reads it, and whether his part is published. */
  chairman: { firstName: string; lastName: string; published: boolean } | null;
  items: Announcement[];
}

export interface AnnouncementWeek {
  weekStartDate: string;
  /** False in a convention week: nobody meets. */
  meetingsHeld: boolean;
  meetings: AnnouncementMeeting[];
  /** Written for a meeting the week no longer holds. */
  unplaced: (Announcement & { kind: AnnouncementKind })[];
}

export interface AnnouncementUnread extends Announcement {
  weekStartDate: string;
  kind: AnnouncementKind;
  date: string;
}

/** What the app suggests announcing (announcements R-09). */
export type SuggestionTopic =
  | "general_cleaning"
  | "co_visit"
  | "memorial"
  | "convention"
  | "field_service"
  | "accounts_month"
  | "accounts_audit"
  | "new_publisher";

export interface AnnouncementSuggestion {
  key: string;
  topic: SuggestionTopic;
  /** «ahead» — weeks in advance; «next» — the week before; «once». */
  stage: "ahead" | "next" | "once";
  text: string;
  /** What the words could not be told: shown as a gap in the text. */
  gaps: ("time" | "report")[];
  /** The meetings of the week it may still go to. */
  meetings: { kind: AnnouncementKind; date: string }[];
  defaultKinds: AnnouncementKind[];
  eventId: string | null;
}

export interface AnnouncementSuggestions {
  weekStartDate: string;
  today: string;
  items: AnnouncementSuggestion[];
  upcoming: { key: string; topic: SuggestionTopic; stage: string; weekStartDate: string }[];
  /** Taken from a suggestion whose event has changed since. */
  stale: { announcementId: string; reason: "changed" | "moved" | "gone" }[];
}

/** One template of the «Templates» screen (announcements R-09 step 4). */
export interface AnnouncementTemplate {
  key: string;
  enabled: boolean;
  /** The congregation's own words; null — the app's. */
  words: string | null;
  defaultWords: string | null;
  tokens: string[];
  weeksAhead: number | null;
  defaultWeeks: number | null;
}

export const announcementsApi = {
  rights: async (): Promise<{ write: boolean }> =>
    (await api.get<{ write: boolean }>("/announcements/rights")).data,
  weeks: async (
    from: string,
    count = 2,
  ): Promise<{ weeks: AnnouncementWeek[]; unread: AnnouncementUnread[]; today: string }> =>
    (await api.get("/announcements/weeks", { params: { from, count } })).data,
  meeting: async (week: string, kind: AnnouncementKind): Promise<AnnouncementMeeting> =>
    (await api.get<AnnouncementMeeting>("/announcements/meeting", { params: { week, kind } })).data,
  mine: async (): Promise<AnnouncementMeeting[]> =>
    (await api.get<AnnouncementMeeting[]>("/announcements/mine")).data,
  create: async (input: {
    weekStartDate: string;
    eventType: AnnouncementKind;
    text: string;
    isLetter?: boolean;
    source?: string;
    sourceKey?: string;
  }): Promise<Announcement> => (await api.post<Announcement>("/announcements", input)).data,
  update: async (id: string, input: { text?: string; isLetter?: boolean }): Promise<Announcement> =>
    (await api.patch<Announcement>(`/announcements/${id}`, input)).data,
  order: async (weekStartDate: string, eventType: AnnouncementKind, ids: string[]): Promise<Announcement[]> =>
    (await api.post<Announcement[]>("/announcements/order", { weekStartDate, eventType, ids })).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`/announcements/${id}`);
  },
  /** «Отменить» after a delete: the same words for the same meeting. */
  restore: async (id: string): Promise<void> => {
    await api.post(`/announcements/${id}/restore`);
  },
  mark: async (id: string, read: boolean): Promise<Announcement> =>
    (await api.post<Announcement>(`/announcements/${id}/read`, { read })).data,
  carry: async (id: string, weekStartDate: string, eventType: AnnouncementKind): Promise<Announcement> =>
    (await api.post<Announcement>(`/announcements/${id}/carry`, { weekStartDate, eventType })).data,
  dismiss: async (id: string): Promise<void> => {
    await api.post(`/announcements/${id}/dismiss`);
  },
  suggestions: async (week: string): Promise<AnnouncementSuggestions> =>
    (await api.get<AnnouncementSuggestions>("/announcements/suggestions", { params: { week } })).data,
  suggestionSummary: async (): Promise<{ weekStartDate: string; suggestions: number; stale: number }> =>
    (await api.get("/announcements/suggestions/summary")).data,
  takeSuggestion: async (input: {
    weekStartDate: string;
    key: string;
    kinds: AnnouncementKind[];
    text: string;
  }): Promise<Announcement[]> => (await api.post<Announcement[]>("/announcements/suggestions/take", input)).data,
  suggestionNotNeeded: async (key: string): Promise<void> => {
    await api.post("/announcements/suggestions/not-needed", { key });
  },
  templates: async (): Promise<AnnouncementTemplate[]> =>
    (await api.get<AnnouncementTemplate[]>("/announcements/templates")).data,
  updateTemplate: async (
    key: string,
    body: { enabled?: boolean; words?: string | null; weeksAhead?: number | null },
  ): Promise<AnnouncementTemplate> =>
    (await api.patch<AnnouncementTemplate>(`/announcements/templates/${encodeURIComponent(key)}`, body)).data,
  /** The programme on the screens before an assembly (R-05): its state for the task. */
  screens: async (
    date: string,
  ): Promise<{ state: "placed" | "removed" | "later" | "off" | "none"; meetingDate: string | null; read: boolean }> =>
    (await api.get("/announcements/screens", { params: { date } })).data,
  screensRemove: async (date: string): Promise<void> => {
    await api.post("/announcements/screens/remove", { date });
  },
  screensRestore: async (date: string): Promise<void> => {
    await api.post("/announcements/screens/restore", { date });
  },
  refreshSuggestion: async (announcementId: string): Promise<Announcement> =>
    (await api.post<Announcement>("/announcements/suggestions/refresh", { announcementId })).data,
};
