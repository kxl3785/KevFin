import { describe, it, expect } from 'vitest';
import {
  rangeBounds, windowSeries, fmtReturn, gapWords, percentTicks, fmtTick, DEFAULT_RANGE, baseDateIn, commonStart, compareWindow,
} from './perfWindow.ts';

describe('rangeBounds', () => {
  it('resolves each preset against the history end', () => {
    expect(rangeBounds(DEFAULT_RANGE, '2021-11-27', '2026-11-26')).toEqual(['2026-01-01', '2026-11-26']);
    expect(rangeBounds({ ...DEFAULT_RANGE, range: '1Y' }, '2021-11-27', '2026-11-26')).toEqual(['2025-11-26', '2026-11-26']);
    // Whole calendar years back (1,095 days would land a day off across a leap year).
    expect(rangeBounds({ ...DEFAULT_RANGE, range: '3Y' }, '2021-11-27', '2026-11-26')).toEqual(['2023-11-26', '2026-11-26']);
    expect(rangeBounds({ ...DEFAULT_RANGE, range: '5Y' }, '2021-11-26', '2026-11-27')).toEqual(['2021-11-27', '2026-11-27']);
    expect(rangeBounds({ ...DEFAULT_RANGE, range: 'ALL' }, '2021-11-27', '2026-11-26')).toEqual(['2021-11-27', '2026-11-26']);
  });
  it('falls back to the history ends for a blank custom range', () => {
    expect(rangeBounds({ range: 'custom', customFrom: '', customTo: '' }, '2021-11-27', '2026-11-26')).toEqual(['2021-11-27', '2026-11-26']);
    expect(rangeBounds({ range: 'custom', customFrom: '2024-01-01', customTo: '2024-06-30' }, '2021-11-27', '2026-11-26')).toEqual(['2024-01-01', '2024-06-30']);
  });
});

describe('windowSeries', () => {
  // Closes around the turn of the year, as the server now sends them (every
  // trading day in the latest year): Wed Dec 31 is the year's opening base.
  const pts = [
    { date: '2025-12-29', value: 90 },
    { date: '2025-12-31', value: 100 },
    { date: '2026-01-02', value: 101 },
    { date: '2026-01-05', value: 99 },
    { date: '2026-03-05', value: 104.7 },
  ];
  it('measures YTD from the last close of the year before, in percent', () => {
    const w = windowSeries(pts, '2026-01-01', '2026-12-31')!;
    expect(w.points[0]).toEqual({ date: '2025-12-31', value: 0 });
    expect(w.points.map(p => p.value)).toEqual([0, 1, -1, 4.7]);
    expect(w.totalReturn).toBeCloseTo(0.047, 10);
  });
  it('uses the close before a window that starts on a weekend', () => {
    // Sat Jan 3: the base is Fri Jan 2's close.
    expect(windowSeries(pts, '2026-01-03', '2026-12-31')!.points[0].date).toBe('2026-01-02');
  });
  it('uses the close before a window that starts on a holiday', () => {
    // Thu Jan 1 (markets shut): the base is Dec 31, never Jan 2.
    expect(baseDateIn(pts, '2026-01-01', '2026-12-31')).toBe('2025-12-31');
  });
  it('starts on a point that falls exactly on the window start', () => {
    const w = windowSeries(pts, '2026-01-05', '2026-12-31')!;
    expect(w.points[0]).toEqual({ date: '2026-01-05', value: 0 });
    expect(w.totalReturn).toBeCloseTo(104.7 / 99 - 1, 10);
  });
  it('starts at the first point when the history begins after the window start', () => {
    const w = windowSeries(pts, '2020-01-01', '2026-12-31')!;
    expect(w.points[0].date).toBe('2025-12-29');
    expect(w.totalReturn).toBeCloseTo(104.7 / 90 - 1, 10);
  });
  it('annualises over the true span, base to last point', () => {
    const yearly = [{ date: '2023-12-29', value: 100 }, { date: '2024-01-02', value: 101 }, { date: '2025-12-31', value: 121 }];
    const w = windowSeries(yearly, '2024-01-01', '2025-12-31')!;
    expect(w.points[0].date).toBe('2023-12-29');
    expect(w.cagr).toBeCloseTo(Math.pow(1.21, 365 / 733) - 1, 10);
  });
  it('is null when nothing falls in the window', () => {
    expect(windowSeries(pts, '2027-01-01', '2027-12-31')).toBeNull();
    expect(windowSeries(pts, '2020-01-01', '2020-12-31')).toBeNull();
    // A weekend alone has no close of its own.
    expect(windowSeries(pts, '2026-01-03', '2026-01-04')).toBeNull();
  });
});

