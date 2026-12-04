import { Stack } from 'expo-router';
import { headerOptions, HEADER_MARK } from '../../../lib/header';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { BackButton } from '../../../components/BackButton';
import BrandLockup from '../../../components/BrandLockup';
import { screenGate } from '../../../components/ScreenGate';

export default function CartLayout() {
  const { t } = useTranslation();
  return (
    <Stack
      screenLayout={screenGate('/cart')}
      screenOptions={{
        ...headerOptions,
        headerLeft: () => <BackButton fallback="/cart" toParent />,
      }}
    >
      <Stack.Screen
        name="index"
        options={{
          title: t('service.hubTitle'),
          headerLeft: () => (
            <View style={{ paddingLeft: 12, paddingRight: 6 }}>
              <BrandLockup mark={HEADER_MARK} markOnly tone="dark" />
            </View>
          ),
        }}
      />
      <Stack.Screen
        name="witnessing"
        options={{
          title: t('service.publicWitnessing'),
        }}
      />
      <Stack.Screen
        name="witnessing-day"
        options={{
          title: t('service.publicWitnessing'),
          headerLeft: () => <BackButton fallback="/cart/witnessing" />,
        }}
      />
      <Stack.Screen
        name="witnessing-archive"
        options={{
          title: t('witnessing.archiveTitle'),
          headerLeft: () => <BackButton fallback="/cart/witnessing" />,
        }}
      />
      <Stack.Screen
        name="locations"
        options={{ title: t('service.locations') }}
      />
      <Stack.Screen
        name="territories"
        options={{ title: t('territories.title') }}
      />
      <Stack.Screen name="territory/[id]" options={{ title: t('territories.title') }} />
      <Stack.Screen name="territory/outline/[id]" options={{ title: t('territories.title') }} />
      <Stack.Screen name="territory/journal/[id]" options={{ title: t('territories.history.journal') }} />
      <Stack.Screen name="territory-coverage" options={{ title: t('territories.coverage.longTitle') }} />
      <Stack.Screen name="territory-boundary" options={{ title: t('territories.boundary.title') }} />
      <Stack.Screen name="territory/homes/[id]" options={{ title: t('territories.homes.title') }} />
      <Stack.Screen name="territory/new" options={{ title: t('territories.title') }} />
      <Stack.Screen name="division/[id]" options={{ title: t('territories.division.entry') }} />
      <Stack.Screen name="desk" options={{ title: t('territories.desk.title') }} />
      <Stack.Screen
        name="territory-reconcile"
        options={{
          title: t('territories.reconcile.title'),
          headerLeft: () => <BackButton fallback="/cart/desk" />,
        }}
      />
      <Stack.Screen name="recut/index" options={{ title: t('territories.recut.title') }} />
      <Stack.Screen name="recut/[id]" options={{ title: t('territories.recut.title') }} />
      <Stack.Screen name="recut/lines/[id]" options={{ title: t('territories.recut.title') }} />
      <Stack.Screen name="my-territories" options={{ title: t('territories.my.title') }} />
      <Stack.Screen
        name="co-schedule"
        options={{ title: t('coVisit.title') }}
      />
      <Stack.Screen
        name="service-overseer"
        options={{ title: t('serviceOverseer.title') }}
      />
      <Stack.Screen
        name="field-service"
        options={{ title: t('fieldService.title') }}
      />
      <Stack.Screen
        name="auxiliary-pioneers"
        options={{ title: t('auxPioneer.title') }}
      />
      {/* The same name: for whoever does not keep the list, this IS the
          screen behind the row. */}
      <Stack.Screen
        name="auxiliary-pioneers-month"
        options={{ title: t('auxPioneer.title') }}
      />
      {/* The application, online (29 October 2026). */}
      <Stack.Screen name="my-aux" options={{ title: t('auxApp.my.screenTitle') }} />
      <Stack.Screen name="my-hours" options={{ title: t('hoursLog.title') }} />
      <Stack.Screen name="aux-apply" options={{ title: t('auxApp.form.title') }} />
      <Stack.Screen name="aux-application/[id]" options={{ title: t('auxApp.view.title') }} />
      <Stack.Screen name="aux-paper" options={{ title: t('auxApp.paper.title') }} />
    </Stack>
  );
}
