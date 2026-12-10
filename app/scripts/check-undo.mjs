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
  // The stand's layout, from the journal's snapshot (3 December 2026).
  ['app/(app)/cart/witnessing.tsx', 'cartWeeksApi.undeleteWeek'],
  ['app/(app)/cart/witnessing-day.tsx', 'cartWeeksApi.undeleteDay'],
  // Made again through their own way in (undo R-11, stage 3).
  ['components/attendance/AttendanceEditor.tsx', 'attendanceApi.record'],
  ['app/(app)/cart/my-aux.tsx', 'auxApplicationsApi.apply'],
  // Kept and brought back by the server (undo R-11, stage 3).
  ['components/territories/BusinessList.tsx', 'territoriesApi.restoreBusiness'],
  ['app/(app)/cart/division/[id].tsx', 'territoriesApi.restoreDivision'],
  ['app/(app)/cart/recut/[id].tsx', 'recutApi.restore'],
];
// Undone by writing a copy instead of restoring: a new id, the history lost.
{
  const log = read('app/(app)/talk-coordinator/log.tsx');
  if (/stamp\([\s\S]{0,200}talkExchangeApi\.create\(/.test(log)) {
    bad.push('talk-coordinator/log.tsx: «Отменить» удаления в таблице пишет копию — возвращайте talkExchangeApi.restore');
  }
}
// The duties page keeps its own strip (it undoes a hand-over too): taking a
// duty away must offer to give it again (undo R-11, stage 3).
{
  const resp = read('app/(app)/publishers/responsibilities.tsx');
  if (!/revokeMutation\.mutateAsync[\s\S]{0,700}setUndo\(\{[\s\S]{0,500}responsibilitiesApi\.assign\(/.test(resp)) {
    bad.push('publishers/responsibilities.tsx: снятие обязанности не предлагает «Отменить» (setUndo → responsibilitiesApi.assign)');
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
// THE LEDGER (3 December 2026): every deletion the app can send is written
// down here — either where its «Отменить» lives (the file and the call that
// takes it back), or why it has none. A new deletion with neither stops the
// gate; so does a line whose deletion is gone, or whose file no longer takes
// it back. Undone places are also held above, in PLACES, where they must
// use the shared strip.
const UNDONE = {
  // The stand's layout, from the journal's snapshot (3 December 2026).
  'cartWeeksApi.remove': ['app/(app)/cart/witnessing.tsx', 'cartWeeksApi.undeleteWeek'],
  'cartWeeksApi.deleteDay': ['app/(app)/cart/witnessing-day.tsx', 'cartWeeksApi.undeleteDay'],
  // Leaves made again through their own way in (undo R-11, stage 3).
  'attendanceApi.remove': ['components/attendance/AttendanceEditor.tsx', 'attendanceApi.record'],
  'responsibilitiesApi.revoke': ['app/(app)/publishers/responsibilities.tsx', 'responsibilitiesApi.assign'],
  'auxApplicationsApi.takeBack': ['app/(app)/cart/my-aux.tsx', 'auxApplicationsApi.apply'],
  // Kept and brought back by the server (undo R-11, stage 3).
  'territoriesApi.removeBusiness': ['components/territories/BusinessList.tsx', 'territoriesApi.restoreBusiness'],
  'territoriesApi.removeDivision': ['app/(app)/cart/division/[id].tsx', 'territoriesApi.restoreDivision'],
  'recutApi.remove': ['app/(app)/cart/recut/[id].tsx', 'recutApi.restore'],
  'absencesApi.remove': ['app/(app)/absences/[id].tsx', 'absencesApi.restore'],
  'announcementsApi.remove': ['components/announcements/Editor.tsx', 'announcementsApi.restore'],
  'assignmentsApi.remove': ['components/AssignmentSheet.tsx', 'assignmentsApi.restore'],
  'auxiliaryPioneersApi.remove': ['app/(app)/cart/auxiliary-pioneers.tsx', 'auxiliaryPioneersApi.restore'],
  'cartLocationsApi.remove': ['app/(app)/cart/locations.tsx', 'cartLocationsApi.restore'],
  // Taken off a day: put on it again, by the same rules (the strip of the day).
  'cartWeeksApi.unassign': ['app/(app)/cart/witnessing-day.tsx', 'cartWeeksApi.assign'],
  'circuitOverseersApi.remove': ['app/(app)/publishers/circuit-overseer.tsx', 'circuitOverseersApi.restore'],
  'cleaningApi.clearSlot': ['components/CleaningWeekEditor.tsx', 'undoClearedSlot'],
  'conductRunsApi.drop': ['app/(app)/schedule/conduct.tsx', 'conductRunsApi.restore'],
  'coVisitItemsApi.remove': ['app/(app)/cart/co-schedule.tsx', 'coVisitItemsApi.restore'],
  'dutiesApi.removeDuty': ['lib/useDutiesWeek.ts', 'dutiesApi.restore'],
  'memorialApi.removeLine': ['components/SpecialMeetingBlock.tsx', 'memorialApi.restoreLine'],
  // A visit's special meeting and its lines (special-events R-12).
  'specialMeetingsApi.remove': ['components/SpecialMeetingSection.tsx', 'specialMeetingsApi.restore'],
  'dutiesApi.removePlace': ['lib/useDutiesWeek.ts', 'dutiesApi.restore'],
  'externalCongregationsApi.remove': ['app/(app)/talk-coordinator/congregations.tsx', 'externalCongregationsApi.restore'],
  'fieldServiceApi.remove': ['app/(app)/cart/field-service.tsx', 'fieldServiceApi.undelete'],
  'hallsApi.remove': ['app/(app)/publishers/meeting-settings.tsx', 'hallsApi.restore'],
  'localNeedsApi.remove': ['app/(app)/local-needs/index.tsx', 'localNeedsApi.restore'],
  'meetingSettingsApi.removeVersion': ['app/(app)/publishers/meeting-settings.tsx', 'meetingSettingsApi.restoreVersion'],
  'pioneerMeetingsApi.remove': ['app/(app)/service-reports/pioneer-meeting.tsx', 'pioneerMeetingsApi.restore'],
  'pioneerSchoolApi.removeCustomDuty': ['app/(app)/pioneer-school/[id].tsx', 'pioneerSchoolApi.restoreCustomDuty'],
  'pioneerSchoolApi.removeHelper': ['app/(app)/pioneer-school/helpers.tsx', 'pioneerSchoolApi.restoreHelper'],
  'publishersApi.removePastPioneerSpell': ['components/publisher-card/PublisherCardView.tsx', 'publishersApi.restorePastPioneerSpell'],
  // An hours entry comes back by writing it again (the hours log's own strip).
  'serviceLogApi.remove': ['components/hours/useLogUndo.tsx', 'write('],
  'serviceGroupsApi.remove': ['app/(app)/service-groups/[id].tsx', 'serviceGroupsApi.restore'],
  'serviceGroupsApi.removePublisher': ['app/(app)/service-groups/[id].tsx', 'serviceGroupsApi.restore'],
  'serviceReportsApi.remove': ['app/(app)/service-reports/new.tsx', 'serviceReportsApi.restore'],
  'specialEventsApi.remove': ['components/SpecialEventDetail.tsx', 'specialEventsApi.restore'],
  'talkExchangeApi.remove': ['app/(app)/talk-coordinator/log.tsx', 'talkExchangeApi.restore'],
  'tasksApi.remove': ['app/(app)/tasks/index.tsx', 'tasksApi.restore'],
  'territoriesApi.removeAssignment': ['components/territories/HolderSheet.tsx', 'territoriesApi.restoreAssignment'],
  'territoriesApi.removeNoCall': ['components/territories/NoCallSheet.tsx', 'territoriesApi.restoreNoCall'],
  'visitingSpeakersApi.remove': ['app/(app)/talk-coordinator/speakers.tsx', 'visitingSpeakersApi.restore'],
};
const NO_UNDO = {
  // Itself the way back from something: undoing it is doing that again.
  'cartWeeksApi.restore': 'brings back a cancelled day (itself an undo)',
  'meetingMovesApi.moveBack': 'takes a meeting back to its own day (itself an undo of the move)',
  'localNeedsApi.markPlanned': 'takes back «used» (itself an undo)',
  'meApi.taskUndone': 'takes back a doer\'s «Сделано» (itself the undo; R-12)',
  'publishersApi.clearOverride': 'returns the status to the one the reports give',
  'usersApi.clearNotNeeded': '«Вход не нужен» taken off; marked again in one step (R-25)',
  'serviceReportsApi.clearBeforeMemberOk': 'takes back «Всё верно» itself; said again in one step (R-41)',
  'publishersApi.endPioneerNoQuota': 'ends a period; the card writes it again in one step',
  'recutApi.unremark': 'one’s own remark taken back; written again in one step',
  // One's own request or place, withdrawn by the person: asked again in one tap.
  'cartWeeksApi.cancelMine': 'one’s own place on a day, given up by oneself',
  'cartWeeksApi.withdraw': 'one’s own request for a day, withdrawn by oneself',
  'territoriesApi.cancelAsk': 'one’s own request for a territory, withdrawn by oneself',
  // Technical: nothing a person wrote.
  'meApi.disconnectCalendarFeed': 'a calendar link; connected again in one step',
  'pushApi.unregister': 'this device’s push token, on sign-out',
  'authApi.signOutPlace': 'one’s own sign-in elsewhere, ended on purpose; signing in again is the way back',
  'authApi.cancelSignInCode': 'a ten-minute code, called off; a new one is made in one tap',
  'territoriesApi.revokeShareLink': 'a share link, made anew in one tap',
  // Final by design.
  'publishersApi.purge': 'erasure of a person’s data on request — final',
  'publicTalksApi.deactivate': 'a talk retired from the catalogue; the catalogue brings it back',
  // No screen deletes it.

  'pioneerSchoolApi.remove': 'no screen calls it',
  'tasksApi.removeMeeting': 'the agenda left the app on 1 December 2026',
  // Not yet (undo R-11, stage 3): rare by the live journal.
};
{
  // Every function of lib/api.ts that sends a DELETE, by its object and name.
  const lines = read('lib/api.ts').split('\n');
  let obj = null;
  let fn = null;
  const deleters = new Set();
  lines.forEach((l, i) => {
    const o = l.match(/^export const (\w+)\s*=/);
    if (o) obj = o[1];
    const f = l.match(/^ {2}(?:async )?(\w+)\s*(?::\s*async\b|\(|<)/);
    if (f) fn = f[1];
    if (/\bapi\.delete\b/.test(l) && obj && fn) deleters.add(`${obj}.${fn}`);
    void i;
  });
  for (const d of deleters) {
    if (!(d in UNDONE) && !(d in NO_UNDO)) {
      bad.push(`${d}: удаляет — где его «Отменить»? Впишите в UNDONE (файл и вызов) или в NO_UNDO с причиной`);
    }
  }
  for (const d of [...Object.keys(UNDONE), ...Object.keys(NO_UNDO)]) {
    if (!deleters.has(d)) bad.push(`${d}: в описи, но такого удаления в lib/api.ts нет`);
    if (d in UNDONE && d in NO_UNDO) bad.push(`${d}: и в UNDONE, и в NO_UNDO`);
  }
  for (const [d, [rel, back]] of Object.entries(UNDONE)) {
    const src = read(rel);
    if (!src.includes(back)) bad.push(`${d}: ${rel} больше не возвращает через ${back}`);
    if (!/useUndo\(|<UndoBar|undoBar|offerUndo/.test(src)) {
      bad.push(`${d}: ${rel} не предлагает «Отменить»`);
    }
  }
}

if (bad.length) {
  console.error(`✗ «Отменить» после удаления (${bad.length}):`);
  for (const b of bad) console.error(`  • ${b}`);
  process.exit(1);
}
console.log(
  `OK: «Отменить» — одна полоса на приложение; опись удалений: ${Object.keys(UNDONE).length} с «Отменить», ${Object.keys(NO_UNDO).length} без — с причиной.`,
);
