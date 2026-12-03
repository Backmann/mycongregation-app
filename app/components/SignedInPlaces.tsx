import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { SignedInPlace } from '../lib/api';
import { placeLabel } from '../lib/this-place';

/**
 * «Где вы вошли» — one line per place, in words a person would use.
 *
 * Shown to the person in «Профиль» and to whoever helps them in the card.
 * Both read the same list, so «у меня не открывается» can be answered by
 * looking: signed in in the browser, never from the icon.
 */
export function SignedInPlaces({
  places,
  emptyText,
  onSignOut,
  signingOut,
}: {
  places: SignedInPlace[];
  /** What to say when the account is signed in nowhere. */
  emptyText: string;
  /**
   * «Выйти там» beside every place but this one (3 December 2026). Only the
   * person's own list offers it: the card an elder sees only shows.
   */
  onSignOut?: (place: SignedInPlace) => void;
  /** The place being signed out right now. */
  signingOut?: string | null;
}) {
  const { t, i18n } = useTranslation();

  if (places.length === 0) {
    return <Text style={styles.empty}>{emptyText}</Text>;
  }

  const when = (iso: string): string => {
    const d = new Date(iso);
    const startOf = (x: Date) =>
      new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((startOf(new Date()) - startOf(d)) / 86400000);
    if (days <= 0) return t('places.today');
    if (days === 1) return t('places.yesterday');
    return d.toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'long',
    });
  };

  return (
    <View>
      {places.map((p, i) => (
        <View key={p.id ?? i} style={[styles.row, i > 0 && styles.rowDivider]}>
          <Ionicons
            name={
              p.kind === 'app'
                ? 'phone-portrait-outline'
                : p.kind === 'homescreen'
                  ? 'apps-outline'
                  : 'globe-outline'
            }
            size={18}
            color={p.current ? '#0e7490' : '#64748b'}
          />
          <View style={styles.col}>
            <Text style={styles.label}>
              {placeLabel(t, p.platform, p.kind)}
            </Text>
            <Text style={[styles.sub, p.current && styles.subHere]}>
              {p.current
                ? t('places.here')
                : t('places.lastActive', { when: when(p.lastActiveAt) })}
            </Text>
          </View>
          {onSignOut && !p.current && p.id ? (
            signingOut === p.id ? (
              <ActivityIndicator size="small" color="#b91c1c" />
            ) : (
              <Pressable
                onPress={() => onSignOut(p)}
                hitSlop={8}
                accessibilityRole="button"
                style={({ pressed }) => [styles.out, pressed && { opacity: 0.6 }]}
              >
                <Text style={styles.outText}>{t('places.signOutThere')}</Text>
              </Pressable>
            )
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  rowDivider: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  col: { flex: 1 },
  label: {
    fontSize: 15,
    color: '#0f172a',
    fontFamily: 'Manrope_600SemiBold',
  },
  sub: { fontFamily: 'Manrope_400Regular', marginTop: 1, fontSize: 13, color: '#64748b' },
  subHere: { color: '#0e7490' },
  out: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fecaca',
    backgroundColor: '#fff',
  },
  outText: { fontSize: 13, color: '#b91c1c', fontFamily: 'Manrope_600SemiBold' },
  empty: { fontFamily: 'Manrope_400Regular', fontSize: 14, lineHeight: 20, color: '#64748b', paddingVertical: 8 },
});
