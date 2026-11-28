import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  pushModal, topModal, openModalCount, onModalKeyDown, backdropProps, resetModalStack, UNSAVED_ATTR,
} from './modalStack.ts';

// No DOM in this test setup: dialogs, their controls and the document are small
// fakes with just what the stack touches (contains, focus, querySelectorAll,
// closest, offsetParent, body.style, activeElement, add/removeEventListener).

interface FakeEl {
  name: string;
  children: FakeEl[];
  parent: FakeEl | null;
  offsetParent: object | null;
  attrs: Record<string, string>;
  contains(o: unknown): boolean;
  focus(): void;
  querySelectorAll(sel: string): FakeEl[];
  querySelector(sel: string): FakeEl | null;
  closest(sel: string): FakeEl | null;
}

let doc: EventTarget & { activeElement: FakeEl | null; body: { style: { overflow: string } } };

function el(name: string, children: FakeEl[] = [], attrs: Record<string, string> = {}): FakeEl {
  const self: FakeEl = {
    name, children, parent: null, offsetParent: {}, attrs,
    contains(o) { return o === self || self.children.some(c => c.contains(o)); },
    focus() { doc.activeElement = self; },
    // Every descendant counts as focusable except the dialog shells themselves.
    querySelectorAll(sel) {
      const out: FakeEl[] = [];
      const walk = (n: FakeEl) => n.children.forEach(c => {
        if (sel.startsWith('[data-') ? sel.slice(1, -1) in c.attrs : !c.name.startsWith('dialog')) out.push(c);
        walk(c);
      });
      walk(self);
      return out;
    },
    querySelector(sel) { return self.querySelectorAll(sel)[0] ?? null; },
    closest(sel) {
      for (let n: FakeEl | null = self; n; n = n.parent) if (sel === '[data-cat-popover]' && 'data-cat-popover' in n.attrs) return n;
      return null;
    },
  };
  children.forEach(c => { c.parent = self; });
  return self;
}

function key(k: string, opts: { shiftKey?: boolean; prevented?: boolean } = {}) {
  let prevented = !!opts.prevented;
  return {
    key: k, shiftKey: !!opts.shiftKey,
    get defaultPrevented() { return prevented; },
    preventDefault: () => { prevented = true; },
  };
}

// A dialog with three buttons, registered the way useModalDialog registers one.
function dialog(name: string, onEscape: (() => void) | null = vi.fn()) {
  const a = el(`${name}-a`), b = el(`${name}-b`), c = el(`${name}-c`);
  const shell = el(`dialog-${name}`, [a, b, c]);
  const entry = { el: () => shell, onEscape: () => onEscape };
  const close = pushModal(entry);
  return { shell, a, b, c, onEscape, close, entry };
}

beforeEach(() => {
  doc = Object.assign(new EventTarget(), { activeElement: null, body: { style: { overflow: 'auto' } } });
  (globalThis as { document?: unknown }).document = doc;
});
afterEach(() => {
  resetModalStack();
  delete (globalThis as { document?: unknown }).document;
});

describe('modal stack: Escape', () => {
  it('closes the top dialog only, so stacked dialogs close one at a time', () => {
    const below = dialog('review');
    const top = dialog('detail');
    const e = key('Escape');
    onModalKeyDown(e);
    expect(top.onEscape).toHaveBeenCalledOnce();
    expect(below.onEscape).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(true); // nobody else acts on the same press
    top.close();
    onModalKeyDown(key('Escape'));
    expect(below.onEscape).toHaveBeenCalledOnce();
    expect(top.onEscape).toHaveBeenCalledOnce();
  });

  it('leaves a press an inner editor or pop-up already took', () => {
    const d = dialog('detail');
    onModalKeyDown(key('Escape', { prevented: true }));
    expect(d.onEscape).not.toHaveBeenCalled();
  });

  it('does nothing while the top dialog has no Escape (mid-request), and never falls through', () => {
    const below = dialog('review');
    dialog('rules', null);
    const e = key('Escape');
    onModalKeyDown(e);
    expect(below.onEscape).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });

  it('answers keydown on the document only while a dialog is open', () => {
    const d = dialog('detail');
    const fire = () => {
      const ev = new Event('keydown', { cancelable: true });
      Object.defineProperty(ev, 'key', { value: 'Escape' });
      doc.dispatchEvent(ev);
      return ev;
    };
    expect(fire().defaultPrevented).toBe(true);
    expect(d.onEscape).toHaveBeenCalledOnce();
    d.close();
    expect(openModalCount()).toBe(0);
    expect(fire().defaultPrevented).toBe(false);
    expect(d.onEscape).toHaveBeenCalledOnce();
  });

  it('unregistering a dialog that is not on top keeps the order of the rest', () => {
    const a = dialog('a'), b = dialog('b'), c = dialog('c');
    b.close();
    expect(topModal()).toBe(c.entry);
    c.close();
    expect(topModal()).toBe(a.entry);
  });
});

