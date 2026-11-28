import { describe, it, expect } from 'vitest';
import { monthsBetween, coefficientOfVariation, qualifiesAsFlexible, inFlexibleRecurringScope, fuzzyNameKey, classifySuggestion, monthlyCost, itemsFrom, merchantKey, type MerchantGroup, type RecurringContext } from './recurring.js';

describe('monthsBetween', () => {
  it('counts whole months between two YYYY-MM keys', () => {
    expect(monthsBetween('2024-01', '2024-01')).toBe(0);
    expect(monthsBetween('2024-01', '2024-12')).toBe(11);
    expect(monthsBetween('2023-06', '2024-06')).toBe(12);
  });
  it('is signed (negative when the second month is earlier)', () => {
    expect(monthsBetween('2024-06', '2023-06')).toBe(-12);
  });
});

describe('coefficientOfVariation', () => {
  it('treats fewer than two points as perfectly consistent', () => {
    expect(coefficientOfVariation([])).toBe(0);
    expect(coefficientOfVariation([42])).toBe(0);
  });
  it('is 0 for identical values', () => {
    expect(coefficientOfVariation([10, 10, 10])).toBe(0);
  });
  it('returns std-dev divided by mean for varying values', () => {
    // mean 15, population std-dev 5 → CV ≈ 0.333
    expect(coefficientOfVariation([10, 20])).toBeCloseTo(1 / 3, 5);
  });
  it('returns 1 when the mean is zero', () => {
    expect(coefficientOfVariation([-5, 5])).toBe(1);
  });
});

describe('inFlexibleRecurringScope', () => {
  it('includes optimizable-fee categories', () => {
    expect(inFlexibleRecurringScope('Equinox', 'Fitness')).toBe(true);
    expect(inFlexibleRecurringScope('Some App', 'Subscriptions')).toBe(true);
    expect(inFlexibleRecurringScope('Red Cross', 'Charity')).toBe(true);
    // Recurring household services (maid, landscaping, pool, pest, …).
    expect(inFlexibleRecurringScope('Blue Wave Pool Service', 'Home Services')).toBe(true);
    expect(inFlexibleRecurringScope('Merry Maids', 'Home Services')).toBe(true);
  });
  it('excludes habitual day-to-day spending categories', () => {
    expect(inFlexibleRecurringScope('Whole Foods Market', 'Groceries')).toBe(false);
    expect(inFlexibleRecurringScope('Pizza Hut', 'Restaurants & Bars')).toBe(false);
    expect(inFlexibleRecurringScope('Starbucks', 'Coffee Shops')).toBe(false);
    expect(inFlexibleRecurringScope('Uber Trip', 'Taxi & Ride Shares')).toBe(false);
  });
  it('still includes a named subscription mis-filed under an out-of-scope category', () => {
    expect(inFlexibleRecurringScope('Netflix', 'Entertainment & Recreation')).toBe(true);
    expect(inFlexibleRecurringScope('Spotify', 'Personal')).toBe(true);
  });
});

