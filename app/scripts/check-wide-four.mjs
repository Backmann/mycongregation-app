#!/usr/bin/env node
/**
 * Four sections on a wide window (2 December 2026): the pioneer school as a
 * table, the meeting form as a window in the middle (the task list since 3
 * December as a list beside the chosen task), the buttons of unread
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

// The task list (3 December 2026): on a wide window the list beside the
// chosen task (components/ListDetail.tsx) replaced the window in the middle.
{
  const s = read('app', '(app)', 'tasks', 'index.tsx');
  const start = s.indexOf('export default function TasksScreen(');
  const body = s.slice(start);
  const hook = body.indexOf('const split = useSplit();');
  const firstReturn = body.search(/\n  (if \([^)]*\) )?return\b/);
  check('задачи: ширина — до любого return', hook > 0 && hook < firstReturn);
  check('задачи: на широком — список и задача рядом', /<ListDetail[\s\S]{0,200}<TaskPane/.test(s));
  check('задачи: окно поверх — только без раскладки', /\{split \? null : \(\s*<TaskForm/.test(s));
  check('задачи: выбранная — в адресе', /useChosen\("task"\)/.test(s));
  check('задачи: планшет — прежняя колонка чтения', /!split && wideEnough && styles\.readingColumn/.test(s));
  // One draft for the sheet and the pane (review, 3 December 2026): two lost
  // the words when the width crossed 1024.
  check('задачи: один черновик на окно и панель', (s.match(/useTaskDraft\(/g) ?? []).length === 2 && (s.match(/useUnsaved\(d\.dirty, d\.save, d\.discard\)/g) ?? []).length === 1);
  const tlay = read('app', '(app)', 'tasks', '_layout.tsx');
  check('задачи: стрелка в шапке спрашивает', /guard=\{\(go\) => void leave\(go\)\}/.test(tlay) && /headerLeft: \(\) => <TasksBack \/>/.test(tlay));
  check('задачи: выбранная по умолчанию и изменённая — в адрес', /if \(d\.dirty && !chosen && selectedId\) setChosen\(selectedId\)/.test(s));
  check('задачи: закрытие окна и уход с экрана спрашивают', /<TaskForm d=\{d\} onClose=\{\(\) => void leave\(/.test(s) && /addListener\("beforeRemove"/.test(s));
}

for (const [file, fn] of [['agenda.tsx', 'MeetingForm']]) {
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

// The week beside the open announcement (4 December 2026).
check('объявления: обзорная ширина', read('lib', 'screen-width.ts').includes("'/announcements',"));
check('объявления: неделя и объявление рядом', /<ListDetail\b/.test(ann) && /useChosen\('a'\)/.test(ann) && /useChosen\('week'\)/.test(ann));
check('объявления: несохранённое спрашивает', /useUnsaved\(d\.dirty, d\.save, d\.discard\)/.test(ann) && /beforeRemove/.test(ann));
check('объявления: стрелка шапки спрашивает', /guard=\{\(go\) => void leave\(go\)\}/.test(read('app', '(app)', 'announcements', '_layout.tsx')));
check('объявления: образец — та же карточка, что у председателя', /<ReadCard\b/.test(ann) && /<ReadCard\b/.test(read('components', 'announcements', 'ReadList.tsx')));
check('объявления: один черновик для шторки и панели', (ann.match(/useAnnouncementDraft\(/g) ?? []).length === 1);
check('объявления: на планшете прежняя колонка чтения', /frameReading: \{ maxWidth: READING_WIDTH - 56 \}/.test(ann));

// The talk coordinator's lists: the app's one layout, the choice in the
// address (4 December 2026).
check('речи: раскладка — общая ListDetail', /<ListDetail\b/.test(read('components', 'talk-coordinator', 'SplitView.tsx')));
for (const [f, name] of [['speakers', 'speaker'], ['congregations', 'congregation'], ['our-speakers', 'speaker']]) {
  check(`речи/${f}: выбранное в адресе`, read('app', '(app)', 'talk-coordinator', `${f}.tsx`).includes(`useChosen('${name}')`));
}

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
console.log(`OK: широкий экран четырёх разделов и объявлений — ${passed} проверок.`);
