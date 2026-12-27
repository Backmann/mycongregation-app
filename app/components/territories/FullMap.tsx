import { useMemo, useState, type MutableRefObject } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { territoriesApi, type TerritoryGeometry, type TerritoryRow } from '../../lib/api';
import { ariaPressed } from '../../lib/aria';
import type { LonLat } from '../../lib/way';
import { BRAND, INK, LINE, MUTED } from '../reports/ReportBits';
import { SegmentedControl } from '../SegmentedControl';
import { Toast } from '../ErrorToast';
import {
  boxOf,
  formatDayShort,
  LATE_TEXT,
  mapPick,
  type MapFilter,
  routeLink,
  TONE_COLOR,
  type TerritoryTone,
} from '../../lib/territory-view';
import { TerritoryMap, type MapSpot, type MapView } from './TerritoryMap';

const FILTERS: MapFilter[] = ['attention', 'held', 'free', 'all'];
const TONES: TerritoryTone[] = ['held', 'overdue', 'idle', 'free'];
/** Found territories offered under the search field. */
const FOUND_MAX = 6;
/** Why a home is not on the map, the easiest to put right first. */
const LOST_WHY = ['town', 'house', 'address', 'place'] as const;

/**
 * The map of all the territories on the whole screen (25 December 2026,
 * asked by the territory servant). The filter and the search only make the
 * others pale: the map stays where the person moved it. It goes somewhere
 * by itself in one case — a found territory is chosen by name.
 *
 * «Где живут» (R-75): the territory servant may lay the homes of the
 * congregation over it. Off at every opening, asked for only when switched
 * on, forgotten on closing; not on the small map, a print or a shared link.
 *
 * A tap on a territory shows its card at the foot rather than leaving the
 * map; the view is given back to the small map on closing.
 */
