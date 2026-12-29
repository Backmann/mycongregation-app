#!/usr/bin/env node
/**
 * The meeting begins by itself (R-84) and «Что сейчас идёт?» (R-85), pinned:
 * lib/conduct-auto.ts, the wire (lib/conduct-live.ts), the kept record and
 * the result (lib/conduct-report.ts). Called directly from the gate.
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const out = mkdtempSync(join(tmpdir(), 'conduct-auto-'));
const load = async (name) => {
  const js = ts.transpileModule(readFileSync(join(ROOT, 'lib', `${name}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(out, `${name}.mjs`), js.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'"));
  return import(pathToFileURL(join(out, `${name}.mjs`)));
};
const R = await load('conduct-run-record');
const A = await load('conduct-auto');
const L = await load('conduct-live');
const P = await load('conduct-report');

let n = 0;
const check = (name, fn) => {
  try {
    fn();
  } catch (e) {
    console.error(`✗ ${name}\n  ${e.message}`);
    process.exit(1);
  }
  n += 1;
};

const DAY = '2027-01-06';
const at = (h, m, s = 0) => new Date(2027, 0, 6, h, m, s).getTime();
const START = at(19, 0);
const MIN = 60_000;
// A midweek programme: 5 · 1 · 10 · 10 · 5 (reading and counsel) · … · 105 in all.
const minutes = [5, 1, 10, 10, 5, 4, 5, 6, 5, 15, 30, 3, 6];
const keys = minutes.map((_, i) => `k${i}`);
const plannedSec = minutes.map((m) => m * 60);
const steps = A.programmeSteps(minutes, START);
const phase = (nowMs, o = {}) =>
  A.autoPhase({ steps, nowMs, openedAtMs: at(18, 50), started: false, heldFromMs: null, watching: false, ...o });

check('the hour is the programme’s, on the clock of the server', () => {
  assert.equal(A.programmeStartMs('19:00', DAY, 0), START);
  // This phone is two minutes fast: the server's 19:00 is its own 19:02.
  assert.equal(A.programmeStartMs('19:00', DAY, -2 * MIN), START + 2 * MIN);
  assert.equal(A.programmeStartMs(null, DAY, 0), null);
  assert.equal(A.programmeStartMs('19:00', null, 0), null);
  assert.equal(A.programmeStartMs('19:00:00', DAY, 0), START);
});

check('the programme by its own minutes, to the end', () => {
  assert.equal(steps[2].startMs, at(19, 6));
  assert.equal(steps[steps.length - 1].endMs, at(20, 45));
  assert.equal(A.programmeAt(steps, START - 1), null);
  assert.equal(A.programmeAt(steps, START), 0);
  assert.equal(A.programmeAt(steps, at(19, 16)), 3);
  assert.equal(A.programmeAt(steps, at(19, 15, 59)), 2);
  assert.equal(A.programmeAt(steps, at(20, 45)), null);
});

check('it begins by itself on the second, and asks nobody who has the screen open', () => {
  assert.equal(phase(START - 1), 'before');
  assert.equal(phase(START), 'first');
  assert.equal(phase(at(19, 5, 30)), 'first', 'the prayer is a little longer than the programme');
  assert.equal(phase(at(19, 7, 59)), 'first');
  assert.equal(phase(at(19, 8)), 'ask', 'nobody has tapped for three minutes over');
});

check('whoever comes late is asked what is on — once the first step is over', () => {
  assert.equal(phase(at(19, 3), { openedAtMs: at(19, 3) }), 'first');
  assert.equal(phase(at(19, 5), { openedAtMs: at(19, 5) }), 'ask');
  assert.equal(phase(at(20, 0), { openedAtMs: at(20, 0) }), 'ask');
  assert.equal(phase(at(20, 46), { openedAtMs: at(20, 46) }), 'ask', 'the evening runs over: still asked');
  assert.equal(phase(at(21, 0), { openedAtMs: at(21, 0) }), 'ended');
});

check('whoever watches goes by the programme from the first second to the last', () => {
  assert.equal(phase(START - 1, { watching: true }), 'before');
  assert.equal(phase(START, { watching: true }), 'programme');
  assert.equal(phase(at(20, 44, 59), { watching: true }), 'programme');
  assert.equal(phase(at(20, 45), { watching: true }), 'ended');
});

check('a run under way, another day, no programme: nothing of this kind', () => {
  assert.equal(phase(at(19, 20), { started: true }), 'none');
  assert.equal(phase(at(19, 20), { steps: null }), 'none');
  assert.equal(phase(at(19, 20), { steps: [] }), 'none');
});

check('«Ещё не начинаем» holds a quarter of an hour, then lets the evening go on', () => {
  const held = { heldFromMs: at(18, 55) };
  assert.equal(phase(at(18, 56), held), 'held');
  assert.equal(phase(at(19, 14, 59), held), 'held');
  assert.equal(phase(at(19, 15), held), 'ask', 'forgotten: the question, not a delay all evening');
  assert.equal(phase(at(19, 15), { ...held, watching: true }), 'programme');
  // Said after the hour: from when it was said.
  assert.equal(phase(at(19, 17), { heldFromMs: at(19, 3) }), 'held');
  assert.equal(phase(at(19, 18), { heldFromMs: at(19, 3) }), 'ask');
});

check('a try-out of this day does not stand in the way; the meeting itself does', () => {
  const run = (o) => ({ index: 3, meetingStartedAt: at(12, 0), finishedAt: null, ...o });
  const t = (o, nowMs, lastMs = at(12, 10), hanging = true, startMs = START) =>
    A.isTryOut({ run: run(o), lastMs, hanging, startMs, nowMs });
  assert.equal(t({ finishedAt: at(12, 20) }, at(18, 50)), true, 'tried out and ended at noon');
  assert.equal(t({ finishedAt: at(12, 20) }, at(14, 0)), false, 'in the afternoon it is still shown');
  assert.equal(t({}, at(18, 50)), true, 'left lying since noon');
  assert.equal(t({}, at(19, 5), at(19, 3), false), false, 'tapped after the hour: the meeting');
  assert.equal(t({ meetingStartedAt: START, finishedAt: at(20, 46) }, at(20, 50)), false, 'the meeting, ended');
  assert.equal(t({ meetingStartedAt: at(18, 58) }, at(19, 5), at(18, 58), false), false, 'begun two minutes early');
  assert.equal(t({ index: 0, meetingStartedAt: at(18, 30) }, at(19, 0), at(18, 30), false), true, 'a song of half an hour');
  // The hour in the app is wrong, the meeting began at 18:15 and goes on.
  assert.equal(t({ index: 4, meetingStartedAt: at(18, 15) }, at(19, 0), at(18, 50), false), false);
  assert.equal(t({ finishedAt: at(12, 20) }, at(18, 50), null, true, null), false, 'no hour, no rule');
});

check('the first tap takes the programme’s start with it', () => {
  const run = A.autoRun(START, keys);
  assert.equal(run.meetingStartedAt, START);
  assert.deepEqual(run.starts, [START]);
  assert.equal(run.index, 0);
  assert.deepEqual(run.missed, []);
});

check('«Началась позже? Исправить» moves the start, and only while the first step runs', () => {
  const run = A.autoRun(START, keys);
  const m = A.moveStart(run, at(19, 2));
  assert.deepEqual([m.meetingStartedAt, m.startedAt, m.starts[0]], [at(19, 2), at(19, 2), at(19, 2)]);
  const later = { ...run, index: 1 };
  assert.equal(A.moveStart(later, at(19, 2)), later);
});

const jump = (s, index, kind, atMs, startMs = START) => A.jumpTo(s, { index, atMs, kind, startMs, keys, plannedSec });

check('«Что сейчас идёт?»: a late keeper goes on from there; what nobody timed is said', () => {
  const s = jump(R.EMPTY_RUN, 3, 'programme', at(19, 16));
  assert.equal(s.index, 3);
  assert.equal(s.startedAt, at(19, 16));
  assert.equal(s.meetingStartedAt, START, 'the meeting began at its hour');
  assert.deepEqual(s.spent, [300, 60, 600]);
  assert.deepEqual(s.starts, [null, null, null, at(19, 16)]);
  // The part he points at too: its start is the programme's, not seen.
  assert.deepEqual(s.missed, ['k0', 'k1', 'k2', 'k3']);
  assert.deepEqual(jump(R.EMPTY_RUN, 3, 'now', at(19, 17)).missed, ['k0', 'k1', 'k2']);
  // The opening song by the programme is the start itself.
  assert.deepEqual(jump(R.EMPTY_RUN, 0, 'programme', START).missed, []);
});

check('«Вернуть» after the answer brings the question back', () => {
  const back = R.undoRun(jump(R.EMPTY_RUN, 3, 'now', at(19, 17)), at(19, 18));
  assert.equal(back.meetingStartedAt, null);
});

check('a tap missed on the way: what was timed stays, what was not is said', () => {
  const s = {
    ...R.EMPTY_RUN,
    index: 2,
    spent: [310, 70],
    counsel: [null, null],
    starts: [START, at(19, 5, 10), at(19, 6, 20)],
    startedAt: at(19, 6, 20),
    meetingStartedAt: START,
    pausedSec: 20,
    keys,
    changed: null,
  };
  const j = jump(s, 5, 'now', at(19, 34));
  assert.deepEqual(j.spent, [310, 70, 600, 600, 300]);
  assert.deepEqual(j.missed, ['k2', 'k3', 'k4']);
  assert.deepEqual(j.starts, [START, at(19, 5, 10), null, null, null, at(19, 34)]);
  assert.equal(j.pausedSec, 20);
  // Never backwards: that is «Вернуть».
  assert.equal(jump(s, 1, 'now', at(19, 34)), s);
  // The same step, its start corrected.
  assert.deepEqual(jump(s, 2, 'two', at(19, 8)).missed, ['k2']);
  assert.deepEqual(jump(s, 2, 'now', at(19, 8)).missed, []);
});

check('missed in his counsel: the student’s own minutes stay', () => {
  const s = {
    ...R.EMPTY_RUN,
    index: 4,
    spent: [300, 60, 600, 600, 236],
    counsel: [null, null, null, null],
    starts: [START, at(19, 5), at(19, 6), at(19, 16), at(19, 26)],
    counselFrom: at(19, 30),
    meetingStartedAt: START,
    keys,
  };
  const j = jump(s, 6, 'now', at(19, 38));
  assert.deepEqual(j.missed, ['k5']);
  assert.equal(j.spent[4], 236);
  assert.equal(j.counsel[4], null);
  assert.equal(j.counselFrom, null);
  // Straight on to the next: the counsel ended now, and no walk is made up of it.
  assert.equal(jump(s, 5, 'now', at(19, 31, 30)).counsel[4], 90);
  assert.deepEqual(jump(s, 5, 'now', at(19, 31, 30)).missed, []);
});

check('«Всё же начать» on another device is later than the hold it lets go', () => {
  const held = { ...R.EMPTY_RUN, heldFrom: at(18, 50) };
  const freed = L.fromWire(L.toWire({ ...R.EMPTY_RUN, releasedAt: at(18, 51) }, 4000), 4000);
  assert.equal(freed.heldFrom, null);
  assert.equal(L.keptRunIsNewer(held, freed), false);
  assert.equal(L.keptRunIsNewer({ ...held, heldFrom: at(18, 52) }, freed), true, 'held again');
});

check('when it may have begun: never in the future, never before what is known', () => {
  const kinds = (index, nowMs, run = null) => A.beganChoices({ index, steps, run, nowMs }).map((c) => c.kind);
  assert.deepEqual(kinds(3, at(19, 18)), ['programme', 'now', 'two', 'five']);
  assert.deepEqual(kinds(5, at(19, 18)), ['now', 'two', 'five'], 'by the programme it is yet to come');
  assert.deepEqual(kinds(1, at(19, 3)), ['now', 'two'], 'five minutes ago the meeting had not begun');
  const run = { index: 2, startedAt: at(19, 14), counselFrom: null, enteringFrom: null, meetingStartedAt: START };
  assert.deepEqual(kinds(3, at(19, 17), run), ['programme', 'now', 'two'], 'not before the part under way');
});

check('to the other devices: the parts nobody timed, and «Ещё не начинаем» on the server’s clock', () => {
  const s = { ...jump(R.EMPTY_RUN, 3, 'now', at(19, 17)), link: { n: 2, sec: 40 } };
  const wire = JSON.parse(JSON.stringify(L.toWire(s, 5000)));
  assert.equal('link' in wire, false, 'the link is this device’s own');
  const there = L.fromWire(wire, -3000);
  assert.deepEqual(there.missed, s.missed);
  const held = L.toWire({ ...R.EMPTY_RUN, heldFrom: at(18, 55) }, 5000);
  assert.equal(held.heldFrom, at(18, 55) + 5000);
  assert.equal(L.fromWire(held, 5000).heldFrom, at(18, 55));
  assert.equal(L.lastMoment({ ...R.EMPTY_RUN, heldFrom: at(18, 55) }), at(18, 55));
  // From an app before this: nothing missed, nothing held.
  const old = { ...wire };
  delete old.missed;
  delete old.heldFrom;
  assert.deepEqual([L.fromWire(old, 0).missed, L.fromWire(old, 0).heldFrom], [[], null]);
});

check('a run kept by the app before this reads on; a part added behind was not timed', () => {
  const s = { ...R.EMPTY_RUN, index: 2, spent: [300, 60], counsel: [null, null], startedAt: at(19, 6), meetingStartedAt: START, starts: [START, at(19, 5), at(19, 6)], keys: ['a', 'b', 'c'] };
  const raw = JSON.parse(R.writeRunRecord(s));
  delete raw.missed;
  delete raw.heldFrom;
  delete raw.link;
  const { state } = R.readRunRecord(JSON.stringify(raw), ['a', 'b', 'c'], at(19, 7));
  assert.deepEqual([state.missed, state.heldFrom], [[], null]);
  const n = R.reconcileKeys(state, ['a', 'x', 'b', 'c', 'y'], at(19, 7));
  assert.equal(n.index, 3);
  assert.deepEqual(n.missed, ['x'], 'the one behind; not the one still to come');
});

check('the result: no seconds, no difference, no curve for what nobody timed', () => {
  const seg = (key, o) => ({ key, plannedSec: 600, actualSec: 640, counselSec: null, startSec: 0, ...o });
  const r = P.buildReport({
    segments: [seg('a', { measured: false, actualSec: 600, startSec: null }), seg('b', { startSec: 600 })],
    totalSec: 1300,
    plannedSec: 1200,
    sectionOf: () => 'treasures',
    counselPlannedOf: () => 0,
  });
  assert.equal(r.unmeasured, 1);
  assert.deepEqual([r.rows[0].devSec, r.rows[0].actualSec, r.rows[1].devSec], [0, 0, 40]);
  assert.equal(r.betweenSec, 0);
  assert.equal(r.points.length, 1);
  assert.equal(r.peak, null);
  assert.deepEqual(r.sections, [{ section: 'treasures', plannedSec: 600, actualSec: 640 }]);
});

check('the link: only what is known to have failed, never a phone asleep', () => {
  const play = (looks) => {
    let cur = null;
    const out = [];
    for (const [t, failing] of looks) {
      const r = A.tickDrop(cur, failing, t);
      cur = r.cur;
      if (r.over !== null) out.push(r.over);
    }
    return out;
  };
  const secs = (from, n, failing) => Array.from({ length: n }, (_, i) => [from + i * 1000, failing]);
  assert.deepEqual(play([...secs(0, 41, true), [41_000, false]]), [41]);
  assert.deepEqual(play([...secs(0, 6, true), [6000, false]]), [], 'one lost ask is no lost link');
  // Asleep for six hours, one failed ask on waking.
  assert.deepEqual(play([[0, false], [6 * 3600_000, true], [6 * 3600_000 + 1000, false]]), []);
  // Asleep in the middle of a stretch: the sleep is not counted.
  assert.deepEqual(play([...secs(0, 21, true), ...secs(3600_000, 5, true), [3605_000, false]]), [28]);
  assert.deepEqual(A.addDrop(A.addDrop(null, 40), 60), { n: 2, sec: 100 });
});

console.log(`conduct-auto: ${n} groups ok`);
