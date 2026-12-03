import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Ionicons } from '@expo/vector-icons';
import { UndoBar } from '../components/UndoBar';
import { reportError } from './error-bus';
import { requestErrorText } from './error-text';

/**
 * «Удалено. Отменить» for the WHOLE app (30 November 2026, undo R-02).
 *
 * The strip lived inside each screen, so a deletion that closed its screen —
 * an absence, an event, a group, a publisher — had nowhere to show it: the
 * screen that would have held the strip was gone by the time it could. One
 * strip above the tabs outlives the screen that offered it. A new offer
 * replaces the one before; the strip still counts its ten seconds down.
 *
 * Undoing goes through the server's own restore, with the same rights as the
 * deletion and its own line in the journal — never by writing the old row
 * back from the screen. A leaf nothing else points at and nobody else wrote
 * into (a figure, a duty given, one's own application) is instead made again
 * through its own ordinary way in (undo R-11, stage 3): the same rights, the
 * same checks, its own line in the journal.
 */
export interface UndoOffer {
  /** What happened, in a few words: «Отсутствие удалено». */
  message: string;
  /** Put it back. Throws on refusal; the strip says why. */
  undo: () => Promise<unknown>;
  icon?: keyof typeof Ionicons.glyphMap;
}

const UndoContext = createContext<(offer: UndoOffer) => void>(() => undefined);

export function UndoProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [offer, setOffer] = useState<(UndoOffer & { key: number }) | null>(null);
  const give = useCallback((o: UndoOffer) => setOffer({ ...o, key: Date.now() }), []);
  const value = useMemo(() => give, [give]);
  return (
    <UndoContext.Provider value={value}>
      {children}
      <UndoBar
        key={offer?.key ?? 0}
        visible={!!offer}
        message={offer?.message ?? ''}
        icon={offer?.icon}
        onUndo={async () => {
          if (!offer) return;
          try {
            await offer.undo();
          } catch (e) {
            reportError(requestErrorText(e, (k, o) => t(k, o)) ?? t('undo.failed'));
          }
          setOffer(null);
        }}
        onDismiss={() => setOffer(null)}
      />
    </UndoContext.Provider>
  );
}

/** Offer «Отменить» for something just deleted. */
export function useUndo(): (offer: UndoOffer) => void {
  return useContext(UndoContext);
}
