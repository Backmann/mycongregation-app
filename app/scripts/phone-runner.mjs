#!/usr/bin/env node
/**
 * Исполнитель проверок на телефоне (17 октября 2026).
 *
 * Claude работает в облаке и видит папку ~/congmap через приложение Claude,
 * но телефон, подключённый кабелем к ноутбуку, ему недоступен: adb есть
 * только в Windows. Этот скрипт — мостик. Лионель запускает его один раз за
 * сеанс работы и оставляет окно открытым:
 *
 *   cd ~/congmap
 *   git pull --ff-only && node app/scripts/phone-runner.mjs
 *
 * Claude кладёт в ~/congmap/.phone-jobs/ файл-заявку <имя>.job с одной
 * строкой — названием задания из СПИСКА НИЖЕ (например `android-screens`).
 * Исполнитель:
 *   1. подтягивает свежий main (`git pull --ff-only`), чтобы скрипты были те
 *      же, что на GitHub; если отслеживаемые файлы правлены или ветка не
 *      main — не трогает рабочее дерево и задание не запускает;
 *   2. запускает ровно то, что записано в списке, — без своих аргументов и
 *      без произвольных команд: неизвестное название отклоняется;
 *   3. пишет весь вывод в .phone-jobs/<имя>.log, а итог — в
 *      .phone-jobs/<имя>.done (код выхода, время, коммит).
 * Снимки и report.txt скрипты android-* по-прежнему кладут в
 * ~/congmap-android-screens.
 *
 * Сценарии Maestro (с 17 октября): задание `maestro-<имя>` запускает
 * `maestro test maestro/<имя>.yaml` из корня репозитория — любой сценарий,
 * который лежит в репозитории (значит, прошёл через pull request). Отчёт
 * report.xml и снимки сценария ложатся в .phone-jobs/<заявка>.out/. На время
 * сценария анимации телефона выключаются (как в скриптах android-*: иначе
 * бесконечная анимация мешает дождаться экрана), потом возвращаются как были.
 *
 * Окно Git Bash помнит PATH на момент своего открытия. Что поставлено позже
 * (Java, Maestro), исполнитель перед каждым заданием дочитывает из реестра
 * Windows сам — новое окно открывать не нужно.
 *
 * Если с GitHub пришла новая версия самого исполнителя, он перезапускается
 * сам в том же окне, а заявка ждёт новую версию.
 *
 * ЗАДАНИЕ ИЗ ВЕТКИ (19 декабря 2026): `android-screens @ claude/<ветка>` —
 * то же задание, но СКРИПТЫ (и сценарии Maestro) берутся из ветки pull
 * request'а, чтобы правку проверки испытать до слияния. Ветка — только
 * claude/…; её копия лежит в ~/congmap-branch (рабочее дерево ~/congmap
 * остаётся на main и не трогается); СПИСОК заданий — по-прежнему из main.
 * Приложение на телефоне при этом то, что пришло с main: новый код
 * приложения так не проверить — об этом строка в журнале задания.
 *
 * Задания идут по одному, в порядке появления. Дольше 30 минут задание не
 * живёт. Остановить исполнитель — Ctrl+C.
 *
 * Путь к adb: переменная ADB, иначе C:/platform-tools/adb.exe, если он есть,
 * иначе просто `adb`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(APP, '..');
const JOBS = join(ROOT, '.phone-jobs');
const SELF = fileURLToPath(import.meta.url);
const POLL_MS = 2000;
const LIMIT_MS = 30 * 60 * 1000;

const adbPath = () => {
  if (process.env.ADB) return process.env.ADB.replace(/^\/([a-zA-Z])\//, '$1:/');
  if (process.platform === 'win32' && existsSync('C:/platform-tools/adb.exe')) return 'C:/platform-tools/adb.exe';
  return 'adb';
};
const ADB = adbPath();
const FLOWS = join(ROOT, 'maestro');

// Maestro без вопросов и без отправки сведений о себе: окна для ответа у него нет.
process.env.MAESTRO_CLI_NO_ANALYTICS ??= '1';
process.env.MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED ??= 'true';
process.env.MAESTRO_DISABLE_UPDATE_CHECK ??= 'true';

// PATH из реестра (системный и пользовательский) — то, что окно Git Bash не
// знает, если программу поставили после его открытия.
function refreshPath() {
  if (process.platform !== 'win32') return;
  const r = spawnSync(
    'powershell',
    ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"],
    { encoding: 'utf8', windowsHide: true },
  );
  if (r.status !== 0 || !r.stdout) return;
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const now = process.env[key] || '';
  const have = new Set(now.split(';').map((d) => d.toLowerCase()));
  const add = r.stdout.trim().split(';').filter((d) => d && !have.has(d.toLowerCase()));
  if (add.length) process.env[key] = `${now};${add.join(';')}`;
}

// Единственное, что исполнитель умеет запускать. Новое задание — только
// строкой здесь, через pull request.
const TASKS = {
  devices: { what: 'виден ли телефон (adb devices -l)', cmd: [ADB, 'devices', '-l'] },
  tools: {
    what: 'какие инструменты есть на ноутбуке (node, git, adb, java, maestro)',
    cmd: [
      'node',
      '-e',
      `const { spawnSync } = require('node:child_process');
for (const [n, c] of [['node', 'node --version'], ['git', 'git --version'], ['adb', '"${ADB}" version'],
  ['java', 'java -version'], ['JAVA_HOME', 'echo %JAVA_HOME%'], ['maestro', 'maestro --version']]) {
  // chcp 65001: ответы cmd по-русски приходят в UTF-8, а не в кодировке 866.
  const r = spawnSync((process.platform === 'win32' ? 'chcp 65001 >nul && ' : '') + c, { shell: true, encoding: 'utf8' });
  const out = ((r.stdout || '') + (r.stderr || '')).split(/\\r?\\n/).filter((l) => l.trim() && !l.startsWith('Picked up'))[0] || '';
  console.log(n.padEnd(10) + (r.status === 0 ? out : 'нет (' + (out || 'код ' + r.status) + ')'));
}`,
    ],
  },
  'android-version': {
    what: 'стоит ли на телефоне последнее обновление',
    cmd: ['node', 'scripts/android-check.mjs', '--version'],
  },
  'android-check': { what: 'плашки «Программы» (C08)', cmd: ['node', 'scripts/android-check.mjs'] },
  'android-screens': { what: 'обход всех экранов', cmd: ['node', 'scripts/android-screens.mjs'] },
  'android-screens-de': {
    what: 'обход всех экранов по-немецки (язык учётной записи переключается и возвращается)',
    cmd: ['node', 'scripts/android-screens.mjs', '--lang=de'],
  },
  'android-field-service': {
    what: 'раздел встреч для проповеди с нажатиями',
    cmd: ['node', 'scripts/android-field-service.mjs'],
  },
  'android-changes': { what: 'переносы, отмены, журнал', cmd: ['node', 'scripts/android-changes.mjs'] },
};

const flowNames = () =>
  existsSync(FLOWS)
    ? readdirSync(FLOWS)
        .filter((f) => /^[a-z0-9-]+\.yaml$/.test(f))
        .map((f) => `maestro-${f.slice(0, -'.yaml'.length)}`)
    : [];

// Задание maestro-<имя>: только сценарий, который лежит в maestro/ репозитория
// (или ветки, когда задание из ветки).
function maestroTask(name, out, flows = FLOWS) {
  const m = /^maestro-([a-z0-9-]+)$/.exec(name);
  if (!m) return null;
  const flow = join(flows, `${m[1]}.yaml`);
  if (!existsSync(flow)) return null;
  const q = (a) => (process.platform === 'win32' ? `"${a}"` : a);
  return {
    what: `сценарий Maestro maestro/${m[1]}.yaml`,
    cmd: ['maestro', 'test', q(flow), '--format', 'junit', '--output', q(join(out, 'report.xml')), '--test-output-dir', q(out)],
    cwd: out,
    shell: process.platform === 'win32', // maestro на Windows — это maestro.bat
    out,
    phone: true,
  };
}

// Анимации телефона: выключить на время сценария и вернуть как были.
const SCALES = ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'];
function animationsOff(logFile) {
  spawnSync(ADB, ['start-server'], { encoding: 'utf8' });
  const was = {};
  for (const k of SCALES) {
    const r = spawnSync(ADB, ['shell', 'settings', 'get', 'global', k], { encoding: 'utf8' });
    was[k] = (r.stdout || '').trim();
    spawnSync(ADB, ['shell', 'settings', 'put', 'global', k, '0'], { encoding: 'utf8' });
  }
  appendFileSync(logFile, `[исполнитель] анимации на телефоне выключены (были: ${JSON.stringify(was)})\n`);
  return () => {
    for (const k of SCALES) {
      const v = was[k] && was[k] !== 'null' ? was[k] : '1';
      spawnSync(ADB, ['shell', 'settings', 'put', 'global', k, v], { encoding: 'utf8' });
    }
    appendFileSync(logFile, '[исполнитель] анимации на телефоне возвращены\n');
  };
}

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const say = (line) => console.log(`[${stamp()}] ${line}`);

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}

// Свежий main, или отказ с объяснением. Возвращает текст для журнала задания.
function freshMain() {
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).out;
  if (branch !== 'main') return { ok: false, note: `рабочее дерево на ветке «${branch}», а не main — не трогаю` };
  // Новые неотслеживаемые файлы pull не мешают (столкновение он отвергнет сам),
  // а правленые отслеживаемые — повод ничего не трогать.
  const dirty = git(['status', '--porcelain', '--untracked-files=no']).out;
  if (dirty) return { ok: false, note: `в рабочем дереве есть правки — не трогаю:\n${dirty}` };
  const before = git(['rev-parse', '--short', 'HEAD']).out;
  const selfBefore = readFileSync(SELF, 'utf8');
  const pull = git(['pull', '--ff-only', '--quiet']);
  if (!pull.ok) return { ok: false, note: `git pull --ff-only не прошёл:\n${pull.out}` };
  const after = git(['rev-parse', '--short', 'HEAD']).out;
  const note = before === after ? `main ${after}, уже свежий` : `main ${before} → ${after}`;
  return { ok: true, note, head: after, selfChanged: readFileSync(SELF, 'utf8') !== selfBefore };
}

// Копия ветки для задания из ветки: рядом с ~/congmap, не внутри него.
const BRANCH_TREE = resolve(ROOT, '..', 'congmap-branch');
const BRANCH_RE = /^claude\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
/** «задание» или «задание @ claude/ветка». */
function parseJob(line) {
  const m = /^(\S+)(?:\s*@\s*(\S+))?$/.exec(line);
  if (!m) return { name: line, branch: null, bad: 'не разобрать строку заявки' };
  const branch = m[2] ?? null;
  if (branch && (!BRANCH_RE.test(branch) || branch.includes('..'))) return { name: m[1], branch, bad: `ветка «${branch}» — можно только claude/…` };
  return { name: m[1], branch };
}
/** Свежая копия ветки в BRANCH_TREE; рабочее дерево ~/congmap не трогается. */
function branchTree(branch) {
  const f = git(['fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  if (!f.ok) return { ok: false, note: `ветку ${branch} не получить с GitHub:\n${f.out}` };
  git(['worktree', 'prune']);
  const has = existsSync(join(BRANCH_TREE, '.git'));
  const r = has
    ? spawnSync('git', ['checkout', '--quiet', '--detach', '--force', `origin/${branch}`], { cwd: BRANCH_TREE, encoding: 'utf8' })
    : spawnSync('git', ['worktree', 'add', '--quiet', '--detach', '--force', BRANCH_TREE, `origin/${branch}`], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) return { ok: false, note: `копия ветки не готова:\n${(r.stdout || '') + (r.stderr || '')}` };
  const head = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: BRANCH_TREE, encoding: 'utf8' }).stdout.trim();
  // The branch's scripts use main's installed modules (eas, expo for
  // android-version — 19 December 2026 it failed without them): a junction,
  // which Windows makes without administrator rights. A branch that changes
  // dependencies is still checked after its merge, not here.
  let modules = '';
  const mine = join(BRANCH_TREE, 'app', 'node_modules');
  const mainModules = join(APP, 'node_modules');
  let present = false;
  try {
    lstatSync(mine);
    present = true;
  } catch {}
  if (!present && existsSync(mainModules)) {
    try {
      symlinkSync(mainModules, mine, 'junction');
      modules = '; модули — из main';
    } catch (e) {
      modules = `; модули не подключены (${e.message})`;
    }
  } else if (present) modules = '; модули — из main';
  return { ok: true, head, note: `ветка ${branch} ${head} — скрипты из неё (${BRANCH_TREE})${modules}; приложение на телефоне — с main` };
}

