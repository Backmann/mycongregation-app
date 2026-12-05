/**
 * The Kingdom Hall cleaning instructions (cleaning R-07…R-10, 5 December
 * 2026), as the job cards lay them out: six zones, each with its steps for
 * the cleaning after a meeting («jede ZSK»), the weekly one («Wöchentlich»)
 * and the general one («Jährlich»).
 *
 * The pictures are not in this repository (R-10): the server keeps them once
 * for the platform and hands out signed addresses (lib/guide-images.ts).
 * Here only their NAMES — `wc-weekly-2` — which are also the keys of the
 * captions under cleaningGuide.captions.
 *
 * The colour of a zone is not decoration: it is the colour of the bucket and
 * the cloths used there (sheet of rules, page 8) — red for the toilets,
 * yellow for the sanitary surfaces, blue for floors, furniture and glass,
 * green for the kitchen. Each zone says it in words too (R-09).
 */

export type CleaningFrequency = 'zsk' | 'weekly' | 'yearly';

export const CLEANING_FREQUENCIES: CleaningFrequency[] = ['zsk', 'weekly', 'yearly'];

export type ZoneId = 'wc' | 'sanitary' | 'floors' | 'furniture' | 'glass' | 'kitchen';
export type ClothColour = 'red' | 'yellow' | 'blue' | 'green';

export interface CleaningZone {
  id: ZoneId;
  /** The bucket's and the cloths' colour in the hall. */
  cloth: ClothColour;
  color: string;
  tint: string;
  icon: string; // Ionicons name
  /** Width / height of the zone's tools band (`<zone>-tools`). */
  toolsAspect: number;
  /** Picture names, in the order they are done. */
  steps: Partial<Record<CleaningFrequency, string[]>>;
}

const n = (zone: ZoneId, freq: CleaningFrequency, count: number) =>
  Array.from({ length: count }, (_, i) => `${zone}-${freq}-${i + 1}`);

export const CLEANING_ZONES: CleaningZone[] = [
  {
    id: 'wc',
    toolsAspect: 6.69,
    cloth: 'red',
    color: '#dc2626',
    tint: '#fef2f2',
    icon: 'water-outline',
    steps: { zsk: n('wc', 'zsk', 4), weekly: n('wc', 'weekly', 5) },
  },
  {
    id: 'sanitary',
    toolsAspect: 5.3,
    cloth: 'yellow',
    color: '#ca8a04',
    tint: '#fefce8',
    icon: 'hand-left-outline',
    steps: {
      zsk: n('sanitary', 'zsk', 3),
      weekly: n('sanitary', 'weekly', 4),
      yearly: n('sanitary', 'yearly', 3),
    },
  },
  {
    id: 'floors',
    toolsAspect: 4.53,
    cloth: 'blue',
    color: '#2563eb',
    tint: '#eff6ff',
    icon: 'grid-outline',
    steps: {
      zsk: n('floors', 'zsk', 3),
      // The weekly floor is the Russian card «Böden» in its order (R-07):
      // the mopping of every meeting, the vacuum of the week, then the tools.
      weekly: ['floors-zsk-1', 'floors-zsk-2', 'floors-weekly-1', 'floors-zsk-3'],
    },
  },
  {
    id: 'furniture',
    toolsAspect: 4.83,
    cloth: 'blue',
    color: '#2563eb',
    tint: '#eff6ff',
    icon: 'easel-outline',
    steps: {
      zsk: n('furniture', 'zsk', 4),
      weekly: n('furniture', 'weekly', 3),
      yearly: n('furniture', 'yearly', 4),
    },
  },
  {
    id: 'glass',
    toolsAspect: 5.7,
    cloth: 'blue',
    color: '#2563eb',
    tint: '#eff6ff',
    icon: 'browsers-outline',
    steps: { zsk: n('glass', 'zsk', 2), weekly: n('glass', 'weekly', 4) },
  },
  {
    id: 'kitchen',
    toolsAspect: 5.11,
    cloth: 'green',
    color: '#16a34a',
    tint: '#f0fdf4',
    icon: 'cafe-outline',
    steps: { weekly: n('kitchen', 'weekly', 3) },
  },
];

/**
 * The steps of one cleaning in one zone. The general cleaning is the weekly
 * one plus the yearly extras (R-07): `extra` holds those.
 */
export function stepsFor(
  zone: CleaningZone,
  freq: CleaningFrequency,
): { base: string[]; extra: string[] } {
  if (freq === 'yearly') return { base: zone.steps.weekly ?? [], extra: zone.steps.yearly ?? [] };
  return { base: zone.steps[freq] ?? [], extra: [] };
}

/** Whether a zone takes part in a given cleaning at all. */
export function hasFreq(zone: CleaningZone, freq: CleaningFrequency): boolean {
  const { base, extra } = stepsFor(zone, freq);
  return base.length + extra.length > 0;
}

/** «Important for everybody»: a picture of the rules sheet and its words. */
export const IMPORTANT: { image: string; key: string }[] = [
  { image: 'tech-4', key: 'safety.i1' },
  { image: 'tech-5', key: 'safety.i2' },
  { image: 'tech-8', key: 'principles.i3' },
  { image: 'tech-7', key: 'safety.i5' },
  { image: 'tech-12', key: 'principles.i1' },
  { image: 'tech-1', key: 'safety.i3' },
];

/** The steps of a cleaning, zone by zone — for counting and the viewer. */
export function allSteps(freq: CleaningFrequency): { zone: CleaningZone; name: string; extra: boolean }[] {
  return CLEANING_ZONES.flatMap((zone) => {
    const { base, extra } = stepsFor(zone, freq);
    return [
      ...base.map((name) => ({ zone, name, extra: false })),
      ...extra.map((name) => ({ zone, name, extra: true })),
    ];
  });
}
