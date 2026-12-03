import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SIDE_NAV_FROM } from '../lib/screen-width';
import { choose } from './ConfirmHost';

/**
 * «Список и выбранное рядом» — one layout for every section that is a list
 * of things, each opened to be read or changed (3 December 2026).
 *
 * Until now three screens did it three ways: service groups kept the choice
 * in memory only, the duties split at 900 and 1200, the events at 900. This
 * is the one way, and the rules come with it:
 *
 * - Two panes from SIDE_NAV_FROM (1024), where the menu moves to the side —
 *   the same line the rest of the app already uses. Narrower, the screen
 *   keeps its phone shape: the list, and the item over it.
 * - The choice lives in the address (`?task=…`): a reload and a link keep it.
 *   Choosing replaces the address rather than adding to the history, so the
 *   browser's «назад» leaves the page instead of stepping through items.
 * - The item may hold unsaved work. Choosing another, closing the sheet or
 *   leaving the screen asks «Сохранить изменения?» with
 *   three answers; dismissing the question keeps the work, «Не сохранять»
 *   throws it away even when the item stays on screen. Keep ONE draft for
 *   the phone's sheet and the wide pane, so crossing 1024 loses nothing.
 */
export function useSplit(): boolean {
  return useWindowDimensions().width >= SIDE_NAV_FROM;
}

/** The chosen item, kept in the address under `name`. */
export function useChosen(name: string): [string | null, (id: string | null) => void] {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const raw = params[name];
  const value = typeof raw === 'string' && raw.length > 0 ? raw : null;
  const set = useCallback(
    (id: string | null) => {
      router.setParams({ [name]: id ?? undefined } as never);
    },
    [name],
  );
  return [value, set];
}

interface Unsaved {
  dirty: boolean;
  /** Saves; true when saved, false when the save was refused. */
  save: () => Promise<boolean>;
  /**
   * Throws the changes away. «Не сохранять» must mean it even when the item
   * stays on screen — a tab changed, the screen left but kept in memory
   * (review, 3 December 2026).
   */
  discard: () => void;
}

const UnsavedCtx = createContext<{
  current: { current: Unsaved | null };
} | null>(null);

/**
 * The detail pane says whether it holds unsaved work, and how to save it.
 * Cleared when the pane goes away.
 */
export function useUnsaved(
  dirty: boolean,
  save: () => Promise<boolean>,
  discard: () => void,
): void {
  const ctx = useContext(UnsavedCtx);
  useEffect(() => {
    if (!ctx) return;
    ctx.current.current = { dirty, save, discard };
    return () => {
      if (ctx.current.current?.save === save) ctx.current.current = null;
    };
  }, [ctx, dirty, save, discard]);

  // Closing the browser tab or reloading with unsaved words: the browser's
  // own question, the only one it allows there.
  useEffect(() => {
    if (Platform.OS !== 'web' || !dirty || typeof window === 'undefined') return;
    const stop = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [dirty]);
}

/**
 * Runs `go` — after asking, when the pane holds unsaved work.
 * «Сохранить» saves first and goes only if the save went through.
 */
export function useLeave(): (go: () => void) => Promise<void> {
  const ctx = useContext(UnsavedCtx);
  const { t } = useTranslation();
  return useCallback(
    async (go: () => void) => {
      const now = ctx?.current.current;
      if (!now?.dirty) {
        go();
        return;
      }
      const answer = await choose({
        title: t('unsaved.title'),
        body: t('unsaved.body'),
        confirmLabel: t('common.save'),
        extraLabel: t('unsaved.discard'),
        cancelLabel: t('unsaved.stay'),
      });
      if (answer === 'extra') {
        now.discard();
        go();
      }
      else if (answer === 'confirm' && (await now.save())) go();
    },
    [ctx, t],
  );
}

/** Holds the question for a list and its pane, on a phone as on a wide screen. */
export function UnsavedScope({ children }: { children: ReactNode }) {
  const ref = useRef<Unsaved | null>(null);
  const value = useMemo(() => ({ current: ref }), []);
  return <UnsavedCtx.Provider value={value}>{children}</UnsavedCtx.Provider>;
}

/**
 * The two panes. The list keeps a readable width — 340 at the narrowest
 * wide layout, 380 from 1280 — and the chosen item takes the rest.
 */
export function ListDetail({ list, detail }: { list: ReactNode; detail: ReactNode }) {
  const width = useWindowDimensions().width;
  return (
    <View style={styles.row}>
      <View style={[styles.list, { width: width >= 1280 ? 380 : 340 }]}>{list}</View>
      <View style={styles.detail}>{detail}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', gap: 12, backgroundColor: '#f1f5f9' },
  list: { flexGrow: 0, flexShrink: 0 },
  detail: { flex: 1, minWidth: 0 },
});
