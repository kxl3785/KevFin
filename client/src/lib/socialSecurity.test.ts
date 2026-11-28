import { describe, it, expect } from 'vitest';
import { ssClaimFactor, ssPaidAnnual, ssToFullAge, earnersAtFullAge, clampClaimAge, ssBestClaimAge, ssEstimateAtFullAge } from './socialSecurity.ts';
import { runForecastSim, type SimInput } from './forecastSim.ts';
import { padEarners, DEFAULT_EARNERS, type Earner } from './forecastConfig.ts';
import { normalizeSettings } from './forecastScenarios.ts';

describe('ssClaimFactor', () => {
  it('is 70% at 62, 100% at 67 and 124% at 70', () => {
    expect(ssClaimFactor(62)).toBeCloseTo(0.70, 10);
    expect(ssClaimFactor(64)).toBeCloseTo(0.80, 10);
    expect(ssClaimFactor(67)).toBe(1);
    expect(ssClaimFactor(70)).toBeCloseTo(1.24, 10);
    expect(ssClaimFactor(50)).toBe(0.70);
    expect(ssClaimFactor(80)).toBe(1.24);
  });
});

describe('the benefit at 67', () => {
  it('pays the benefit at 67 scaled by the claim age: $36,000 at 67 is $44,640 at 70', () => {
    expect(ssPaidAnnual({ ssAnnual: 36000, ssClaimAge: 70, ssAtFra: true })).toBeCloseTo(44640, 6);
    expect(ssPaidAnnual({ ssAnnual: 36000, ssClaimAge: 62, ssAtFra: true })).toBeCloseTo(25200, 6);
    // A plan from before (no flag) still holds the amount paid.
    expect(ssPaidAnnual({ ssAnnual: 36000, ssClaimAge: 70 })).toBe(36000);
  });
  it('converts a saved earner once, paying the same amount', () => {
    const old = { ssAnnual: 40300, ssClaimAge: 70 };
    const c = ssToFullAge(old);
    expect(c.ssAtFra).toBe(true);
    expect(c.ssAnnual).toBeCloseTo(32500, 6);
    expect(ssPaidAnnual(c)).toBeCloseTo(40300, 6);
    expect(ssToFullAge(c)).toBe(c); // never twice
    const list = [c, { ...c }];
    expect(earnersAtFullAge(list)).toBe(list);
  });
  it('the defaults are already stated at 67', () => {
    expect(padEarners(DEFAULT_EARNERS)).toBe(DEFAULT_EARNERS);
  });
});

// The tester's demo case: a plan saved with "claim at 70, $40,300" (the old
// Apply). Its forecast must not move when it is converted, and afterwards the
// claim age moves the amount by the factors.
describe('converting a saved plan keeps its forecast', () => {
  const legacy = { ...DEFAULT_EARNERS[0], ssClaimAge: 70, ssAnnual: 40300 } as Earner;
  delete (legacy as { ssAtFra?: boolean }).ssAtFra;
  const input = (earners: Earner[]): SimInput => ({
    A: {
      endAge: 90, annualSpending: 50000, eduInflation: 0,
      collegeStartAge: 18, collegeYears: 4, collegeCostPerYear: 0,
      gradStartAge: 22, gradYears: 2, gradCostPerYear: 0, gradCoverage: 0,
      effTaxRate: 0.2, investReturn: 0.06, volatility: 0.15, realEstateGrowth: 0, retireTaxRate: 0.12,
    },
    currentAge0: 60, infl: 0.03, costPerKid: 0, kidIndependentAge: 18, kidAges: [], events: [],
    earners: earners.map(e => ({ ...e, currentAge: 60, retireAge: 63 })),
    pools0: { taxable: 600000, pretax: 400000, roth: 0, hsa: 0, college: 0 },
    contribByBucket: { taxable: 0, pretax: 0, roth: 0, hsa: 0, college: 0 },
    baseRE: 0, hsaLast: true, collegeOn: false, gradOn: false, spendingAdjust: 1, runs: 200, yearNow: 2026,
  });

  it('gives the same result before and after', () => {
    const before = runForecastSim(input([legacy]));
    const converted = padEarners([legacy, DEFAULT_EARNERS[1]]);
    expect(converted[0].ssAtFra).toBe(true);
    expect(converted[0].ssAnnual).toBeCloseTo(32500, 6);
    const after = runForecastSim(input([converted[0]]));
    expect(after.successPct).toBe(before.successPct);
    after.bands.forEach((b, i) => {
      expect(b.p50).toBeCloseTo(before.bands[i].p50, 4);
      expect(b.p10).toBeCloseTo(before.bands[i].p10, 4);
      expect(b.income).toBeCloseTo(before.bands[i].income, 4);
    });
  });

  it('a saved scenario converts the same way', () => {
    const s = normalizeSettings({ assumptions: {}, earners: [legacy] });
    expect(s?.earners[0].ssAtFra).toBe(true);
    expect(ssPaidAnnual(s!.earners[0])).toBeCloseTo(40300, 6);
  });

  it('after converting, the claim age moves the amount by the factors', () => {
    const c = padEarners([legacy])[0];
    // At 64 instead: 32,500 × 0.80.
    const at64 = { ...c, ssClaimAge: 64 };
    expect(ssPaidAnnual(at64)).toBeCloseTo(26000, 6);
    const r70 = runForecastSim(input([c]));
    const r67 = runForecastSim(input([{ ...c, ssClaimAge: 67 }]));
    const age = (r: ReturnType<typeof runForecastSim>, a: number) => r.bands.find(b => b.age === a)!;
    // At 75 both claim ages are paying; the income ratio is 1.24.
    expect(age(r70, 75).income / age(r67, 75).income).toBeCloseTo(1.24, 4);
  });
});

describe('claim age, best age and estimate', () => {
  it('keeps the claim age to 62–70 with a note', () => {
    expect(clampClaimAge(50)).toEqual({ value: 62, note: expect.stringContaining('62') });
    expect(clampClaimAge(80)).toEqual({ value: 70, note: expect.stringContaining('70') });
    expect(clampClaimAge(66.4)).toEqual({ value: 66, note: null });
  });
  it('best age collects the most by the plan end, whatever the benefit', () => {
    expect(ssBestClaimAge(90).best).toBe(70);
    expect(ssBestClaimAge(75).best).toBeLessThan(70);
  });
  it('estimates the benefit at 67 from pay with the 2026 bend points', () => {
    // AIME 15,000: 0.9 × 1,286 + 0.32 × (7,749 − 1,286) + 0.15 × (15,000 − 7,749) = $4,313.20 a month.
    expect(ssEstimateAtFullAge(180000, 2026)).toBe(51800);
  });
});
