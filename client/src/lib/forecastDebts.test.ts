import { describe, it, expect } from 'vitest';
import { runForecastSim, backcastHistory, debtSchedule, type SimInput } from './forecastSim.ts';
import { monthlyMortgagePayment } from './mortgage.ts';
import { HISTORICAL_RETURNS } from './historicalReturns.ts';

// Manual debts with a monthly payment in the Forecast (SimInput.debts): paid down
// on their schedule, held outside the pools, their payments a fixed-dollar part
// of the plan's spending that stops at payoff. All figures are made up.

// Retired (no pay), one taxable pool, 5% a year with no volatility, 3% inflation,
// no tax: every run is the same path, so a band's p50 is that path.
function base(over: Partial<SimInput> = {}): SimInput {
  return {
    A: {
      endAge: 50, annualSpending: 30_000, eduInflation: 0,
      collegeStartAge: 18, collegeYears: 4, collegeCostPerYear: 0,
      gradStartAge: 22, gradYears: 2, gradCostPerYear: 0, gradCoverage: 0,
      effTaxRate: 0, investReturn: 0.05, volatility: 0, realEstateGrowth: 0, retireTaxRate: 0,
    },
    currentAge0: 40, infl: 0.03, costPerKid: 0, kidIndependentAge: 18, kidAges: [], events: [],
    earners: [{ currentAge: 40, income: 0, retireAge: 40, raisePct: 0, ssEnabled: false, ssClaimAge: 67, ssAnnual: 0, enabled: true }],
    pools0: { taxable: 400_000, pretax: 0, roth: 0, hsa: 0, college: 0 },
    contribByBucket: { taxable: 0, pretax: 0, roth: 0, hsa: 0, college: 0 },
    baseRE: 0, hsaLast: true, collegeOn: false, gradOn: false, spendingAdjust: 1, runs: 5, yearNow: 2026,
    ...over,
  };
}

// A 5-year car loan: $20,000 at 6%, the level payment that clears it in 60 months.
const P = monthlyMortgagePayment(20_000, 6, 5);
const carLoan = { balance: 20_000, aprPct: 6, payment: P };

