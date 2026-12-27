import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Sheet } from '../Sheet';
import { SegmentedControl } from '../SegmentedControl';
import { router } from 'expo-router';
import { extractErrorMessage, recutApi, territoriesApi, type TerritoryCandidates } from '../../lib/api';
import { RECUT_KEY } from '../../lib/recut';
import { formatDateISO } from '../../lib/dates';
import { formatDayShort } from '../../lib/territory-view';
import { wholeMonths } from '../../lib/whom-to-give';
import { BRAND, INK, LINE, MUTED } from '../reports/ReportBits';
import { HandOver } from './HandOver';
import { WhomList } from './WhomList';
import { RecutWaitingCard } from './RecutWaitingCard';
import { GiveDays, GiveNotes, useGiveDays } from './GiveDays';

type Whom = 'person' | 'group';

/**
 * «Выдать участок» (11 November 2026, mockup «Выдать участок»).
 *
 * Always to a person; «Участок группы» marks it for his group, and the
 * group is then the one whose members see it. Whom to give it to is
 * <WhomList> (R-76, 27 December 2026): who asks, who lives near, who has
 * been without one. Inactive and departed cards are not offered (the server
 * leaves them out and refuses them anyway). The two days stand at the foot,
 * beside the button: under a list of ninety people nobody saw them.
 */
