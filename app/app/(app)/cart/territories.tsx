import { Fragment, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { KeyboardScroll } from '../../../components/KeyboardScroll';
import {
  extractErrorMessage,
  recutApi,
  territoriesApi,
  type RecutWaiting,
  type TerritoryCategory,
  type TerritoryRow,
} from '../../../lib/api';
import { Sheet } from '../../../components/Sheet';
import { failsScreen } from '../../../lib/screen-failure';
import { LoadFailure } from '../../../components/LoadFailure';
import { NoAccess } from '../../../components/NoAccess';
import { TerritoryImport } from '../../../components/territories/TerritoryImport';
import { NoCallReview } from '../../../components/territories/NoCallReview';
import { TerritoryMap, type MapShape, type MapView } from '../../../components/territories/TerritoryMap';
import { usePermissions } from '../../../lib/permissions';
import { FullMap } from '../../../components/territories/FullMap';
import { AssignSheet } from '../../../components/territories/AssignSheet';
import { CampaignSheet } from '../../../components/territories/CampaignSheet';
import { PrintMapSheet } from '../../../components/territories/PrintMapSheet';
import { WholeMapButton } from '../../../components/territories/WholeMapButton';
import { ChecksLine, ChecksSheet } from '../../../components/territories/TerritoryChecks';
import { exportHtmlAsPdf, openPrintWindow } from '../../../lib/pdf';
import { buildS13Html } from '../../../lib/s13Pdf';
import { s13XlsxParts } from '../../../lib/s13Xlsx';
import { saveXlsx, zipXlsx } from '../../../lib/s13XlsxFile';
import { serviceYearOf } from '../../../lib/service-year';
import { reportError, reportSuccess } from '../../../lib/error-bus';
import { Dialog } from '../../../components/Dialog';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { BRAND, INK, LINE, MUTED, cardStyles } from '../../../components/reports/ReportBits';
import { formatDateISO } from '../../../lib/dates';
import { SOON_DAYS, daysBetween } from '../../../lib/desk';
import {
  formatDayShort,
  LATE_TEXT,
  siteOrigin,
  TONE_COLOR,
  toneOf,
  type TerritoryTone,
} from '../../../lib/territory-view';
import { RECUT_KEY } from '../../../lib/recut';

type Filter = 'attention' | 'held' | 'free' | 'all';
type Sort = 'age' | 'number';

/**
 * «Участки» (11 November 2026; mockup «Все участки»).
 *
 * Who is let in is the server's answer (territories/access): the territory
 * servant, his assistant and administrators always; the service committee
 * once the brought-over records are confirmed. Until then the keepers see
 * the import; afterwards the map, the four counts and the list — first
 * what needs attention: held past four months, and free for more than a
 * year (give those out first).
 */
export default function TerritoriesScreen() {
  const { t, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  // 12 November 2026 (mockup «Обзор»): on a wide screen the list and the
  // map side by side, the list with what to do first.
  const twoCols = width >= 1100 && Platform.OS === 'web';
  const accessQ = useQuery({
    queryKey: ['territories', 'access'],
    queryFn: () => territoriesApi.access(),
    throwOnError: failsScreen,
  });
  const a = accessQ.data;
  const open = !!a?.seesAll && !!a?.verified;
  const listQ = useQuery({
    queryKey: ['territories', 'list'],
    queryFn: () => territoriesApi.list(),
    enabled: open,
    throwOnError: failsScreen,
  });
  const boundaryQ = useQuery({
    queryKey: ['territories', 'boundary'],
    queryFn: () => territoriesApi.boundary(),
    enabled: open,
  });
  const today = formatDateISO(new Date());
  const [filter, setFilter] = useState<Filter>('attention');
  const [sort, setSort] = useState<Sort>('age');
  const [cat, setCat] = useState<TerritoryCategory>('residential');
  // Several at once (keepers, web): printed maps for the chosen ones.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showArchived, setShowArchived] = useState(false);
  const archivedQ = useQuery({
    queryKey: ['territories', 'archived'],
    queryFn: () => territoriesApi.archived(),
    enabled: open && !!a?.keeps,
  });
  // What the checks found (13 November 2026; keepers): faults and houses
  // no residential territory holds. The server keeps the houses' answer
  // until an outline changes, so asking on each visit costs little.
  const checksQ = useQuery({
    queryKey: ['territories', 'checks'],
    queryFn: () => territoriesApi.checks(),
    enabled: open && !!a?.keeps,
  });
  // Decided in the re-cutting draft, not applied yet (16 November 2026).
  const waitingQ = useQuery({
    queryKey: [...RECUT_KEY, 'waiting'],
    queryFn: () => recutApi.waiting(),
    enabled: open && !!a?.keeps,
    retry: false,
  });
  const recutOf = useMemo(
    () => new Map((waitingQ.data ?? []).map((w) => [w.territoryId, w])),
    [waitingQ.data],
  );
  const gapsQ = useQuery({
    queryKey: ['territories', 'gaps'],
    queryFn: () => territoriesApi.gaps(),
    enabled: open && !!a?.keeps,
  });
  const [checksOpen, setChecksOpen] = useState(false);
  const [spotsShown, setSpotsShown] = useState(false);
  const [mapPlace, setMapPlace] = useState<[number, number] | null>(null);
  // The full map (25 December 2026), and where the person moved the map:
  // the small one and the full one share it.
  const { canEditPublishers } = usePermissions();
  const params = useLocalSearchParams<{ map?: string }>();
  const [fullMap, setFullMap] = useState(params.map === 'full');
  const mapView = useRef<MapView | null>(null);
  const [mapViewKey, setMapViewKey] = useState(0);
  const closeFullMap = () => {
    setFullMap(false);
    setMapViewKey((n) => n + 1);
  };
  const [query, setQuery] = useState('');
  const [giving, setGiving] = useState<string | null>(null);
  const [campaign, setCampaign] = useState(false);
  // Printed maps: the territories shown in the list (filter and search
  // pick them), or the one just given out.
  const [printIds, setPrintIds] = useState<string[] | null>(null);
  const [handing, setHanding] = useState<TerritoryRow | null>(null);
  const [handError, setHandError] = useState<string | null>(null);
  const qc = useQueryClient();
  const summaryQ = useQuery({
    queryKey: ['territories', 'summary'],
    queryFn: () => territoriesApi.summary(),
    enabled: open,
  });
  // The S-13 of the current or the previous service year (the two kept).
  const [printing, setPrinting] = useState<number | null>(null);
  // The older kept years of the S-13 behind one tap (7 December 2026).
  const [olderYears, setOlderYears] = useState(false);
  const printS13 = (year: number) => {
    const preopened = openPrintWindow();
    setPrinting(year);
    void territoriesApi
      .s13(year, cat)
      .then((data) =>
        exportHtmlAsPdf(buildS13Html(data, t), {
          fileName: `S-13 ${year - 1}-${year}${cat === 'business' ? ` ${t('territories.category.business')}` : ''}`,
          preopenedWindow: preopened,
        }),
      )
      .catch((e) => {
        preopened?.close();
        reportError(extractErrorMessage(e));
      })
      .finally(() => setPrinting(null));
  };
  // The S-13 as an Excel file (R-73): the form, and a row per assignment.
  const [exporting, setExporting] = useState<number | null>(null);
  const exportS13 = (year: number) => {
    setExporting(year);
    void territoriesApi
      .s13(year, cat)
      .then(async (data) => {
        const bytes = await zipXlsx(
          s13XlsxParts(
            data,
            {
              title: t('territories.s13.title'),
              serviceYear: t('territories.s13.serviceYear'),
              number: t('territories.s13.number'),
              last: t('territories.s13.last'),
              name: t('territories.s13.name'),
              received: t('territories.s13.received'),
              worked: t('territories.s13.worked'),
              note: t('territories.s13.note'),
              putAway: (list) => t('territories.s13.putAway', { list }),
              group: t('territories.s13.groupShort'),
              campaign: t('territories.s13.campaign'),
              archived: t('territories.s13.archivedShort'),
              rowsSheet: t('territories.s13.xlsx.rowsSheet'),
              territory: t('territories.s13.xlsx.territory'),
              holder: t('territories.s13.xlsx.holder'),
              forGroup: t('territories.s13.xlsx.forGroup'),
              given: t('territories.s13.xlsx.given'),
              workedOn: t('territories.s13.xlsx.workedOn'),
              returnedOn: t('territories.s13.xlsx.returnedOn'),
              how: t('territories.s13.xlsx.how'),
              days: t('territories.s13.xlsx.days'),
              held: t('territories.s13.xlsx.held'),
              returnedUnworked: t('territories.s13.xlsx.returnedUnworked'),
              method: (m) => t(`territories.method.${m}`),
              monthLocale: ({ ru: '419', de: '407', en: '409' } as Record<string, string>)[
                i18n.language.slice(0, 2)
              ],
            },
            today,
          ),
        );
        // A Latin name: some browsers drop a name in Cyrillic.
        await saveXlsx(bytes, `S-13 ${year - 1}-${year}${cat === 'business' ? ' business' : ''}.xlsx`);
        reportSuccess(t('territories.s13.excelSaved'));
      })
      .catch((e) => reportError(extractErrorMessage(e)))
      .finally(() => setExporting(null));
  };
  const handOn = useMutation({
    mutationFn: (row: TerritoryRow) => territoriesApi.transfer(row.holder!.assignmentId),
    onSuccess: () => {
      setHanding(null);
      void qc.invalidateQueries({ queryKey: ['territories'] });
    },
    onError: (e) => setHandError(extractErrorMessage(e)),
  });

  // Residential and business never mix (12 November 2026): the switch shows
  // once there is a business territory at all.
  const hasBusiness = (listQ.data ?? []).some((r) => r.category === 'business');
  const rows = useMemo(
    () =>
      (listQ.data ?? [])
        .filter((r) => (r.category ?? 'residential') === cat)
        .map((r) => ({ row: r, tone: toneOf(r, today) as TerritoryTone })),
    [listQ.data, today, cat],
  );
  const counts = useMemo(() => {
    const n = (tone: TerritoryTone) => rows.filter((r) => r.tone === tone).length;
    return {
      total: rows.length,
      held: n('held') + n('overdue'),
      overdue: n('overdue'),
      idle: n('idle'),
    };
  }, [rows]);
  const shapes: MapShape[] = useMemo(
    () => rows.map(({ row, tone }) => ({ id: row.id, number: row.number, geometry: row.geometry, tone })),
    [rows],
  );

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const match = (r: TerritoryRow) =>
      !needle ||
      r.number.toLowerCase().includes(needle) ||
      (r.locality ?? '').toLowerCase().includes(needle) ||
      (r.holder?.name ?? '').toLowerCase().includes(needle);
    const list = rows.filter(({ row }) => match(row));
    // Longest waiting first: held the longest, or free the longest since it
    // was last worked (never worked before everything).
    const age = (r: TerritoryRow) => r.holder?.assignedOn ?? r.lastCompletedOn ?? '';
    const ordered = (l: typeof list) =>
      [...l].sort((x, y) =>
        sort === 'age'
          ? age(x.row).localeCompare(age(y.row)) ||
            x.row.number.localeCompare(y.row.number, undefined, { numeric: true })
          : x.row.number.localeCompare(y.row.number, undefined, { numeric: true }),
      );
    if (filter === 'held') return ordered(list.filter((r) => r.tone === 'held' || r.tone === 'overdue'));
    if (filter === 'free') return ordered(list.filter((r) => r.tone === 'idle' || r.tone === 'free'));
    if (filter === 'attention') {
      // A group's territory whose holder no longer oversees the group first:
      // one tap hands it on.
      const handOnRows = list.filter((r) => r.row.holder?.handOnTo);
      const overdue = list
        .filter((r) => !r.row.holder?.handOnTo)
        .filter((r) => r.tone === 'overdue')
        .sort((x, y) => x.row.holder!.assignedOn.localeCompare(y.row.holder!.assignedOn));
      const idle = list
        .filter((r) => r.tone === 'idle')
        .sort((x, y) => (x.row.lastCompletedOn ?? '').localeCompare(y.row.lastCompletedOn ?? ''));
      return [...handOnRows, ...overdue, ...idle];
    }
    return ordered(list);
  }, [rows, filter, query, sort]);
  const selecting = !!a?.keeps && Platform.OS === 'web';
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (accessQ.isLoading) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={BRAND} />
      </View>
    );
  }
  if (accessQ.error) return <LoadFailure error={accessQ.error} onRetry={() => accessQ.refetch()} />;
  if (!a || !a.seesAll) return <NoAccess />;

  const mine = a.mine.filter((m) => m.mine);
  // For the desk's banner and the queue of paper maps (13 November 2026).
  const deskCounts = (listQ.data ?? []).reduce(
    (c, r) => {
      const due = r.holder?.dueOn;
      if (!due) return c;
      if (due < today) c.late += 1;
      else if (daysBetween(today, due) <= SOON_DAYS) c.soon += 1;
      return c;
    },
    { late: 0, soon: 0 },
  );
  const paperQueue = (listQ.data ?? []).filter((r) => r.holder?.paperWanted).map((r) => r.id);

  const mapBlock =
    Platform.OS === 'web' ? (
      <>
        <View nativeID="territory-map">
          <TerritoryMap
            shapes={shapes}
            boundary={boundaryQ.data?.geometry ?? null}
            onSelect={(id) => router.push(`/cart/territory/${id}`)}
            height={twoCols ? 560 : wide ? 440 : 300}
            spots={spotsShown ? gapsQ.data?.spots : undefined}
            place={mapPlace}
            view={mapView}
            viewKey={mapViewKey}
          />
          <Pressable onPress={() => setFullMap(true)} style={s.fullBtn} accessibilityRole="button">
            <Ionicons name="expand-outline" size={18} color={INK} />
            <Text style={s.fullText}>{t('territories.map.full')}</Text>
          </Pressable>
        </View>
        <View style={s.legend}>
          {(['held', 'overdue', 'idle', 'free'] as TerritoryTone[]).map((tone) => (
            <View key={tone} style={s.legendItem}>
              <View style={[s.legendDot, { backgroundColor: TONE_COLOR[tone] }]} />
              <Text style={s.legendText}>{t(`territories.tone.${tone}`)}</Text>
            </View>
          ))}
        </View>
      </>
    ) : (
      // The phone app has no map of its own yet: the same map on the site.
      <Pressable
        onPress={() => void WebBrowser.openBrowserAsync(`${siteOrigin()}/cart/territories?map=full`)}
        style={({ pressed }) => [s.recutBanner, pressed && { opacity: 0.85 }]}
        accessibilityRole="link"
      >
        <Ionicons name="map-outline" size={20} color={BRAND} />
        <View style={{ flex: 1 }}>
          <Text style={s.deskTitle}>{t('territories.map.inBrowser')}</Text>
          <Text style={s.deskHint}>{t('territories.map.inBrowserHint')}</Text>
        </View>
        <Ionicons name="open-outline" size={16} color={MUTED} />
      </Pressable>
    );

  return (
    <KeyboardScroll style={s.screen} contentContainerStyle={[s.content, twoCols && s.contentWide]}>
      {fullMap && Platform.OS === 'web' && rows.length ? (
        <FullMap
          rows={rows}
          boundary={boundaryQ.data?.geometry ?? null}
          spots={spotsShown ? gapsQ.data?.spots : undefined}
          today={today}
          view={mapView}
          homesAllowed={accessQ.data?.homes === true}
          onClose={closeFullMap}
          onOpen={(id) => {
            closeFullMap();
            router.push(`/cart/territory/${id}`);
          }}
          onFixAddress={
            canEditPublishers
              ? (id) => {
                  closeFullMap();
                  router.push(`/publishers/${id}?edit=address`);
                }
              : undefined
          }
          onGive={
            a.keeps
              ? (id) => {
                  closeFullMap();
                  setGiving(id);
                }
              : undefined
          }
        />
      ) : null}
      <View style={s.head}>
        <Text style={s.kicker}>{t('territories.kicker')}</Text>
        <Text style={s.sub}>
          {a.verified
            ? t('territories.verifiedSince', {
                date: a.verifiedAt ? formatDayShort(a.verifiedAt.slice(0, 10), i18n.language) : '',
              })
            : t('territories.notVerified')}
        </Text>
      </View>

      {!a.verified ? (
        a.keeps ? (
          <TerritoryImport onDone={() => accessQ.refetch()} />
        ) : (
          <NoAccess />
        )
      ) : listQ.isLoading ? (
        <ActivityIndicator color={BRAND} />
      ) : listQ.error ? (
        <LoadFailure error={listQ.error} onRetry={() => listQ.refetch()} />
      ) : (
        <>
          {mine.length > 0 ? (
            <Pressable
              onPress={() => router.push('/cart/my-territories')}
              style={s.mineBanner}
              accessibilityRole="button"
            >
              <Ionicons name="map-outline" size={18} color={BRAND} />
              <Text style={s.mineText}>
                {t('territories.overview.mine', { list: mine.map((m) => m.number).join(', ') })}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={MUTED} />
            </Pressable>
          ) : null}

          <NoCallReview />

          {a.keeps ? (
            // «Выдача и приём» (13 November 2026): from the person to the
            // territories, with who is late or nearly due.
            <Pressable
              onPress={() => router.push('/cart/desk')}
              style={({ pressed }) => [s.deskBanner, pressed && { opacity: 0.85 }]}
              accessibilityRole="button"
            >
              <View style={s.deskIcon}>
                <Ionicons name="swap-horizontal" size={20} color="#fff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.deskTitle}>{t('territories.desk.title')}</Text>
                <Text style={s.deskHint}>
                  {deskCounts.late || deskCounts.soon
                    ? [
                        deskCounts.late ? t('territories.desk.bannerLate', { count: deskCounts.late }) : null,
                        deskCounts.soon ? t('territories.desk.bannerSoon', { count: deskCounts.soon }) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : t('territories.desk.bannerHint')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={BRAND} />
            </Pressable>
          ) : null}

          {/* The draft of re-cutting (15 November 2026): for whoever sees
              all the territories; nothing in it changes a territory. */}
          <Pressable
            onPress={() => router.push('/cart/recut')}
            style={({ pressed }) => [s.recutBanner, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
          >
            <Ionicons name="git-branch-outline" size={18} color={MUTED} />
            <View style={{ flex: 1 }}>
              <Text style={s.recutTitle}>{t('territories.recut.door.title')}</Text>
              <Text style={s.deskHint}>{t('territories.recut.door.hint')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={MUTED} />
          </Pressable>

          {hasBusiness ? (
            <SegmentedControl<TerritoryCategory>
              segments={[
                { key: 'residential', label: t('territories.category.residential') },
                { key: 'business', label: t('territories.category.business') },
              ]}
              value={cat}
              onChange={(c) => {
                setCat(c);
                setSelected(new Set());
              }}
            />
          ) : null}
          {twoCols ? (
            <View style={s.cols}>
              <View style={s.colList}>
          <View style={s.tiles}>
            <Tile value={counts.total} label={t('territories.tiles.total')} />
            <Tile value={counts.held} label={t('territories.tiles.held')} tone={TONE_COLOR.held} />
            <Tile value={counts.overdue} label={t('territories.tiles.overdue')} tone={TONE_COLOR.overdue} />
            <Tile value={counts.idle} label={t('territories.tiles.idle')} tone={TONE_COLOR.idle} />
          </View>

          {summaryQ.data ? (
            <View style={s.summary}>
              <Text style={s.summaryText}>
                {t('territories.summary.line', {
                  month: monthName(summaryQ.data.month, i18n.language),
                  given: summaryQ.data.given,
                  worked: summaryQ.data.worked,
                  returned: summaryQ.data.returned,
                })}
              </Text>
            </View>
          ) : null}

          {a.keeps ? (
            <ChecksLine checks={checksQ.data} gaps={gapsQ.data} onOpen={() => setChecksOpen(true)} />
          ) : null}

          <SegmentedControl<Filter>
            segments={[
              { key: 'attention', label: t('territories.filter.attention') },
              { key: 'held', label: t('territories.filter.held') },
              { key: 'free', label: t('territories.filter.free') },
              { key: 'all', label: t('territories.filter.all') },
            ]}
            value={filter}
            onChange={setFilter}
          />
          <View style={s.search}>
            <Ionicons name="search" size={16} color={MUTED} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('territories.overview.search')}
              placeholderTextColor="#94a3b8"
              style={s.searchInput}
            />
          </View>

          {filter !== 'attention' ? (
            <View style={s.sortRow}>
              <Text style={s.sortLabel}>{t('territories.overview.sortBy')}</Text>
              {(['age', 'number'] as Sort[]).map((k) => (
                <Pressable
                  key={k}
                  onPress={() => setSort(k)}
                  style={[s.sortChip, sort === k && s.sortChipOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: sort === k }}
                  aria-checked={sort === k}
                >
                  <Text style={[s.sortText, sort === k && s.sortTextOn]}>{t(`territories.overview.sort.${k}`)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {selected.size > 0 ? (
            <View style={s.bulk}>
              <Text style={s.bulkText}>{t('territories.overview.selected', { count: selected.size })}</Text>
              <Pressable onPress={() => setPrintIds([...selected])} style={s.bulkBtn} accessibilityRole="button">
                <Ionicons name="map-outline" size={15} color="#fff" />
                <Text style={s.bulkBtnText}>{t('territories.overview.printSelected')}</Text>
              </Pressable>
              <Pressable onPress={() => setSelected(new Set())} style={s.bulkClear} accessibilityRole="button">
                <Text style={s.bulkClearText}>{t('territories.overview.clearSelection')}</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={[cardStyles.card, s.listCard]}>
            {shown.map(({ row, tone }) => (
              <Row
                key={row.id}
                row={row}
                tone={tone}
                today={today}
                lang={i18n.language}
                recut={recutOf.get(row.id)}
                selected={selecting ? selected.has(row.id) : undefined}
                onToggle={selecting ? () => toggle(row.id) : undefined}
                onGive={a.keeps && !row.holder ? () => setGiving(row.id) : undefined}
                onHandOn={
                  a.keeps && row.holder?.handOnTo
                    ? () => {
                        setHandError(null);
                        setHanding(row);
                      }
                    : undefined
                }
              />
            ))}
            {shown.length === 0 ? (
              <Text style={s.empty}>
                {filter === 'attention' ? t('territories.overview.nothingDue') : t('territories.overview.none')}
              </Text>
            ) : null}
          </View>
          {a.keeps && (archivedQ.data?.length ?? 0) > 0 ? (
            <Pressable onPress={() => setShowArchived(true)} style={s.archivedLink} accessibilityRole="button">
              <Ionicons name="archive-outline" size={15} color={MUTED} />
              <Text style={s.archivedLinkText}>
                {t('territories.archived.link', { count: archivedQ.data?.length ?? 0 })}
              </Text>
            </Pressable>
          ) : null}
              </View>
              <View style={s.colMap}>
          {mapBlock}

          <View style={s.tools}>
            {a.keeps ? (
              <Pressable onPress={() => setCampaign(true)} style={s.campaignBtn} accessibilityRole="button">
                <Ionicons name="megaphone-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>{t('territories.campaign.title')}</Text>
              </Pressable>
            ) : null}
            {a.keeps && Platform.OS === 'web' ? (
              <Pressable
                onPress={() => router.push('/cart/territory/new')}
                style={s.campaignBtn}
                accessibilityRole="button"
              >
                <Ionicons name="add-circle-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>{t('territories.create.title')}</Text>
              </Pressable>
            ) : null}
            {a.keeps && Platform.OS === 'web' && paperQueue.length > 0 ? (
              <Pressable
                onPress={() => setPrintIds(paperQueue)}
                style={[s.campaignBtn, s.queueBtn]}
                accessibilityRole="button"
              >
                <Ionicons name="print-outline" size={17} color="#b45309" />
                <Text style={[s.campaignText, { color: '#b45309' }]}>
                  {t('territories.desk.paperQueue', { count: paperQueue.length })}
                </Text>
              </Pressable>
            ) : null}
            {a.keeps && Platform.OS === 'web' && shown.length > 0 ? (
              <Pressable
                onPress={() => setPrintIds(shown.map((x) => x.row.id))}
                style={s.campaignBtn}
                accessibilityRole="button"
              >
                <Ionicons name="map-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>
                  {t('territories.sheet.printShown', { count: shown.length })}
                </Text>
              </Pressable>
            ) : null}
            {/* Every kept year (7 December 2026): the current and the last
                at hand, the older behind one more tap. */}
            {(olderYears
              ? Array.from({ length: 6 }, (_, i) => serviceYearOf(today) - i)
              : [serviceYearOf(today), serviceYearOf(today) - 1]
            ).map((y) => (
              <Fragment key={y}>
                <Pressable
                  onPress={() => printS13(y)}
                  disabled={printing !== null}
                  style={s.campaignBtn}
                  accessibilityRole="button"
                >
                  {printing === y ? (
                    <ActivityIndicator color={BRAND} />
                  ) : (
                    <Ionicons name="print-outline" size={17} color={BRAND} />
                  )}
                  <Text style={s.campaignText}>
                    {t('territories.s13.print', { year: `${y - 1}/${String(y).slice(2)}` })}
                  </Text>
                </Pressable>
                {/* The same year as an Excel file (R-73, 11 December 2026). */}
                <Pressable
                  onPress={() => exportS13(y)}
                  disabled={exporting !== null}
                  style={s.campaignBtn}
                  accessibilityRole="button"
                  accessibilityLabel={t('territories.s13.excelLabel', {
                    year: `${y - 1}/${String(y).slice(2)}`,
                  })}
                >
                  {exporting === y ? (
                    <ActivityIndicator color={BRAND} />
                  ) : (
                    <Ionicons name="download-outline" size={17} color={BRAND} />
                  )}
                  <Text style={s.campaignText}>{t('territories.s13.excel')}</Text>
                </Pressable>
              </Fragment>
            ))}
            {!olderYears ? (
              <Pressable onPress={() => setOlderYears(true)} style={s.campaignBtn} accessibilityRole="button">
                <Ionicons name="time-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>{t('territories.s13.olderYears')}</Text>
              </Pressable>
            ) : null}
            {/* 17 November 2026: every territory on one sheet (S-12), and
                the congregation's boundary — the branch's. */}
            <WholeMapButton
              rows={(listQ.data ?? []).filter((r) => r.category === cat)}
              boundary={boundaryQ.data}
              style={s.campaignBtn}
              textStyle={s.campaignText}
            />
            {/* The service committee as well as the keepers (independent
                review, 17 November 2026): the list for the circuit
                overseer's visit. */}
            <Pressable
              onPress={() => router.push('/cart/territory-coverage')}
              style={s.campaignBtn}
              accessibilityRole="link"
            >
              <Ionicons name="time-outline" size={17} color={BRAND} />
              <Text style={s.campaignText}>{t('territories.coverage.longLink')}</Text>
            </Pressable>
            {a.keeps ? (
              <Pressable
                onPress={() => router.push('/cart/territory-boundary')}
                style={s.campaignBtn}
                accessibilityRole="link"
              >
                <Ionicons name="globe-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>{t('territories.boundary.title')}</Text>
              </Pressable>
            ) : null}
          </View>
          {a.keeps ? (
            // 12 November 2026: names on the S-13 are kept for this and the
            // last service year; the last year's go on the first day of the
            // next one. Said ahead, so a paper copy can still be printed.
            <Text style={s.retention}>
              {t('territories.s13.namesUntil', {
                year: `${serviceYearOf(today) - 2}/${String(serviceYearOf(today) - 1).slice(2)}`,
                date: new Date(`${serviceYearOf(today)}-09-01T12:00:00Z`).toLocaleDateString(i18n.language, {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                  timeZone: 'UTC',
                }),
              })}
            </Text>
          ) : null}

              </View>
            </View>
          ) : (
            <>
          {mapBlock}

          <View style={s.tiles}>
            <Tile value={counts.total} label={t('territories.tiles.total')} />
            <Tile value={counts.held} label={t('territories.tiles.held')} tone={TONE_COLOR.held} />
            <Tile value={counts.overdue} label={t('territories.tiles.overdue')} tone={TONE_COLOR.overdue} />
            <Tile value={counts.idle} label={t('territories.tiles.idle')} tone={TONE_COLOR.idle} />
          </View>

          {summaryQ.data ? (
            <View style={s.summary}>
              <Text style={s.summaryText}>
                {t('territories.summary.line', {
                  month: monthName(summaryQ.data.month, i18n.language),
                  given: summaryQ.data.given,
                  worked: summaryQ.data.worked,
                  returned: summaryQ.data.returned,
                })}
              </Text>
            </View>
          ) : null}

          {a.keeps ? (
            <ChecksLine checks={checksQ.data} gaps={gapsQ.data} onOpen={() => setChecksOpen(true)} />
          ) : null}

          <View style={s.tools}>
            {a.keeps ? (
              <Pressable onPress={() => setCampaign(true)} style={s.campaignBtn} accessibilityRole="button">
                <Ionicons name="megaphone-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>{t('territories.campaign.title')}</Text>
              </Pressable>
            ) : null}
            {a.keeps && Platform.OS === 'web' ? (
              <Pressable
                onPress={() => router.push('/cart/territory/new')}
                style={s.campaignBtn}
                accessibilityRole="button"
              >
                <Ionicons name="add-circle-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>{t('territories.create.title')}</Text>
              </Pressable>
            ) : null}
            {a.keeps && Platform.OS === 'web' && paperQueue.length > 0 ? (
              <Pressable
                onPress={() => setPrintIds(paperQueue)}
                style={[s.campaignBtn, s.queueBtn]}
                accessibilityRole="button"
              >
                <Ionicons name="print-outline" size={17} color="#b45309" />
                <Text style={[s.campaignText, { color: '#b45309' }]}>
                  {t('territories.desk.paperQueue', { count: paperQueue.length })}
                </Text>
              </Pressable>
            ) : null}
            {a.keeps && Platform.OS === 'web' && shown.length > 0 ? (
              <Pressable
                onPress={() => setPrintIds(shown.map((x) => x.row.id))}
                style={s.campaignBtn}
                accessibilityRole="button"
              >
                <Ionicons name="map-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>
                  {t('territories.sheet.printShown', { count: shown.length })}
                </Text>
              </Pressable>
            ) : null}
            {/* Every kept year (7 December 2026): the current and the last
                at hand, the older behind one more tap. */}
            {(olderYears
              ? Array.from({ length: 6 }, (_, i) => serviceYearOf(today) - i)
              : [serviceYearOf(today), serviceYearOf(today) - 1]
            ).map((y) => (
              <Fragment key={y}>
                <Pressable
                  onPress={() => printS13(y)}
                  disabled={printing !== null}
                  style={s.campaignBtn}
                  accessibilityRole="button"
                >
                  {printing === y ? (
                    <ActivityIndicator color={BRAND} />
                  ) : (
                    <Ionicons name="print-outline" size={17} color={BRAND} />
                  )}
                  <Text style={s.campaignText}>
                    {t('territories.s13.print', { year: `${y - 1}/${String(y).slice(2)}` })}
                  </Text>
                </Pressable>
                {/* The same year as an Excel file (R-73, 11 December 2026). */}
                <Pressable
                  onPress={() => exportS13(y)}
                  disabled={exporting !== null}
                  style={s.campaignBtn}
                  accessibilityRole="button"
                  accessibilityLabel={t('territories.s13.excelLabel', {
                    year: `${y - 1}/${String(y).slice(2)}`,
                  })}
                >
                  {exporting === y ? (
                    <ActivityIndicator color={BRAND} />
                  ) : (
                    <Ionicons name="download-outline" size={17} color={BRAND} />
                  )}
                  <Text style={s.campaignText}>{t('territories.s13.excel')}</Text>
                </Pressable>
              </Fragment>
            ))}
            {!olderYears ? (
              <Pressable onPress={() => setOlderYears(true)} style={s.campaignBtn} accessibilityRole="button">
                <Ionicons name="time-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>{t('territories.s13.olderYears')}</Text>
              </Pressable>
            ) : null}
            {/* 17 November 2026: every territory on one sheet (S-12), and
                the congregation's boundary — the branch's. */}
            <WholeMapButton
              rows={(listQ.data ?? []).filter((r) => r.category === cat)}
              boundary={boundaryQ.data}
              style={s.campaignBtn}
              textStyle={s.campaignText}
            />
            {/* The service committee as well as the keepers (independent
                review, 17 November 2026): the list for the circuit
                overseer's visit. */}
            <Pressable
              onPress={() => router.push('/cart/territory-coverage')}
              style={s.campaignBtn}
              accessibilityRole="link"
            >
              <Ionicons name="time-outline" size={17} color={BRAND} />
              <Text style={s.campaignText}>{t('territories.coverage.longLink')}</Text>
            </Pressable>
            {a.keeps ? (
              <Pressable
                onPress={() => router.push('/cart/territory-boundary')}
                style={s.campaignBtn}
                accessibilityRole="link"
              >
                <Ionicons name="globe-outline" size={17} color={BRAND} />
                <Text style={s.campaignText}>{t('territories.boundary.title')}</Text>
              </Pressable>
            ) : null}
          </View>
          {a.keeps ? (
            // 12 November 2026: names on the S-13 are kept for this and the
            // last service year; the last year's go on the first day of the
            // next one. Said ahead, so a paper copy can still be printed.
            <Text style={s.retention}>
              {t('territories.s13.namesUntil', {
                year: `${serviceYearOf(today) - 2}/${String(serviceYearOf(today) - 1).slice(2)}`,
                date: new Date(`${serviceYearOf(today)}-09-01T12:00:00Z`).toLocaleDateString(i18n.language, {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                  timeZone: 'UTC',
                }),
              })}
            </Text>
          ) : null}

          <SegmentedControl<Filter>
            segments={[
              { key: 'attention', label: t('territories.filter.attention') },
              { key: 'held', label: t('territories.filter.held') },
              { key: 'free', label: t('territories.filter.free') },
              { key: 'all', label: t('territories.filter.all') },
            ]}
            value={filter}
            onChange={setFilter}
          />
          <View style={s.search}>
            <Ionicons name="search" size={16} color={MUTED} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('territories.overview.search')}
              placeholderTextColor="#94a3b8"
              style={s.searchInput}
            />
          </View>

          {filter !== 'attention' ? (
            <View style={s.sortRow}>
              <Text style={s.sortLabel}>{t('territories.overview.sortBy')}</Text>
              {(['age', 'number'] as Sort[]).map((k) => (
                <Pressable
                  key={k}
                  onPress={() => setSort(k)}
                  style={[s.sortChip, sort === k && s.sortChipOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: sort === k }}
                  aria-checked={sort === k}
                >
                  <Text style={[s.sortText, sort === k && s.sortTextOn]}>{t(`territories.overview.sort.${k}`)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {selected.size > 0 ? (
            <View style={s.bulk}>
              <Text style={s.bulkText}>{t('territories.overview.selected', { count: selected.size })}</Text>
              <Pressable onPress={() => setPrintIds([...selected])} style={s.bulkBtn} accessibilityRole="button">
                <Ionicons name="map-outline" size={15} color="#fff" />
                <Text style={s.bulkBtnText}>{t('territories.overview.printSelected')}</Text>
              </Pressable>
              <Pressable onPress={() => setSelected(new Set())} style={s.bulkClear} accessibilityRole="button">
                <Text style={s.bulkClearText}>{t('territories.overview.clearSelection')}</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={[cardStyles.card, s.listCard]}>
            {shown.map(({ row, tone }) => (
              <Row
                key={row.id}
                row={row}
                tone={tone}
                today={today}
                lang={i18n.language}
                recut={recutOf.get(row.id)}
                selected={selecting ? selected.has(row.id) : undefined}
                onToggle={selecting ? () => toggle(row.id) : undefined}
                onGive={a.keeps && !row.holder ? () => setGiving(row.id) : undefined}
                onHandOn={
                  a.keeps && row.holder?.handOnTo
                    ? () => {
                        setHandError(null);
                        setHanding(row);
                      }
                    : undefined
                }
              />
            ))}
            {shown.length === 0 ? (
              <Text style={s.empty}>
                {filter === 'attention' ? t('territories.overview.nothingDue') : t('territories.overview.none')}
              </Text>
            ) : null}
          </View>
          {a.keeps && (archivedQ.data?.length ?? 0) > 0 ? (
            <Pressable onPress={() => setShowArchived(true)} style={s.archivedLink} accessibilityRole="button">
              <Ionicons name="archive-outline" size={15} color={MUTED} />
              <Text style={s.archivedLinkText}>
                {t('territories.archived.link', { count: archivedQ.data?.length ?? 0 })}
              </Text>
            </Pressable>
          ) : null}
            </>
          )}
          {Platform.OS !== 'web' ? <Text style={s.next}>{t('territories.overview.mapOnWeb')}</Text> : null}
        </>
      )}
      {giving ? (
        <AssignSheet
          territoryId={giving}
          lastCompletedOn={listQ.data?.find((r) => r.id === giving)?.lastCompletedOn}
          visible
          onClose={() => setGiving(null)}
          onPrint={(id) => setPrintIds([id])}
        />
      ) : null}
      {printIds ? (
        <PrintMapSheet
          targets={(listQ.data ?? []).filter((r) => printIds.includes(r.id))}
          all={listQ.data ?? []}
          visible
          onClose={() => setPrintIds(null)}
        />
      ) : null}
      {campaign ? (
        <CampaignSheet rows={listQ.data ?? []} visible onClose={() => setCampaign(false)} />
      ) : null}
      {checksOpen ? (
        <ChecksSheet
          visible
          onClose={() => setChecksOpen(false)}
          checks={checksQ.data}
          gaps={gapsQ.data}
          rows={listQ.data ?? []}
          onShowOnMap={(spot) => {
            setChecksOpen(false);
            setSpotsShown(true);
            setMapPlace([spot.lon, spot.lat]);
            if (Platform.OS === 'web') {
              document.getElementById('territory-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }}
        />
      ) : null}
      <Dialog
        visible={!!handing}
        title={t('territories.handOn.title', { number: handing?.number ?? '' })}
        confirmLabel={t('territories.handOn.confirm')}
        onConfirm={() => handing && handOn.mutate(handing)}
        onCancel={() => setHanding(null)}
        pending={handOn.isPending}
      >
        <Text style={s.dialogText}>
          {t('territories.handOn.body', {
            from: handing?.holder?.name ?? '',
            to: handing?.holder?.handOnTo?.name ?? '',
          })}
        </Text>
        {handError ? <Text style={s.dialogError}>{handError}</Text> : null}
      </Dialog>
      <Sheet
        visible={showArchived}
        title={t('territories.archived.title')}
        onClose={() => setShowArchived(false)}
        variant={wide ? 'centered' : 'bottom'}
      >
        {(archivedQ.data ?? []).map((x) => (
          <Pressable
            key={x.id}
            onPress={() => {
              setShowArchived(false);
              router.push(`/cart/territory/${x.id}`);
            }}
            style={s.archRow}
            accessibilityRole="button"
          >
            <Text style={s.number}>
              {x.number}
              {x.locality ? <Text style={s.locality}> · {x.locality}</Text> : null}
            </Text>
            <Text style={s.meta}>
              {t('territories.archived.since', { date: formatDayShort(x.archivedAt.slice(0, 10), i18n.language) })}
            </Text>
          </Pressable>
        ))}
        <Text style={s.retention}>{t('territories.archived.hint')}</Text>
      </Sheet>
    </KeyboardScroll>
  );
}

function Tile({ value, label, tone }: { value: number; label: string; tone?: string }) {
  return (
    <View style={s.tile}>
      <Text style={[s.tileValue, tone ? { color: tone } : null]}>{value}</Text>
      <Text style={s.tileLabel}>{label}</Text>
    </View>
  );
}

function Row({
  row,
  tone,
  today,
  lang,
  selected,
  onToggle,
  onGive,
  onHandOn,
  recut,
}: {
  row: TerritoryRow;
  /** Decided in the re-cutting draft, not applied yet. */
  recut?: RecutWaiting;
  tone: TerritoryTone;
  today: string;
  lang: string;
  /** Set when several may be chosen at once. */
  selected?: boolean;
  onToggle?: () => void;
  onGive?: () => void;
  onHandOn?: () => void;
}) {
  const { t } = useTranslation();
  const h = row.holder;
  return (
    <Pressable
      onPress={() => router.push(`/cart/territory/${row.id}`)}
      style={({ pressed }) => [s.row, pressed && s.pressed]}
      accessibilityRole="button"
    >
      {onToggle ? (
        <Pressable
          onPress={onToggle}
          hitSlop={8}
          style={[s.check, selected && s.checkOn]}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: !!selected }}
          aria-checked={!!selected}
          accessibilityLabel={row.number}
        >
          {selected ? <Ionicons name="checkmark" size={13} color="#fff" /> : null}
        </Pressable>
      ) : null}
      <View style={[s.bar, { backgroundColor: TONE_COLOR[tone] }]} />
      <View style={{ flex: 1 }}>
        <Text style={s.number}>
          {row.number}
          {row.locality ? <Text style={s.locality}> · {row.locality}</Text> : null}
        </Text>
        <Text style={s.meta}>
          {h
            ? t('territories.row.held', {
                name: h.forGroupName ? `${h.forGroupName} · ${h.name}` : h.name,
                date: formatDayShort(h.assignedOn, lang),
              })
            : row.lastCompletedOn
              ? t('territories.row.free', { date: formatDayShort(row.lastCompletedOn, lang) })
              : t('territories.row.freeNever')}
        </Text>
        {h?.handOnTo ? (
          <Text style={s.handOnNote}>
            {t('territories.handOn.note', { name: h.handOnTo.name })}
          </Text>
        ) : null}
        {recut && !h ? (
          <Text style={s.recutNote}>
            {recut.hold
              ? t('territories.recut.apply.rowHeld')
              : recut.ready
                ? t(recut.kind === 'merge' ? 'territories.recut.apply.rowReadyJoin' : 'territories.recut.apply.rowReadyCut')
                : t(recut.kind === 'merge' ? 'territories.recut.apply.rowWaitJoin' : 'territories.recut.apply.rowWaitCut', {
                    free: recut.free,
                    total: recut.total,
                  })}
          </Text>
        ) : null}
      </View>
      {onHandOn ? (
        <Pressable onPress={onHandOn} style={s.give} accessibilityRole="button" hitSlop={6}>
          <Text style={s.giveText}>{t('territories.handOn.button')}</Text>
        </Pressable>
      ) : h?.dueOn ? (
        <Text style={[s.due, h.dueOn < today && { color: LATE_TEXT }]}>
          {t('territories.row.due', { date: formatDayShort(h.dueOn, lang) })}
        </Text>
      ) : onGive ? (
        <Pressable onPress={onGive} style={s.give} accessibilityRole="button" hitSlop={6}>
          <Text style={s.giveText}>{t('territories.overview.give')}</Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}

/** «октябрь» for '2026-10'. */
function monthName(month: string, lang: string): string {
  try {
    const name = new Date(`${month}-15T12:00:00Z`).toLocaleDateString(lang, {
      month: 'long',
      timeZone: 'UTC',
    });
    // It opens the line: «Октябрь: выдано…».
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return month;
  }
}

const s = StyleSheet.create({
  summary: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: LINE, paddingHorizontal: 14, paddingVertical: 10 },
  summaryText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: INK },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  campaignBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderColor: BRAND,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: '#fff',
  },
  campaignText: { fontFamily: 'Manrope_700Bold', fontSize: 13.5, color: BRAND },
  retention: { fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED, lineHeight: 16 },
  handOnNote: { fontFamily: 'Manrope_600SemiBold', fontSize: 12, color: '#c2410c', marginTop: 2 },
  recutNote: { fontFamily: 'Manrope_700Bold', fontSize: 12, color: '#b45309', marginTop: 2 },
  dialogText: { fontFamily: 'Manrope_500Medium', fontSize: 14, color: INK, lineHeight: 20 },
  dialogError: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c', marginTop: 8 },
  screen: { flex: 1, backgroundColor: '#f3f5f7' },
  content: { padding: 16, paddingBottom: 40, maxWidth: 960, width: '100%', alignSelf: 'center', gap: 12 },
  contentWide: { maxWidth: 1440 },
  cols: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  colList: { flex: 11, minWidth: 0, gap: 12 },
  colMap: { flex: 10, minWidth: 0, gap: 12 },
  sortRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  sortLabel: { fontFamily: 'Manrope_600SemiBold', fontSize: 12.5, color: MUTED, marginRight: 2 },
  sortChip: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: LINE, backgroundColor: '#fff' },
  sortChipOn: { backgroundColor: INK, borderColor: INK },
  sortText: { fontFamily: 'Manrope_600SemiBold', fontSize: 12.5, color: INK },
  sortTextOn: { color: '#fff' },
  bulk: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap', backgroundColor: INK, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  bulkText: { fontFamily: 'Manrope_700Bold', fontSize: 13.5, color: '#fff' },
  bulkBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  bulkBtnText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: '#fff' },
  bulkClear: { paddingHorizontal: 6, paddingVertical: 6 },
  bulkClearText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#cbd5e1' },
  check: { width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: '#cbd5e1', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  checkOn: { backgroundColor: BRAND, borderColor: BRAND },
  archivedLink: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4 },
  archivedLinkText: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: MUTED },
  archRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  head: {},
  kicker: { fontFamily: 'Manrope_800ExtraBold', fontSize: 11.5, letterSpacing: 1, color: '#15803d', textTransform: 'uppercase' },
  sub: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, color: MUTED, marginTop: 4 },
  mineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#ecfeff',
    borderColor: '#a5f3fc',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  mineText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: INK },
  deskBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: LINE,
  },
  recutBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: LINE,
    borderStyle: 'dashed',
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 10,
  },
  recutTitle: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: INK },
  deskIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: BRAND, alignItems: 'center', justifyContent: 'center' },
  deskTitle: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: INK },
  deskHint: { fontFamily: 'Manrope_600SemiBold', fontSize: 12.5, color: MUTED, marginTop: 1 },
  queueBtn: { borderColor: '#fcd34d', backgroundColor: '#fffbeb' },
  // Top left: «Фото» and the map's own note stand at the foot, «+ / −» at the right.
  fullBtn: {
    position: 'absolute',
    left: 10,
    top: 10,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: LINE,
  },
  fullText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: INK },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: -4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 3 },
  legendText: { fontFamily: 'Manrope_500Medium', fontSize: 12, color: MUTED },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { flexGrow: 1, flexBasis: 140, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: LINE, padding: 12 },
  tileValue: { fontFamily: 'Manrope_800ExtraBold', fontSize: 24, color: INK },
  tileLabel: { fontFamily: 'Manrope_600SemiBold', fontSize: 12, color: MUTED, marginTop: 2 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: LINE,
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: '#fff',
  },
  searchInput: { flex: 1, paddingVertical: 10, fontFamily: 'Manrope_500Medium', fontSize: 14, color: INK },
  listCard: { paddingVertical: 6, marginBottom: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  pressed: { opacity: 0.6 },
  bar: { width: 5, alignSelf: 'stretch', borderRadius: 3 },
  number: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: INK },
  locality: { fontFamily: 'Manrope_500Medium', color: MUTED },
  meta: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, marginTop: 2 },
  due: { fontFamily: 'Manrope_700Bold', fontSize: 12.5, color: MUTED },
  give: { borderWidth: 1, borderColor: BRAND, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  giveText: { fontFamily: 'Manrope_700Bold', fontSize: 12.5, color: BRAND },
  empty: { fontFamily: 'Manrope_500Medium', fontSize: 13, color: MUTED, paddingVertical: 12, textAlign: 'center' },
  next: { fontFamily: 'Manrope_500Medium', fontSize: 12.5, color: MUTED, textAlign: 'center' },
});
