import { describe, it, expect } from 'vitest';
import { balanceAfterMonths, payoff, monthsBetween, monthAfter, yearlyPaydown, isLiabilityType } from './liability.js';
import { monthlyMortgagePayment } from '../util/amortization.js';

// A made-up 5-year car loan: $20,000 at 6% APR. The standard payment formula
// (util/amortization.ts) gives the level payment that clears it in 60 months.
const P = 20_000, APR = 6, i = APR / 100 / 12;
const M = monthlyMortgagePayment(P, APR, 5); // ≈ $386.66
const closedForm = (k: number) => P * Math.pow(1 + i, k) - M * (Math.pow(1 + i, k) - 1) / i;

describe('balanceAfterMonths', () => {
  it('follows the standard amortization formula month by month', () => {
    expect(M).toBeCloseTo(386.66, 2);
    for (const k of [1, 12, 24, 36, 59]) expect(balanceAfterMonths(P, APR, M, k)).toBeCloseTo(closedForm(k), 6);
    expect(balanceAfterMonths(P, APR, M, 60)).toBeCloseTo(0, 6);
  });

  it('is linear on a 0% loan and never goes below zero', () => {
    expect(balanceAfterMonths(1_200, 0, 100, 5)).toBe(700);
    expect(balanceAfterMonths(1_200, null, 100, 12)).toBe(0);
    expect(balanceAfterMonths(1_200, 0, 100, 40)).toBe(0);
  });

  it('grows when the payment is below the interest', () => {
    // $10,000 at 12%: $100 interest a month, $60 paid → the balance grows.
    const after = balanceAfterMonths(10_000, 12, 60, 12);
    expect(after).toBeGreaterThan(10_000);
    expect(balanceAfterMonths(10_000, 12, 0, 1)).toBeCloseTo(10_100, 9);
  });

  it('leaves the balance alone with no months elapsed', () => {
    expect(balanceAfterMonths(5_000, 5, 200, 0)).toBe(5_000);
  });
});

describe('payoff', () => {
  it('pays the car loan off in 60 months, with the interest the formula implies', () => {
    const r = payoff(P, APR, M);
    expect(r.kind).toBe('paid');
    if (r.kind !== 'paid') return;
    expect(r.months).toBe(60);
    expect(r.interest).toBeCloseTo(60 * M - P, 4);
  });

  it('makes the last payment partial', () => {
    // $1,000 at 0% and $300 a month: three full payments, then $100.
    const r = payoff(1_000, 0, 300);
    expect(r).toEqual({ kind: 'paid', months: 4, interest: 0 });
    const y = yearlyPaydown(1_000, 0, 300, 1);
    expect(y.paid[0]).toBe(1_000);
    expect(y.payoffMonths).toBe(4);
    // A payment rounded up to the cent clears the loan in month 60 with a smaller last one.
    const up = Math.ceil(M * 100) / 100;
    expect(payoff(P, APR, up)).toMatchObject({ kind: 'paid', months: 60 });
    const last = balanceAfterMonths(P, APR, up, 59) * (1 + i);
    expect(last).toBeLessThan(up);
    expect(last).toBeGreaterThan(up - 1);
  });

  it('says never, with the interest and the shortfall, when the payment does not cover the interest', () => {
    const r = payoff(10_000, 12, 60);
    expect(r.kind).toBe('never');
    if (r.kind !== 'never') return;
    expect(r.monthlyInterest).toBeCloseTo(100, 9);
    expect(r.shortfall).toBeCloseTo(40, 9);
    // Exactly the interest: the balance never falls, so never too.
    expect(payoff(10_000, 12, 100).kind).toBe('never');
    // No payment at all.
    expect(payoff(500, 0, 0).kind).toBe('never');
  });

  it('a 0% loan costs no interest; nothing owed is already paid', () => {
    expect(payoff(2_400, 0, 200)).toEqual({ kind: 'paid', months: 12, interest: 0 });
    expect(payoff(0, 7, 100)).toEqual({ kind: 'paid', months: 0, interest: 0 });
  });
});

