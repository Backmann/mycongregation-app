import { router, Stack, useGlobalSearchParams } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { HEADER_ICON, headerOptions } from '../../../lib/header';
import { useTranslation } from 'react-i18next';
import { BackButton } from '../../../components/BackButton';
import { screenGate } from '../../../components/ScreenGate';
import { useMayOpen } from '../../../lib/useMayOpen';
import { UnsavedScope, useLeave, useSplit } from '../../../components/ListDetail';

/** The header's arrow, asking first when a task holds unsaved words. */
function TasksBack() {
  const leave = useLeave();
  return <BackButton fallback="/home" toParent guard={(go) => void leave(go)} />;
}

/**
 * «+ Задача» in the header on a wide screen (3 December 2026): beside the
 * title, where the list is — not floating at the far corner of the window.
 * It asks first when the task open beside the list holds unsaved words.
 */
function NewTaskButton() {
  const { t } = useTranslation();
  const leave = useLeave();
  const { task } = useGlobalSearchParams<{ task?: string }>();
  return (
    <Pressable
      // A new task already open: nothing to ask and nothing to throw away.
      onPress={() =>
        task === 'new'
          ? undefined
          : void leave(() => router.setParams({ task: 'new' } as never))
      }
      // White on the header's own teal block: a second teal button inside
      // it vanished (seen on the stand, 3 December 2026).
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 6,
        opacity: pressed ? 0.7 : 1,
      })}
      accessibilityRole="button"
    >
      <Ionicons name="add" size={20} color={HEADER_ICON} />
      <Text style={{ color: HEADER_ICON, fontSize: 15, fontFamily: 'Manrope_700Bold' }}>
        {t('tasks.newShort')}
      </Text>
    </Pressable>
  );
}

export default function TasksLayout() {
  const { t } = useTranslation();
  const mayOpen = useMayOpen();
  const toAgenda = mayOpen('/tasks/agenda');
  const split = useSplit();
  // The question about unsaved words reaches the header and both panes.
  return (
    <UnsavedScope>
    <Stack screenOptions={headerOptions} screenLayout={screenGate('/tasks')}>
      <Stack.Screen
        name="index"
        options={{
          title: t('tasks.title'),
          headerLeft: () => <TasksBack />,
          // The agenda used to float at the foot of the list beside the
          // create button; two buttons in one corner compete for the same
          // thumb. This is a place to GO, which is what a header is for.
          // No way to the agenda for whoever the agenda is not for: on the
          // refusal it was a button to a second refusal.
          headerRight:
            !toAgenda && !split
              ? undefined
              : () => (
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    {split ? <NewTaskButton /> : null}
                    {split && toAgenda ? (
                      <View
                        style={{
                          width: 1,
                          height: 22,
                          backgroundColor: 'rgba(255,255,255,0.35)',
                          marginHorizontal: 4,
                        }}
                      />
                    ) : null}
                    {toAgenda ? (
                      // The padding is what keeps it off the edge — every
                      // other header in the app wraps its icon this way, and
                      // this one did not, so it sat flush and looked clipped.
                      <Pressable
                        onPress={() => router.push('/tasks/agenda' as never)}
                        style={{ paddingHorizontal: 10 }}
                        hitSlop={8}
                        accessibilityLabel={t('tasks.agenda.open')}
                      >
                        <Ionicons name="list-outline" size={22} color={HEADER_ICON} />
                      </Pressable>
                    ) : null}
                  </View>
                ),
        }}
      />
      <Stack.Screen
        name="agenda"
        options={{
          title: t('tasks.agenda.title'),
          headerLeft: () => <BackButton fallback="/tasks" toParent />,
        }}
      />
    </Stack>
    </UnsavedScope>
  );
}
