#!/usr/bin/env node
/**
 * THE MAP OF ALL TERRITORIES (25 December 2026, wishes of the territory
 * servant):
 *   - held past its day is blue, not worked for a year is red, and the four
 *     colours stay apart for normal sight and both common colour
 *     blindnesses (Machado 2009, CIELAB ΔE; the old set's worst was 15);
 *   - the filter picks what is bright on the full map, by the list's rule;
 *   - the map is framed again only when what it frames changed, never
 *     because the list was read again;
 *   - where people live (R-75) is on the full map (off at first) and a territory's card, only
 *     for whom the server allows, and not kept after closing;
 *   - iOS alone is told not to zoom the page into a field (elsewhere the
 *     same word would forbid pinching).
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ts = createRequire(join(ROOT, 'package.json'))('typescript');
const out = mkdtempSync(join(tmpdir(), 'terr-map-'));
const js = ts
  .transpileModule(readFileSync(join(ROOT, 'lib/territory-view.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  })
  .outputText.replace(/^import .*territory-sheet.*$/m, 'const insidePoint = () => null;');
writeFileSync(join(out, 'v.mjs'), js);
const V = await import(pathToFileURL(join(out, 'v.mjs')));

// Colours.
const SIGHT = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
const rgb = (h) =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const lab = ([r, g, b]) => {
  const f = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const [x, y, z] = [
    (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883,
  ].map(f);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const seen = (h, m) => lab(m.map((w) => Math.min(1, Math.max(0, w.reduce((a, k, i) => a + k * rgb(h)[i], 0)))));
const tones = ['overdue', 'held', 'idle', 'free'];
for (const [sight, m] of Object.entries(SIGHT)) {
  for (let i = 0; i < tones.length; i++) {
    for (let j = i + 1; j < tones.length; j++) {
      const [a, b] = [seen(V.TONE_COLOR[tones[i]], m), seen(V.TONE_COLOR[tones[j]], m)];
      const d = Math.hypot(...a.map((x, k) => x - b[k]));
      assert.ok(d >= 24, `${tones[i]} and ${tones[j]} look alike (${sight}, ΔE ${d.toFixed(0)})`);
    }
  }
}
const [r1, , b1] = rgb(V.TONE_COLOR.overdue);
const [r2, , b2] = rgb(V.TONE_COLOR.idle);
assert.ok(b1 > r1 * 3, 'held past its day is blue');
assert.ok(r2 > b2 * 3, 'not worked for a year is red');

// The filter and the search.
const row = (tone, number = 'A1', holder = null, locality = null) => ({ tone, row: { number, locality, holder } });
const pick = (r, f, q = '') => V.mapPick(r, f, q);
assert.deepEqual(tones.map((x) => pick(row(x), 'attention')), [true, false, true, false]);
assert.deepEqual(tones.map((x) => pick(row(x), 'held')), [true, true, false, false]);
assert.deepEqual(tones.map((x) => pick(row(x), 'free')), [false, false, true, true]);
assert.ok(tones.every((x) => pick(row(x), 'all')));
assert.ok(pick(row('held', 'A1', { name: 'X', handOnTo: { name: 'Y' } }), 'attention'), 'one to hand on needs attention');
assert.ok(pick(row('held', 'Ort 7', { name: 'Muster' }), 'all', ' muster '));
assert.ok(pick(row('held', 'Ort 7'), 'all', 'ORT 7') && !pick(row('held', 'Ort 7'), 'all', 'Ort 8'));

// The view.
const map = readFileSync(join(ROOT, 'components/territories/TerritoryMap.tsx'), 'utf8');
assert.match(map, /const box = useMemo\(\(\) => boxNow, \[boxKey\]\)/, 'the frame follows the box itself, not each reading of the list');
const full = readFileSync(join(ROOT, 'components/territories/FullMap.tsx'), 'utf8');
assert.match(full, /onChange=\{setFilter\}/, 'the filter of the full map changes nothing but itself');

// Where people live: one door, shut at first.
assert.match(full, /const \[homesOn, setHomesOn\] = useState\(false\)/, 'the homes are off at every opening');
assert.match(full, /enabled: homesAllowed && homesOn/, 'the homes are asked for only when allowed and switched on');
assert.match(full, /gcTime: 0/, 'the homes are not kept after closing');
const askers = execFileSync("git", ["grep", "-lE", "territoriesApi[.](memberHomes|homesIn|near|nearHome)[(]|homeMarks", "--", "*.tsx", "*.ts"], { cwd: ROOT, encoding: "utf8" })
  .trim()
  .split('\n');
assert.deepEqual(
  askers.sort(),
  [
    'app/(app)/cart/desk.tsx',
    'app/(app)/cart/territory/[id].tsx',
    'components/territories/AssignSheet.tsx',
    'components/territories/FullMap.tsx',
  ],
  'only the full map, the territory’s own card and the giving out show where people live',
);
assert.match(
  readFileSync(join(ROOT, 'app/(app)/cart/desk.tsx'), 'utf8'),
  /enabled: seesHomes && !!entry\.publisherId,\s*retry: false,\s*staleTime: Infinity,\s*gcTime: 0/,
  'the desk asks for distances only where allowed, and keeps nothing',
);
const giving = readFileSync(join(ROOT, 'components/territories/AssignSheet.tsx'), 'utf8');
assert.match(
  giving,
  /enabled: visible && access\.data\?\.homes === true,\s*retry: false,\s*staleTime: Infinity,\s*gcTime: 0/,
  'the giving out asks for distances only where allowed, and keeps nothing',
);
const card = readFileSync(join(ROOT, 'app/(app)/cart/territory/[id].tsx'), 'utf8');
assert.match(card, /enabled: open && a\?\.homes === true && !!id,\s*gcTime: 0/, 'the card asks only where allowed, and keeps nothing');

// «Не нашлись» leads to the address only whoever may edit cards (R-78).
assert.match(
  readFileSync(join(ROOT, 'app/(app)/cart/territories.tsx'), 'utf8'),
  /onFixAddress=\{\s*canEditPublishers\s*\?/,
  'names lead to the card only where it may be edited',
);
const person = readFileSync(join(ROOT, 'app/(app)/publishers/[id].tsx'), 'utf8');
assert.match(person, /if \(editing && canEditPublishers\)/, 'a link never opens the form to whoever may not edit');
assert.match(person, /<PublisherDetail key=\{id\}/, 'a form begun on one card never stays open over another');

// The check under the address: silent, keeping nothing, never in the way.
const check = readFileSync(join(ROOT, 'components/AddressCheck.tsx'), 'utf8');
assert.match(check, /retry: false,[\s\S]*gcTime: 0/, 'an address asked about is not kept');
assert.match(check, /onLayout=\{\(\) => reveal\(box\.current\)\}/, 'the suggestions come above the keyboard');
assert.match(check, /asked !== typed\) return null/, 'an answer is shown only for what stands in the field');
for (const form of ['components/PublisherForm.tsx', 'app/(app)/profile/contacts.tsx']) {
  assert.match(readFileSync(join(ROOT, form), 'utf8'), /homeOffMap[^\n]*\n?[^\n]*<AddressCheck/, `${form}: checked, but not for a home kept off the map`);
}

// iOS and the field: the script of +html run on pretend devices.
const html = readFileSync(join(ROOT, 'app/+html.tsx'), 'utf8');
const src = /"(\(function\(\)\{var n=navigator.*?\}\)\(\))"/.exec(html)?.[1];
assert.ok(src, 'the script is in the page');
const run = (userAgent, maxTouchPoints) => {
  let content = 'width=device-width';
  const meta = { getAttribute: () => content, setAttribute: (_, v) => (content = v) };
  vm.runInNewContext(src, { navigator: { userAgent, maxTouchPoints }, document: { querySelector: () => meta } });
  return /maximum-scale=1/.test(content);
};
assert.ok(run('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', 5), 'iPhone');
assert.ok(run('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), 'iPad');
assert.ok(!run('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), 'a Mac is left alone');
assert.ok(!run('Mozilla/5.0 (Linux; Android 17; SM-S928B)', 5), 'Android keeps pinching');
console.log('✓ Territory map: colours apart, filter, steady view, homes behind one door, no page zoom on iOS');