describe('qualifiesAsFlexible', () => {
  const m = (entries: Record<string, number[]>) => new Map(Object.entries(entries));

  describe('known subscriptions (loosest bar: 2+ months, CV < 0.40)', () => {
    it('accepts a consistent 2-month subscription', () => {
      expect(qualifiesAsFlexible('Netflix', m({ '2024-01': [15.99], '2024-02': [15.99] }))).toBe(true);
    });
    it('rejects a single month', () => {
      expect(qualifiesAsFlexible('Netflix', m({ '2024-01': [15.99] }))).toBe(false);
    });
    it('rejects wildly varying amounts', () => {
      expect(qualifiesAsFlexible('Netflix', m({ '2024-01': [15], '2024-02': [100] }))).toBe(false);
    });
  });

  describe('general services (3+ months, CV < 0.25, fill ≥ 0.35)', () => {
    it('accepts a steady monthly service', () => {
      expect(qualifiesAsFlexible('Acme Services Co', m({ '2024-01': [30], '2024-02': [30], '2024-03': [30] }))).toBe(true);
    });
    it('accepts quarterly billing (fill ≈ 0.43)', () => {
      expect(qualifiesAsFlexible('Acme Services Co', m({ '2024-01': [30], '2024-04': [30], '2024-07': [30] }))).toBe(true);
    });
    it('rejects scattered one-offs spread thinly over a long span', () => {
      expect(qualifiesAsFlexible('Acme Services Co', m({ '2024-01': [30], '2024-07': [30], '2025-01': [30] }))).toBe(false);
    });
    it('rejects fewer than three months', () => {
      expect(qualifiesAsFlexible('Acme Services Co', m({ '2024-01': [30], '2024-02': [30] }))).toBe(false);
    });
  });

  describe('home services tier (3+ months, CV < 0.55, fill ≥ 0.50)', () => {
    it('accepts a variable-amount recurring service (seasonal landscaping)', () => {
      // CV ≈ 0.33 — would fail the general 0.25 bar, passes as Home Services.
      expect(qualifiesAsFlexible('Donaldson Landscaping',
        m({ '2024-04': [76], '2024-05': [76], '2024-06': [38], '2024-07': [38] }), 'Home Services')).toBe(true);
    });
    it('accepts a monthly pool service with occasional repair spikes', () => {
      // CV ≈ 0.46 — passes only under the relaxed Home Services tier.
      expect(qualifiesAsFlexible('Pool Pros',
        m({ '2024-01': [149], '2024-02': [407], '2024-03': [149], '2024-04': [278], '2024-05': [155], '2024-06': [149] }), 'Home Services')).toBe(true);
    });
    it('still rejects a one-off job (single month)', () => {
      expect(qualifiesAsFlexible('A1 Plumbing', m({ '2024-03': [850] }), 'Home Services')).toBe(false);
    });
    it('the same variable pattern fails without the Home Services category', () => {
      expect(qualifiesAsFlexible('Donaldson Landscaping',
        m({ '2024-04': [76], '2024-05': [76], '2024-06': [38], '2024-07': [38] }))).toBe(false);
    });
  });

  describe('retail merchants (strictest bar: 4+ months, CV < 0.08, fill ≥ 0.80)', () => {
    it('accepts an identically-billed monthly fee', () => {
      expect(qualifiesAsFlexible('Amazon', m({
        '2024-01': [14.99], '2024-02': [14.99], '2024-03': [14.99], '2024-04': [14.99],
      }))).toBe(true);
    });
    it('rejects irregular shopping', () => {
      expect(qualifiesAsFlexible('Amazon', m({ '2024-01': [50], '2024-04': [120], '2024-09': [30] }))).toBe(false);
    });
  });
});

describe('monthlyCost (amortize annual fees)', () => {
  const m = (obj: Record<string, number[]>) => new Map(Object.entries(obj));
  it('keeps a steady monthly bill as its per-month amount', () => {
    const r = monthlyCost(m({ '2024-01': [50], '2024-02': [50], '2024-03': [50] }), 'Some Sub');
    expect(r.annual).toBe(false);
    expect(r.monthlyAvg).toBe(50);
  });
  it('amortizes a yearly-cadence charge across 12 months', () => {
    // Two $480 charges ~12 months apart ⇒ $40/mo, flagged annual.
    const r = monthlyCost(m({ '2024-02': [480], '2025-02': [480] }), 'Membership');
    expect(r.annual).toBe(true);
    expect(r.monthlyAvg).toBeCloseTo(40, 5);
  });
  it('amortizes a single annual-named charge via its name', () => {
    const r = monthlyCost(m({ '2026-01': [600] }), 'Annual Fee');
    expect(r.annual).toBe(true);
    expect(r.monthlyAvg).toBeCloseTo(50, 5);
  });
  it('does not treat a single un-named charge as annual', () => {
    const r = monthlyCost(m({ '2026-01': [600] }), 'Random Vendor');
    expect(r.annual).toBe(false);
    expect(r.monthlyAvg).toBe(600);
  });
  it('spreads a quarterly bill over its cycle instead of reporting the per-bill amount', () => {
    // $300 billed Jan/Apr/Jul/Oct = $1200 over (9 + 3) months = $100/mo (not $300).
    const r = monthlyCost(m({ '2025-01': [300], '2025-04': [300], '2025-07': [300], '2025-10': [300] }), 'Water Utility');
    expect(r.annual).toBe(false);
    expect(r.monthlyAvg).toBeCloseTo(100, 5);
  });
  it('spreads a semiannual bill over its cycle', () => {
    const r = monthlyCost(m({ '2025-01': [600], '2025-07': [600] }), 'Insurance');
    expect(r.annual).toBe(false);
    expect(r.monthlyAvg).toBeCloseTo(100, 5); // 1200 / (6 + 6)
  });
  it('leaves a monthly bill with a skipped month on the per-billed-month average', () => {
    const r = monthlyCost(m({ '2025-01': [50], '2025-02': [50], '2025-04': [50] }), 'Some Sub');
    expect(r.monthlyAvg).toBe(50); // gaps of 1 and 2 months: still a monthly bill
  });
  it('sums several annual fees within one year, then divides by 12', () => {
    // e.g. multiple card annual fees billed close together: $495+$95+$89=$679/yr.
    const r = monthlyCost(m({ '2026-03': [495, 95], '2026-04': [89] }), 'Annual Fee');
    expect(r.annual).toBe(true);
    expect(r.monthlyAvg).toBeCloseTo(679 / 12, 5);
  });
});

