import { describe, it, expect } from 'vitest';
import { startingPools, takeHomeFromGross, grossFromTakeHome, looksLikeTakeHome, forecastManual, type TakeHomeTax } from './forecastInputs.ts';
import { runForecastSim, type SimInput } from './forecastSim.ts';

describe('startingPools', () => {
  it('demo household: Roth stays at its accounts, coins and I Bonds less the card go to taxable', () => {
    // Accounts: taxable 253,750.73, Roth 146,652.20. Outside them: coins 8,200 and
    // I Bonds 15,000 (no rate), card −2,842. Liquid total 420,760.93.
    const buckets = { taxable: 253750.73, pretax: 0, roth: 146652.2, hsa: 0, college: 0 };
    const liquid = 253750.73 + 146652.2 + 8200 + 15000 - 2842;
    const r = startingPools(buckets, liquid);
    expect(r.pools.roth).toBeCloseTo(146652.2, 6);   // (before: 154,109, scaled ×1.0508)
    expect(r.pools.taxable).toBeCloseTo(253750.73 + 20358, 6);
    expect(r.outsideAccounts).toBeCloseTo(20358, 6);
    expect(r.debtBeyondTaxable).toBe(0);
    const p = r.pools;
    expect(p.taxable + p.pretax + p.roth + p.hsa + p.college).toBeCloseTo(liquid, 6); // total unchanged
  });

  it('a household with only a Roth and a card debt: taxable floors at zero and the rest comes out of the Roth', () => {
    // Roth 50,000, card −3,000 → liquid 47,000. No taxable account to take the debt.
    const r = startingPools({ taxable: 0, pretax: 0, roth: 50000, hsa: 0, college: 0 }, 47000);
    expect(r.pools.taxable).toBe(0);
    expect(r.debtBeyondTaxable).toBeCloseTo(3000, 6);
    expect(r.pools.roth).toBeCloseTo(47000, 6);
  });

  it('spreads debt beyond the taxable accounts over the other buckets in proportion', () => {
    // Taxable 1,000, pre-tax 30,000, Roth 10,000; a 5,000 card → liquid 36,000.
    const r = startingPools({ taxable: 1000, pretax: 30000, roth: 10000, hsa: 0, college: 0 }, 36000);
    expect(r.pools.taxable).toBe(0);
    expect(r.debtBeyondTaxable).toBeCloseTo(4000, 6);
    expect(r.pools.pretax).toBeCloseTo(27000, 6);
    expect(r.pools.roth).toBeCloseTo(9000, 6);
  });

  it('no accounts at all: everything is taxable', () => {
    const r = startingPools({ taxable: 0, pretax: 0, roth: 0, hsa: 0, college: 0 }, 23200);
    expect(r.pools).toEqual({ taxable: 23200, pretax: 0, roth: 0, hsa: 0, college: 0 });
    expect(r.debtBeyondTaxable).toBe(0);
  });

  it('leaves the buckets alone when everything is in accounts', () => {
    const b = { taxable: 1000, pretax: 2000, roth: 3000, hsa: 400, college: 500 };
    expect(startingPools(b, 6900).pools).toEqual(b);
  });
});

