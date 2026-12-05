import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { specialEventsApi } from '../../../lib/api';
import { mayKeepEvent } from '../../../lib/event-view';
import { usePermissions } from '../../../lib/permissions';
import { useMayOpen } from '../../../lib/useMayOpen';
import { useTranslation } from 'react-i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  CLEANING_FREQUENCIES,
  CLEANING_ZONES,
  CleaningFrequency,
  CleaningZone,
  IMPORTANT,
  allSteps,
  hasFreq,
  stepsFor,
} from '../../../lib/cleaning-guide';
import { useGuideImages } from '../../../lib/guide-images';
import { Toast } from '../../../components/ErrorToast';
import { formatDateISO, startOfWeekMonday } from '../../../lib/dates';

const INK = '#0f172a';
const MUTED = '#64748b';
const BRAND = '#0369a1';
/** The tools band's height: the cards' small objects stay legible. */
const TOOLS_H = 120;

const DIRECTIONS: { key: string; icon: string }[] = [
  { key: 'topDown', icon: 'arrow-down-outline' },
  { key: 'outsideIn', icon: 'contract-outline' },
  { key: 'cleanToDirty', icon: 'arrow-forward-outline' },
];
const PRINCIPLE_ITEMS = ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7'] as const;
const SAFETY_ITEMS = ['i1', 'i2', 'i3', 'i4', 'i5'] as const;

/**
 * «Как убирать» (cleaning R-07…R-10, 5 December 2026) — a checklist of one
 * kind of cleaning, zone by zone, with the job cards' pictures large enough
 * to clean by. The pictures stood in frames twice their height, the tools as
 * a thin strip in an empty square («криво», Lionel); now each step is a full
 * square tile, the tools a band across the card, and a tap opens the step
 * on the whole screen.
 *
 * Marks «сделано» stay on this phone, for this week and this cleaning.
 */