describe('monthlyCost by cadence (bills billed more often than monthly)', () => {
  // Charges every `step` days from `start`, `n` of them, grouped by month as
  // loadContext groups them; returns the byMonth map and the dates.
  const run = (start: string, step: number, n: number, amount: number, skip: number[] = []) => {
    const byMonth = new Map<string, number[]>();
    const dates: string[] = [];
    for (let i = 0; i < n; i++) {
      if (skip.includes(i)) continue;
      const d = new Date(Date.parse(start + 'T00:00:00Z') + i * step * 86400_000).toISOString().slice(0, 10);
      dates.push(d);
      byMonth.set(d.slice(0, 7), [...(byMonth.get(d.slice(0, 7)) ?? []), amount]);
    }
    return { byMonth, dates };
  };
  it('weekly: the sanity test\'s $25 dog walker, every Monday Sep 7 to Nov 23', () => {
    const { byMonth, dates } = run('2026-09-07', 7, 12, 25);
    const r = monthlyCost(byMonth, 'PAWS DOG WALKING', dates);
    expect(r.annual).toBe(false);
    expect(r.monthlyAvg).toBeCloseTo((25 * 52) / 12, 5); // $108.33 a month (was $100)
    expect(r.monthlyAvg * 12).toBeCloseTo(1300, 5);      // $1,300 a year (was $1,200)
  });
  it('every two weeks', () => {
    const { byMonth, dates } = run('2026-01-02', 14, 10, 80);
    expect(monthlyCost(byMonth, 'Cleaner', dates).monthlyAvg).toBeCloseTo((80 * 26) / 12, 5);
  });
  it('weekly with one skipped week is still weekly', () => {
    const { byMonth, dates } = run('2026-09-07', 7, 12, 25, [5]);
    expect(monthlyCost(byMonth, 'PAWS DOG WALKING', dates).monthlyAvg).toBeCloseTo((25 * 52) / 12, 5);
  });
  it('monthly, quarterly and annual bills keep exactly their month-based figures when dates are given', () => {
    const m = (obj: Record<string, number[]>) => new Map(Object.entries(obj));
    const monthly = m({ '2024-01': [50], '2024-02': [50], '2024-03': [50] });
    expect(monthlyCost(monthly, 'Some Sub', ['2024-01-15', '2024-02-15', '2024-03-15'])).toEqual(monthlyCost(monthly, 'Some Sub'));
    const quarterly = m({ '2025-01': [300], '2025-04': [300], '2025-07': [300], '2025-10': [300] });
    expect(monthlyCost(quarterly, 'Water Utility', ['2025-01-10', '2025-04-10', '2025-07-10', '2025-10-10']).monthlyAvg).toBeCloseTo(100, 5);
    const annual = m({ '2025-11': [120], '2026-11': [120] });
    const r = monthlyCost(annual, 'ACME CLOUD PLAN', ['2025-11-24', '2026-11-24']);
    expect(r.annual).toBe(true);
    expect(r.monthlyAvg).toBeCloseTo(10, 5); // the tester's annual $120 item at $10 a month
  });
  it('a monthly bill that posts twice a few days apart stays monthly', () => {
    const m = new Map(Object.entries({ '2026-01': [20, 20], '2026-02': [20, 20], '2026-03': [20, 20] }));
    const dates = ['2026-01-01', '2026-01-03', '2026-02-01', '2026-02-03', '2026-03-01', '2026-03-03'];
    expect(monthlyCost(m, 'Phone Lines', dates)).toEqual(monthlyCost(m, 'Phone Lines'));
  });
});

