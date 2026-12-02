#!/usr/bin/env node
/**
 * The auxiliary pioneers' section after its review (2 December 2026).
 *
 * - his own page reads HIS months from /auxiliary-pioneers/year/mine — a
 *   period the secretary entered from paper is his to see (on the live
 *   database every one of the last service year was);
 * - appointed months, not the invitation, stand on top when he has them;
 * - a month tile names why 15 hours may do, the most particular reason
 *   first;
 * - the committee's three questions are three lines;
 * - the secretary has one «Добавить», asking which of the two he means.
 *
 * Called DIRECTLY from the gate, never through package.json `scripts`.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const out = mkdtempSync(join(ROOT, '.check-aux-pioneers-'));
let failures = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1;
  else {
    failures += 1;
    console.error(`✗ ${name}${detail ? `\n    ${detail}` : ''}`);
  }
};
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

try {
  writeFileSync(
    join(out, 'aa.mjs'),
    ts.transpileModule(read('lib', 'aux-application.ts'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  const { mainReason, myAuxPlan } = await import(pathToFileURL(join(out, 'aa.mjs')));
  check('причина на плитке: Вечеря важнее весны', mainReason(['march_april', 'memorial']) === 'memorial');
  check('причина на плитке: районный важнее весны', mainReason(['march_april', 'co_visit']) === 'co_visit');
  check('причина на плитке: районный важнее кампании', mainReason(['campaign', 'co_visit']) === 'co_visit');
  check('причина на плитке: все четыре — Вечеря', mainReason(['campaign', 'march_april', 'co_visit', 'memorial']) === 'memorial');
  check('причина на плитке: одна — она и есть', mainReason(['march_april']) === 'march_april');

  // His own page: the states that went wrong in the review (2 December 2026).
  const cell = (month, state, extra = {}) => ({ month, goal: 30, hours: null, state, untilCancelled: false, ...extra });
  const yr = (year, cells) => ({ year, hours: 0, cells });
  // Fixed January–February, then «until cancelled» from April.
  const p1 = myAuxPlan([yr(2026, [cell('2027-01', 'ahead'), cell('2027-02', 'ahead'), cell('2027-04', 'ahead', { untilCancelled: true })])], '2026-12-02');
  check('впереди: сначала свои месяцы, «до отмены» — со своего месяца', p1.fixed.map((c) => c.month).join(',') === '2027-01,2027-02' && p1.openFrom === '2027-04', JSON.stringify(p1));
  // Only «until cancelled» ahead.
  const p2 = myAuxPlan([yr(2026, [cell('2027-03', 'ahead', { untilCancelled: true })])], '2026-12-02');
  check('впереди только «до отмены»', p2.fixed.length === 0 && p2.openFrom === '2027-03');
  // History tones on 2 December: November still open, October closed.
  const p3 = myAuxPlan([yr(2026, [
    cell('2026-09', 'reported', { hours: 32 }),
    cell('2026-10', 'awaiting'),
    cell('2026-11', 'awaiting'),
    cell('2026-12', 'awaiting'),
    cell('2027-01', 'ahead'),
  ])], '2026-12-02');
  const tones = p3.history[0].cells.map((x) => `${x.cell.month}:${x.tone}`).join(',');
  check('история: янтарь только у месяца, отчёт за который ещё открыт', tones === '2026-09:reached,2026-10:none,2026-11:due,2026-12:running', tones);
  const p4 = myAuxPlan([yr(2026, [cell('2026-11', 'awaiting')])], '2026-12-21');
  check('после 20-го прошлый месяц закрыт — уже не просит', p4.history[0].cells[0].tone === 'none');
  check('20-го прошлый месяц уже закрыт (как на сервере)', myAuxPlan([yr(2026, [cell('2026-11', 'awaiting')])], '2026-12-20').history[0].cells[0].tone === 'none');
  check('19-го прошлый месяц ещё открыт', myAuxPlan([yr(2026, [cell('2026-11', 'awaiting')])], '2026-12-19').history[0].cells[0].tone === 'due');
  check('ниже нормы — не «выполнено»', myAuxPlan([yr(2025, [cell('2026-03', 'reported', { hours: 12, goal: 15 })])], '2026-12-02').history[0].cells[0].tone === 'below');

  const my = read('app', '(app)', 'cart', 'my-aux.tsx');
  const api = read('lib', 'api.ts');
  check('свои месяцы — из /auxiliary-pioneers/year/mine', /"\/auxiliary-pioneers\/year\/mine"/.test(api) && /auxYearApi\.mine\(\)/.test(my));
  check('страница строится из myAuxPlan', /myAuxPlan\(yearsQ\.data\?\.years/.test(my));
  check('пока свои месяцы не пришли — не приглашать', /yearsReady && !pending && !serving\?\.current && !anyAhead \?/.test(my) && /const canApply =\s*yearsReady &&/.test(my));
  check('«до отмены» впереди закрывает новое заявление', /!aheadOpen &&/.test(my));
  check('у служащего сейчас — его часы к норме', /\{serving\?\.current \? <HoursCard \/> : null\}/.test(my));

  const apply = read('app', '(app)', 'cart', 'aux-apply.tsx');
  const paper = read('app', '(app)', 'cart', 'aux-paper.tsx');
  check('заявление и бумага: плитка говорит, почему 15 ч', /auxApp\.form\.may15Why/.test(apply) && /auxApp\.form\.may15Why/.test(paper));

  const view = read('app', '(app)', 'cart', 'aux-application', '[id].tsx');
  check('комитету — три вопроса строками', /\(\['q1', 'q2', 'q3'\] as const\)\.map/.test(view));

  const list = read('app', '(app)', 'cart', 'auxiliary-pioneers.tsx');
  check('у секретаря один вход «Добавить» с выбором', !/styles\.paperBtn/.test(list) && /setChooseAdd\(true\)/.test(list) && /testID="aux-add-paper"/.test(list));
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (failures) {
  console.error(`✗ Подсобные пионеры: ${failures} ошибок.`);
  process.exit(1);
}
console.log(`OK: подсобные пионеры — ${passed} проверок.`);
