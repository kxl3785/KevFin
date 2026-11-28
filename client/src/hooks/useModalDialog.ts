import { useEffect, useRef } from 'react';
import { pushModal } from '../lib/modalStack.ts';

/**
 * Modal behaviour shared by every overlay dialog in the app. Attach the returned
 * ref to the element with role="dialog" (give it tabIndex={-1}) and pass whether
 * it's showing, plus what Escape does (usually close; null while it shouldn't,
 * e.g. mid-request). While open:
 *  - focus moves into the dialog, so a screen reader announces it and Tab starts
 *    inside it instead of on the page behind (a field that autofocused keeps it);
 *  - Tab and Shift+Tab cycle within the dialog;
 *  - Escape runs onEscape, for the topmost dialog only, so stacked dialogs close
 *    one at a time; an inner editor that calls preventDefault() keeps its Escape;
 *  - the page behind doesn't scroll;
 * and on close, focus returns to whatever opened it. The keys and the stacking
 * live in lib/modalStack.ts.
 */
export function useModalDialog<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
  onEscape?: (() => void) | null,
) {
  const ref = useRef<T>(null);
  // Read when the key is pressed, so the handler is never stale.
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  // The opener is noted while rendering the open state, before the dialog's own
  // autoFocus field (applied at commit) has taken focus away from it.
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current && typeof HTMLElement !== 'undefined') {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  wasOpen.current = open;

  useEffect(() => {
    if (!open) return;
    const el = ref.current;
    if (!el) return;
    // The control that opened it may have gone (a dialog that stepped aside for
    // this one); then whatever holds focus now is the best place to come back to.
    let back = opener.current;
    if (!back || !back.isConnected) {
      back = document.activeElement instanceof HTMLElement && !el.contains(document.activeElement) ? document.activeElement : null;
    }
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const unregister = pushModal({ el: () => ref.current, onEscape: () => escapeRef.current });

    return () => {
      unregister();
      // Only hand focus back if it's still inside the (now closing) dialog or
      // lost to <body>; never steal it from something the user moved to.
      const now = document.activeElement;
      if (back && back.isConnected && (!now || now === document.body || el.contains(now))) {
        back.focus({ preventScroll: true });
      }
    };
  }, [open]);

  return ref;
}
