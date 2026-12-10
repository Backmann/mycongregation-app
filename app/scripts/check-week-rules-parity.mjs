/**
 * One week, one answer: the app's lib/week-rules.ts against the server's
 * src/common/week-rules.ts (1 December 2026).
 *
 * Which meetings a week holds — a convention, a circuit visit, the Memorial,
 * an event that stands in for a meeting, a meeting kept «with changes», a
 * one-week move — is decided twice: by the server (attendance, reminders,
 * duties) and by the app (Home, Programme, the schedules). On 25 August they
 * disagreed in three places; both were rewritten to the same four rules and
 * nothing held them together but care. One edit on one side would part them
 * again without a word.
 *
 * So both run here on the same weeks — a few named cases of the rules, then
 * thousands of weeks drawn from a fixed seed — and must give the same answer
 * for each meeting: held or not, its day, its hour, its place.
 *
 * The server is checked out beside the app in CI (../server); without it the
 * comparison is skipped and says so, like the refusal words.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');

const SERVER_RULES = join(ROOT, '..', 'server', 'src', 'common', 'week-rules.ts');
if (!existsSync(SERVER_RULES)) {
  console.log('OK: правила недели — сервера рядом нет, с сервером не сверено.');
  process.exit(0);
}

const out = mkdtempSync(join(ROOT, '.check-week-rules-parity-'));
const emit = (from, to) => {
  const js = ts.transpileModule(readFileSync(from, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  // Relative imports get the extension Node needs; type-only ones are gone.
  writeFileSync(join(out, to), js.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'"));
};

let failures = 0;
const fail = (msg) => {
  failures += 1;
  if (failures <= 8) console.error(`✗ ${msg}`);
};

try {
  emit(join(ROOT, 'lib', 'dates.ts'), 'dates.mjs');
  emit(join(ROOT, 'lib', 'week-rules.ts'), 'app-rules.mjs');
  emit(SERVER_RULES, 'server-rules.mjs');
  const app = await import(pathToFileURL(join(out, 'app-rules.mjs')));
  const srv = await import(pathToFileURL(join(out, 'server-rules.mjs')));

  const KINDS = ['midweek', 'weekend'];
  const answer = (weekStart, version, events, moves) => {
    const s = srv.weekRules({ weekStart, versions: [version], events, moves });
    const a = app.weekRules({ weekStartISO: weekStart, version, events, moves });
    return KINDS.map((kind) => ({
      kind,
      server: {
        held: s.meetings.some((m) => m.kind === kind),
        date: s.dateOf(kind),
        time: s.timeOf(kind),
        place: s.placeOf(kind),
      },
      app: {
        held: a.meetingOf(kind).held,
        date: a.dateOf(kind),
        time: a.timeOf(kind),
        place: a.placeOf(kind),
      },
    }));
  };
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const VERSION = {
    effectiveFrom: '2026-01-05',
    midweekDow: 4,
    weekendDow: 7,
    midweekTime: '19:00',
    weekendTime: '10:00',
    address: 'Saal',
  };

  // --- 1. the rules themselves, named (both sides must say this) ------------
  const W = '2027-03-29'; // a Monday
  const named = [
    ['конгресс пт–вс снимает и четверговую встречу',
      [{ type: 'regional_convention', date: '2027-04-02', endDate: '2027-04-04' }],
      { midweek: false, weekend: false }],
    ['однодневный районный конгресс в субботу снимает обе встречи',
      [{ type: 'circuit_assembly', date: '2027-04-03' }],
      { midweek: false, weekend: false }],
    ['Вечеря во вторник уносит четверговую встречу, воскресная остаётся',
      [{ type: 'memorial', date: '2027-03-30' }],
      { midweek: false, weekend: true }],
    ['Вечеря в субботу уносит воскресную встречу',
      [{ type: 'memorial', date: '2027-04-03' }],
      { midweek: true, weekend: false }],
    ['событие «обычной встречи нет» в субботу воскресную не заменяет',
      [{ type: 'special_talk', date: '2027-04-03', replacesMeeting: true }],
      { midweek: true, weekend: true }],
    ['специальная встреча визита в субботу — дополнительная, обе встречи проводятся',
      [{ type: 'special_meeting', date: '2027-04-03', time: '16:00' }],
      { midweek: true, weekend: true }],
    ['специальная встреча «вместо выходной» уносит воскресную',
      [{ type: 'special_meeting', date: '2027-04-03', time: '16:00', replacesKind: 'weekend' }],
      { midweek: true, weekend: false }],
    ['специальная встреча «вместо будней» уносит будничную, где бы ни стояла',
      [{ type: 'special_meeting', date: '2027-04-03', time: '16:00', replacesKind: 'midweek', replacesMeeting: true }],
      { midweek: false, weekend: true }],
    ['событие «обычной встречи нет» в день встречи её снимает',
      [{ type: 'special_talk', date: '2027-04-01', replacesMeeting: true }],
      { midweek: false, weekend: true }],
  ];
  for (const [name, events, want] of named) {
    for (const r of answer(W, VERSION, events, [])) {
      if (r.server.held !== want[r.kind]) fail(`${name}: сервер — ${r.kind} ${r.server.held ? 'проводится' : 'нет'}`);
      if (r.app.held !== want[r.kind]) fail(`${name}: приложение — ${r.kind} ${r.app.held ? 'проводится' : 'нет'}`);
    }
  }
  const visit = answer(W, VERSION, [{ type: 'circuit_overseer_visit', date: '2027-03-30', endDate: '2027-04-04' }], []);
  for (const side of ['server', 'app']) {
    if (visit[0][side].date !== '2027-03-30') {
      fail(`визит районного переносит будню встречу на вторник: ${side} — ${visit[0][side].date}`);
    }
  }

  // --- 2. the same answer on thousands of weeks ------------------------------
  let seed = 20261201;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const add = (iso, n) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const TYPES = ['regional_convention', 'circuit_assembly', 'circuit_overseer_visit', 'memorial', 'special_talk', 'other', 'special_meeting'];
  const WEEKS = 10000;
  let compared = 0;
  for (let i = 0; i < WEEKS; i++) {
    const weekStart = add('2027-01-04', 7 * Math.floor(rnd() * 20));
    const version = { ...VERSION, midweekDow: pick([1, 2, 3, 4, 5]), weekendDow: pick([6, 7]) };
    const events = [];
    for (let k = Math.floor(rnd() * 4); k > 0; k--) {
      const type = pick(TYPES);
      const date = add(weekStart, Math.floor(rnd() * 11) - 2);
      const len = type === 'regional_convention' ? 2 : type === 'circuit_overseer_visit' ? 5 : rnd() < 0.3 ? 1 : 0;
      const e = { id: `e${k}`, type, date, endDate: len ? add(date, len) : null };
      if (type === 'circuit_overseer_visit' && rnd() < 0.5) e.coMidweekDow = pick([1, 2, 3, 4, 5]);
      if (rnd() < 0.3) e.replacesMeeting = true;
      if (type === 'special_meeting') e.replacesKind = pick([null, 'midweek', 'weekend']);
      if (rnd() < 0.2) {
        e.meetingMode = 'changed';
        e.meetingTime = pick(['18:30', '', '20:00']);
        e.meetingAddress = pick([null, 'Anderswo', ' ']);
      }
      events.push(e);
    }
    const moves = [];
    if (rnd() < 0.3) {
      moves.push({
        weekStartDate: weekStart,
        eventType: pick(KINDS),
        date: add(weekStart, Math.floor(rnd() * 7)),
        time: '18:00',
        address: pick([null, 'Zoom']),
      });
    }
    for (const r of answer(weekStart, version, events, moves)) {
      compared += 1;
      if (!same(r.server, r.app)) {
        fail(
          `неделя ${weekStart}, ${r.kind}: сервер ${JSON.stringify(r.server)}, приложение ${JSON.stringify(r.app)}` +
            `\n    события: ${JSON.stringify(events.map((e) => [e.type, e.date, e.endDate ?? null, e.coMidweekDow ?? null, !!e.replacesMeeting, e.meetingMode ?? null]))}` +
            (moves.length ? `\n    перенос: ${JSON.stringify(moves[0])}` : ''),
        );
      }
    }
  }

  if (failures) {
    console.error(
      `✗ Правила недели: приложение и сервер расходятся (${failures}). Одно правило — в lib/week-rules.ts И в server/src/common/week-rules.ts.`,
    );
    process.exitCode = 1;
  } else {
    console.log(`OK: правила недели — приложение и сервер отвечают одинаково: ${named.length + 1} правил по имени, ${compared} встреч на ${WEEKS} неделях.`);
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
