/**
 * «Войти на другом устройстве» (3 December 2026): a code made where one is
 * already signed in lets one in elsewhere, once, within ten minutes.
 *
 * What travels and how:
 * - the QR holds `https://mycongregation.org/code#K7QM-3XPD` — after the `#`,
 *   so the code never reaches a server's access log;
 * - from that page to the Android app, `mycongregation://code?c=K7QM3XPD` —
 *   the app's own scheme, already in app.json, so no new build is needed;
 * - typed by hand, in any case, with or without the dash, even on a Russian
 *   keyboard (the server forgives the same things).
 *
 * Imports nothing of ours, so the gate's checks can read it as it is.
 */

/** Russian letters that look like Latin ones, as a Russian keyboard types them. */
const TWINS: Record<string, string> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'H',
  Р: 'P',
  С: 'C',
  Т: 'T',
  Х: 'X',
  У: 'Y',
  З: '3',
};

/** The eight letters and digits alone, upper case, twins read as Latin. */
export function bareCode(input: string): string {
  return input
    .toUpperCase()
    .split('')
    .map((ch) => TWINS[ch] ?? ch)
    .join('')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

/** As it is shown and dictated: two halves of four. */
export function tidyCode(input: string): string {
  const bare = bareCode(input);
  return bare.length > 4 ? `${bare.slice(0, 4)}-${bare.slice(4)}` : bare;
}

export const SITE = 'https://mycongregation.org';

/** What the QR holds: the site's page for codes, the code after the `#`. */
export function codePageLink(code: string): string {
  return `${SITE}/code#${tidyCode(code)}`;
}

/** The Android app, opened on its own code page with the code filled in. */
export function appCodeLink(code: string): string {
  return `mycongregation://code?c=${bareCode(code)}`;
}

/** The code a page was opened with: `#K7QM-3XPD`, or `?c=` from the app link. */
export function codeFromAddress(hash: string, param: unknown): string {
  const fromParam = typeof param === 'string' ? bareCode(param) : '';
  if (fromParam.length === 8) return fromParam;
  const fromHash = bareCode(decodeURIComponent(hash.replace(/^#/, '')));
  return fromHash.length === 8 ? fromHash : '';
}

/** «9:41» — minutes and seconds left. */
export function timeLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
