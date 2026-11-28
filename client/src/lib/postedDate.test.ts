import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { fmtPosted, postedDay, postedHasTime } from './budgetUi.ts';

// The sanity test's case: an imported CSV row dated Nov 24 is stored with a
// posted time of midnight UTC, which a browser west of UTC reads as 6:00 PM the
// evening before. Run in a timezone behind UTC (Node re-reads TZ when it is set).
const PREV_TZ = process.env.TZ;
beforeAll(() => { process.env.TZ = 'America/Chicago'; });
afterAll(() => { process.env.TZ = PREV_TZ; });

const y = new Date().getFullYear() - 1; // a past year, so the dates carry it
const midnightUtc = Date.UTC(y, 10, 24) / 1000; // Nov 24, 00:00 UTC

describe('posted date of a date-only row', () => {
  it('runs behind UTC', () => {
    expect(new Date(midnightUtc * 1000).getDate()).toBe(23); // the trap the bug fell into
  });

  it('shows the row date and no time', () => {
    expect(postedHasTime(midnightUtc)).toBe(false);
    expect(fmtPosted(`${y}-11-24`, midnightUtc)).toBe(`Nov 24, ${y}`);
    expect(postedDay(`${y}-11-24`, midnightUtc)).toBe(`${y}-11-24`);
  });

  it('shows the date alone when there is no timestamp at all', () => {
    expect(fmtPosted(`${y}-11-24`, 0)).toBe(`Nov 24, ${y}`);
    expect(fmtPosted(`${y}-11-24`, undefined)).toBe(`Nov 24, ${y}`);
  });

  it('keeps the time of day when the bank gave one', () => {
    const noonUtc = midnightUtc + 12 * 3600; // 6:00 AM in Chicago
    expect(postedHasTime(noonUtc)).toBe(true);
    expect(fmtPosted(`${y}-11-24`, noonUtc)).toBe(`Nov 24, ${y}, 6:00 AM`);
    expect(postedDay(`${y}-11-24`, noonUtc)).toBe(`${y}-11-24`);
  });
});
