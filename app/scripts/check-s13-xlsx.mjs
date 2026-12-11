/**
 * The S-13 as an Excel file (lib/s13Xlsx.ts, territories R-73, 11 December
 * 2026): the form sheet reads back through the app's own import exactly as
 * the territories were, the records sheet tells «held» from «returned», and
 * the file module stays one an installed APK can run.
 *
 * Invented names only. Called DIRECTLY from the gate, never through
 * package.json `scripts`.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const JSZip = require('jszip');

const out = mkdtempSync(join(ROOT, '.check-s13-xlsx-'));
let failures = 0;
let passed = 0;
function check(name, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) passed += 1;
  else {
    failures += 1;
    console.error(`✗ ${name}\n    got:  ${g}\n    want: ${w}`);
  }
}
const emit = (file, as, rewrite = (s) => s) =>
  writeFileSync(
    join(out, as),
    rewrite(
      ts.transpileModule(readFileSync(join(ROOT, 'lib', file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
      }).outputText,
    ),
  );

try {
  emit('s13.ts', 's13.mjs');
  emit('s13Xlsx.ts', 's13Xlsx.mjs', (s) => s.replace(/from ['"]\.\/s13['"]/g, "from './s13.mjs'"));
  emit('territory-import.ts', 'import.mjs');
  const X = await import(pathToFileURL(join(out, 's13Xlsx.mjs')));
  const I = await import(pathToFileURL(join(out, 'import.mjs')));

  check('a day as Excel counts it', X.excelSerial('2026-09-03'), 46268);
  check('and back through the import', I.excelDay(X.excelSerial('2026-09-03')), '2026-09-03');
  check('columns past Z', [X.col(0), X.col(10), X.col(26)], ['A', 'K', 'AA']);
  check('text safe in XML', X.xmlText('A & <B> "c"\u0001'), 'A &amp; &lt;B&gt; &quot;c&quot;');
  check('a sheet name Excel allows', X.sheetName('Записи: 2026/27 [копия]'), 'Записи  2026 27  копия');

  const a = (holderName, assignedOn, completedOn = null, extra = {}) => ({
    holderName,
    forGroupName: null,
    assignedOn,
    completedOn,
    method: completedOn ? 'door_to_door' : null,
    ...extra,
  });
  const data = {
    serviceYear: 2027,
    territories: [
      {
        number: 'T2',
        lastCompletedBefore: '2026-06-01',
        assignments: [
          a('Орлов Пётр', '2026-09-03', '2026-10-21'),
          a('Гусев Иван', '2026-11-09', null, { forGroupName: 'Группа 2' }),
        ],
      },
      {
        number: 'T1',
        lastCompletedBefore: null,
        assignments: [
          a('Белова Анна', '2026-09-01', '2026-09-20'),
          a('Белова Вера', '2026-09-21', null, { returnedOn: '2026-10-01' }),
          a('Ким Сергей', '2026-10-02', '2026-11-01', { method: 'campaign', monthOnly: true }),
          a('Лебедев Олег', '2026-11-02', '2026-11-20'),
          a('Морозов Илья', '2026-11-21'),
        ],
      },
      {
        number: 'T9',
        lastCompletedBefore: '2026-03-11',
        assignments: [],
        archived: { on: '2026-12-02', joinedInto: 'T1' },
      },
    ],
  };
  const words = {
    title: 'ДАННЫЕ О НАЗНАЧЕНИИ УЧАСТКОВ',
    serviceYear: 'Служебный год:',
    number: 'Номер участка',
    last: 'Дата последней обработки*',
    name: 'Фамилия возвещателя',
    received: 'Дата получения',
    worked: 'Дата обработки',
    note: '*Примечание',
    putAway: (list) => `Убраны: ${list}`,
    group: 'Гр.',
    campaign: 'кампания',
    archived: 'архив',
    rowsSheet: 'Записи',
    territory: 'Участок',
    holder: 'Кому назначен',
    forGroup: 'Для группы',
    given: 'Выдан',
    workedOn: 'Обработан',
    returnedOn: 'Возвращён',
    how: 'Как',
    days: 'Дней на руках',
    held: 'на руках',
    returnedUnworked: 'не обработан',
    method: (m) => ({ door_to_door: 'по подъездам', campaign: 'кампания' })[m] ?? m,
    monthLocale: '419',
  };
  const parts = X.s13XlsxParts(data, words, '2026-12-11');
  const zip = new JSZip();
  for (const [p, text] of Object.entries(parts)) zip.file(p, text);
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  // The form reads back through the app's own import: every assignment, in
  // the form's order, the worked day where there is one (a month known only
  // comes back as its first day), a returned one without it.
  const back = await I.readS13Xlsx(bytes);
  check(
    'the form sheet reads back through the import',
    back.map((l) => [l.number, l.holder, l.assignedOn, l.endedOn]),
    [
      ['T1', 'Белова А.', '2026-09-01', '2026-09-20'],
      ['T1', 'Белова В.', '2026-09-21', null],
      ['T1', 'Ким (кампания)', '2026-10-02', '2026-11-01'],
      ['T1', 'Лебедев', '2026-11-02', '2026-11-20'],
      ['T1', 'Морозов', '2026-11-21', null],
      ['T2', 'Орлов', '2026-09-03', '2026-10-21'],
      ['T2', 'Гр. 2 · Гусев', '2026-11-09', null],
    ],
  );

  const form = I.readSheetXml(parts['xl/worksheets/sheet1.xml'], []);
  check('the day last worked is a date, not text', form[8]?.[1], X.excelSerial('2026-06-01'));
  check('a fifth assignment goes on the next line, number repeated', [form[4]?.[0], form[6]?.[0], form[8]?.[0]], ['T1', 'T1', 'T2']);
  check('a territory put away is marked beside its line', form[10]?.slice(0, 1).concat(form[10]?.[10]), ['T9', '→ T1']);
  const styles = parts['xl/worksheets/sheet1.xml'].match(/<c r="H6" s="(\d+)"/)?.[1];
  check('a month known only is shown as the month', styles, '5');
  check('the month in the reader\'s language', /formatCode="\[\$-419\]mmm/.test(parts['xl/styles.xml']), true);
  check('the header rows print on every page', /Print_Titles[^<]*'S-13'!\$3:\$4/.test(parts['xl/workbook.xml']), true);

  const rows = I.readSheetXml(parts['xl/worksheets/sheet2.xml'], []);
  check('records: the header', rows[0], ['Участок', 'Кому назначен', 'Для группы', 'Выдан', 'Обработан', 'Возвращён', 'Как', 'Дней на руках']);
  check(
    'records: a row per assignment, in the order of the numbers',
    rows.slice(1).map((r) => [r[0], r[1], r[6], r[7]]),
    [
      ['T1', 'Белова Анна', 'по подъездам', 19],
      ['T1', 'Белова Вера', 'не обработан', 10],
      ['T1', 'Ким Сергей', 'кампания', 30],
      ['T1', 'Лебедев Олег', 'по подъездам', 18],
      ['T1', 'Морозов Илья', 'на руках', 20],
      ['T2', 'Орлов Пётр', 'по подъездам', 48],
      ['T2', 'Гусев Иван', 'на руках', 32],
    ],
  );
  check('records: the group and the day returned', [rows[7]?.[2], rows[2]?.[5]], ['Группа 2', X.excelSerial('2026-10-01')]);
  check('records: a filter over every row', /<autoFilter ref="A1:H8"\/>/.test(parts['xl/worksheets/sheet2.xml']), true);
  check('two sheets, the second named in the language', /<sheet name="S-13"[^>]*\/><sheet name="Записи"/.test(parts['xl/workbook.xml']), true);

  // The file module: expo-file-system comes with expo and is built into the
  // installed app; declared, it would change the fingerprint (as
  // expo-keep-awake, scripts/check-keep-awake.mjs). Required only when
  // saving, so a build without it loses the button, not the screen.
  const file = readFileSync(join(ROOT, 'lib', 's13XlsxFile.ts'), 'utf8');
  check('expo-file-system is not imported at the top', /^\s*import\s+(?:[^;]*from\s+)?['"]expo-file-system['"]/m.test(file), false);
  check('it is required at the moment of saving', /require\('expo-file-system'\)/.test(file), true);
  check(
    'it still comes with expo, its native part autolinked',
    existsSync(join(ROOT, 'node_modules/expo-file-system/expo-module.config.json')) &&
      Object.keys(require('expo/package.json').dependencies).includes('expo-file-system'),
    true,
  );
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  check('it is not written into package.json', !!pkg.dependencies?.['expo-file-system'], false);
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (failures) {
  console.error(`✗ S-13 in Excel: ${failures} failed, ${passed} passed`);
  process.exit(1);
}
console.log(`✓ S-13 in Excel: the form reads back, the records tell held from returned, the file module fits the installed app (${passed} checks)`);
