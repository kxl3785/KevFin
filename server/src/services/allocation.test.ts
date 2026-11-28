import { describe, it, expect } from 'vitest';
import { broadNonEquity, fallbackSector, looksInternational, looksDomesticEquityFund, lookThroughNotice, estimateEligibility, sectorShares, bondHolding, sortBondHoldings, bondRatings, type RatedBondFund } from './allocation.js';

describe('allocation name classification', () => {
  // "Treasury Wine Estates" still matches by name; getAllocation guards that by
  // only applying name rules when quoteType !== 'EQUITY'.
  it('does not treat substring-only matches as commodity funds', () => {
    expect(broadNonEquity('GS', 'Goldman Sachs Group Inc')).toBeNull();
    expect(fallbackSector('GS', 'Goldman Sachs Group Inc', false)).toBe('Cash / Other');
    expect(fallbackSector('SPOIL', 'Spoiler Corp', false)).toBe('Cash / Other');
  });

  it('still classifies real gold / oil / treasury funds', () => {
    expect(broadNonEquity('GLD', 'SPDR Gold Shares')).toBe('Commodities');
    expect(broadNonEquity('USO', 'United States Oil Fund')).toBe('Commodities');
    expect(broadNonEquity('IEF', 'iShares 7-10 Year Treasury Bond ETF')).toBe('Bonds');
    expect(fallbackSector('SGOL', 'abrdn Physical Gold', false)).toBe('Commodities / Alternatives');
    expect(fallbackSector('X', 'US Treasury Fund', false)).toBe('Bonds');
  });
});

describe('country fallback heuristics (funds with no constituent countries)', () => {
  it('treats plain US equity funds as domestic', () => {
    expect(looksDomesticEquityFund('FXAIX', 'Fidelity 500 Index Fund')).toBe(true);
    expect(looksDomesticEquityFund('VTI', 'Vanguard Total Stock Market ETF')).toBe(true);
  });
  it('does not call international or mixed-mandate funds domestic', () => {
    expect(looksInternational('VXUS', 'Vanguard Total International Stock ETF')).toBe(true);
    expect(looksDomesticEquityFund('VXUS', 'Vanguard Total International Stock ETF')).toBe(false);
    expect(looksDomesticEquityFund('VFFVX', 'Vanguard Target Retirement 2055 Fund')).toBe(false);
    expect(looksDomesticEquityFund('VT', 'Vanguard Total World Stock ETF')).toBe(false);
  });
});

describe('lookThroughNotice', () => {
  const issue = { issue: 'no-contact' as const, detail: 'needs an email' };
  it('is reported only when a fund lacked deep holdings and the cause is known', () => {
    expect(lookThroughNotice(true, issue)).toEqual(issue);
    expect(lookThroughNotice(false, issue)).toBeUndefined();
    expect(lookThroughNotice(true, null)).toBeUndefined();
  });
});

describe('bond card "Held in" list', () => {
  const accts = (o: Record<string, number>) => new Map(Object.entries(o).map(([k, v]) => [k, { value: v }]));

  it('spreads a fund\'s bond dollars over its accounts by their share of the position', () => {
    // A 60/40 fund worth $100k: $40k of bonds, held 75/25 in two accounts.
    const h = bondHolding('VBIAX', 'Vanguard Balanced Index', 40_000, 100_000, accts({ Roth: 25_000, '401k': 75_000 }));
    expect(h.value).toBe(40_000);
    expect(h.accounts).toEqual([{ name: '401k', value: 30_000 }, { name: 'Roth', value: 10_000 }]);
    expect(h.accounts.reduce((s, a) => s + a.value, 0)).toBeCloseTo(h.value);
  });

  it('handles a zero-value position without dividing by zero', () => {
    expect(bondHolding('BND', 'Bond', 0, 0, accts({ IRA: 0 })).accounts).toEqual([]);
  });

  it('lists positions largest first', () => {
    const list = sortBondHoldings([
      bondHolding('A', 'a', 5, 5, accts({ x: 5 })),
      bondHolding('B', 'b', 50, 50, accts({ x: 50 })),
      bondHolding('C', 'c', 20, 20, accts({ x: 20 })),
    ]);
    expect(list.map(h => h.symbol)).toEqual(['B', 'C', 'A']);
  });
});

