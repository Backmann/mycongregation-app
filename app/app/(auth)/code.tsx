import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { authApi, extractErrorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { KeyboardScroll } from '../../components/KeyboardScroll';
import { LanguagePills } from '../../components/LanguagePills';
import { thisPlace } from '../../lib/this-place';
import {
  SITE,
  appCodeLink,
  bareCode,
  codeFromAddress,
  timeLeft,
  tidyCode,
} from '../../lib/sign-in-code';

/** The Android app, as Chrome is told to look for it. */
const ANDROID_PACKAGE = 'com.backmann.mycongregation';

/**
 * «Вход по коду» (3 December 2026) — the page a phone's camera opens from the
 * QR, and the screen «Войти по коду» leads to on any device.
 *
 * The code is CHECKED first and SPENT only where the person chooses. On an
 * Android browser the choice is the app or the browser; on an iPhone in
 * Safari it is the icon on the home screen or Safari — the icon keeps its
 * own sign-in, so a code spent in Safari would leave the icon signed out and
 * the person asking for a second code.
 */
export default function CodeScreen() {
  const { t } = useTranslation();
  const { user, adoptSession } = useAuth();
  const params = useLocalSearchParams<{ c?: string; noapp?: string }>();
  const place = thisPlace();
  const web = Platform.OS === 'web';
  const androidBrowser = web && place.platform === 'android' && place.kind === 'browser';
  const iphoneSafari = web && place.platform === 'ios' && place.kind === 'browser';

  const [code, setCode] = useState('');
  const [checked, setChecked] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [showHow, setShowHow] = useState(false);
  // Chrome came back here from the app link: the app is not on this phone.
  const noApp = params.noapp === '1';

  // The code from the address: `#K7QM-3XPD` from the QR, `?c=` from the app
  // link. Taken once, and wiped from the address bar so it is not left in the
  // browser's history.
  const took = useRef(false);
  useEffect(() => {
    if (took.current) return;
    took.current = true;
    const hash = web && typeof window !== 'undefined' ? window.location.hash : '';
    const found = codeFromAddress(hash, params.c);
    if (found) {
      setCode(tidyCode(found));
      void check(found);
    }
    if (web && hash && typeof window !== 'undefined') {
      // After the router has written its own address, or it puts the code
      // back (seen on the stand, 3 December 2026).
      const wipe = () => {
        try {
          if (window.location.hash) {
            window.history.replaceState(
              window.history.state,
              '',
              window.location.pathname + window.location.search,
            );
          }
        } catch {
          // Some embedded browsers refuse; the code dies in ten minutes anyway.
        }
      };
      setTimeout(wipe, 0);
      setTimeout(wipe, 800);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!checked) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [checked]);
  const left = checked ? new Date(checked.expiresAt).getTime() - now : 0;

  const say = (e: unknown) => {
    const status = (e as { response?: { status?: number } })?.response?.status;
    const reason = (e as { response?: { data?: { code?: string } } })?.response?.data?.code;
    if (status === 429 || reason === 'SIGN_IN_CODE_WAIT') return t('signInCode.wait');
    if (reason === 'SIGN_IN_CODE_INVALID') return t('signInCode.invalid');
    if (reason === 'SIGN_IN_CODE_OLD') return t('signInCode.old');
    return extractErrorMessage(e);
  };

  async function check(raw: string) {
    const bare = bareCode(raw);
    if (bare.length !== 8) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await authApi.checkSignInCode(bare);
      setChecked({ code: bare, expiresAt: ok.expiresAt });
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  }

  const spendHere = async () => {
    if (!checked) return;
    setBusy(true);
    setError(null);
    try {
      const s = await authApi.redeemSignInCode(checked.code);
      await adoptSession(s.accessToken, s.refreshToken, s.user, {
        firstSignIn: s.firstSignIn,
      });
      router.replace('/(app)/home' as never);
    } catch (e) {
      setError(say(e));
      setChecked(null);
    } finally {
      setBusy(false);
    }
  };

  /**
   * To the installed app. Chrome's own form of the link: with the app there it
   * opens it on this code; without it Chrome comes back to this page, marked,
   * and the code is still unspent.
   */
  const openInApp = () => {
    if (!checked) return;
    const back = `${SITE}/code?noapp=1#${tidyCode(checked.code)}`;
    const link =
      `intent://code?c=${checked.code}#Intent;scheme=mycongregation;` +
      `package=${ANDROID_PACKAGE};` +
      `S.browser_fallback_url=${encodeURIComponent(back)};end`;
    if (typeof window !== 'undefined') window.location.href = link;
    else void Linking.openURL(appCodeLink(checked.code));
  };

  const typed = bareCode(code);

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardScroll contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <LanguagePills />
          <Text style={styles.title}>{t('signInCode.enterTitle')}</Text>

          {!checked ? (
            <>
              <Text style={styles.intro}>{t('signInCode.enterIntro')}</Text>
              <Cells
                value={code}
                busy={busy}
                onChange={(v) => {
                  const next = tidyCode(v);
                  setCode(next);
                  setError(null);
                  if (bareCode(next).length === 8 && bareCode(next) !== typed) void check(next);
                }}
              />
              {busy ? <ActivityIndicator style={{ marginTop: 14 }} color="#0e7490" /> : null}
              {error ? <Problem text={error} /> : null}
              <Pressable
                style={[styles.button, (typed.length !== 8 || busy) && styles.buttonDisabled]}
                disabled={typed.length !== 8 || busy}
                onPress={() => void check(code)}
              >
                <Text style={styles.buttonText}>{t('signInCode.next')}</Text>
              </Pressable>
              <Text style={styles.hint}>{t('signInCode.whereFrom')}</Text>
            </>
          ) : (
            <>
              <View style={styles.okRow}>
                <Ionicons name="checkmark-circle" size={20} color="#15803d" />
                <Text style={styles.okText}>{t('signInCode.fits')}</Text>
              </View>
              {user ? (
                <Text style={styles.hint}>
                  {t('signInCode.replaces', { name: user.loginName ?? user.email ?? '' })}
                </Text>
              ) : null}

              {androidBrowser ? (
                <>
                  <Text style={styles.question}>{t('signInCode.whereUse')}</Text>
                  {noApp ? <Text style={styles.note}>{t('signInCode.noApp')}</Text> : null}
                  {!noApp ? (
                    <Choice
                      icon="phone-portrait-outline"
                      title={t('signInCode.inApp')}
                      hint={t('signInCode.inAppHint')}
                      onPress={openInApp}
                      primary
                    />
                  ) : null}
                  <Choice
                    icon="download-outline"
                    title={t('signInCode.install')}
                    hint={t('signInCode.installHint', { code: tidyCode(checked.code) })}
                    onPress={() => {
                      if (typeof window !== 'undefined') window.location.href = `${SITE}/app/`;
                    }}
                    primary={noApp}
                  />
                  <Choice
                    icon="globe-outline"
                    title={t('signInCode.inBrowser')}
                    hint={t('signInCode.inBrowserHint')}
                    onPress={() => void spendHere()}
                    busy={busy}
                  />
                </>
              ) : iphoneSafari ? (
                <>
                  <Text style={styles.question}>{t('signInCode.iconTitle')}</Text>
                  <Text style={styles.intro}>{t('signInCode.iconWhy')}</Text>
                  <Choice
                    icon="apps-outline"
                    title={t('signInCode.iconHow')}
                    hint={t('signInCode.iconHowHint')}
                    onPress={() => setShowHow((v) => !v)}
                    primary
                  />
                  {showHow ? (
                    <View style={styles.howBox}>
                      {(['1', '2', '3', '4'] as const).map((n) => (
                        <Text key={n} style={styles.howLine}>
                          {n}. {t(`signInCode.iconStep${n}`)}
                        </Text>
                      ))}
                      <Text style={styles.howCode} selectable>
                        {tidyCode(checked.code)}
                      </Text>
                    </View>
                  ) : null}
                  <Choice
                    icon="compass-outline"
                    title={t('signInCode.inSafari')}
                    hint={t('signInCode.inSafariHint')}
                    onPress={() => void spendHere()}
                    busy={busy}
                  />
                </>
              ) : (
                <Pressable
                  style={[styles.button, busy && styles.buttonDisabled]}
                  disabled={busy}
                  onPress={() => void spendHere()}
                >
                  {busy ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.buttonText}>{t('signInCode.signIn')}</Text>
                  )}
                </Pressable>
              )}

              {left > 0 ? (
                <Text style={styles.timer}>
                  {t('signInCode.stillValid', { time: timeLeft(left) })}
                </Text>
              ) : (
                <Text style={styles.timer}>{t('signInCode.old')}</Text>
              )}
              {error ? <Problem text={error} /> : null}
              <Pressable
                onPress={() => {
                  setChecked(null);
                  setCode('');
                }}
                hitSlop={6}
              >
                <Text style={styles.back}>{t('signInCode.otherCode')}</Text>
              </Pressable>
            </>
          )}

          <Pressable onPress={() => router.replace('/(auth)/login' as never)} hitSlop={6}>
            <Text style={styles.back}>{t('signInCode.withPassword')}</Text>
          </Pressable>
        </View>
      </KeyboardScroll>
    </SafeAreaView>
  );
}

