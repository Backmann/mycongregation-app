#!/usr/bin/env node
/**
 * WHO SAYS THE WEEKEND'S CLOSING PRAYER (R-87), pinned on the app's side
 * (lib/closing-prayer.ts): the guest always, the second brother behind him,
 * the answer of the day. The server's side: src/common/closing-prayer.spec.ts
 * and test/db/closing-prayer.db-spec.ts.
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ts = createRequire(join(ROOT, 'package.json'))('typescript');
const out = mkdtempSync(join(tmpdir(), 'closing-prayer-'));
writeFileSync(
  join(out, 'closing-prayer.mjs'),
  ts.transpileModule(readFileSync(join(ROOT, 'lib', 'closing-prayer.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const { closingPrayerOf, prayerPeople, prayerLine } = await import(pathToFileURL(join(out, 'closing-prayer.mjs')));

let n = 0;
const check = (name, fn) => {
  try {
    fn();
  } catch (e) {
    console.error(`✗ ${name}\n  ${e.message}`);
    process.exit(1);
  }
  n += 1;
};
const row = (partKey, over = {}) => ({
  partKey,
  status: 'published',
  weekStartDate: '2027-01-04',
  publisherId: null,
  speakerName: null,
  ...over,
});
const guest = (over = {}) =>
  row('public_talk_speaker', { speakerName: 'Guest One', speakerCongregation: 'Elsewhere', talkExchangeId: 'e1', visitingSpeakerId: 'v1', ...over });
const prayer = (over = {}) => row('weekend_closing_prayer', over);
const nameOf = (id) => ({ p1: 'Our Speaker', p2: 'Second Brother' })[id] ?? null;
const t = (key, o = {}) => `${key}(${Object.values(o).join('|')})`;
const line = (...rows) => prayerLine(closingPrayerOf(rows), nameOf, t);

check('nobody has said: the guest first, the second behind him', () => {
  const c = closingPrayerOf([guest(), prayer({ publisherId: 'p2' })]);
  assert.deepEqual(prayerPeople(c, nameOf), {
    name: 'Guest One',
    from: 'Elsewhere',
    id: null,
    second: { id: 'p2', name: 'Second Brother' },
  });
  assert.equal(line(guest(), prayer({ publisherId: 'p2' })), 'closingPrayer.either(Guest One|Second Brother)');
});
check('no second brother: the guest alone, and the place is his to fill', () => {
  assert.equal(line(guest(), prayer()), 'Guest One');
  assert.equal(closingPrayerOf([guest(), prayer()]).secondId, null);
});
const said = (stays, over = {}) => prayer({ publisherId: 'p2', speakerStays: stays, speakerStaysFor: 'e1:v1', ...over });
check('he stays: his name alone; he leaves: the second alone', () => {
  assert.equal(line(guest(), said(true)), 'Guest One');
  assert.equal(line(guest(), said(false)), 'Second Brother');
  assert.equal(prayerPeople(closingPrayerOf([guest(), said(false)]), nameOf).id, 'p2');
});
check('he leaves and nobody is chosen: said as it is', () => {
  assert.equal(line(guest(), said(false, { publisherId: null })), 'closingPrayer.nobody()');
});
check('another guest came: the answer about the first is no answer', () => {
  const other = guest({ speakerName: 'Guest Two', talkExchangeId: 'e2', visitingSpeakerId: null });
  assert.equal(closingPrayerOf([other, said(false)]).stays, null);
  assert.equal(closingPrayerOf([other, said(false)]).about, 'e2:');
  assert.equal(line(other, said(false)), 'closingPrayer.either(Guest Two|Second Brother)');
});
check('our own speaker prays himself, unless another is named', () => {
  const ours = row('public_talk_speaker', { publisherId: 'p1' });
  assert.equal(line(ours, prayer()), 'Our Speaker');
  assert.equal(closingPrayerOf([ours, prayer({ publisherId: 'p2' })]), null);
});
check('silent: a visit, a typed name, no speaker, a cancelled talk, weeks gone by, a server before it', () => {
  assert.equal(closingPrayerOf([guest(), prayer(), row('co_concluding_talk')]), null);
  assert.equal(closingPrayerOf([guest(), prayer({ speakerName: 'Overseer' })]), null);
  assert.equal(closingPrayerOf([row('public_talk_speaker'), prayer()]), null);
  assert.equal(closingPrayerOf([guest({ status: 'cancelled' }), prayer()]), null);
  assert.equal(closingPrayerOf([guest(), prayer({ weekStartDate: '2026-12-21' })]), null);
  assert.equal(closingPrayerOf([guest(), prayer()]).stays, null);
});
console.log(`✓ заключительная молитва: ${n} групп случаев`);