describe('bond card grades and the funds behind each', () => {
  const accts = (o: Record<string, number>) => new Map(Object.entries(o).map(([k, v]) => [k, { value: v }]));
  const fund = (symbol: string, bondValue: number, positionValue: number, accounts: Record<string, number>, ratings: Record<string, number> | null): RatedBondFund =>
    ({ symbol, name: `${symbol} Fund`, bondValue, positionValue, accounts: accts(accounts), ratings });
  const sum = (xs: { value: number }[]) => xs.reduce((s, x) => s + x.value, 0);

  // BND: $60k, all bonds, 70% AAA / 30% AA, held $40k + $20k in two accounts.
  // VBIAX: a $100k 60/40 fund ($40k bonds), 50% AA / 50% BBB, in one account.
  const BND = fund('BND', 60_000, 60_000, { Brokerage: 40_000, Roth: 20_000 }, { AAA: 0.7, AA: 0.3 });
  const VBIAX = fund('VBIAX', 40_000, 100_000, { '401k': 100_000 }, { AA: 0.5, BBB: 0.5 });

  it('lists each grade\'s funds with their dollars at that grade, largest first', () => {
    const grades = bondRatings([BND, VBIAX], 100_000);
    expect(grades.map(g => g.name)).toEqual(['AAA', 'AA', 'BBB']);
    const aa = grades.find(g => g.name === 'AA')!;
    // BND 60k × 30% = 18k; VBIAX 40k × 50% = 20k.
    expect(aa.contributors.map(c => [c.symbol, c.value])).toEqual([['VBIAX', 20_000], ['BND', 18_000]]);
    expect(aa.value).toBeCloseTo(38_000);
    expect(aa.pct).toBeCloseTo(0.38);
    expect(aa.contributors[1].name).toBe('BND Fund');
  });

  it('adds up: contributors to their grade, grades to the total, accounts to each contribution', () => {
    const grades = bondRatings([BND, VBIAX], 100_000);
    for (const g of grades) {
      expect(sum(g.contributors)).toBeCloseTo(g.value);
      for (const c of g.contributors) expect(sum(c.accounts)).toBeCloseTo(c.value);
    }
    expect(sum(grades)).toBeCloseTo(100_000);
    expect(grades.reduce((s, g) => s + g.pct, 0)).toBeCloseTo(1);
    // BND's AAA part, split 2:1 like the position.
    const aaa = grades.find(g => g.name === 'AAA')!.contributors[0];
    expect(aaa.accounts).toEqual([{ name: 'Brokerage', value: 28_000 }, { name: 'Roth', value: 14_000 }]);
    // VBIAX's BBB part: its bond dollars at BBB, all in its one account.
    expect(grades.find(g => g.name === 'BBB')!.contributors[0].accounts).toEqual([{ name: '401k', value: 20_000 }]);
  });

  it('leaves a fund with no published ratings out of every grade, and scales the rest up to all bonds', () => {
    // $25k more in a fund that publishes nothing: rated $100k of $125k.
    const NONE = fund('AOR', 25_000, 60_000, { IRA: 60_000 }, null);
    const EMPTY = fund('XYZ', 5_000, 5_000, { IRA: 5_000 }, {});
    const grades = bondRatings([BND, VBIAX, NONE, EMPTY], 130_000);
    for (const g of grades) {
      expect(g.contributors.some(c => c.symbol === 'AOR' || c.symbol === 'XYZ')).toBe(false);
      expect(sum(g.contributors)).toBeCloseTo(g.value);
      for (const c of g.contributors) expect(sum(c.accounts)).toBeCloseTo(c.value);
    }
    // The bar still covers all $130k, in the rated funds' proportions.
    expect(sum(grades)).toBeCloseTo(130_000);
    expect(grades.find(g => g.name === 'AA')!.pct).toBeCloseTo(0.38);
    expect(grades.find(g => g.name === 'AA')!.value).toBeCloseTo(38_000 * 1.3);
    // "Not rated" only appears when a fund itself reports unrated bonds.
    expect(grades.some(g => g.name === 'Not rated')).toBe(false);
    const own = bondRatings([fund('HYG', 10_000, 10_000, { IRA: 10_000 }, { BB: 0.9, 'Not rated': 0.1 })], 10_000);
    expect(own.find(g => g.name === 'Not rated')!.contributors.map(c => [c.symbol, c.value])).toEqual([['HYG', 1_000]]);
  });

  it('has no grades when no fund publishes ratings, or there are no bonds', () => {
    expect(bondRatings([fund('AOR', 25_000, 60_000, { IRA: 60_000 }, null)], 25_000)).toEqual([]);
    expect(bondRatings([], 0)).toEqual([]);
  });
});

describe('estimateEligibility (which positions "Estimate missing" can price)', () => {
  const base = { isCrypto: false, lotsWithBasis: 0, lotsTotal: 1, estLots: [] as unknown[], hasOverride: false };
  it('a position with no share count or date in the feed cannot be estimated (the demo NVDA)', () => {
    expect(estimateEligibility(base)).toBe('no-lots');
    // Two lots, only one with shares and a date: still not the whole position.
    expect(estimateEligibility({ ...base, lotsTotal: 2, estLots: [{}] })).toBe('no-lots');
  });
  it('every lot with shares and a date is a candidate', () => {
    expect(estimateEligibility({ ...base, lotsTotal: 2, estLots: [{}, {}] })).toBe('candidate');
  });
  it('crypto is never estimated', () => {
    expect(estimateEligibility({ ...base, isCrypto: true, estLots: [{}] })).toBe('crypto');
  });
  it('a position with a basis already needs none', () => {
    expect(estimateEligibility({ ...base, lotsWithBasis: 1 })).toBeNull();
    expect(estimateEligibility({ ...base, hasOverride: true })).toBeNull();
  });
});

describe('sectorShares (sector weights that do not sum to 1)', () => {
  const total = (r: ReturnType<typeof sectorShares>) => r.weights.reduce((s, [, w]) => s + w, 0) + r.rest;
  it('under 1: the weights stay as published and the gap is returned to place in Cash / Other', () => {
    // VTI-like weights summing to 0.99996: $91,651 of it left $3.67 in no sector.
    const r = sectorShares({ technology: 0.35, financial_services: 0.13, healthcare: 0.1, industrials: 0.41996 });
    expect(r.weights.find(([k]) => k === 'technology')![1]).toBe(0.35);
    expect(r.rest).toBeCloseTo(0.00004, 12);
    expect(total(r)).toBeCloseTo(1, 12);
  });
  it('over 1: every weight is scaled down alike, nothing left over', () => {
    const r = sectorShares({ a: 0.6, b: 0.402 });
    expect(r.rest).toBe(0);
    expect(r.weights[0][1]).toBeCloseTo(0.6 / 1.002, 12);
    expect(total(r)).toBeCloseTo(1, 12);
  });
  it('ignores zero, negative and non-finite weights', () => {
    const r = sectorShares({ a: 0.5, b: -0.1, c: NaN, d: 0 });
    expect(r.weights).toEqual([['a', 0.5]]);
    expect(r.rest).toBe(0.5);
  });
});