function runTask(name, task, logFile) {
  return new Promise((done) => {
    const [bin, ...args] = task.cmd;
    const child = spawn(bin, args, {
      cwd: task.cwd || APP,
      env: { ...process.env, ADB },
      shell: Boolean(task.shell),
      windowsHide: true,
    });
    const write = (chunk) => appendFileSync(logFile, chunk);
    child.stdout.on('data', write);
    child.stderr.on('data', write);
    const timer = setTimeout(() => {
      write(`\n[исполнитель] задание «${name}» дольше 30 минут — останавливаю\n`);
      child.kill();
    }, LIMIT_MS);
    child.on('error', (e) => {
      clearTimeout(timer);
      write(`\n[исполнитель] не запускается ${bin}: ${e.message}\n`);
      done(127);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done(code ?? 1);
    });
  });
}

async function handle(file) {
  const id = file.slice(0, -'.job'.length);
  const running = join(JOBS, `${id}.running`);
  renameSync(join(JOBS, file), running);
  const line = readFileSync(running, 'utf8').trim();
  const job = parseJob(line);
  const name = job.name;
  const logFile = join(JOBS, `${id}.log`);
  const started = stamp();
  writeFileSync(logFile, `[исполнитель] заявка ${id}: «${line}», ${started}\n`);
  const result = { id, task: name, branch: job.branch, started, finished: null, exit: null, head: null, branchHead: null, note: '' };

  // Сначала свежий main: новое задание могло прийти вместе с новым списком.
  const fresh = freshMain();
  appendFileSync(logFile, `[исполнитель] ${fresh.note}\n`);
  if (fresh.selfChanged) {
    // Сам исполнитель обновился — заявку вернуть в очередь и перезапуститься.
    appendFileSync(logFile, '[исполнитель] сам исполнитель обновился — перезапускаюсь, заявка вернётся в очередь\n');
    renameSync(running, join(JOBS, file));
    relaunch();
    return;
  }
  result.note = fresh.note;
  result.head = fresh.head || null;
  // Задание из ветки: копия ветки, скрипты и сценарии — из неё.
  let tree = null;
  if (fresh.ok && job.bad) {
    result.note = job.bad;
    appendFileSync(logFile, `[исполнитель] ${job.bad}\n`);
  } else if (fresh.ok && job.branch) {
    tree = branchTree(job.branch);
    appendFileSync(logFile, `[исполнитель] ${tree.note}\n`);
    result.note = `${result.note}; ${tree.note}`;
    result.branchHead = tree.head ?? null;
  }
  const base = Object.hasOwn(TASKS, name) ? TASKS[name] : maestroTask(name, join(JOBS, `${id}.out`), tree?.ok ? join(BRANCH_TREE, 'maestro') : FLOWS);
  const task = base && tree?.ok && Object.hasOwn(TASKS, name) ? { ...base, cwd: join(BRANCH_TREE, 'app') } : base;
  if (!fresh.ok) {
    result.exit = 3;
  } else if (job.bad) {
    result.exit = 2;
  } else if (tree && !tree.ok) {
    result.exit = 4;
  } else if (!task) {
    result.note = `неизвестное задание «${name}»; разрешены: ${[...Object.keys(TASKS), ...flowNames()].join(', ')}`;
    result.exit = 2;
    appendFileSync(logFile, `[исполнитель] ${result.note}\n`);
  } else {
    say(`${id}: ${name} — ${task.what}`);
    refreshPath();
    if (task.out) mkdirSync(task.out, { recursive: true });
    const restore = task.phone ? animationsOff(logFile) : null;
    try {
      result.exit = await runTask(name, task, logFile);
    } finally {
      restore?.();
    }
    if (task.out) result.out = task.out;
  }
  result.finished = stamp();
  appendFileSync(logFile, `\n[исполнитель] готово, код ${result.exit}, ${result.finished}\n`);
  writeFileSync(join(JOBS, `${id}.done`), JSON.stringify(result, null, 2) + '\n');
  renameSync(running, join(JOBS, `${id}.finished`));
  say(`${id}: ${name} — код ${result.exit}`);
}

