import { useQuery } from '@tanstack/react-query';
import type { Assignment } from './api';

/**
 * The week's programme as «Составление программы» has it already — never
 * asked for from here: one line of it needs its neighbour (the closing prayer
 * reads the speaker off the talk's line, R-87), and follows every change.
 */
export function useWeekRows(week: string, wanted = true): Assignment[] | null {
  const { data } = useQuery<{ data: Assignment[] }>({ queryKey: ['assignments', week], enabled: false });
  return wanted ? (data?.data.filter((r) => r.weekStartDate === week && r.eventType === 'weekend') ?? null) : null;
}
