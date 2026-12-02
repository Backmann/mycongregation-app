#!/usr/bin/env node
/**
 * Every whole-screen Sheet scrolls.
 *
 * `Sheet` in its "full" variant (the default, and the phone) puts its
 * children in a plain box: what does not fit is simply out of reach. Twice
 * on 2 December 2026 a list lived there — the repertoire catalogue and the
 * brothers in the responsibilities picker — and on a phone only the search
 * could find what was below the first screen.
 *
 * Rule: a <Sheet> that can be "full" (no variant, or a variant expression
 * that may yield "full") holds a scroller — ScrollView, KeyboardScroll,
 * FlatList, SectionList — somewhere in its own JSX.
 *
 * Called DIRECTLY from the gate, never through package.json `scripts`.
 */
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ts = createRequire(import.meta.url)('typescript');
const SCROLLER = /^(ScrollView|KeyboardScroll|FlatList|SectionList)$/;

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

const tagOf = (n) =>
  ts.isJsxElement(n) ? n.openingElement.tagName.getText()
  : ts.isJsxSelfClosingElement(n) ? n.tagName.getText() : null;

function hasScroller(node) {
  let found = false;
  const v = (n) => {
    if (found) return;
    const tag = tagOf(n);
    if (tag && SCROLLER.test(tag)) { found = true; return; }
    ts.forEachChild(n, v);
  };
  node.children.forEach(v);
  return found;
}

const bad = [];
let sheets = 0;
for (const f of [...walk(join(ROOT, 'app')), ...walk(join(ROOT, 'components'))]) {
  const src = readFileSync(f, 'utf8');
  if (!src.includes('<Sheet')) continue;
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (n) => {
    if (ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'Sheet') {
      sheets++;
      const variant = n.openingElement.attributes.properties.find(
        (a) => ts.isJsxAttribute(a) && a.name.getText() === 'variant',
      );
      const v = variant?.initializer?.getText() ?? '';
      const canBeFull = !variant || /full/.test(v);
      if (canBeFull && !hasScroller(n)) {
        bad.push(`${relative(ROOT, f)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

if (sheets < 20) {
  console.error(`✗ Листы: нашлось лишь ${sheets} <Sheet> — проверка, похоже, ослепла.`);
  process.exit(1);
}
if (bad.length) {
  console.error(`✗ Лист на весь экран без прокрутки (${bad.length}):\n  ${bad.join('\n  ')}`);
  console.error('Положите содержимое в KeyboardScroll (и дайте листу fills): иначе на телефоне низ недостижим.');
  process.exit(1);
}
console.log(`OK: листы на весь экран прокручиваются — ${sheets} листов.`);
