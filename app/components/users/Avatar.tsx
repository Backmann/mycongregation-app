import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { initials } from '../../lib/users-screen';

/**
 * A person's initials in a circle (R-25): a face to find in a long list
 * without reading every name. Decoration for a screen reader — the name is
 * always beside it.
 */
export function Avatar({
  name,
  color,
  size = 40,
}: {
  name: string | null | undefined;
  color: string;
  size?: number;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        s.circle,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
      ]}
    >
      <Text style={[s.text, { fontSize: Math.round(size * 0.35) }]}>
        {initials(name)}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: 'Manrope_800ExtraBold', color: '#fff' },
});
