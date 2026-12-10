/**
 * A month as it follows «с» / «за»: «ноября 2026» in Russian — the form a
 * month takes after a day number, so the language gives it to us; «November
 * 2026» in English and German (R-41). `ym` is YYYY-MM or YYYY-MM-DD.
 */
export function monthGenitive(ym: string, lang: string): string {
  const [y, m] = ym.slice(0, 7).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 15, 12));
  const word = d
    .toLocaleDateString(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' })
    .replace(/[\d.,\s]+/g, ' ')
    .trim();
  return `${word} ${y}`;
}

/**
 * «ноябрь 2026» — the month as a name, with its year and without the «г.»
 * Russian adds, which doubles the full stop at the end of a sentence.
 */
export function monthYear(ym: string, lang: string): string {
  const [y, m] = ym.slice(0, 7).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 15, 12));
  const word = d.toLocaleDateString(lang, { month: 'long', timeZone: 'UTC' });
  return `${word} ${y}`;
}
