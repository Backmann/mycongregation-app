#!/usr/bin/env node
/**
 * Обход экранов на телефоне Android (28 сентября) — то же, что audit-crawl
 * делает в браузере, но на самом приложении, под учётной записью, в которую
 * вошли на телефоне.
 *
 *   node scripts/android-screens.mjs
 *
 * ТОЛЬКО СМОТРИТ: открывает экраны по ссылкам mycongregation://…, ничего не
 * нажимает и не сохраняет (единственное нажатие — «Позже» на ежегодном окне
 * проверки контактов, как сделал бы человек). Формы новых записей
 * открываются пустыми и закрываются, не сохранив ничего.
 *
 * На каждом экране: снимок (NN-имя.png), разметка (NN-имя.xml) и, если экран
 * длиннее одного, второй снимок после прокрутки (NN-имя-2.png). Сам ищет:
 *   - «Что-то пошло не так», «Не удалось загрузить», «Unmatched Route»;
 *   - почти пустой экран (меньше трёх надписей);
 *   - надписи, вылезающие за край экрана (частая беда на Android: ширины
 *     округляются до пикселей — так 27 сентября съехал календарь).
 * Итог — report.txt. Всю папку присылать (архивом).
 *
 * С --lang=de (или en) обход идёт на другом языке: язык переключается в
 * «Профиле» — и вместе с ним в учётной записи (на нём приходят уведомления),
 * поэтому при ЛЮБОМ завершении, и при сбое тоже, обход возвращает прежний язык
 * и проверяет, что он вернулся (19 декабря 2026: под Hermes проверялся только
 * русский). Задание исполнителя — android-screens-de.
 *
 * Что нужно: как для android-check — кабель, «Отладка по USB», вход в
 * приложении. Путь к adb: ADB=C:/platform-tools/adb.exe
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { textDefects } from './screen-text-defects.mjs';

const PKG = process.env.PKG || 'com.backmann.mycongregation';
const ADB =
  process.platform === 'win32'
    ? (process.env.ADB || 'adb').replace(/^\/([a-zA-Z])\//, '$1:/')
    : process.env.ADB || 'adb';

// The same list as the browser audit (scripts/audit-crawl.mjs), minus the
// old addresses that only forward.
const ROUTES = [
  '/home', '/home/my-assignments', '/home/inbox',
  '/schedule', '/schedule/edit', '/schedule/conduct', '/schedule/rules', '/schedule/import',
  '/special-events', '/special-events/new', '/local-needs',
  '/publishers', '/publishers/list', '/service-groups',
  '/absences', '/absences/new', '/publishers/responsibilities', '/publishers/responsibilities-list',
  '/publishers/duties', '/publishers/cleaning', '/cleaning/guide',
  '/publishers/meeting-settings',
  '/publishers/admin-users', '/publishers/journal', '/publishers/backups', '/publishers/public-talks',
  '/publishers/public-talks-retire', '/publishers/circuit-overseer',
  '/talk-coordinator', '/talk-coordinator/speakers', '/talk-coordinator/our-speakers', '/talk-coordinator/congregations', '/talk-coordinator/log',
  '/tasks', '/tasks/agenda', '/pioneer-school',
  '/cart', '/cart/field-service', '/cart/witnessing', '/cart/locations', '/cart/co-schedule', '/cart/service-overseer', '/cart/auxiliary-pioneers', '/cart/auxiliary-pioneers-month',
  '/service-reports', '/service-reports/group', '/service-reports/summary', '/service-reports/annual',
  '/service-reports/attendance', '/service-reports/activity', '/service-reports/publisher-history',
  '/service-reports/pioneer-year-review',
  '/profile', '/profile/my-tasks', '/profile/contacts', '/profile/notifications',
];

// Words of the app in every language, from its own files: what a failed
// screen says, the contacts window's buttons, the language picker.
const HERE = dirname(fileURLToPath(import.meta.url));
const LANGS = ['ru', 'de', 'en'];
const LOC = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(readFileSync(join(HERE, '..', 'locales', `${l}.json`), 'utf8'))]));
const tr = (l, key) => key.split('.').reduce((a, k) => a?.[k], LOC[l]);
const NAME = { ru: tr('ru', 'language.russian'), de: tr('ru', 'language.german'), en: tr('ru', 'language.english') };
const WANT = (process.argv.find((a) => a.startsWith('--lang=')) ?? '').slice('--lang='.length) || null;
if (WANT && !LANGS.includes(WANT)) {
  console.error(`--lang: ${WANT}? Есть ${LANGS.join(', ')}.`);
  process.exit(2);
}
const FAILURES = new Set();
for (const l of LANGS) {
  if (tr(l, 'screenCrash.title')) FAILURES.add(tr(l, 'screenCrash.title'));
  (function walk(node) {
    for (const [k, v] of Object.entries(node)) {
      if (v && typeof v === 'object') walk(v);
      else if (k === 'loadFailed' && typeof v === 'string') FAILURES.add(v);
    }
  })(LOC[l]);
}
const ALL_CORRECT = new Set(LANGS.map((l) => tr(l, 'myContacts.allCorrect')));
const LATER = new Set(LANGS.map((l) => tr(l, 'myContacts.later')));
/** The yearly contacts window's «Позже» — only with its «Данные верны» on screen (/tasks has a group «Позже»). */
const contactsLater = (ns) => ns.some((n) => ALL_CORRECT.has(n.text) && n.h > 0) && ns.find((n) => LATER.has(n.text) && n.h > 0);

