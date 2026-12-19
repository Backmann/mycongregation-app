import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { READING_WIDTH, SIDE_NAV_FROM, WIDE_FROM } from "../../../lib/screen-width";
import { Ionicons } from "@expo/vector-icons";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../lib/auth";
import { Dialog } from "../../../components/Dialog";
import { pendingOps } from "../../../lib/service-log-queue";
import { useMyPublisher } from "../../../lib/useMyPublisher";
import { LanguagePickerModal } from "../../../components/LanguagePicker";
import { SignedInPlaces } from "../../../components/SignedInPlaces";
import { PartlyShown } from "../../../components/ConnectionState";
import { getCurrentLanguage } from "../../../lib/i18n";
import { authApi, extractErrorMessage, meApi } from "../../../lib/api";
import { contactsCheckLine } from "../../../lib/contacts-check";
import { useDeviceNotify } from "../../../lib/notify-device";
import { notify } from "../../../lib/error-bus";
import {
  biometricsAvailable,
  hasRealBiometrics,
  lockEnabled,
  setLockEnabled,
} from "../../../lib/biometrics";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { confirm } from "../../../components/ConfirmHost";
import { placeLabel } from "../../../lib/this-place";
import type { SignedInPlace } from "../../../lib/api";

/**
 * A single line naming the running code: app version, and — when an
 * over-the-air update is in play — a short id for it plus when it was
 * published. In the development client and on the web there is no update to
 * name, so only the version shows.
 */
function useBuildLine(): string {
  const version = Constants.expoConfig?.version ?? "?";
  const parts = [`v${version}`];

  // Updates.updateId is null when running the bundle that shipped inside the
  // binary — i.e. no update has been applied yet.
  if (Updates.isEmbeddedLaunch === false && Updates.updateId) {
    parts.push(Updates.updateId.slice(0, 8));
    if (Updates.createdAt) {
      parts.push(
        new Date(Updates.createdAt).toLocaleDateString(getCurrentLanguage(), {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        }),
      );
    }
  } else if (Updates.isEmbeddedLaunch) {
    parts.push("embedded");
  }

  return parts.join(" · ");
}

