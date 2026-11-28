import { describe, it, expect } from 'vitest';
import { expectedInMonth, sparseCadenceLabel, sparseCycleMonths, usualCharge } from './billCadence.js';
import { billCategories } from '../util/bills.js';

const c = (date: string, amount: number) => ({ date, amount });
// The sanity test's donation: $50 on Jan 25, Apr 25 and Aug 25 (gaps of 3 and 4 months).
const redCross = [c('2026-08-25', 50), c('2026-04-25', 50), c('2026-01-25', 50)];
const redCrossBill = { charges: redCross, monthly: 13.64 };
// The tester's weekly dog walker: $25 every Monday, Sep 7 to Nov 23.
const mondays: { date: string; amount: number }[] = [];
for (let d = Date.UTC(2026, 8, 7); d <= Date.UTC(2026, 10, 23); d += 7 * 86400_000) mondays.push(c(new Date(d).toISOString().slice(0, 10), 25));

describe('bills charged less often than monthly', () => {
  it('reads the cycle and says it in words', () => {
    expect(sparseCycleMonths(redCross.map(x => x.date))).toBe(4); // median of 3 and 4, rounded
    expect(sparseCadenceLabel(redCross.map(x => x.date))).toBe('about every 4 months');
    expect(sparseCadenceLabel(['2025-10-15', '2026-01-15', '2026-04-15'])).toBe('quarterly');
    expect(sparseCadenceLabel(['2025-11-24'], true)).toBe('yearly');
    expect(sparseCadenceLabel(['2026-04-02', '2026-05-02', '2026-06-02'])).toBeNull(); // monthly
    expect(sparseCadenceLabel(mondays.map(x => x.date))).toBeNull(); // weekly
  });

  it('its usual charge is a real charge, not a monthly share', () => {
    expect(usualCharge(redCross)).toBe(50);
  });

  it('a month expects it only when a charge is due, at the real charge', () => {
    expect(expectedInMonth(redCrossBill, '2026-11', 28)).toEqual({ expected: 0, soFar: 0 }); // was ~$14 every month
    expect(expectedInMonth(redCrossBill, '2026-12', null)).toEqual({ expected: 50, soFar: 50 }); // Aug + 4 months
    expect(expectedInMonth(redCrossBill, '2026-04', null)).toEqual({ expected: 50, soFar: 50 }); // charged then
    expect(expectedInMonth(redCrossBill, '2026-06', null)).toEqual({ expected: 0, soFar: 0 });
  });

  it('a yearly bill is expected in full in the month it is due', () => {
    const acme = { charges: [c('2025-11-24', 120), c('2026-11-24', 120)], monthly: 10, annual: true };
    expect(expectedInMonth(acme, '2026-11', 28)).toEqual({ expected: 120, soFar: 120 });
    expect(expectedInMonth(acme, '2026-12', null)).toEqual({ expected: 0, soFar: 0 });
  });
});

describe('a month of a weekly bill', () => {
  const walker = { charges: mondays, monthly: 108.33 };
  it('expects its scheduled charges, and so far the ones up to today', () => {
    // November 2026 has five Mondays (2, 9, 16, 23, 30); by the 28th four are due.
    expect(expectedInMonth(walker, '2026-11', 28)).toEqual({ expected: 125, soFar: 100 });
    expect(expectedInMonth(walker, '2026-10', null)).toEqual({ expected: 100, soFar: 100 });
    expect(expectedInMonth(walker, '2026-12', 1)).toEqual({ expected: 100, soFar: 0 }); // Dec 7 is the first
  });
});

describe('monthly bills are unchanged', () => {
  it('expect their monthly figure, all of it due until it posts', () => {
    const pge = { charges: [c('2026-09-08', 130), c('2026-10-08', 131), c('2026-11-08', 149.46)], monthly: 132.33 };
    expect(expectedInMonth(pge, '2026-11', 3)).toEqual({ expected: 132.33, soFar: 132.33 });
    // A monthly figure the user typed in, or no charges, is taken as it is.
    expect(expectedInMonth({ ...redCrossBill, edited: true }, '2026-11', 28)).toEqual({ expected: 13.64, soFar: 13.64 });
    expect(expectedInMonth({ charges: [], monthly: 20 }, '2026-11', 28)).toEqual({ expected: 20, soFar: 20 });
  });
});

describe('billCategories for a month', () => {
  it("the Overview's Charity no longer expects ~$14 in November", () => {
    const items = [{ category: 'Charity', payee: 'RED CROSS DONATION', monthlyAvg: 13.64, transactions: redCross }];
    const typical = new Map([['Charity', 13]]);
    const nov = billCategories(items, typical, new Set(), { ym: '2026-11', asOfDay: 28 })[0];
    expect(nov).toMatchObject({ recurringMonthly: 13.64, expected: 0, expectedSoFar: 0 });
    const dec = billCategories(items, typical, new Set(), { ym: '2026-12', asOfDay: null })[0];
    expect(dec).toMatchObject({ expected: 50, expectedSoFar: 50 });
    // Without a month, both are the monthly figure, as before.
    expect(billCategories(items, typical)[0]).toMatchObject({ expected: 13.64, expectedSoFar: 13.64 });
  });
});
