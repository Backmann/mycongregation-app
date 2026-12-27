/**
 * «Кому выдать» (lib/whom-to-give.ts, R-76, 27 December 2026): everybody once,
 * in the right group; whoever's home is not known is not pushed down for it;
 * no distances — no «near» group; and the window says so in every language.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ts = createRequire(join(ROOT, 'package.json'))('typescript');
const out = mkdtempSync(join(ROOT, '.check-whom-'));
let failures = 0;
let passed = 0;
const check = (name, got, want) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) passed += 1;
  else {
    failures += 1;
    console.error(`✗ ${name}\n    got:  ${g}\n    want: ${w}`);
  }
};
try {
  const src = readFileSync(join(ROOT, 'lib', 'whom-to-give.ts'), 'utf8');
  writeFileSync(
    join(out, 'w.mjs'),
    ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText,
  );
  const { whomGroups, wholeMonths, kmWords } = await import(pathToFileURL(join(out, 'w.mjs')));
  const p = (id, o = {}) => ({ publisherId: id, name: id, holds: [], lastEndedOn: null, askedOn: null, ...o });
  const people = [
    p('A-none'),
    p('B-free-short', { lastEndedOn: '2026-12-01' }),
    p('C-holds-near', { holds: ['N4'] }),
    p('D-free-long', { lastEndedOn: '2026-01-10' }),
    p('E-near', { lastEndedOn: '2026-07-01' }),
    p('F-asks-late', { askedOn: '2026-12-26' }),
    p('G-inside'),
    p('H-asks-first-near', { askedOn: '2026-12-20', holds: ['N9'] }),
    p('I-just-outside', { lastEndedOn: '2026-06-01' }),
    p('K-none-far'),
  ];
  const km = new Map([['C-holds-near', 0.2], ['E-near', 3], ['G-inside', 0], ['H-asks-first-near', 1], ['I-just-outside', 3.1], ['K-none-far', 9]]);
  const shape = (gs) => Object.fromEntries(gs.map((g) => [g.key, g.people.map((x) => x.name)]));
  const all = whomGroups(people, km);
  check('the groups in their order', all.map((g) => g.key), ['asks', 'near', 'free', 'none', 'has']);
  check('who is where', shape(all), {
    asks: ['H-asks-first-near', 'F-asks-late'],
    near: ['G-inside', 'E-near'],
    free: ['D-free-long', 'I-just-outside', 'B-free-short'],
    none: ['A-none', 'K-none-far'],
    has: ['C-holds-near'],
  });
  check('everybody once', all.flatMap((g) => g.people).length, people.length);
  // The assistant, or homes that could not be read: the same people, no «near».
  const blind = whomGroups(people, null);
  check('without distances no «near»', blind.map((g) => g.key), ['asks', 'free', 'none', 'has']);
  check('without distances everybody still once', new Set(blind.flatMap((g) => g.people)).size, people.length);
  check('without distances: by time alone', shape(blind).free, ['D-free-long', 'I-just-outside', 'E-near', 'B-free-short']);
  check('empty groups are not there', whomGroups([p('x')], new Map()).map((g) => g.key), ['none']);

  check('months, whole', wholeMonths('2026-07-27', '2026-12-27'), 5);
  check('months, a day short', wholeMonths('2026-07-28', '2026-12-27'), 4);
  check('months over the year', wholeMonths('2025-10-24', '2026-12-27'), 14);
  check('less than a month', wholeMonths('2026-12-13', '2026-12-27'), 0);
  check('never negative', wholeMonths('2027-01-01', '2026-12-27'), 0);
  check('km, ru', kmWords(1.4, 'ru'), '1,4');
  check('km, en', kmWords(1.4, 'en'), '1.4');
  check('km, whole beyond five', kmWords(6.3, 'de'), '6');

  // The window itself: distances are asked for only by whoever may see homes,
  // the list is drawn once, from what was asked anew (a row must not move
  // under a finger), the map is not held back by them, and nobody
  // is told off by a word.
  const sheet = readFileSync(join(ROOT, 'components', 'territories', 'AssignSheet.tsx'), 'utf8');
  check('near is asked for by the readers of homes only', /enabled: visible && access\.data\?\.homes === true/.test(sheet), true);
  check('drawn from fresh answers only', /const settled = !q\.isFetching && !access\.isLoading && !nearQ\.isFetching;/.test(sheet), true);
  check('and drawn once', /else if \(!shown && settled && q\.data\)/.test(sheet) && /data=\{shown\?\.people\}/.test(sheet), true);
  check('given out: not held back by the distances', /predicate: \(x\) => x\.queryKey\[1\] !== 'near'/.test(sheet), true);
  for (const lang of ['ru', 'de', 'en']) {
    const a = JSON.parse(readFileSync(join(ROOT, 'locales', `${lang}.json`), 'utf8')).territories.assign;
    for (const k of ['asks', 'near', 'free', 'none', 'has']) check(`${lang}: group ${k} has a name`, !!a.groups?.[k], true);
    check(`${lang}: the reason is left to him`, /вы|Sie|you/i.test(a.groups?.noneHint ?? ''), true);
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
console.log(failures ? `\n❌ ${failures} of ${passed + failures}` : `✅ «Кому выдать»: ${passed} проверок`);
process.exit(failures ? 1 : 0);
