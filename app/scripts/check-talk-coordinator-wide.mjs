#!/usr/bin/env node
/**
 * The talk coordinator on a wide window (2 December 2026).
 *
 * - the three directories show the card beside the list from the width of
 *   the side menu; a phone and a tablet open it as a screen of its own;
 * - their hooks stand before any loading return (a list that loads first
 *   and then calls useSplit() breaks the order of hooks);
 * - the card body lives in components/talk-coordinator, its route only reads
 *   the id — one card, drawn in two places;
 * - the coordinator's page puts the next eight weekends beside the desk only
 *   on a wide window, and an empty weekend is the desk's own «needs a guest».
 *
 * Called DIRECTLY from the gate, never through package.json `scripts`.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
let failures = 0;
let passed = 0;
const check = (name, ok) => {
  if (ok) passed += 1;
  else {
    failures += 1;
    console.error(`✗ ${name}`);
  }
};

const split = read('components', 'talk-coordinator', 'SplitView.tsx');
// Since 4 December 2026 the line is the app's one list-and-item layout's.
check('рядом — с ширины бокового меню', /import \{ ListDetail, useSplit \} from "\.\.\/ListDetail"/.test(split) && /width >= SIDE_NAV_FROM/.test(read('components', 'ListDetail.tsx')));

const widths = read('lib', 'screen-width.ts');
for (const [file, card, route] of [
  ['speakers.tsx', 'SpeakerProfile', 'speaker-profile'],
  ['our-speakers.tsx', 'OurSpeakerProfile', 'our-speaker-profile'],
  ['congregations.tsx', 'CongregationProfile', 'congregation-profile'],
]) {
  const s = read('app', '(app)', 'talk-coordinator', file);
  check(`${file}: карточка рядом со списком`, new RegExp(`<SplitView[\\s\\S]*?<${card} key=\\{shown\\} id=\\{shown\\}`).test(s));
  check(`${file}: на узком экране — отдельный экран карточки`, new RegExp(`split \\? setPicked\\([a-z]\\.id\\) : router\\.push\\(\\s*\`/talk-coordinator/${route}/`).test(s));
  const hook = s.indexOf('const split = useSplit();');
  const loading = s.indexOf('if (listQuery.isLoading)');
  check(`${file}: хуки до возврата «загружается»`, hook > 0 && (loading < 0 || hook < loading));
  check(`${file}: экран широкий`, widths.includes(`'/talk-coordinator/${file.replace('.tsx', '')}'`));
  const routeFile = read('app', '(app)', 'talk-coordinator', route, '[id].tsx');
  check(`${route}: маршрут только читает id`, routeFile.split('\n').length <= 12 && new RegExp(`<${card} id=\\{id\\}`).test(routeFile));
}

const hub = read('app', '(app)', 'talk-coordinator', 'index.tsx');
check('главная: доска только на широком', /const board: BoardWeek\[\] = wide\s*\?/.test(hub) && /\{wide \? \(\s*<View style=\{styles\.colRight\}>/.test(hub));
check('главная: пустая неделя — это «нужен гость» самого стола', /a\.reason === 'needs_guest'\)\.map\(\(a\) => a\.weekStartDate\)/.test(hub));
check('главная: на телефоне блоки с прежним промежутком', /wide \? styles\.colLeft : styles\.colPlain/.test(hub) && /colPlain: \{ gap: 12 \}/.test(hub));

if (failures) {
  console.error(`✗ Координатор речей на широком экране: ${failures} ошибок.`);
  process.exit(1);
}
console.log(`OK: координатор речей на широком экране — ${passed} проверок.`);
