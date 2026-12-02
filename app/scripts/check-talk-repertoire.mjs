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
  const { searchTalks, repertoireRows, journalOffer, historyOf, orderHisTalks, catalogueSections } = await import(
    pathToFileURL(join(out, 'rep.mjs'))
  );

  const CAT = [
    { number: 12, title: 'Как найти настоящую радость', isActive: true },
    { number: 48, title: 'Надежда, которая не подводит', isActive: true },
    { number: 64, title: 'Семья и её счастье', isActive: true },
    { number: 103, title: 'Мудрость для семьи', isActive: true },
    { number: 7, title: 'Как справиться с тревогой', isActive: false },
    { number: 9, title: 'Мир в сердце', isActive: false, retiredUntil: '2027-06-30' },
    { number: 13, title: 'Ещё одна речь', isActive: true },
    { number: 14, title: 'И ещё одна', isActive: true },
  ];

  let r = searchTalks('12, 48 103', CAT);
  check('несколько номеров сразу', r.numbers && same(r.talks.map((t) => t.number), [12, 48, 103]), JSON.stringify(r));
  r = searchTalks('№48; 999 ,12 12 1200', CAT);
  check('номер не из каталога назван, повтор — один раз, невозможный — отдельно', same(r.talks.map((t) => t.number), [12, 48]) && same(r.unknown, [999]) && same(r.impossible, [1200]), JSON.stringify(r));
  r = searchTalks('12-14', CAT);
  check('«12-14» — это 12, 13 и 14', same(r.talks.map((t) => t.number), [12, 13, 14]), JSON.stringify(r));
  r = searchTalks('ее счастье', CAT);
  check('«е» находит «ё»', same(r.talks.map((t) => t.number), [64]), JSON.stringify(r));
  r = searchTalks('речь', [...Array(12)].map((_, i) => ({ number: i + 1, title: `Речь ${i + 1}`, isActive: true })));
  check('найдено больше, чем показано — сказано', r.talks.length === 8 && r.more === 4, JSON.stringify({ n: r.talks.length, more: r.more }));
  r = searchTalks('семь', CAT);
  check('слово названия', same(r.talks.map((t) => t.number), [64, 103]) && !r.numbers, JSON.stringify(r));
  r = searchTalks('СЧАСТЬЕ семья', CAT);
  check('все слова, любой порядок и регистр', same(r.talks.map((t) => t.number), [64]), JSON.stringify(r));
  r = searchTalks('радость семья', CAT);
  check('нужны ВСЕ слова, а не любое', r.talks.length === 0, JSON.stringify(r));
  {
    const sec = catalogueSections(CAT);
    check('каталог листа: действующие по номеру, снятые отдельно', same(sec.active.map((x) => x.number), [12, 13, 14, 48, 64, 103]) && same(sec.retired.map((x) => x.number), [7, 9]), JSON.stringify(sec));
  }
  check('пустой поиск — ничего', searchTalks('   ', CAT).talks.length === 0);

  const TODAY = '2026-12-01';
  const history = historyOf(
    [
      { talkNumber: 12, date: '2026-10-01', tentative: false },
      { talkNumber: 12, date: '2026-11-01', tentative: false },
      { talkNumber: 12, date: '2026-12-14', tentative: false },
      { talkNumber: 48, date: '2026-12-14', tentative: true },
      { talkNumber: 55, date: '2026-09-01', tentative: false },
      { talkNumber: 77, date: '2026-09-01', tentative: true },
    ],
    TODAY,
  );
  check('предварительная прошедшая поездка — не «говорил»', !history.has(77));
  check('предварительная будущая — назначена', history.get(48)?.planned === 1 && history.get(48)?.nextDate === '2026-12-14');
  const rows = repertoireRows([103, 48, 12, 7, 9, 250, 12], CAT, history);
  check('по номеру, каждая раз', same(rows.map((x) => x.number), [7, 9, 12, 48, 103, 250]));
  check('говорил — важнее назначенной', same(rows.find((x) => x.number === 12).state, { kind: 'given', times: 2 }));
  check('назначена — с датой', same(rows.find((x) => x.number === 48).state, { kind: 'planned', date: '2026-12-14' }));
  check('ещё не говорил', rows.find((x) => x.number === 103).state.kind === 'fresh');
  check('снятая — помечена, не выброшена', rows.find((x) => x.number === 7).retired === true && rows.find((x) => x.number === 7).pausedUntil === null);
  check('снятая на время — с датой', rows.find((x) => x.number === 9).pausedUntil === '2027-06-30');
  check('нет в каталоге — без названия, помечена', rows.find((x) => x.number === 250).unknown && rows.find((x) => x.number === 250).title === null);
  check('название из каталога', rows.find((x) => x.number === 103).title === 'Мудрость для семьи');
  check('пустой репертуар: из журнала всё', same(journalOffer([], history), { kind: 'first', numbers: [12, 48, 55] }));
  check('заведённый: только назначенные, которых нет', same(journalOffer([12], history), { kind: 'planned', numbers: [48] }));
  check('снятую нарочно не предлагает снова', journalOffer([12, 48], history) === null);

  // Step 2: «Его речи» in the talk picker, in the order worth choosing.
  // №2 is flagged by the rule although heard long ago (it is planned soon);
  // №4 was heard more recently than №5.
  const T = [
    { number: 5, isActive: true, lastGivenAt: '2024-06-01' },
    { number: 3, isActive: true, lastGivenAt: null },
    { number: 9, isActive: false, lastGivenAt: null },
    { number: 4, isActive: true, lastGivenAt: '2026-01-01' },
    { number: 2, isActive: true, lastGivenAt: '2020-01-01' },
  ];
  const flagged = (tk) => tk.number === 2;
  check('у нас: не звучавшая первой, давно звучавшая раньше, под правилом и снятая в конце', same(orderHisTalks(T, true, flagged).map((x) => x.number), [3, 5, 4, 2, 9]), JSON.stringify(orderHisTalks(T, true, flagged).map((x) => x.number)));
  check('в поездке: по номеру, снятая в конце', same(orderHisTalks(T, false, flagged).map((x) => x.number), [2, 3, 4, 5, 9]));
  const selector = readFileSync(join(ROOT, 'components', 'PublicTalkSelector.tsx'), 'utf8');
  check('выбор речи: блок «Его речи» и весь каталог ниже', /pickers\.hisTalks/.test(selector) && /pickers\.wholeCatalog/.test(selector) && /orderHisTalks\(/.test(selector));
  check('выбор речи: речь вне репертуара сказана на поле', /pickers\.notInRepertoire/.test(selector));
  const log = readFileSync(join(ROOT, 'app', '(app)', 'talk-coordinator', 'log.tsx'), 'utf8');
  check('журнал: оба выбора речи знают репертуар докладчика', (log.match(/repertoire=\{speakerRepertoire\}/g) ?? []).length === 2);
  check('быстрая форма «Договорился»: наш брат — его репертуар, без него — журнал', /\(p\.publicTalkNumbers \?\? \[\]\)\.length > 0\s*\?\s*\[\.\.\.\(p\.publicTalkNumbers \?\? \[\]\)\]\s*:\s*\[\.\.\.\(given\.get\(p\.id\) \?\? \[\]\)\]/.test(log));
  const form = readFileSync(join(ROOT, 'components', 'AssignmentForm.tsx'), 'utf8');
  check('программа: выбор публичной речи знает репертуар докладчика', /repertoire=\{speakerRepertoire\}/.test(form));
  const ours = readFileSync(join(ROOT, 'app', '(app)', 'talk-coordinator', 'our-speakers.tsx'), 'utf8');
  check('«Наши докладчики»: поиск по речи', /searchTalks\(q, catalogue/.test(ours) && /if \(givesOf\(p\)\.length > 0\) return true;/.test(ours));

  const profile = readFileSync(join(ROOT, 'app', '(app)', 'talk-coordinator', 'our-speaker-profile', '[id].tsx'), 'utf8');
  check('карточка нашего брата сохраняет через узкий маршрут', /ourSpeakersApi\.setTalks\(/.test(profile));
  check('карточка нашего брата показывает номер и название', /<RepertoireList[\s\S]*?variant="ours"/.test(profile));
  check('карточка нашего брата предлагает добавить из журнала', /journalOffer\(kept, history\)/.test(profile));
  check('сохранение называет список, с которого начали', /previous: base/.test(profile) && /previous: kept/.test(profile));
  check('правка с другого устройства переносится в черновик', /for \(const n of stored\) if \(!was\.has\(n\)\) next\.add\(n\);/.test(profile) && /for \(const n of base\) if \(!now\.has\(n\)\) next\.delete\(n\);/.test(profile));
  const guest = readFileSync(join(ROOT, 'app', '(app)', 'talk-coordinator', 'speakers.tsx'), 'utf8');
  check('лист репертуара: каталог с отметками и подсказка из журнала', /<RepertoirePicker[\s\S]*?\bbrowse\b[\s\S]*?suggest=\{journalOffer\(\[\], history\)/.test(profile));
  check('лист репертуара прокручивается (свой KeyboardScroll, окно fills)', /<KeyboardScroll[\s\S]{0,300}?<RepertoirePicker/.test(profile) && /\n\s*fills\n/.test(profile));
  check('лист репертуара: без изменений кнопка только закрывает', /if \(!draftChanged\) \{\s*setEditing\(false\);\s*return;/.test(profile) && /repertoire\.saveCount/.test(profile));
  const picker = readFileSync(join(ROOT, 'components', 'RepertoirePicker.tsx'), 'utf8');
  check('отмеченная строка остаётся на месте (каталог и найденное)', (picker.match(/row\(tk\.number, have\.has\(tk\.number\)\)/g) ?? []).length === 2);
  check('в своём листе «Выбрано» — строка номеров, а не строки', /browse \? \(\s*<View style=\{styles\.chips\}>/.test(picker));
  check('первая отметка и последняя снятая не двигают список', /useState\(value\.length === 0\)/.test(picker) && /offerHere && offer\.length > 0/.test(picker) && /value\.length > 0 \|\| browse/.test(picker));
  check('снятые — в конце, свёрнуты', /useState\(false\)/.test(picker) && /sections\.retired\.map/.test(picker) && /aria-expanded=\{showRetired\}/.test(picker));
  check('выбор речей: строки — флажки, у листа есть отступы', /accessibilityRole="checkbox"/.test(picker) && /sheetBody: \{ paddingHorizontal: 16/.test(profile));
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
