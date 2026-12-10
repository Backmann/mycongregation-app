import { StyleSheet, Text, View } from 'react-native';
import { KeyboardScroll } from './KeyboardScroll';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { meetingSettingsApi, Publisher, publishersApi, serviceGroupsApi, specialEventsApi } from '../lib/api';
import { WeeklyDoneBlock } from './cleaning/WeeklyDoneBlock';
import { generalCovering } from '../lib/general-cover';
import { effectiveVersionFor } from '../lib/meeting-schedule';
import { usePermissions } from '../lib/permissions';
import { useCleaningWeek } from '../lib/useCleaningWeek';
import { weekRules } from '../lib/week-rules';
import { FONT } from '../lib/typography';
import { CleaningSection } from './CleaningSection';
import { UndoBar } from './UndoBar';
import { useMeetingMoves } from '../lib/useMeetingMoves';

/**
 * One week's cleaning, editable by whoever may edit it — the SAME detail the
 * programme screen showed: assign and clear a group (with undo), the hint of
 * who is next in turn, the windows and the day of the weekly cleaning (the
 * group's overseer may set the day himself), the general cleaning.
 *
 * The wiring is lib/useCleaningWeek, shared with the programme screen.
 */
export function CleaningWeekEditor({ weekStartISO }: { weekStartISO: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const perms = usePermissions();
  const {
    cleaningQuery,
    cleaningWeek,
    setCleaningSlotMutation,
    clearedSlot,
    setClearedSlot,
    clearCleaningSlotMutation,
    undoClearedSlot,
  } = useCleaningWeek(weekStartISO);

  const rosterQ = useQuery({ queryKey: ['publishers', 'roster'], queryFn: () => publishersApi.roster() });
  const moves = useMeetingMoves();
  const eventsQ = useQuery({ queryKey: ['special-events', 'all'], queryFn: () => specialEventsApi.list({ all: true }) });
  const settingsQ = useQuery({ queryKey: ['meeting-settings'], queryFn: () => meetingSettingsApi.getOverview() });
  const publishersById = new Map<string, Publisher>((rosterQ.data?.data ?? []).map((p) => [p.id, p]));

  // A convention week has no meetings, so no cleaning AFTER them; the weekly
  // and general cleaning stay.
  const rules = weekRules({
    weekStartISO,
    version: effectiveVersionFor(settingsQ.data?.versions, weekStartISO),
    events: eventsQ.data ?? [],
    moves,
  });

  const canEdit = perms.canEditCleaning;
  // «Убрано» of the weekly cleaning (cleaning R-14): who marked it, or the
  // coordinator's own mark after a word with the group.
  const groupsQ = useQuery({ queryKey: ['service-groups'], queryFn: () => serviceGroupsApi.list({}) });
  const weeklyRow = cleaningWeek.assignments.find((a) => a.slotType === 'thorough' && a.serviceGroupId);
  const covered = !!generalCovering(eventsQ.data, weekStartISO);
  const empty = !cleaningQuery.isLoading && cleaningWeek.assignments.length === 0;

  return (
    <View style={styles.wrap}>
      <KeyboardScroll contentContainerStyle={styles.content}>
        {/* A convention week: no meetings, so no cleaning after them — but the
            weekly and the general cleaning stay (Lionel, 25 August 2026; the
            whole section used to disappear). */}
        {rules.congress ? (
          <Text style={styles.note}>
            {t('cleaningHall.congressWeek', { event: t(`specialEvents.types.${rules.congress.type}`) })}
          </Text>
        ) : null}
        {
          <>
            {/* The detail draws nothing for a reader when the week is empty. */}
            {empty && !canEdit && !rules.congress ? (
              <Text style={styles.note}>{t('cleaningHall.emptyWeek')}</Text>
            ) : null}
            <CleaningSection
              noMeetings={!!rules.congress}
              assignments={cleaningWeek.assignments}
              hideHeader
              publishersById={publishersById}
              canEdit={canEdit}
              weekStart={weekStartISO}
              pending={setCleaningSlotMutation.isPending || clearCleaningSlotMutation.isPending}
              onSetSlot={(slotType, serviceGroupId, windows) =>
                setCleaningSlotMutation.mutate({ slotType, serviceGroupId, windows })
              }
              onClearSlot={(slotType) => clearCleaningSlotMutation.mutate(slotType)}
            />
            {weeklyRow && !covered ? (
              <WeeklyDoneBlock
                row={weeklyRow}
                groupName={
                  (groupsQ.data?.data ?? []).find((g) => g.id === weeklyRow.serviceGroupId)?.name ?? null
                }
                canMark={canEdit}
              />
            ) : null}
          </>
        }
      </KeyboardScroll>
      <UndoBar
        visible={!!clearedSlot}
        message={t('cleaning.cleared')}
        onUndo={async () => {
          await undoClearedSlot();
          // The list of weeks reads a range; it learns of the change through
          // the cache watch on the overview, but an undo goes around the hook's
          // own invalidation, so it is asked for here as well.
          queryClient.invalidateQueries({ queryKey: ['cleaning', 'range'] });
        }}
        onDismiss={() => setClearedSlot(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },
  note: { fontSize: 15, fontFamily: FONT.medium, color: '#64748b', paddingVertical: 8 },
});
