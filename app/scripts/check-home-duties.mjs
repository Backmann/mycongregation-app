#!/usr/bin/env node
/**
 * Home: what a person's duties ask of him is ONE list — «Нужно сделать ·
 * По обязанностям в собрании» — not cards of their own above «Ваше
 * ближайшее» (30 November 2026, Lionel: the announcements card crowded the
 * top of the screen).
 *
 *  - The announcements line for the writers is a line of that list, and the
 *    FIRST one, so the top three always hold it (the section is barely used;
 *    under «ещё N» it would not be seen).
 *  - No card of its own comes back between the greeting and «Ваше ближайшее».
 *  - The chairman's announcements are a line INSIDE the meeting he chairs, in
 *    both places a meeting is drawn: the «Ваше ближайшее» card (NextBody) and
 *    its row of the two weeks (30 November 2026; «Важно» went the same way).
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const home = readFileSync(join(ROOT, 'app/(app)/home/index.tsx'), 'utf8');
const bad = [];

const todo = home.slice(home.indexOf('function TodoSection('));
const ann = todo.indexOf('key="announcements"');
const firstOther = Math.min(
  ...['key="not-held"', 'key="collection"', 'key="programme"', 'key="tasks"', 'key="attendance"']
    .map((k) => todo.indexOf(k))
    .filter((i) => i >= 0),
);
if (ann < 0) bad.push('в «Нужно сделать» нет строки объявлений (key="announcements")');
else if (ann > firstOther) bad.push('строка объявлений не первая среди обязанностей — её спрячет «ещё N»');
if (!/!toDecide\b/.test(todo.slice(0, todo.indexOf('return null')))) {
  bad.push('«Нужно сделать» скрывается целиком, даже когда есть объявления решить');
}
if (/AnnouncementsWriterLine/.test(home)) {
  bad.push('отдельная карточка AnnouncementsWriterLine снова на Главной');
}

if (/AnnouncementsHomeCard/.test(home)) {
  bad.push('отдельная карточка председателя AnnouncementsHomeCard снова на Главной');
}
const nextBody = home.slice(home.indexOf('function NextBody('), home.indexOf('function MineLine('));
if (!/<ChairAnnouncementsLine\b/.test(nextBody)) {
  bad.push('в карточке «Ваше ближайшее» нет строки объявлений председателя');
}
const rows = (home.match(/<ChairAnnouncementsLine\b/g) ?? []).length;
if (rows < 2) bad.push('строка объявлений председателя есть не в обоих местах, где рисуется встреча');

if (bad.length) {
  console.error(`✗ Главная: дела по обязанностям — одним списком (${bad.length}):`);
  for (const b of bad) console.error(`  • ${b}`);
  process.exit(1);
}
console.log('OK: объявления — первой строкой «Нужно сделать»; у председателя — внутри его встречи; отдельных карточек нет.');
