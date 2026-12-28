import { useMemo } from 'react';
import { Platform } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { territoriesApi } from '../../lib/api';
import type { MapPoint } from './TerritoryMap';

/** The mark's colour, as on the map of a division. */
export const NO_CALL_COLOR = '#c2410c';

/**
 * The «не посещать» addresses as marks on a territory's map (29 December
 * 2026): a red «!» at each house, so that a door is not walked up to because
 * the list below the map was not read. An address the map does not know is
 * named so in the list. Only where a map is drawn; an older server has no
 * such answer, and then nothing is marked and nothing is said.
 */
export function useNoCallPlaces(territoryId: string | undefined, count: number) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['territories', 'no-call-places', territoryId, count],
    queryFn: () => territoriesApi.noCallPlaces(territoryId!),
    enabled: Platform.OS === 'web' && !!territoryId && count > 0,
    // The addresses are corrected on the same card: asked anew each time.
    staleTime: 0,
    retry: false,
  });
  const places = q.isError ? undefined : q.data;
  return useMemo(() => {
    const points: MapPoint[] = (places ?? []).flatMap((p) =>
      p.at.map(([lon, lat]) => ({
        label: '!',
        lon,
        lat,
        done: false,
        color: NO_CALL_COLOR,
        kind: 'nocall' as const,
      })),
    );
    // What the list says beside an address the map could not place, or not whole.
    const said = new Map(
      (places ?? [])
        .filter((p) => p.missing)
        .map((p) => [
          p.id,
          t(p.at.length ? 'territories.noCall.partlyOnMap' : 'territories.noCall.notOnMap'),
        ]),
    );
    return { points, said };
  }, [places, t]);
}
