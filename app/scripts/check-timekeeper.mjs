#!/usr/bin/env node
/**
 * WHO KEEPS THE TIME (R-86), pinned on the app's side: «Заполнить пустые»
 * proposes a marked brother and nobody else (lib/duty-autofill.ts), the Zoom
 * stands in where nobody is named (zoomStandsIn, and keepsTime with no
 * signal). The server's side: test/db/timekeeper.db-spec.ts.
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const out = mkdtempSync(join(tmpdir(), 'timekeeper-'));
for (const name of ['duty-count', 'duty-places', 'duty-load', 'duty-autofill', 'conduct-run-record', 'conduct-auto']) {
  const js = ts.transpileModule(readFileSync(join(ROOT, 'lib', `${name}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(out, `${name}.mjs`), js.replace(/from ['"]\.\/([a-z-]+)['"]/g, "from './$1.mjs'"));
}
const F = await import(pathToFileURL(join(out, 'duty-autofill.mjs')));
const A = await import(pathToFileURL(join(out, 'conduct-auto.mjs')));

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

const brother = (id, ...marks) => ({
  id,
  displayName: id,
  status: 'active',
  gender: 'brother',
  appointment: 'publisher',
  capabilities: Object.fromEntries(marks.map((m) => [`duty_${m}`, true])),
});
const row = (dutyType, sortOrder, publisherId = null, slotIndex = 0) => ({
  id: `${dutyType}${slotIndex}`, dutyType, customLabel: null, slotIndex, sortOrder, notes: null, publisherId, capability: `duty_${dutyType}`, inTemplate: true,
});
const meeting = (date, rows, o = {}) => ({
  weekStartDate: date, eventType: 'midweek', date, time: '19:00', held: true, notHeld: null, locked: false, hasSheet: true,
  rows, partPublisherIds: [], programme: { loaded: true, assigned: 5, total: 5, missing: [] }, ...o,
});
const fill = (meetings, publishers, absences = []) =>
  F.autofill({ month: { month: '2027-01', meetings, load: [] }, publishers, absences, history: [], treasuresMicRule: false });
const got = (r, m, key) => r.proposals.get(F.cellId(m, key));
const sheet = () => [row('microphone', 1), row('zoom', 2), row('timekeeper', 3)];

check('a marked brother is proposed, and for his place before any other', () => {
  // The queue would give the first microphone to «a», the only marked one.
  const r = fill([meeting('2027-01-06', sheet())], [brother('a', 'microphone', 'timekeeper'), brother('b', 'microphone'), brother('c', 'zoom')]);
  assert.equal(got(r, 0, 'timekeeper#0'), 'a');
  assert.equal(got(r, 0, 'microphone#0'), 'b');
  assert.equal(got(r, 0, 'zoom#0'), 'c');
});

check('with nobody marked nobody is proposed — not any baptised brother', () => {
  const r = fill([meeting('2027-01-06', sheet())], [brother('a', 'microphone'), brother('b', 'zoom'), brother('c'), brother('d')]);
  assert.equal(got(r, 0, 'timekeeper#0'), undefined);
  assert.equal(r.nobody.has(F.cellId(0, 'timekeeper#0')), false);
  assert.equal(F.keepersMarked([brother('a')]), false);
});

check('the marked one has a part, or is away: the place stays empty and is no shortage', () => {
  const people = [brother('a', 'timekeeper'), brother('b', 'microphone'), brother('c', 'zoom')];
  const busy = fill([meeting('2027-01-06', sheet(), { partPublisherIds: ['a'] })], people);
  assert.equal(got(busy, 0, 'timekeeper#0'), undefined);
  assert.equal(busy.nobody.size, 0);
  const away = fill([meeting('2027-01-06', sheet())], people, [{ publisherId: 'a', startDate: '2027-01-01', endDate: '2027-01-10' }]);
  assert.equal(got(away, 0, 'timekeeper#0'), undefined);
});

check('the only one who can do the sound is left to the sound', () => {
  const rows = [row('av', 1), row('timekeeper', 3)];
  const r = fill([meeting('2027-01-06', rows)], [brother('a', 'av', 'timekeeper'), brother('b', 'zoom')]);
  assert.equal(got(r, 0, 'av#0'), 'a');
  assert.equal(got(r, 0, 'timekeeper#0'), undefined);
  const two = fill([meeting('2027-01-06', rows)], [brother('a', 'av', 'timekeeper'), brother('b', 'av')]);
  assert.deepEqual([got(two, 0, 'timekeeper#0'), got(two, 0, 'av#0')], ['a', 'b']);
});

check('no other place goes short for the timekeeper, even by a chain', () => {
  const rows = [row('av', 1), row('zoom', 2), row('timekeeper', 3)];
  const r = fill([meeting('2027-01-06', rows)], [brother('a', 'av', 'timekeeper'), brother('b', 'av', 'zoom')]);
  assert.deepEqual([got(r, 0, 'av#0'), got(r, 0, 'zoom#0'), got(r, 0, 'timekeeper#0')], ['a', 'b', undefined]);
  // Another marked one who costs nothing is taken instead.
  const c = fill([meeting('2027-01-06', rows)], [brother('a', 'av', 'timekeeper'), brother('b', 'av', 'zoom'), brother('c', 'timekeeper')]);
  assert.equal(got(c, 0, 'timekeeper#0'), 'c');
  assert.equal(c.nobody.size, 0);
});

check('the microphone left to the Treasures talk holds nobody back', () => {
  const rows = [row('microphone', 1), row('microphone', 1, null, 1), row('timekeeper', 3)];
  const r = F.autofill({ month: { month: '2027-01', meetings: [meeting('2027-01-06', rows)], load: [] }, publishers: [brother('a', 'microphone', 'timekeeper'), brother('b', 'microphone')], absences: [], history: [], treasuresMicRule: true });
  assert.deepEqual([got(r, 0, 'timekeeper#0'), got(r, 0, 'microphone#1'), got(r, 0, 'microphone#0')], ['a', 'b', undefined]);
});

check('with nobody marked every place is filled exactly as before', () => {
  const people = [brother('a', 'microphone', 'av'), brother('b', 'microphone'), brother('c', 'zoom', 'av'), brother('d', 'zoom')];
  const rows = () => [row('microphone', 1), row('microphone', 1, null, 1), row('av', 2), row('zoom', 3), row('timekeeper', 4)];
  const r = fill([meeting('2027-01-06', rows()), meeting('2027-01-13', rows())], people);
  assert.deepEqual(
    [0, 1].map((i) => ['microphone#0', 'microphone#1', 'av#0', 'zoom#0'].map((k) => got(r, i, k))),
    [['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd']],
  );
});

check('two marked brothers take turns', () => {
  const people = [brother('a', 'timekeeper'), brother('b', 'timekeeper')];
  const r = fill(['2027-01-06', '2027-01-13', '2027-01-20'].map((d) => meeting(d, [row('timekeeper', 3)])), people);
  assert.deepEqual([0, 1, 2].map((i) => got(r, i, 'timekeeper#0')), ['a', 'b', 'a']);
});

check('one named already is left alone, and so is a past meeting', () => {
  const people = [brother('a', 'timekeeper')];
  assert.equal(fill([meeting('2027-01-06', [row('timekeeper', 3, 'x')])], people).proposals.size, 0);
  assert.equal(fill([meeting('2027-01-06', [row('timekeeper', 3)], { locked: true })], people).proposals.size, 0);
});

check('a programme not complete is passed over for the timekeeper too — once somebody is marked', () => {
  const m = () => [meeting('2027-01-06', [row('timekeeper', 3)], { programme: { loaded: true, assigned: 1, total: 5, missing: ['a'] } })];
  assert.deepEqual(fill(m(), [brother('a', 'timekeeper')]).skipped, [0]);
  assert.deepEqual(fill(m(), [brother('a')]).skipped, []);
});

check('the Zoom stands in only where nobody is named, and only with a sign-in', () => {
  const d = (dutyType, publisherId) => ({ dutyType, publisherId });
  assert.equal(F.zoomStandsIn([d('timekeeper', null), d('zoom', 'z')]), true);
  assert.equal(F.zoomStandsIn([d('timekeeper', 'k'), d('zoom', 'z')]), false);
  assert.equal(F.zoomStandsIn([d('timekeeper', null), d('zoom', null)]), false);
  assert.equal(F.zoomStandsIn([d('zoom', 'z')], () => false), false);
});

check('with no signal: the same rule on the phone', () => {
  const d = (dutyType, publisherId) => ({ dutyType, publisherId });
  const empty = [d('timekeeper', null), d('zoom', 'z')];
  assert.equal(A.keepsTime(empty, 'z'), true);
  assert.equal(A.keepsTime(empty, 'x'), false);
  const named = [d('timekeeper', 'k'), d('zoom', 'z')];
  assert.equal(A.keepsTime(named, 'z'), false);
  assert.equal(A.keepsTime(named, 'k'), true);
  assert.equal(A.keepsTime([], null), false);
});

console.log(`timekeeper: ${n} groups ok`);
