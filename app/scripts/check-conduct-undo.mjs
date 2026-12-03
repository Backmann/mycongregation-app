#!/usr/bin/env node
/**
 * «Отменить» after wiping a meeting run (3 December 2026, the stand).
 *
 * The conduct screen sends every change of its run up. Two orders keep the
 * wiped run from being lost to an empty one:
 *   1. in `reset`, after the wipe and BEFORE the run here becomes empty, the
 *      empty run counts as already sent — otherwise the device sends it
 *      within milliseconds and a new row stands where the undo must go;
 *   2. in the undo, BEFORE the server is asked, the empty run counts as
 *      sent and nothing as known — so the device takes the server's run
 *      back instead of sending its empty one over it.
 *
 * Called DIRECTLY from the gate, never through package.json `scripts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const FILE = 'app/(app)/schedule/conduct.tsx';
const src = readFileSync(join(ROOT, FILE), 'utf8');
const problems = [];

const start = src.indexOf('const reset = async () =>');
const end = start < 0 ? -1 : src.indexOf('\n  };\n', start);
if (start < 0 || end < 0) {
  problems.push(`${FILE}: «const reset = async () =>» not found`);
} else {
  const body = src.slice(start, end);
  const EMPTY_SENT = 'pushedRef.current = JSON.stringify(toWire(EMPTY, 0))';
  const wipe = body.indexOf('await conductRunsApi.drop(');
  const sent = body.indexOf(EMPTY_SENT);
  const emptied = body.indexOf('applyRun(EMPTY)');
  if (wipe < 0) problems.push('reset: the wipe (conductRunsApi.drop) is gone');
  if (sent < 0 || emptied < 0 || !(wipe < sent && sent < emptied)) {
    problems.push(
      'reset: after the wipe and before applyRun(EMPTY), the empty run must count as sent (pushedRef = EMPTY)',
    );
  }
  const undo = body.indexOf('offerUndo(');
  const restore = body.indexOf('conductRunsApi.restore(');
  if (undo < 0 || restore < 0) {
    problems.push('reset: no «Отменить» that restores the wiped run');
  } else {
    const inUndo = body.slice(undo, restore);
    if (!inUndo.includes(EMPTY_SENT) || !inUndo.includes('knownUpdatedAt.current = null')) {
      problems.push(
        'undo: before conductRunsApi.restore the empty run must count as sent and nothing as known',
      );
    }
  }
}

if (problems.length) {
  console.error('✗ Отмена стёртого хода встречи:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('✓ Отмена стёртого хода встречи: порядок соблюдён');
