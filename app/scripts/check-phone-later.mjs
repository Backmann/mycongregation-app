#!/usr/bin/env node
/**
 * The phone scripts press «Позже» only on the yearly contacts window.
 *
 * Every Android script answers that window the way a person would: «Позже».
 * They found the button by its word alone. The elders' tasks list has a
 * group headed «Позже» too (tasks due after this week), and the run of
 * 13 December 2026 tapped that heading for the whole fifteen-second wait,
 * then reported /tasks as never drawn — a false warning about a screen that
 * stood there the whole time.
 *
 * So: in scripts/android-*.mjs, every place that looks for a node reading
 * «Позже» must also require the window's own button «Данные верны» within
 * the few lines before it.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(DIR).filter((f) => /^android-.*\.mjs$/.test(f));
const bad = [];
let seen = 0;
for (const f of files) {
  const lines = readFileSync(join(DIR, f), 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!/text === 'Позже'/.test(line)) return;
    seen += 1;
    const before = lines.slice(Math.max(0, i - 4), i + 1).join('\n');
    if (!before.includes("'Данные верны'")) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
}
if (!files.length || !seen) {
  console.error('check-phone-later: no phone script looks for «Позже» — the check reads nothing; fix the check');
  process.exit(1);
}
if (bad.length) {
  console.error('«Позже» found by its word alone (the tasks list has a heading «Позже»); require «Данные верны» too:');
  for (const b of bad) console.error('  ' + b);
  process.exit(1);
}
console.log(`ok: ${seen} places in ${files.length} phone scripts press «Позже» only on the contacts window`);
