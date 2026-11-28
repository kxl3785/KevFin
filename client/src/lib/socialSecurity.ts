import { ssMonthlyPia, ssEstimateWageBase } from './taxTables.ts';

// --- Social Security: the benefit at full retirement age and the claim age ------
// The benefit a person enters is their benefit at full retirement age (67 for
// anyone born 1960 or later), the figure a Social Security statement shows. What
// the plan pays is that benefit scaled by the claim age: smaller for claiming
// early (down to 70% at 62), larger for delaying (8% a year more, to 124% at 70).
//
// Plans saved before this held the amount paid from the saved claim age instead.
// Each earner carries `ssAtFra: true` once its benefit is stated at 67; an earner
// without it is converted once (ssToFullAge), so the amount it pays is unchanged.

export const SS_FULL_AGE = 67;
export const SS_MIN_CLAIM_AGE = 62;
export const SS_MAX_CLAIM_AGE = 70;

// Benefit factor against the full-retirement-age benefit: 5/9 of 1% a month for
// the first 36 months early, 5/12 of 1% a month beyond that; 2/3 of 1% a month
// (8% a year) of delayed-retirement credit up to 70. Ages outside 62–70 take the
// nearest end.
export function ssClaimFactor(age: number): number {
  if (!Number.isFinite(age) || age <= SS_MIN_CLAIM_AGE) return 0.70;
  if (age >= SS_MAX_CLAIM_AGE) return 1.24;
  if (age < SS_FULL_AGE) {
    const m = (SS_FULL_AGE - age) * 12, m1 = Math.min(m, 36), m2 = Math.max(0, m - 36);
    return 1 - (m1 * 5 / 900 + m2 * 5 / 1200);
  }
  return 1 + (age - SS_FULL_AGE) * 0.08;
}

export interface SsFields { ssAnnual: number; ssClaimAge: number; ssAtFra?: boolean }

// The yearly amount the plan pays from the claim age (today's $). An earner from
// before the change (no ssAtFra) already holds the paid amount.
export function ssPaidAnnual(e: SsFields): number {
  return e.ssAtFra ? e.ssAnnual * ssClaimFactor(e.ssClaimAge) : e.ssAnnual;
}

// Convert a saved earner once: its benefit becomes the benefit at 67 that pays the
// same amount from its saved claim age. Already converted: returned as is.
export function ssToFullAge<E extends SsFields>(e: E): E {
  if (e.ssAtFra) return e;
  const amount = typeof e.ssAnnual === 'number' && Number.isFinite(e.ssAnnual) ? e.ssAnnual : 0;
  return { ...e, ssAnnual: amount / ssClaimFactor(e.ssClaimAge), ssAtFra: true };
}

// A list of earners with every one converted; the same list when none needed it.
export function earnersAtFullAge<E extends SsFields>(list: E[]): E[] {
  if (list.every(e => !e || typeof e !== 'object' || e.ssAtFra)) return list;
  return list.map(e => (e && typeof e === 'object' ? ssToFullAge(e) : e));
}

// A typed claim age, kept to 62–70 (whole years). `note` says what changed.
export function clampClaimAge(n: number): { value: number; note: string | null } {
  const r = Math.round(n);
  if (r < SS_MIN_CLAIM_AGE) return { value: SS_MIN_CLAIM_AGE, note: `Set to ${SS_MIN_CLAIM_AGE}, the earliest you can claim` };
  if (r > SS_MAX_CLAIM_AGE) return { value: SS_MAX_CLAIM_AGE, note: `Set to ${SS_MAX_CLAIM_AGE}: waiting longer pays no more` };
  return { value: r, note: null };
}

// The app's own estimate of the benefit at 67 from current gross income (a proxy
// for the 35-year indexed average), via this year's wage base and bend points
// (lib/taxTables.ts). Today's $ a year, to the nearest $100.
export function ssEstimateAtFullAge(income: number, year: number): number {
  const aime = Math.min(Math.max(0, income), ssEstimateWageBase(year)) / 12;
  return Math.round(ssMonthlyPia(aime, year) * 12 / 100) * 100;
}

// The claim age that collects the most total Social Security by `endAge` (the
// plan's end, at least 71 so every claim age gets a year), counting each year's
// benefit in today's dollars and NOT counting what the money would earn invested.
// The same for any benefit amount: it only compares the claim-age factors. `lo`–`hi`
// is the run of ages within 2% of the best.
export function ssBestClaimAge(endAge: number): { best: number; lo: number; hi: number } {
  const life = Math.max(endAge, SS_MAX_CLAIM_AGE + 1);
  const vals: Record<number, number> = {};
  let best = SS_FULL_AGE, bestVal = -1;
  for (let c = SS_MIN_CLAIM_AGE; c <= SS_MAX_CLAIM_AGE; c++) {
    const v = ssClaimFactor(c) * Math.max(0, life - c);
    vals[c] = v;
    if (v > bestVal) { bestVal = v; best = c; }
  }
  let lo = best, hi = best;
  for (let c = best - 1; c >= SS_MIN_CLAIM_AGE; c--) { if (vals[c] >= bestVal * 0.98) lo = c; else break; }
  for (let c = best + 1; c <= SS_MAX_CLAIM_AGE; c++) { if (vals[c] >= bestVal * 0.98) hi = c; else break; }
  return { best, lo, hi };
}
