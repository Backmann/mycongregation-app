import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { MUTED } from '../reports/ReportBits';
import { NO_CALL_COLOR } from './useNoCallPlaces';

/** What the red «!» on the map says, right under it. */
export function NoCallKey({ shown }: { shown: boolean }) {
  const { t } = useTranslation();
  if (!shown) return null;
  return (
    <View style={s.row}>
      <View style={s.mark}>
        <Text style={s.sign}>!</Text>
      </View>
      <Text style={s.text}>{t('territories.noCall.mapKey')}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, marginBottom: 4 },
  mark: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: NO_CALL_COLOR,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sign: { fontFamily: 'Manrope_800ExtraBold', fontSize: 12, lineHeight: 16, color: '#fff' },
  text: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 13, color: MUTED },
});