export default function ProfileScreen() {
  const { user, signOut } = useAuth();
  const [unsentOnExit, setUnsentOnExit] = useState(0);
  // The lock is a property of THIS device, so its state is read from the device
  // rather than from the account.
  const [bioAvailable, setBioAvailable] = useState(false);
  // Whether it will ask for a finger or for the phone's code — the wording
  // should not promise a fingerprint to somebody who keeps only a PIN.
  const [bioReal, setBioReal] = useState(false);
  const [bioOn, setBioOn] = useState(false);
  useEffect(() => {
    void (async () => {
      setBioAvailable(await biometricsAvailable());
      setBioReal(await hasRealBiometrics());
      setBioOn(await lockEnabled());
    })();
  }, []);
  // Said, not enforced: a brother with an older phone and no scanner must not
  // be shut out of the app because of the rights he holds.
  const privileged =
    user?.role === "admin" || user?.canViewPrivateData === true;
  // An elder already has the whole section; this row is for everybody else.
  const isElder = user?.role === "admin" || user?.role === "elder";
  // Asked afresh each time the screen is opened: the answer changes when the
  // person signs in somewhere else, which is exactly when they come to look.
  const signedInQuery = useQuery({
    queryKey: ["auth", "sessions"],
    queryFn: () => authApi.sessions(),
    staleTime: 0,
    retry: false,
  });
  const signedIn = signedInQuery.data;
  const queryClient = useQueryClient();
  // «Выйти там» (3 December 2026): until now the list only showed.
  const [signingOut, setSigningOut] = useState<string | null>(null);
  const signOutThere = useCallback(
    async (place: SignedInPlace) => {
      if (!place.id) return;
      const where = placeLabel(t, place.platform, place.kind);
      const ok = await confirm({
        title: t("places.signOutAsk", { where }),
        body: t("places.signOutBody"),
        confirmLabel: t("places.signOutThere"),
        danger: true,
      });
      if (!ok) return;
      setSigningOut(place.id);
      try {
        await authApi.signOutPlace(place.id);
      } catch (err) {
        notify(t("common.error"), extractErrorMessage(err));
      } finally {
        setSigningOut(null);
        void queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryClient],
  );
  // «Выйти на всех других устройствах» (users audit, 6 December 2026): a lost
  // phone and a tablet at home should not need one tap each, or an elder.
  const [signingOutOthers, setSigningOutOthers] = useState(false);
  const signOutOthers = useCallback(
    async () => {
      const ok = await confirm({
        title: t("places.signOutOthersAsk"),
        body: t("places.signOutOthersBody"),
        confirmLabel: t("places.signOutOthers"),
        danger: true,
      });
      if (!ok) return;
      setSigningOutOthers(true);
      try {
        await authApi.signOutOthers();
      } catch (err) {
        notify(t("common.error"), extractErrorMessage(err));
      } finally {
        setSigningOutOthers(false);
        void queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryClient],
  );
  const myTasksQuery = useQuery({
    queryKey: ["me", "tasks"],
    queryFn: () => meApi.tasks(),
    enabled: !isElder,
    retry: false,
  });
  const myTasks = myTasksQuery.data ?? [];
  // The contacts line below reads the real card, never the kept one.
  const { myPublisher, asked: myPublisherQuery } = useMyPublisher({ kept: false });
  // The calendar row says whether the phone's calendar is connected.
  // Same key as the calendar screen, so a change there shows here at once.
  const calendarFeed = useQuery({
    queryKey: ["calendar-feed"],
    queryFn: () => meApi.calendarFeed(),
    enabled: !!myPublisher,
    retry: false,
  });
  const { t, i18n } = useTranslation();
  const buildLine = useBuildLine();
  const [langModalVisible, setLangModalVisible] = useState(false);
  const currentLang = getCurrentLanguage();
  const [exporting, setExporting] = useState(false);
  const deviceNotify = useDeviceNotify();

  const handleExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const data = await meApi.exportData();
      const json = JSON.stringify(data, null, 2);
      const filename = `mycongregation-data-${new Date()
        .toISOString()
        .slice(0, 10)}.json`;
      if (Platform.OS === "web") {
        const blob = new Blob([json], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } else {
        await Share.share({ message: json });
      }
    } catch (err) {
      notify(t("common.error"), extractErrorMessage(err));
    } finally {
      setExporting(false);
    }
  }, [exporting, t]);
  // Before the return below: hooks keep their order.
  const winWidth = useWindowDimensions().width;
  const wide = winWidth >= SIDE_NAV_FROM;
  // The page is wide only for its two columns; a tablet keeps the reading
  // column it had (READING_WIDTH less the column's own padding of 16 a side).
  const readingOnTablet =
    !wide && winWidth >= WIDE_FROM
      ? ({ maxWidth: READING_WIDTH - 32, width: "100%", alignSelf: "center" } as const)
      : null;
  if (!user) return null;

  const initials =
    (myPublisher
      ? `${myPublisher.firstName?.[0] ?? ""}${myPublisher.lastName?.[0] ?? ""}`
      : (user.loginName?.[0] ?? user.email?.[0] ?? "")
    ).toUpperCase() || "?";

  const sessionsBlock = (
    <>
        {/* Where this account is signed in. The app, the website and the icon
          on an iPhone are three separate sign-ins, and nothing told anybody
          which of them they were looking at (7 October 2026). Not drawn while
          an older server has no answer. */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">
            {t("places.title")}
          </Text>
          {/* The way onto a new phone or computer without a password
              (3 December 2026): a code from here, ten minutes, once. */}
          <View style={[styles.card, { marginBottom: 10 }]}>
            <Pressable
              style={styles.row}
              onPress={() => router.push("/profile/other-device")}
              accessibilityRole="button"
            >
              <View style={styles.rowIcon}>
                <Ionicons name="qr-code-outline" size={20} color="#0e7490" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{t("signInCode.rowTitle")}</Text>
                <Text style={styles.rowSubtitle}>{t("signInCode.rowHint")}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </Pressable>
          </View>
          {signedIn ? (
            <>
              <View style={[styles.card, { paddingHorizontal: 16 }]}>
                <SignedInPlaces
                  places={signedIn}
                  emptyText={t("places.none")}
                  onSignOut={(p) => void signOutThere(p)}
                  signingOut={signingOut}
                />
                {signedIn.filter((p) => !p.current && p.id).length > 1 ? (
                  <Pressable
                    style={({ pressed }) => [
                      styles.othersOut,
                      pressed && { opacity: 0.6 },
                    ]}
                    onPress={() => void signOutOthers()}
                    disabled={signingOutOthers}
                    accessibilityRole="button"
                  >
                    {signingOutOthers ? (
                      <ActivityIndicator size="small" color="#b91c1c" />
                    ) : (
                      <Text style={styles.othersOutText}>
                        {t("places.signOutOthers")}
                      </Text>
                    )}
                  </Pressable>
                ) : null}
              </View>
              <Text style={styles.placesHint}>{t("places.hint")}</Text>
            </>
          ) : null}
        </View>
    </>
  );
  const logoutBlock = (
        <View style={styles.section}>
          <Pressable
            style={({ pressed }) => [
              styles.logoutButton,
              pressed && { opacity: 0.7 },
            ]}
            onPress={() => {
              // Hours written without a connection and not sent yet would be
              // lost with the sign-out: he is told first (29 October 2026).
              const unsent = pendingOps(user?.id).length;
              if (unsent > 0) setUnsentOnExit(unsent);
              else void signOut();
            }}
          >
            <Ionicons name="log-out-outline" size={18} color="#dc2626" />
            <Text style={styles.logoutText}>{t("profile.signOut")}</Text>
          </Pressable>
        </View>
  );

  return (
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: "#f1f5f9" }}
        contentContainerStyle={[{ paddingBottom: 32 }, readingOnTablet]}
      >
        {/* Offline the name, «Где вы вошли», «Мои задачи» and the contacts
            row are simply not drawn: say so, rather than look complete. */}
        <PartlyShown
          queries={[signedInQuery, myTasksQuery, myPublisherQuery, calendarFeed]}
          onRetry={() => {
            for (const q of [signedInQuery, myTasksQuery, myPublisherQuery, calendarFeed]) if (q.isError) void q.refetch();
          }}
        />
        {/* A wide window: the settings on the left, where one is signed in and
            the way out on the right (2 December 2026). A phone keeps one
            column in the old order. */}
        <View style={wide ? styles.cols : undefined}>
        <View style={wide ? styles.colLeft : undefined}>
        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">{t("profile.signedInAs")}</Text>
          <View style={styles.card}>
            <View style={styles.identityRow}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initials}</Text>
              </View>
              <View style={styles.identityCol}>
                {myPublisher?.displayName ? (
                  <Text style={styles.identityName}>
                    {myPublisher.displayName}
                  </Text>
                ) : null}
                {/* The login name first, and the address under it as what it
                  now is — a delivery address, which may be absent entirely.
                  Somebody who signs out and comes back needs the name, and
                  this is the only place they can read it. */}
                <Text style={styles.identityEmail} selectable>
                  {user.loginName ?? user.email ?? ""}
                </Text>
                <Text style={styles.identityHint}>
                  {user.loginName
                    ? t("profile.loginNameHint")
                    : user.role === "admin"
                      ? // «Спросите у администратора» was said to the
                        // administrator himself, who has nobody to ask.
                        t("profile.noLoginNameAdmin")
                      : t("profile.noLoginName")}
                </Text>
                {user.email ? (
                  <Text style={styles.identityHint} selectable>
                    {t("profile.deliveryEmail", { email: user.email })}
                  </Text>
                ) : (
                  <Text style={styles.identityHint}>
                    {t("profile.noEmail")}
                  </Text>
                )}
                <View style={styles.identityBadge}>
                  <Text style={styles.identityBadgeText}>
                    {/* No fallback to the raw key: «ministerial_servant»
                        stood here for every ministerial servant, and the
                        fallback is what kept it from being noticed. The gate
                        holds the list to the server's roles. */}
                    {t(`profile.roles.${user.role}`)}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </View>

        {wide ? null : sessionsBlock}

        {/* The tasks section belongs to the elders, and stays there. But a task
          given to a brother and invisible to him is not a task — it is a
          telephone call somebody still has to make. This is his own, and only
          his own; it appears when there is something on him and not before. */}
        {!isElder && myTasks.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.card}>
              <Pressable
                style={styles.row}
                onPress={() => router.push("/profile/my-tasks")}
              >
                <View style={styles.rowIcon}>
                  <Ionicons name="checkbox-outline" size={20} color="#0ea5e9" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{t("tasks.mine.title")}</Text>
                  <Text style={styles.rowSubtitle}>
                    {t("tasks.mine.count", { count: myTasks.length })}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Only where there is a scanner to ask. On the web and on a home-screen
          iPhone the switch is absent rather than present and dead. */}
        {bioAvailable ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel} accessibilityRole="header">{t("lock.sectionTitle")}</Text>
            <View style={styles.card}>
              <View style={styles.row}>
                <View style={styles.rowIcon}>
                  <Ionicons name="finger-print" size={20} color="#0ea5e9" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>
                    {bioReal ? t("lock.rowTitle") : t("lock.rowTitleCode")}
                  </Text>
                  <Text style={styles.rowSubtitle}>
                    {bioReal
                      ? t("lock.rowSubtitle")
                      : t("lock.rowSubtitleCode")}
                    {privileged ? ` ${t("lock.rowPrivileged")}` : ""}
                  </Text>
                </View>
                <Switch
                  value={bioOn}
                  onValueChange={(next: boolean) => {
                    setBioOn(next);
                    void setLockEnabled(next);
                  }}
                />
              </View>
            </View>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">
            {t("notificationPrefs.title")}
          </Text>
          <View style={styles.card}>
            <Pressable
              style={({ pressed }) => [
                styles.row,
                pressed && styles.rowPressed,
              ]}
              onPress={() => router.push("/profile/notifications")}
            >
              <View style={styles.rowIcon}>
                <Ionicons
                  name="notifications-outline"
                  size={20}
                  color="#0ea5e9"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>
                  {t("notificationPrefs.rowTitle")}
                </Text>
                {/* What THIS device does, said on the row itself. A second
                    row, «Уведомления в браузере», used to stand under this
                    one: an older switch for the same thing, whose «off» the
                    app undid at its next start (permission granted is
                    subscribed again). One door, and it says where it stands. */}
                <Text style={styles.rowSubtitle}>
                  {deviceNotify === "checking"
                    ? t("notificationPrefs.rowSubtitle")
                    : t(`notifyDevice.state.${deviceNotify}`)}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </Pressable>
          </View>
        </View>

        {/* The calendar of the phone (8 November 2026): a live
            subscription to the person's own agenda. Its own section, under
            notifications: the two are how the app reaches a person when the
            app is closed. */}
        {myPublisher ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel} accessibilityRole="header">
              {t("calendarFeed.title")}
            </Text>
            <View style={styles.card}>
              <Pressable
                style={({ pressed }) => [
                  styles.row,
                  pressed && styles.rowPressed,
                ]}
                onPress={() => router.push("/profile/calendar")}
              >
                <View style={styles.rowIcon}>
                  <Ionicons name="calendar-outline" size={20} color="#0ea5e9" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>
                    {t("calendarFeed.rowTitle")}
                  </Text>
                  <Text style={styles.rowSubtitle}>
                    {calendarFeed.data?.connected
                      ? t("calendarFeed.rowOn")
                      : calendarFeed.data?.revokedReason
                        ? t("calendarFeed.rowStopped")
                        : t("calendarFeed.rowOff")}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* One «Мои данные» section: the contacts and what one may do with
            one's own data used to be two sections under the same heading. */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">{t("dataRights.sectionLabel")}</Text>
          <View style={styles.card}>
            {myPublisher ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.row,
                    pressed && styles.rowPressed,
                  ]}
                  onPress={() => router.push("/profile/contacts")}
                >
                  <View style={styles.rowIcon}>
                    <Ionicons name="call-outline" size={20} color="#0ea5e9" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>
                      {t("myContacts.rowTitle")}
                    </Text>
                    <Text style={styles.rowSubtitle}>
                      {contactsCheckLine(
                        t,
                        i18n.language,
                        myPublisher.contactsConfirmedAt,
                        myPublisher.contactsConfirmedByName,
                      )}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
                </Pressable>
            ) : null}
          <Pressable
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            onPress={handleExport}
            disabled={exporting}
          >
            <View style={styles.rowIcon}>
              <Ionicons name="download-outline" size={20} color="#0ea5e9" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{t("dataRights.export")}</Text>
              <Text style={styles.rowSubtitle}>
                {t("dataRights.exportHint")}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#cbd5e1" />
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            onPress={() => router.push("/profile/delete-account")}
          >
            <View style={styles.rowIcon}>
              <Ionicons name="trash-outline" size={20} color="#dc2626" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{t("dataRights.delete")}</Text>
              <Text style={styles.rowSubtitle}>
                {t("dataRights.deleteHint")}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#cbd5e1" />
          </Pressable>
          </View>
        </View>
        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">{t("profile.settings")}</Text>
          <View style={styles.card}>
            <Pressable
              style={({ pressed }) => [
                styles.row,
                pressed && styles.rowPressed,
              ]}
              onPress={() => setLangModalVisible(true)}
            >
              <View style={styles.rowIcon}>
                <Ionicons name="language-outline" size={20} color="#0ea5e9" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{t("profile.language")}</Text>
                <Text style={styles.rowSubtitle}>
                  {t(
                    `language.${currentLang === "en" ? "english" : currentLang === "ru" ? "russian" : "german"}`,
                  )}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#cbd5e1" />
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.row,
                pressed && styles.rowPressed,
              ]}
              onPress={() => router.push("/profile/change-password")}
            >
              <View style={styles.rowIcon}>
                <Ionicons name="key-outline" size={20} color="#0ea5e9" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>
                  {t("profile.changePassword.rowTitle")}
                </Text>
                <Text style={styles.rowSubtitle}>
                  {t("profile.changePassword.rowSubtitle")}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#cbd5e1" />
            </Pressable>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">{t("legal.sectionLabel")}</Text>
          <Pressable
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            onPress={() => router.push("/legal")}
          >
            <View style={styles.rowIcon}>
              <Ionicons
                name="shield-checkmark-outline"
                size={20}
                color="#0ea5e9"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{t("legal.title")}</Text>
              <Text style={styles.rowSubtitle}>{t("legal.subtitle")}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#cbd5e1" />
          </Pressable>
        </View>

        {wide ? null : logoutBlock}
        </View>
        {wide ? (
          <View style={styles.colRight}>
            {sessionsBlock}
            {logoutBlock}
          </View>
        ) : null}
        </View>

        <Dialog
          visible={unsentOnExit > 0}
          title={t("hoursLog.exit.title")}
          icon="cloud-offline-outline"
          iconTint="#b45309"
          iconBg="#fef3c7"
          cancelLabel={t("common.cancel")}
          confirmLabel={t("hoursLog.exit.confirm")}
          confirmDanger
          onConfirm={() => {
            setUnsentOnExit(0);
            void signOut();
          }}
          onCancel={() => setUnsentOnExit(0)}
        >
          <Text style={{ fontFamily: "Manrope_400Regular", fontSize: 14, color: "#475569", lineHeight: 20 }}>
            {t("hoursLog.exit.text", { count: unsentOnExit })}
          </Text>
        </Dialog>

        {/* Which code is actually running. Without this there was no way to tell
          whether an over-the-air update had arrived — we were reduced to
          guessing from whether some layout fix looked applied. Also the first
          thing to ask when someone reports a problem. */}
        <Text style={styles.buildLine} selectable>
          {buildLine}
        </Text>
      </ScrollView>
      <LanguagePickerModal
        visible={langModalVisible}
        onClose={() => setLangModalVisible(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 16 },
  cols: { flexDirection: "row", alignItems: "flex-start", gap: 20, paddingHorizontal: 4 },
  colLeft: { flex: 1, minWidth: 0 },
  colRight: { flex: 1, minWidth: 0 },
  othersOut: {
    alignSelf: "flex-start",
    marginTop: 4,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#fecaca",
    backgroundColor: "#fff",
  },
  othersOutText: {
    fontSize: 13,
    color: "#b91c1c",
    fontFamily: "Manrope_600SemiBold",
  },
  placesHint: {
    fontFamily: "Manrope_400Regular",
    paddingHorizontal: 20,
    marginTop: 6,
    fontSize: 12.5,
    lineHeight: 18,
    color: "#64748b",
  },
  // Every section label carries accessibilityRole="header": a screen reader
  // announces it as a heading, and the screenshot script counts headings, not
  // any text — «Уведомления» is both a heading and the title of its first row.
  sectionLabel: {
    fontSize: 12,
    fontFamily: "Manrope_600SemiBold",
    color: "#64748b",
    textTransform: "uppercase",
    paddingHorizontal: 20,
    marginBottom: 6,
    letterSpacing: 0.5,
  },
  card: {
    backgroundColor: "#fff",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "#e2e8f0",
  },
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#0ea5e9",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: "#ffffff",
    fontSize: 16,
    fontFamily: "Manrope_700Bold",
  },
  identityCol: { flex: 1, gap: 2 },
  identityName: {
    fontSize: 17,
    fontFamily: "Manrope_700Bold",
    color: "#0f172a",
  },
  identityHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: "#64748b",
    marginTop: 2,
    lineHeight: 17,
  },
  identityEmail: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b" },
  identityBadge: {
    alignSelf: "flex-start",
    backgroundColor: "#e0f2fe",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginTop: 4,
  },
  identityBadgeText: {
    fontSize: 11,
    fontFamily: "Manrope_700Bold",
    color: "#0369a1",
    letterSpacing: 0.3,
  },
  email: {
    fontSize: 15,
    color: "#0f172a",
    paddingHorizontal: 20,
    paddingTop: 14,
    fontFamily: "Manrope_500Medium",
  },
  roleBadge: {
    alignSelf: "flex-start",
    marginHorizontal: 20,
    marginVertical: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    backgroundColor: "#e0f2fe",
  },
  roleText: {
    fontSize: 11,
    color: "#0369a1",
    fontFamily: "Manrope_700Bold",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  rowPressed: { backgroundColor: "#f8fafc" },
  rowIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#e0f2fe",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  rowTitle: {
    fontSize: 15,
    color: "#0f172a",
    fontFamily: "Manrope_500Medium",
  },
  rowSubtitle: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#64748b", marginTop: 2 },
  logoutButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    marginHorizontal: 16,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#fecaca",
    borderRadius: 10,
  },
  buildLine: {
    fontFamily: "Manrope_400Regular",
    textAlign: "center",
    color: "#94a3b8",
    fontSize: 11,
    marginTop: 4,
    marginBottom: 24,
  },
  logoutText: {
    color: "#dc2626",
    fontSize: 16,
    fontFamily: "Manrope_500Medium",
  },
});
