import { describe, it, expect } from 'vitest';
import { categoryColor, fmtTxnAmount, fmtTxnDate } from './budgetUi.ts';

describe('fmtTxnAmount', () => {
  it('signs money out with a true minus and money in with a plus', () => {
    expect(fmtTxnAmount(-45.1)).toBe('−$45.10');
    expect(fmtTxnAmount(3120.44)).toBe('+$3,120.44');
  });
  it('leaves zero (and anything that rounds to it) unsigned', () => {
    expect(fmtTxnAmount(0)).toBe('$0.00');
    expect(fmtTxnAmount(-0.004)).toBe('$0.00');
  });
  it('keeps the figure itself: only the sign is added', () => {
    expect(fmtTxnAmount(-1234567.891)).toBe('−$1,234,567.89');
  });
});

describe('categoryColor', () => {
  const groups = [
    { name: 'Food & Dining', color: '#f472b6', categories: [{ name: 'Groceries' }, { name: 'Coffee Shops' }] },
    { name: 'Bills & Utilities', color: '#60a5fa', categories: [{ name: 'Internet & Phone' }] },
    { name: 'Other', categories: [{ name: 'Miscellaneous' }] },
  ];
  it("finds the colour of the category's group", () => {
    expect(categoryColor(groups, 'Groceries')).toBe('#f472b6');
    expect(categoryColor(groups, 'Internet & Phone')).toBe('#60a5fa');
  });
  it('falls back to muted for an unknown category, a group with no colour, or no taxonomy yet', () => {
    expect(categoryColor(groups, 'Nope')).toBe('var(--muted)');
    expect(categoryColor(groups, 'Miscellaneous')).toBe('var(--muted)');
    expect(categoryColor(undefined, 'Groceries')).toBe('var(--muted)');
  });
});

describe('fmtTxnDate', () => {
  it('drops the year within the current year and keeps it otherwise', () => {
    const y = new Date().getFullYear();
    expect(fmtTxnDate(`${y}-06-18`)).toBe('Jun 18');
    expect(fmtTxnDate(`${y - 1}-06-18`)).toBe(`Jun 18, ${y - 1}`);
  });
});
