// The open modal dialogs, bottom to top, and the one keyboard handler they share.
//
// Every modal registers here while it is showing (useModalDialog does it). Only
// the TOP dialog answers keys:
//  - Escape runs its onEscape, so stacked dialogs close one at a time, top first.
//    A control inside it that wants Escape for itself (an inline editor, an open
//    category picker) calls preventDefault() and the dialog leaves that press alone.
//  - Tab and Shift+Tab cycle inside it, so focus can't wander onto the page behind,
//    where a control may swallow the next Escape before it gets here.
// One listener for the whole stack, rather than one per dialog, means a press is
// handled once: two per-dialog listeners could each see themselves as "top" when
// React re-renders between them and close two dialogs with one key.
//
// DOM-light on purpose (only contains/focus/querySelectorAll on what's passed in),
// so it's unit-tested without a browser.

export interface ModalEntry {
  /** The element with role="dialog". */
  el: () => HTMLElement | null;
  /** What Escape does right now; null while it shouldn't (e.g. mid-request). */
  onEscape: () => (() => void) | null | undefined;
}

export interface KeyLike {
  key: string;
  shiftKey?: boolean;
  defaultPrevented: boolean;
  preventDefault: () => void;
}

// What Tab can land on inside a dialog.
export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
// Pop-ups a dialog owns but portals outside itself (the category picker). Focus in
// one of these is still "in" the dialog, so Tab is left to the browser there.
export const FLOATING_LAYER = '[data-cat-popover]';

const stack: ModalEntry[] = [];
const keyListener = (e: Event) => onModalKeyDown(e as KeyboardEvent);
let savedOverflow: string | null = null;

export function topModal(): ModalEntry | null {
  return stack.length ? stack[stack.length - 1] : null;
}
export function openModalCount() { return stack.length; }

/** Register an open dialog. Returns the function that unregisters it. */
export function pushModal(entry: ModalEntry): () => void {
  if (stack.length === 0) {
    lockScroll();
    globalThis.document?.addEventListener('keydown', keyListener);
  }
  stack.push(entry);
  return () => {
    const i = stack.indexOf(entry);
    if (i === -1) return;
    stack.splice(i, 1);
    if (stack.length === 0) {
      globalThis.document?.removeEventListener('keydown', keyListener);
      unlockScroll();
    }
  };
}

// The page behind doesn't scroll while any dialog is up (wheel and touch reach only
// the overlay). Held for the whole stack, so closing the top of two doesn't release it.
function lockScroll() {
  const body = globalThis.document?.body;
  if (!body) return;
  savedOverflow = body.style.overflow;
  body.style.overflow = 'hidden';
}
function unlockScroll() {
  const body = globalThis.document?.body;
  if (body && savedOverflow !== null) body.style.overflow = savedOverflow;
  savedOverflow = null;
}

function activeElement(): Element | null {
  return globalThis.document?.activeElement ?? null;
}

export function onModalKeyDown(e: KeyLike) {
  const top = topModal();
  if (!top) return;
  if (e.key === 'Escape') {
    if (e.defaultPrevented) return; // an inner editor or pop-up took this one
    const run = top.onEscape();
    if (!run) return;
    e.preventDefault(); // handled: nothing else should act on it too
    run();
    return;
  }
  if (e.key === 'Tab') trapTab(top, e);
}

function trapTab(top: ModalEntry, e: KeyLike) {
  const el = top.el();
  if (!el) return;
  const active = activeElement();
  if (active && active !== el && !el.contains(active) && active.closest?.(FLOATING_LAYER)) return;
  const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
    .filter(f => f.offsetParent !== null || f === active);
  if (items.length === 0) { e.preventDefault(); el.focus(); return; }
  const first = items[0], last = items[items.length - 1];
  if (!active || !el.contains(active) || active === el) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (e.shiftKey && active === first) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault(); first.focus();
  }
}

// Backdrop clicks. The overlay closes the dialog only when the press both started
// and ended on the overlay itself: dragging out of a text field to select its text
// ends with a click on the overlay, and that mustn't close anything. A dialog that
// holds typed input marks it with data-unsaved, and the backdrop then leaves it open
// (Escape, the ✕ and the dialog's own buttons still close it).
export const UNSAVED_ATTR = 'data-unsaved';

interface PointerLike { target: unknown; currentTarget: unknown }
const pressedOnBackdrop = new WeakSet<object>();

export function backdropProps(onClose: (() => void) | null | undefined) {
  return {
    onMouseDown: (e: PointerLike) => {
      const t = e.currentTarget as object;
      if (e.target === e.currentTarget) pressedOnBackdrop.add(t); else pressedOnBackdrop.delete(t);
    },
    onClick: (e: PointerLike) => {
      const t = e.currentTarget as HTMLElement;
      const started = pressedOnBackdrop.has(t);
      pressedOnBackdrop.delete(t);
      if (e.target !== e.currentTarget || !started || !onClose) return;
      if (t.querySelector?.(`[${UNSAVED_ATTR}]`)) return;
      onClose();
    },
  };
}

/** For tests: forget every registered dialog. */
export function resetModalStack() {
  while (stack.length) stack.pop();
  globalThis.document?.removeEventListener('keydown', keyListener);
  unlockScroll();
}
