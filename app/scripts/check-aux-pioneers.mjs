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
  const { mainReason } = await import(pathToFileURL(join(out, 'aa.mjs')));
  check('причина на плитке: Вечеря важнее весны', mainReason(['march_april', 'memorial']) === 'memorial');
  check('причина на плитке: районный важнее весны', mainReason(['march_april', 'co_visit']) === 'co_visit');
  check('причина на плитке: одна — она и есть', mainReason(['march_april']) === 'march_april');

  const my = read('app', '(app)', 'cart', 'my-aux.tsx');
  const api = read('lib', 'api.ts');
  check('свои месяцы — из /auxiliary-pioneers/year/mine', /"\/auxiliary-pioneers\/year\/mine"/.test(api) && /auxYearApi\.mine\(\)/.test(my));
  check('назначенные месяцы сверху, приглашение — только без них', /!pending && !serving\?\.current && ahead\.length === 0 \?/.test(my) && /ahead\.length > 0 && !serving\?\.current \?/.test(my));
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
