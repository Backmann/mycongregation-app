import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { territoriesApi } from '../lib/api';
import { useRevealAboveKeyboard } from './KeyboardScroll';

/** Long enough to be over with the typing, short enough to be seen before «Сохранить». */
const PAUSE = 900;

/**
 * Under an address field: is this house on the map (R-78). Thirteen addresses
 * were not, for a letter of another keyboard or a missing town, and nobody
 * who typed them could know.
 *
 * It only tells: any address can be saved. Nothing is shown while typing,
 * where no territories are kept, or when the answer did not come. One tap
 * puts a suggestion into the field; saving stays with the person.
 */
export function AddressCheck({ value, onPick }: { value: string | undefined; onPick: (address: string) => void }) {
  const { t } = useTranslation();
  const box = useRef<View>(null);
  const reveal = useRevealAboveKeyboard();
  const typed = (value ?? '').trim();
  const [asked, setAsked] = useState(typed);
  useEffect(() => {
    const id = setTimeout(() => setAsked(typed), PAUSE);
    return () => clearTimeout(id);
  }, [typed]);
  const { data } = useQuery({
    queryKey: ['territories', 'address-check', asked],
    queryFn: () => territoriesApi.checkAddress(asked),
    // Shorter than «Weg 1, Ort» there is nothing to look for yet.
    enabled: asked.length >= 5 && asked.length <= 300,
    retry: false,
    staleTime: 60 * 1000,
    // An address is not kept once the form is closed.
    gcTime: 0,
  });
  if (!data || data.state === 'off' || asked !== typed) return null;

  if (data.state === 'found') {
    return (
      <View style={s.row} testID="address-check" accessibilityLiveRegion="polite">
        <Ionicons name="checkmark-circle" size={16} color="#15803d" />
        <Text style={[s.text, s.ok]}>{t('addressCheck.found')}</Text>
      </View>
    );
  }
  const ask = data.suggestions.length > 0;
  // Living elsewhere is no mistake.
  const quiet = data.why === 'place' && !ask;
  return (
    <View
      key="unknown"
      ref={box}
      // The suggestions would lie under the keyboard of a phone.
      onLayout={() => reveal(box.current)}
      collapsable={false}
      style={s.box}
      testID="address-check"
      accessibilityLiveRegion="polite"
    >
      <View style={s.line}>
        <Ionicons
          name={quiet ? 'information-circle-outline' : 'alert-circle-outline'}
          size={16}
          color={quiet ? '#64748b' : '#b45309'}
        />
        <Text style={[s.text, quiet ? s.quiet : s.warn]}>{t(data.why === 'place' && ask ? 'addressCheck.placeAsk' : `addressCheck.why.${data.why}`)}</Text>
      </View>
      {ask ? <Text style={s.maybe}>{t('addressCheck.maybe')}</Text> : null}
      {data.suggestions.map((one) => (
        <Pressable
          key={one}
          onPress={() => onPick(one)}
          style={({ pressed }) => [s.pick, pressed && s.pressed]}
          accessibilityRole="button"
          accessibilityLabel={t('addressCheck.take', { address: one })}
        >
          <Ionicons name="home-outline" size={16} color="#0369a1" />
          <Text style={s.pickText}>{one}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  // Close under its field: the field keeps 14 below itself.
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: -8, marginBottom: 14 },
  box: { marginTop: -8, marginBottom: 14, gap: 6 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  text: { flex: 1, minWidth: 0, fontFamily: 'Manrope_500Medium', fontSize: 13, lineHeight: 18 },
  ok: { color: '#15803d' },
  warn: { color: '#92400e' },
  quiet: { color: '#64748b' },
  maybe: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#475569' },
  pick: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#bae6fd',
    backgroundColor: '#f0f9ff',
  },
  pressed: { opacity: 0.7 },
  pickText: { flex: 1, minWidth: 0, fontFamily: 'Manrope_600SemiBold', fontSize: 14, color: '#0369a1' },
});