describe('a debt with a payment in the Forecast', () => {
  it('equals a hand-rolled month-by-month loop to the cent (volatility 0)', () => {
    const input = base({ debts: [carLoan] });
    const { bands } = runForecastSim(input);
    // The loop: the debt month by month; the pool grows half a year, pays the
    // year's spending (today's spending less a year of payments, inflated to
    // mid-year, plus the payments actually made), then grows the other half.
    let owed = 20_000, pool = 400_000;
    const h = Math.sqrt(1.05);
    for (let i = 0; i < 11; i++) {
      let paid = 0;
      for (let m = 0; m < 12 && owed > 0; m++) {
        const due = owed * (1 + 0.06 / 12);
        const pay = Math.min(P, due);
        owed = due - pay; paid += pay;
        if (owed < 1e-9) owed = 0;
      }
      const spend = (30_000 - 12 * P) * Math.pow(1.03, i + 0.5) + paid;
      pool = (pool * h - spend) * h;
      expect(bands[i].p50).toBeCloseTo(pool - owed, 2);
      expect(bands[i].debtPayments).toBe(Math.round(paid));
      expect(bands[i].spending).toBe(Math.round(spend));
      expect(bands[i].living).toBe(Math.round(spend));
    }
    expect(bands[5].debtPayments).toBe(0); // paid off in year 5 (index 4)
  });

  it('after payoff, net worth is the same plan without the debt and spending lower by the payment from then on', () => {
    const noInfl = (over: Partial<SimInput>) => base({ infl: 0, ...over });
    const withDebt = runForecastSim(noInfl({ debts: [carLoan] }));
    // The same pools and spending, no debt; from the plan year after payoff
    // (age 45 on), a year of payments less spending (a negative recurring cost).
    const without = runForecastSim(noInfl({ events: [{ type: 'recurring', age: 45, untilAge: 50, amount: -12 * P }] }));
    for (let i = 4; i < withDebt.bands.length; i++) {
      expect(withDebt.bands[i].p50).toBeCloseTo(without.bands[i].p50, 2);
    }
    // Before payoff, the balance still owed is the difference.
    const owed1 = debtSchedule([carLoan], 11).owed[1];
    expect(withDebt.bands[1].p50).toBeCloseTo(without.bands[1].p50 - owed1, 2);
  });

  it('works the same way in the bracket tax model', () => {
    const tax: SimInput['tax'] = { mode: 'brackets', filing: 'single', stateRate: 0.04, conversions: null };
    const withDebt = runForecastSim(base({ infl: 0, tax, debts: [carLoan] }));
    const without = runForecastSim(base({ infl: 0, tax, events: [{ type: 'recurring', age: 45, untilAge: 50, amount: -12 * P }] }));
    expect(withDebt.bands[0].debtPayments).toBe(Math.round(12 * P));
    for (let i = 4; i < withDebt.bands.length; i++) expect(withDebt.bands[i].p50).toBeCloseTo(without.bands[i].p50, 2);
  });

  it('keeps the payment in fixed dollars in a past-markets replay', () => {
    // One replayed start (1990): year 0 earns 1990's stock return and is priced at
    // 1990's mid-year inflation, but the payments stay the dollars they are.
    const y = HISTORICAL_RETURNS.find(h => h.year === 1990)!;
    const r = runForecastSim(base({ infl: 0, debts: [carLoan], returnModel: 'historical', historicalStarts: [1990] }));
    const h = Math.sqrt(1 + y.stocks), f = Math.sqrt(1 + y.inflation);
    const owed0 = debtSchedule([carLoan], 1).owed[0];
    const pool = (400_000 * h - ((30_000 - 12 * P) * f + 12 * P)) * h;
    // Bands restate each replayed year at the plan's inflation (0 here).
    expect(r.bands[0].p50).toBeCloseTo((pool - owed0) / (1 + y.inflation), 2);
  });

  it('leaves a plan with no liabilities exactly as it was', () => {
    const inputs: SimInput[] = [
      base({ A: { ...base().A, volatility: 0.14 }, runs: 40 }),
      base({ tax: { mode: 'brackets', filing: 'single', stateRate: 0.04, conversions: null }, runs: 10 }),
      base({ withdrawal: { kind: 'guardrails', guardrails: { upper: 0.2, lower: 0.2, cut: 0.1, raise: 0.1 }, percent: { rate: 0.04, floor: null, ceiling: null } }, runs: 10 }),
      base({ returnModel: 'historical', historicalData: HISTORICAL_RETURNS }),
    ];
    for (const input of inputs) {
      const plain = runForecastSim(input);
      expect(runForecastSim({ ...input, debts: [] })).toEqual(plain);
      // A debt with no payment or nothing owed is not a paid-down debt.
      expect(runForecastSim({ ...input, debts: [{ balance: 5_000, aprPct: 7, payment: 0 }, { balance: 0, aprPct: 7, payment: 100 }] })).toEqual(plain);
      expect(plain.bands[0]).not.toHaveProperty('debtPayments');
    }
    expect(backcastHistory({ ...base(), debts: [] }, 35)).toEqual(backcastHistory(base(), 35));
  });

  it('keeps growing, and is never paid, when the payment does not cover the interest', () => {
    const shortfall = { balance: 10_000, aprPct: 12, payment: 60 }; // $100 interest a month
    const s = debtSchedule([shortfall], 11);
    expect(s.payoffMonths).toEqual([null]);
    for (let i = 1; i < 11; i++) expect(s.owed[i]).toBeGreaterThan(s.owed[i - 1]);
    expect(s.paid.every(p => p === 720)).toBe(true);
    const { bands } = runForecastSim(base({ infl: 0, debts: [shortfall] }));
    const plain = runForecastSim(base({ infl: 0 }));
    // Spending is unchanged (the payments go on, flat), and net worth falls
    // further behind each year by the growing balance.
    bands.forEach((b, i) => {
      expect(b.debtPayments).toBe(720);
      expect(b.p50).toBeCloseTo(plain.bands[i].p50 - s.owed[i], 2);
    });
  });

  it('keeps debt payments out of what a spending rule trims', () => {
    // $30,000 spending of which $12,000 is debt payments: flexible spending is $18,000.
    const loan = { balance: 50_000, aprPct: 0, payment: 1_000 };
    const r = runForecastSim(base({
      infl: 0, debts: [loan], runs: 1, pools0: { taxable: 300_000, pretax: 0, roth: 0, hsa: 0, college: 0 },
      withdrawal: { kind: 'percentOfPortfolio', guardrails: { upper: 0.2, lower: 0.2, cut: 0.1, raise: 0.1 }, percent: { rate: 0.03, floor: null, ceiling: null } },
    }));
    // Year 0: the rule sets flexible spending to 3% of savings at mid-year
    // (300,000 × √1.05); the $12,000 of payments are on top, untouched.
    const savings = 300_000 * Math.sqrt(1.05);
    expect(r.bands[0].ruleSpending).toBe(Math.round(0.03 * savings + 12_000));
  });

  it('prices the modeled past with the fixed payment and today’s balance', () => {
    const input = base({ debts: [carLoan] });
    const plain = backcastHistory(base(), 38);
    const past = backcastHistory(input, 38);
    // The point at the end of last year is today's: the pools less what is owed.
    expect(past[past.length - 1].p50).toBeCloseTo(400_000 - 20_000, 6);
    expect(plain[plain.length - 1].p50).toBeCloseTo(400_000, 6);
    // A year back, spending was (30,000 − a year of payments) at that year's prices + the payments.
    const f = Math.pow(1.03, -1 + 0.5);
    expect(past[past.length - 1].spending).toBe(Math.round((30_000 - 12 * P) * f + 12 * P));
  });
});
