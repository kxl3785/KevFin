import { MAX_VOLATILITY } from './forecastConfig.ts';

// The limits on the Forecast's inputs, in one place. Each box applies its rule
// when a value is committed (NumberInput's `limit`): a value out of range is
// brought to the nearest sensible one, and `note` says so in a few words, shown
// by the box, so nothing changes silently. Values are in the model's units
// (fractions for rates, whole years for ages). Pure functions, no React.

export interface Limited { value: number; note: string | null }

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
const keep = (value: number): Limited => ({ value, note: null });

// Keep `n` within [min, max], saying which end it was set to.
function within(n: number, min: number, max: number, show: (v: number) => string, why?: { low?: string; high?: string }): Limited {
  if (n < min) return { value: min, note: `Set to ${show(min)}${why?.low ? `: ${why.low}` : ', the lowest allowed'}` };
  if (n > max) return { value: max, note: `Set to ${show(max)}${why?.high ? `: ${why.high}` : ', the highest allowed'}` };
  return keep(n);
}

// --- Rates -------------------------------------------------------------------------
// The model caps volatility at MAX_VOLATILITY itself; the box says so instead of
// showing a figure the model does not use.
export const RATE_LIMITS = {
  volatility: { min: 0, max: MAX_VOLATILITY, high: 'the most the model uses' },
  investReturn: { min: -0.1, max: 0.2 },
  inflation: { min: 0, max: 0.15 },
  raisePct: { min: -0.1, max: 0.2 },
  effTaxRate: { min: 0, max: 0.6 },
  retireTaxRate: { min: 0, max: 0.6 },
} as const;
export type LimitedRate = keyof typeof RATE_LIMITS;

export function limitRate(key: LimitedRate, n: number): Limited {
  const r: { min: number; max: number; high?: string } = RATE_LIMITS[key];
  return within(n, r.min, r.max, pct, { high: r.high });
}

// --- Ages ----------------------------------------------------------------------------
export const EARNER_AGE_MIN = 18, EARNER_AGE_MAX = 100;
export const PLAN_END_MAX = 120;
export const COLLEGE_START_MIN = 16, COLLEGE_START_MAX = 25;

// A person's age today: an adult earner, 18 to 100.
export function limitEarnerAge(n: number): Limited {
  return within(Math.round(n), EARNER_AGE_MIN, EARNER_AGE_MAX, String, { low: 'earners are 18 or older', high: 'the oldest age the plan takes' });
}

// The plan's end age: past the oldest person's age today (so the plan has at least
// one year), and at most 120.
export function limitEndAge(n: number, oldestAge: number): Limited {
  const min = Math.min(PLAN_END_MAX, Math.round(oldestAge) + 1);
  return within(Math.round(n), min, PLAN_END_MAX, String, { low: 'the plan must run past today', high: 'the latest the plan runs' });
}

// After an age changes: the plan's end age it needs (unchanged when it still runs
// past everyone's age today), with a note naming the change.
export function endAgeAfterAges(endAge: number, oldestAge: number): Limited {
  const r = limitEndAge(endAge, oldestAge);
  return r.value === endAge ? keep(endAge) : { value: r.value, note: `Plan to age moved to ${r.value}` };
}

// A retirement age. Below today's age means already retired, which is allowed
// (the headline says so); past the plan's end it is brought back to the end.
export function limitRetireAge(n: number, endAge: number): Limited {
  return within(Math.round(n), 0, endAge, String, { high: 'the plan ends then' });
}

// A recurring event's last age is never before its first (the event used to vanish).
export function limitUntilAge(n: number, startAge: number): Limited {
  return within(Math.round(n), startAge, Number.POSITIVE_INFINITY, String, { low: 'it can’t end before it starts' });
}

export function limitCollegeStart(n: number): Limited {
  return within(Math.round(n), COLLEGE_START_MIN, COLLEGE_START_MAX, String);
}

// --- Contributions -----------------------------------------------------------------
// A yearly contribution above the IRS limit for its kind of account gets a warning,
// not a clamp: catch-up contributions (50 and older), a Roth 401(k) rather than an
// IRA, or an employer plan's after-tax room can all allow more.
export interface ContributionLimits { k401Employee: number; ira: number; hsaFamily: number }
export function contributionWarning(bucket: string, amount: number, limits: ContributionLimits, year: number, money: (n: number) => string): string | null {
  if (!(amount > 0)) return null;
  if (bucket === 'pretax' && amount > limits.k401Employee) {
    return `Above the ${year} limit for your own 401(k) or 403(b) contributions, ${money(limits.k401Employee)}. More is allowed only with catch-up at 50 or older.`;
  }
  if (bucket === 'roth' && amount > limits.k401Employee) {
    return `Above the ${year} limit for a Roth 401(k), ${money(limits.k401Employee)}, and the Roth IRA limit, ${money(limits.ira)}. More is allowed only with catch-up at 50 or older.`;
  }
  if (bucket === 'roth' && amount > limits.ira) {
    return `Above the ${year} Roth IRA limit, ${money(limits.ira)}. Fine for a Roth 401(k), up to ${money(limits.k401Employee)}.`;
  }
  if (bucket === 'hsa' && amount > limits.hsaFamily) {
    return `Above the ${year} HSA limit for family coverage, ${money(limits.hsaFamily)}.`;
  }
  return null;
}
