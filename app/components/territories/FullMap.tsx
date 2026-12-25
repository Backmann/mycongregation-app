import { useMemo, useState, type MutableRefObject } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TerritoryGeometry, TerritoryRow } from '../../lib/api';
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

/**
 * The map of all the territories on the whole screen (25 December 2026,
 * asked by the territory servant). The filter and the search only make the
 * others pale: the map stays where the person moved it. It goes somewhere
 * by itself in one case — a found territory is chosen by name.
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
  onClose,
  onOpen,
  onGive,
}: {
  rows: { row: TerritoryRow; tone: TerritoryTone }[];
  boundary: TerritoryGeometry | null;
  spots?: MapSpot[];
  today: string;
  view: MutableRefObject<MapView | null>;
  onClose: () => void;
  onOpen: (id: string) => void;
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
  const [go, setGo] = useState<{ id: string; n: number } | null>(null);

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
  const fitPoints = useMemo(() => (goTo ? boxOf([goTo.row.geometry]) : null), [goTo]);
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
                {found.slice(0, FOUND_MAX).map(({ row, tone }) => (
                  <Pressable
                    key={row.id}
                    onPress={() => {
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
                {found.length === 0 ? <Text style={s.none}>{t('territories.map.fullNone')}</Text> : null}
              </View>
            </ScrollView>
          ) : null}
        </View>

        <View style={s.map} onLayout={(e) => setHeight(Math.round(e.nativeEvent.layout.height))}>
          {height > 0 ? (
            <TerritoryMap
              shapes={shapes}
              boundary={boundary}
              onSelect={setChosen}
              height={height}
              spots={spots}
              view={view}
              fit={fitPoints}
              fitKey={go ? `${go.id}:${go.n}` : ''}
            />
          ) : null}
        </View>

        {now ? (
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
