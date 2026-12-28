#!/usr/bin/env node
/**
 * THE JOURNAL READS AS A SENTENCE (R-03, step 2, 28 December 2026).
 *
 *  1. every entry stands in exactly one item: a series, a look or a line of
 *     its own; others' changes in between do not break a series, a quarter of
 *     an hour, a day or another hand does;
 *  2. a title says what holds now, in three languages, with no id, code word
 *     or unnamed key in it, for the entries the live journal is made of;
 *  3. every kind the server writes is in exactly one section of the search.
 *
 * Usage: node scripts/check-journal-look.mjs   (from the app folder)
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const i18next = require('i18next').default ?? require('i18next');
const out = mkdtempSync(join(ROOT, '.check-journal-'));
let passed = 0;
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) passed += 1;
  else failures.push(`✗ ${name}\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`);
};
const truly = (name, ok, more = '') => (ok ? (passed += 1) : failures.push(`✗ ${name} ${more}`));

try {
  mkdirSync(join(out, 'lib'));
  writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
  for (const f of ['journal-groups', 'journal-entry', 'journal-words', 'date-range', 'reader-titles', 'territory-journal', 'territory-sentence', 'territory-history']) {
    writeFileSync(
      join(out, 'lib', `${f}.js`),
      ts.transpileModule(readFileSync(join(ROOT, 'lib', `${f}.ts`), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      }).outputText,
    );
  }
  const resources = Object.fromEntries(
    ['ru', 'de', 'en'].map((l) => [l, { translation: JSON.parse(readFileSync(join(ROOT, `locales/${l}.json`), 'utf8')) }]),
  );
  const unnamed = new Set();
  await i18next.init({
    lng: 'ru',
    resources,
    interpolation: { escapeValue: false },
    // A field with no word of its own is printed by its code name.
    saveMissing: true,
    missingKeyHandler: (_l, _n, key) => {
      if (/^journal\.(fieldNames|sections|done|ground|looked|meetings)\./.test(key)) unnamed.add(key);
    },
  });
  globalThis.__journalI18n = i18next;
  writeFileSync(join(out, 'lib', 'i18n.js'), 'exports.default = globalThis.__journalI18n; exports.__esModule = true;');

  const load = createRequire(join(out, 'package.json'));
  const { groupJournal, lastSeriesOpen } = load('./lib/journal-groups.js');
  const { journalSentence } = load('./lib/journal-entry.js');
  const { JOURNAL_SECTIONS, sectionOf } = load('./lib/journal-words.js');

  // ------------------------------------------------------------- 1. groups
  const at = (hm, day = '2026-12-20') => `${day}T${hm}:00.000Z`;
  const e = (id, hm, o = {}) => ({
    id,
    occurredAt: at(hm, o.day),
    action: o.action ?? 'UPDATE',
    source: o.source ?? 'user',
    actor: o.source && o.source !== 'user' ? null : { id: o.by ?? 'A' },
    entityType: o.type ?? 'duty',
    changedFields: o.fields ?? [],
    detail: o.detail ?? null,
  });
  const shape = (list, oneByOne) =>
    groupJournal(list, (iso) => iso.slice(0, 10), sectionOf, oneByOne).map((d) => [
      d.day,
      ...d.items.map((i) => (i.type === 'one' ? i.entry.id : `${i.type}:${i.entries.map((x) => x.id).join('')}`)),
    ]);
  check('three in a go are one', shape([e('a', '10:20'), e('b', '10:10'), e('c', '10:00')]), [['2026-12-20', 'series:abc']]);
  check('two are two', shape([e('a', '10:20'), e('b', '10:10')]), [['2026-12-20', 'a', 'b']]);
  check(
    "another's change in between does not break it, and keeps its place",
    shape([e('a', '10:20'), e('x', '10:15', { by: 'B' }), e('b', '10:10'), e('c', '10:00')]),
    [['2026-12-20', 'series:abc', 'x']],
  );
  check(
    'a longer pause does',
    shape([e('a', '11:00'), e('b', '10:44'), e('c', '10:40'), e('d', '10:30')]),
    [['2026-12-20', 'a', 'series:bcd']],
  );
  check(
    'another section and another day do',
    shape([
      e('a', '00:05', { day: '2026-12-21' }),
      e('b', '00:01', { day: '2026-12-21', type: 'cleaning' }),
      e('c', '23:58'),
      e('d', '23:57'),
      e('f', '23:56'),
    ]),
    [
      ['2026-12-21', 'a', 'b'],
      ['2026-12-20', 'series:cdf'],
    ],
  );
  check(
    'looks stand last, a refusal by itself, the app apart from a man',
    shape([
      e('v', '10:09', { action: 'VIEW' }),
      e('a', '10:08'),
      e('n', '10:07', { action: 'DENY' }),
      e('b', '10:06'),
      e('s', '10:05', { source: 'computed' }),
      e('c', '10:04'),
      e('w', '10:03', { action: 'VIEW', by: 'B' }),
    ]),
    [['2026-12-20', 'series:abc', 'n', 's', 'looks:vw']],
  );
  const run = (o) => ['10:20', '10:15', '10:10'].map((hm, i) => e('abc'[i], hm, o));
  check('deletions are a series of their own', shape([...run({ action: 'DELETE' }), e('d', '10:09'), e('f', '10:08')]), [
    ['2026-12-20', 'series:abc', 'd', 'f'],
  ]);
  for (const o of [
    { type: 'publisher', action: 'DELETE' },
    { type: 'user', fields: ['role'] },
    { type: 'user', fields: ['isActive'] },
    { type: 'publisher', fields: ['canViewPrivateData'] },
    { type: 'publisher', fields: ['mergedFrom'] },
    { type: 'user', fields: ['email'] },
    { type: 'user', fields: ['passwordHash'] },
    { type: 'report_month', detail: { monthState: 'reopened' } },
    { action: 'RESTORE' },
    { type: 'assignment', source: 'computed', detail: { visitProgramme: 'arranged' } },
  ]) {
    check(`never folded: ${JSON.stringify(o)}`, shape(run(o)), [['2026-12-20', 'a', 'b', 'c']]);
    check(`nor waited for: ${JSON.stringify(o)}`, lastSeriesOpen(run(o), sectionOf), false);
  }
  check('looking for what to put back, each by itself', shape(run({ action: 'DELETE' }), true), [['2026-12-20', 'a', 'b', 'c']]);
  {
    // Whatever comes, nobody is lost and nobody is said twice.
    let x = 11;
    const any = (n) => (x = (x * 48271) % 2147483647) % n;
    for (let round = 0; round < 200; round += 1) {
      let now = Date.parse('2026-12-20T12:00:00Z');
      const list = Array.from({ length: any(60) }, (_, i) => {
        now -= any(25) * 60000;
        return {
          id: `i${i}`,
          occurredAt: new Date(now).toISOString(),
          action: ['UPDATE', 'CREATE', 'VIEW', 'DENY'][any(4)],
          source: ['user', 'user', 'system', 'computed'][any(4)],
          actor: { id: 'AB'[any(2)] },
          entityType: ['duty', 'assignment', 'publisher'][any(3)],
          changedFields: [[], ['role'], ['status']][any(3)],
        };
      });
      const ids = groupJournal(list, (iso) => iso.slice(0, 10), sectionOf)
        .flatMap((d) => d.items)
        .flatMap((i) => (i.type === 'one' ? [i.entry.id] : i.entries.map((q) => q.id)));
      if (JSON.stringify([...ids].sort()) !== JSON.stringify(list.map((q) => q.id).sort())) {
        failures.push(`✗ entries lost or repeated in round ${round}`);
        break;
      }
    }
    passed += 1;
  }
  check('an unfinished series asks for more', lastSeriesOpen([e('a', '10:20'), e('b', '10:10'), e('c', '10:00')], sectionOf), true);
  check('a finished one does not', lastSeriesOpen([e('a', '10:20'), e('b', '10:10'), e('c', '10:00', { by: 'B' })], sectionOf), false);
  check('nothing at all does not', lastSeriesOpen([], sectionOf), false);

  // ---------------------------------------------------------- 2. sentences
  const ANNA = '11111111-1111-4111-8111-111111111111';
  const PAULA = '22222222-2222-4222-8222-222222222222';
  const NORTH = '33333333-3333-4333-8333-333333333333';
  const GONE = '99999999-9999-4999-8999-999999999999';
  const names = { [ANNA]: 'Weber Anna', [PAULA]: 'Schmidt Paula', [NORTH]: 'Nord' };
  const base = {
    id: 'x',
    occurredAt: at('10:00'),
    action: 'UPDATE',
    source: 'user',
    entityType: 'assignment',
    entityId: 'y',
    actor: { id: 'z', name: 'Vogt Markus' },
    subject: null,
    changedFields: [],
    before: null,
    detail: null,
    redacted: false,
    canRevert: false,
    restoredAt: null,
    context: null,
  };
  const anna = { id: ANNA, name: 'Weber Anna' };
  const year = new Date().getFullYear();
  const midweek = { eventType: 'midweek', date: `${year}-03-02`, day: `${year}-03-04`, kind: 'bible_reading' };
  const samples = {
    replaced: { subject: anna, changedFields: ['publisherId'], before: { publisherId: PAULA }, detail: { publisherId: ANNA }, context: midweek },
    taken: { subject: { id: PAULA, name: 'Schmidt Paula' }, changedFields: ['publisherId'], before: { publisherId: PAULA }, detail: { publisherId: null }, context: midweek },
    group: { entityType: 'publisher', subject: anna, changedFields: ['serviceGroupId'], before: { serviceGroupId: null }, detail: { serviceGroupId: NORTH } },
    phone: { entityType: 'publisher', subject: anna, changedFields: ['mobilePhone'] },
    password: { entityType: 'user', subject: anna, changedFields: ['passwordHash'], before: { passwordHash: '<скрыто>' }, detail: { passwordHash: '<скрыто>' } },
    computed: { entityType: 'publisher', source: 'computed', subject: anna, changedFields: ['status'], before: { status: 'irregular' }, detail: { status: 'active' } },
    absence: { entityType: 'absence', action: 'CREATE', subject: anna, changedFields: ['publisherId', 'startDate', 'endDate'], detail: { publisherId: ANNA, startDate: `${year}-03-04`, endDate: `${year}-03-09` }, context: { date: `${year}-03-04` } },
    figure: { entityType: 'meeting_attendance', action: 'CREATE', changedFields: ['date', 'eventType', 'count', 'notHeld'], detail: { date: `${year}-03-04`, eventType: 'midweek', count: 96, notHeld: false }, context: { date: `${year}-03-04`, eventType: 'midweek' } },
    s21: { entityType: 'publisher', action: 'VIEW', subject: anna, detail: { document: 'S-21', serviceYear: 2026 } },
    map: { entityType: 'territory', action: 'VIEW', detail: { document: 'member-homes' } },
    gone: { entityType: 'publisher', subject: { id: GONE, name: null }, changedFields: ['appointment'], before: { appointment: 'publisher' }, detail: { appointment: 'elder' } },
    removed: { action: 'DELETE', subject: anna, detail: { weekStartDate: `${year}-03-02`, partKey: 'bible_reading' }, context: { ...midweek, date: `${year}-03-02` } },
    published: { action: 'PUBLISH', context: midweek },
    erased: { entityType: 'publisher', redacted: true },
    refused: { entityType: 'duty', action: 'DENY', detail: { reason: 'past' }, context: { ...midweek, kind: 'microphone' } },
  };
  const say = (name, l) => {
    i18next.changeLanguage(l);
    return journalSentence({ ...base, ...samples[name] }, names, i18next.t.bind(i18next), l);
  };
  const brief = (s) => [s.title, s.was, s.when, s.act].map((v) => v ?? '');
  const ru = (name) => brief(say(name, 'ru'));
  /* cyrillic-ok: the words under test */
  check('who is on it now, who was', ru('replaced').slice(0, 2), ['Чтение Библии: Weber Anna', 'Schmidt Paula']);
  truly('the day of the meeting, not its Monday', / 4 /.test(ru('replaced')[2]) && !/ 2 /.test(ru('replaced')[2]), ru('replaced')[2]);
  check('taken off', ru('taken').slice(0, 2), ['Чтение Библии: не назначено', 'Schmidt Paula']);
  check('one change of a card', ru('group').slice(0, 2), ['Weber Anna · Служебная группа: Nord', '']);
  check('a phone keeps its number to itself', ru('phone')[0], 'Weber Anna · Телефон');
  truly('so does a password', !/•|скрыто/.test(JSON.stringify(say('password', 'ru'))), JSON.stringify(say('password', 'ru')));
  check('worked out by the app', [ru('computed')[3], say('computed', 'ru').by], ['Возвещатели · пересчитано по отчётам', 'Система']);
  check('the meeting’s figure', [ru('figure')[0], say('figure', 'ru').lines.length], ['Посещаемость: 96', 0]);
  check('an absence says its end once', say('absence', 'ru').lines.map((x) => x.label), ['Окончание']);
  check('a card looked at', ru('s21')[0], 'Карточка S-21: Weber Anna');
  check('the map', ru('map')[0], 'Карта «Где живут»');
  check('taken away with its brother', [ru('removed')[0], say('removed', 'ru').lines.length], ['Чтение Библии: Weber Anna', 0]);
  check('erased: nothing but that', say('erased', 'ru').lines, []);
  for (const l of ['ru', 'de', 'en']) {
    for (const name of Object.keys(samples)) {
      const s = say(name, l);
      const all = [s.title, s.was, s.when, s.act, s.by, ...s.notes, ...s.lines.flatMap((x) => [x.label, x.was, x.now])].filter(Boolean).join(' | ');
      truly(
        `${name} in ${l} is said in words`,
        !/[0-9a-f]{8}-[0-9a-f]{4}|journal\.|\{\{|undefined|null|_|[a-z][A-Z]/.test(all) && s.title.length > 2,
        all,
      );
      if (l !== 'ru') truly(`${name} in ${l} has no Russian`, !/[а-яё]/i.test(all), all);
    }
  }
  // Every shape of fact the live journal held on 28 December 2026 (keys and
  // kinds of values only), each said in words in three languages.
  const D = `${year}-03-04`;
  const line = { holder: 'Lang Timo', onCard: true, forGroup: null, assignedOn: D, dueOn: D, completedOn: null, returnedOn: null, method: null, monthOnly: false };
  const T = { territoryId: GONE, holder: 'Lang Timo', forGroup: null, number: 'N 04' };
  const live = [
    ['assignment', 'CREATE', { bulk: true, count: 12, lessonsSet: 3, weeks: [D] }],
    ['assignment', 'DELETE', { weekStartDate: D, partKey: 'living_christians_extra' }],
    ['territory_assignment', 'CREATE', { ...T, assignedOn: D, dueOn: D }],
    ['territory_assignment', 'CREATE', { ...T, ...line, transferredFrom: GONE, fromHolder: 'Weber Anna', on: D }],
    ['territory_assignment', 'CREATE', { campaign: ['N 01', 'N 02'], workedOn: D }],
    ['territory_assignment', 'UPDATE', { ...T, completedOn: D, method: 'door_to_door' }],
    ['territory_assignment', 'UPDATE', { territoryId: GONE, completedOn: D, method: 'door_to_door' }],
    ['territory_assignment', 'UPDATE', { ...T, returnedOn: D }],
    ['territory_assignment', 'UPDATE', { ...T, dueOn: D }],
    ['territory_assignment', 'UPDATE', { ...T, correction: true, before: line, after: { ...line, completedOn: D, method: 'door_to_door' } }],
    ['territory_assignment', 'UPDATE', { territoryId: GONE, link: 'created' }],
    ['territory_assignment', 'UPDATE', { territoryId: GONE, link: 'revoked' }],
    ['territory_assignment', 'UPDATE', { meeting: GONE, territoryId: GONE, date: D }],
    ['territory_assignment', 'UPDATE', { meeting: GONE, territoryId: null, droppedFrom: GONE, date: D }],
    ['territory_assignment', 'UPDATE', { printed: [GONE], withNoCalls: true }],
    ['territory_assignment', 'DELETE', { ...T, ...line }],
    ['territory_assignment', 'RESTORE', { ...line }],
    ['territory', 'CREATE', { recut: 'suggested', made: 112, byHand: [] }],
    ['territory', 'CREATE', { recut: 'proposal', kind: 'merge', territories: ['N 01', 'N 02'], parts: 1 }],
    ['territory', 'CREATE', { recut: 'proposal', kind: 'cut', territories: ['N 01'], parts: 2 }],
    ['territory', 'DELETE', { recut: 'proposal', kind: 'cut' }],
    ['territory', 'RESTORE', { recut: 'proposal', kind: 'merge' }],
    ['territory', 'UPDATE', { recut: 'measure', cityMaxKm: 4, cityTargetKm: 3, remoteMaxKm: 9, remoteTargetKm: 7, minKm: 1, remoteMinutes: 9, reopened: 2 }],
    ['territory', 'UPDATE', { recut: 'figures', territories: 111, halls: 1 }],
    ['territory', 'UPDATE', { recut: 'approved', queue: 'approved', proposals: 4 }],
    ['territory', 'UPDATE', { recut: 'class', number: 'N 01', cls: 'far' }],
    ['territory', 'UPDATE', { recut: 'applied', kind: 'cut', made: ['N 90'], archived: ['N 01'] }],
    ['territory', 'UPDATE', { recut: 'held', number: 'N 01' }],
    ['territory', 'UPDATE', { split: 'removed' }],
    ['territory', 'UPDATE', { split: 'made', mode: 'near', parts: 3, doors: [40, 41, 39] }],
    ['territory', 'UPDATE', { split: 'made', parts: 2, houses: [12, 11] }],
    ['territory', 'UPDATE', { number: 'N 02', before: { number: 'N 01', locality: null }, after: { number: 'N 02', locality: null } }],
    ['territory', 'UPDATE', { number: 'N 02', outline: 'edit', with: ['N 01'], leaving: 3, gaining: 1 }],
    ['territory_no_call', 'CREATE', { territory: 'N 01' }],
    ['territory_no_call', 'UPDATE', { territory: 'N 01', changed: ['address', 'surname'] }],
    ['territory_settings', 'UPDATE', { verified: true, territories: 111 }],
    ['territory_import', 'CREATE', { territories: { created: 111, updated: 0 } }],
    ['territory_import', 'CREATE', { assignments: { saved: 90, skipped: 2 } }],
    ['territory_import', 'DELETE', { reset: true }],
    ['territory_boundary', 'CREATE', { validFrom: D }],
    ['field_service_meeting', 'CREATE', { bulk: true, draft: true, fromTemplate: true, year, month: 3, count: 14, dates: [D], withoutConductor: 2, skipped: { exists: 1, past: 0 } }],
    ['field_service_meeting', 'DELETE', { weekStartDate: D, startTime: '10:00', address: 'Musterstr. 1', draft: false }],
    ['meeting_announcement', 'CREATE', { weekStartDate: D, eventType: 'midweek' }],
    ['announcement_template', 'UPDATE', { key: 'memorial', enabled: true, ownWords: true, weeksAhead: 2 }],
    ['talk_exchange', 'DELETE', { direction: 'incoming', date: D, status: 'did_not_happen', publicTalkId: null, visitingSpeakerId: GONE, speakerName: null, publisherId: ANNA, note: null }],
    ['service_report', 'RESTORE', { reportMonth: D }],
    ['service_report', 'DELETE', { reportMonth: D, publisherId: ANNA, publisherName: 'Weber Anna' }],
    ['public_talk_catalog', 'DELETE', { retiredNumbers: [12, 40], retired: 2, from: D, until: null, reason: 'Beispiel' }],
    ['public_talk_catalog', 'RESTORE', { parsed: 190, created: 1, updated: 2, unchanged: 187, invalid: 0, missing: 0 }],
    ['absence', 'DELETE', { startDate: D, endDate: null }],
    ['co_visit_item', 'UPDATE', { wifeCleared: true, removed: [GONE], unjoined: [GONE] }],
    ['co_visit_item', 'CREATE', { template_from: D, created: 14, skipped: 0 }],
    ['co_visit_item', 'DELETE', { kind: 'field_service', itemDate: D, startTime: '10:00', placeText: 'Musterstr. 1', specialEventId: GONE }],
    ['cart_week', 'CREATE', { date: D, added: 6, copiedFrom: D }],
    ['cart_week', 'DELETE', { date: D, status: 'draft' }],
    ['cart_day', 'UPDATE', { date: D, time: '09:00–11:00', place: 'Bahnhof', cancelled: true }],
    ['cart_assignment', 'CREATE', { date: D, time: '09:00–11:00', place: 'Bahnhof', guest: 'Muster Max', self: true }],
    ['cart_assignment', 'UPDATE', { date: D, time: '09:00–10:00', place: 'Bahnhof', was: '09:00–11:00' }],
    ['not_held_clearance', 'DELETE', { weekStartDate: D, eventType: 'midweek', reason: 'memorial', parts: 9, duties: 4 }],
    ['elders_meeting', 'DELETE', { date: D, agendaItems: 3, agendaOutcomes: 1 }],
    ['agenda_item', 'DELETE', { area: 'care', minutes: 10, outcome: null, presenterPublisherId: ANNA }],
    ['visiting_speaker', 'DELETE', { firstName: 'Max', lastName: null }],
    ['auxiliary_pioneer', 'DELETE', { startMonth: D, endMonth: D }],
    ['duty', 'DELETE', { weekStartDate: D, eventType: 'weekend', label: 'Mikrofon' }],
    ['responsibility', 'DELETE', { type: 'life_ministry_overseer', userId: ANNA, replaced: true }],
    ['backup', 'DOWNLOAD', { file: 'backup.tar.gz', bytes: 123456 }],
    ['special_event', 'DELETE', { title: 'Beispiel', date: D }],
    ['user', 'UPDATE', { signInCode: 'issued' }],
    ['user', 'UPDATE', { signedOutEverywhere: 2 }],
    ['publisher', 'UPDATE', { loginNotNeeded: 'declined', loginNotNeededUntil: D }],
    // What the journal hears of since R-05 (28 December 2026).
    ['assignment', 'UPDATE', { weekStartDate: `${year}-03-02`, visitProgramme: 'arranged', parts: 9 }],
    ['assignment', 'UPDATE', { weekStartDate: `${year}-03-02`, visitProgramme: 'given_back', parts: 9 }],
    ['publisher', 'UPDATE', { contactsConfirmed: true }],
    ['publisher', 'UPDATE', { notSameAs: PAULA }],
    ['user', 'UPDATE', { invitation: 'issued' }],
    ['user', 'UPDATE', { invitation: 'revoked' }],
    ['user', 'erase', {}],
    ['elders_meeting', 'UPDATE', { date: D, approved: true }],
    ['meeting_announcement', 'UPDATE', { weekStartDate: D, eventType: 'midweek', reordered: true }],
    ['meeting_announcement', 'UPDATE', { weekStartDate: D, eventType: 'midweek', letGoUnread: true }],
    ['meeting_announcement', 'UPDATE', { weekStartDate: `${year}-03-02`, suggestionDeclined: true }],
    ['talk_exchange', 'UPDATE', { riskSeen: 'absence' }],
    ['talk_exchange', 'UPDATE', { riskSeen: 'departed' }],
    ['talk_exchange', 'UPDATE', { riskSeen: 'needs_brother' }],
    ['duty', 'CREATE', { weekStartDate: D, eventType: 'midweek', label: 'Beispiel' }],
    ['absence', 'DELETE', { startDate: D }],
    ['assignment', 'UPDATE', { from: `${year}-03-02`, to: `${year}-03-09` }],
    ['report_month', 'UPDATE', { reportMonth: D, monthState: 'closed' }],
    ['report_month', 'UPDATE', { reportMonth: D, monthState: 'reopened' }],
    ['territory_request', 'CREATE', {}],
    ['territory_request', 'UPDATE', { request: 'not_now' }],
    ['territory_request', 'DELETE', {}],
    ['territory_import', 'CREATE', { noCalls: { saved: 4 } }],
    ['cart_request', 'CREATE', { date: D, time: '09:00–11:00', place: 'Bahnhof' }],
    ['cart_request', 'DELETE', { date: D, time: '09:00–11:00', place: 'Bahnhof' }],
    ['cart_day', 'UPDATE', { date: D, time: '09:00–11:00', place: 'Bahnhof', was: '10:00–12:00' }],
    ['field_service_theme', 'CREATE', { year, month: 3, theme: 'Beispiel' }],
    ['field_service_theme', 'UPDATE', { year, month: 3, theme: 'Beispiel', was: 'Muster' }],
    ['song', 'UPDATE', { parsed: 160, created: 1, updated: 2, unchanged: 157 }],
    ['pioneer_school', 'UPDATE', { date: D, time: '09:00–17:00', was: '09:00–16:00' }],
    ['pioneer_school_duty', 'CREATE', { date: D, label: 'Beispiel', name: 'Muster Max' }],
    ['pioneer_school_helper', 'RESTORE', { name: 'Muster Max' }],
  ];
  for (const l of ['ru', 'de', 'en']) {
    i18next.changeLanguage(l);
    for (const [entityType, action, detail] of live) {
      const s = journalSentence({ ...base, entityType, action, detail, subject: anna }, names, i18next.t.bind(i18next), l);
      const all = [s.title, s.was, s.when, s.act, ...s.notes, ...s.lines.flatMap((x) => [x.label, x.was, x.now])].filter(Boolean).join(' | ');
      truly(
        `${entityType} ${action} ${Object.keys(detail).slice(0, 4)} in ${l}`,
        !/[0-9a-f]{8}-[0-9a-f]{4}|journal\.|\{\{|undefined|null|\[object|_/.test(all) && (l === 'ru' || !/[а-яё]/i.test(all)),
        all,
      );
      if (process.env.SAY === l) console.log(all);
    }
  }
  // Whoever it is about is named, whatever the change was.
  for (const [entityType, action, over] of [
    ['cart_assignment', 'CREATE', { detail: { date: D, time: '09:00', place: 'Bahnhof', self: true } }],
    ['cart_assignment', 'DELETE', { detail: { date: D, time: '09:00', place: 'Bahnhof' } }],
    ['assignment', 'UPDATE', { changedFields: ['assistantPublisherId'], before: { assistantPublisherId: null }, detail: { assistantPublisherId: PAULA }, context: midweek }],
    ['assignment', 'UPDATE', { changedFields: ['durationMinutes'], before: { durationMinutes: 4 }, detail: { durationMinutes: 5 }, context: midweek }],
    ['field_service_meeting', 'UPDATE', { changedFields: ['startTime'], before: { startTime: '09:30' }, detail: { startTime: '10:00' }, context: { day: D } }],
    ['field_service_meeting', 'DELETE', { detail: { weekStartDate: D, startTime: '10:00' } }],
    ['local_need', 'UPDATE', { changedFields: ['minutes'], before: { minutes: 10 }, detail: { minutes: 15 }, context: { title: 'Beispiel' } }],
    ['local_need', 'DELETE', { detail: {}, context: { title: 'Beispiel' } }],
    ['talk_exchange', 'UPDATE', { changedFields: ['date'], before: { date: D }, detail: { date: `${year}-03-11` } }],
    ['publisher', 'UPDATE', { changedFields: ['serviceGroupId'], before: { serviceGroupId: null }, detail: { serviceGroupId: NORTH } }],
  ]) {
    for (const l of ['ru', 'de', 'en']) {
      i18next.changeLanguage(l);
      const s = journalSentence({ ...base, entityType, action, subject: anna, ...over }, names, i18next.t.bind(i18next), l);
      const all = [s.title, s.was, s.when, ...s.notes, ...s.lines.flatMap((x) => [x.label, x.was, x.now])].filter(Boolean).join(' | ');
      check(`${entityType} ${action} names its person once in ${l}: ${all}`, all.split('Weber Anna').length, 2);
      if (process.env.SAY === l) console.log(all);
    }
  }
  i18next.changeLanguage('ru');
  {
    // What followed by itself never reads as somebody's choice.
    const s = journalSentence({ ...base, ...samples.replaced, source: 'computed' }, names, i18next.t.bind(i18next), 'ru');
    /* cyrillic-ok: the words under test */
    check('followed by itself', [s.by, s.act, s.notes], ['Система', 'Расписание · изменено автоматически', ['Вслед за изменением: Vogt Markus']]);
  }
  {
    const one = (o) => journalSentence({ ...base, ...o }, names, i18next.t.bind(i18next), 'ru');
    const off = one({ entityType: 'meeting_attendance', changedFields: ['count', 'notHeld'], before: { count: 96, notHeld: false }, detail: { count: null, notHeld: true } });
    /* cyrillic-ok: the words under test */
    truly('a figure taken back is not «nobody»', !off.title.includes('не назначено'), off.title);
    const aside = one({ entityType: 'talk_exchange', subject: anna, changedFields: ['setAsideBy'], before: { setAsideBy: null }, detail: { setAsideBy: GONE } });
    truly('a talk set aside is not a lost record', !JSON.stringify(aside).includes('удален') && aside.title.endsWith('Да'), JSON.stringify(aside));
    for (const placeKind of ['kingdom_hall', 'cart_location', 'custom']) {
      const item = one({ entityType: 'co_visit_item', action: 'CREATE', subject: anna, changedFields: ['kind', 'itemDate', 'startTime', 'forWife', 'placeKind', 'assigneePublisherId', 'noteText'], detail: { kind: 'lunch', itemDate: D, startTime: '12:15', forWife: false, placeKind, assigneePublisherId: ANNA, noteText: '<redacted>' } });
      truly(`a line of the timetable, ${placeKind}`, !/_|redacted|lunch|custom/.test(JSON.stringify([item.title, item.when, ...item.lines.flatMap((x) => [x.label, x.now])])), JSON.stringify(item));
    }
    const shut = one({ entityType: 'user', action: 'CREATE', subject: anna, changedFields: ['isActive'], detail: { isActive: false } });
    check('an account made closed says so', shut.lines.length, 1);
    const plot = one({ entityType: 'territory', detail: { before: { number: 'N 07', locality: null }, after: { number: 'N 07', locality: 'Nord' } } });
    truly('a territory corrected says which', JSON.stringify(plot).includes('N 07'), JSON.stringify(plot));
  }
  check('every fact has a word', [...unnamed], []);
  i18next.changeLanguage('ru');

  // ----------------------------------------------------------- 3. sections
  const kinds = Object.values(JOURNAL_SECTIONS).flat();
  check('no kind in two sections', kinds.length, new Set(kinds).size);
  for (const l of ['ru', 'de', 'en']) {
    const groups = resources[l].translation.journal.groups;
    check(`sections named in ${l}`, Object.keys(JOURNAL_SECTIONS).filter((k) => !groups[k]), []);
  }
  const SERVER = join(ROOT, '../server/src');
  if (existsSync(SERVER)) {
    const files = (dir) =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
      });
    const written = new Set();
    const reasons = new Set();
    for (const f of files(SERVER)) {
      for (const m of readFileSync(f, 'utf8').matchAll(/(?:entityType: |const ENTITY\w* = )'([a-z_]+)'/g)) written.add(m[1]);
      for (const m of readFileSync(f, 'utf8').matchAll(/detail: \{ reason: '([a-z_]+)'/g)) reasons.add(m[1]);
    }
    for (const l of ['ru', 'de', 'en']) {
      const said = resources[l].translation.journal;
      check(`every refusal has a reason in ${l}`, [...reasons].filter((r) => !said.denyReason[r]), []);
    }
    truly('refusals were found', reasons.size >= 4, [...reasons].join());
    check('every kind the server writes can be searched for', [...written].filter((k) => !kinds.includes(k)), []);
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`OK: журнал читается фразой — ${passed} проверок`);
