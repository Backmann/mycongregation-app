#!/usr/bin/env node
/**
 * Dates, times and numbers are written in the APP's language, not the
 * phone's.
 *
 * `toLocaleDateString(undefined, …)` (or `[]`, or nothing) takes the device's
 * language. On 19 December 2026 the German walk on a phone set to Russian
 * showed «erfasst von … · 2 дек.» on the group reports, and the Memorial's day
 * came out as «воскресенье, 28 марта». Every such call names the language:
 * `getCurrentLanguage()` from lib/i18n, or the `lang` a screen already has.
 *
 * Allowed: `Intl.DateTimeFormat().resolvedOptions()` — reading the device's
 * time zone, where no words are written.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return [];
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

// A call whose first argument is missing, undefined or an empty list.
const NO_LANGUAGE = [
  /\.toLocale(?:Date|Time)?String\(\s*(?:undefined|\[\s*\])?\s*[,)]/g,
  /\bIntl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat|ListFormat|PluralRules)\(\s*(?:undefined|\[\s*\])?\s*[,)]/g,
];
const ALLOWED = /\bIntl\.DateTimeFormat\(\s*\)\s*\.resolvedOptions\(\)\s*\.timeZone/;

export function findIn(text) {
  const out = [];
  // Comments may quote the bad form; judge code only.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/[^\n]*/g, (m, p) => p + ' '.repeat(m.length - p.length));
  for (const re of NO_LANGUAGE) {
    for (const m of code.matchAll(re)) {
      if (ALLOWED.test(code.slice(m.index, m.index + 80))) continue;
      const line = code.slice(0, m.index).split('\n').length;
      out.push({ line, what: m[0].replace(/\s+/g, ' ') });
    }
  }
  return out;
}

// The rule itself, tried on samples first.
const SAMPLES = [
  ['d.toLocaleDateString(undefined, { month: "short" })', 1],
  ['d.toLocaleDateString([], { month: "short" })', 1],
  ['d.toLocaleTimeString()', 1],
  ['n.toLocaleString( )', 1],
  ['new Intl.DateTimeFormat(undefined, { month: "long" })', 1],
  ['d.toLocaleDateString(\n  undefined,\n  { month: "long" })', 1],
  ['d.toLocaleDateString(getCurrentLanguage(), { month: "short" })', 0],
  ['d.toLocaleDateString(lang, { month: "short" })', 0],
  ['Intl.DateTimeFormat().resolvedOptions().timeZone', 0],
  ['// was: d.toLocaleDateString(undefined, {})', 0],
];
let bad = 0;
for (const [src, want] of SAMPLES) {
  if (findIn(src).length !== want) {
    console.error(`✗ the rule misjudges: ${JSON.stringify(src)} (want ${want}, got ${findIn(src).length})`);
    bad++;
  }
}

const found = [];
for (const dir of ['app', 'components', 'lib']) {
  for (const f of files(join(ROOT, dir))) {
    for (const x of findIn(readFileSync(f, 'utf8'))) found.push(`${relative(ROOT, f)}:${x.line}: ${x.what}`);
  }
}
if (found.length) {
  console.error(`✗ A date, time or number written in the phone's language, not the app's (${found.length}):`);
  for (const f of found) console.error('  • ' + f);
  console.error('  Name the language: getCurrentLanguage() from lib/i18n, or the screen\'s own lang.');
  bad++;
}
if (bad) process.exit(1);
console.log('✓ Dates, times and numbers: always in the app\'s language');
