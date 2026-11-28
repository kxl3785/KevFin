import { MAX_FORECAST_VOLATILITY } from '@shared/assistantAction';
import { earnersAtFullAge } from './socialSecurity.ts';

// Shared Forecast constants. Both the Forecast page (which runs the simulation)
// and the FAQ (which describes it) read MONTE_CARLO_RUNS from here, so the
// stated run count can never drift from the actual one — change it once, here.
export const MONTE_CARLO_RUNS = 400;

// The largest yearly volatility (standard deviation of returns) the model will
// use. A higher setting is treated as this one. 60% is also the most the
// assistant may propose; the Forecast's volatility box clamps to the same value.
// One constant, kept with the assistant's field list (shared/assistantAction.ts).
export const MAX_VOLATILITY = MAX_FORECAST_VOLATILITY;

// --- Market presets ------------------------------------------------------------
// Approx S&P 500 nominal annualized return & volatility over trailing windows,
// with matching CPI inflation and home-price growth. These are hard-coded rounded
// figures (added mid-2026), NOT live data and with no exact as-of date — the UI
// labels them "historical, approximate". Rough, for quick scenarios.
// `annualized` is a compound rate, but the return box is the AVERAGE yearly return
// the model draws around, and with volatility the median path grows more slowly
// than the average. So a preset enters the average whose median path compounds at
// the annualized rate (presetAverageReturn in forecastSim.ts).
export interface MarketPreset { label: string; annualized: number; volatility: number; inflation: number; realEstateGrowth: number }
export const MARKET_PRESET_DATA: MarketPreset[] = [
  { label: 'Trailing 5y', annualized: 0.14, volatility: 0.18, inflation: 0.04, realEstateGrowth: 0.06 },
  { label: 'Trailing 10y', annualized: 0.125, volatility: 0.15, inflation: 0.03, realEstateGrowth: 0.05 },
  { label: 'Trailing 20y', annualized: 0.10, volatility: 0.16, inflation: 0.025, realEstateGrowth: 0.05 },
];

// --- The saved plan's inputs ---------------------------------------------------
// The shapes and defaults of the Forecast inputs, persisted in the browser under
// `mon.fcAssumptions` and `mon.fcEarners`. They live here rather than in the
// Forecast page because the AI assistant edits the same saved plan when the user
// applies a change it proposed (lib/forecastEdit.ts) — both must agree on what a
// plan with nothing saved yet looks like.

export interface Earner {
  label: string;
  enabled: boolean;          // earner 0 is always on; this gates earner 1
  currentAge: number;        // earner 1's age (earner 0 uses Assumptions.currentAge)
  income: number;            // gross, today's $
  raisePct: number;          // yearly pay increase, e.g. 0.02 = +2%/yr (a plain increase, not on top of inflation)
  retireAge: number;
  // Employer match/profit-sharing, today's $/yr — added straight to the pre-tax
  // pool while this earner works (not their cash, not their deduction). The
  // employee's own contributions are set per account, not here. Deliberately a
  // NEW field name: old persisted state carries a never-editable `employer`
  // default that must not silently start counting.
  employerMatch?: number;
  // Legacy per-earner contribution fields — superseded by the per-account
  // contributions ("Accounts & contributions"); kept so persisted state parses.
  pretax?: number;
  employer?: number;
  roth?: number;
  hsa?: number;
  // Social Security, today's $/yr: ssAnnual is the benefit at full retirement age
  // (67), paid from ssClaimAge scaled by the claim-age factor (lib/socialSecurity.ts).
  // ssAtFra marks an earner whose benefit is stated that way; one saved before it
  // held the amount paid at its claim age and is converted once (padEarners).
  ssEnabled: boolean; ssClaimAge: number; ssAnnual: number; ssAtFra?: boolean;
}

export interface Assumptions {
  currentAge: number; endAge: number;
  investReturn: number; volatility: number; realEstateGrowth: number; inflation: number;
  // Annual growth of the real-estate carrying costs (property tax / insurance / HOA)
  // and of any rental/income the property generates.
  propertyTaxGrowth: number; insuranceGrowth: number; hoaGrowth: number; rentalGrowth: number;
  annualSpending: number;
  costPerKid: number; kidIndependentAge: number;
  // taxes (today's $)
  effTaxRate: number; retireTaxRate: number;
  // Annual growth applied to IRS contribution limits for years past the latest
  // year in IRS_LIMITS_BY_YEAR (the known years use exact published figures).
  limitGrowth: number;
  // college
  collegeCostPerYear: number; collegeYears: number; collegeStartAge: number; eduInflation: number;
  // grad school (optional, after college); gradCoverage = fraction of cost the family pays
  gradCostPerYear: number; gradYears: number; gradStartAge: number; gradCoverage: number;
  // legacy (kept so old persisted state still parses; earner 0 income now lives in `earners`)
  annualIncome?: number;
}

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  currentAge: 40, endAge: 90, investReturn: 0.07, volatility: 0.15, realEstateGrowth: 0.04, inflation: 0.03,
  propertyTaxGrowth: 0.02, insuranceGrowth: 0.04, hoaGrowth: 0.03, rentalGrowth: 0.03,
  annualSpending: 70000, costPerKid: 18000, kidIndependentAge: 22,
  effTaxRate: 0.24, retireTaxRate: 0.15,
  limitGrowth: 0.02,
  collegeCostPerYear: 30000, collegeYears: 4, collegeStartAge: 18, eduInflation: 0.05,
  gradCostPerYear: 40000, gradYears: 2, gradStartAge: 22, gradCoverage: 0.5,
};

export const DEFAULT_EARNERS: Earner[] = [
  { label: 'You', enabled: true, currentAge: 40, income: 180000, raisePct: 0.02, retireAge: 65, employerMatch: 12000, ssEnabled: true, ssClaimAge: 67, ssAnnual: 36000, ssAtFra: true },
  { label: 'Partner', enabled: false, currentAge: 38, income: 120000, raisePct: 0.02, retireAge: 65, employerMatch: 8000, ssEnabled: true, ssClaimAge: 67, ssAnnual: 30000, ssAtFra: true },
];

// Pad a persisted earners list up to the defaults' length (and replace non-object
// entries), and state every Social Security benefit at 67 (earnersAtFullAge: a
// plan saved before that is converted so it pays the same). Returns the same
// reference when nothing needs fixing.
export function padEarners(list: Earner[]): Earner[] {
  const ok = list.length >= DEFAULT_EARNERS.length && list.every(e => e && typeof e === 'object');
  if (ok) return earnersAtFullAge(list);
  const out = list.map((e, i) => (e && typeof e === 'object' ? e : DEFAULT_EARNERS[i] ?? DEFAULT_EARNERS[0]));
  for (let i = out.length; i < DEFAULT_EARNERS.length; i++) out.push(DEFAULT_EARNERS[i]);
  return earnersAtFullAge(out);
}
