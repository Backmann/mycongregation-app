/**
 * State a screen reader can hear on the web too.
 *
 * react-native-web 0.21 reads only the `aria-*` props: `accessibilityState`
 * reaches the browser for `disabled` alone, so a ticked box, a chosen chip or
 * an open section said nothing to a screen reader (found 2 December 2026).
 * Every `accessibilityState` with checked / selected / expanded therefore
 * carries its `aria-*` twin; `scripts/check-aria-state.mjs` keeps it so.
 *
 * `aria-pressed` — the state of a toggle button — is read by
 * react-native-web but missing from React Native's own types, hence this
 * helper; native platforms keep using `accessibilityState.selected`.
 */
export function ariaPressed(on: boolean | undefined): object {
  return { "aria-pressed": !!on };
}