describe('monthsBetween', () => {
  it('counts a payment on the same day of each month', () => {
    expect(monthsBetween('2026-03-15', '2026-03-15')).toBe(0);
    expect(monthsBetween('2026-03-15', '2026-04-14')).toBe(0);
    expect(monthsBetween('2026-03-15', '2026-04-15')).toBe(1);
    expect(monthsBetween('2026-03-15', '2026-06-20')).toBe(3);
    expect(monthsBetween('2025-11-10', '2026-02-10')).toBe(3); // across a year end
  });

  it('uses the last day of a short month', () => {
    expect(monthsBetween('2026-01-31', '2026-02-27')).toBe(0);
    expect(monthsBetween('2026-01-31', '2026-02-28')).toBe(1);
    expect(monthsBetween('2026-01-31', '2026-03-30')).toBe(1); // March has a 31st
    expect(monthsBetween('2026-01-31', '2026-03-31')).toBe(2);
    expect(monthsBetween('2026-08-31', '2026-09-30')).toBe(1);
  });

  it('handles leap years', () => {
    expect(monthsBetween('2024-01-31', '2024-02-28')).toBe(0); // Feb 29 exists in 2024
    expect(monthsBetween('2024-01-31', '2024-02-29')).toBe(1);
    expect(monthsBetween('2024-02-29', '2025-02-28')).toBe(12);
    expect(monthsBetween('2024-02-29', '2024-03-28')).toBe(0);
    expect(monthsBetween('2024-02-29', '2024-03-29')).toBe(1);
  });

  it('is 0 backwards in time or for an unreadable date', () => {
    expect(monthsBetween('2026-05-01', '2026-01-01')).toBe(0);
    expect(monthsBetween('', '2026-01-01')).toBe(0);
    expect(monthsBetween('garbage', '2026-01-01')).toBe(0);
  });
});

describe('monthAfter', () => {
  it('names the month a payoff lands in', () => {
    expect(monthAfter('2026-11-28', 1)).toBe('2026-12');
    expect(monthAfter('2026-11-28', 52)).toBe('2031-03');
    expect(monthAfter('bad', 3)).toBeNull();
  });
});

describe('yearlyPaydown', () => {
  it('gives each plan year its end balance and the payments made in it', () => {
    const y = yearlyPaydown(P, APR, M, 7);
    for (let k = 0; k < 4; k++) {
      expect(y.endBalance[k]).toBeCloseTo(closedForm(12 * (k + 1)), 6);
      expect(y.paid[k]).toBeCloseTo(12 * M, 6);
    }
    expect(y.endBalance[4]).toBe(0);
    expect(y.paid[4]).toBeCloseTo(12 * M, 4); // the 60th payment clears it
    expect(y.paid[5]).toBe(0);
    expect(y.paid[6]).toBe(0);
    expect(y.payoffMonths).toBe(60);
  });

  it('keeps paying and keeps growing when the payment never covers the interest', () => {
    const y = yearlyPaydown(10_000, 12, 60, 3);
    expect(y.payoffMonths).toBeNull();
    expect(y.endBalance[0]).toBeGreaterThan(10_000);
    expect(y.endBalance[2]).toBeGreaterThan(y.endBalance[1]);
    expect(y.paid).toEqual([720, 720, 720]);
  });

  it('reports a payoff past the horizon', () => {
    expect(yearlyPaydown(P, APR, M, 2).payoffMonths).toBe(60);
  });
});

describe('isLiabilityType', () => {
  it('accepts the listed types only', () => {
    expect(isLiabilityType('auto_loan')).toBe(true);
    expect(isLiabilityType('mortgage')).toBe(false);
    expect(isLiabilityType(null)).toBe(false);
  });
});
