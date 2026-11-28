import { describe, it, expect } from 'vitest';
import { billingCycleMonths, nextChargeDate, lastChargeRise, billingCadenceLabel, billedMoreThanMonthly, usualForSparse } from './recurringSchedule.ts';

describe('billingCycleMonths', () => {
  it('monthly, quarterly and annual cycles', () => {
    expect(billingCycleMonths(['2026-04-02', '2026-05-02', '2026-06-02'])).toBe(1);
    expect(billingCycleMonths(['2025-10-15', '2026-01-15', '2026-04-15'])).toBe(3);
    expect(billingCycleMonths(['2026-03-01'], true)).toBe(12);
  });
  it('a skipped month does not change a monthly cycle', () => {
    expect(billingCycleMonths(['2026-01-05', '2026-02-05', '2026-04-05', '2026-05-05', '2026-06-05'])).toBe(1);
  });
  it('two charges in one month count once; a single charge has no cycle', () => {
    expect(billingCycleMonths(['2026-06-01', '2026-06-20'])).toBeNull();
    expect(billingCycleMonths(['2026-06-01'])).toBeNull();
  });
});

describe('nextChargeDate', () => {
  it('one cycle after the latest charge, same day of the month', () => {
    expect(nextChargeDate(['2026-06-02', '2026-05-02', '2026-04-02'], false, '2026-06-10')).toEqual({ date: '2026-07-02', late: false });
  });
  it('clamps to the end of a shorter month', () => {
    expect(nextChargeDate(['2025-12-31', '2026-01-31'], false, '2026-02-01')!.date).toBe('2026-02-28');
  });
  it('annual bills come back a year on', () => {
    expect(nextChargeDate(['2026-03-14'], true, '2026-06-01')).toEqual({ date: '2027-03-14', late: false });
  });
  it('is late when the date passed more than a week ago', () => {
    expect(nextChargeDate(['2026-05-02', '2026-06-02'], false, '2026-07-05')!.late).toBe(false);
    expect(nextChargeDate(['2026-05-02', '2026-06-02'], false, '2026-07-10')!.late).toBe(true);
  });
  it('nothing to go on', () => {
    expect(nextChargeDate([], false, '2026-06-01')).toBeNull();
    expect(nextChargeDate(['2026-06-01'], false, '2026-06-02')).toBeNull();
  });
});

describe('lastChargeRise', () => {
  it('measures against the Usually figure the row shows, when given', () => {
    const charges = [c('2026-03-08', 130), c('2026-04-08', 130), c('2026-05-08', 131), c('2026-06-08', 168.12)];
    // Median of the earlier charges is 130 (+29%); against the shown 136.82 it is +23%.
    expect(Math.round(lastChargeRise(charges)!.pct * 100)).toBe(29);
    const r = lastChargeRise(charges, 136.82)!;
    expect(r.usual).toBe(136.82);
    expect(Math.round(r.pct * 100)).toBe(23);
    // A shown figure the last charge doesn't clear by 10% raises no flag.
    expect(lastChargeRise(charges, 160)).toBeNull();
  });
  const c = (date: string, amount: number) => ({ date, amount });
  it('flags a last charge 12% above the usual amount', () => {
    const r = lastChargeRise([c('2026-03-08', 133.34), c('2026-04-08', 133.34), c('2026-05-08', 133.34), c('2026-06-08', 149.46)]);
    expect(r).not.toBeNull();
    expect(r!.usual).toBe(133.34);
    expect(Math.round(r!.pct * 100)).toBe(12);
  });
  it('ignores small wobble, drops, and too little history', () => {
    expect(lastChargeRise([c('2026-04-01', 10), c('2026-05-01', 10), c('2026-06-01', 11.5)])).toBeNull(); // +15% but only $1.50
    expect(lastChargeRise([c('2026-04-01', 100), c('2026-05-01', 100), c('2026-06-01', 105)])).toBeNull(); // +5%
    expect(lastChargeRise([c('2026-04-01', 100), c('2026-05-01', 100), c('2026-06-01', 80)])).toBeNull();
    expect(lastChargeRise([c('2026-05-01', 100), c('2026-06-01', 150)])).toBeNull();
  });
  it('the usual amount is the median, so one odd month does not move it', () => {
    const r = lastChargeRise([c('2026-02-01', 50), c('2026-03-01', 50), c('2026-04-01', 200), c('2026-05-01', 50), c('2026-06-01', 60)]);
    expect(r!.usual).toBe(50);
  });
  it('reads amounts by size whatever their sign', () => {
    expect(lastChargeRise([c('2026-04-01', -100), c('2026-05-01', -100), c('2026-06-01', -120)])!.pct).toBeCloseTo(0.2);
  });
});