describe('modal stack: Tab stays inside the top dialog', () => {
  it('wraps from the last control to the first, and back with Shift', () => {
    const d = dialog('detail');
    d.c.focus();
    const e = key('Tab');
    onModalKeyDown(e);
    expect(doc.activeElement).toBe(d.a);
    expect(e.defaultPrevented).toBe(true);
    onModalKeyDown(key('Tab', { shiftKey: true }));
    expect(doc.activeElement).toBe(d.c);
  });

  it('lets Tab move normally between controls inside', () => {
    const d = dialog('detail');
    d.a.focus();
    const e = key('Tab');
    onModalKeyDown(e);
    expect(e.defaultPrevented).toBe(false); // the browser moves to b
  });

  it('pulls focus back in from the page behind (where a control could swallow Escape)', () => {
    const d = dialog('detail');
    doc.activeElement = el('page-select');
    onModalKeyDown(key('Tab'));
    expect(doc.activeElement).toBe(d.a);
    doc.activeElement = d.shell; // the dialog itself, just opened
    onModalKeyDown(key('Tab', { shiftKey: true }));
    expect(doc.activeElement).toBe(d.c);
  });

  it('only the top dialog traps', () => {
    const below = dialog('review');
    const top = dialog('detail');
    below.c.focus();
    onModalKeyDown(key('Tab'));
    expect(doc.activeElement).toBe(top.a);
  });

  it('leaves Tab alone inside a pop-up the dialog portals out (the category picker)', () => {
    dialog('review');
    const input = el('picker-input');
    el('picker', [input], { 'data-cat-popover': '' });
    input.focus();
    const e = key('Tab');
    onModalKeyDown(e);
    expect(doc.activeElement).toBe(input);
    expect(e.defaultPrevented).toBe(false);
  });
});

describe('modal stack: page scroll', () => {
  it('holds the page still while any dialog is open and restores it after the last', () => {
    const a = dialog('a');
    expect(doc.body.style.overflow).toBe('hidden');
    const b = dialog('b');
    b.close();
    expect(doc.body.style.overflow).toBe('hidden'); // a is still up
    a.close();
    expect(doc.body.style.overflow).toBe('auto');
  });
});

describe('backdropProps', () => {
  const overlayWith = (...kids: FakeEl[]) => el('overlay', kids);

  it('closes when the press starts and ends on the backdrop', () => {
    const onClose = vi.fn();
    const overlay = overlayWith(el('dialog-x'));
    const p = backdropProps(onClose);
    p.onMouseDown({ target: overlay, currentTarget: overlay });
    p.onClick({ target: overlay, currentTarget: overlay });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('stays open after a drag that started inside the dialog (selecting text in a field)', () => {
    const onClose = vi.fn();
    const field = el('field');
    const overlay = overlayWith(el('dialog-x', [field]));
    const p = backdropProps(onClose);
    p.onMouseDown({ target: field, currentTarget: overlay });
    p.onClick({ target: overlay, currentTarget: overlay });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ignores clicks inside the dialog', () => {
    const onClose = vi.fn();
    const btn = el('btn');
    const overlay = overlayWith(el('dialog-x', [btn]));
    const p = backdropProps(onClose);
    p.onMouseDown({ target: btn, currentTarget: overlay });
    p.onClick({ target: btn, currentTarget: overlay });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps a dialog holding unsaved input open', () => {
    const onClose = vi.fn();
    const overlay = overlayWith(el('dialog-x', [el('csv', [], { [UNSAVED_ATTR]: '' })]));
    const p = backdropProps(onClose);
    p.onMouseDown({ target: overlay, currentTarget: overlay });
    p.onClick({ target: overlay, currentTarget: overlay });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does nothing without a close (mid-request)', () => {
    const overlay = overlayWith();
    const p = backdropProps(null);
    p.onMouseDown({ target: overlay, currentTarget: overlay });
    expect(() => p.onClick({ target: overlay, currentTarget: overlay })).not.toThrow();
  });
});
