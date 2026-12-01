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
 * Only a title that BEGINS with a kind's name gets a hint (below): «Уборка
 * перед Вечерей» begins as a cleaning, «Кампания приглашений на Вечерю» as a
 * campaign. Things that sound like a kind but live elsewhere give no hint:
 * the Pioneer Service School has its own section, the yearly meeting of the
 * elders with the pioneers (S-211) too.
 */

/**
 * A title BEGINS with the kind's name, in any of the three languages — it
 * does not merely mention it. «Приглашения на Вечерю», «Добровольцы на
 * региональный конгресс», «Brief vom Zweigbüro» or «Redaktion» name no kind
 * of event (independent review, 1 December 2026): one tap on such a hint
 * would turn a note into a convention that calls off the week's meetings.
 * The words that may come before the name: «Генеральная» and the like, kept
 * in each pattern.
 */
const at = (body: string) => new RegExp(`^\\s*(?:${body})`, 'i');

const RULES: readonly [kind: string, pattern: RegExp][] = [
  // cyrillic-ok: the kinds' names, read at the start of a title.
  ['general_cleaning', at('(генеральн[а-яё]* )?уборк|grundreinigung|reinigung|(general )?cleaning')],
  // cyrillic-ok: as above.
  ['campaign', at('кампани|kampagne|einladungsaktion|aktion|(invitation )?campaign')],
  [
    'kingdom_ministry_school_elders',
    // cyrillic-ok: as above.
    at('(школ[а-яё]* священного служения|königreichsdienstschule|kingdom ministry school)[^]*(старейшин|ältest|elder)'),
  ],
  [
    'kingdom_ministry_school_servants',
    // cyrillic-ok: as above.
    at('(школ[а-яё]* священного служения|königreichsdienstschule|kingdom ministry school)[^]*(помощник|dienstamtgehilf|servant)'),
  ],
  // cyrillic-ok: as above.
  ['pioneer_special_meeting', at('специальн[а-яё]* встреч[а-яё]* с пионерами|sonderzusammenkunft mit (den )?pionieren|special meeting with (the )?pioneers')],
  // cyrillic-ok: as above.
  ['regional_convention', at('региональн[а-яё]* конгресс|regionale?r? ?kongress|regional convention')],
  // cyrillic-ok: as above.
  ['circuit_assembly', at('районн[а-яё]* конгресс|kreiskongress|circuit assembly')],
  // cyrillic-ok: as above.
  ['circuit_overseer_visit', at('(визит|посещени[а-яё]*) районного|besuch des kreisaufsehers|kreisaufseherbesuch|circuit overseer(.s)? visit|visit of the circuit overseer')],
  // cyrillic-ok: as above.
  ['branch_representative_visit', at('(визит|посещени[а-яё]*) представител[а-яё]* филиала|besuch des zweigvertreters|branch representative(.s)? visit')],
  // cyrillic-ok: as above.
  // The Memorial's own name — not its campaign («Gedächtnismahl-Aktion»,
  // «Memorial invitation campaign»), which is a campaign.
  // cyrillic-ok: as above.
  ['memorial', at('(вечер(я|и|ю|ей)(?![-a-zа-яёäöüß])|gedächtnismahl(?![-a-zäöüß])|memorial(?![-a-z]))(?![^]*(campaign|aktion|kampagne|кампани))')],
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
