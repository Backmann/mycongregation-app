#!/usr/bin/env node
/**
 * The whole gate, in one command.
 *
 * The checks had been accumulating faster than the shell alias that ran them:
 * the type check, `expo lint`, the three i18n checks, the UTC-date guard, the
 * route-type generator, and `eslint .` for everything `expo lint` refuses to
 * look at. Each new one meant editing a .bashrc on a Windows machine, which is
 * the one place none of this is versioned — so in practice a check would live
 * in CI and be invisible locally until GitHub complained.
 *
 * Now the list lives here. Adding a check is a change to this file, and the
 * alias never needs touching again.
 *
 * ORDER MATTERS in one place: the route declarations must be written before
 * the type check, or every path in the app is an unknown route.
 *
 * Called DIRECTLY, never through a new entry in package.json `scripts`. That
 * block is an input to the Expo fingerprint — measured, not assumed: adding
 * `&& eslint lib scripts` to the `lint` script moved the fingerprint from
 * cee67fec… to f809e7eb…, and an update published under a runtime version no
 * installed app carries reaches nobody. That cost four releases on 3 August.
 * Two of the steps below DO call npm scripts that already exist; that is fine,
 * because it changes nothing in the file.
 *
 * Usage, from anywhere inside the app folder:
 *   node scripts/gate.mjs
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Every step, in the order CI runs them. */
const STEPS = [
  ['Пути для Windows', 'node', ['scripts/check-windows-paths.mjs']],
  // The app's own windows only, never the browser's (23 November 2026).
  ['Окна приложения', 'node', ['scripts/check-no-browser-dialogs.mjs', '--self-test']],
  ['Окна приложения', 'node', ['scripts/check-no-browser-dialogs.mjs']],
  // A part's or a talk's name is never cut with «…» (10 November 2026).
  ['Названия целиком', 'node', ['scripts/check-whole-titles.mjs']],
  // The edit screen must hand the form every field it keeps, or a save
  // writes the form's default back (spiritual status, 13 July–30 October).
  ['Поля формы карточки', 'node', ['scripts/check-publisher-form-initial.mjs']],
  ['Типы маршрутов', 'node', ['scripts/gen-route-types.mjs']],
  // No cast silences the path check (6 December 2026: 222 had).
  ['Переходы проверяются', 'node', ['scripts/check-typed-navigation.mjs', '--self-test']],
  ['Переходы проверяются', 'node', ['scripts/check-typed-navigation.mjs']],
  ['Проверка типов', 'npx', ['tsc', '--noEmit']],
  ['expo lint', 'npm', ['run', 'lint']],
  // `expo lint` walks only /app and /components; this covers lib/, scripts/
  // and public/ — 51 files it never saw, including api.ts and week-rules.ts.
  ['eslint (всё остальное)', 'npx', ['eslint', '.']],
  ['Переводы', 'npm', ['run', 'i18n:check']],
  // The way back (5 October): wording nothing asks for is removed, not kept —
  // 279 keys had piled up unseen. The rule itself is pinned first, because a
  // wrong rule here deletes working text.
  ['Правило «какой текст ещё нужен»', 'node', ['scripts/check-i18n-unused-rule.mjs']],
  ['Лишние переводы', 'node', ['scripts/check-i18n-unused.mjs']],
  // Every field the server writes to the journal has a name in all three
  // languages (20 October 2026: 33 showed their code names). Needs the
  // server checked out beside the app; skipped otherwise.
  ['Поля журнала', 'node', ['scripts/check-journal-fields.mjs']],
  ['Журнал читается фразой', 'node', ['scripts/check-journal-look.mjs']],
  // The phone has no plural rules of its own (Hermes); ours stand in, and
  // must answer as the real ones do (28 September: «86 возвещателя»).
  ['Правила чисел', 'node', ['scripts/check-plural-rules.mjs']],
  ['Календарь', 'node', ['scripts/check-calendar-link.mjs']],
  ['Даты без UTC', 'node', ['scripts/check-dates.mjs']],
  // dayjs speaks English until told otherwise, and each screen told it for
  // itself — the ones that forgot said «28 February» on a Russian page when
  // opened first (6 October, on a copy of the live data).
  ['Названия месяцев', 'node', ['scripts/check-dayjs-locales.mjs']],
  // The client and the server both answer "which meetings does this week
  // hold". They have drifted apart three times now, and every time it was
  // found by reading the code months later.
  ['Правила недели', 'node', ['scripts/check-week-rules.mjs']],
  // …and nobody works the day or hour out of the settings on the side
  // (4 November 2026: the week/day audit found about twenty such copies; the
  // list of the remaining ones may only shrink).
  ['День встречи — из правил недели', 'node', ['scripts/check-meeting-day.mjs']],
  // Who a field-service meeting is for — one rule for the four screens that
  // draw them (26 September: a visit and an ordinary meeting read as two
  // meetings for everybody).
  ['Кому встреча для проповеди', 'node', ['scripts/check-field-audience.mjs']],
  // Home's «Ваше ближайшее» and its two weeks — the stand's own week and every
  // rule the card carries (26 September).
  ['Главная: ближайшее и лента', 'node', ['scripts/check-home-digest.mjs']],
  ['Новый возвещатель: откуда он у нас', 'node', ['scripts/check-new-publisher.mjs']],
  ['Участки: перенос данных', 'node', ['scripts/check-territory-import.mjs']],
  ['Участки: S-13 по бланку', 'node', ['scripts/check-s13.mjs']],
  ['Участки: S-13 в Excel', 'node', ['scripts/check-s13-xlsx.mjs']],
  // The phone scripts press «Позже» only on the contacts window (13 December).
  ['Телефон: «Позже» только в окне данных', 'node', ['scripts/check-phone-later.mjs']],
  ['Папка для районного (S-61)', 'node', ['scripts/check-co-folder.mjs']],
  ['Лист деления на пары', 'node', ['scripts/check-division-sheet.mjs']],
  ['График визита на бумаге', 'node', ['scripts/check-co-schedule-pdf.mjs']],
  ['Неделя визита', 'node', ['scripts/check-co-visit-week.mjs']],
  ['Участки: карта для печати', 'node', ['scripts/check-territory-sheet.mjs']],
  ['Участки: правка границы', 'node', ['scripts/check-outline-edit.mjs']],
  ['Участки: журнал изменений', 'node', ['scripts/check-territory-journal.mjs']],
  ['Участки: лента и журнал участка', 'node', ['scripts/check-territory-history.mjs']],
  ['Участки: охват, общая карта, граница', 'node', ['scripts/check-territory-coverage.mjs']],
  ['Участки: запись S-13 вручную', 'node', ['scripts/check-territory-record.mjs']],
  ['Коммиты по-английски', 'node', ['scripts/check-commit-english.mjs']],
  ['Участки: проверка и места', 'node', ['scripts/check-territory-place.mjs']],
  ['Участки: деловая территория', 'node', ['scripts/check-business-view.mjs']],
  // Whom a territory is offered to first, and to whom distances are not shown (R-76).
  ['Участки: кому выдать', 'node', ['scripts/check-whom-to-give.mjs']],
  ['Участки: выдача и приём', 'node', ['scripts/check-desk.mjs']],
  ['Участки: на группы', 'node', ['scripts/check-division.mjs']],
  ['Участки: куда идти', 'node', ['scripts/check-way.mjs']],
  ['Участки: жилые дома', 'node', ['scripts/check-homes.mjs']],
  ['Карта: кривые по масштабу', 'node', ['scripts/check-map-zoom.mjs']],
  ['Сбои: как пойман', 'node', ['scripts/check-crash-context.mjs']],
  ['Участки: черновик перекройки', 'node', ['scripts/check-recut.mjs']],
  ['Участки: линии разреза считаются как на сервере', 'node', ['scripts/check-recut-lines.mjs']],
  ['Вход: возврат на открытую страницу, только своего сайта', 'node', ['scripts/check-return-path.mjs']],
  ['Объявления: подстановки шаблонов', 'node', ['scripts/check-template-tokens.mjs']],
  ['Сбои: чужой код (консоль, расширения) в журнал не идёт', 'node', ['scripts/check-foreign-code.mjs']],
  ['Своя страница для неизвестного адреса', 'node', ['scripts/check-not-found.mjs']],
  ['Шаг назад с запасным экраном (без router.back)', 'node', ['scripts/check-no-router-back.mjs']],
  ['Обещание «не null» в обработчиках', 'node', ['scripts/check-nonnull-callbacks.mjs']],
  ['Участки: адреса «не посещать»', 'node', ['scripts/check-no-calls.mjs']],
  ['Главная: темп учёта часов', 'node', ['scripts/check-hours-pace.mjs']],
  ['Учёт часов: дни записи', 'node', ['scripts/check-hours-days.mjs']],
  ['Название задачи — в одном месте', 'node', ['scripts/check-task-title.mjs']],
  ['Дверь к форме события — по праву на вид', 'node', ['scripts/check-event-doors.mjs']],
  ['Учёт часов: очередь на телефоне', 'node', ['scripts/check-hours-queue.mjs']],
  ['Главная: «изменено»', 'node', ['scripts/check-home-changes.mjs']],
  ['Главная: дела по обязанностям одним списком', 'node', ['scripts/check-home-duties.mjs']],
  ['«Отменить» после удаления', 'node', ['scripts/check-undo.mjs']],
  ['Повестка совета — вне приложения', 'node', ['scripts/check-agenda-out.mjs']],
  // decode-uri-component 0.2.2 hangs on crafted links; it must stay unused
  // until the Expo 58 upgrade brings the fixed version (17.12.2026).
  ['Ссылки не разбирает decode-uri-component', 'node', ['scripts/check-link-parsing.mjs']],
  // The phone walk's rule for keys and unfilled slots on screen (19.12.2026).
  ['Ключи и подстановки на экране', 'node', ['scripts/check-screen-text-defects.mjs']],
  // Dates in the app's language, not the phone's (19.12.2026, German walk).
  // The territory servant's wishes (25.12.2026).
  ['Карта всех участков', 'node', ['scripts/check-territory-map.mjs']],
  ['Даты на языке приложения', 'node', ['scripts/check-dates-in-app-language.mjs']],
  ['Задачи для любого исполнителя (R-12)', 'node', ['scripts/check-task-recipients.mjs']],
  // The lines under the «Собрание» doors: which are amber, whose absences
  // (27 September).
  ['Строки «Собрания»', 'node', ['scripts/check-congregation-lines.mjs']],
  ['Отпечаток кода (как у сервера)', 'node', ['scripts/check-code-fingerprint.mjs']],
  // Where a tapped notification leads is written twice — the service worker
  // cannot import from lib/ — so the two copies are compared here.
  // Сколько длится каждый отрезок будней встречи. Лист программы берёт
  // отсюда часы, режим ведения — обратный отсчёт; сдвиг на минуту менял бы
  // и то и другое молча.
  ['Порядок ведения', 'node', ['scripts/check-run-order.mjs']],
  ['Составление программы', 'node', ['scripts/check-programme-editor.mjs']],
  ['Указания к встрече «Жизнь и служение»', 'node', ['scripts/check-meeting-guidelines.mjs']],
  ['Порядок выбора людей', 'node', ['scripts/check-picker-rank.mjs']],
  ['Проверка недели', 'node', ['scripts/check-week-check.mjs']],
  ['Файлы программы', 'node', ['scripts/check-programme-files.mjs']],
  ['Раскладка программы', 'node', ['scripts/check-programme-layout.mjs']],
  ['Учебные на месяц', 'node', ['scripts/check-student-month.mjs']],
  // The coordinator's ready messages, agreed word for word (25.10.2026).
  ['Готовые сообщения координатора речей', 'node', ['scripts/check-talk-messages.mjs']],
  // A screen nothing leads to (26.10.2026): `/schedule/[id]` lived on unseen.
  ['Экраны без входа', 'node', ['scripts/check-orphan-screens.mjs']],
  // The chairman's run as kept on the device: every shape it was ever written
  // in, and a programme that changes under a running meeting (15.10.2026).
  ['Запись хода встречи', 'node', ['scripts/check-conduct-record.mjs']],
  ['Ход встречи вживую', 'node', ['scripts/check-conduct-live.mjs']],
  ['Встреча начинается сама', 'node', ['scripts/check-conduct-auto.mjs']],
  ['Ведущий времени и запасной', 'node', ['scripts/check-timekeeper.mjs']],
  ['Заключительная молитва в выходной', 'node', ['scripts/check-closing-prayer.mjs']],
  // The chairman's screen at the lectern (18.10.2026): amber, the start, «Проверить экран».
  ['Экран председателя', 'node', ['scripts/check-conduct-stage.mjs']],
  // A map anyone reads (R-67, 23 November 2026): pair colours apart for every
  // kind of sight, dark names, numbers on the lines, no turning.
  ['Карта для всех', 'node', ['scripts/check-map-access.mjs']],
  // One stop at the end of a sentence, whatever value was put in (24 November 2026).
  ['Одна точка в конце', 'node', ['scripts/check-punctuation.mjs']],
  ['Назад туда, откуда пришли', 'node', ['scripts/check-nav-history.mjs']],
  ['Подробный итог встречи', 'node', ['scripts/check-conduct-report.mjs']],
  ['Перенос встречи для проповеди', 'node', ['scripts/check-field-moves.mjs']],
  ['Даты по-немецки и по-английски', 'node', ['scripts/check-date-patterns.mjs']],
  // A span of days is written by lib/date-range.ts; Russian words in the
  // code fail — they belong in locales (walk in German and English, 23 October 2026).
  ['Промежутки дат', 'node', ['scripts/check-date-spans.mjs']],
  ['Русские слова в коде', 'node', ['scripts/check-no-cyrillic-in-code.mjs']],
  ['Словарь терминов', 'node', ['scripts/check-glossary.mjs']],
  ['Маршруты уведомлений', 'node', ['scripts/check-notification-routes.mjs']],
  // A key built from the kind is invisible to the usage scan (raw key on the
  // save button of the general cleaning, 25 November 2026).
  ['Слова видов событий', 'node', ['scripts/check-event-kind-words.mjs']],
  // What a browser says its device is decides whether the server sends to it
  // at all: an iPad taken for a Mac stays silent while a phone is registered.
  ['Устройство подписки', 'node', ['scripts/check-web-device-kind.mjs']],
  // The lines under the «Служение» doors: whose report, whose meeting, and
  // what is amber for whom.
  ['Строки «Служения»', 'node', ['scripts/check-service-lines.mjs']],
  // «Открыть источник»: an address typed without https:// still opens, and
  // what is not an address is not offered as a link.
  ['Ссылка на источник', 'node', ['scripts/check-source-link.mjs']],
  ['Похожие имена докладчиков', 'node', ['scripts/check-similar-names.mjs']],
  // The workbook and the Watchtower are read in the browser since 12 June;
  // the 71 cases that guarded the server's unused copy now guard this one.
  ['Разбор программы', 'node', ['scripts/check-import-parsers.mjs']],
  // …and the half that had no test in either copy: reading a whole issue.
  // On samples with invented wording, built on the skeleton of the real pages.
  ['Чтение выпуска', 'node', ['scripts/check-import-documents.mjs']],
  // The script pasted into the live site's console to report facts: proved to
  // only read, and to let no name, phone, note or record id into its output.
  ['Факты без имён', 'node', ['scripts/check-live-facts.mjs']],
  // The role's name is a key built at run time, which no translation check
  // sees: a ministerial servant read «ministerial_servant» in his profile.
  ['Названия ролей', 'node', ['scripts/check-role-names.mjs']],
  // Every screen has a decision about who it is for, and every stack asks
  // (6 October: typed as an address, the administrator's screens opened for
  // anybody signed in).
  ['Кому открыт экран', 'node', ['scripts/check-screen-access.mjs']],
  ['Поля над клавиатурой', 'node', ['scripts/check-keyboard.mjs']],
  ['Двери спрашивают экран', 'node', ['scripts/check-doors.mjs']],
  ['Телефон без сервисов Google', 'node', ['scripts/check-push-no-google.mjs']],
  // The code the app draws for a camera is compared, module by module, with
  // an implementation that shares no line with ours.
  ['QR-код', 'node', ['scripts/check-qr.mjs']],
  // Who the list of accounts points at as stuck at the door — case by case.
  ['Кому нужна помощь', 'node', ['scripts/check-access-help.mjs']],
  ['Числа экрана «Пользователи»', 'node', ['scripts/check-users-screen.mjs']],
  ['Состояние для чтения с экрана в вебе', 'node', ['scripts/check-aria-state.mjs']],
  ['Отмена стёртого хода встречи', 'node', ['scripts/check-conduct-undo.mjs']],
  ['Листы на весь экран прокручиваются', 'node', ['scripts/check-sheet-scroll.mjs']],
  // When the bell is lit, and which day a message stands under.
  ['Мои уведомления', 'node', ['scripts/check-inbox.mjs']],
  // A session ends when the server says so — not when it cannot be reached.
  ['Сеанс и связь', 'node', ['scripts/check-session-verdict.mjs']],
  // What a phone keeps for a hall with no signal — and what it never keeps.
  ['Сохранённое на устройстве', 'node', ['scripts/check-offline-keep.mjs']],
  // What the service worker keeps of the app itself, and what it never touches.
  ['Приложение без сети', 'node', ['scripts/check-offline-shell.mjs']],
  // The chairman's screen stays on while the meeting runs — in the app too.
  ['Экран не гаснет', 'node', ['scripts/check-keep-awake.mjs']],
  // «Did not load» is never drawn as «nothing there».
  ['Не удалось — не «пусто»', 'node', ['scripts/check-screen-failure.mjs']],
  // A failed request is said in words; contents screens say when lines are missing.
  ['Ошибка — словами', 'node', ['scripts/check-error-text.mjs']],
  ['Отказы сервера словами', 'node', ['scripts/check-server-refusals.mjs']],
  // Which meetings a week holds: the app and the server give one answer
  // (1 December 2026; three disagreements were found on 25 August).
  ['Правила недели = сервер', 'node', ['scripts/check-week-rules-parity.mjs']],
  ['Специальная встреча: часы строк', 'node', ['scripts/check-special-meeting.mjs']],
  ['Вход по коду', 'node', ['scripts/check-sign-in-code.mjs']],
  // «Другое» whose title names a kind is offered that kind (1 December 2026).
  ['Подсказка вида события', 'node', ['scripts/check-event-kind-hint.mjs']],
  // A speaker's repertoire by number and title; ours kept by the coordinator (1 December 2026).
  ['Репертуар докладчика', 'node', ['scripts/check-talk-repertoire.mjs']],
  ['Выбор ответственного', 'node', ['scripts/check-responsibility-picker.mjs']],
  ['Подсобные пионеры', 'node', ['scripts/check-aux-pioneers.mjs']],
  ['Координатор речей на широком экране', 'node', ['scripts/check-talk-coordinator-wide.mjs']],
  ['Широкий экран: школа, задачи, объявления, профиль', 'node', ['scripts/check-wide-four.mjs']],
  // German speaks with «Sie»: no «du» slips back in.
  ['Немецкий на «Sie»', 'node', ['scripts/check-german-sie.mjs']],
  // One typeface: no weight beside a Manrope face (Android drew Roboto), and
  // every Text names its face (14 October 2026).
  ['Шрифт', 'node', ['scripts/check-fonts.mjs']],
  // The field-service sheet and the theme's length (variant A, 14 October 2026).
  ['Лист встреч для проповеди', 'node', ['scripts/check-field-sheet.mjs']],
  // A phone on its side: no screen under the system buttons.
  ['Телефон на боку', 'node', ['scripts/check-side-insets.mjs']],
  // One rule for who may open «Составление программы» — asked by the doors
  // and by the screen (6 October: the address opened it for a publisher).
  ['Дверь «Составления программы»', 'node', ['scripts/check-programme-editor-door.mjs']],
  // A folder nobody names in the tab layout becomes a tab. Silently.
  ['Вкладки', 'node', ['scripts/check-tabs.mjs']],
];

let failed = null;

for (const [name, cmd, args] of STEPS) {
  process.stdout.write(`\n── ${name} ───────────────────────────\n`);
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    // npm and npx are .cmd shims on Windows; without a shell they are not
    // found at all, and the gate would report a failure that is not one.
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) {
    failed = name;
    break;
  }
}

if (failed) {
  console.error(`\n✗ ВОРОТА ЗАКРЫТЫ: ${failed}\n`);
  process.exit(1);
}

console.log('\n✓ Ворота пройдены — можно коммитить\n');
