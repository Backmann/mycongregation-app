import { Pressable, StyleSheet, Text, View } from 'react-native';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';
import { addDaysISO, mayKeepEvent } from '../lib/event-view';
import { formatDateISO } from '../lib/dates';
import { usePermissions } from '../lib/permissions';
import { useMayOpen } from '../lib/useMayOpen';
import { runtimePath, type RoutePath } from '../lib/route-path';

/** The campaign the form starts with: three weeks up to the Memorial (R-40). */
export const CAMPAIGN_DAYS_BEFORE = 21;

/**
 * «Кампания приглашения на Вечерю» (29 November 2026, Memorial R-40): what
 * the campaign does once it is an event, and the door to create it — the
 * form opens on the kind, three weeks up to the Memorial and the title, all
 * of it editable. The task closes itself once the campaign is there.
 */
export function MemorialCampaignLine({ date }: { date: string }) {
  const { t, i18n } = useTranslation();
  const mayOpen = useMayOpen();
  const perms = usePermissions();
  const day = dayjs(date).locale(i18n.language).format('dddd, D MMMM YYYY');
  // Three weeks up to the Memorial — but never a start already behind us:
  // opened late, the form would begin the campaign in the past and the
  // reminder the evening before its start would never come (review of
  // 29 November).
  const threeWeeks = addDaysISO(date, -CAMPAIGN_DAYS_BEFORE);
  const today = formatDateISO(new Date());
  const start = threeWeeks < today ? (today <= date ? today : date) : threeWeeks;
  const href = runtimePath(
    `${'/special-events/new' satisfies RoutePath}?kind=campaign&date=${start}&endDate=${date}` +
      `&title=${encodeURIComponent(t('tasks.memorialCampaign.eventTitle'))}`,
  );
  return (
    <View style={styles.box}>
      <Text style={styles.muted}>{t('tasks.memorialCampaign.body', { day })}</Text>
      {/* Only for whoever may keep a CAMPAIGN: the form opening is not
          enough — the council coordinator's assistant reaches the form and
          the server refuses him the campaign. */}
      {mayOpen('/special-events/new') && mayKeepEvent(perms, 'campaign') ? (
        <Pressable
          onPress={() => router.push(href)}
          hitSlop={6}
          accessibilityRole="link"
        >
          <Text style={styles.link}>{t('tasks.memorialCampaign.create')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6, marginTop: 4 },
  muted: { fontFamily: 'Manrope_400Regular', fontSize: 13, lineHeight: 19, color: '#475569' },
  link: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#2563eb' },
});