describe('comparing from a common start', () => {
  // Weekly points on one grid, as the server sends them: your series starts on
  // Nov 20, the S&P 500 (no price yet those weeks) on Dec 4.
  const mine = [
    { date: '2021-11-20', value: 95 },
    { date: '2021-11-27', value: 100 },
    { date: '2021-12-04', value: 110 },
    { date: '2026-11-21', value: 165 },
  ];
  const spy = [
    { date: '2021-12-04', value: 100 },
    { date: '2026-11-21', value: 160 },
  ];
  const [from, to] = ['2021-11-27', '2026-11-26'];

  it('finds each base date and the latest of them', () => {
    expect(baseDateIn(mine, from, to)).toBe('2021-11-27');
    expect(baseDateIn(mine, '2021-11-26', to)).toBe('2021-11-20');
    expect(commonStart([mine, spy], from, to)).toBe('2021-12-04');
    expect(commonStart([mine, []], from, to)).toBe('2021-11-27');
    expect(commonStart([], from, to)).toBeNull();
  });
  it('measures both returns from the later start, and says it moved', () => {
    const c = compareWindow(mine, spy, from, to)!;
    expect(c.start).toBe('2021-12-04');
    expect(c.late).toBe(true);
    expect(c.mine.points[0]).toEqual({ date: '2021-12-04', value: 0 });
    expect(c.mine.totalReturn).toBeCloseTo(165 / 110 - 1, 10);
    expect(c.bench!.totalReturn).toBeCloseTo(0.6, 10);
    // Each from its own start would have read +65.0% vs +60.0%: 5 pts ahead,
    // where over the same days it is 10 pts behind.
    expect(gapWords(c.mine.totalReturn, c.bench!.totalReturn)).toBe('10.0 pts behind');
    expect(gapWords(windowSeries(mine, from, to)!.totalReturn, windowSeries(spy, from, to)!.totalReturn)).toBe('5.0 pts ahead');
  });
  it('keeps your own start when the benchmark starts first or is missing', () => {
    const early = [{ date: '2021-11-27', value: 50 }, { date: '2026-11-21', value: 80 }];
    const c = compareWindow(mine, early, from, to)!;
    expect(c.start).toBe('2021-11-27');
    expect(c.late).toBe(false);
    const alone = compareWindow(mine, null, from, to)!;
    expect(alone.bench).toBeNull();
    expect(alone.late).toBe(false);
    expect(alone.mine.totalReturn).toBeCloseTo(0.65, 10);
  });
  it('falls back to your own start when the benchmark begins after your last point', () => {
    const c = compareWindow(mine.slice(0, 3), spy.slice(1), from, to)!;
    expect(c.bench).toBeNull();
    expect(c.start).toBe('2021-11-27');
  });
  it('is null when your series has nothing in the window', () => {
    expect(compareWindow(mine, spy, '2020-01-01', '2020-12-31')).toBeNull();
  });
  it('bases YTD for you and the S&P 500 on the same Dec 31 close', () => {
    // Both have Dec 31; the S&P 500's first January close is Jan 2.
    const you = [{ date: '2025-12-31', value: 100 }, { date: '2026-01-02', value: 98 }, { date: '2026-11-27', value: 107.12 }];
    const sp = [{ date: '2025-12-30', value: 99 }, { date: '2025-12-31', value: 100 }, { date: '2026-01-02', value: 97 }, { date: '2026-11-27', value: 107.64 }];
    const [f, t] = rangeBounds(DEFAULT_RANGE, '2021-11-26', '2026-11-27');
    const c = compareWindow(you, sp, f, t)!;
    expect(c.start).toBe('2025-12-31');
    expect(c.late).toBe(false);
    expect(fmtReturn(c.mine.totalReturn)).toBe('+7.1%');
    expect(fmtReturn(c.bench!.totalReturn)).toBe('+7.6%');
  });
});

