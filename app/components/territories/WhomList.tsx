import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { extractErrorMessage, type TerritoryCandidates } from '../../lib/api';
import { daysBetween, formatDayShort } from '../../lib/territory-view';
import { NEAR_KM, OPEN_ROWS, kmWords, whomGroups, wholeMonths, type WhomGroupKey } from '../../lib/whom-to-give';
import { BRAND, INK, LINE } from '../reports/ReportBits';
import type { Candidate } from './PersonPicker';

/** A phrase that stands mid-line elsewhere, here a line of its own. */
const asLine = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Muted, but 4.5:1 on the sheet's grey as well as on white. */
const SOFT = '#526074';

/**
 * Whom to give a territory to (R-76, 27 December 2026; mockup «Кому выдать
 * участок»): who asks, who lives near, who has been without one the longest —
 * and only then the rest. «А–Я» gives the plain list back. The choice stays
 * the territory servant's; nobody is told anything here.
 */
export function WhomList({
  data,
  km,
  loading,
  error,
  chosen,
  onChoose,
}: {
  data: TerritoryCandidates | undefined;
  /** Kilometres by person; null — not for this reader, or not known now. */
  km: ReadonlyMap<string, number> | null;
  loading: boolean;
  error: unknown;
  chosen: string | null;
  onChoose: (p: Candidate) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [query, setQuery] = useState('');
  const [abc, setAbc] = useState(false);
  const [open, setOpen] = useState<Partial<Record<WhomGroupKey, boolean>>>({});
  const needle = query.trim().toLowerCase();
  const people = useMemo(
    () => (data?.people ?? []).filter((p) => !needle || p.name.toLowerCase().includes(needle)),
    [data, needle],
  );
  // A server that does not say who has been without one: the plain list.
  const plain = abc || !data?.recordsFrom;
  const groups = useMemo(() => whomGroups(people, km), [people, km]);
  const today = data?.today ?? '';

  const since = data?.recordsFrom ? formatDayShort(data.recordsFrom, lang) : '';
  const without = (p: Candidate) => {
    if (!p.lastEndedOn) return t('territories.assign.noRecord', { date: since });
    const n = wholeMonths(p.lastEndedOn, today);
    return n ? t('territories.assign.without', { count: n }) : t('territories.assign.withoutNew');
  };
  const lineOf = (p: Candidate, group: WhomGroupKey | null): string => {
    const holds = p.holds.length
      ? t('territories.assign.holds', { count: p.holds.length, list: p.holds.join(', ') }) +
        (p.overdue > 0 ? ` · ${t('territories.assign.overdue', { count: p.overdue })}` : '')
      : '';
    if (p.askedOn) {
      const n = daysBetween(p.askedOn, today);
      const asks = n > 0 ? t('territories.assign.asks', { count: n }) : t('territories.assign.asksToday');
      return holds ? `${asks} · ${holds}` : asks;
    }
    if (holds) return holds;
    if (!data?.recordsFrom) return t('territories.assign.holdsNone');
    // The group's own heading has said it for all of them.
    return group === 'none' ? '' : without(p);
  };

  const row = (p: Candidate, group: WhomGroupKey | null, first: boolean) => {
    const on = p.publisherId === chosen;
    const line = lineOf(p, group);
    const d = km?.get(p.publisherId);
    return (
      <Pressable
        key={p.publisherId}
        onPress={() => onChoose(p)}
        style={({ pressed }) => [s.person, !first && s.divided, on && s.personOn, pressed && !on && s.pressed]}
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        aria-checked={on}
      >
        <View style={s.who}>
          <Text style={s.name}>
            {p.name}
            {p.pioneer ? <Text style={s.pioneer}>  {t('territories.assign.pioneer')}</Text> : null}
          </Text>
          {line ? <Text style={[s.meta, p.overdue > 0 && s.metaDue]}>{line}</Text> : null}
          {p.hadThisOn ? (
            <Text style={s.meta}>
              {asLine(t('territories.assign.hadOn', { date: formatDayShort(p.hadThisOn, lang) }))}
            </Text>
          ) : null}
        </View>
        {d === undefined ? null : (
          <Text style={s.km}>
            {d === 0 ? t('territories.assign.livesHere') : t('territories.assign.km', { km: kmWords(d, lang) })}
          </Text>
        )}
        {on ? <Ionicons name="checkmark-circle" size={24} color={BRAND} /> : null}
      </Pressable>
    );
  };

  const hint = (key: WhomGroupKey): string =>
    key === 'near'
      ? t('territories.assign.groups.nearHint', { km: NEAR_KM })
      : key === 'free'
        ? t('territories.assign.groups.freeHint')
        : key === 'none'
          ? t('territories.assign.groups.noneHint')
          : '';

  return (
    <View style={s.wrap}>
      <View style={s.tools}>
        <View style={s.search}>
          <Ionicons name="search" size={17} color={SOFT} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t('territories.assign.search')}
            placeholderTextColor={SOFT}
            style={s.searchInput}
            autoCorrect={false}
            accessibilityLabel={t('territories.assign.search')}
          />
        </View>
        {data?.recordsFrom ? (
          <Pressable
            onPress={() => setAbc(!abc)}
            style={[s.abc, abc && s.abcOn]}
            accessibilityRole="switch"
            accessibilityState={{ checked: abc }}
            aria-checked={abc}
            accessibilityLabel={t('territories.assign.byName')}
          >
            <Text style={[s.abcText, abc && s.abcTextOn]}>{t('territories.assign.abc')}</Text>
          </Pressable>
        ) : null}
      </View>
      {loading ? (
        <ActivityIndicator color={BRAND} style={{ marginVertical: 28 }} />
      ) : error ? (
        <Text style={s.error}>{extractErrorMessage(error)}</Text>
      ) : people.length === 0 ? (
        <Text style={s.meta}>{t('territories.assign.nobody')}</Text>
      ) : plain ? (
        <View style={s.card}>{people.map((p, i) => row(p, null, i === 0))}</View>
      ) : (
        groups.map((g) => {
          // Whoever is chosen stays in sight, also in a folded group.
          const all = !!needle || !!open[g.key];
          const shown = g.people.filter((p, i) => all || i < OPEN_ROWS[g.key] || p.publisherId === chosen);
          const left = g.people.length - shown.length;
          return (
            <View key={g.key} style={s.group}>
              <View style={s.head}>
                <Text style={s.title} accessibilityRole="header">
                  {t(`territories.assign.groups.${g.key}`, { date: since })}
                  <Text style={s.count}> {g.people.length}</Text>
                </Text>
                {hint(g.key) ? <Text style={s.hint}>{hint(g.key)}</Text> : null}
              </View>
              <View style={s.card}>
                {shown.map((p, i) => row(p, g.key, i === 0))}
                {left > 0 ? (
                  <Pressable
                    onPress={() => setOpen({ ...open, [g.key]: true })}
                    style={({ pressed }) => [s.more, shown.length > 0 && s.divided, pressed && s.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={`${t(`territories.assign.groups.${g.key}`, { date: since })}: ${t('territories.assign.more', { count: left })}`}
                  >
                    <Text style={s.moreText}>
                      {shown.length ? t('territories.assign.more', { count: left }) : t('territories.assign.show')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 12, gap: 20 },
  tools: { flexDirection: 'row', gap: 8 },
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: LINE,
    borderRadius: 14,
    paddingHorizontal: 12,
    minHeight: 46,
    backgroundColor: '#fff',
  },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 10, fontFamily: 'Manrope_500Medium', fontSize: 16, color: INK },
  abc: {
    minWidth: 58,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: LINE,
    backgroundColor: '#fff',
  },
  abcOn: { backgroundColor: BRAND, borderColor: BRAND },
  abcText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: '#334155' },
  abcTextOn: { color: '#fff' },
  group: { gap: 8 },
  head: { paddingHorizontal: 4, gap: 1 },
  title: { fontFamily: 'Manrope_800ExtraBold', fontSize: 16, lineHeight: 22, color: INK },
  count: { fontFamily: 'Manrope_600SemiBold', color: SOFT },
  hint: { fontFamily: 'Manrope_500Medium', fontSize: 13, lineHeight: 18, color: SOFT },
  card: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: LINE, overflow: 'hidden' },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  divided: { borderTopWidth: 1, borderTopColor: '#e9eef3' },
  personOn: { backgroundColor: '#e3f4f8' },
  pressed: { backgroundColor: '#f1f5f9' },
  who: { flex: 1, minWidth: 0, gap: 1 },
  name: { fontFamily: 'Manrope_700Bold', fontSize: 15.5, lineHeight: 21, color: INK },
  pioneer: { fontFamily: 'Manrope_800ExtraBold', fontSize: 10.5, color: '#15703a', letterSpacing: 0.5 },
  meta: { fontFamily: 'Manrope_500Medium', fontSize: 13.5, lineHeight: 19, color: SOFT },
  metaDue: { color: '#b0420c' },
  km: { fontFamily: 'Manrope_700Bold', fontSize: 13.5, lineHeight: 19, color: '#0b6075' },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  moreText: { fontFamily: 'Manrope_700Bold', fontSize: 14, color: BRAND },
  error: { fontFamily: 'Manrope_600SemiBold', fontSize: 13, color: '#b91c1c' },
});
