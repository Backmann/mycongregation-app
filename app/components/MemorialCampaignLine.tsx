import { Pressable, StyleSheet, Text, View } from 'react-native';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';
import { addDaysISO } from '../lib/event-view';
import { useMayOpen } from '../lib/useMayOpen';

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
  const day = dayjs(date).locale(i18n.language).format('dddd, D MMMM YYYY');
  const start = addDaysISO(date, -CAMPAIGN_DAYS_BEFORE);
  const href =
    `/special-events/new?kind=campaign&date=${start}&endDate=${date}` +
    `&title=${encodeURIComponent(t('tasks.memorialCampaign.eventTitle'))}`;
  return (
    <View style={styles.box}>
      <Text style={styles.muted}>{t('tasks.memorialCampaign.body', { day })}</Text>
      {/* Only for whoever the form lets in: a door it would not open is
          not shown. */}
      {mayOpen('/special-events/new') ? (
        <Pressable
          onPress={() => router.push(href as never)}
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