describe('gross pay from take-home deposits', () => {
  const base: TakeHomeTax = { mode: 'brackets', effTaxRate: 0.2, filing: 'single', stateRate: 0, year: 2026, infl: 0.03, age65Count: 0 };

  it('demo: $74,892 of deposits is about $93,905 gross under the 2026 single brackets', () => {
    const g = grossFromTakeHome(74892, base)!;
    expect(g).toBeGreaterThan(93800);
    expect(g).toBeLessThan(94000);
    expect(takeHomeFromGross(g, base)).toBeCloseTo(74892, 0);
  });

  // Gross up, then let the simulation itself tax that pay for one working year:
  // the cash left must be the take-home, within a dollar.
  const simTakeHome = (gross: number, t: TakeHomeTax, partner = false) => {
    const input: SimInput = {
      A: {
        endAge: 40, annualSpending: 0, eduInflation: 0,
        collegeStartAge: 18, collegeYears: 4, collegeCostPerYear: 0,
        gradStartAge: 22, gradYears: 2, gradCostPerYear: 0, gradCoverage: 0,
        effTaxRate: t.effTaxRate, investReturn: 0, volatility: 0, realEstateGrowth: 0, retireTaxRate: 0,
      },
      currentAge0: 40, infl: t.infl, costPerKid: 0, kidIndependentAge: 18, kidAges: [], events: [],
      earners: [
        { currentAge: 40, income: gross, retireAge: 65, raisePct: 0, ssEnabled: false, ssClaimAge: 67, ssAnnual: 0, enabled: true },
        // A partner on the joint return who earns nothing.
        ...(partner ? [{ currentAge: 40, income: 0, retireAge: 40, raisePct: 0, ssEnabled: false, ssClaimAge: 67, ssAnnual: 0, enabled: true }] : []),
      ],
      pools0: { taxable: 0, pretax: 0, roth: 0, hsa: 0, college: 0 },
      contribByBucket: { taxable: 0, pretax: 0, roth: 0, hsa: 0, college: 0 },
      baseRE: 0, hsaLast: true, collegeOn: false, gradOn: false, spendingAdjust: 1, runs: 1, yearNow: t.year,
      ...(t.mode === 'brackets' ? { tax: { mode: 'brackets', filing: t.filing, stateRate: t.stateRate, conversions: null } } : {}),
    };
    return runForecastSim(input).bands[0].invP50;
  };

  const cases: [string, TakeHomeTax][] = [
    ['flat 22%', { ...base, mode: 'flat', effTaxRate: 0.22 }],
    ['brackets, single', base],
    ['brackets, single, 5% state', { ...base, stateRate: 0.05 }],
    ['brackets, joint', { ...base, filing: 'joint' }],
    ['brackets, joint, 4% state', { ...base, filing: 'joint', stateRate: 0.04 }],
  ];
  for (const [name, t] of cases) {
    for (const takeHome of [30000, 74892, 250000]) {
      it(`${name}: grossing up $${takeHome} and taxing it in the model returns it within a dollar`, () => {
        const g = grossFromTakeHome(takeHome, t)!;
        expect(g).toBeGreaterThan(takeHome);
        expect(Math.abs(takeHomeFromGross(g, t) - takeHome)).toBeLessThan(1);
        expect(Math.abs(simTakeHome(g, t, t.filing === 'joint') - takeHome)).toBeLessThan(1);
      });
    }
  }

  it('flat mode is take-home ÷ (1 − rate)', () => {
    expect(grossFromTakeHome(78000, { ...base, mode: 'flat', effTaxRate: 0.22 })!).toBeCloseTo(100000, 2);
  });

  it('has no answer at a flat rate of 100%, and zero take-home is zero gross', () => {
    expect(grossFromTakeHome(50000, { ...base, mode: 'flat', effTaxRate: 1 })).toBeNull();
    expect(grossFromTakeHome(0, base)).toBe(0);
  });
});

describe('looksLikeTakeHome', () => {
  it('flags a saved income within 1% of the deposits', () => {
    expect(looksLikeTakeHome(74892, 74892)).toBe(true);
    expect(looksLikeTakeHome(75600, 74892)).toBe(true);
    expect(looksLikeTakeHome(93900, 74892)).toBe(false);
    expect(looksLikeTakeHome(74892, 0)).toBe(false);
  });
});

describe('forecastManual', () => {
  const car = { name: 'Car loan', balance: 14_200, interest_rate: 5.9, monthly_payment: 412 };
  it('pays a debt with a payment down on its schedule, outside the pools', () => {
    const m = forecastManual([{ value: 15_000, interest_rate: 4 }], [car]);
    expect(m.debts).toEqual([{ balance: 14_200, aprPct: 5.9, payment: 412 }]);
    expect(m.rated).toEqual([{ value: 15_000, rate: 0.04 }]);
    expect(m.sleeveTotal).toBe(15_000);
    expect(m.debtOwed).toBe(14_200);
    expect(m.payoffs).toEqual([{ name: 'Car loan', months: 38 }]);
  });

  it('keeps a debt without a payment as it was: compounding at its APR, or in the pools', () => {
    const m = forecastManual([], [
      { name: 'Medical bill', balance: 1_500, interest_rate: 8, monthly_payment: null },
      { name: 'Loan from a sibling', balance: 2_500, interest_rate: null, monthly_payment: 0 },
    ]);
    expect(m.rated).toEqual([{ value: -1_500, rate: 0.08 }]);
    expect(m.debts).toEqual([]);
    expect(m.sleeveTotal).toBe(-1_500);
    expect(m.debtOwed).toBe(0);
  });

  it('a payment below the interest has no payoff', () => {
    expect(forecastManual([], [{ name: 'x', balance: 10_000, interest_rate: 12, monthly_payment: 60 }]).payoffs)
      .toEqual([{ name: 'x', months: null }]);
  });
});
