/**
 * A speaker's repertoire by number AND title (1 December 2026).
 *
 * Our brothers had no repertoire to keep (the field existed, no screen used
 * it: empty for all 9 speakers on the live site), and every repertoire read
 * as bare numbers. Guards lib/talk-repertoire.ts — reading several numbers at
 * once, words of a title, numbers the catalogue does not hold said aloud, the
 * state of each talk, what the journal adds — and that the screens use it:
 * our brother's card keeps it through the narrow route, the guest's editor
 * chooses from the same picker, and both cards read through RepertoireList.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const out = mkdtempSync(join(ROOT, '.check-talk-repertoire-'));
let failures = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1;
  else {
    failures += 1;
    console.error(`✗ ${name}${detail ? `\n    ${detail}` : ''}`);
  }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  writeFileSync(
    join(out, 'rep.mjs'),
    ts.transpileModule(readFileSync(join(ROOT, 'lib', 'talk-repertoire.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  const { searchTalks, repertoireRows, missingFromJournal } = await import(
    pathToFileURL(join(out, 'rep.mjs'))
  );

  const CAT = [
    { number: 12, title: 'Как найти настоящую радость', isActive: true },
    { number: 48, title: 'Надежда, которая не подводит', isActive: true },
    { number: 64, title: 'Семья и её счастье', isActive: true },
    { number: 103, title: 'Мудрость для семьи', isActive: true },
    { number: 7, title: 'Как справиться с тревогой', isActive: false },
  ];

  let r = searchTalks('12, 48 103', CAT);
  check('несколько номеров сразу', r.numbers && same(r.talks.map((t) => t.number), [12, 48, 103]), JSON.stringify(r));
  r = searchTalks('№48; 999 ,12 12', CAT);
  check('номер не из каталога назван, повтор — один раз', same(r.talks.map((t) => t.number), [12, 48]) && same(r.unknown, [999]), JSON.stringify(r));
  r = searchTalks('семь', CAT);
  check('слово названия', same(r.talks.map((t) => t.number), [64, 103]) && !r.numbers, JSON.stringify(r));
  r = searchTalks('СЧАСТЬЕ семья', CAT);
  check('все слова, любой порядок и регистр', same(r.talks.map((t) => t.number), [64]), JSON.stringify(r));
  r = searchTalks('радость семья', CAT);
  check('нужны ВСЕ слова, а не любое', r.talks.length === 0, JSON.stringify(r));
  check('пустой поиск — ничего', searchTalks('   ', CAT).talks.length === 0);

  const history = new Map([
    [12, { given: 2, planned: 1, nextDate: '2026-12-14' }],
    [48, { given: 0, planned: 1, nextDate: '2026-12-14' }],
    [55, { given: 1, planned: 0, nextDate: null }],
  ]);
  const rows = repertoireRows([103, 48, 12, 7, 250, 12], CAT, history);
  check('по номеру, каждая раз', same(rows.map((x) => x.number), [7, 12, 48, 103, 250]));
  check('говорил — важнее назначенной', same(rows.find((x) => x.number === 12).state, { kind: 'given', times: 2 }));
  check('назначена — с датой', same(rows.find((x) => x.number === 48).state, { kind: 'planned', date: '2026-12-14' }));
  check('ещё не говорил', rows.find((x) => x.number === 103).state.kind === 'fresh');
  check('снятая — помечена, не выброшена', rows.find((x) => x.number === 7).retired === true);
  check('нет в каталоге — без названия, помечена', rows.find((x) => x.number === 250).unknown && rows.find((x) => x.number === 250).title === null);
  check('название из каталога', rows.find((x) => x.number === 64) === undefined && rows.find((x) => x.number === 103).title === 'Мудрость для семьи');
  check('из журнала — то, чего нет в списке', same(missingFromJournal([12, 103], history), [48, 55]));

  const profile = readFileSync(join(ROOT, 'app', '(app)', 'talk-coordinator', 'our-speaker-profile', '[id].tsx'), 'utf8');
  check('карточка нашего брата сохраняет через узкий маршрут', /ourSpeakersApi\.setTalks\(/.test(profile));
  check('карточка нашего брата показывает номер и название', /<RepertoireList[\s\S]*?variant="ours"/.test(profile));
  check('карточка нашего брата предлагает добавить из журнала', /missingFromJournal\(kept, history\)/.test(profile));
  const guest = readFileSync(join(ROOT, 'app', '(app)', 'talk-coordinator', 'speakers.tsx'), 'utf8');
  check('приезжий: тот же выбор речей', /<RepertoirePicker[^>]*value=\{talks\}/.test(guest));
  const guestCard = readFileSync(join(ROOT, 'app', '(app)', 'talk-coordinator', 'speaker-profile', '[id].tsx'), 'utf8');
  check('приезжий: номер и название на карточке', /<RepertoireList[\s\S]*?variant="guest"/.test(guestCard));
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (failures) {
  console.error(`✗ Репертуар докладчика: ${failures} ошибок.`);
  process.exit(1);
}
console.log(`OK: репертуар докладчика — ${passed} проверок.`);
