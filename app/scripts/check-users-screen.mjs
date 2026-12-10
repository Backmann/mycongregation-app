#!/usr/bin/env node
/**
 * The users screen's numbers (R-25, 10 December 2026) — lib/users-screen.ts.
 *
 * The first mockup showed «Нужна помощь · 1» and «only one administrator was
 * in» against a site with 0 and 3 of 3. A number that looks right and is not
 * is the worst kind: these cases hold the rules behind every count, filter
 * and warning on the screen.
 *
 * Called DIRECTLY from the gate, never through package.json `scripts`.
 */
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ts = require('typescript');
const js = ts.transpileModule(readFileSync(join(ROOT, 'lib/users-screen.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ES2020, target: ts.ScriptTarget.ES2020 },
}).outputText;
const m = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

const NOW = Date.parse('2026-12-10T12:00:00Z');
const ago = (days) => new Date(NOW - days * 86400000).toISOString();
let n = 0;
const u = (over) => ({
  id: `u${++n}`,
  role: 'publisher',
  isActive: true,
  email: 'a@example.invalid',
  lastLoginAt: ago(40),
  lastSeenAt: ago(1),
  online: false,
  lastClient: { kind: 'app' },
  ...over,
});

const problems = [];
const eq = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    problems.push(`${name}: ожидалось ${JSON.stringify(want)}, вышло ${JSON.stringify(got)}`);
  }
};

// ── one person, each rule ──────────────────────────────────────────────
eq('без почты — пустая строка', m.noEmail(u({ email: '  ' })), true);
eq('без почты — null', m.noEmail(u({ email: null })), true);
eq('с почтой', m.noEmail(u()), false);
eq('давно не заходил: 31 день', m.longAway(u({ lastSeenAt: ago(31) }), NOW), true);
eq('давно не заходил: 29 дней', m.longAway(u({ lastSeenAt: ago(29) }), NOW), false);
eq('ни разу не входил — не «давно не заходил»', m.longAway(u({ lastSeenAt: null, lastLoginAt: null }), NOW), false);
eq('в сети — не «давно»', m.longAway(u({ lastSeenAt: ago(90), online: true }), NOW), false);
eq('отметки активности нет — по последнему входу', m.longAway(u({ lastSeenAt: null, lastLoginAt: ago(45) }), NOW), true);
eq('только браузер', m.browserOnly(u({ lastClient: { kind: 'browser' } })), true);
eq('приложение — не «только браузер»', m.browserOnly(u()), false);
eq('ещё не заходил с записью клиента', m.browserOnly(u({ lastClient: null })), false);
eq('отключённый не проходит ни один отбор', m.passes(u({ isActive: false, email: null }), 'noEmail', NOW), false);

// ── the summary ────────────────────────────────────────────────────────
const list = [
  u({ lastSeenAt: ago(2) }),
  u({ lastSeenAt: ago(8), email: null }),
  u({ lastSeenAt: ago(60), lastClient: { kind: 'browser' } }),
  u({ isActive: false, lastSeenAt: ago(1), email: null }),
  u({ role: 'stage', lastSeenAt: ago(0) }),
  u({ online: true, lastSeenAt: ago(20) }),
];
eq('сводка', m.summary(list, NOW), {
  logins: 5,
  thisWeek: 2,
  noEmail: 1,
  longAway: 1,
  browserOnly: 1,
});

// ── the administrators' warning: only when it is true ──────────────────
const admin = (days, over = {}) => u({ role: 'admin', lastSeenAt: days === null ? null : ago(days), lastLoginAt: days === null ? null : ago(days), ...over });
eq('трое заходили — молчит (живой сайт 7.12.2026)', m.adminWarning([admin(1), admin(5), admin(20)], NOW), null);
eq('из трёх заходил один', m.adminWarning([admin(1), admin(45), admin(null)], NOW), { seen: 1, total: 3 });
eq('единственный администратор', m.adminWarning([admin(1)], NOW), { seen: 1, total: 1 });
eq('отключённый администратор не в счёт', m.adminWarning([admin(1), admin(2), admin(1, { isActive: false })], NOW), null);
eq('ни одного не заходило', m.adminWarning([admin(40), admin(50)], NOW), { seen: 0, total: 2 });

// ── the bell ───────────────────────────────────────────────────────────
eq('доходят', m.bellState({ receives: true, reason: null }), 'ok');
eq('выключены', m.bellState({ receives: false, reason: 'off' }), 'off');
eq('iPhone-браузер', m.bellState({ receives: false, reason: 'not_installed' }), 'blocked');
eq('сведений нет', m.bellState(undefined), null);

// ── names and colours ──────────────────────────────────────────────────
eq('инициалы', m.initials('Ершова Дарья'), 'ЕД');
eq('инициалы из одного слова', m.initials('Сцена'), 'С');
eq('инициалы из пустого', m.initials(null), '');
eq('цвет постоянен', m.avatarColor('abc') === m.avatarColor('abc'), true);

// Every word the screen says for the «Вход не нужен» reasons, in all three.
for (const lang of ['ru', 'en', 'de']) {
  const dict = JSON.parse(readFileSync(join(ROOT, `locales/${lang}.json`), 'utf8'));
  for (const r of ['no_device', 'child', 'declined']) {
    if (typeof dict?.admin?.users?.noLogin?.reason?.[r] !== 'string') {
      problems.push(`нет текста admin.users.noLogin.reason.${r} в ${lang}.json`);
    }
  }
}

if (problems.length) {
  console.error('✗ Числа экрана «Пользователи»:');
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log('✓ Числа экрана «Пользователи»: сводка, отборы, предупреждение об администраторах, колокольчик');
