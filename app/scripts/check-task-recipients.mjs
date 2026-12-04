#!/usr/bin/env node
/**
 * Tasks for any work and anyone (R-12, 4 December 2026), kept so.
 *
 * - The form sends «Кому» as `recipients` — every kind in one list — and
 *   never again the old pair alone, which can say neither an office nor a
 *   group (the server would keep the rows, but the form could not change
 *   them).
 * - Every screen that says whom a task is for reads the recipients: the
 *   list, the list to the meeting and its print. Before, the agenda named
 *   only the first brother, and a task for the committee read as nobody's.
 * - The doer marks his own part: «Мои задачи» has «Сделано» and «Отменить»;
 *   the read-only screen of before must not come back.
 * - Each kind of recipient is named somewhere in lib/task-recipients.ts.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const bad = [];
const need = (rel, re, what) => {
  if (!re.test(read(rel))) bad.push(`${rel}: ${what}`);
};
const never = (rel, re, what) => {
  if (re.test(read(rel))) bad.push(`${rel}: ${what}`);
};

const FORM = 'app/(app)/tasks/index.tsx';
need(FORM, /<TaskRecipientsField\b/, 'форма без поля «Кому» всех видов');
need(FORM, /\n\s+recipients,\n\s+completion,/, 'сохранение не отправляет recipients и completion');
never(FORM, /assigneePublisherIds:\s*kind/, 'сохранение снова шлёт старую пару полей');
need(FORM, /whoLine\(task, t\)/, 'строка списка не называет адресатов');
need('app/(app)/tasks/agenda.tsx', /whoLine\(task, t\)/, 'список к встрече не называет адресатов');
need('lib/agendaPdf.ts', /opts\.whoOf\?\.\(task\)/, 'печать списка не называет адресатов');

const MINE = 'app/(app)/profile/my-tasks.tsx';
need(MINE, /meApi\.taskDone\(/, '«Мои задачи» без «Сделано»');
need(MINE, /meApi\.taskUndone\(/, '«Мои задачи» без «Отменить»');
need(MINE, /keys: task\.marked \}/, '«Отменить» в полосе снимает больше, чем отметило это нажатие');
never(MINE, /mine\.readOnly/, 'вернулся экран «только просмотр»');

const LIB = 'lib/task-recipients.ts';
for (const kind of ['publisher', 'responsibility', 'service_group', 'service_committee', 'body_of_elders']) {
  need(LIB, new RegExp(`case "${kind}"`), `вид «${kind}» не назван`);
}

if (bad.length) {
  console.error(`✗ Задачи для любого исполнителя (R-12) — ${bad.length}:`);
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log('✓ Задачи для любого исполнителя (R-12): форма, список, повестка, печать, «Мои задачи»');
