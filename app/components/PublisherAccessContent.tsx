import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { extractErrorMessage, publishersApi, usersApi } from "../lib/api";
import {
  passwordProblem,
  PASSWORD_MIN_LENGTH,
  suggestPassword,
} from "../lib/password";
import {
  loginNameProblem,
  loginNameRefusal,
  LOGIN_NAME_MAX,
  LOGIN_NAME_MIN,
} from "../lib/login-name";
import { PasswordRules } from "./PasswordRules";
import { Dialog } from "./Dialog";
import { QrCode } from "./QrCode";
import { SignedInPlaces } from "./SignedInPlaces";
import type {
  AccessSummary,
  GrantAccessInput,
  Publisher,
  SignInCodeMade,
  SignedInPlace,
} from "../lib/api";
import { codePageLink } from "../lib/sign-in-code";
import { useAuth } from "../lib/auth";
import i18n from "../lib/i18n";

/** The four reasons the server records (UsersService.noteFailedLogin). */
const FAILED_REASONS = ["wrong_password", "no_password", "disabled", "code_expired"];

function formatLastLogin(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(i18n.language, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function PublisherAccessContent({
  publisher,
}: {
  publisher: Publisher;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [grantOpen, setGrantOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [disableConfirm, setDisableConfirm] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [loginNameOpen, setLoginNameOpen] = useState(false);
  /**
   * «Выйти на всех устройствах» — a lost phone of somebody with no other
   * device (users audit, 6 December 2026). Not on one's own card: that is
   * «Выйти на всех других устройствах» in the profile.
   */
  const { user: me } = useAuth();
  const [endAllConfirm, setEndAllConfirm] = useState(false);
  /**
   * The code lives here and nowhere else: the server stores only its hash, so
   * once this is cleared it cannot be shown again — a new one has to be issued,
   * which kills this one. The dialog says so.
   */
  const [issued, setIssued] = useState<AccessSummary | null>(null);

  const accessQuery = useQuery({
    queryKey: ["publisher-access", publisher.id],
    queryFn: () => publishersApi.getAccess(publisher.id),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({
      queryKey: ["publisher-access", publisher.id],
    });
    queryClient.invalidateQueries({ queryKey: ["publisher", publisher.id] });
    // The users screen shows the same sign-in, and its sheet holds this
    // very form (R-25): its rows and counts follow.
    queryClient.invalidateQueries({ queryKey: ["users"] });
  };

  const grantMutation = useMutation({
    // Shown in place by this form — keep it out of the error strip.
    meta: { inlineError: true },
    mutationFn: (input: GrantAccessInput) =>
      publishersApi.grantAccess(publisher.id, input),
    onSuccess: (summary) => {
      setGrantOpen(false);
      setIssued(summary);
      invalidate();
    },
  });

  const updateMutation = useMutation({
    // Shown in place by this form — keep it out of the error strip.
    meta: { inlineError: true },
    mutationFn: (input: {
      email?: string;
      loginName?: string;
      password?: string;
      isAdmin?: boolean;
      isActive?: boolean;
      canViewPrivateData?: boolean;
    }) => publishersApi.updateAccess(publisher.id, input),
    onSuccess: () => {
      setResetOpen(false);
      setEmailOpen(false);
      setLoginNameOpen(false);
      setDisableConfirm(false);
      invalidate();
    },
  });

  /**
   * A code to sign in, for somebody who cannot get in and has no other
   * device signed in (3 December 2026): thirty minutes, once, and the
   * password stays his. Journalled; he is told by a notification.
   */
  const [signCode, setSignCode] = useState<SignInCodeMade | null>(null);
  const signCodeMutation = useMutation({
    meta: { inlineError: true },
    mutationFn: () => usersApi.signInCodeFor(publisher.userId!),
    onSuccess: (made) => setSignCode(made),
  });

  /**
   * «Выйти там» on one of his devices — the lost phone of somebody who still
   * uses the computer at home (R-25). The others stay; he is told on them.
   */
  const [endOne, setEndOne] = useState<SignedInPlace | null>(null);
  const endOneMutation = useMutation({
    meta: { inlineError: true },
    mutationFn: (place: SignedInPlace) =>
      usersApi.endSessionFor(publisher.userId!, place.id!),
    onSuccess: () => {
      setEndOne(null);
      invalidate();
    },
  });

  const endAllMutation = useMutation({
    meta: { inlineError: true },
    mutationFn: () => usersApi.endAllSessions(publisher.userId!),
    onSuccess: () => {
      setEndAllConfirm(false);
      invalidate();
    },
  });

  const revokeMutation = useMutation({
    mutationFn: () => publishersApi.revokeInvite(publisher.id),
    onSuccess: () => invalidate(),
  });

  /**
   * How the code should travel — asked BEFORE it exists.
   *
   * It used to be decided by the server: press «выдать код» and the letter was
   * already gone by the time the code appeared, after which the dialog offered
   * to write one. Nothing was broken, but the elder could not tell what had
   * happened, and writing that second letter made things worse — the one from
   * the server carries the login name and the install page, a hand-written one
   * carries neither.
   *
   * Null means the question is not being asked; there is nothing to ask when
   * the account has no address.
   */
  const [howToSend, setHowToSend] = useState(false);

  const resendMutation = useMutation({
    // Shown in place by this form — keep it out of the error strip.
    meta: { inlineError: true },
    mutationFn: (post: boolean) =>
      publishersApi.resendInvite(publisher.id, post),
    onSuccess: (summary) => {
      setIssued(summary);
      setHowToSend(false);
      invalidate();
    },
  });

  if (accessQuery.isLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator />
      </View>
    );
  }

  const access = accessQuery.data;

  if (!access || !access.hasAccess) {
    return (
      <View>
        <Text style={styles.muted}>{t("publisherAccess.noAccess")}</Text>
        <Pressable style={styles.primaryBtn} onPress={() => setGrantOpen(true)}>
          <Text style={styles.primaryBtnText}>
            {t("publisherAccess.grant")}
          </Text>
        </Pressable>
        <GrantModal
          visible={grantOpen}
          defaultEmail={publisher.email ?? ""}
          suggestedLoginName={access?.suggestedLoginName ?? ""}
          pending={grantMutation.isPending}
          error={
            grantMutation.isError
              ? (loginNameRefusal(grantMutation.error, t) ??
                extractErrorMessage(grantMutation.error))
              : null
          }
          onCancel={() => {
            grantMutation.reset();
            setGrantOpen(false);
          }}
          onSubmit={(input) =>
            grantMutation.mutate({ ...input, sendInvite: true })
          }
        />
        <InviteResultDialog
          visible={issued !== null}
          name={publisher.displayName}
          loginName={issued?.loginName ?? null}
          code={issued?.inviteCode ?? null}
          sentTo={issued?.inviteSentTo ?? null}
          expiresAt={issued?.inviteExpiresAt ?? null}
          onClose={() => setIssued(null)}
        />
      </View>
    );
  }

  // Admins and elders may view private data by role, regardless of the flag;
  // for any other role the flag is what grants it. Show the switch on for the
  // role-granted case but lock it, so it reads accurately without implying the
  // admin can revoke a role-based right here.
  const roleGrantsPrivate = access.role === "admin" || access.role === "elder";
  const privateAccessGranted =
    roleGrantsPrivate || access.canViewPrivateData === true;

  return (
    <View>
      <View style={styles.row}>
        <Text style={styles.rowLabel}>{t("publisherAccess.loginNameRow")}</Text>
        <Pressable
          style={emailStyles.rowBtn}
          onPress={() => setLoginNameOpen(true)}
          hitSlop={6}
        >
          <Text style={styles.rowValue} selectable>
            {access.loginName ?? "—"}
          </Text>
          <Text style={emailStyles.pencil}>✎</Text>
        </Pressable>
      </View>
      <View style={styles.row}>
        <Text style={styles.rowLabel}>{t("publisherAccess.emailLabel")}</Text>
        <Pressable
          style={emailStyles.rowBtn}
          onPress={() => setEmailOpen(true)}
          hitSlop={6}
        >
          <Text style={styles.rowValue}>
            {access.email ?? t("publisherAccess.noEmail")}
          </Text>
          <Text style={emailStyles.pencil}>✎</Text>
        </Pressable>
      </View>
      <View style={styles.row}>
        <Text style={styles.rowLabel}>{t("publisherAccess.lastLogin")}</Text>
        <Text style={styles.rowValue}>
          {formatLastLogin(access.lastLoginAt) ??
            t("publisherAccess.neverLoggedIn")}
        </Text>
      </View>
      {/* Whether there is a password at all. «Ещё не заходил» alone left an
          elder guessing between «never set one» and «cannot get it right» —
          and with an invitation that had run out, the card said nothing
          (7 October 2026). Not drawn while an older server leaves it unsaid. */}
      {typeof access.hasPassword === "boolean" ? (
        <View style={styles.row}>
          <Text style={styles.rowLabel}>
            {t("publisherAccess.passwordLabel")}
          </Text>
          <Text
            style={[
              styles.rowValue,
              !access.hasPassword && { color: "#b45309" },
            ]}
          >
            {access.hasPassword
              ? t("publisherAccess.passwordSet")
              : t("publisherAccess.passwordNotSet")}
          </Text>
        </View>
      ) : null}
      {/* Where the account is signed in right now — «у меня не открывается»
          from somebody who is signed in in a browser and has never signed in
          from the icon is answered by this list and by nothing else. Not drawn
          while an older server leaves it unsaid. */}
      {access.signedIn ? (
        <View style={styles.placesBlock}>
          <Text style={styles.rowLabel}>{t("places.cardTitle")}</Text>
          <SignedInPlaces
            places={access.signedIn}
            emptyText={t("places.cardNone")}
            // An administrator ends one device of somebody else's (R-25);
            // one's own are ended from «Где вы вошли».
            onSignOut={
              publisher.userId && publisher.userId !== me?.id
                ? (place) => {
                    if (!place.id) return;
                    endOneMutation.reset();
                    setEndOne(place);
                  }
                : undefined
            }
            signingOut={endOneMutation.isPending ? (endOne?.id ?? null) : null}
          />
        </View>
      ) : null}
      {access.hasPassword === false && !access.invitePendingUntil ? (
        <View style={styles.pendingBox}>
          <Ionicons name="alert-circle-outline" size={16} color="#92400e" />
          <Text style={[styles.pendingText, { flex: 1 }]}>
            {t("publisherAccess.noPasswordNote")}
          </Text>
        </View>
      ) : null}
      {/* Why this account was last turned away — the one thing nobody could
          say on 7 October, when the server's log had been wiped by a deploy.
          Only refusals that reached THIS account: a mistyped name belongs to
          no account, and for somebody who has never got in the absence of
          any refusal is itself the clue. */}
      {access.lastFailedLoginAt ? (
        <View style={styles.pendingBox}>
          <Ionicons name="alert-circle-outline" size={16} color="#92400e" />
          <Text style={[styles.pendingText, { flex: 1 }]}>
            {t("publisherAccess.lastFailed", {
              when: new Date(access.lastFailedLoginAt).toLocaleString(
                i18n.language,
                {
                  day: "numeric",
                  month: "long",
                  hour: "2-digit", hour12: false,
                  minute: "2-digit",
                },
              ),
              reason: t(
                `publisherAccess.failedReason.${
                  FAILED_REASONS.includes(access.lastFailedLoginReason ?? "")
                    ? access.lastFailedLoginReason
                    : "other"
                }`,
              ),
            })}
          </Text>
        </View>
      ) : access.hasPassword === true && !access.lastLoginAt ? (
        <Text style={styles.hint}>
          {t(
            access.lastFailedLoginAt === null
              ? "publisherAccess.neverUsedNoAttempts"
              : "publisherAccess.neverUsedNote",
          )}
        </Text>
      ) : null}
      <View style={styles.switchRow}>
        <Text style={styles.rowLabel}>{t("publisherAccess.admin")}</Text>
        <Switch
          value={access.role === "admin"}
          onValueChange={(v) => updateMutation.mutate({ isAdmin: v })}
          disabled={updateMutation.isPending}
        />
      </View>
      <View style={styles.switchRow}>
        <Text style={styles.rowLabel}>{t("publisherAccess.privateData")}</Text>
        <Switch
          value={privateAccessGranted}
          onValueChange={(v) =>
            updateMutation.mutate({ canViewPrivateData: v })
          }
          disabled={updateMutation.isPending || roleGrantsPrivate}
        />
      </View>
      {roleGrantsPrivate ? (
        <Text style={styles.disabledNote}>
          {t("publisherAccess.privateDataByRole")}
        </Text>
      ) : (
        <Text style={styles.hint}>{t("publisherAccess.privateDataDesc")}</Text>
      )}

      {!access.isActive && (
        <Text style={styles.disabledNote}>{t("publisherAccess.disabled")}</Text>
      )}

      {updateMutation.isError && (
        <Text style={styles.error}>
          {extractErrorMessage(updateMutation.error)}
        </Text>
      )}

      {/* A code that is out there and unused: the elder can see it, and call
          it back. Until now the only way to kill a code was to issue another,
          which leaves a live one either way. */}
      {/* Shown whenever a code is alive, password or no password: a code an
          elder issued to somebody who lost their phone is just as much «out
          there» as an invitation, and it used to be invisible here. */}
      {access.invitePendingUntil ? (
        <View style={styles.pendingBox}>
          <Ionicons name="time-outline" size={16} color="#92400e" />
          <View style={{ flex: 1 }}>
            <Text style={styles.pendingText}>
              {t(
                access.hasPassword
                  ? "publisherAccess.codePending"
                  : "publisherAccess.invitePending",
                {
                until: new Date(access.invitePendingUntil).toLocaleDateString(
                  i18n.language,
                  { day: "numeric", month: "long" },
                ),
                },
              )}
            </Text>
            <Pressable
              onPress={() => revokeMutation.mutate()}
              disabled={revokeMutation.isPending}
              hitSlop={6}
            >
              <Text style={styles.pendingAction}>
                {revokeMutation.isPending
                  ? t("publisherAccess.revokingInvite")
                  : t(
                      access.hasPassword
                        ? "publisherAccess.revokeCode"
                        : "publisherAccess.revokeInvite",
                    )}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Two ways back in, and the difference is who ends up knowing the
          password. The code comes first because it is the better one: the
          publisher chooses a password only they know. Setting it by hand is
          for the case where nobody can type a code — no phone to hand, or the
          person is standing right here. */}
      <Text style={styles.groupLabel}>{t("publisherAccess.wayBackIn")}</Text>

      <Pressable
        style={styles.secondaryBtn}
        onPress={() => {
          // No address, no question: the code can only be handed over.
          if (!access.email) resendMutation.mutate(false);
          else setHowToSend(true);
        }}
        disabled={resendMutation.isPending}
      >
        {resendMutation.isPending ? (
          <View style={styles.btnRow}>
            <ActivityIndicator size="small" color="#2563eb" />
            <Text style={styles.secondaryBtnText}>
              {t("publisherAccess.resendInviteSending")}
            </Text>
          </View>
        ) : (
          <Text style={styles.secondaryBtnText}>
            {t("publisherAccess.newCode")}
          </Text>
        )}
      </Pressable>
      <Text style={styles.hint}>{t("publisherAccess.newCodeHint")}</Text>

      {publisher.userId && access.isActive ? (
        <>
          <Pressable
            style={styles.secondaryBtn}
            onPress={() => signCodeMutation.mutate()}
            disabled={signCodeMutation.isPending}
          >
            {signCodeMutation.isPending ? (
              <ActivityIndicator size="small" color="#2563eb" />
            ) : (
              <Text style={styles.secondaryBtnText}>
                {t("signInCode.adminButton")}
              </Text>
            )}
          </Pressable>
          <Text style={styles.hint}>{t("signInCode.adminHint")}</Text>
          {signCodeMutation.isError ? (
            <Text style={styles.error}>
              {extractErrorMessage(signCodeMutation.error)}
            </Text>
          ) : null}
        </>
      ) : null}

      <Pressable style={styles.secondaryBtn} onPress={() => setResetOpen(true)}>
        <Text style={styles.secondaryBtnText}>
          {t("publisherAccess.resetPassword")}
        </Text>
      </Pressable>
      <Text style={styles.hint}>{t("publisherAccess.resetPasswordHint")}</Text>

      {/* What cannot be taken back with one tap lives apart, in red, so it
          is never pressed on the way to «Код входа» (R-25). Turning access
          back on is not dangerous: it stays outside. */}
      {access.isActive ? (
        <View style={styles.dangerZone}>
          <Text style={styles.dangerTitle}>
            {t("publisherAccess.dangerTitle")}
          </Text>
          {publisher.userId &&
          publisher.userId !== me?.id &&
          (access.signedIn?.length ?? 0) > 0 ? (
            <>
              <Pressable
                style={styles.dangerBtn}
                onPress={() => {
                  endAllMutation.reset();
                  setEndAllConfirm(true);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.dangerBtnText}>
                  {t("publisherAccess.endAll")}
                </Text>
              </Pressable>
              <Text style={styles.dangerHint}>
                {t("publisherAccess.endAllHint")}
              </Text>
            </>
          ) : null}
          <Pressable
            style={styles.dangerBtn}
            onPress={() => setDisableConfirm(true)}
            disabled={updateMutation.isPending}
            accessibilityRole="button"
          >
            <Text style={styles.dangerBtnText}>
              {t("publisherAccess.disableAccess")}
            </Text>
          </Pressable>
          <Text style={styles.dangerHint}>
            {t("publisherAccess.dangerHint")}
          </Text>
        </View>
      ) : (
        <Pressable
          style={styles.secondaryBtn}
          onPress={() => updateMutation.mutate({ isActive: true })}
          disabled={updateMutation.isPending}
          accessibilityRole="button"
        >
          <Text style={styles.secondaryBtnText}>
            {t("publisherAccess.enableAccess")}
          </Text>
        </Pressable>
      )}

      <Dialog
        visible={signCode !== null}
        title={t("signInCode.adminTitle")}
        icon="qr-code-outline"
        confirmLabel={t("signInCode.ok")}
        onConfirm={() => setSignCode(null)}
        onCancel={() => setSignCode(null)}
        scroll
      >
        {signCode ? (
          <View style={{ alignItems: "center" }}>
            <View style={[codeStyles.codeBox, { paddingHorizontal: 22 }]}>
              <Text style={codeStyles.code} selectable>
                {signCode.code}
              </Text>
            </View>
            <Text style={codeStyles.until}>
              {t("signInCode.adminUntil", {
                time: new Date(signCode.expiresAt).toLocaleTimeString(
                  i18n.language,
                  { hour: "2-digit", minute: "2-digit", hour12: false },
                ),
              })}
            </Text>
            <View style={codeStyles.qrBox}>
              <QrCode value={codePageLink(signCode.code)} size={200} />
            </View>
            <Text style={codeStyles.qrHint}>{t("signInCode.adminHow")}</Text>
          </View>
        ) : null}
      </Dialog>
      <LoginNameModal
        visible={loginNameOpen}
        current={access.loginName}
        suggestion={access.suggestedLoginName}
        pending={updateMutation.isPending}
        error={
          updateMutation.isError
            ? (loginNameRefusal(updateMutation.error, t) ??
              extractErrorMessage(updateMutation.error))
            : null
        }
        onCancel={() => {
          updateMutation.reset();
          setLoginNameOpen(false);
        }}
        onSubmit={(loginName) => updateMutation.mutate({ loginName })}
      />
      <EmailModal
        visible={emailOpen}
        current={access.email}
        suggestion={publisher.email}
        pending={updateMutation.isPending}
        error={
          updateMutation.isError
            ? extractErrorMessage(updateMutation.error)
            : null
        }
        onCancel={() => {
          updateMutation.reset();
          setEmailOpen(false);
        }}
        onSubmit={(email) => updateMutation.mutate({ email })}
      />
      <ResetModal
        visible={resetOpen}
        pending={updateMutation.isPending}
        error={
          updateMutation.isError
            ? extractErrorMessage(updateMutation.error)
            : null
        }
        onCancel={() => {
          updateMutation.reset();
          setResetOpen(false);
        }}
        onSubmit={(password) => updateMutation.mutate({ password })}
      />

      {/*
        Two ways for one code, shown the way this project already shows a
        choice — the same cards as «Дать доступ», so the second time somebody
        meets this question it looks like the first.

        Two stacked buttons and a third one in the corner read as three
        commands of equal weight; a card carries its own explanation, which is
        what the reader actually needs: what will happen, and to whom.
      */}
      <Dialog
        visible={howToSend}
        title={t("publisherAccess.howSendTitle")}
        icon="send-outline"
        iconTint="#0369a1"
        iconBg="#e0f2fe"
        cancelLabel={t("publisherAccess.cancel")}
        onCancel={() => setHowToSend(false)}
      >
        <Pressable
          style={[g.choice, g.choiceOn]}
          disabled={resendMutation.isPending}
          onPress={() => resendMutation.mutate(true)}
        >
          <View style={g.choiceHead}>
            <Ionicons name="mail-outline" size={19} color="#2563eb" />
            <View style={{ flex: 1 }}>
              <Text style={g.choiceTitle}>
                {t("publisherAccess.howSendByMail")}
              </Text>
              <Text style={g.choiceHint}>
                {t("publisherAccess.howSendByMailHint", {
                  email: access.email ?? "",
                })}
              </Text>
            </View>
            {resendMutation.isPending && resendMutation.variables === true ? (
              <ActivityIndicator size="small" color="#2563eb" />
            ) : (
              <Ionicons name="chevron-forward" size={18} color="#93c5fd" />
            )}
          </View>
        </Pressable>

        <Pressable
          style={g.choice}
          disabled={resendMutation.isPending}
          onPress={() => resendMutation.mutate(false)}
        >
          <View style={g.choiceHead}>
            <Ionicons name="person-outline" size={19} color="#64748b" />
            <View style={{ flex: 1 }}>
              <Text style={g.choiceTitle}>
                {t("publisherAccess.howSendInPerson")}
              </Text>
              <Text style={g.choiceHint}>
                {t("publisherAccess.howSendInPersonHint")}
              </Text>
            </View>
            {resendMutation.isPending && resendMutation.variables === false ? (
              <ActivityIndicator size="small" color="#64748b" />
            ) : (
              <Ionicons name="chevron-forward" size={18} color="#cbd5e1" />
            )}
          </View>
        </Pressable>

        {/* True whichever card is chosen, so it sits under both rather than
            inside either. */}
        <View style={g.lede}>
          <Ionicons
            name="information-circle-outline"
            size={16}
            color="#0369a1"
          />
          <Text style={g.ledeText}>{t("publisherAccess.howSendHint")}</Text>
        </View>
      </Dialog>

      <InviteResultDialog
        visible={issued !== null}
        name={publisher.displayName}
        loginName={issued?.loginName ?? null}
        code={issued?.inviteCode ?? null}
        sentTo={issued?.inviteSentTo ?? null}
        expiresAt={issued?.inviteExpiresAt ?? null}
        onClose={() => setIssued(null)}
      />

      <Dialog
        visible={endOne !== null}
        title={t("publisherAccess.endOneTitle")}
        icon="log-out-outline"
        iconTint="#dc2626"
        iconBg="#fee2e2"
        cancelLabel={t("publisherAccess.cancel")}
        confirmLabel={t("places.signOutThere")}
        confirmDanger
        pending={endOneMutation.isPending}
        onConfirm={() => endOne && endOneMutation.mutate(endOne)}
        onCancel={() => setEndOne(null)}
      >
        <Text style={dialogText.body}>
          {t("publisherAccess.endOneBody", { name: publisher.displayName })}
        </Text>
        {endOneMutation.isError ? (
          <Text style={styles.error}>
            {extractErrorMessage(endOneMutation.error)}
          </Text>
        ) : null}
      </Dialog>

      <Dialog
        visible={endAllConfirm}
        title={t("publisherAccess.endAllTitle")}
        icon="log-out-outline"
        iconTint="#dc2626"
        iconBg="#fee2e2"
        cancelLabel={t("publisherAccess.cancel")}
        confirmLabel={t("publisherAccess.endAll")}
        confirmDanger
        pending={endAllMutation.isPending}
        onConfirm={() => endAllMutation.mutate()}
        onCancel={() => setEndAllConfirm(false)}
      >
        <Text style={dialogText.body}>
          {t("publisherAccess.endAllBody", { name: publisher.displayName })}
        </Text>
        {endAllMutation.isError ? (
          <Text style={styles.error}>
            {extractErrorMessage(endAllMutation.error)}
          </Text>
        ) : null}
      </Dialog>

      <Dialog
        visible={disableConfirm}
        title={t("publisherAccess.disableConfirmTitle")}
        icon="lock-closed-outline"
        iconTint="#dc2626"
        iconBg="#fee2e2"
        cancelLabel={t("publisherAccess.cancel")}
        confirmLabel={t("publisherAccess.disableConfirmYes")}
        confirmDanger
        pending={updateMutation.isPending}
        onConfirm={() => updateMutation.mutate({ isActive: false })}
        onCancel={() => setDisableConfirm(false)}
      >
        <Text style={dialogText.body}>
          {t("publisherAccess.disableConfirmBody", {
            name: publisher.displayName,
          })}
        </Text>
      </Dialog>
    </View>
  );
}

function EmailModal({
  visible,
  current,
  suggestion,
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  current: string | null;
  suggestion?: string | null;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (email: string) => void;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState(current ?? "");

  useEffect(() => {
    if (visible) setEmail(current ?? "");
  }, [visible, current]);

  const trimmed = email.trim();
  // An empty field removes the address, which is a real thing to ask for now
  // that an account does not need one.
  const canSave =
    (trimmed === "" || /.+@.+\..+/.test(trimmed)) &&
    trimmed.toLowerCase() !== (current ?? "").toLowerCase();

  return (
    <Dialog
      visible={visible}
      title={t("publisherAccess.changeEmail")}
      icon="mail-outline"
      cancelLabel={t("publisherAccess.cancel")}
      confirmLabel={t("publisherAccess.save")}
      confirmDisabled={!canSave}
      pending={pending}
      onConfirm={() => onSubmit(trimmed)}
      onCancel={onCancel}
    >
      <Text style={emailStyles.hint}>
        {t("publisherAccess.changeEmailDesc")}
      </Text>
      <Text style={emailStyles.hint}>
        {t("publisherAccess.emailMayBeEmpty")}
      </Text>
      <TextInput
        style={emailStyles.input}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        placeholder="email@example.com"
        placeholderTextColor="#94a3b8"
      />
      {suggestion &&
        suggestion.trim() !== "" &&
        suggestion.trim().toLowerCase() !== (current ?? "").toLowerCase() && (
          <Pressable
            style={emailStyles.suggestBtn}
            onPress={() => setEmail(suggestion.trim())}
          >
            <Text style={emailStyles.suggestText}>
              {t("publisherAccess.fromCard", { value: suggestion.trim() })}
            </Text>
          </Pressable>
        )}
      {error && <Text style={emailStyles.error}>{error}</Text>}
    </Dialog>
  );
}

const emailStyles = StyleSheet.create({
  rowBtn: { flexDirection: "row", alignItems: "center", gap: 6 },
  pencil: { fontFamily: "Manrope_400Regular", fontSize: 14, color: "#0369a1" },
  hint: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#64748b", lineHeight: 18 },
  input: {
    fontFamily: "Manrope_400Regular",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#0f172a",
  },
  error: { fontFamily: "Manrope_400Regular", fontSize: 13, color: "#dc2626" },
  suggestBtn: {
    alignSelf: "flex-start",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#bae6fd",
    backgroundColor: "#f0f9ff",
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  suggestText: {
    fontSize: 13,
    color: "#0369a1",
    fontFamily: "Manrope_600SemiBold",
  },
});

/**
 * Handing somebody the way in.
 *
 * Rebuilt around what the invitation actually is now: a code. An address is
 * one way to deliver that code and no longer the thing that identifies the
 * person, so the form asks two separate questions instead of one confused one
 * — what shall this person be called, and where (if anywhere) shall the code
 * be sent.
 *
 * The «set a password yourself» path is gone from here on purpose. It existed
 * because invitations did not work, and it is what led to one man's own
 * password being handed round the congregation. Setting a password by hand is
 * still possible afterwards, on the card, where it reads as the repair it is.
 */
function GrantModal({
  visible,
  defaultEmail,
  suggestedLoginName,
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  defaultEmail: string;
  suggestedLoginName: string;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (input: {
    email?: string;
    loginName: string;
    isAdmin: boolean;
    saveEmailToCard?: boolean;
  }) => void;
}) {
  const { t } = useTranslation();
  const cardEmail = defaultEmail.trim();
  const hasCardEmail = cardEmail !== "";

  /**
   * Two ways, not three.
   *
   * It used to offer «his own address», «another address» and «in person», and
   * the first two differed only in a caption — what actually matters is where
   * the letter goes and whether that address belongs on the card. Worse, the
   * first was greyed out for anybody whose card holds no address, which is
   * most of this congregation: the form then opened on «in person», quietly
   * recommending the fallback. A letter is the ordinary way, so a letter is
   * what this opens on, with the field ready to be typed into.
   */
  const [byMail, setByMail] = useState(true);
  const [email, setEmail] = useState(cardEmail);
  const [loginName, setLoginName] = useState(suggestedLoginName);
  const [isAdmin, setIsAdmin] = useState(false);
  const [saveToCard, setSaveToCard] = useState(true);
  /** Whether the login name is being edited, or merely shown as settled. */
  const [editingName, setEditingName] = useState(false);
  /**
   * Who ALREADY signs in with the address being typed.
   *
   * The moment this address serves two logins, the person who has been using
   * it stops being able to sign in by address at all. That is worth knowing
   * while there is still a choice — not after they write to say they are
   * locked out.
   */
  const [holders, setHolders] = useState<
    { loginName: string | null; displayName: string | null }[]
  >([]);

  useEffect(() => {
    if (visible) {
      setByMail(true);
      setEmail(cardEmail);
      setLoginName(suggestedLoginName);
      setIsAdmin(false);
      setSaveToCard(!hasCardEmail);
      setEditingName(false);
      setHolders([]);
    }
  }, [visible, cardEmail, hasCardEmail, suggestedLoginName]);

  const address = email.trim();
  const addressOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);

  // Asked a moment after typing stops, so the question follows the reader
  // rather than every keystroke.
  useEffect(() => {
    if (!visible || !byMail || !addressOk) {
      setHolders([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      usersApi
        .whoElseUsesEmail(address)
        .then((found) => {
          if (!alive) return;
          setHolders(found);
          // An address somebody else already signs in with is, by definition,
          // not this publisher's own — so it does not go on their card unless
          // the elder deliberately says otherwise. This is not only about
          // tidiness: the card is what tells the letter whether the mailbox
          // belongs to the reader, and a letter to one's own mailbox carries
          // a sign-in LINK. Ticked by default here, it would quietly hand the
          // husband a way into his wife's account.
          if (found.length > 0) setSaveToCard(false);
        })
        .catch(() => {
          // A silent miss is right: this only ever ADDS a warning, and failing
          // to fetch it must not stand in the way of granting access.
          if (alive) setHolders([]);
        });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [visible, byMail, addressOk, address]);
  const nameProblem = loginNameProblem(loginName);
  const canSubmit = !pending && !nameProblem && (!byMail || addressOk);
  // Only ever offered for an empty card: replacing somebody's contact address
  // behind their back is not a thing a checkbox should do quietly.
  const offerSave = byMail && !hasCardEmail && addressOk;

  return (
    <Dialog
      visible={visible}
      title={t("publisherAccess.grant")}
      icon="key-outline"
      cancelLabel={t("publisherAccess.cancel")}
      confirmLabel={t("publisherAccess.invite")}
      confirmDisabled={!canSubmit}
      pending={pending}
      onConfirm={() =>
        onSubmit({
          email: byMail ? address : undefined,
          loginName: loginName.trim().toLowerCase(),
          isAdmin,
          saveEmailToCard: offerSave && saveToCard,
        })
      }
      onCancel={onCancel}
      scroll
    >
      {/* Said once, at the top: the whole form makes sense only if you know
          that a publisher signs in by NAME now, and that this is what lets one
          mailbox serve two people. Nothing else on the screen says it. */}
      <View style={g.lede}>
        <Ionicons name="information-circle-outline" size={16} color="#0369a1" />
        <Text style={g.ledeText}>{t("publisherAccess.howEntryWorks")}</Text>
      </View>

      <Text style={g.sectionLabel}>{t("publisherAccess.loginNameLabel")}</Text>
      {editingName ? (
        <>
          <TextInput
            style={[g.input, !!nameProblem && g.inputBad]}
            value={loginName}
            onChangeText={setLoginName}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            placeholder={suggestedLoginName}
            placeholderTextColor="#94a3b8"
          />
          {nameProblem ? (
            <View style={g.warnRow}>
              <Ionicons name="alert-circle-outline" size={14} color="#b45309" />
              <Text style={g.warnText}>
                {t(`loginName.problem.${nameProblem}`, {
                  min: LOGIN_NAME_MIN,
                  max: LOGIN_NAME_MAX,
                })}
              </Text>
            </View>
          ) : (
            <Text style={g.hint}>{t("publisherAccess.loginNameHint")}</Text>
          )}
        </>
      ) : (
        /* A settled fact, not a question. The name is already built from the
           card; asking for it in an empty-looking field made every elder stop
           and wonder what was wanted of him. */
        <Pressable style={g.nameRow} onPress={() => setEditingName(true)}>
          <Text style={g.nameValue}>{loginName}</Text>
          <Text style={g.nameEdit}>{t("publisherAccess.changeIt")}</Text>
        </Pressable>
      )}

      <Text style={[g.sectionLabel, g.sectionGap]}>
        {t("publisherAccess.deliveryLabel")}
      </Text>

      <Pressable
        style={[g.choice, byMail && g.choiceOn]}
        onPress={() => setByMail(true)}
      >
        <View style={g.choiceHead}>
          <Ionicons
            name={byMail ? "radio-button-on" : "radio-button-off"}
            size={18}
            color={byMail ? "#2563eb" : "#94a3b8"}
          />
          <View style={{ flex: 1 }}>
            <Text style={g.choiceTitle}>
              {t("publisherAccess.deliveryByMail")}
            </Text>
            <Text style={g.choiceHint}>
              {t("publisherAccess.deliveryByMailHint")}
            </Text>
          </View>
        </View>

        {byMail ? (
          <View style={g.choiceBody}>
            <TextInput
              style={[g.input, address !== "" && !addressOk && g.inputBad]}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              placeholder="name@example.org"
              placeholderTextColor="#94a3b8"
            />
            {hasCardEmail ? (
              <Text style={g.hint}>{t("publisherAccess.fromCardNote")}</Text>
            ) : (
              <Text style={g.hint}>{t("publisherAccess.notOnCardNote")}</Text>
            )}

            {holders.length > 0 ? (
              <View style={g.warnBox}>
                <Ionicons name="warning-outline" size={15} color="#92400e" />
                <View style={{ flex: 1 }}>
                  <Text style={g.warnBoxText}>
                    {t("publisherAccess.addressInUse", {
                      who:
                        holders[0].displayName ??
                        holders[0].loginName ??
                        t("publisherAccess.anotherLogin"),
                      loginName: holders[0].loginName ?? "",
                    })}
                  </Text>
                  <Text style={g.warnBoxHint}>
                    {t("publisherAccess.addressInUseWayOut")}
                  </Text>
                </View>
              </View>
            ) : null}

            {offerSave ? (
              <Pressable
                style={g.check}
                onPress={() => setSaveToCard((v) => !v)}
              >
                <Ionicons
                  name={saveToCard ? "checkbox" : "square-outline"}
                  size={18}
                  color={saveToCard ? "#2563eb" : "#94a3b8"}
                />
                <View style={{ flex: 1 }}>
                  <Text style={g.checkTitle}>
                    {t("publisherAccess.saveToCard")}
                  </Text>
                  <Text style={holders.length > 0 ? g.checkWarn : g.choiceHint}>
                    {holders.length > 0
                      ? t("publisherAccess.saveToCardShared")
                      : t("publisherAccess.saveToCardHint")}
                  </Text>
                </View>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </Pressable>

      <Pressable
        style={[g.choice, !byMail && g.choiceOn]}
        onPress={() => setByMail(false)}
      >
        <View style={g.choiceHead}>
          <Ionicons
            name={!byMail ? "radio-button-on" : "radio-button-off"}
            size={18}
            color={!byMail ? "#2563eb" : "#94a3b8"}
          />
          <View style={{ flex: 1 }}>
            <Text style={g.choiceTitle}>
              {t("publisherAccess.deliveryInPerson")}
            </Text>
            <Text style={g.choiceHint}>
              {t("publisherAccess.deliveryInPersonHint")}
            </Text>
          </View>
        </View>
      </Pressable>

      <Pressable style={g.adminRow} onPress={() => setIsAdmin((v) => !v)}>
        <View style={{ flex: 1 }}>
          <Text style={g.choiceTitle}>{t("publisherAccess.makeAdmin")}</Text>
          <Text style={g.choiceHint}>{t("publisherAccess.roleHint")}</Text>
        </View>
        <Switch value={isAdmin} onValueChange={setIsAdmin} />
      </Pressable>

      {error ? (
        <View style={g.errorBox}>
          <Ionicons name="alert-circle-outline" size={15} color="#991b1b" />
          <Text style={g.errorText}>{error}</Text>
        </View>
      ) : null}
    </Dialog>
  );
}

/**
 * The grant dialog's own shapes. Sections announce themselves in small caps,
 * each choice is a card that holds its own fields when chosen, and hints sit
 * under what they explain rather than at the foot of the form.
 */
const g = StyleSheet.create({
  sectionLabel: {
    fontSize: 11,
    letterSpacing: 0.7,
    textTransform: "uppercase",
    color: "#94a3b8",
    fontFamily: "Manrope_700Bold",
    marginBottom: 8,
  },
  sectionGap: { marginTop: 22 },
  lede: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: "#f0f9ff",
    borderWidth: 1,
    borderColor: "#bae6fd",
    borderRadius: 12,
    padding: 11,
    marginBottom: 18,
  },
  ledeText: { fontFamily: "Manrope_400Regular", flex: 1, fontSize: 12.5, color: "#075985", lineHeight: 18 },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 12,
    backgroundColor: "#fff",
  },
  nameValue: {
    flex: 1,
    fontSize: 15.5,
    color: "#0f172a",
    fontFamily: "Manrope_600SemiBold",
  },
  nameEdit: {
    fontSize: 13,
    color: "#0369a1",
    fontFamily: "Manrope_600SemiBold",
  },
  warnBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 12,
    padding: 11,
    marginTop: 12,
  },
  warnBoxText: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#92400e", lineHeight: 18 },
  warnBoxHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: "#a16207",
    lineHeight: 17,
    marginTop: 5,
  },
  input: {
    fontFamily: "Manrope_400Regular",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 12,
    fontSize: 15,
    color: "#0f172a",
    backgroundColor: "#fff",
  },
  inputBad: { borderColor: "#fca5a5", backgroundColor: "#fff7f7" },
  hint: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#94a3b8", lineHeight: 17, marginTop: 7 },
  warnRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    marginTop: 7,
  },
  warnText: { fontFamily: "Manrope_400Regular", flex: 1, fontSize: 12, color: "#b45309", lineHeight: 17 },
  choice: {
    borderWidth: 1,
    borderColor: "#e8edf3",
    backgroundColor: "#f8fafc",
    borderRadius: 14,
    padding: 13,
    marginBottom: 10,
  },
  choiceOn: { borderColor: "#bfdbfe", backgroundColor: "#eff6ff" },
  choiceHead: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  choiceTitle: {
    fontSize: 14.5,
    color: "#0f172a",
    fontFamily: "Manrope_600SemiBold",
  },
  choiceHint: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#64748b", lineHeight: 17, marginTop: 3 },
  choiceBody: { marginTop: 12, gap: 0 },
  check: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#dbeafe",
  },
  checkWarn: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#92400e", lineHeight: 17, marginTop: 3 },
  checkTitle: {
    fontSize: 13.5,
    color: "#0f172a",
    fontFamily: "Manrope_600SemiBold",
  },
  adminRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: "#eef2f6",
    paddingTop: 16,
    marginTop: 12,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 7,
    backgroundColor: "#fef2f2",
    borderColor: "#fecaca",
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
    marginTop: 16,
  },
  errorText: { fontFamily: "Manrope_400Regular", flex: 1, fontSize: 12.5, color: "#991b1b", lineHeight: 17 },
});

function InviteResultDialog({
  visible,
  name,
  loginName,
  code,
  sentTo,
  expiresAt,
  onClose,
}: {
  visible: boolean;
  name: string;
  /** What they will type to sign in — useless in a drawer, vital in the message. */
  loginName: string | null;
  code: string | null;
  sentTo: string | null;
  expiresAt: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  if (!code) return null;

  // The same address the letter's button carries: it opens the code screen
  // with the code typed in and signs nobody in. In the language this elder is
  // reading — the two of them are standing side by side.
  const link = `https://mycongregation.org/reset-password?code=${code}&lang=${
    (i18n.language ?? "ru").split("-")[0]
  }`;

  const until = expiresAt
    ? new Date(expiresAt).toLocaleDateString(i18n.language, {
        day: "numeric",
        month: "long",
      })
    : null;

  // The letter carries the login name; a code read out loud carried nothing.
  // Somebody invited in person learned their own name only after signing in —
  // and needed it again the first time they signed out.
  const message = t(
    loginName
      ? "publisherAccess.inviteMessage"
      : "publisherAccess.inviteMessageNoName",
    {
      name,
      loginName: loginName ?? "",
      code,
      until: until ?? "",
      url: "mycongregation.org/app/",
      link,
    },
  );

  return (
    <Dialog
      visible={visible}
      title={t("publisherAccess.inviteReadyTitle")}
      icon="key-outline"
      iconTint="#0369a1"
      iconBg="#e0f2fe"
      confirmLabel={t("common.done")}
      onConfirm={onClose}
      onCancel={onClose}
      scroll
    >
      <Text style={dialogText.body}>
        {sentTo
          ? t("publisherAccess.inviteSentTo", { email: sentTo })
          : t("publisherAccess.inviteNotSent")}
      </Text>

      <View style={codeStyles.codeBox}>
        <Text style={codeStyles.code} selectable>
          {code}
        </Text>
      </View>
      {until ? (
        <Text style={codeStyles.until}>
          {t("publisherAccess.inviteUntil", { until })}
        </Text>
      ) : null}

      {/*
        For the person standing next to the elder. Typing eight characters
        from another phone's screen is where «код не подошёл» comes from;
        a camera does not mistype. Closed until asked for — over the phone
        or in a message it is of no use, and the dialog is long as it is.
      */}
      {showQr ? (
        <View style={codeStyles.qrBox}>
          <QrCode value={link} size={232} />
          <Text style={codeStyles.qrHint}>{t("publisherAccess.qrHint")}</Text>
        </View>
      ) : (
        <Pressable
          style={codeStyles.qrToggle}
          onPress={() => setShowQr(true)}
          hitSlop={6}
        >
          <Ionicons name="qr-code-outline" size={16} color="#0369a1" />
          <Text style={codeStyles.qrToggleText}>
            {t("publisherAccess.qrShow")}
          </Text>
        </Pressable>
      )}

      {loginName ? (
        <View style={codeStyles.nameRow}>
          <Text style={codeStyles.nameLabel}>
            {t("publisherAccess.andTheirLoginName")}
          </Text>
          <Text style={codeStyles.nameValue} selectable>
            {loginName}
          </Text>
        </View>
      ) : null}

      {/*
        Two different things wear one button, because the platforms mean
        different things by «send this to somebody».

        On a phone, asking the system to share opens the list of chats and the
        elder picks one — which is the whole point. On a desktop browser the
        same call opens the Windows share panel, and there is no way through it
        to a message: it offers Outlook and Teams and stops. The elder stood
        there unable to send the code he had just issued.

        So the web copies instead. The clipboard is what a computer actually
        uses to move a line into WhatsApp, and what gets copied is the whole
        message — name, code, deadline, where to go — not the eight characters
        that would leave the reader guessing.
      */}
      <Pressable
        style={codeStyles.shareBtn}
        onPress={() => {
          if (Platform.OS === "web") {
            void navigator.clipboard
              ?.writeText(message)
              .then(() => setCopied(true))
              // No clipboard (an insecure origin, an old browser): fall back
              // to the share sheet rather than doing nothing at all.
              .catch(() => {
                void Share.share({ message });
              });
            return;
          }
          void Share.share({ message });
        }}
      >
        <Ionicons
          name={
            Platform.OS === "web"
              ? copied
                ? "checkmark"
                : "copy-outline"
              : "paper-plane-outline"
          }
          size={16}
          color="#fff"
        />
        <Text style={codeStyles.shareText}>
          {Platform.OS === "web"
            ? copied
              ? t("publisherAccess.inviteCopied")
              : t("publisherAccess.inviteCopy")
            : t("publisherAccess.inviteShare")}
        </Text>
      </Pressable>

      {/*
        A letter, opened directly rather than through whatever the operating
        system feels like offering.

        The share sheet is fine for picking a chat, but on both Windows and
        Android it answers «send this by e-mail» with a list of programs to
        choose from, and the elder standing there with a code in his hand had
        no way through it. A mailto link goes straight into the mail app with
        the subject and the whole message already written; the address is
        filled in when we know it, and left for the reader to type when we do
        not.
      */}
      {/* Offered only when no letter went out. After one has, a second —
          written by hand, without the login name or the install page — is
          worse than the first and confusing besides. */}
      {sentTo ? null : (
        <Pressable
          style={codeStyles.mailBtn}
          onPress={() => {
            const url =
              `mailto:${sentTo ?? ""}` +
              `?subject=${encodeURIComponent(t("publisherAccess.inviteMailSubject"))}` +
              `&body=${encodeURIComponent(message)}`;
            void Linking.openURL(url);
          }}
        >
          <Ionicons name="mail-outline" size={16} color="#0f172a" />
          <Text style={codeStyles.mailText}>
            {t("publisherAccess.inviteMail")}
          </Text>
        </Pressable>
      )}

      <Text style={codeStyles.warning}>
        {t("publisherAccess.inviteOnlyOnce")}
      </Text>
    </Dialog>
  );
}

/** Correcting the name — the same rule and the same endpoint as the users screen. */
function LoginNameModal({
  visible,
  current,
  suggestion,
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  current: string | null;
  suggestion: string;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (loginName: string) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(current ?? suggestion);

  useEffect(() => {
    if (visible) setValue(current ?? suggestion);
  }, [visible, current, suggestion]);

  const problem = loginNameProblem(value);
  const canSave =
    !problem && value.trim().toLowerCase() !== (current ?? "").toLowerCase();

  return (
    <Dialog
      visible={visible}
      title={t("publisherAccess.changeLoginName")}
      icon="person-outline"
      cancelLabel={t("publisherAccess.cancel")}
      confirmLabel={t("publisherAccess.save")}
      confirmDisabled={!canSave}
      pending={pending}
      onConfirm={() => onSubmit(value.trim().toLowerCase())}
      onCancel={onCancel}
    >
      <Text style={dialogText.body}>
        {t("publisherAccess.changeLoginNameDesc")}
      </Text>
      <TextInput
        style={[g.input, !!problem && g.inputBad]}
        value={value}
        onChangeText={setValue}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={suggestion}
        placeholderTextColor="#94a3b8"
      />
      {problem ? (
        <Text style={g.warnText}>
          {t(`loginName.problem.${problem}`, {
            min: LOGIN_NAME_MIN,
            max: LOGIN_NAME_MAX,
          })}
        </Text>
      ) : null}
      {suggestion !== "" &&
      suggestion !== (current ?? "") &&
      suggestion !== value ? (
        <Pressable
          style={emailStyles.suggestBtn}
          onPress={() => setValue(suggestion)}
        >
          <Text style={emailStyles.suggestText}>
            {t("publisherAccess.fromCard", { value: suggestion })}
          </Text>
        </Pressable>
      ) : null}
      {error ? <Text style={emailStyles.error}>{error}</Text> : null}
    </Dialog>
  );
}

function ResetModal({
  visible,
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (password: string) => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  // SEEN by default. The elder types it once, for somebody else, and then
  // says it aloud: typed blind, a slip went into the account unseen and the
  // person was refused with the «right» password (7 October 2026). The
  // invitation screen has shown its password since August.
  const [show, setShow] = useState(true);

  useEffect(() => {
    if (visible) {
      setPassword("");
      setShow(true);
    }
  }, [visible]);

  const canSubmit = !passwordProblem(password) && !pending;

  return (
    <Dialog
      visible={visible}
      title={t("publisherAccess.resetPassword")}
      icon="lock-open-outline"
      cancelLabel={t("publisherAccess.cancel")}
      confirmLabel={t("publisherAccess.save")}
      confirmDisabled={!canSubmit}
      pending={pending}
      // Without the spaces around it: pasted from a note it brings one along,
      // and the server stores none (auth/password-edges).
      onConfirm={() => onSubmit(password.trim())}
      onCancel={onCancel}
    >
      <Text style={styles.modalLabel}>{t("publisherAccess.newPassword")}</Text>
      <View style={{ justifyContent: "center" }}>
        <TextInput
          style={[styles.input, { paddingRight: 42 }]}
          value={password}
          onChangeText={setPassword}
          secureTextEntry={!show}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          placeholder={t("publisherAccess.passwordPlaceholder", {
            count: PASSWORD_MIN_LENGTH,
          })}
        />
        <Pressable
          onPress={() => setShow((v) => !v)}
          hitSlop={8}
          style={{ position: "absolute", right: 10, padding: 4 }}
          accessibilityRole="button"
          accessibilityLabel={
            show
              ? t("publisherAccess.hidePassword")
              : t("publisherAccess.showPassword")
          }
        >
          <Ionicons
            name={show ? "eye-off-outline" : "eye-outline"}
            size={18}
            color="#94a3b8"
          />
        </Pressable>
      </View>
      <PasswordRules password={password} />
      <Pressable
        onPress={() => {
          setPassword(suggestPassword());
          setShow(true);
        }}
        hitSlop={6}
        style={{ alignSelf: "flex-start", marginTop: 8 }}
      >
        <Text
          style={{
            color: "#0369a1",
            fontSize: 14,
            fontFamily: "Manrope_600SemiBold",
          }}
        >
          {t("password.suggest")}
        </Text>
      </Pressable>

      <Text style={styles.hint}>{t("publisherAccess.resetHint")}</Text>

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Dialog>
  );
}

/** The code itself: large, spaced, and impossible to mistake for body text. */
const codeStyles = StyleSheet.create({
  qrToggle: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 6,
  },
  qrToggleText: {
    fontSize: 13.5,
    color: "#0369a1",
    fontFamily: "Manrope_600SemiBold",
  },
  qrBox: { marginTop: 12, alignItems: "center" },
  qrHint: {
    fontFamily: "Manrope_400Regular",
    marginTop: 8,
    fontSize: 12.5,
    lineHeight: 18,
    color: "#64748b",
    textAlign: "center",
  },
  codeBox: {
    marginTop: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#bae6fd",
    backgroundColor: "#f0f9ff",
    paddingVertical: 18,
    alignItems: "center",
  },
  code: {
    fontSize: 30,
    letterSpacing: 3,
    color: "#0c4a6e",
    fontFamily: "Manrope_700Bold",
  },
  nameRow: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
    paddingVertical: 11,
    paddingHorizontal: 13,
    alignItems: "center",
  },
  nameLabel: { fontFamily: "Manrope_400Regular", fontSize: 12, color: "#64748b" },
  nameValue: {
    marginTop: 3,
    fontSize: 16,
    color: "#0f172a",
    fontFamily: "Manrope_700Bold",
  },
  until: {
    fontFamily: "Manrope_400Regular",
    marginTop: 8,
    fontSize: 12.5,
    color: "#64748b",
    textAlign: "center",
  },
  shareBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 14,
    backgroundColor: "#2563eb",
    borderRadius: 12,
    paddingVertical: 12,
  },
  shareText: {
    color: "#fff",
    fontSize: 15,
    fontFamily: "Manrope_600SemiBold",
  },
  mailBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 8,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
  },
  mailText: {
    color: "#0f172a",
    fontSize: 14,
    fontFamily: "Manrope_600SemiBold",
  },
  warning: {
    fontFamily: "Manrope_400Regular",
    marginTop: 12,
    fontSize: 12.5,
    color: "#b45309",
    lineHeight: 18,
  },
});

/** Body text inside a dialog. */
const dialogText = StyleSheet.create({
  body: { fontFamily: "Manrope_400Regular", fontSize: 14, color: "#475569", lineHeight: 20 },
});

const styles = StyleSheet.create({
  pendingBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 12,
    padding: 11,
    marginTop: 16,
  },
  pendingText: { fontFamily: "Manrope_400Regular", fontSize: 12.5, color: "#92400e", lineHeight: 18 },
  pendingAction: {
    fontSize: 13,
    color: "#b45309",
    fontFamily: "Manrope_600SemiBold",
    marginTop: 6,
  },
  /** Announces what the two buttons below are for, before either is read. */
  groupLabel: {
    fontSize: 11,
    letterSpacing: 0.7,
    textTransform: "uppercase",
    color: "#94a3b8",
    fontFamily: "Manrope_700Bold",
    marginTop: 20,
    marginBottom: 10,
  },
  loading: {
    paddingVertical: 16,
    alignItems: "flex-start",
  },
  muted: {
    fontFamily: "Manrope_400Regular",
    fontSize: 15,
    color: "#6b7280",
    marginBottom: 12,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
  },
  switchRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
  },
  placesBlock: { paddingTop: 8, paddingBottom: 2 },
  rowLabel: {
    fontFamily: "Manrope_400Regular",
    fontSize: 15,
    color: "#374151",
    flexShrink: 1,
    paddingRight: 12,
  },
  rowValue: {
    fontSize: 15,
    color: "#111827",
    fontFamily: "Manrope_500Medium",
    flexShrink: 1,
    textAlign: "right",
  },
  disabledNote: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#b45309",
    marginTop: 4,
    marginBottom: 4,
  },
  primaryBtn: {
    backgroundColor: "#2563eb",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  primaryBtnText: {
    color: "#ffffff",
    fontSize: 16,
    fontFamily: "Manrope_600SemiBold",
  },
  dangerZone: {
    marginTop: 22,
    borderWidth: 1,
    borderColor: "#fecaca",
    backgroundColor: "#fef2f2",
    borderRadius: 14,
    padding: 12,
  },
  dangerTitle: {
    fontSize: 11,
    letterSpacing: 0.7,
    textTransform: "uppercase",
    color: "#b91c1c",
    fontFamily: "Manrope_700Bold",
  },
  dangerBtn: {
    borderWidth: 1,
    borderColor: "#fca5a5",
    backgroundColor: "#fff",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 10,
  },
  dangerBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 15,
    color: "#b91c1c",
  },
  dangerHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: "#7f1d1d",
    lineHeight: 17,
    marginTop: 6,
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 10,
  },
  secondaryBtnText: {
    color: "#2563eb",
    fontSize: 15,
    fontFamily: "Manrope_600SemiBold",
  },
  btnRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  dangerText: {
    color: "#dc2626",
  },
  error: {
    fontFamily: "Manrope_400Regular",
    color: "#dc2626",
    fontSize: 14,
    marginTop: 8,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "center",
    padding: 24,
  },
  modal: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: "Manrope_700Bold",
    color: "#111827",
    marginBottom: 16,
  },
  modalLabel: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#6b7280",
    marginBottom: 6,
    marginTop: 8,
    textTransform: "uppercase",
  },
  input: {
    fontFamily: "Manrope_400Regular",
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: "#111827",
  },
  hint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: "#6b7280",
    marginTop: 12,
  },
  modalBtns: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: 20,
    gap: 12,
  },
  modalCancel: {
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  modalCancelText: {
    color: "#6b7280",
    fontSize: 16,
    fontFamily: "Manrope_600SemiBold",
  },
  modalOk: {
    backgroundColor: "#2563eb",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  modalOkDisabled: {
    backgroundColor: "#93c5fd",
  },
  modalOkText: {
    color: "#ffffff",
    fontSize: 16,
    fontFamily: "Manrope_600SemiBold",
  },
});
