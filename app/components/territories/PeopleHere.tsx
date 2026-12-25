import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { TerritoryPeople } from '../../lib/api';
import { INK, LINE, MUTED, cardStyles } from '../reports/ReportBits';

/**
 * Who of the congregation lives in this territory (25 December 2026): one
 * line per house, its people together. Names only, never an address: on the
 * web the house is on the map above. For the readers of «Где живут» alone.
 */
export function PeopleHere({ people, failed }: { people?: TerritoryPeople; failed: boolean }) {
  const { t } = useTranslation();
  const count = people?.homes.reduce((n, h) => n + h.people.length, 0) ?? 0;
  if (!people && !failed) return null;
  return (
    <>
      <Text style={s.section}>
        {t('territories.detail.livesHere')}
        {count ? ` · ${count}` : ''}
      </Text>
      <View style={[cardStyles.card, s.list]}>
        {failed ? <Text style={s.empty}>{t('territories.detail.livesHereFailed')}</Text> : null}
        {people && !count ? <Text style={s.empty}>{t('territories.detail.livesHereNone')}</Text> : null}
        {people?.homes.map((h, i) => (
          <View key={`${h.lon},${h.lat}`} style={[s.line, i > 0 && s.divided]}>
            <Ionicons name="home" size={16} color={INK} />
            <Text style={s.names}>{h.people.map((p) => p.name).join(', ')}
              {h.near ? <Text style={s.near}> · {t('territories.detail.livesHereNear')}</Text> : null}
            </Text>
          </View>
        ))}
        {people?.unknown ? (
          <Text style={s.small}>{t('territories.detail.livesHereUnknown', { count: people.unknown })}</Text>
        ) : null}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  section: {
    fontFamily: 'Manrope_800ExtraBold',
    fontSize: 12,
    letterSpacing: 0.6,
    color: MUTED,
    textTransform: 'uppercase',
    marginTop: 6,
  },
  list: { paddingVertical: 8, marginBottom: 0 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
  divided: { borderTopWidth: 1, borderTopColor: LINE },
  names: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: INK, lineHeight: 20 },
  near: { fontFamily: 'Manrope_500Medium', color: MUTED },
  empty: { fontFamily: 'Manrope_500Medium', fontSize: 13, color: MUTED, paddingVertical: 8 },
  small: { fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED, marginTop: 6 },
});
