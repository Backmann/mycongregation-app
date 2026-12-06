import { KeyboardScroll } from '../../components/KeyboardScroll';
import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { returnPath } from '../../lib/return-path';
import { useAuth } from '../../lib/auth';
import { extractErrorMessage } from '../../lib/api';
import { LanguagePills } from '../../components/LanguagePills';
import { useTranslation } from 'react-i18next';
import BrandLockup from '../../components/BrandLockup';
import { runtimePath } from '../../lib/route-path';

export default function LoginScreen() {
  const { t } = useTranslation();
  const { signIn } = useAuth();
  // Opened from a page of the app by its address: go back there (lib/return-path.ts).
  const { next } = useLocalSearchParams<{ next?: string }>();
  // A login name or an address — one field, because a person should not have
  // to know which kind of thing they hold before they can type it.
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = login.trim() !== '' && password !== '' && !submitting;

  const handleSubmit = async () => {
    if (login.trim() === '' || password === '') return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn(login.trim(), password);
      router.replace(runtimePath(returnPath(next) ?? '/(app)/home'));
    } catch (e) {
      // 401 is «no» and nothing more — deliberately, so this page cannot be
      // used to find out whose address exists. But «Invalid credentials» is a
      // sentence written for a developer, in English, and it was landing on a
      // German screen. The status is ours to read; the words are ours to write.
      const status = (e as { response?: { status?: number } })?.response?.status;
      const code = (e as { response?: { data?: { code?: string } } })?.response
        ?.data?.code;
      setError(
        // The one refusal that says something specific, because it is the one
        // the reader can act on: a family mailbox cannot say which of them is
        // signing in. Without this they read «wrong password» and change a
        // password that was never wrong.
        code === 'LOGIN_SHARED_EMAIL'
          ? t('auth.sharedEmail')
          : // Too many tries, ours or somebody else's. It says to WAIT, which
            // is the only useful thing here — the reader who reads «wrong
            // password» instead starts changing a password that was right.
            status === 429
            ? t('auth.tooMany')
            : status === 401
              ? t('auth.wrongEmailOrPassword')
              : extractErrorMessage(e),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      // 'padding' on BOTH platforms, not iOS only.
      //
      // Read out of KeyboardAvoidingView's own source: the shift it applies is
      // computed the same way everywhere — it listens for the keyboard and
      // works out the overlap itself; the one platform-specific branch inside
      // concerns iOS. Leaving Android without a behavior therefore disabled it
      // for no reason. That was a habit from when Android's window resized
      // itself around the keyboard; this app runs edge-to-edge, where it does
      // not — which is why the e-mail field was comfortable and the password
      // below it sat under the keyboard.
      // iOS only (2 November 2026): on Android the form below is a
      // KeyboardScroll and makes its own room; both at once lift it twice.
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <KeyboardScroll
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.card}>
          <LanguagePills />

          <View style={styles.brand}>
            <BrandLockup mark={58} word={26} layout="stacked" />
            <Text style={styles.subtitle}>{t('auth.subtitle')}</Text>
          </View>

          <Pressable
            onPress={() => router.push('/(auth)/invite')}
            style={styles.inviteCard}
          >
            <Ionicons name="mail-open-outline" size={20} color="#0e7490" />
            <View style={{ flex: 1 }}>
              <Text style={styles.inviteCardTitle}>
                {t('auth.invite.entryTitle')}
              </Text>
              <Text style={styles.inviteCardHint}>
                {t('auth.invite.entryHint')}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
          </Pressable>

          {/* Signed in on another phone or computer: a code from there, no
              password here (3 December 2026). */}
          <Pressable
            onPress={() => router.push('/(auth)/code')}
            style={[styles.inviteCard, styles.codeCard]}
            accessibilityRole="button"
          >
            <Ionicons name="qr-code-outline" size={20} color="#0e7490" />
            <View style={{ flex: 1 }}>
              <Text style={styles.inviteCardTitle}>
                {t('signInCode.entryTitle')}
              </Text>
              <Text style={styles.inviteCardHint}>
                {t('signInCode.entryHint')}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
          </Pressable>

          <Text style={styles.label}>{t('auth.loginOrEmail')}</Text>
          <View style={styles.inputWrap}>
            <Ionicons
              name="person-outline"
              size={18}
              color="#94a3b8"
              style={styles.inputIcon}
            />
            <TextInput
              style={styles.input}
              value={login}
              onChangeText={setLogin}
              autoCapitalize="none"
              autoCorrect={false}
              // Not autoComplete="email" and not the e-mail keyboard any more:
              // the field takes a login name too, and a keyboard built around
              // the @ key is a small lie about what belongs here.
              autoComplete="username"
              placeholder={t('auth.loginPlaceholder')}
              placeholderTextColor="#cbd5e1"
              editable={!submitting}
            />
          </View>

          <Text style={styles.label}>{t('auth.password')}</Text>
          <View style={styles.inputWrap}>
            <Ionicons
              name="lock-closed-outline"
              size={18}
              color="#94a3b8"
              style={styles.inputIcon}
            />
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="password"
              placeholder="••••••••"
              placeholderTextColor="#cbd5e1"
              editable={!submitting}
              onSubmitEditing={handleSubmit}
            />
            <Pressable
              onPress={() => setShowPassword((v) => !v)}
              hitSlop={8}
              style={styles.eyeBtn}
              accessibilityLabel={
                showPassword ? t('auth.hidePassword') : t('auth.showPassword')
              }
            >
              <Ionicons
                name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                size={18}
                color="#94a3b8"
              />
            </Pressable>
          </View>

          {error && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={16} color="#b91c1c" />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <Pressable
            style={[styles.button, !canSubmit && styles.buttonDisabled]}
            onPress={handleSubmit}
            disabled={!canSubmit}
          >
            {submitting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.buttonText}>{t('auth.signIn')}</Text>
            )}
          </Pressable>

          <View style={styles.footer}>
            <View style={styles.hintRow}>
              <Ionicons
                name="information-circle-outline"
                size={16}
                color="#94a3b8"
                style={styles.hintIcon}
              />
              <Text style={styles.hintText}>{t('auth.noAccountHint')}</Text>
            </View>
            <Pressable
              onPress={() => router.push('/(auth)/forgot-password')}
              hitSlop={6}
            >
              <Text
                style={[
                  styles.forgotText,
                  { color: '#0369a1', fontFamily: 'Manrope_600SemiBold',},
                ]}
              >
                {t('auth.forgotPassword')}
              </Text>
            </Pressable>
          </View>

          <Pressable
            onPress={() => router.push('/legal')}
            hitSlop={6}
            style={styles.legalLinkWrap}
          >
            <Text style={styles.legalLink}>{t('legal.linkShort')}</Text>
          </Pressable>
        </View>
      </KeyboardScroll>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  inviteCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ecfeff',
    borderWidth: 1,
    borderColor: '#a5f3fc',
    borderRadius: 12,
    padding: 14,
    marginBottom: 18,
  },
  codeCard: { marginTop: -8, backgroundColor: '#f8fafc', borderColor: '#e2e8f0' },
  inviteCardTitle: {
    fontSize: 15,
    fontFamily: 'Manrope_700Bold',
    color: '#0e7490',
    marginBottom: 2,
  },
  inviteCardHint: { fontFamily: 'Manrope_400Regular', fontSize: 12.5, color: '#0891b2', lineHeight: 17 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 28,
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  brand: {
    alignItems: 'center',
    marginBottom: 26,
  },
  logoBadge: {
    width: 60,
    height: 60,
    borderRadius: 18,
    backgroundColor: '#e0f2fe',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 26,
    fontFamily: 'Manrope_700Bold',
    color: '#0f172a',
  },
  subtitle: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 15,
    color: '#64748b',
    marginTop: 4,
  },
  label: {
    fontSize: 13,
    fontFamily: 'Manrope_500Medium',
    color: '#475569',
    marginBottom: 6,
    marginTop: 14,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    backgroundColor: '#f8fafc',
    paddingHorizontal: 12,
  },
  inputIcon: {
    marginRight: 8,
  },
  input: {
    fontFamily: 'Manrope_400Regular',
    flex: 1,
    paddingVertical: 12,
    fontSize: 16,
    color: '#0f172a',
  },
  eyeBtn: {
    padding: 4,
    marginLeft: 4,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fef2f2',
    borderColor: '#fecaca',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 16,
  },
  errorText: {
    fontFamily: 'Manrope_400Regular',
    flex: 1,
    color: '#b91c1c',
    fontSize: 14,
  },
  button: {
    backgroundColor: '#0ea5e9',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 20,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontFamily: 'Manrope_600SemiBold',
  },
  footer: {
    marginTop: 22,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    paddingTop: 16,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  hintIcon: {
    marginRight: 8,
    marginTop: 1,
  },
  hintText: {
    fontFamily: 'Manrope_400Regular',
    flex: 1,
    color: '#64748b',
    fontSize: 13,
    lineHeight: 18,
  },
  forgotText: {
    fontFamily: 'Manrope_400Regular',
    color: '#64748b',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 12,
  },
  legalLinkWrap: {
    marginTop: 16,
    alignItems: 'center',
  },
  legalLink: {
    fontFamily: 'Manrope_400Regular',
    fontSize: 13,
    color: '#64748b',
    textDecorationLine: 'underline',
  },
});
