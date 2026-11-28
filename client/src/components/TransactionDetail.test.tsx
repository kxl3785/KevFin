import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { txnEscape } from './TransactionDetail.tsx';
import { pushModal, onModalKeyDown, resetModalStack } from '../lib/modalStack.ts';

// The transaction detail popup's Escape, through the same modal stack the
// mounted component registers with (no DOM in this test setup, so the popup's
// state is a pair of plain variables and the dialog element a stand-in).

const escape = () => {
  let prevented = false;
  const e = { key: 'Escape', get defaultPrevented() { return prevented; }, preventDefault: () => { prevented = true; } };
  onModalKeyDown(e);
  return e;
};

// A detail popup as TransactionDetailProvider runs it: open while `txn` is set,
// with an amount draft while the amount is being edited.
function detail() {
  const s = { open: true, amtDraft: null as string | null };
  const close = vi.fn(() => { s.open = false; unregister(); });
  const unregister = pushModal({
    el: () => null,
    onEscape: () => txnEscape(s.amtDraft, () => { s.amtDraft = null; }, close),
  });
  return { s, close };
}

beforeEach(() => { (globalThis as { document?: unknown }).document = Object.assign(new EventTarget(), { body: { style: { overflow: '' } }, activeElement: null }); });
afterEach(() => { resetModalStack(); delete (globalThis as { document?: unknown }).document; });

describe('TransactionDetail Escape', () => {
  it('closes the popup', () => {
    const { s, close } = detail();
    escape();
    expect(close).toHaveBeenCalledOnce();
    expect(s.open).toBe(false);
  });

  it('cancels an open amount edit first, then closes on the next press', () => {
    const { s, close } = detail();
    s.amtDraft = '12.50';
    escape();
    expect(s.amtDraft).toBeNull();
    expect(close).not.toHaveBeenCalled();
    escape();
    expect(close).toHaveBeenCalledOnce();
  });

  it('leaves a press the amount field already handled (it cancels the edit itself)', () => {
    const { s, close } = detail();
    s.amtDraft = '12.50';
    let prevented = true;
    onModalKeyDown({ key: 'Escape', get defaultPrevented() { return prevented; }, preventDefault: () => { prevented = true; } });
    expect(s.amtDraft).toBe('12.50'); // untouched here; the field's own handler did it
    expect(close).not.toHaveBeenCalled();
  });

  it('over Quick review, closes only the detail', () => {
    const wizardClose = vi.fn();
    pushModal({ el: () => null, onEscape: () => wizardClose });
    const { close } = detail();
    escape();
    expect(close).toHaveBeenCalledOnce();
    expect(wizardClose).not.toHaveBeenCalled();
    escape();
    expect(wizardClose).toHaveBeenCalledOnce();
  });
});
