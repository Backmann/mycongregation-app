/**
 * «Другое» that is really one of the kinds (1 December 2026, events review).
 *
 * On the live site half the events were «Другое», and an «Уборка перед
 * Вечерей» among them did nothing a general cleaning does. The form now offers
 * the kind a title names (lib/event-kind-hint.ts). Guards the reading of
 * titles — the order (a cleaning before the Memorial it is for), what must
 * give no hint (the Pioneer Service School and the yearly meeting with the
 * pioneers have their own sections), the rights — and that the form asks it.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const ts = require('typescript');
const out = mkdtempSync(join(ROOT, '.check-event-kind-hint-'));
let failures = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1;
  else {
    failures += 1;
    console.error(`✗ ${name}${detail ? `\n    ${detail}` : ''}`);
  }
};
try {
  const src = readFileSync(join(ROOT, 'lib', 'event-kind-hint.ts'), 'utf8');
  writeFileSync(
    join(out, 'hint.mjs'),
    ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  const { suggestKind } = await import(pathToFileURL(join(out, 'hint.mjs')));

  const ALL = [
    'regional_convention', 'circuit_assembly', 'memorial', 'circuit_overseer_visit',
    'branch_representative_visit', 'campaign', 'kingdom_ministry_school_elders',
    'kingdom_ministry_school_servants', 'pioneer_special_meeting', 'general_cleaning', 'other',
  ];
  const cases = [
    ['Уборка перед Вечерей', 'general_cleaning'],
    ['Генеральная уборка зала', 'general_cleaning'],
    ['Grundreinigung des Saals', 'general_cleaning'],
    ['Кампания приглашений на Вечерю', 'campaign'],
    ['Kampagne', 'campaign'],
    ['Gedächtnismahl-Aktion', null],
    ['Memorial invitation campaign', null],
    ['Gedächtnismahl 2027', 'memorial'],
    ['Вечеря воспоминания', 'memorial'],
    ['Вечер встречи друзей', null],
    ['Школа Священного Служения для старейшин', 'kingdom_ministry_school_elders'],
    ['Школа Священного Служения для помощников собрания', 'kingdom_ministry_school_servants'],
    ['Школа пионерского служения', null],
    ['Встреча с пионерами', null],
    ['Специальная встреча с пионерами района', 'pioneer_special_meeting'],
    ['Региональный конгресс 2027', 'regional_convention'],
    ['Районный конгресс', 'circuit_assembly'],
    ['Посещение районного старейшины', 'circuit_overseer_visit'],
    ['Визит представителя филиала', 'branch_representative_visit'],
    ['Специальная речь', null],
    // A title that only mentions a kind names none (independent review,
    // 1 December 2026): one tap would have made a convention of a note.
    ['Приглашения на Вечерю', null],
    ['Einladung zum Gedächtnismahl', null],
    ['Встреча для проповеди перед Вечерей', null],
    ['Встреча пионеров на районном конгрессе', null],
    ['Добровольцы на региональный конгресс', null],
    ['Redaktion', null],
    ['Brief vom Zweigbüro', null],
    ['Kampagne zum Gedächtnismahl', 'campaign'],
    ['Regionaler Kongress 2027', 'regional_convention'],
    ['Besuch des Zweigvertreters', 'branch_representative_visit'],
    ['Kreisaufseherbesuch', 'circuit_overseer_visit'],
    ['Special meeting with the pioneers of the circuit', 'pioneer_special_meeting'],
    ['Memorial', 'memorial'],
    ['  Вечеря', 'memorial'],
    ['', null],
  ];
  for (const [title, want] of cases) {
    const got = suggestKind(title, ALL);
    check(`«${title}» → ${want ?? 'нет подсказки'}`, got === want, `получено: ${got}`);
  }
  // Only a kind the person may give: the cleaning coordinator keeps the
  // general cleaning alone, so a campaign title tells him nothing.
  check('координатору уборки — только уборка', suggestKind('Кампания', ['general_cleaning']) === null);
  check('координатору уборки — его уборка', suggestKind('Уборка перед Вечерей', ['general_cleaning']) === 'general_cleaning');

  const form = readFileSync(join(ROOT, 'components', 'SpecialEventForm.tsx'), 'utf8');
  check('форма спрашивает подсказку для «Другое»', /isOther[^;]*suggestKind\(value\.title, kindsHere\)/.test(form));
  check('подсказка выбирает вид одним касанием', /onPress=\{\(\) => selectType\(hinted\)\}/.test(form));
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (failures) {
  console.error(`✗ Подсказка вида события: ${failures} ошибок.`);
  process.exit(1);
}
console.log(`OK: подсказка вида для «Другое» — ${passed} проверок.`);
