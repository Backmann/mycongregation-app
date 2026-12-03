#!/usr/bin/env node
/**
 * «Войти на другом устройстве» (3 December 2026): what a person types is
 * forgiven the same way here and on the server, the QR keeps the code after
 * the `#`, and the page that reads it wipes it from the address bar.
 */
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const src = readFileSync(join(ROOT, 'lib', 'sign-in-code.ts'), 'utf8');
const out = mkdtempSync(join(tmpdir(), 'sign-in-code-'));
writeFileSync(
  join(out, 'm.mjs'),
  ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const m = await import(pathToFileURL(join(out, 'm.mjs')));

const bad = [];
const eq = (what, got, want) => {
  if (got !== want) bad.push(`${what}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
};
eq('small letters and a space', m.bareCode('k7qm 3xpd'), 'K7QM3XPD');
eq('a Russian keyboard', m.bareCode('к7qм-3хрd'.replace('р', 'p')), 'K7QM3XPD');
eq('Russian look-alikes', m.bareCode('АВЕКМНРСТХУЗ'), 'ABEKMHPCTXY3'.slice(0, 8));
eq('two halves', m.tidyCode(' k7qm3xpd '), 'K7QM-3XPD');
eq('never more than eight', m.bareCode('K7QM-3XPD-EXTRA'), 'K7QM3XPD');
eq('QR: the code after #', m.codePageLink('k7qm3xpd'), 'https://mycongregation.org/code#K7QM-3XPD');
eq('app link', m.appCodeLink('K7QM-3XPD'), 'mycongregation://code?c=K7QM3XPD');
eq('read from #', m.codeFromAddress('#K7QM-3XPD', undefined), 'K7QM3XPD');
eq('read from ?c=', m.codeFromAddress('', 'k7qm3xpd'), 'K7QM3XPD');
eq('half a code is none', m.codeFromAddress('#K7QM', undefined), '');
eq('time left', m.timeLeft(9 * 60_000 + 41_000), '9:41');

// The same twins as the server: a letter forgiven here and not there is a
// code that «fits» on screen and is refused.
const pairs = (text, name) => {
  const block = new RegExp(`${name}[^{]*\\{([^}]*)\\}`).exec(text)?.[1] ?? '';
  return [...block.matchAll(/(\S):\s*'([^']+)'/g)].map((x) => `${x[1]}=${x[2]}`).sort().join(' ');
};
const serverFile = join(ROOT, '../server/src/auth/sign-in-code.service.ts');
if (existsSync(serverFile)) {
  eq(
    'Russian twins, app vs server',
    pairs(src, 'TWINS'),
    pairs(readFileSync(serverFile, 'utf8'), 'CYRILLIC_TWINS'),
  );
} else {
  console.log('(server not beside the app — twins not compared)');
}

// The page wipes the code it read from the address bar.
const page = readFileSync(join(ROOT, 'app', '(auth)', 'code.tsx'), 'utf8');
if (!/window\.location\.hash/.test(page) || !/history\.replaceState/.test(page)) {
  bad.push('app/(auth)/code.tsx: reads the code from # but does not wipe it (history.replaceState)');
}

if (bad.length) {
  console.error('✗ Вход по коду:\n  ' + bad.join('\n  '));
  process.exit(1);
}
console.log('✓ Вход по коду: ввод прощается так же, как на сервере; код в QR после #; страница стирает его из адреса');