export function AssignSheet({
  territoryId,
  lastCompletedOn,
  visible,
  onClose,
  onPrint,
}: {
  territoryId: string;
  /** When it was last worked: said at the top once it is over a year. */
  lastCompletedOn?: string | null;
  visible: boolean;
  onClose: () => void;
  /** Offered on the web: once given out, print the holder's map. */
  onPrint?: (territoryId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  const today = formatDateISO(new Date());
  const [whom, setWhom] = useState<Whom>('person');
  const [chosen, setChosen] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Given out: how he gets the map (13 November 2026).
  const [handing, setHanding] = useState<{
    assignmentId: string;
    dueOn: string | null;
    name: string;
    hasApp: boolean;
    noCalls: number;
    number: string;
  } | null>(null);

  // A territory the service committee decided to cut or join (16 November
  // 2026, step 5 of the re-cutting draft): warned before it goes out again.
  const waitingQ = useQuery({
    queryKey: [...RECUT_KEY, 'waiting'],
    queryFn: () => recutApi.waiting(),
    enabled: visible,
    retry: false,
  });
  const waiting = waitingQ.data?.find((w) => w.territoryId === territoryId) ?? null;
  const [anyway, setAnyway] = useState(false);
  const hold = useMutation({
    mutationFn: (w: { proposalId: string }) => recutApi.hold(w.proposalId, territoryId, true),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['territories'] });
      onClose();
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });

  const q = useQuery({
    queryKey: ['territories', 'candidates', territoryId],
    queryFn: () => territoriesApi.candidates(territoryId),
    enabled: visible,
  });
  // How far from home (R-76): for the readers of «Где живут» alone — the
  // assistant gives out by the same window without it. A failure takes the
  // distances away, not the giving out. Not kept after closing, as the homes
  // are not: whoever takes his home off the map is gone from here at once.
  const access = useQuery({
    queryKey: ['territories', 'access'],
    queryFn: () => territoriesApi.access(),
    enabled: visible,
    retry: false,
  });
  const nearQ = useQuery({
    queryKey: ['territories', 'near', territoryId],
    queryFn: () => territoriesApi.near(territoryId),
    enabled: visible && access.data?.homes === true,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    meta: { inlineError: true },
  });
  // One picture for as long as the window is open: drawn once everything has
  // been asked anew, and not redrawn by a later reading. The order depends on
  // days and requests, so a list drawn from what was kept would move under a
  // finger — and give the territory to the wrong man (review, 27 December).
  const [shown, setShown] = useState<{
    people: TerritoryCandidates;
    km: ReadonlyMap<string, number> | null;
  } | null>(null);
  const settled = !q.isFetching && !access.isLoading && !nearQ.isFetching;
  useEffect(() => {
    if (!visible) setShown(null);
    else if (!shown && settled && q.data) {
      setShown({
        people: q.data,
        km: nearQ.data ? new Map(nearQ.data.people.map((p) => [p.publisherId, p.km])) : null,
      });
    }
  }, [visible, shown, settled, q.data, nearQ.data]);
  const [daysOpen, setDaysOpen] = useState(false);
  // Since when and until when (R-50): the earliest day, and the
  // congregation's own today, come with the candidates — the form says it
  // before «Выдать», counted from the same day as the server.
  const day0 = q.data?.today ?? today;
  const giveFrom = q.data?.territory.giveFrom
    ? { on: q.data.territory.giveFrom, why: q.data.territory.giveFromWhy ?? ('back' as const) }
    : null;
  const days = useGiveDays(day0, giveFrom);

  useEffect(() => {
    if (!visible) return;
    setWhom('person');
    setChosen(null);
    setGroupId(null);
    days.reset();
    setError(null);
    setHanding(null);
    setAnyway(false);
    setDaysOpen(false);
  }, [visible, today]);

  const person = shown?.people.people.find((p) => p.publisherId === chosen) ?? null;
  const groups = q.data?.groups ?? [];

  // «Участок группы»: his own group unless another is picked; an overseer
  // first offers the group he leads.
  useEffect(() => {
    if (whom !== 'group' || !person) return;
    const led = groups.find((g) => g.overseerPublisherId === person.publisherId);
    setGroupId((g) => g ?? led?.id ?? person.serviceGroupId ?? null);
  }, [whom, person, groups]);

  const give = useMutation({
    mutationFn: () =>
      territoriesApi.assign(territoryId, {
        publisherId: chosen!,
        dueOn: days.dueOn,
        // An earlier day (R-50); today is the server's own default.
        ...(days.earlier ? { assignedOn: days.earlier } : {}),
        ...(whom === 'group' && groupId ? { forGroupId: groupId } : {}),
        // Held back for a join: the keeper chose to give it out anyway.
        ...(anyway && waiting?.hold ? { releaseHold: true } : {}),
      }),
    onSuccess: async (r) => {
      // The list must know the new holder before a map is printed for him.
      // This window's own two readings are done with: waiting for them would
      // hold back the map after the territory is already given.
      await qc.invalidateQueries({
        queryKey: ['territories'],
        predicate: (x) => x.queryKey[1] !== 'near' && x.queryKey[1] !== 'candidates',
      });
      qc.removeQueries({ queryKey: ['territories', 'candidates'], type: 'inactive' });
      const noCalls = await territoriesApi
        .detail(territoryId)
        .then((d) => d.noCalls.length)
        .catch(() => 0);
      setHanding({
        assignmentId: r.id,
        dueOn: r.dueOn,
        name: person?.name ?? r.holderName,
        hasApp: !!person?.hasApp,
        noCalls,
        number: q.data?.territory.number ?? '',
      });
    },
    onError: (e) => setError(extractErrorMessage(e)),
  });

  // Until the keeper has answered the warning, nothing is given out.
  const warned = !!waiting && !anyway;
  // Not given out before the draft has been asked (a keeper only; a refusal
  // or a failure there does not stop the giving out).
  const asked = !waitingQ.isLoading;
  const ready = !!chosen && !!days.assignedOn && !!days.dueOn && !days.problem && (whom === 'person' || !!groupId) && !warned && asked;

  if (handing) {
    return (
      <Sheet
        visible={visible}
        title={t('territories.handover.title')}
        onClose={onClose}
        hideClose
        variant={width >= 900 ? 'centered' : 'bottom'}
      >
        <HandOver
          assignmentId={handing.assignmentId}
          number={handing.number}
          holderName={handing.name}
          dueOn={handing.dueOn}
          hasApp={handing.hasApp}
          noCalls={handing.noCalls}
          onDone={onClose}
          onPrintNow={
            onPrint && Platform.OS === 'web'
              ? () => {
                  onClose();
                  onPrint(territoryId);
                }
              : undefined
          }
        />
      </Sheet>
    );
  }

  const idle = lastCompletedOn ? wholeMonths(lastCompletedOn, day0) : 0;
  const day = (iso: string) => formatDayShort(iso, i18n.language);

  return (
    <Sheet
      visible={visible}
      title={t('territories.assign.title')}
      subtitle={
        q.data ? (
          <View>
            <Text style={s.number}>
              {q.data.territory.number}
              {q.data.territory.locality ? <Text style={s.place}>  {q.data.territory.locality}</Text> : null}
            </Text>
            {idle >= 12 ? (
              <Text style={s.idle}>{t('territories.assign.idle', { count: idle })}</Text>
            ) : null}
          </View>
        ) : undefined
      }
      onClose={onClose}
      closeLabel={t('common.cancel')}
      // Rises from the edge on a phone, a card in the middle on a wide screen.
      variant={width >= 900 ? 'centered' : 'bottom'}
      footer={
        <View style={s.foot}>
          <View style={s.daysLine}>
            <Text style={s.daysText}>
              {days.assignedOn === day0
                ? t('territories.assign.daysToday')
                : t('territories.assign.daysFrom', { from: days.assignedOn ? day(days.assignedOn) : '—' })}
              <Text style={s.daysDue}> {days.dueOn ? day(days.dueOn) : '—'}</Text>
              {whom === 'group' && person ? (
                <>
                  {'\n'}
                  {t('territories.assign.forGroup')}
                  <Text style={s.daysDue}> {groups.find((g) => g.id === groupId)?.name ?? '—'}</Text>
                </>
              ) : null}
            </Text>
            <Pressable
              onPress={() => setDaysOpen(!daysOpen)}
              style={s.daysBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityState={{ expanded: daysOpen }}
              aria-expanded={daysOpen}
            >
              <Text style={s.daysBtnText}>{t(daysOpen ? 'territories.assign.daysDone' : 'territories.assign.daysEdit')}</Text>
            </Pressable>
          </View>
          <GiveNotes days={days} />
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Pressable
            onPress={() => give.mutate()}
            disabled={!ready || give.isPending}
            style={[s.go, !ready && s.goOff]}
            accessibilityRole="button"
          >
            {give.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={[s.goText, !ready && s.goTextOff]}>
                {person
                  ? t('territories.assign.giveTo', { name: person.name })
                  : t('territories.assign.choose')}
              </Text>
            )}
          </Pressable>
        </View>
      }
    >
      {warned && waiting ? (
        <View style={{ marginBottom: 14 }}>
          <RecutWaitingCard
            row={waiting}
            giving
            busy={hold.isPending}
            onOpen={() => {
              onClose();
              router.push(`/cart/recut/${waiting.proposalId}`);
            }}
            onHold={() => hold.mutate({ proposalId: waiting.proposalId })}
            onAnyway={() => setAnyway(true)}
          />
        </View>
      ) : null}
      <SegmentedControl<Whom>
        segments={[
          { key: 'person', label: t('territories.assign.toPerson') },
          { key: 'group', label: t('territories.assign.toGroup') },
        ]}
        value={whom}
        onChange={setWhom}
      />
      {whom === 'group' ? (
        <Text style={s.hint}>{t('territories.assign.groupHint')}</Text>
      ) : null}

      {/* The days and the group take the list's place while they are set:
          at the foot they left a small phone neither the list nor the button. */}
      {daysOpen ? (
        <View style={s.panel}>
          {whom === 'group' && person ? (
            <View>
              <Text style={s.label}>{t('territories.assign.whichGroup')}</Text>
              <View style={s.chips}>
                {groups.map((g) => (
                  <Pressable
                    key={g.id}
                    onPress={() => setGroupId(g.id)}
                    style={[s.chip, groupId === g.id && s.chipOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: groupId === g.id }}
                    aria-checked={groupId === g.id}
                  >
                    <Text style={[s.chipText, groupId === g.id && s.chipTextOn]}>{g.name}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          <GiveDays
            days={days}
            today={day0}
            giveFrom={giveFrom}
            dueLabel={t('territories.assign.dueOn')}
            notesBelow={false}
          />
        </View>
      ) : null}
      <View style={daysOpen ? s.away : null}>
        {shown && nearQ.isError ? <Text style={s.hint}>{t('territories.assign.nearFailed')}</Text> : null}
        <WhomList
          data={shown?.people}
          km={shown?.km ?? null}
          loading={!shown && !q.isError}
          error={shown ? null : q.error}
          chosen={chosen}
          onChoose={(p) => {
            setChosen(p.publisherId);
            setGroupId(null);
          }}
        />
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  panel: { marginTop: 14, gap: 4 },
  away: { display: 'none' },
  number: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15.5, lineHeight: 21, color: BRAND },
  place: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: MUTED },
  idle: { fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, lineHeight: 19, color: '#b91c1c' },
  daysLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 4 },
  daysText: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 14, lineHeight: 20, color: '#526074' },
  daysDue: { fontFamily: 'Manrope_700Bold', color: INK },
  daysBtn: { minHeight: 32, justifyContent: 'center' },
  daysBtnText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: BRAND },
  hint: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, marginTop: 8 },
  label: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: INK, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: LINE },
  chipOn: { backgroundColor: BRAND, borderColor: BRAND },
  chipText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: INK },
  chipTextOn: { color: '#fff' },
  foot: { gap: 8 },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c' },
  go: { backgroundColor: BRAND, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  goOff: { backgroundColor: '#dbe3ea' },
  goTextOff: { color: '#475569' },
  goText: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: '#fff' },
});
