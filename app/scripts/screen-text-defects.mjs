/**
 * Text on a screen that must never be seen: a translation key in place of
 * its text, or a placeholder left unfilled.
 *
 * A key is matched EXACTLY against the keys of locales/ru.json (plural forms
 * also without their `_one/_few/…` ending) — the same rule as the CI screens
 * job (screens-ci.mjs), so ordinary text with a dot («mycongregation.org»,
 * «v1.1.0») is never taken for one. Used by the phone walk
 * (android-screens.mjs): under Hermes i18next runs differently from the
 * browser, and until 19 December 2026 the phone walk did not look for keys
 * at all. Tested by check-screen-text-defects.mjs.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export function keysOf(locale) {
  const keys = new Set();
  (function walk(node, path) {
    for (const [k, v] of Object.entries(node)) {
      const p = path ? `${path}.${k}` : k;
      if (v && typeof v === 'object') walk(v, p);
      else {
        keys.add(p);
        keys.add(p.replace(/_(one|few|many|other|zero|two)$/, ''));
      }
    }
  })(locale, '');
  return keys;
}

let cached = null;
const ruKeys = () => (cached ??= keysOf(JSON.parse(readFileSync(join(HERE, '..', 'locales', 'ru.json'), 'utf8'))));

/** Defects among the texts of one screen; `keys` defaults to the ru keys. */
export function textDefects(texts, keys = ruKeys()) {
  const out = [];
  for (const raw of texts) {
    const t = String(raw ?? '').trim();
    if (!t) continue;
    if (keys.has(t)) out.push(`ключ перевода вместо текста: ${t}`);
    const slot = t.match(/\{\{\s*[\w.]+\s*\}\}/);
    if (slot) out.push(`незаполненная подстановка ${slot[0]}: «${t.slice(0, 60)}»`);
  }
  return [...new Set(out)];
}
