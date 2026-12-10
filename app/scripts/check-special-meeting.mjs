/**
 * A branch visit's special meeting (special-events R-12, 10 December 2026):
 * the hour of every line of its programme, as lib/special-meeting.ts gives
 * it — and the same end of the meeting as the server's (Home, the calendar
 * and the ics feed end it there: src/memorial/memorial-template.ts).
 *
 *   1. The template's lines at 16:00: the chairman runs the whole meeting,
 *      the interpreter runs with the talk, every other line follows the one
 *      before by its own minutes; a talk of 30 minutes moves what follows.
 *   2. With the server checked out beside the app (../server, as in CI):
 *      its template, run through the app's arithmetic, ends where the
 *      server's programmeMinutes says.
 *
 * Called DIRECTLY from the gate, never through package.json `scripts`.
 */
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ts = createRequire(import.meta.url)('typescript');
const load = (file) => {
  const js = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ES2020, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
};

const problems = [];
const same = (what, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    problems.push(`${what}: ${JSON.stringify(got)}, должно быть ${JSON.stringify(want)}`);
  }
};

const app = await load(join(ROOT, 'lib', 'special-meeting.ts'));
const L = (partKey, durationMinutes) => ({ id: partKey, partKey, durationMinutes });
const template = [
  L('chairman', null),
  L('song_opening', 4),
  L('prayer_opening', 1),
  L('talk', 45),
  L('interpreter', null),
  L('announcements', 3),
  L('song_closing', 4),
  L('prayer_closing', 1),
];
const at = (lines, start) => Object.fromEntries([...app.lineTimes(lines, start)].map(([k, v]) => [k, `${v.start}–${v.end}`]));

// --- 1. the arithmetic ------------------------------------------------------
same('часы строк по образцу', at(template, '16:00'), {
  song_opening: '16:00–16:04',
  prayer_opening: '16:04–16:05',
  talk: '16:05–16:50',
  interpreter: '16:05–16:50',
  announcements: '16:50–16:53',
  song_closing: '16:53–16:57',
  prayer_closing: '16:57–16:58',
  chairman: '16:00–16:58',
});
same('конец по образцу', app.programmeEnd(template, '16:00'), '16:58');
const short = template.map((l) => (l.partKey === 'talk' ? { ...l, durationMinutes: 30 } : l));
same('доклад 30 минут сдвигает остальное', at(short, '16:00').announcements, '16:35–16:38');
same('конец при докладе 30 минут', app.programmeEnd(short, '16:00'), '16:43');
same('без часа — ни одной строки', app.lineTimes(template, null).size, 0);
same('программа без минут — час', app.programmeEnd([L('chairman', null)], '19:00'), '20:00');
same('через полночь', app.programmeEnd(template, '23:30'), '00:28');

// --- 2. the server's template ends where the app ends it ------------------------
const SERVER = join(ROOT, '..', 'server', 'src', 'memorial', 'memorial-template.ts');
let compared = false;
if (existsSync(SERVER)) {
  const srv = await load(SERVER);
  const lines = srv.SPECIAL_TEMPLATE.map((l) => L(l.partKey, l.minutes));
  same('образец сервера и приложения', lines, template);
  const minutes = srv.programmeMinutes(lines);
  const [h, m] = [16 + Math.floor(minutes / 60), minutes % 60];
  same('конец: сервер и приложение', app.programmeEnd(lines, '16:00'), `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
  same('части сервера и приложения', Object.values(srv.SPECIAL_PART).sort(), Object.values(app.SPECIAL_PART).sort());
  compared = true;
}

if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`);
  console.error('✗ Специальная встреча: часы строк считаются неверно (lib/special-meeting.ts).');
  process.exitCode = 1;
} else {
  console.log(
    `OK: специальная встреча — часы строк и конец по программе${compared ? ', с сервером сверено' : ' (сервера рядом нет, с сервером не сверено)'}.`,
  );
}
