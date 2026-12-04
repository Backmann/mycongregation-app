import { Stack, router } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { headerOptions, HEADER_ICON } from '../../../lib/header';
import { useMayOpen } from '../../../lib/useMayOpen';
import { BackButton } from '../../../components/BackButton';
import { screenGate } from '../../../components/ScreenGate';
import { UnsavedScope, useLeave } from '../../../components/ListDetail';

/** The header's arrow, asking first when an announcement holds unsaved words. */
function AnnouncementsBack() {
  const leave = useLeave();
  return <BackButton fallback="/publishers" toParent guard={(go) => void leave(go)} />;
}

export default function AnnouncementsLayout() {
  const { t } = useTranslation();
  const mayOpen = useMayOpen();
  return (
    // The question about unsaved words reaches the header and both panes.
    <UnsavedScope>
    <Stack screenOptions={headerOptions} screenLayout={screenGate('/announcements')}>
      <Stack.Screen
        name="index"
        options={{
          title: t('announcements.title'),
          headerLeft: () => <AnnouncementsBack />,
          headerRight: mayOpen('/announcements/templates')
            ? () => (
                <Pressable
                  onPress={() => router.push('/announcements/templates' as never)}
                  style={{ paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' }}
                  hitSlop={8}
                  accessibilityRole="button"
                >
                  <Text style={{ fontFamily: 'Manrope_700Bold', fontSize: 15, color: HEADER_ICON }}>
                    {t('announcements.templates.open')}
                  </Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <Stack.Screen
        name="templates"
        options={{
          title: t('announcements.templates.screenTitle'),
          headerLeft: () => <BackButton fallback="/announcements" />,
        }}
      />
      <Stack.Screen
        name="meeting"
        options={{
          title: t('announcements.read.screenTitle'),
          headerLeft: () => <BackButton fallback="/home" toParent />,
        }}
      />
    </Stack>
    </UnsavedScope>
  );
}