/**
 * Eight boxes, a dash between the halves. One field lies over them, so
 * pasting the whole code — with or without the dash — fills all eight.
 */
function Cells({
  value,
  busy,
  onChange,
}: {
  value: string;
  busy: boolean;
  onChange: (v: string) => void;
}) {
  const { t } = useTranslation();
  const bare = bareCode(value);
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.cellsWrap}>
      <View style={styles.cells} pointerEvents="none">
        {Array.from({ length: 8 }, (_, i) => (
          <View key={i} style={styles.cellGroup}>
            {i === 4 ? <Text style={styles.dash}>–</Text> : null}
            <View
              style={[
                styles.cell,
                focused && i === Math.min(bare.length, 7) && styles.cellActive,
              ]}
            >
              <Text style={styles.cellText}>{bare[i] ?? ''}</Text>
            </View>
          </View>
        ))}
      </View>
      <TextInput
        style={styles.cellsInput}
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="one-time-code"
        autoFocus={Platform.OS === 'web'}
        maxLength={12}
        caretHidden
        editable={!busy}
        accessibilityLabel={t('signInCode.enterTitle')}
      />
    </View>
  );
}

function Choice({
  icon,
  title,
  hint,
  onPress,
  primary,
  busy,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  hint: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.choice,
        primary && styles.choicePrimary,
        pressed && { opacity: 0.75 },
      ]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
    >
      <Ionicons name={icon} size={22} color={primary ? '#fff' : '#0e7490'} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.choiceTitle, primary && { color: '#fff' }]}>{title}</Text>
        <Text style={[styles.choiceHint, primary && { color: '#cffafe' }]}>{hint}</Text>
      </View>
      {busy ? <ActivityIndicator color={primary ? '#fff' : '#0e7490'} /> : null}
    </Pressable>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <View style={styles.errorBox}>
      <Ionicons name="alert-circle" size={16} color="#b91c1c" />
      <Text style={styles.errorText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#eef2f6' },
  container: { padding: 20, paddingBottom: 48, width: '100%', maxWidth: 520, alignSelf: 'center' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  title: { fontSize: 20, fontFamily: 'Manrope_700Bold', color: '#0f172a', marginBottom: 6 },
  intro: { fontFamily: 'Manrope_400Regular', fontSize: 14, color: '#64748b', lineHeight: 20, marginBottom: 12 },
  question: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#0f172a', marginTop: 14, marginBottom: 4 },
  note: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 13,
    lineHeight: 18,
    color: '#92400e',
    backgroundColor: '#fffbeb',
    borderRadius: 10,
    padding: 10,
    marginTop: 6,
  },
  cellsWrap: { marginTop: 8, position: 'relative' },
  cells: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  cellGroup: { flexDirection: 'row', alignItems: 'center' },
  cell: {
    width: 34,
    height: 46,
    marginHorizontal: 2,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellActive: { borderColor: '#0e7490', backgroundColor: '#ecfeff' },
  cellText: { fontSize: 22, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  dash: { fontSize: 20, color: '#94a3b8', marginHorizontal: 2, fontFamily: 'Manrope_400Regular' },
  cellsInput: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0.01,
    color: 'transparent',
    fontSize: 16,
    fontFamily: 'Manrope_400Regular',
  },
  okRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  okText: { fontSize: 15, fontFamily: 'Manrope_700Bold', color: '#15803d' },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
    marginTop: 10,
  },
  choicePrimary: { backgroundColor: '#15788f', borderColor: '#15788f' },
  choiceTitle: { fontSize: 15, fontFamily: 'Manrope_700Bold', color: '#0f172a' },
  choiceHint: { fontSize: 12.5, lineHeight: 17, fontFamily: 'Manrope_400Regular', color: '#64748b', marginTop: 2 },
  howBox: {
    marginTop: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#f0f9ff',
    borderWidth: 1,
    borderColor: '#bae6fd',
    gap: 6,
  },
  howLine: { fontFamily: 'Manrope_400Regular', fontSize: 13.5, lineHeight: 19, color: '#0c4a6e' },
  howCode: {
    marginTop: 6,
    textAlign: 'center',
    fontSize: 24,
    letterSpacing: 3,
    fontFamily: 'Manrope_700Bold',
    color: '#0c4a6e',
  },
  timer: {
    textAlign: 'center',
    fontSize: 13,
    color: '#0e7490',
    fontFamily: 'Manrope_600SemiBold',
    marginTop: 14,
  },
  hint: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#94a3b8', marginTop: 10, lineHeight: 17 },
  button: {
    backgroundColor: '#15788f',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontFamily: 'Manrope_700Bold' },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 10,
    padding: 10,
    marginTop: 14,
  },
  errorText: { fontFamily: 'Manrope_400Regular', flex: 1, fontSize: 13, color: '#b91c1c', lineHeight: 18 },
  back: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 13,
    color: '#0369a1',
    textAlign: 'center',
    marginTop: 16,
  },
});