describe('formatting', () => {
  it('formats returns with a true minus and no "−0.0%"', () => {
    expect(fmtReturn(0.047)).toBe('+4.7%');
    expect(fmtReturn(-0.012)).toBe('−1.2%');
    expect(fmtReturn(-0.0001)).toBe('0.0%');
  });
  it('words the gap to a benchmark', () => {
    expect(gapWords(0.047, 0.057)).toBe('1.0 pts behind');
    expect(gapWords(0.08, 0.057)).toBe('2.3 pts ahead');
    // Shown as +43.3% and +44.7%: the gap a reader works out is 1.4, though the
    // unrounded returns (43.26% and 44.74%) differ by 1.48.
    expect(gapWords(0.4326, 0.4474)).toBe('1.4 pts behind');
    expect(gapWords(0.05, 0.05)).toBe('level with it');
  });
  it('labels ticks as signed percents', () => {
    expect(fmtTick(0)).toBe('0%');
    expect(fmtTick(5)).toBe('+5%');
    expect(fmtTick(-2.5)).toBe('−2.5%');
  });
});

describe('percentTicks', () => {
  it('always includes a zero tick, with a round step', () => {
    const { ticks, domain } = percentTicks(-6, 14);
    expect(ticks).toContain(0);
    expect(domain[0]).toBeLessThanOrEqual(-6);
    expect(domain[1]).toBeGreaterThanOrEqual(14);
    expect(ticks[1] - ticks[0]).toBe(5);
  });
  it('includes zero even when every value is above it', () => {
    expect(percentTicks(3, 40).ticks[0]).toBe(0);
  });
  it('fits the domain to the data rather than rounding out a whole step', () => {
    // The tester's 5Y chart: −23%…+84% had drawn as −50%…+100%.
    const { domain, ticks } = percentTicks(-23, 84);
    expect(domain[0]).toBeLessThanOrEqual(-23);
    expect(domain[0]).toBeGreaterThan(-35);
    expect(domain[1]).toBeGreaterThanOrEqual(84);
    expect(domain[1]).toBeLessThan(95);
    expect(ticks).toEqual([-25, 0, 25, 50, 75]);
    // Every tick sits inside the domain.
    expect(ticks.every(t => t >= domain[0] && t <= domain[1])).toBe(true);
  });
  it('puts a tick below zero whenever the data dips below it', () => {
    // The sanity test's chart: a dip to about −6% with a 10-point step drew
    // only 0% and +10%.
    const { ticks, domain } = percentTicks(-6, 18);
    expect(ticks).toEqual([-10, 0, 10]);
    expect(domain[0]).toBe(-10);
    expect(ticks.every(t => t >= domain[0] && t <= domain[1])).toBe(true);
    // Evenly spaced, round steps.
    for (let i = 1; i < ticks.length; i++) expect(ticks[i] - ticks[i - 1]).toBe(10);
    // A tiny dip gets one too; data that never goes below zero does not.
    expect(percentTicks(-0.3, 40).ticks[0]).toBeLessThan(0);
    expect(percentTicks(0, 40).ticks[0]).toBe(0);
  });
  it('opens a window around a flat series', () => {
    const { ticks } = percentTicks(0, 0);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks).toContain(0);
  });
});