mkdirSync(JOBS, { recursive: true });
// Заявка, оставшаяся «в работе» после прошлого сеанса, — отметить и не повторять.
for (const f of readdirSync(JOBS).filter((f) => f.endsWith('.running'))) {
  renameSync(join(JOBS, f), join(JOBS, f.replace(/\.running$/, '.abandoned')));
}
say(`Исполнитель запущен. Жду заявки в ${JOBS}`);
refreshPath();
say(`adb: ${ADB}. Задания: ${[...Object.keys(TASKS), ...flowNames()].join(', ')}`);
say('Окно не закрывать; остановить — Ctrl+C.');

let busy = false;
let stopped = false;

// Новая версия исполнителя пришла с GitHub: запустить её в этом же окне и
// ждать, пока она работает. Ctrl+C останавливает обе.
function relaunch() {
  stopped = true;
  say('Исполнитель обновился с GitHub — запускаю новую версию в этом же окне.');
  const child = spawn(process.execPath, [SELF], { stdio: 'inherit' });
  child.on('close', (code) => process.exit(code ?? 0));
}

setInterval(async () => {
  if (busy || stopped) return;
  const next = readdirSync(JOBS)
    .filter((f) => f.endsWith('.job'))
    .map((f) => ({ f, t: statSync(join(JOBS, f)).mtimeMs }))
    .sort((a, b) => a.t - b.t)[0];
  if (!next) return;
  busy = true;
  try {
    await handle(next.f);
  } catch (e) {
    say(`ошибка исполнителя: ${e.message}`);
  } finally {
    busy = false;
  }
}, POLL_MS);