// Every `step` days from `start`, `n` charges, leaving out the indexes in `skip`.
const every = (start: string, step: number, n: number, skip: number[] = []) =>
  Array.from({ length: n }, (_, i) => i).filter(i => !skip.includes(i))
    .map(i => new Date(Date.parse(start + 'T00:00:00Z') + i * step * 86400_000).toISOString().slice(0, 10));

describe('bills billed more often than monthly', () => {
  // The sanity test's dog walker: $25 every Monday, Sep 7 to Nov 23 2026.
  const paws = every('2026-09-07', 7, 12);
  it('a weekly bill is next due a week after its last charge (was a month)', () => {
    expect(paws[paws.length - 1]).toBe('2026-11-23');
    expect(nextChargeDate(paws, false, '2026-11-28')).toEqual({ date: '2026-11-30', late: false });
    expect(billingCadenceLabel(paws)).toBe('weekly');
    expect(billedMoreThanMonthly(paws)).toBe(true);
  });
  it('every two weeks', () => {
    const d = every('2026-01-02', 14, 8);
    expect(billingCadenceLabel(d)).toBe('every 2 weeks');
    expect(nextChargeDate(d, false, '2026-04-15')!.date).toBe('2026-04-24');
  });
  it('a skipped week keeps a weekly bill weekly', () => {
    const d = every('2026-09-07', 7, 12, [4]);
    expect(billingCadenceLabel(d)).toBe('weekly');
    expect(nextChargeDate(d, false, '2026-11-28')!.date).toBe('2026-11-30');
  });
  it('monthly, quarterly and annual bills keep their whole-month dates and are named', () => {
    const monthly = ['2026-04-02', '2026-05-02', '2026-06-02'];
    expect(nextChargeDate(monthly, false, '2026-06-10')!.date).toBe('2026-07-02');
    expect(billingCadenceLabel(monthly)).toBe('monthly');
    expect(billingCadenceLabel(['2025-10-15', '2026-01-15', '2026-04-15'])).toBe('quarterly');
    expect(billingCadenceLabel(['2026-03-14'], true)).toBe('yearly');
    expect(billedMoreThanMonthly(monthly)).toBe(false);
  });
});

describe('a bill charged less often than monthly (the $50 donation every 3 to 4 months)', () => {
  const tx = [{ date: '2026-08-25', amount: 50 }, { date: '2026-04-25', amount: 50 }, { date: '2026-01-25', amount: 50 }];
  it('shows its usual charge and cadence in Usually, not $13.64', () => {
    expect(usualForSparse({ transactions: tx })).toEqual({ amount: 50, cadence: 'about every 4 months' });
    expect(usualForSparse({ transactions: tx, edited: true })).toBeNull(); // a typed-in monthly figure stays
    expect(usualForSparse({ transactions: [{ date: '2026-05-02', amount: 20 }, { date: '2026-06-02', amount: 20 }] })).toBeNull();
  });
  it('raises no flag: its last charge is measured against its earlier charges', () => {
    expect(lastChargeRise(tx)).toBeNull(); // against the monthly $13.64 it read "▲ 267%"
    expect(lastChargeRise(tx, 13.64)).not.toBeNull();
  });
});
