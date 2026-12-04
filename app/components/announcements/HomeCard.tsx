import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { announcementsApi, meApi } from '../../lib/api';
import { firstLine } from '../../lib/announcements';
import { useMayOpen } from '../../lib/useMayOpen';
import { ANN } from './ReadList';

/**
 * «Объявления · 3 · 1 письмо» for the chairman (R-01), INSIDE the meeting he
 * chairs — in «Ваше ближайшее» when it is his next thing, else in its row of
 * the two weeks (30 November 2026, Lionel: the card of its own above «Ваше
 * ближайшее» crowded Home; «Важно» went into its meeting the same way, R-13).
 *
 * Asked only by whoever holds a chairman's part in his own assignments — the
 * same list home already loads — so nobody else sends a request at all. A
 * meeting with nothing to announce shows nothing. The evening reminder with
 * the count (R-11) and the large list in «Ведение встречи» stay as they are.
 */
export function ChairAnnouncementsLine({
  kind,
  dateISO,
}: {
  kind: string;
  dateISO: string;
}) {
  const { t } = useTranslation();
  const mine = useQuery({ queryKey: ['me', 'assignments'], queryFn: () => meApi.assignments(), retry: false });
  const chairs = (mine.data?.items ?? []).some(
    (it) => it.kind === 'meeting' && (it.partKey === 'midweek_chairman' || it.partKey === 'weekend_chairman'),
  );
  const q = useQuery({
    queryKey: ['announcements', 'mine'],
    queryFn: () => announcementsApi.mine(),
    enabled: chairs,
    retry: false,
    staleTime: 60 * 1000,
  });
  const m = (q.data ?? []).find((x) => x.kind === kind && x.date === dateISO && x.items.length > 0);
  if (!m) return null;
  const letters = m.items.filter((a) => a.isLetter).length;
  return (
    <Pressable
      style={({ pressed }) => [s.line, pressed && { opacity: 0.7 }]}
      onPress={() =>
        router.push(`/announcements/meeting?week=${m.weekStartDate}&kind=${m.kind}` as never)
      }
      accessibilityRole="button"
    >
      <View style={s.icon}>
        <Ionicons name="megaphone-outline" size={16} color={ANN.fg} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.title}>
          {[
            t('announcements.home.title', { count: m.items.length }),
            // When in the meeting he reads them.
            t(`announcements.home.where.${m.kind}`),
            letters ? t('announcements.home.letters', { count: letters }) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {/* Whole, not cut at the window's edge: the first thing he is to say,
            and a line cut off mid-word reads as broken (screens CI, 4 December
            2026). A letter shows its title. */}
        <Text style={s.first}>
          {m.items[0].isLetter ? firstLine(m.items[0].text) : m.items[0].text}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={ANN.fg} />
    </Pressable>
  );
}

/**
 * What the writers have to decide (announcements R-09): suggestions not yet
 * added or let go, and taken texts whose event changed — this week or next.
 * Null when there is nothing, or the person does not write announcements.
 *
 * A line of «Нужно сделать» on Home since 30 November 2026 (Lionel): it was a
 * card of its own above «Ваше ближайшее», built first in step 2 because the
 * section was not yet used (26 November 2026), and it crowded the top of the
 * screen. The line stands first among the duties, so «ещё N» never hides it.
 */
export function useAnnouncementsToDecide(): { suggestions: number; stale: number } | null {
  const mayOpen = useMayOpen();
  const writer = mayOpen('/announcements');
  const q = useQuery({
    queryKey: ['announcements', 'suggestions', 'summary'],
    queryFn: () => announcementsApi.suggestionSummary(),
    enabled: writer,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const d = q.data;
  if (!writer || !d || (!d.suggestions && !d.stale)) return null;
  return { suggestions: d.suggestions ?? 0, stale: d.stale ?? 0 };
}

const s = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: ANN.bg,
  },
  icon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: ANN.fg },
  first: { fontFamily: 'Manrope_500Medium', fontSize: 13, color: '#334155' },
});
