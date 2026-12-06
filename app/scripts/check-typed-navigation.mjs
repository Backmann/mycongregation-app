#!/usr/bin/env node
/**
 * Every navigation is checked by the type checker (6 December 2026).
 *
 * `experiments.typedRoutes` tests each path against the screens that exist —
 * but only when nothing silences it. 222 navigations carried `as any` or
 * `as never`: a renamed screen passed tsc, lint and the bundler, and failed
 * in someone's hands. They were removed; a path only known while the app runs
 * goes through `runtimePath` (lib/route-path.ts), where that is said once.
 *
 * This keeps the casts from coming back. A route table checked elsewhere may
 * carry one on the line after a comment naming that check.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NAV =
  /(router\.(?:push|replace|navigate|dismissTo)\(|href=\{)[^;\n]*?\bas (?:any|never)\b/;
const PATHNAME = /pathname:\s*[^,\n]*\bas (?:any|never)\b/;

export function offences(text) {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    if (!NAV.test(line) && !PATHNAME.test(line)) return;
    const prev = lines[i - 1] ?? '';
    if (/check-[a-z-]+/.test(prev) && prev.trim().startsWith('//')) return;
    out.push(i + 1);
  });
  return out;
}

if (process.argv.includes('--self-test')) {
  const bad = [
    "router.push('/absences' as any)",
    "router.replace(`/publishers/${id}` as never)",
    "<Redirect href={'/stage' as any} />",
    "{ pathname: x as never, params }",
  ];
  const good = [
    "router.push('/absences')",
    "router.push(runtimePath(next))",
    "// checked by the gate (check-notification-routes)\n{ pathname: x as never }",
    "const t = value as never;",
  ];
  const miss = bad.filter((b) => offences(b).length === 0);
  const wrong = good.filter((g) => offences(g).length > 0);
  if (miss.length || wrong.length) {
    console.error('check-typed-navigation self-test failed', { miss, wrong });
    process.exit(1);
  }
  console.log('OK: typed-navigation rule self-test');
  process.exit(0);
}

const found = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|jsx?)$/.test(name)) {
      for (const line of offences(readFileSync(p, 'utf8'))) {
        found.push(`${relative(ROOT, p)}:${line}`);
      }
    }
  }
};
for (const d of ['app', 'components', 'lib']) walk(join(ROOT, d));

if (found.length) {
  console.error(
    'Переходы с «as any» / «as never» — путь не проверяется. Уберите приведение; путь, известный только во время работы, — через runtimePath (lib/route-path.ts):\n  ' +
      found.join('\n  '),
  );
  process.exit(1);
}
console.log('OK: every navigation is type-checked');
