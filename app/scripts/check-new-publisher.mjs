#!/usr/bin/env node
/**
 * A new unbaptized publisher (R-41, 10 December 2026), checked.
 *
 * The lesson: the new-card form chose «только что — в этом месяце» by
 * itself, so a new publisher whose first report was for the month before got
 * «в нашем собрании с» this month — and that report, and she herself, fell
 * out of the S-1 (85 instead of 86). Held here:
 *
 * - `lib/new-card-arrival.ts`: what each answer sets — a new publisher gets
 *   ministry from the first report's month and NO «with us since»; a
 *   transfer gets that month; nothing at all without an answer;
 * - the form starts with no answer (`useState<Arrival | null>(null)`) and
 *   never sends a card without one;
 * - `lib/month-genitive.ts`: «с ноября 2026», not «с ноябрь».
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const out = mkdtempSync(join(tmpdir(), 'new-publisher-'));
for (const name of ['new-card-arrival', 'month-genitive']) {
  const src = readFileSync(join(ROOT, 'lib', `${name}.ts`), 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(out, `${name}.mjs`), js);
}
const A = await import(pathToFileURL(join(out, 'new-card-arrival.mjs')));
const { monthGenitive } = await import(pathToFileURL(join(out, 'month-genitive.mjs')));

let failures = 0;
let passed = 0;
function check(name, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) passed += 1;
  else {
    failures += 1;
    console.error(`✗ ${name}\n    получено: ${g}\n    ожидалось: ${w}`);
  }
}

// What each answer sets.
check(
  'новый возвещатель: служение с месяца первого отчёта, «в собрании с» пусто',
  A.arrivalFields({ student: false, arrival: 'new', month: '2026-11', ministryStart: '' }),
  { memberSince: null, ministryStartDate: '2026-11-01' },
);
check(
  'новый: набранная дата служения не перебивает месяц первого отчёта',
  A.arrivalFields({ student: false, arrival: 'new', month: '2026-11', ministryStart: '2026-12-01' }),
  { memberSince: null, ministryStartDate: '2026-11-01' },
);
check(
  'из другого собрания: «в собрании с» — месяц прихода, служение как набрано',
  A.arrivalFields({ student: false, arrival: 'moved', month: '2026-12', ministryStart: '2019-03-01' }),
  { memberSince: '2026-12-01', ministryStartDate: '2019-03-01' },
);
check(
  'давно в собрании: без месяца',
  A.arrivalFields({ student: false, arrival: 'long', month: null, ministryStart: '2010-01-01' }),
  { memberSince: null, ministryStartDate: '2010-01-01' },
);
check(
  'без ответа — карточка не уходит',
  A.arrivalFields({ student: false, arrival: null, month: '2026-11', ministryStart: '' }),
  null,
);
check(
  'ответ без месяца — карточка не уходит',
  A.arrivalFields({ student: false, arrival: 'new', month: null, ministryStart: '' }),
  null,
);
check(
  'неверный месяц — карточка не уходит',
  A.arrivalFields({ student: false, arrival: 'moved', month: '2026-1', ministryStart: '' }),
  null,
);
check(
  'изучающий: ничего не спрашивается, «в собрании с» пусто',
  A.arrivalFields({ student: true, arrival: null, month: null, ministryStart: '' }),
  { memberSince: null, ministryStartDate: '' },
);
check('месяцы: два до этого и этот', A.arrivalMonths('2026-12'), ['2026-10', '2026-11', '2026-12']);
check('месяцы: через новый год', A.arrivalMonths('2027-01'), ['2026-11', '2026-12', '2027-01']);
check('исправление: «в собрании с» = месяц отчёта', A.memberSinceFix('2026-11'), '2026-11-01');
check('исправление: из полной даты', A.memberSinceFix('2026-11-01'), '2026-11-01');

// «с ноября», not «с ноябрь».
check('месяц после «с» по-русски', monthGenitive('2026-11', 'ru'), 'ноября 2026');
check('месяц после «с» по-русски, полная дата', monthGenitive('2026-03-01', 'ru'), 'марта 2026');
check('по-английски', monthGenitive('2026-11', 'en'), 'November 2026');
check('по-немецки', monthGenitive('2026-11', 'de'), 'November 2026');

// The form: no answer in advance, and the answer is what is sent.
const form = readFileSync(join(ROOT, 'components', 'PublisherForm.tsx'), 'utf8');
check(
  'форма начинает без ответа',
  /useState<Arrival \| null>\(null\)/.test(form),
  true,
);
check(
  'в форме нет прежнего ответа «только что» по умолчанию',
  /useState<'now'/.test(form) || /arrival === 'now'/.test(form),
  false,
);
check('форма отправляет то, что задаёт ответ', /arrivalFields\(/.test(form), true);

if (failures > 0) {
  console.error(`\n✗ Новый возвещатель: ${failures} из ${failures + passed} проверок не прошли`);
  process.exit(1);
}
console.log(`✓ Новый возвещатель: ${passed} проверок`);
