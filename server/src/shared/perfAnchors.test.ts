import { describe, it, expect } from 'vitest';
import { yearsBefore, lastIndexOnOrBefore, sampleCloseDates, windowStarts } from './perfAnchors.js';

// Weekdays from `from` to `to`, less the market holidays given.
function tradingDays(from: string, to: string, holidays: string[] = []): string[] {
  const out: string[] = [];
  for (const d = new Date(from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !holidays.includes(iso)) out.push(iso);
  }
  return out;
}
const HOLIDAYS = ['2023-11-23', '2024-11-28', '2025-01-01', '2025-11-27', '2025-12-25', '2026-01-01', '2026-11-26'];
// The demo's calendar: the last close is Friday Nov 27, 2026.
const DAYS = tradingDays('2021-11-15', '2026-11-27', HOLIDAYS);

describe('yearsBefore', () => {
  it('counts back whole calendar years', () => {
    expect(yearsBefore('2026-11-27', 1)).toBe('2025-11-27');
    expect(yearsBefore('2026-11-27', 5)).toBe('2021-11-27');
  });
  it('turns Feb 29 into Feb 28 in a year without one', () => {
    expect(yearsBefore('2028-02-29', 1)).toBe('2027-02-28');
    expect(yearsBefore('2028-02-29', 4)).toBe('2024-02-29');
  });
});

describe('lastIndexOnOrBefore', () => {
  const d = ['2025-12-30', '2025-12-31', '2026-01-02'];
  it('finds the date itself, else the last one before it, else -1', () => {
    expect(lastIndexOnOrBefore(d, '2025-12-31')).toBe(1);
    expect(lastIndexOnOrBefore(d, '2026-01-01')).toBe(1);
    expect(lastIndexOnOrBefore(d, '2027-01-01')).toBe(2);
    expect(lastIndexOnOrBefore(d, '2025-01-01')).toBe(-1);
  });
});

describe('sampleCloseDates', () => {
  const dates = sampleCloseDates(DAYS, yearsBefore('2026-11-27', 5));
  const has = (d: string) => dates.includes(d);

  it('sends only real trading days, ending on the last close', () => {
    expect(dates.every(d => DAYS.includes(d))).toBe(true);
    expect(dates[dates.length - 1]).toBe('2026-11-27');
  });

  it('carries the close before Jan 1 (YTD) for every year, whatever weekday it ends on', () => {
    expect(has('2025-12-31')).toBe(true); // a Wednesday
    expect(has('2024-12-31')).toBe(true); // a Tuesday
    expect(has('2023-12-29')).toBe(true); // Dec 30–31, 2023 is a weekend
    expect(has('2022-12-30')).toBe(true); // Dec 31, 2022 is a Saturday
  });

  it('carries the 1Y base when that date is a holiday, and every close after it', () => {
    // Nov 27, 2025 was Thanksgiving: the base is Wednesday Nov 26.
    expect(has('2025-11-26')).toBe(true);
    expect(has('2025-11-25')).toBe(false);
    expect(DAYS.filter(d => d >= '2025-11-26').every(has)).toBe(true);
  });

  it('carries the 3Y base when that date is a weekend', () => {
    // From Friday Nov 27, 2026, three years back is Monday Nov 27, 2023 (a close).
    expect(has('2023-11-27')).toBe(true);
    // From Wednesday Nov 25, 2026, it is Saturday Nov 25, 2023: base Friday Nov 24.
    const fromWed = sampleCloseDates(DAYS.filter(d => d <= '2026-11-25'), '2021-11-25');
    expect(fromWed).toContain('2023-11-24');
  });

  it('starts at the 5Y base itself: the last close on or before five years back', () => {
    // Nov 27, 2021 is a Saturday: the 5Y base is Friday Nov 26.
    expect(dates[0]).toBe('2021-11-26');
  });

  it('starts at a window start that is exactly a trading day', () => {
    expect(sampleCloseDates(DAYS, '2024-03-05')[0]).toBe('2024-03-05');
  });

  it('starts at the first close when the prices begin after the start (nothing is invented)', () => {
    const young = DAYS.filter(d => d >= '2024-06-03');
    const out = sampleCloseDates(young, '2021-11-27');
    expect(out[0]).toBe('2024-06-03');
    expect(out.every(d => d >= '2024-06-03')).toBe(true);
  });

  it('is weekly before the latest year, so the payload stays small', () => {
    const older = dates.filter(d => d < '2025-11-26');
    // ~4 years of weekly points plus a few window bases.
    expect(older.length).toBeGreaterThan(200);
    expect(older.length).toBeLessThan(230);
    expect(dates.length).toBeLessThan(500);
  });

  it('is empty without prices', () => {
    expect(sampleCloseDates([], '2021-11-27')).toEqual([]);
  });
});

describe('windowStarts', () => {
  it('lists the 1Y / 3Y / 5Y starts and each Jan 1 back to the history start', () => {
    expect(windowStarts('2026-11-27', '2024-03-01').sort()).toEqual(
      ['2021-11-27', '2023-11-27', '2024-01-01', '2025-01-01', '2025-11-27', '2026-01-01'],
    );
  });
});
