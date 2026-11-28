import { describe, it, expect } from 'vitest';
import { ssMonthlyPia, ssEstimateWageBase, SS_PIA_FORMULA } from './taxTables.ts';

// Sanity round 2 (maths F11): the Social Security estimate used 2025's figures.
describe('Social Security benefit formula', () => {
  it('uses the 2026 bend points and wage base', () => {
    expect(SS_PIA_FORMULA[0]).toEqual({ year: 2026, bend1: 1286, bend2: 7749 });
    expect(ssEstimateWageBase(2026)).toBe(184500);
  });

  it('matches SSA\'s worked example for 2026: AIME $14,358 gives a PIA of $4,216.90', () => {
    // 0.9 × 1,286 + 0.32 × (7,749 − 1,286) + 0.15 × (14,358 − 7,749) = 4,216.91 → $4,216.90.
    expect(ssMonthlyPia(14358, 2026)).toBeCloseTo(4216.9, 6);
    // With 2025's bend points ($1,226 / $7,391) it was $4,121.20.
    expect(ssMonthlyPia(0, 2026)).toBe(0);
    expect(ssMonthlyPia(1000, 2026)).toBeCloseTo(900, 6);
  });
});
