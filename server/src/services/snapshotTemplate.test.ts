import { describe, it, expect } from 'vitest';
import { renderSnapshotHtml } from './snapshotTemplate.js';

// The snapshot viewer renders in the browser from plain functions inside the
// page's <script>. This lifts the helpers and the debts card out of the rendered
// page and runs them, so the card is checked as the browser would draw it.
const page = renderSnapshotHtml({ v: 1, kdf: 'PBKDF2-SHA256', iterations: 1, salt: '', iv: '', ct: '' }, { generatedAt: '2026-11-28', expiresAt: null });
const fn = (name: string) => {
  const start = page.indexOf(`function ${name}(`);
  const next = page.indexOf('\n  function ', start + 1);
  return page.slice(start, next);
};
const card = new Function(
  `${fn('esc')}\n${fn('money')}\nvar DEBT_LABEL=${/var DEBT_LABEL=(\{[^}]*\})/.exec(page)?.[1]};\n${fn('manualLiabilitiesCard')}\nreturn manualLiabilitiesCard;`,
)() as (d: unknown[]) => string;

describe('snapshot viewer: manual liabilities', () => {
  it('lists each debt as owed, with its type, APR and payment', () => {
    const html = card([{ name: 'Car loan', liability_type: 'auto_loan', balance: 14200, interest_rate: 5.9, monthly_payment: 412 }]);
    expect(html).toContain('<h2>Manual Liabilities</h2>');
    expect(html).toContain('Car loan <span class="tag">(Car loan · 5.9% APR · $412/mo)</span>');
    expect(html).toContain('<span class="neg">$14,200 owed</span>');
  });

  it('draws nothing without debts, and is used by the page', () => {
    expect(card([])).toBe('');
    expect(page).toContain('manualLiabilitiesCard(bd.manualLiabilities)');
  });
});