export default function CleaningGuideScreen() {
  const { t } = useTranslation();
  const { freq: asked } = useLocalSearchParams<{ freq?: string }>();
  const [freq, setFreq] = useState<CleaningFrequency>(
    CLEANING_FREQUENCIES.includes(asked as CleaningFrequency)
      ? (asked as CleaningFrequency)
      : 'weekly',
  );
  const images = useGuideImages();
  const zones = CLEANING_ZONES.filter((z) => hasFreq(z, freq));
  const steps = useMemo(() => allSteps(freq), [freq]);

  // Marks of this week and this cleaning, kept on the device only.
  const storeKey = `cleaning-marks:${freq}:${formatDateISO(startOfWeekMonday(new Date()))}`;
  const [done, setDone] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(storeKey)
      .then((v) => live && setDone(new Set(v ? (JSON.parse(v) as string[]) : [])))
      .catch(() => live && setDone(new Set()));
    return () => {
      live = false;
    };
  }, [storeKey]);
  const toggle = (name: string, on?: boolean) =>
    setDone((cur) => {
      const next = new Set(cur);
      const want = on ?? !next.has(name);
      if (want) next.add(name);
      else next.delete(name);
      AsyncStorage.setItem(storeKey, JSON.stringify([...next])).catch(() => {});
      return next;
    });

  const [viewer, setViewer] = useState<number | null>(null);
  const openStep = (name: string) => setViewer(steps.findIndex((s) => s.name === name));

  const doneCount = steps.filter((s) => done.has(s.name)).length;

  return (
    <View style={st.screen}>
      <ScrollView contentContainerStyle={st.content}>
        <View style={st.column}>
          <View style={st.segment} accessibilityRole="tablist">
            {CLEANING_FREQUENCIES.map((f) => {
              const on = f === freq;
              return (
                <Pressable
                  key={f}
                  onPress={() => setFreq(f)}
                  style={[st.segBtn, on && st.segOn]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  aria-selected={on}
                >
                  <Text style={[st.segText, on && st.segTextOn]} numberOfLines={1}>
                    {t(`cleaningGuide.kind.${f}`)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {freq === 'yearly' ? <NextGeneral /> : null}

          <View style={st.summary}>
            <Text style={st.summaryTitle}>{t(`cleaningGuide.kindTitle.${freq}`)}</Text>
            <Text style={st.summaryText}>
              {t('cleaningGuide.summary', { zones: zones.length, steps: steps.length })}
            </Text>
            <View style={st.progressTrack}>
              <View
                style={[
                  st.progressFill,
                  { width: `${steps.length ? Math.round((doneCount / steps.length) * 100) : 0}%` },
                ]}
              />
            </View>
            <Text style={st.progressText}>
              {t('cleaningGuide.progress', { done: doneCount, total: steps.length })}
            </Text>
          </View>

          <Text style={st.sectionLabel}>{t('cleaningGuide.important')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.importantRow}>
            {IMPORTANT.map((it) => (
              <View key={it.image} style={st.importantCard}>
                <View style={st.importantPic}>
                  <Pic uri={images.uri(it.image)} style={st.importantImg} />
                </View>
                <Text style={st.importantText}>{t(`cleaningGuide.${it.key}`)}</Text>
              </View>
            ))}
          </ScrollView>

          {images.failed ? <Text style={st.warn}>{t('cleaningGuide.picturesFailed')}</Text> : null}

          {zones.map((z) => (
            <ZoneCard
              key={z.id}
              zone={z}
              freq={freq}
              uri={images.uri}
              done={done}
              onToggle={toggle}
              onOpen={openStep}
              steps={steps}
            />
          ))}

          <View style={st.block}>
            <Text style={st.blockTitle}>{t('cleaningGuide.directions.title')}</Text>
            {DIRECTIONS.map((d) => (
              <View key={d.key} style={st.listRow}>
                <Ionicons name={d.icon as never} size={16} color={BRAND} />
                <Text style={st.listText}>{t(`cleaningGuide.directions.${d.key}`)}</Text>
              </View>
            ))}
          </View>
          <View style={st.block}>
            <Text style={st.blockTitle}>{t('cleaningGuide.principles.title')}</Text>
            {PRINCIPLE_ITEMS.map((k) => (
              <View key={k} style={st.listRow}>
                <Ionicons name="checkmark-circle" size={16} color="#16a34a" />
                <Text style={st.listText}>{t(`cleaningGuide.principles.${k}`)}</Text>
              </View>
            ))}
          </View>
          <View style={st.block}>
            <Text style={st.blockTitle}>{t('cleaningGuide.safety.title')}</Text>
            {SAFETY_ITEMS.map((k) => (
              <View key={k} style={st.listRow}>
                <Ionicons name="alert-circle" size={16} color="#d97706" />
                <Text style={st.listText}>{t(`cleaningGuide.safety.${k}`)}</Text>
              </View>
            ))}
          </View>
          <View style={st.block}>
            <Text style={st.blockTitle}>{t('cleaningGuide.intro.title')}</Text>
            <Text style={st.listText}>{t('cleaningGuide.intro.text')}</Text>
          </View>
        </View>
      </ScrollView>

      <StepViewer
        index={viewer}
        steps={steps}
        uri={images.uri}
        done={done}
        onClose={() => setViewer(null)}
        onMove={setViewer}
        onDone={(name) => toggle(name, true)}
      />
    </View>
  );
}

/**
 * «Ближайшая: …» on the general cleaning's tab (cleaning R-11): the guide
 * knows the event it is the checklist of. Nothing set — whoever keeps it is
 * offered to set one.
 */
function NextGeneral() {
  const { t, i18n } = useTranslation();
  const perms = usePermissions();
  const mayOpen = useMayOpen();
  const q = useQuery({
    queryKey: ['special-events', 'all'],
    queryFn: () => specialEventsApi.list({ all: true }),
    staleTime: 5 * 60 * 1000,
  });
  const today = formatDateISO(new Date());
  const next = (q.data ?? [])
    .filter(
      (e) =>
        e.type === 'general_cleaning' &&
        !e.deletedAt &&
        (e.endDate ?? e.date).slice(0, 10) >= today,
    )
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const mayPlan = mayOpen('/special-events/new') && mayKeepEvent(perms, 'general_cleaning');
  if (!next && !mayPlan) return null;
  const when = next
    ? [
        new Date(`${next.date.slice(0, 10)}T12:00:00`).toLocaleDateString(i18n.language, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        }),
        next.time?.trim() || null,
      ]
        .filter(Boolean)
        .join(', ')
    : null;
  return (
    <Pressable
      style={({ pressed }) => [st.nextGeneral, pressed && { opacity: 0.85 }]}
      onPress={() =>
        router.push(
          (next ? `/special-events/${next.id}` : '/special-events/new?kind=general_cleaning') as never,
        )
      }
      accessibilityRole="link"
    >
      <Ionicons name="calendar-outline" size={20} color="#047857" />
      <View style={{ flex: 1 }}>
        <Text style={st.nextLabel}>
          {next ? t('cleaningGuide.nextGeneral') : t('cleaningGuide.noGeneral')}
        </Text>
        {when ? <Text style={st.nextWhen}>{when}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color="#047857" />
    </Pressable>
  );
}

/** A picture by its signed address; a quiet placeholder until it is there. */
function Pic({ uri, style }: { uri: string | null; style: object }) {
  const [failed, setFailed] = useState(false);
  if (!uri || failed) {
    return (
      <View style={[style, st.picEmpty]}>
        {!uri && !failed ? <ActivityIndicator color="#cbd5e1" /> : <Ionicons name="image-outline" size={24} color="#cbd5e1" />}
      </View>
    );
  }
  return <Image source={{ uri }} style={style} resizeMode="contain" onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
}

function ZoneCard({
  zone,
  freq,
  uri,
  done,
  onToggle,
  onOpen,
  steps,
}: {
  zone: CleaningZone;
  freq: CleaningFrequency;
  uri: (name: string) => string | null;
  done: Set<string>;
  onToggle: (name: string) => void;
  onOpen: (name: string) => void;
  steps: { name: string }[];
}) {
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const { base, extra } = stepsFor(zone, freq);
  const all = [...base, ...extra];
  const left = all.filter((s) => !done.has(s)).length;
  // Two tiles a row where there is room; on a phone one, large.
  const twoUp = width >= 720;

  const tile = (name: string, i: number) => {
    const on = done.has(name);
    const number = i + 1;
    return (
      <View key={name} style={[st.tile, twoUp && st.tileHalf, on && st.tileDone]}>
        <Pressable onPress={() => onOpen(name)} accessibilityRole="imagebutton" accessibilityLabel={t(`cleaningGuide.captions.${name}`)}>
          <Pic uri={uri(name)} style={st.tileImg} />
        </Pressable>
        <View style={st.tileFoot}>
          <View style={[st.num, { backgroundColor: zone.color }]}>
            <Text style={st.numText}>{number}</Text>
          </View>
          <Text style={st.caption}>{t(`cleaningGuide.captions.${name}`)}</Text>
          <Pressable
            onPress={() => onToggle(name)}
            hitSlop={10}
            style={[st.check, on && { backgroundColor: '#16a34a', borderColor: '#16a34a' }]}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            aria-checked={on}
            accessibilityLabel={t('cleaningGuide.markDone')}
          >
            {on ? <Ionicons name="checkmark" size={16} color="#fff" /> : null}
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <View style={st.zone}>
      <View style={[st.zoneHead, { backgroundColor: zone.tint, borderBottomColor: zone.color }]}>
        <View style={[st.dot, { backgroundColor: zone.color }]} />
        <Ionicons name={zone.icon as never} size={18} color={zone.color} />
        <Text style={st.zoneTitle}>{t(`cleaningGuide.categories.${zone.id}`)}</Text>
        <Text style={[st.zoneLeft, { color: zone.color }]}>
          {left ? t('cleaningGuide.left', { count: left }) : t('cleaningGuide.zoneDone')}
        </Text>
      </View>
      <View style={st.zoneBody}>
        <View style={[st.cloth, { borderColor: zone.color }]}>
          <Ionicons name="color-fill-outline" size={16} color={zone.color} />
          <Text style={st.clothText}>{t(`cleaningGuide.cloth.${zone.cloth}`)}</Text>
        </View>
        <Text style={st.sectionLabel}>{t('cleaningGuide.materials')}</Text>
        {/* The tools large enough to tell apart: on a phone the band
            scrolls sideways at a readable height instead of shrinking. */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={st.tools}>
          <Pic
            uri={uri(`${zone.id}-tools`)}
            style={{ height: TOOLS_H, width: Math.max(TOOLS_H * zone.toolsAspect, 0) }}
          />
        </ScrollView>
        <View style={st.tiles}>{base.map((s, i) => tile(s, i))}</View>
        {extra.length ? (
          <>
            <View style={st.extraHead}>
              <Ionicons name="add-circle-outline" size={16} color={BRAND} />
              <Text style={st.extraText}>{t('cleaningGuide.yearlyExtra')}</Text>
            </View>
            <View style={st.tiles}>{extra.map((s, i) => tile(s, base.length + i))}</View>
          </>
        ) : null}
      </View>
    </View>
  );
}

function StepViewer({
  index,
  steps,
  uri,
  done,
  onClose,
  onMove,
  onDone,
}: {
  index: number | null;
  steps: { zone: CleaningZone; name: string }[];
  uri: (name: string) => string | null;
  done: Set<string>;
  onClose: () => void;
  onMove: (i: number) => void;
  onDone: (name: string) => void;
}) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  if (index === null || index < 0 || !steps[index]) return null;
  const s = steps[index];
  const inZone = steps.filter((x) => x.zone.id === s.zone.id);
  const pos = inZone.findIndex((x) => x.name === s.name);
  const side = Math.min(width - 32, height - 280, 720);
  const last = index >= steps.length - 1;
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} transparent={false}>
      <View style={st.viewer}>
        <View style={st.viewerHead}>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.close')}>
            <Ionicons name="close" size={28} color="#fff" />
          </Pressable>
          <Text style={st.viewerTitle} numberOfLines={1}>
            {t(`cleaningGuide.categories.${s.zone.id}`)} · {t('cleaningGuide.stepOf', { n: pos + 1, total: inZone.length })}
          </Text>
        </View>
        <View style={st.viewerPicWrap}>
          <Pic uri={uri(s.name)} style={[st.viewerPic, { width: side, height: side }]} />
        </View>
        <View style={st.viewerFoot}>
          <Text style={st.viewerCaption}>{t(`cleaningGuide.captions.${s.name}`)}</Text>
          <View style={st.viewerBtns}>
            <Pressable
              disabled={index === 0}
              onPress={() => onMove(index - 1)}
              style={[st.viewerBack, index === 0 && { opacity: 0.35 }]}
              accessibilityRole="button"
            >
              <Text style={st.viewerBackText}>‹ {t('cleaningGuide.back')}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                onDone(s.name);
                if (last) onClose();
                else onMove(index + 1);
              }}
              style={st.viewerDone}
              accessibilityRole="button"
            >
              <Text style={st.viewerDoneText}>
                {done.has(s.name) && !last ? t('cleaningGuide.next') : t('cleaningGuide.doneNext')}
              </Text>
            </Pressable>
          </View>
        </View>
        <Toast layer />
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f3f5f7' },
  content: { padding: 16, paddingBottom: 48, alignItems: 'center' },
  column: { width: '100%', maxWidth: 820, gap: 14 },
  segment: { flexDirection: 'row', backgroundColor: '#e2e8f0', borderRadius: 12, padding: 4, gap: 4 },
  segBtn: { flex: 1, minHeight: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  segOn: { backgroundColor: '#fff', shadowColor: INK, shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segText: { fontFamily: 'Manrope_700Bold', fontSize: 13, color: MUTED },
  segTextOn: { fontFamily: 'Manrope_800ExtraBold', color: BRAND },
  summary: { backgroundColor: '#fff', borderRadius: 18, padding: 16, gap: 6 },
  nextGeneral: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderLeftWidth: 5,
    borderLeftColor: '#10b981',
  },
  nextLabel: { fontFamily: 'Manrope_800ExtraBold', fontSize: 12, color: '#047857', letterSpacing: 0.5, textTransform: 'uppercase' },
  nextWhen: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15.5, color: INK, marginTop: 2 },
  summaryTitle: { fontFamily: 'Manrope_800ExtraBold', fontSize: 19, color: INK },
  summaryText: { fontFamily: 'Manrope_500Medium', fontSize: 14, color: '#334155', lineHeight: 20 },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: '#e2e8f0', overflow: 'hidden', marginTop: 4 },
  progressFill: { height: 8, borderRadius: 4, backgroundColor: '#16a34a' },
  progressText: { fontFamily: 'Manrope_600SemiBold', fontSize: 12.5, color: MUTED },
  sectionLabel: { fontFamily: 'Manrope_800ExtraBold', fontSize: 12, color: '#475569', letterSpacing: 0.6, textTransform: 'uppercase' },
  importantRow: { gap: 10, paddingRight: 8 },
  importantCard: { width: 116, backgroundColor: '#fff', borderRadius: 14, padding: 8, gap: 6, alignItems: 'center' },
  importantPic: { width: 96, height: 72, alignItems: 'center', justifyContent: 'center' },
  importantImg: { width: 96, height: 72 },
  importantText: { fontFamily: 'Manrope_600SemiBold', fontSize: 12, color: INK, textAlign: 'center', lineHeight: 16 },
  warn: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b45309' },
  zone: { backgroundColor: '#fff', borderRadius: 18, overflow: 'hidden', shadowColor: INK, shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  zoneHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 3 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  zoneTitle: { flex: 1, fontFamily: 'Manrope_800ExtraBold', fontSize: 16, color: INK },
  zoneLeft: { fontFamily: 'Manrope_700Bold', fontSize: 12.5 },
  zoneBody: { padding: 14, gap: 12 },
  cloth: { flexDirection: 'row', alignItems: 'center', gap: 8, borderLeftWidth: 4, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: '#f8fafc', borderRadius: 8 },
  clothText: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 13.5, color: INK },
  tools: { borderRadius: 12, borderWidth: 1, borderColor: '#f1f5f9', backgroundColor: '#fff', padding: 6 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { width: '100%', borderRadius: 16, borderWidth: 1, borderColor: '#e2e8f0', overflow: 'hidden', backgroundColor: '#fff' },
  tileHalf: { width: '48.5%' },
  tileDone: { borderColor: '#86efac' },
  tileImg: { width: '100%', aspectRatio: 1, backgroundColor: '#fff' },
  tileFoot: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  num: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  numText: { color: '#fff', fontFamily: 'Manrope_800ExtraBold', fontSize: 13.5 },
  caption: { flex: 1, fontFamily: 'Manrope_600SemiBold', fontSize: 14.5, lineHeight: 20, color: INK },
  check: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: '#cbd5e1', alignItems: 'center', justifyContent: 'center' },
  extraHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  extraText: { fontFamily: 'Manrope_800ExtraBold', fontSize: 13, color: BRAND },
  picEmpty: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#f8fafc' },
  block: { backgroundColor: '#fff', borderRadius: 18, padding: 16, gap: 10 },
  blockTitle: { fontFamily: 'Manrope_800ExtraBold', fontSize: 15, color: INK },
  listRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  listText: { flex: 1, fontFamily: 'Manrope_500Medium', fontSize: 14, lineHeight: 20, color: '#334155' },
  viewer: { flex: 1, backgroundColor: '#0b1220' },
  viewerHead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  viewerTitle: { flex: 1, color: '#fff', fontFamily: 'Manrope_800ExtraBold', fontSize: 16 },
  viewerPicWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  viewerPic: { borderRadius: 18, backgroundColor: '#fff' },
  viewerFoot: { padding: 20, gap: 14 },
  viewerCaption: { color: '#e2e8f0', fontFamily: 'Manrope_600SemiBold', fontSize: 16, lineHeight: 23 },
  viewerBtns: { flexDirection: 'row', gap: 10 },
  viewerBack: { flex: 1, minHeight: 50, borderRadius: 12, borderWidth: 1.5, borderColor: '#475569', alignItems: 'center', justifyContent: 'center' },
  viewerBackText: { color: '#fff', fontFamily: 'Manrope_700Bold', fontSize: 15 },
  viewerDone: { flex: 1.4, minHeight: 50, borderRadius: 12, backgroundColor: '#16a34a', alignItems: 'center', justifyContent: 'center' },
  viewerDoneText: { color: '#fff', fontFamily: 'Manrope_800ExtraBold', fontSize: 15 },
});
