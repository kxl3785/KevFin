import { describe, it, expect } from 'vitest';
import { accountValueAt, indexPoints, historyDates } from './performance.js';

// Positions are today's holdings scaled by price movement. Before a ticker's
// first price, the position must be lead-filled with its first close — not held
// flat at today's value, which fakes a jump on the day the data begins.
describe('accountValueAt', () => {
  const holdings = new Map([[
    'a1',
    [{ symbol: 'NEW', description: 'New Fund', marketValue: 1000, costBasis: null, shares: null, acquired: null }],
  ]]);
  const latest = new Map([['NEW', 200]]);
  const first = new Map([['NEW', 100]]);
  // NEW has prices only from 2024-03-01 on.
  const filled = new Map([['NEW', new Map([['2024-03-01', 100], ['2024-06-01', 200]])]]);

  it('uses the price ratio where data exists', () => {
    expect(accountValueAt('a1', 1500, holdings, filled, latest, first, '2024-03-01')).toBe(500 + 500);
    expect(accountValueAt('a1', 1500, holdings, filled, latest, first, '2024-06-01')).toBe(500 + 1000);
  });

  it('lead-fills with the first close before inception (no false jump)', () => {
    expect(accountValueAt('a1', 1500, holdings, filled, latest, first, '2024-01-01')).toBe(500 + 500);
  });

  it('still holds flat when there is no price data at all', () => {
    expect(accountValueAt('a1', 1500, holdings, new Map(), new Map(), new Map(), '2024-01-01')).toBe(1500);
  });
});

// Benchmarks/custom tickers must start at the ticker's first price. Padding the
// pre-inception dates with 100 drew a young fund flat and faked its window span.
describe('indexPoints', () => {
  const dates = ['2024-01-01', '2024-01-08', '2024-01-15', '2024-01-22'];

  it('drops leading nulls instead of padding them with 100', () => {
    const r = indexPoints(dates, [null, null, 50, 75])!;
    expect(r.firstValid).toBe(50);
    expect(r.points).toEqual([
      { date: '2024-01-15', value: 100 },
      { date: '2024-01-22', value: 150 },
    ]);
  });

  it('keeps every point for a fund that covers the whole window', () => {
    const r = indexPoints(dates, [10, 11, 12, 13])!;
    expect(r.points.map(p => p.date)).toEqual(dates);
    expect(r.points[0].value).toBe(100);
    expect(r.points[3].value).toBe(130);
  });

  it('returns null when there is no price data', () => {
    expect(indexPoints(dates, [null, null, null, null])).toBeNull();
    expect(indexPoints([], [])).toBeNull();
  });
});

// The dates every series is sampled on: real closes, from the prices fetched.
describe('historyDates', () => {
  const px = (dates: string[]) => dates.map(date => ({ date, close: 1, adjClose: 1 }));
  // SPY's closes around the turn of 2025/26 and its last week, plus a fund
  // whose prices are published on the same days.
  const spy = px(['2021-11-26', '2021-11-29', '2025-12-30', '2025-12-31', '2026-01-02', '2026-01-05', '2026-11-25', '2026-11-27']);
  const fund = px(['2025-12-31', '2026-01-02', '2026-11-27']);

  it('starts YTD on the Dec 31 close, not the first close of January', () => {
    const d = historyDates([spy, fund], '2026-11-28', 1825);
    expect(d).toContain('2025-12-31');
    // The last date is the last close (a Friday), not today (a Saturday).
    expect(d[d.length - 1]).toBe('2026-11-27');
    expect(d).not.toContain('2026-11-28');
  });

  it('counts five years back in calendar years, from the 5Y base close', () => {
    // Five years before Nov 27, 2026 is Saturday Nov 27, 2021: base Friday Nov 26.
    expect(historyDates([spy], '2026-11-28', 1825)[0]).toBe('2021-11-26');
  });

  it('holds weekly calendar dates when there are no prices at all', () => {
    const d = historyDates([[]], '2026-11-28', 30);
    expect(d[0]).toBe('2026-10-29');
    expect(d[d.length - 1]).toBe('2026-11-28');
  });
});
