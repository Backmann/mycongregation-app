#!/usr/bin/env node
/**
 * A task's name has ONE place: lib/task-title.ts (29 November 2026).
 *
 * The tasks the app raises store their KIND as the title, and each screen
 * wrote the words itself: the tasks screen with the period, «Мои задачи»
 * without, Home not at all — it showed «pioneer_meeting · просрочено…».
 * Here: nobody but lib/task-title.ts builds `tasks.calendar.${…}`, and Home's
 * pending line, «Мои задачи» and the tasks screen ask it. (The journal names
 * kinds of its own changes, not tasks, and keeps its own reading.)
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED = new Set(['lib/task-title.ts', 'lib/journal-entry.ts', 'lib/journal-words.ts']);
const MUST_ASK = [
  'app/(app)/tasks/index.tsx',
  'app/(app)/profile/my-tasks.tsx',
  'app/(app)/home/index.tsx',
  // The elders' agenda and its printed sheet list open tasks too — the app's
  // own among them (review of 29 November: «memorial_campaign» raw).
  'app/(app)/tasks/agenda.tsx',
];

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(name)) files.push(p);
  }
};
for (const d of ['app', 'components', 'lib']) walk(join(ROOT, d));

const bad = [];
for (const f of files) {
  const rel = relative(ROOT, f).split('\\').join('/');
  const src = readFileSync(f, 'utf8');
  if (!ALLOWED.has(rel) && /tasks\.calendar\.\$\{/.test(src)) {
    bad.push(`${rel}: пишет название задачи сам — спросите lib/task-title.ts`);
  }
}
for (const rel of MUST_ASK) {
  const src = readFileSync(join(ROOT, rel), 'utf8');
  if (!/from ["']\.\.\/\.\.\/\.\.\/lib\/task-title["']/.test(src)) {
    bad.push(`${rel}: не берёт название задачи из lib/task-title.ts`);
  }
  // Importing it is not enough: the stored title must not be shown raw.
  if (/\{\s*task\.title\s*\}/.test(src)) {
    bad.push(`${rel}: показывает {task.title} как есть — спросите taskTitle(…)`);
  }
}
// The printed agenda gets the name handed in; it must not print the stored one.
{
  const pdf = readFileSync(join(ROOT, 'lib/agendaPdf.ts'), 'utf8');
  if (/esc\(task\.title\)/.test(pdf) || !/titleOf\(task\)/.test(pdf)) {
    bad.push('lib/agendaPdf.ts: печатает task.title — берите opts.titleOf(task)');
  }
}
if (bad.length) {
  console.error(`✗ Название задачи пишется не в одном месте (${bad.length}):`);
  for (const b of bad) console.error(`  • ${b}`);
  process.exit(1);
}
console.log('OK: название задачи — только из lib/task-title.ts.');