// SCREENS_ONLY=/home,/profile — a part of the list (a quick look, a test).
if (process.env.SCREENS_ONLY) {
  const only = new Set(process.env.SCREENS_ONLY.split(',').map((x) => x.trim()));
  ROUTES.splice(0, ROUTES.length, ...ROUTES.filter((r) => only.has(r)));
}

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
const OUT = resolve(process.cwd(), '..', '..', 'congmap-android-screens', stamp);
mkdirSync(OUT, { recursive: true });

const log = [];
const say = (s) => {
  console.log(s);
  log.push(s);
};
// The language the account had before this walk changed it; set back on
// every way out (finish), the failed ones included.
let switchedFrom = null;
let restoring = false;
const finish = (code) => {
  if (switchedFrom && !restoring) {
    restoring = true;
    const back = switchTo(switchedFrom);
    if (back) say(`✅ Язык возвращён: ${NAME[switchedFrom]} (проверено в «Профиле»)`);
    else {
      say(`⛔ ЯЗЫК НЕ ВОЗВРАЩЁН. Откройте в приложении «Профиль» → строку языка и выберите «${NAME[switchedFrom]}».`);
      code = 1;
    }
  }
  // The screen may sleep again as the person set it.
  spawnSync(ADB, ['shell', 'svc', 'power', 'stayon', 'false']);
  writeFileSync(join(OUT, 'report.txt'), log.join('\n') + '\n');
  console.log(`\nПапка результата: ${OUT}`);
  process.exit(code);
};
const fail = (s) => {
  say(`❌ ${s}`);
  finish(1);
};
function adb(args, { binary = false } = {}) {
  const r = spawnSync(ADB, args, { encoding: binary ? 'buffer' : 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) fail(`не запускается adb (${r.error.message}). Укажите ADB=путь.`);
  if (r.status !== 0) fail(`adb ${args.join(' ')}: ${(r.stderr || '').toString().trim()}`);
  return r.stdout;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function dump(name) {
  // uiautomator refuses now and then while the screen animates: try again.
  let xml = '';
  for (let i = 0; i < 3 && !xml.includes('<hierarchy'); i++) {
    spawnSync(ADB, ['shell', 'uiautomator', 'dump', '/sdcard/cm-screens.xml'], { encoding: 'utf8' });
    xml = adb(['exec-out', 'cat', '/sdcard/cm-screens.xml']);
  }
  if (name) writeFileSync(join(OUT, `${name}.xml`), xml);
  const nodes = [];
  for (const m of xml.matchAll(/<node\b([^>]*)>?/g)) {
    const attr = (k) => (m[1].match(new RegExp(`(?:^|\\s)${k}="([^"]*)"`)) || [])[1] ?? '';
    const b = attr('bounds').match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
    if (!b) continue;
    const [x1, y1, x2, y2] = b.slice(1).map(Number);
    nodes.push({
      text: attr('text') || attr('content-desc'),
      cls: attr('class'),
      scrollable: attr('scrollable') === 'true',
      x1, y1, x2, y2, h: y2 - y1,
    });
  }
  return nodes;
}
const shot = (name) =>
  writeFileSync(join(OUT, `${name}.png`), adb(['exec-out', 'screencap', '-p'], { binary: true }));

const devices = adb(['devices']).split('\n').slice(1).filter((l) => /\sdevice\s*$/.test(l));
if (devices.length === 0) fail('телефон не виден: `adb devices` не показывает ни одного device.');
if (devices.length > 1) fail('подключено несколько устройств — оставьте одно.');
const size = adb(['shell', 'wm', 'size']).match(/(\d+)x(\d+)\s*$/m);
const [W, H] = size ? [Number(size[1]), Number(size[2])] : [1080, 2400];
say(`Телефон: ${adb(['shell', 'getprop', 'ro.product.model']).trim()}, экран ${W}×${H}`);
say(`Дата: ${now.toLocaleString('ru-RU')}`);

const BROKEN = /Что-то пошло не так|Something went wrong|На этом экране произошла ошибка|ein Fehler aufgetreten|Unmatched Route|This screen doesn't exist|Не удалось загрузить|Ошибка загрузки/i;
const open = (path) =>
  adb(['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `mycongregation:/${path}`, PKG]);

// A fresh start, and the build line from the Profile — which update runs.
adb(['shell', 'am', 'force-stop', PKG]);
await sleep(800);
open('/profile');
await sleep(12000);
let build = null;
for (let i = 0; i < 5 && !build; i++) {
  const ns = dump();
  build = ns.map((n) => n.text).find((s) => /^v\S+ · /.test(s)) ?? null;
  const later = contactsLater(ns);
  if (later) adb(['shell', 'input', 'tap', String(Math.round((later.x1 + later.x2) / 2)), String(Math.round((later.y1 + later.y2) / 2))]);
  else if (!build) adb(['shell', 'input', 'swipe', String(W / 2), String(Math.round(H * 0.8)), String(W / 2), String(Math.round(H * 0.3)), '400']);
  await sleep(1500);
}
say(`Версия в приложении: ${build ?? 'не прочитана'}`);

/**
 * THE LANGUAGE ROW OF «ПРОФИЛЬ»: its title is «Язык», «Sprache» or
 * «Language» (that says the language of the screen), the line under it the
 * language chosen. Synchronous, so that finish() can use it on the way out.
 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
const tapAt = (n) =>
  adb(['shell', 'input', 'tap', String(Math.round((n.x1 + n.x2) / 2)), String(Math.round((n.y1 + n.y2) / 2))]);
function languageRow() {
  open('/profile');
  sleepSync(5000);
  for (let i = 0; i < 8; i++) {
    const ns = dump();
    const later = contactsLater(ns);
    if (later) {
      tapAt(later);
      sleepSync(1500);
      continue;
    }
    for (const l of LANGS) {
      const title = ns.find((n) => n.text === tr(l, 'profile.language') && n.h > 0 && n.y2 < H * 0.88);
      if (!title) continue;
      const sub = ns.find((n) => n.h > 0 && n.y1 >= title.y2 - 4 && n.y1 < title.y2 + 160 && Object.values(NAME).includes(n.text));
      const shown = sub ? Object.keys(NAME).find((k) => NAME[k] === sub.text) : null;
      return { title, screen: l, shown };
    }
    adb(['shell', 'input', 'swipe', String(W / 2), String(Math.round(H * 0.7)), String(W / 2), String(Math.round(H * 0.4)), '500']);
    sleepSync(1200);
  }
  return null;
}
/** Choose a language in «Профиль» and read it back from there. */
function switchTo(lang) {
  const row = languageRow();
  if (!row) return false;
  if (row.shown === lang && row.screen === lang) return true;
  tapAt(row.title);
  sleepSync(1800);
  let ns = dump();
  // The only «Deutsch» (or «Русский») on screen is the picker's: the row
  // behind it shows the other, current language.
  const option = ns.find((n) => n.text === NAME[lang] && n.h > 0);
  const confirmText = tr(row.screen, 'common.confirm');
  if (!option || !ns.some((n) => n.text === confirmText && n.h > 0)) return false;
  tapAt(option);
  sleepSync(600);
  ns = dump();
  const confirm = ns.find((n) => n.text === confirmText && n.h > 0);
  if (!confirm) return false;
  tapAt(confirm);
  // The choice goes to the account after the window closes.
  sleepSync(3500);
  const after = languageRow();
  return !!after && after.shown === lang && after.screen === lang;
}

if (WANT) {
  const row = languageRow();
  if (!row || !row.shown) fail('строка языка в «Профиле» не найдена — язык не переключал, обход не начат.');
  say(`Язык сейчас: ${NAME[row.shown]}`);
  if (row.shown !== WANT) {
    switchedFrom = row.shown; // set first: a switch that fails halfway is undone too
    if (!switchTo(WANT)) fail(`не удалось переключить язык на «${NAME[WANT]}».`);
    say(`Язык на время обхода: ${NAME[WANT]}`);
    process.on('SIGINT', () => finish(130));
  }
}
say('');

/**
 * THE PHONE MUST STAY AWAKE AND UNLOCKED (26 October 2026).
 *
 * A walk of sixty screens takes minutes; on 26 October the phone's own
 * screen timeout locked it after the sixth, and every screen after that was
 * reported «почти пусто» — the lock screen gives uiautomator nothing and the
 * screenshot comes out dark. Now the screen is kept on while the cable is in,
 * and a locked phone stops the walk with the reason instead of fifty false
 * findings.
 */
spawnSync(ADB, ['shell', 'svc', 'power', 'stayon', 'usb']);
// The phone's own log from this moment, for the screens that come out empty.
spawnSync(ADB, ['logcat', '-c']);
/** Which window has the focus — the app, a fingerprint prompt, the lock screen. */
function focusedWindow() {
  const win = adb(['shell', 'dumpsys', 'window']);
  return (win.match(/mCurrentFocus=Window\{[^}]*\}/) || win.match(/mFocusedWindow=[^\n]*/) || ['?'])[0]
    .replace(/Window\{\S+ \S+ /, '')
    .slice(0, 140);
}
function phoneState() {
  const power = adb(['shell', 'dumpsys', 'power']);
  const win = adb(['shell', 'dumpsys', 'window']);
  return {
    awake: /mWakefulness=Awake/.test(power),
    locked: /(mKeyguardShowing|isKeyguardShowing|mShowingLockscreen|mDreamingLockscreen)=true/.test(win),
  };
}

const findings = [];
let n = 0;
for (const path of ROUTES) {
  n += 1;
  let st = phoneState();
  if (!st.awake) {
    adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
    await sleep(1500);
    st = phoneState();
  }
  if (st.locked) {
    say(`⛔ Телефон заблокирован перед экраном ${path} — обход остановлен, дальше были бы ложные «пусто».`);
    say('   Разблокируйте телефон и запустите обход снова.');
    break;
  }
  const name = `${pad(n)}-${path.replace(/^\//, '').replace(/\//g, '_') || 'root'}`;
  open(path);
  await sleep(4500);
  let ns = dump(name);
  // The yearly contacts window stands over everything: «Позже», like a person.
  const later = contactsLater(ns);
  if (later) {
    adb(['shell', 'input', 'tap', String(Math.round((later.x1 + later.x2) / 2)), String(Math.round((later.y1 + later.y2) / 2))]);
    await sleep(1500);
    ns = dump(name);
  }
  shot(name);

  const texts = ns.filter((x) => x.text && x.h > 0 && x.y2 > 0 && x.y1 < H);
  const problems = [];
  const broken = texts.find((x) => BROKEN.test(x.text) || [...FAILURES].some((f) => x.text.includes(f)));
  if (broken) problems.push(`на экране: «${broken.text.slice(0, 80)}»`);
  // A key or an unfilled {{slot}} instead of words (19 December 2026: the
  // walk did not look for them, an i18next update was checked by hand).
  problems.push(...textDefects(texts.map((x) => x.text)));
  if (texts.length < 3) {
    // WHY it is empty (26 October 2026): the focused window says whether a
    // prompt or the lock stands over the app; the log says what the app did.
    problems.push(`почти пусто (${texts.length} надписи), окно: ${focusedWindow()}`);
    writeFileSync(join(OUT, `${name}.logcat.txt`), adb(['logcat', '-d', '-t', '600']));
  }
  // Only real text leaving the screen: a scroller's content legitimately
  // runs past the edge when it scrolls sideways, so its children are judged
  // by whether they are cut by the screen, not by a scroller.
  const sideways = ns.filter((x) => /HorizontalScrollView/.test(x.cls) && x.h > 0);
  const inSideways = (x) => sideways.some((r) => x.y1 >= r.y1 - 2 && x.y2 <= r.y2 + 2);
  const out = texts.filter((x) => (x.x2 > W + 2 || x.x1 < -2) && !inSideways(x));
  if (out.length) problems.push(`за краем экрана: ${out.slice(0, 3).map((x) => `«${x.text.slice(0, 30)}» [${x.x1}..${x.x2}]`).join(', ')}`);

  // A second look further down when the screen scrolls.
  const list = ns.filter((x) => x.scrollable && x.h > H * 0.3).sort((a, b) => b.h - a.h)[0];
  if (list) {
    adb(['shell', 'input', 'swipe', String(W / 2), String(Math.round(H * 0.75)), String(W / 2), String(Math.round(H * 0.25)), '600']);
    await sleep(1400);
    shot(`${name}-2`);
  }
  const top = texts.slice(0, 4).map((x) => x.text.slice(0, 40)).join(' | ');
  say(`${problems.length ? '❌' : '✅'} ${path}${problems.length ? ' — ' + problems.join('; ') : ''}`);
  say(`     ${top}`);
  if (problems.length) findings.push(`${path}: ${problems.join('; ')}`);
}

say('');
say(`Экранов: ${ROUTES.length}, с находками: ${findings.length}`);
for (const f of findings) say(`  ${f}`);
finish(0);
