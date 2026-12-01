#!/usr/bin/env node
/**
 * «Удалено · Отменить» after a deletion that the server can take back
 * (30 November 2026, undo R-02).
 *
 * One strip for the whole app (lib/undo.tsx) lives above the tabs, so a
 * deletion that closes its screen still offers it. Each place below deletes
 * something the server has a restore for; each must offer the strip. A new
 * restore on the server is a new line here.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const bad = [];

if (!/<UndoProvider>/.test(read('app/(app)/_layout.tsx'))) {
  bad.push('app/(app)/_layout.tsx: нет <UndoProvider> — полосе «Отменить» негде жить');
}
const PLACES = [
  ['app/(app)/absences/[id].tsx', 'absencesApi.restore'],
  ['components/SpecialEventDetail.tsx', 'specialEventsApi.restore'],
  ['app/(app)/service-groups/[id].tsx', 'serviceGroupsApi.restore'],
  ['app/(app)/service-reports/new.tsx', 'serviceReportsApi.restore'],
  ['components/AssignmentSheet.tsx', 'assignmentsApi.restore'],
  ['app/(app)/talk-coordinator/log.tsx', 'talkExchangeApi.restore'],
  ['app/(app)/talk-coordinator/speakers.tsx', 'visitingSpeakersApi.restore'],
  ['app/(app)/cart/auxiliary-pioneers.tsx', 'auxiliaryPioneersApi.restore'],
  // undelete, not restore: fieldServiceApi.restore brings back a CANCELLED one.
  ['app/(app)/cart/field-service.tsx', 'fieldServiceApi.undelete'],
  // Both the bin and «remove place» go through undoDuty.
  ['lib/useDutiesWeek.ts', 'dutiesApi.restore'],
  ['app/(app)/pioneer-school/[id].tsx', 'pioneerSchoolApi.restoreCustomDuty'],
];
// Undone by writing a copy instead of restoring: a new id, the history lost.
{
  const log = read('app/(app)/talk-coordinator/log.tsx');
  if (/stamp\([\s\S]{0,200}talkExchangeApi\.create\(/.test(log)) {
    bad.push('talk-coordinator/log.tsx: «Отменить» удаления в таблице пишет копию — возвращайте talkExchangeApi.restore');
  }
}
for (const [rel, restore] of PLACES) {
  const src = read(rel);
  const offer = src.indexOf('offerUndo({');
  if (!/useUndo\(\)/.test(src) || offer < 0) {
    bad.push(`${rel}: удаляет, но не предлагает «Отменить» (useUndo)`);
  } else if (!src.slice(src.indexOf('undo:', offer), src.indexOf('undo:', offer) + 160).includes(restore)) {
    bad.push(`${rel}: «Отменить» не возвращает через ${restore}`);
  }
}
if (bad.length) {
  console.error(`✗ «Отменить» после удаления (${bad.length}):`);
  for (const b of bad) console.error(`  • ${b}`);
  process.exit(1);
}
console.log(`OK: «Отменить» — одна полоса на приложение, ${PLACES.length} мест удаления её предлагают.`);
