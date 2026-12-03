import { useEffect, useState } from 'react';
import { Text, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Dialog } from './Dialog';

/**
 * One confirmation dialog for the whole app, called imperatively.
 *
 * Every delete in the app used to branch by hand: window.confirm on the web,
 * Alert.alert on the phone. Alert renders the app's own styling; window.confirm
 * renders the browser's grey box, so the web quietly wore a different, blunter
 * dialog than the one the screens were designed around. This replaces both with
 * the app's Dialog on either platform, reached through a promise so a caller
 * stays a single line:
 *
 *     if (await confirm({ title, body, confirmLabel, danger: true })) doIt();
 *
 * The host lives once at the root. A module-level setter lets confirm() outside
 * React hand it the request; the returned promise resolves true on confirm and
 * false on cancel or dismissal.
 */

export interface ConfirmRequest {
  title: string;
  body?: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  /** A notice with one button, not a question: no «Отмена» beside it. */
  info?: boolean;
  /**
   * Run inside the tap on the confirm button itself, before anything waits.
   * Opening a window must happen there, or the browser blocks it.
   */
  onConfirmTap?: () => void;
  /** A third answer beside the two: «Не сохранять» (see choose()). */
  extraLabel?: string;
}

type Answer = boolean | 'extra';
type Pending = ConfirmRequest & { resolve: (answer: Answer) => void };

let handProvider: ((req: Pending) => void) | null = null;

export function confirm(req: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => {
    if (!handProvider) {
      // No host mounted — fail closed rather than silently proceed. A missing
      // host must never read as "yes" to a delete.
      resolve(false);
      return;
    }
    handProvider({ ...req, extraLabel: undefined, resolve: (a) => resolve(a === true) });
  });
}

/**
 * A question with three answers (3 December 2026): «Сохранить» (confirm),
 * the extra one — «Не сохранять» — and «Остаться» (cancel). Dismissing the
 * dialog is «Остаться»: leaving without a word must never throw work away.
 */
export function choose(
  req: ConfirmRequest & { extraLabel: string },
): Promise<'confirm' | 'extra' | 'cancel'> {
  return new Promise((resolve) => {
    if (!handProvider) {
      resolve('cancel');
      return;
    }
    handProvider({
      ...req,
      resolve: (a) => resolve(a === true ? 'confirm' : a === 'extra' ? 'extra' : 'cancel'),
    });
  });
}

export function ConfirmHost() {
  const { t } = useTranslation();
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    handProvider = (req) => setPending(req);
    return () => {
      handProvider = null;
    };
  }, []);

  const close = (answer: Answer) => {
    if (pending) pending.resolve(answer);
    setPending(null);
  };

  // Mounted ONLY while a question is pending, and that is load-bearing on the
  // web: react-native-web's Modal appends its own container to the end of the
  // document when the COMPONENT mounts, not when it becomes visible, and those
  // containers are position:fixed with no z-index — so whichever mounted last
  // paints on top. A host mounted at app start therefore sat UNDER every sheet
  // opened afterwards, and a delete confirmed from inside an editor opened
  // behind it, invisible: the button appeared to do nothing. Mounting on demand
  // puts the question last in the document, and so above whatever asked it.
  if (!pending) return null;

  return (
    <Dialog
      visible
      title={pending.title}
      icon={
        pending.danger ? 'warning' : pending.info ? 'information-circle' : 'help-circle'
      }
      iconTint={pending.danger ? '#dc2626' : '#0ea5e9'}
      iconBg={pending.danger ? '#fee2e2' : '#e0f2fe'}
      confirmLabel={pending.confirmLabel}
      confirmDanger={pending.danger}
      onConfirm={() => {
        pending.onConfirmTap?.();
        close(true);
      }}
      cancelLabel={pending.info ? undefined : (pending.cancelLabel ?? t('common.cancel'))}
      onCancel={() => close(false)}
      extraLabel={pending.extraLabel}
      onExtra={pending.extraLabel ? () => close('extra') : undefined}
    >
      {pending.body ? <Text style={styles.body}>{pending.body}</Text> : null}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  body: { fontFamily: 'Manrope_400Regular', fontSize: 14.5, color: '#334155', lineHeight: 21 },
});
