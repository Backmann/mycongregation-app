#!/usr/bin/env node
/**
 * The responsibilities picker (2 December 2026): who is on top, who is
 * folded into «Не подходят», and that a search never hides anyone.
 *
 * - only a rule of rank folds a brother away (elders-only duties);
 * - a brother blocked by «X and assistant X» stays on top — the assistant is
 *   the natural successor;
 * - the present holder is shown once, in «Сейчас несёт»;
 * - with a search, or with nobody fitting, the fold is open;
 * - choosable rows are radios whose state the browser hears.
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
const out = mkdtempSync(join(ROOT, '.check-responsibility-picker-'));
let failures = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1;
  else {
    failures += 1;
    console.error(`✗ ${name}${detail ? `\n    ${detail}` : ''}`);
  }
};
const keys = (list) => list.map((c) => c.key).join(',');

try {
  writeFileSync(
    join(out, 'rg.mjs'),
    ts.transpileModule(readFileSync(join(ROOT, 'lib', 'responsibility-groups.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  const orig = console.error;
  console.error = () => {};
  const { splitCandidates, ELDERS_ONLY } = await import(pathToFileURL(join(out, 'rg.mjs')));
  console.error = orig;

  const C = [
    { key: 'holder', appointment: 'elder', userId: 'u1' },
    { key: 'elder', appointment: 'elder', userId: 'u2' },
    { key: 'assistant', appointment: 'elder', userId: 'u3' },
    { key: 'elderNoLogin', appointment: 'elder', userId: null },
    { key: 'servant', appointment: 'ministerial_servant', userId: 'u4' },
    { key: 'brotherNoLogin', appointment: 'publisher', userId: null },
  ];
  const held = new Set(['u1']);

  check('пять обязанностей строгие по сану (секретарь, координатор, его помощник, служебный старейшина, надзирающий за встречей «Жизнь и служение»)', ['secretary', 'body_coordinator', 'service_overseer', 'life_ministry_overseer', 'body_coordinator_assistant'].every((t) => ELDERS_ONLY.has(t)));
  const s1 = splitCandidates(C, 'body_coordinator', held);
  check('строгая обязанность: сверху старейшины, держатель не повторяется', keys(s1.fits) === 'elder,assistant,elderNoLogin', keys(s1.fits));
  check('строгая обязанность: не старейшины свёрнуты, с входом и без', keys(s1.unfit) === 'servant,brotherNoLogin', keys(s1.unfit));
  const s2 = splitCandidates(C, 'cleaning_coordinator', held);
  check('обычная обязанность: сворачивать некого', s2.unfit.length === 0 && keys(s2.fits) === 'elder,assistant,elderNoLogin,servant,brotherNoLogin', keys(s2.fits));
  const s3 = splitCandidates(C, 'body_coordinator', new Set());
  check('без держателя все подходящие сверху', keys(s3.fits) === 'holder,elder,assistant,elderNoLogin');

  const page = readFileSync(join(ROOT, 'app', '(app)', 'publishers', 'responsibilities.tsx'), 'utf8');
  check('помощник (совмещение) не уходит вниз: сворачивает только splitCandidates', /const \{ fits, unfit \} = splitCandidates\(candidates, type, holderIds\)/.test(page) && !/unfit[^\n]*blockedBy/.test(page));
  check('поиск и пустой верх раскрывают «Не подходят»', /const unfitVisible = unfitOpen \|\| q !== "" \|\| fits\.length === 0;/.test(page));
  check('строка выбора — radio со слышимым состоянием', /accessibilityRole=\{noLogin \? "link" : "radio"\}/.test(page) && /"aria-checked": isChosen/.test(page));
  check('лист на каждую обязанность открывается заново (key=type)', (page.match(/<PickerBody key=\{pickerProps\.type\}/g) ?? []).length === 2);
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (failures) {
  console.error(`✗ Выбор ответственного: ${failures} ошибок.`);
  process.exit(1);
}
console.log(`OK: выбор ответственного — ${passed} проверок.`);
