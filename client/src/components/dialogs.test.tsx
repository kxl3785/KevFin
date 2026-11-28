import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { isValidElement, type ReactElement, type ReactNode } from 'react';

// Every modal dialog in the app behaves the same way (Escape, backdrop, ✕, focus,
// stacking: see hooks/useModalDialog.ts and lib/modalStack.ts). There's no DOM in
// this test setup, so this checks what can be checked without one: that each
// modal is on the shared hook and named, and that the ones given a ✕ render it.

// Portals need a DOM; render their content in place instead.
vi.mock('react-dom', async orig => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (n: ReactNode) => n }));

const SRC = fileURLToPath(new URL('..', import.meta.url));
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(p);
  }
  return out;
}

// The attribute on an element, not inside a selector string ([aria-modal="true"]).
const MODAL = /(?<!\[)aria-modal="true"/;

describe('every modal dialog', () => {
  const modals = sources(SRC)
    .map(p => ({ p: p.slice(SRC.length), text: readFileSync(p, 'utf8') }))
    .filter(f => MODAL.test(f.text));

  it('finds the modals', () => {
    expect(modals.map(m => m.p).sort()).toEqual([
      'components/AssistantChart.tsx', 'components/DocImport.tsx', 'components/PageFaq.tsx',
      'components/ReviewWizard.tsx', 'components/RiskQuestionnaire.tsx', 'components/RuleSuggestModal.tsx',
      'components/Setup.tsx', 'components/TransactionDetail.tsx', 'components/Welcome.tsx',
      'pages/Allocation.tsx', 'pages/Recurring.tsx',
    ]);
  });

  it.each(['components/AssistantChart.tsx', 'components/DocImport.tsx', 'components/PageFaq.tsx',
    'components/ReviewWizard.tsx', 'components/RiskQuestionnaire.tsx', 'components/RuleSuggestModal.tsx',
    'components/Setup.tsx', 'components/TransactionDetail.tsx', 'components/Welcome.tsx',
    'pages/Allocation.tsx', 'pages/Recurring.tsx'])('%s is on the shared hook, with no Escape listener of its own', p => {
    const { text } = modals.find(m => m.p === p)!;
    const dialogs = text.match(new RegExp(MODAL, 'g'))!.length;
    expect(text.match(/useModalDialog\(/g)?.length ?? 0).toBeGreaterThanOrEqual(dialogs);
    // Escape for a modal goes through the stack, never a keydown listener of the
    // dialog's own that closes it whatever is on top.
    expect(text).not.toMatch(/(const onKey = \(e: KeyboardEvent\) => \{|function onKey\(e: KeyboardEvent\) \{) if \(e\.key === 'Escape'\)/);
    expect(text).not.toMatch(/useEscapeKey/);
    // Named: a label or a labelled-by beside every aria-modal.
    for (const m of text.matchAll(new RegExp(MODAL, 'g'))) {
      expect(text.slice(Math.max(0, m.index! - 200), m.index! + 200)).toMatch(/aria-label(ledby)?=/);
    }
  });
});

// --- The ✕ added where a dialog had none ---------------------------------------

function buttons(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(node)) { node.forEach(n => buttons(n, out)); return out; }
  if (!isValidElement(node)) return out;
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === 'function' && (el.type as { name?: string }).name === 'DialogCloseButton') out.push(el);
  buttons(el.props.children as ReactNode, out);
  return out;
}

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  (globalThis as { document?: unknown }).document = { body: {} };
  (globalThis as { window?: unknown }).window = Object.assign(new EventTarget(), { localStorage: (globalThis as { localStorage?: unknown }).localStorage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
});
afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
  delete (globalThis as { localStorage?: unknown }).localStorage;
  delete (globalThis as { window?: unknown }).window;
});

describe('close button', () => {
  it('is a ✕ named "Close"', async () => {
    const { default: DialogCloseButton } = await import('./DialogCloseButton.tsx');
    expect(renderToStaticMarkup(<DialogCloseButton onClick={() => {}} />)).toMatch(/<button type="button" aria-label="Close"[^>]*>×<\/button>/);
  });

  it('closes the welcome guide from its top-right corner', async () => {
    const { WelcomeDialog } = await import('./Welcome.tsx');
    const onClose = vi.fn();
    const tree = WelcomeDialog({ helpOpen: false, onToggleHelp: () => {}, onConnect: () => {}, onClose });
    const close = buttons(tree);
    expect(close).toHaveLength(1);
    (close[0].props.onClick as () => void)();
    expect(onClose).toHaveBeenCalledOnce();
    const html = renderToStaticMarkup(tree);
    // In the header, beside the title.
    expect(html).toMatch(/Welcome to KevFin<\/h2>[\s\S]*?<\/div><button type="button" aria-label="Close"/);
  });

  it('closes the risk questionnaire, and the dialog is named by its title', async () => {
    const { default: RiskQuestionnaire } = await import('./RiskQuestionnaire.tsx');
    const html = renderToStaticMarkup(<RiskQuestionnaire onClose={() => {}} onApply={() => {}} />);
    expect(html).toMatch(/role="dialog" aria-modal="true" aria-labelledby="risk-q-title" tabindex="-1"/);
    expect(html).toMatch(/id="risk-q-title"[^>]*>Risk tolerance<\/h3>[\s\S]*?aria-label="Close"/);
  });
});
