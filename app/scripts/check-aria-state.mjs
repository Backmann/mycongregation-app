#!/usr/bin/env node
/**
 * State a screen reader hears on the web.
 *
 * react-native-web 0.21 ignores `accessibilityState` except `disabled`: a
 * ticked box, a chosen chip or an open section was silent in the browser
 * (2 December 2026). Every element whose `accessibilityState` names
 * checked / selected / expanded must also carry the aria twin the browser
 * reads:
 *   checked              → aria-checked
 *   radio                → state `checked` (not `selected`) + aria-checked
 *   tab + selected       → aria-selected
 *   other + selected     → a toggle button: {...ariaPressed(x)} (lib/aria.ts)
 *   expanded             → aria-expanded
 *
 * Called DIRECTLY from the gate, never through package.json `scripts`.
 */
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ts = createRequire(import.meta.url)('typescript');

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

const bad = [];
let seen = 0;
for (const f of [...walk(join(ROOT, 'app')), ...walk(join(ROOT, 'components'))]) {
  const src = readFileSync(f, 'utf8');
  if (!src.includes('accessibilityState')) continue;
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (n) => {
    if (ts.isJsxAttributes(n)) {
      const attrs = n.properties.filter(ts.isJsxAttribute);
      const get = (k) => attrs.find((a) => a.name.getText() === k);
      const st = get('accessibilityState');
      const obj = st?.initializer?.expression;
      if (obj && ts.isObjectLiteralExpression(obj)) {
        seen++;
        const keys = new Set(obj.properties.map((p) => p.name?.getText()));
        const role = (get('accessibilityRole') ?? get('role'))?.initializer?.getText() ?? '';
        const spreads = n.properties.filter(ts.isJsxSpreadAttribute).map((s) => s.getText()).join(' ');
        const where = `${relative(ROOT, f)}:${sf.getLineAndCharacterOfPosition(st.getStart()).line + 1}`;
        const need = (cond, what) => { if (!cond) bad.push(`${where}  ${what}`); };
        const isRadio = /^["']radio["']$/.test(role);
        if (keys.has('checked')) need(get('aria-checked'), 'checked без aria-checked');
        if (isRadio) need(!keys.has('selected'), 'radio: состояние checked, а не selected');
        if (keys.has('selected') && !isRadio) {
          if (/^["']tab["']$/.test(role)) need(get('aria-selected'), 'tab: selected без aria-selected');
          else need(/ariaPressed\(/.test(spreads), 'selected без {...ariaPressed(…)}');
        }
        if (keys.has('expanded')) need(get('aria-expanded'), 'expanded без aria-expanded');
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

if (seen < 100) {
  console.error(`✗ aria: нашлось лишь ${seen} accessibilityState — проверка, похоже, ослепла.`);
  process.exit(1);
}
if (bad.length) {
  console.error(`✗ Состояние не слышно в вебе (${bad.length}):\n  ${bad.join('\n  ')}`);
  console.error('Смотри lib/aria.ts: react-native-web читает только aria-*.');
  process.exit(1);
}
console.log(`OK: состояние слышно и в вебе — ${seen} мест.`);
