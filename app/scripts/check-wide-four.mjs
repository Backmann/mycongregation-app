#!/usr/bin/env node
/**
 * Four sections on a wide window (2 December 2026): the pioneer school as a
 * table, the task forms as a window in the middle, the buttons of unread
 * notices at their own width, the profile in two columns. A phone and a
 * tablet stay as they were — the school and the profile keep the reading
 * column on a tablet although their route is now an overview one.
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

const school = read('app', '(app)', 'pioneer-school', '[id].tsx');
check('школа: таблица только с ширины бокового меню', /const asTable = winWidth >= SIDE_NAV_FROM;/.test(school) && /\{asTable \? \(\s*<SchoolTable/.test(school));
check('школа: на планшете прежняя колонка чтения', /!asTable && winWidth >= WIDE_FROM\s*\?\s*\{ maxWidth: READING_WIDTH - 32/.test(school));
check('школа: дни за краем названы словами', /pioneerSchool\.moreDays/.test(school));
check('школа: обязанность — одна строка по виду и номеру', /`\$\{d\.dutyType\}:\$\{d\.slotIndex\}`/.test(school));

for (const [file, fn] of [['index.tsx', 'TaskForm'], ['agenda.tsx', 'MeetingForm']]) {
  const s = read('app', '(app)', 'tasks', file);
  const start = s.indexOf(`function ${fn}(`);
  const body = s.slice(start);
  const hook = body.indexOf('const wideWindow = useWindowDimensions().width >= SIDE_NAV_FROM;');
  const firstReturn = body.search(/\n  (if \([^)]*\) )?return\b/);
  check(`задачи/${file}: окно посередине на широком`, /variant=\{wideWindow \? "centered" : "bottom"\}/.test(s));
  check(`задачи/${file}: ширина окна — до любого return`, hook > 0 && hook < firstReturn);
}

const ann = read('app', '(app)', 'announcements', 'index.tsx');
check('объявления: кнопки своей ширины на широком', /compactBtns && s\.unreadMainWide/.test(ann) && /unreadMainWide: \{ flexGrow: 0/.test(ann));

const prof = read('app', '(app)', 'profile', 'index.tsx');
const wideAt = prof.indexOf('const wide = winWidth >= SIDE_NAV_FROM;');
const userReturn = prof.indexOf('if (!user) return null;');
check('профиль: хук ширины до return', wideAt > 0 && wideAt < userReturn);
check('профиль: входы и выход справа на широком', /\{wide \? \(\s*<View style=\{styles\.colRight\}>\s*\{sessionsBlock\}\s*\{logoutBlock\}/.test(prof));
check('профиль: на телефоне прежний порядок', /\{wide \? null : sessionsBlock\}/.test(prof) && /\{wide \? null : logoutBlock\}/.test(prof));
check('профиль: на планшете прежняя колонка чтения', /maxWidth: READING_WIDTH - 32/.test(prof));

const widths = read('lib', 'screen-width.ts');
check('экраны школы и профиля — обзорной ширины', widths.includes("'/pioneer-school/[id]'") && widths.includes("'/profile',"));

if (failures) {
  console.error(`✗ Широкий экран четырёх разделов: ${failures} ошибок.`);
  process.exit(1);
}
console.log(`OK: широкий экран четырёх разделов — ${passed} проверок.`);
