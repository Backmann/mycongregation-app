#!/usr/bin/env node
/**
 * The rule the phone walk uses to find words that must never be on screen
 * (scripts/screen-text-defects.mjs): a translation key in place of its text,
 * or an unfilled {{slot}}. Checked here, on texts, without a phone.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { textDefects, keysOf } from './screen-text-defects.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ru = JSON.parse(readFileSync(join(ROOT, 'locales', 'ru.json'), 'utf8'));
const keys = keysOf(ru);
let bad = 0;
const expect = (what, texts, want) => {
  const got = textDefects(texts).length;
  if ((got > 0) !== want) {
    console.error(`✗ ${what}: ${want ? 'not caught' : 'false alarm'} — ${JSON.stringify(texts)}`);
    bad++;
  }
};

// A real key, plain and plural, is caught.
expect('a plain key', ['feed.collapse'], true);
const plural = [...keys].find((k) => /_(few|other)$/.test(k));
expect('a plural key', [plural], true);
expect('a plural key without its ending', [plural.replace(/_(few|other)$/, '')], true);
// An unfilled slot is caught.
expect('an unfilled slot', ['Ещё {{count}} ›'], true);
expect('a slot with spaces', ['до {{ date }}'], true);
// Ordinary text is not.
for (const t of ['mycongregation.org', 'v1.1.0 · 01a28ee6', 'Hamm-Mitte', 'Свернуть', '13–20 дек.  ·  ещё 2 дня', 'kontakt@example.org', 'Глава 3.14', '']) {
  expect(`plain text «${t}»`, [t], false);
}
// No Russian text with its slots filled reads as a key.
let values = 0;
(function walk(node) {
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') walk(v);
    else if (typeof v === 'string') {
      values++;
      const filled = v.replace(/\{\{\s*[\w.]+\s*\}\}/g, '1');
      if (textDefects([filled]).length) {
        console.error(`✗ a translation reads as a defect: «${filled.slice(0, 80)}»`);
        bad++;
      }
    }
  }
})(ru);

if (bad) process.exit(1);
console.log(`✓ Screen text defects: keys and unfilled slots caught; ${values} Russian texts and plain samples pass`);