export function FullMap({
  rows,
  boundary,
  spots,
  today,
  view,
  homesAllowed,
  onClose,
  onOpen,
  onFixAddress,
  onGive,
}: {
  rows: { row: TerritoryRow; tone: TerritoryTone }[];
  boundary: TerritoryGeometry | null;
  spots?: MapSpot[];
  today: string;
  view: MutableRefObject<MapView | null>;
  /** The server lets this person see where people live. */
  homesAllowed: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
  /** To the address in somebody's card; left out for whoever may not edit cards. */
  onFixAddress?: (publisherId: string) => void;
  /** Left out for whoever may not give out. */
  onGive?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const [filter, setFilter] = useState<MapFilter>('all');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [height, setHeight] = useState(0);
  // Where to go for a found one: its box, framed once per choice.
  const [go, setGo] = useState<{ id: string; n: number; at?: LonLat } | null>(null);
  const [homesOn, setHomesOn] = useState(false);
  const [house, setHouse] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const homesQ = useQuery({
    queryKey: ['territories', 'member-homes'],
    queryFn: () => territoriesApi.memberHomes(),
    enabled: homesAllowed && homesOn,
    // Not kept once the map is closed.
    gcTime: 0,
    staleTime: 5 * 60 * 1000,
  });
  const homes = homesOn ? homesQ.data : undefined;
  const homeMarks = useMemo(
    () => homes?.homes.map((h) => ({ lon: h.lon, lat: h.lat, names: h.people.map((p) => p.name).join('\n') })),
    [homes],
  );
  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!homes || !q) return [];
    return homes.homes.flatMap((h) =>
      h.people.filter((p) => p.name.toLowerCase().includes(q)).map((p) => ({ ...p, at: [h.lon, h.lat] as LonLat })),
    );
  }, [homes, query]);
  const houseNow = homes?.homes.find((h) => `${h.lon},${h.lat}` === house) ?? null;

  const picked = useMemo(
    () => new Set(rows.filter((r) => mapPick(r, filter, query)).map((r) => r.row.id)),
    [rows, filter, query],
  );
  const shapes = useMemo(
    () =>
      rows.map(({ row, tone }) => ({
        id: row.id,
        number: row.number,
        geometry: row.geometry,
        tone,
        faded: !picked.has(row.id),
        chosen: row.id === chosen,
      })),
    [rows, picked, chosen],
  );
  const found = useMemo(
    () =>
      query.trim()
        ? rows
            .filter((r) => picked.has(r.row.id))
            .sort((x, y) => x.row.number.localeCompare(y.row.number, undefined, { numeric: true }))
        : [],
    [rows, picked, query],
  );
  const now = rows.find((r) => r.row.id === chosen) ?? null;
  const goTo = go ? rows.find((r) => r.row.id === go.id) : null;
  const at = go?.at;
  const fitPoints = useMemo<LonLat[] | null>(
    () =>
      at
        ? [
            [at[0] - 0.009, at[1] - 0.0056],
            [at[0] + 0.009, at[1] + 0.0056],
          ]
        : goTo
          ? boxOf([goTo.row.geometry])
          : null,
    [goTo, at],
  );
  const route = now ? routeLink(now.row.geometry) : null;
  const h = now?.row.holder;

  return (
    // keyboard-ok: web only, and its one field stands at the very top.
    <Modal visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View
        style={[
          s.screen,
          { paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right },
        ]}
      >
        <View style={s.head}>
          <View style={s.headRow}>
            {/* First in the page's order, last on screen: an opened window gives
                its first control the focus, and a field would raise the keyboard. */}
            <Pressable
              onPress={onClose}
              style={s.close}
              accessibilityRole="button"
              accessibilityLabel={t('territories.map.fullClose')}
            >
              <Ionicons name="close" size={24} color={INK} />
            </Pressable>
            <View style={s.search}>
              <Ionicons name="search" size={17} color={MUTED} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t('territories.overview.search')}
                placeholderTextColor="#64748b"
                accessibilityLabel={t('territories.overview.search')}
                style={s.searchInput}
              />
              {query ? (
                <Pressable
                  onPress={() => setQuery('')}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel={t('territories.map.fullClear')}
                >
                  <Ionicons name="close-circle" size={18} color={MUTED} />
                </Pressable>
              ) : null}
            </View>
          </View>
          <View style={s.filters}>
            <SegmentedControl<MapFilter>
              segments={FILTERS.map((key) => ({ key, label: t(`territories.filter.${key}`) }))}
              value={filter}
              onChange={setFilter}
            />
          </View>
          {query.trim() ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={s.found}>
                {people.slice(0, FOUND_MAX).map((p) => (
                  <Pressable
                    key={p.id}
                    onPress={() => {
                      setChosen(null);
                      setHouse(p.at.join());
                      setGo((was) => ({ id: p.id, n: (was?.n ?? 0) + 1, at: p.at }));
                    }}
                    style={s.foundItem}
                    accessibilityRole="button"
                  >
                    <Ionicons name="home" size={15} color={INK} />
                    <Text style={s.foundText}>{p.name}</Text>
                  </Pressable>
                ))}
                {found.slice(0, FOUND_MAX).map(({ row, tone }) => (
                  <Pressable
                    key={row.id}
                    onPress={() => {
                      setHouse(null);
                      setChosen(row.id);
                      setGo((was) => ({ id: row.id, n: (was?.n ?? 0) + 1 }));
                    }}
                    style={[s.foundItem, row.id === chosen && s.foundOn]}
                    accessibilityRole="button"
                  >
                    <View style={[s.dot, { backgroundColor: TONE_COLOR[tone] }]} />
                    <Text style={s.foundText}>{row.number}</Text>
                  </Pressable>
                ))}
                {found.length === 0 && people.length === 0 ? <Text style={s.none}>{t('territories.map.fullNone')}</Text> : null}
              </View>
            </ScrollView>
          ) : null}
        </View>

        <View style={s.map} onLayout={(e) => setHeight(Math.round(e.nativeEvent.layout.height))}>
          {height > 0 ? (
            <TerritoryMap
              shapes={shapes}
              boundary={boundary}
              onSelect={(id) => {
                setHouse(null);
                setChosen(id);
              }}
              homes={homeMarks}
              onHome={(i) => {
                const h = homes?.homes[i];
                if (!h) return;
                setChosen(null);
                setHouse(`${h.lon},${h.lat}`);
              }}
              height={height}
              spots={spots}
              view={view}
              fit={fitPoints}
              fitKey={go ? `${go.id}:${go.n}` : ''}
            />
          ) : null}
          {homesAllowed ? (
            <Pressable
              onPress={() => {
                setHomesOn((v) => !v);
                setHouse(null);
                setLost(false);
              }}
              style={[s.homesBtn, homesOn && s.homesOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: homesOn, busy: homesOn && homesQ.isLoading }}
              {...ariaPressed(homesOn)}
            >
              <Ionicons name="home" size={16} color={homesOn ? '#fff' : INK} />
              <Text style={[s.homesText, homesOn && s.homesTextOn]}>
                {homesOn && homesQ.isLoading ? t('common.loading') : t('territories.map.homes')}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {homesOn && homesQ.isError ? (
          <View style={s.homesFoot}>
            <Text style={s.homesLine}>{t('territories.map.homesFailed')}</Text>
          </View>
        ) : homes ? (
          <View style={s.homesFoot}>
            <Text style={s.homesLine}>
              {t('territories.map.homesShown', { count: homes.homes.length })}
              {homes.withoutAddress ? ` · ${t('territories.map.homesNoAddress', { count: homes.withoutAddress })}` : ''}
            </Text>
            {homes.notFound.length ? (
              <Pressable
                onPress={() => setLost((v) => !v)}
                style={s.lostBtn}
                accessibilityRole="button"
                accessibilityState={{ expanded: lost }}
                aria-expanded={lost}
              >
                <Text style={s.lostText}>{t('territories.map.homesNotFound', { count: homes.notFound.length })}</Text>
                <Ionicons name={lost ? 'chevron-down' : 'chevron-up'} size={16} color={BRAND} />
              </Pressable>
            ) : null}
            {lost ? (
              // keyboard-ok: names to read, no field in it.
              <ScrollView style={s.lostList}>
                {LOST_WHY.map((why) => {
                  const people = homes.notFound.filter((p) => p.why === why);
                  return people.length ? (
                    <View key={why} style={s.lostGroup}>
                      <Text style={s.lostWhy}>{t(`territories.map.homesWhy.${why}`)}</Text>
                      {onFixAddress ? (
                        <View style={s.lostNames}>
                          {people.map((p) => (
                            <Pressable
                              key={p.id}
                              onPress={() => onFixAddress(p.id)}
                              style={({ pressed }) => [s.lostName, pressed && { opacity: 0.6 }]}
                              accessibilityRole="link"
                              accessibilityLabel={t('territories.map.homesFix', { name: p.name })}
                            >
                              <Text style={s.lostText}>{p.name}</Text>
                              <Ionicons name="create-outline" size={15} color={BRAND} />
                            </Pressable>
                          ))}
                        </View>
                      ) : (
                        <Text style={s.homesLine}>{people.map((p) => p.name).join(', ')}</Text>
                      )}
                    </View>
                  ) : null;
                })}
                <Text style={s.lostHint}>{t(onFixAddress ? 'territories.map.homesFixHint' : 'territories.map.homesNotFoundHint')}</Text>
              </ScrollView>
            ) : null}
          </View>
        ) : null}

        {houseNow ? (
          <View style={[s.card, { borderLeftColor: INK }]}>
            <View style={s.cardHead}>
              <View style={{ flex: 1 }}>
                {houseNow.people.map((p) => (
                  <Text key={p.id} style={s.number}>
                    {p.name}
                  </Text>
                ))}
              </View>
              <Pressable
                onPress={() => setHouse(null)}
                style={s.cardClose}
                accessibilityRole="button"
                accessibilityLabel={t('common.close')}
              >
                <Ionicons name="close" size={20} color={MUTED} />
              </Pressable>
            </View>
          </View>
        ) : now ? (
          <View style={[s.card, { borderLeftColor: TONE_COLOR[now.tone] }]}>
            <View style={s.cardHead}>
              <View style={{ flex: 1 }}>
                <Text style={s.number}>
                  {now.row.number}
                  {now.row.locality ? <Text style={s.locality}> · {now.row.locality}</Text> : null}
                </Text>
                <Text style={s.meta}>
                  {h
                    ? t('territories.row.held', {
                        name: h.forGroupName ? `${h.forGroupName} · ${h.name}` : h.name,
                        date: formatDayShort(h.assignedOn, i18n.language),
                      })
                    : now.row.lastCompletedOn
                      ? t('territories.row.free', { date: formatDayShort(now.row.lastCompletedOn, i18n.language) })
                      : t('territories.row.freeNever')}
                  {h?.dueOn ? (
                    <Text style={h.dueOn < today ? s.late : null}>
                      {` · ${t('territories.row.due', { date: formatDayShort(h.dueOn, i18n.language) })}`}
                    </Text>
                  ) : null}
                </Text>
              </View>
              <Pressable
                onPress={() => setChosen(null)}
                style={s.cardClose}
                accessibilityRole="button"
                accessibilityLabel={t('common.close')}
              >
                <Ionicons name="close" size={20} color={MUTED} />
              </Pressable>
            </View>
            <View style={s.actions}>
              {onGive && !h ? (
                <Pressable onPress={() => onGive(now.row.id)} style={[s.btn, s.btnMain]} accessibilityRole="button">
                  <Text style={[s.btnText, s.btnMainText]}>{t('territories.overview.give')}</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => onOpen(now.row.id)} style={s.btn} accessibilityRole="button">
                <Text style={s.btnText}>{t('territories.map.fullOpen')}</Text>
              </Pressable>
              {route ? (
                <Pressable onPress={() => void Linking.openURL(route)} style={s.btn} accessibilityRole="link">
                  <Text style={s.btnText}>{t('territories.route')}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : (
          <View style={s.legend}>
            {TONES.map((tone) => (
              <View key={tone} style={s.legendItem}>
                <View style={[s.dot, { backgroundColor: TONE_COLOR[tone] }]} />
                <Text style={s.legendText}>
                  {t(`territories.tone.${tone}`)} · {rows.filter((r) => r.tone === tone).length}
                </Text>
              </View>
            ))}
          </View>
        )}
        <Toast layer />
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  head: { paddingHorizontal: 12, paddingVertical: 8, gap: 8, borderBottomWidth: 1, borderBottomColor: LINE },
  headRow: { flexDirection: 'row-reverse', alignItems: 'center', gap: 8 },
  search: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: LINE,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 10, fontFamily: 'Manrope_500Medium', fontSize: 16, color: INK },
  close: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f1f5f9' },
  filters: { width: '100%', maxWidth: 620 },
  found: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  foundItem: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderColor: LINE,
    borderRadius: 999,
    paddingHorizontal: 14,
  },
  foundOn: { borderColor: BRAND, backgroundColor: '#ecfeff' },
  foundText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: INK },
  none: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: MUTED, paddingVertical: 8 },
  map: { flex: 1, minHeight: 0, overflow: 'hidden' },
  homesBtn: {
    position: 'absolute',
    top: 10,
    left: 10,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: LINE,
    backgroundColor: 'rgba(255,255,255,0.95)',
  },
  homesOn: { backgroundColor: INK, borderColor: INK },
  homesText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: INK },
  homesTextOn: { color: '#fff' },
  homesFoot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 14,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: LINE,
  },
  homesLine: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: INK },
  lostBtn: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 4 },
  lostText: { fontFamily: 'Manrope_700Bold', fontSize: 13.5, color: BRAND },
  lostList: { width: '100%', maxHeight: 200 },
  lostGroup: { marginBottom: 8 },
  lostNames: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  lostName: {
    minHeight: 40,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: LINE,
    borderRadius: 10,
  },
  lostWhy: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: MUTED },
  lostHint: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, marginTop: 4 },
  dot: { width: 10, height: 10, borderRadius: 3 },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 14,
    rowGap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: LINE,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendText: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED },
  card: { borderTopWidth: 1, borderTopColor: LINE, borderLeftWidth: 5, paddingHorizontal: 14, paddingVertical: 10, gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  cardClose: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  number: { fontFamily: 'Manrope_800ExtraBold', fontSize: 17, color: INK },
  locality: { fontFamily: 'Manrope_500Medium', color: MUTED },
  meta: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: MUTED, marginTop: 2 },
  late: { fontFamily: 'Manrope_700Bold', color: LATE_TEXT },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: {
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: BRAND,
    borderRadius: 12,
    paddingHorizontal: 16,
  },
  btnMain: { backgroundColor: BRAND },
  btnText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: BRAND },
  btnMainText: { color: '#fff' },
});
