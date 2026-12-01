/**
 * «Другое» that is really one of the kinds (1 December 2026, events review).
 *
 * Half the events on the live site were «Другое»: cleanings, campaigns, a
 * pioneer school, a meeting with the pioneers — made before those kinds
 * existed, or by someone who did not look for them. Such an event does not
 * do what its kind does: a «Уборка перед Вечерей» saved as «Другое» was not in
 * «Уборка», the announcements did not pick it up, and the cleaning
 * coordinator could not keep it.
 *
 * So the form reads the title of an «Другое» and, when it names a kind, offers
 * that kind in one tap. A hint, never a change: the person decides.
 *
 * ORDER MATTERS. A title can name two things — «Уборка перед Вечерей» is a
 * cleaning, «Кампания приглашений на Вечерю» a campaign — so what is done
 * comes before the occasion it is done for. Things that sound like a kind but
 * live elsewhere give no hint: the Pioneer Service School has its own
 * section, the yearly meeting of the elders with the pioneers (S-211) too.
 */

/** Letters of a word: a pattern must not stop inside one («вечер» ≠ «вечеря»). */
// cyrillic-ok: the letters of a word in the three languages, not text.
const END = '(?![a-zа-яёäöüß])';

const RULES: readonly [kind: string, pattern: RegExp][] = [
  ['general_cleaning', /уборк|grundreinigung|reinigung|cleaning/i],
  ['campaign', /кампани|aktion|campaign/i],
  [
    'kingdom_ministry_school_elders',
    /(школ[а-яё]* священного служения|königreichsdienstschule|kingdom ministry school)[^]*(старейшин|ältest|elder)/i,
  ],
  [
    'kingdom_ministry_school_servants',
    /(школ[а-яё]* священного служения|königreichsdienstschule|kingdom ministry school)[^]*(помощник|dienstamtgehilf|servant)/i,
  ],
  ['pioneer_special_meeting', /специальн[а-яё]* встреч[а-яё]* с пионерами|pioneer[a-z ]*special meeting|sonderzusammenkunft[a-zäöüß ]*pionier/i],
  ['regional_convention', /региональн[а-яё]* конгресс|regionalkongress|regional convention/i],
  ['circuit_assembly', /районн[а-яё]* конгресс|kreiskongress|circuit assembly/i],
  ['circuit_overseer_visit', /(визит|посещени[а-яё]*) районного|besuch des kreisaufsehers|circuit overseer/i],
  ['branch_representative_visit', /представител[а-яё]* филиала|zweigbüro|branch representative/i],
  // cyrillic-ok: the Russian name of the Memorial, read in a title.
  ['memorial', new RegExp(`вечер(я|и|ю|ей)${END}|gedächtnismahl|memorial`, 'i')],
];

/**
 * The kind an «Другое» title names, if any — and only one the person may give
 * an event (the cleaning coordinator keeps the general cleaning only).
 */
export function suggestKind(title: string, allowed: readonly string[]): string | null {
  const text = title.trim();
  if (!text) return null;
  for (const [kind, pattern] of RULES) {
    if (pattern.test(text)) return allowed.includes(kind) ? kind : null;
  }
  return null;
}
