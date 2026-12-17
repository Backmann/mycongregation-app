#!/usr/bin/env node
/**
 * Links are never parsed through query-string / decode-uri-component.
 *
 * decode-uri-component 0.2.2 (via @react-navigation/core > query-string 7)
 * hangs on a crafted percent-encoded link: about 4 000 characters of
 * `%C3%28` take ~30 s to decode, and it grows with the square of the length
 * (measured 17.12.2026). The fixed versions (0.5.x) arrive only with the Expo
 * 58 upgrade (stand docs/next-build.md, section 3).
 *
 * The vulnerable code sits in the bundle but is never called: expo-router
 * hands navigation its own getStateFromPath (built on URL), so the
 * @react-navigation one with queryString.parse stays unused. A trap in the
 * web build counted 0 calls over bad links in the query, the path and the
 * hash. This check keeps that true:
 *   1. our code does not import query-string or decode-uri-component, and
 *      does not take getStateFromPath from @react-navigation;
 *   2. our code does not give the navigation container its own `linking`;
 *   3. expo-router still passes its own getStateFromPath, and its parser
 *      still does not call queryString.parse.
 * When decode-uri-component >= 0.5.1 is installed the danger is gone; the
 * check then says so, and may be removed together with the alerts note.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NM = join(ROOT, 'node_modules');
const bad = [];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return [];
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [p] : [];
  });
}

const OWN = [
  [/from\s+['"]query-string['"]|require\(\s*['"]query-string['"]\s*\)/, 'imports query-string'],
  [/from\s+['"]decode-uri-component['"]|require\(\s*['"]decode-uri-component['"]\s*\)/, 'imports decode-uri-component'],
  [
    /import\s*\{[^}]*\bgetStateFromPath\b[^}]*\}\s*from\s*['"]@react-navigation\//,
    'takes getStateFromPath from @react-navigation (parses links with query-string)',
  ],
  [/<NavigationContainer\b[^>]*\blinking=/, 'gives NavigationContainer its own linking'],
];
for (const dir of ['app', 'components', 'lib']) {
  for (const f of files(join(ROOT, dir))) {
    const text = readFileSync(f, 'utf8');
    for (const [re, what] of OWN) if (re.test(text)) bad.push(`${relative(ROOT, f)}: ${what}`);
  }
}

const read = (p) => {
  const full = join(NM, p);
  if (!existsSync(full)) {
    bad.push(`node_modules/${p} is missing (run npm ci first, or expo-router moved it)`);
    return '';
  }
  return readFileSync(full, 'utf8');
};

const linkingConfig = read('expo-router/build/getLinkingConfig.js');
if (linkingConfig && !/getStateFromPath:\s*\(path, options\)\s*=>\s*\{\s*return \(0, linking_1\.getStateFromPath\)/.test(linkingConfig)) {
  bad.push('expo-router no longer passes its own getStateFromPath (getLinkingConfig.js) — links may reach queryString.parse');
}
for (const p of ['expo-router/build/fork/getStateFromPath.js', 'expo-router/build/fork/getStateFromPath-forks.js']) {
  const code = read(p)
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l))
    .join('\n');
  if (/queryString\.parse|decode-uri-component/.test(code)) bad.push(`${p} now parses with query-string`);
}

const ducPkg = join(NM, 'decode-uri-component/package.json');
const duc = existsSync(ducPkg) ? JSON.parse(readFileSync(ducPkg, 'utf8')).version : null;

if (bad.length) {
  console.error(`✗ Links must not be parsed by decode-uri-component ${duc ?? ''} (${bad.length}):`);
  for (const b of bad) console.error('  • ' + b);
  process.exit(1);
}
const [maj, min, pat] = (duc ?? '0.0.0').split('.').map(Number);
const fixed = maj > 0 || min > 5 || (min === 5 && pat >= 1);
console.log(
  fixed
    ? `✓ Links: decode-uri-component ${duc} is the fixed version — this check can be retired`
    : `✓ Links: parsed by expo-router (URL), decode-uri-component ${duc ?? 'absent'} stays unused`,
);
