import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cartWeeksApi } from './api';
import { formatDateISO } from './dates';
import { useMayOpen } from './useMayOpen';

/**
 * Where the stand's section begins, and open sign-up (28 December 2026).
 *
 * The section used to open on this week and say «not open yet» while sign-up
 * for the next one was open; whoever did not come by the notification saw no
 * sign-up at all. An older server does not know the question: then there is
 * no answer, and the section opens on this week as before.
 */
export function useCartNearest() {
  return useQuery({
    queryKey: ['cart-nearest'],
    queryFn: () => cartWeeksApi.nearest(),
    retry: false,
    staleTime: 60 * 1000,
    refetchOnMount: 'always',
  });
}

const KEY = 'cart-signup-hidden';

/**
 * The line on Home: sign-up is open and he has not marked a time. Gone once
 * he has, once its last day is over, or once he hides it — for that week
 * only, on this device: not everybody stands every week, and a line that
 * cannot be put away would stay on Home the whole year.
 */
export function useCartSignupLine(): {
  weekStartDate: string;
  signupUntil: string | null;
  hide: () => void;
} | null {
  const mayOpen = useMayOpen();
  const client = useQueryClient();
  const q = useCartNearest();
  const [hidden, setHidden] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(KEY)
      .then((v) => alive && setHidden(v))
      .catch(() => alive && setHidden(null));
    return () => {
      alive = false;
    };
  }, []);
  const s = q.data?.signup ?? null;
  const week = s?.weekStartDate ?? null;
  const hide = useCallback(() => {
    if (!week) return;
    setHidden(week);
    AsyncStorage.setItem(KEY, week).catch(() => {});
    void client.invalidateQueries({ queryKey: ['cart-nearest'] });
  }, [week, client]);
  if (!s || s.asked || hidden === undefined || hidden === s.weekStartDate) return null;
  if (s.signupUntil && s.signupUntil < formatDateISO(new Date())) return null;
  if (!mayOpen('/cart/witnessing')) return null;
  return { weekStartDate: s.weekStartDate, signupUntil: s.signupUntil, hide };
}
