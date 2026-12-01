#!/usr/bin/env node
/**
 * The elders' agenda stays outside the application (Lionel, 1 December 2026).
 *
 * The questions before the body of elders can be grave and confidential; the
 * coordinator and his assistant write them for themselves. The meeting stays
 * as an appointment and the tasks stay. Nothing in the app may write or read
 * a question again, keep a minute-taker, or offer the task area «care»
 * (забота о возвещателях в особых обстоятельствах) — a task in it says no
 * less than a question would.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const bad = [];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return [];
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

const FORBIDDEN = [
  [/\/tasks\/meetings\/\$\{[^}]+\}\/items/, 'запрос вопросов встречи'],
  [/\/tasks\/items\//, 'запрос к вопросу повестки'],
  [/minuteTaker/, 'протоколист встречи'],
  [/\/tasks\/archive/, 'архив повесток'],
];
for (const dir of ['app', 'components', 'lib']) {
  for (const f of files(join(ROOT, dir))) {
    const text = readFileSync(f, 'utf8');
    for (const [re, what] of FORBIDDEN) {
      if (re.test(text)) bad.push(`${relative(ROOT, f)}: ${what}`);
    }
  }
}

const api = readFileSync(join(ROOT, 'lib/api.ts'), 'utf8');
const area = /export type TaskArea =([^;]*);/.exec(api)?.[1] ?? '';
if (/"care"/.test(area)) bad.push('lib/api.ts: область задач «care» вернулась в TaskArea');
const areas = readFileSync(join(ROOT, 'lib/task-areas.ts'), 'utf8');
if (/['"]care['"]/.test(areas)) bad.push('lib/task-areas.ts: область «care» снова предлагается');

if (bad.length) {
  console.error(`✗ Повестка совета — вне приложения (решение 01.12.2026) (${bad.length}):`);
  for (const b of bad) console.error('  • ' + b);
  process.exit(1);
}
console.log('✓ Повестка совета вне приложения: нет вопросов, протоколиста, архива и области «Забота»');