describe('fuzzyNameKey (same-merchant-different-spelling)', () => {
  it('collapses digits, punctuation and noise tokens', () => {
    // The motivating case: a service split across two spellings.
    expect(fuzzyNameKey('Maid Dallas')).toBe(fuzzyNameKey('Maid 4 Dallas'));
    expect(fuzzyNameKey('Maid Dallas')).toBe('dallas maid');
  });
  it('is order-independent and drops generic suffixes', () => {
    expect(fuzzyNameKey('Dallas Maid Services LLC')).toBe(fuzzyNameKey('maid dallas'));
  });
  it('keeps genuinely different merchants apart', () => {
    expect(fuzzyNameKey('Blue Oasis Pools')).not.toBe(fuzzyNameKey('Pool Pros'));
  });
  it('returns empty when nothing distinctive remains (never merged)', () => {
    expect(fuzzyNameKey('LLC')).toBe('');
    expect(fuzzyNameKey('Payment 12345')).toBe('');
  });
});

describe('classifySuggestion (locale-agnostic edge-case triage)', () => {
  const base = { canonicalCategory: 'Home Services', categoryLabel: 'Home Services', payee: 'Acme', mergedNames: 1 };
  it('flags a repeated-but-irregular merchant as a medium-confidence suggestion', () => {
    const v = classifySuggestion({ ...base, distinctMonths: 2 });
    expect(v?.confidence).toBe('medium');
  });
  it('explains a merged split-name suggestion', () => {
    const v = classifySuggestion({ ...base, distinctMonths: 2, mergedNames: 2 });
    expect(v?.confidence).toBe('medium');
    expect(v?.reason).toMatch(/different names/i);
  });
  it('suggests a single charge in a bill-like category (the Maid Dallas case)', () => {
    const v = classifySuggestion({ ...base, distinctMonths: 1 });
    expect(v?.confidence).toBe('low');
  });
  it('does NOT suggest a one-off in a category that is commonly a one-off', () => {
    expect(classifySuggestion({
      distinctMonths: 1, canonicalCategory: 'Entertainment & Recreation',
      categoryLabel: 'Entertainment & Recreation', payee: 'Some Concert', mergedNames: 1,
    })).toBeNull();
  });
  it('still suggests a single charge from a named subscription out of a bill category', () => {
    const v = classifySuggestion({
      distinctMonths: 1, canonicalCategory: 'Entertainment & Recreation',
      categoryLabel: 'Entertainment & Recreation', payee: 'Netflix', mergedNames: 1,
    });
    expect(v?.confidence).toBe('low');
  });
});

describe('itemsFrom: user-added items keep the charges we have for them', () => {
  // Two donations four months apart: not regular enough to be detected, which is
  // exactly what the "possibly recurring" box offers for confirmation.
  const txns = [
    { date: '2025-11-03', amount: 50, account: 'Checking', payee: 'RED CROSS DONATION' },
    { date: '2026-03-03', amount: 50, account: 'Checking', payee: 'RED CROSS DONATION' },
  ];
  const group: MerchantGroup = {
    payee: 'RED CROSS DONATION', category: 'Charity',
    byMonth: new Map([['2025-11', [50]], ['2026-03', [50]]]), txns,
    lastDate: '2026-03-03', lastAmount: 50,
  };
  const ctx = (key: string, manualKey: string): RecurringContext => ({
    groups: new Map([[key, group]]),
    hidden: new Set(),
    manualRows: [{ merchant: manualKey, hidden: 0, manual: 1, payee: 'RED CROSS DONATION', category: 'Charity', amount: 12.5, is_fixed: 0 }],
    amountOverrides: new Map(),
    catLabeler: { label: (c: string) => c },
  });

  it('a confirmed suggestion shows its last charge and history, at the amount the user confirmed', () => {
    const mk = merchantKey('RED CROSS DONATION');
    const [item] = itemsFrom(ctx(mk, mk));
    expect(item.manual).toBe(true);
    expect(item.monthlyAvg).toBe(12.5);
    expect(item.lastAmount).toBe(50);
    expect(item.lastDate).toBe('2026-03-03');
    expect(item.occurrences).toBe(2);
    expect(item.transactions).toHaveLength(2);
  });

  it('matches the charges by payee when the feed keyed the merchant differently', () => {
    const [item] = itemsFrom(ctx('some-other-feed-key', merchantKey('RED CROSS DONATION')));
    expect(item.transactions).toHaveLength(2);
    expect(item.lastAmount).toBe(50);
  });

  it('an item with no charges at all still reads as added by hand', () => {
    const c = ctx('k', 'k');
    c.groups = new Map();
    const [item] = itemsFrom(c);
    expect(item.transactions).toEqual([]);
    expect(item.occurrences).toBe(0);
    expect(item.lastAmount).toBe(12.5);
  });
});
