import dayjs from 'dayjs';
import './dayjs-locales';
import { quarterLabel } from './task-areas';

/**
 * What a task is called — ONE place for every screen (29 November 2026).
 *
 * The tasks the app raises itself carry no title of their own: the stored
 * title is only the KIND, and the reader's own app writes the words in his
 * language. The tasks screen did that; «Мои задачи» did it without the
 * period; Home did not at all and showed the kind raw («pioneer_meeting ·
 * просрочено…»). Each now asks here.
 */
export function taskTitle(
  task: { title?: string | null; kind?: string | null; kindPeriod?: string | null },
  t: (key: string, opts?: Record<string, unknown>) => string,
  language: string,
): string {
  if (!task.kind) return task.title ?? '';
  const name = t(`tasks.calendar.${task.kind}`, { defaultValue: task.title ?? '' });
  // «Проверить месяц» names its month: the period is «2026-11».
  if (task.kind === 'field_service_month' && task.kindPeriod) {
    const m = dayjs(`${task.kindPeriod}-01`).locale(language).format('MMMM YYYY');
    return `${name} · ${m}`;
  }
  // Before a convention or a Memorial: the period is its date.
  if (
    (task.kind === 'assembly_screens' ||
      task.kind === 'campaign_part' ||
      task.kind === 'memorial_details' ||
      task.kind === 'memorial_campaign') &&
    task.kindPeriod
  ) {
    return `${name} · ${dayjs(task.kindPeriod).locale(language).format('D MMMM')}`;
  }
  // Two audits can stand open at once, and «Проверка счетов» twice over says
  // nothing about which quarter is which. The period is part of the name.
  const quarter = quarterLabel(task.kindPeriod ?? null, t as never);
  return quarter ? `${name} · ${quarter}` : name;
}
