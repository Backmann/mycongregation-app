#!/usr/bin/env node
/**
 * A door to the new-event form that names a kind is shown only to whoever
 * may keep THAT kind (29 November 2026).
 *
 * The form opens for several rights at once — the council for every kind,
 * the cleaning coordinator for the general cleaning, the service overseer
 * for campaigns. «May open the form» is therefore not «may make this kind»:
 * the cleaning week's «назначить» showed itself to the service overseer and
 * opened a campaign form on the cleaning Saturday. Every file that links to
 * `/special-events/new?kind=<x>` must ask `mayKeepEvent(…, '<x>')`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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
let doors = 0;
for (const f of files) {
  const rel = relative(ROOT, f).split('\\').join('/');
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\/special-events\/new\?kind=([a-z_]+)/g)) {
    doors++;
    const kind = m[1];
    const asks = new RegExp(`mayKeepEvent\\([^)]*['"]${kind}['"]\\)`).test(src);
    if (!asks) {
      bad.push(`${rel}: ссылка на форму с видом «${kind}» без mayKeepEvent(…, '${kind}')`);
    }
  }
}
// «15 часов подсобным» on a campaign is an elder's decision (30 November
// 2026): the switch is turned only by an elder or an administrator — the
// service overseer's assistant may be a ministerial servant.
{
  const form = readFileSync(join(ROOT, 'components/SpecialEventForm.tsx'), 'utf8');
  const rule = /maySetReducedHours\s*=\s*perms\.isAdmin\s*\|\|\s*perms\.isElder/.test(form);
  const used = /disabled=\{[^}]*!maySetReducedHours[^}]*\}/.test(form);
  if (!rule || !used) {
    bad.push('components/SpecialEventForm.tsx: переключатель «15 часов» не закрыт для не-старейшин');
  }
}
if (doors === 0) {
  console.error('✗ Не найдено ни одной ссылки на форму события с видом — проверка ослепла.');
  process.exit(1);
}
if (bad.length) {
  console.error(`✗ Дверь к форме события видна не тем, кто может этот вид (${bad.length}):`);
  for (const b of bad) console.error(`  • ${b}`);
  process.exit(1);
}
console.log(`OK: ${doors} ссылок на форму события — каждая спрашивает право на свой вид.`);
