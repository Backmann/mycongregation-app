import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi, extractErrorMessage } from '../../../lib/api';
import type { SignInCodeMade } from '../../../lib/api';
import { QrCode } from '../../../components/QrCode';
import { goBack } from '../../../components/NavHistory';
import { placeLabel } from '../../../lib/this-place';
import { codePageLink, timeLeft } from '../../../lib/sign-in-code';
import { READING_WIDTH } from '../../../lib/screen-width';

type Target = 'phone' | 'computer';

/**
 * «Войти на другом устройстве» (3 December 2026).
 *
 * Asks first where the person is going — on a phone one points the camera, at
 * a computer one types — then shows the code for ten minutes and watches it:
 * the moment the other device is in, this screen says so and names it, with
 * «Выйти там» right beside it for the case when it was not him.
 *
 * Leaving the screen while the code still waits calls it off: a code nobody
 * is looking at is only a code somebody else might read.
 */
export default function OtherDeviceScreen() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<Target | null>(null);
  const [made, setMade] = useState<SignInCodeMade | null>(null);
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [ended, setEnded] = useState(false);
  const [ending, setEnding] = useState(false);

  const make = async (to: Target) => {
    setTarget(to);
    setMaking(true);
    setError(null);
    setEnded(false);
    try {
      setMade(await authApi.makeSignInCode());
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setMaking(false);
    }
  };

  const status = useQuery({
    queryKey: ['sign-in-code', made?.id],
    queryFn: () => authApi.signInCodeStatus(made!.id),
    enabled: !!made,
    // Every two seconds while it waits — the other device is in a moment
    // after the code is typed, and that is when the person looks here.
    refetchInterval: (q) =>
      q.state.data && q.state.data.state !== 'waiting' ? false : 2000,
    retry: false,
  });
  const state = status.data?.state ?? (made ? 'waiting' : null);
  const left = made ? new Date(made.expiresAt).getTime() - now : 0;
  const waiting = state === 'waiting' && left > 0;

  // The countdown.
  useEffect(() => {
    if (!made || state !== 'waiting') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [made, state]);

  // A new sign-in shows in «Где вы вошли» without pulling.
  useEffect(() => {
    if (state === 'used') {
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    }
  }, [state, queryClient]);

  // Leaving while the code still waits calls it off.
  const live = useRef<string | null>(null);
  live.current = waiting && made ? made.id : null;
  useEffect(
    () => () => {
      if (live.current) void authApi.cancelSignInCode(live.current).catch(() => undefined);
    },
    [],
  );

  const cancel = async () => {
    if (made) await authApi.cancelSignInCode(made.id).catch(() => undefined);
    setMade(null);
    setTarget(null);
  };

  const endThere = async () => {
    const id = status.data?.sessionId;
    if (!id) return;
    setEnding(true);
    try {
      await authApi.signOutPlace(id);
      setEnded(true);
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    } catch (e) {
      // Already ended (from «Где вы вошли», or a new password): done.
      if ((e as { response?: { status?: number } })?.response?.status === 404) {
        setEnded(true);
      } else {
        setError(extractErrorMessage(e));
      }
    } finally {
      setEnding(false);
    }
  };

  // ---------------------------------------------------------------- used ---
  if (made && state === 'used' && status.data) {
    const d = status.data;
    const at = d.usedAt
      ? new Date(d.usedAt).toLocaleTimeString(i18n.language, {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      : '';
    return (
      <ScrollView style={styles.page} contentContainerStyle={styles.body}>
        <View style={styles.card}>
          <View style={styles.doneMark}>
            <Ionicons name="checkmark" size={30} color="#fff" />
          </View>
          <Text style={styles.doneTitle}>
            {ended ? t('signInCode.endedTitle') : t('signInCode.doneTitle')}
          </Text>
          <Text style={styles.doneWhere}>
            {placeLabel(t, d.usedPlatform, d.usedKind)}
          </Text>
          {at ? (
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              {t('signInCode.doneAt', { time: at })}
            </Text>
          ) : null}
          {ended ? (
            <Text style={[styles.lead, { marginTop: 14 }]}>
              {t('signInCode.endedHint')}
            </Text>
          ) : (
            <>
              <Text style={[styles.lead, { marginTop: 14 }]}>
                {t('signInCode.notYou')}
              </Text>
              {d.sessionId ? (
                <Pressable
                  style={({ pressed }) => [styles.dangerBtn, pressed && { opacity: 0.7 }]}
                  onPress={() => void endThere()}
                  disabled={ending}
                  accessibilityRole="button"
                >
                  {ending ? (
                    <ActivityIndicator color="#b91c1c" />
                  ) : (
                    <Text style={styles.dangerText}>{t('places.signOutThere')}</Text>
                  )}
                </Pressable>
              ) : null}
            </>
          )}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable
            style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.8 }]}
            onPress={() => goBack('/profile')}
            accessibilityRole="button"
          >
            <Text style={styles.primaryText}>{t('signInCode.ok')}</Text>
          </Pressable>
        </View>
      </ScrollView>
    );
  }

  // ---------------------------------------------------------- code shown ---
  if (made && target) {
    const over = !waiting;
    return (
      <ScrollView style={styles.page} contentContainerStyle={styles.body}>
        <View style={styles.card}>
          {over ? (
            <>
              <Text style={styles.title}>
                {state === 'cancelled'
                  ? t('signInCode.cancelledTitle')
                  : t('signInCode.expiredTitle')}
              </Text>
              <Text style={styles.lead}>{t('signInCode.expiredHint')}</Text>
              <Pressable
                style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.8 }]}
                onPress={() => void make(target)}
                accessibilityRole="button"
              >
                <Text style={styles.primaryText}>{t('signInCode.again')}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.title}>{t('signInCode.codeTitle')}</Text>
              {target === 'phone' ? (
                <View style={styles.qrWrap}>
                  <QrCode value={codePageLink(made.code)} size={220} />
                </View>
              ) : null}
              <Text
                style={[styles.code, target === 'computer' && styles.codeBig]}
                selectable
                accessibilityLabel={made.code.split('').join(' ')}
              >
                {made.code}
              </Text>
              <Text style={styles.timer}>
                {t('signInCode.validFor', { time: timeLeft(left) })}
              </Text>
              <Text style={styles.lead}>
                {target === 'phone'
                  ? t('signInCode.howPhone')
                  : t('signInCode.howComputer')}
              </Text>
              <View style={styles.waitRow}>
                <ActivityIndicator size="small" color="#0e7490" />
                <Text style={styles.muted}>{t('signInCode.waiting')}</Text>
              </View>
              <Pressable
                onPress={() => void cancel()}
                hitSlop={8}
                accessibilityRole="button"
              >
                <Text style={styles.link}>{t('signInCode.cancel')}</Text>
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>
    );
  }

  // --------------------------------------------------------------- where ---
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.body}>
      <View style={styles.card}>
        <Text style={styles.title}>{t('signInCode.whereTitle')}</Text>
        {(
          [
            ['phone', 'phone-portrait-outline'],
            ['computer', 'desktop-outline'],
          ] as const
        ).map(([to, icon]) => (
          <Pressable
            key={to}
            style={({ pressed }) => [styles.choice, pressed && { opacity: 0.75 }]}
            onPress={() => void make(to)}
            disabled={making}
            accessibilityRole="button"
          >
            <View style={styles.choiceIcon}>
              <Ionicons name={icon} size={22} color="#0e7490" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.choiceTitle}>{t(`signInCode.to.${to}`)}</Text>
              <Text style={styles.muted}>{t(`signInCode.to.${to}Hint`)}</Text>
            </View>
            {making && target === to ? (
              <ActivityIndicator size="small" color="#0e7490" />
            ) : (
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            )}
          </Pressable>
        ))}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Text style={[styles.muted, { marginTop: 14 }]}>{t('signInCode.whereHint')}</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f1f5f9' },
  body: {
    padding: 16,
    paddingBottom: 40,
    width: '100%',
    maxWidth: READING_WIDTH,
    alignSelf: 'center',
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 20,
    alignItems: 'stretch',
  },
  title: {
    fontSize: 19,
    fontFamily: 'Manrope_700Bold',
    color: '#0f172a',
    marginBottom: 12,
  },
  lead: {
    fontSize: 14,
    lineHeight: 20,
    color: '#334155',
    fontFamily: 'Manrope_400Regular',
  },
  muted: {
    fontSize: 13,
    lineHeight: 18,
    color: '#64748b',
    fontFamily: 'Manrope_400Regular',
  },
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
  choiceIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#ecfeff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceTitle: {
    fontSize: 15,
    fontFamily: 'Manrope_700Bold',
    color: '#0f172a',
    marginBottom: 2,
  },
  qrWrap: { alignItems: 'center', marginVertical: 8 },
  code: {
    textAlign: 'center',
    fontSize: 30,
    letterSpacing: 4,
    color: '#0f172a',
    fontFamily: 'Manrope_700Bold',
    fontVariant: ['tabular-nums'],
    marginTop: 8,
  },
  codeBig: { fontSize: 40, letterSpacing: 6, marginVertical: 12 },
  timer: {
    textAlign: 'center',
    fontSize: 13,
    color: '#0e7490',
    fontFamily: 'Manrope_600SemiBold',
    marginTop: 4,
    marginBottom: 14,
  },
  waitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 16,
  },
  link: {
    marginTop: 16,
    fontSize: 14,
    color: '#b91c1c',
    fontFamily: 'Manrope_600SemiBold',
    textAlign: 'center',
  },
  doneMark: {
    alignSelf: 'center',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#15803d',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  doneTitle: {
    textAlign: 'center',
    fontSize: 20,
    fontFamily: 'Manrope_700Bold',
    color: '#0f172a',
  },
  doneWhere: {
    textAlign: 'center',
    fontSize: 16,
    fontFamily: 'Manrope_600SemiBold',
    color: '#0e7490',
    marginTop: 6,
  },
  primaryBtn: {
    marginTop: 18,
    backgroundColor: '#15788f',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryText: { color: '#fff', fontSize: 15, fontFamily: 'Manrope_700Bold' },
  dangerBtn: {
    marginTop: 12,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#fecaca',
    backgroundColor: '#fef2f2',
  },
  dangerText: { color: '#b91c1c', fontSize: 15, fontFamily: 'Manrope_700Bold' },
  error: {
    marginTop: 12,
    fontSize: 13,
    color: '#b91c1c',
    fontFamily: 'Manrope_400Regular',
  },
});
