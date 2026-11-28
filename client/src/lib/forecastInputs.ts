import type { Pools } from './forecastSim.ts';
import { federalTax, payrollTax } from './taxCalc.ts';
import { taxParamsFor, type FilingStatus } from './taxTables.ts';

// Pure helpers that turn the user's tracked data into the Forecast's starting
// inputs. No React, no I/O, so the money maths can be tested on its own.

// --- Starting balances by tax bucket ----------------------------------------
// `buckets` holds what the user's accounts in each tax bucket hold today (switched-off
// accounts already left out); `liquidTotal` is the forecast's liquid starting total
// (the accounts plus manual assets without a fixed rate, less card and other debts).
// Each tax-advantaged bucket starts at exactly what its accounts hold. The
// difference, the money that is not in an account (coins, savings bonds, less a
// card balance), is ordinary money with no tax shelter, so it all goes to taxable.
//
// When debts are larger than the taxable accounts hold, taxable would go below
// zero. It is floored at zero and the rest of the debt (`debtBeyondTaxable`) is
// taken from the other buckets in proportion to their balances: paying it would
// need withdrawals from them, and it keeps the buckets summing to `liquidTotal`, the
// total the forecast starts from. With no account balances at all, everything is
// taxable.
export interface StartingPools { pools: Pools; outsideAccounts: number; debtBeyondTaxable: number }
export function startingPools(buckets: Pools, liquidTotal: number): StartingPools {
  const total = Math.max(0, liquidTotal);
  const sum = buckets.taxable + buckets.pretax + buckets.roth + buckets.hsa + buckets.college;
  if (!(sum > 0)) return { pools: { taxable: total, pretax: 0, roth: 0, hsa: 0, college: 0 }, outsideAccounts: total - Math.max(0, sum), debtBeyondTaxable: 0 };
  const outsideAccounts = total - sum;
  const taxable = buckets.taxable + outsideAccounts;
  if (taxable >= 0) return { pools: { ...buckets, taxable }, outsideAccounts, debtBeyondTaxable: 0 };
  const debtBeyondTaxable = -taxable;
  const others = buckets.pretax + buckets.roth + buckets.hsa + buckets.college;
  // others ≥ debtBeyondTaxable, because total ≥ 0; the scale is then in [0, 1].
  const scale = others > 0 ? Math.max(0, (others - debtBeyondTaxable) / others) : 0;
  return {
    pools: { taxable: 0, pretax: buckets.pretax * scale, roth: buckets.roth * scale, hsa: buckets.hsa * scale, college: buckets.college * scale },
    outsideAccounts, debtBeyondTaxable,
  };
}

// --- Take-home pay → gross pay ----------------------------------------------
// The Budget's average deposits are take-home pay, but the Forecast's income is
// gross pay, which the model then taxes. These undo the model's own tax for the
// plan's first year, so the seeded gross nets back to what actually arrived.
// Pre-tax payroll deductions (401(k), health premiums) never reach the bank, so
// they cannot be seen in deposits and are not added back.
export interface TakeHomeTax {
  mode: 'flat' | 'brackets';
  effTaxRate: number;     // flat mode: the working-years effective rate
  filing: FilingStatus;   // brackets mode
  stateRate: number;      // brackets mode: flat state rate on federal taxable income
  year: number;           // the plan's first year
  infl: number;           // grows tax tables past the last published year
  age65Count: number;     // people on the return aged 65+ (the sim's clamp applies)
}

// What the model leaves of `gross` wages in year one, with nothing else earned:
// the flat branch's effective rate, or the bracket branch's payroll + federal +
// state tax on those wages (forecastSim.ts makeYears / owe).
export function takeHomeFromGross(gross: number, t: TakeHomeTax): number {
  const g = Number.isFinite(gross) && gross > 0 ? gross : 0;
  if (t.mode === 'flat') return g - t.effTaxRate * g;
  const tp = taxParamsFor(t.year, t.filing, t.infl);
  const hh = { status: t.filing, age65Count: Math.min(Math.max(0, t.age65Count), t.filing === 'joint' ? 2 : 1) };
  const fed = federalTax({ wages: g, pretaxWithdrawals: 0, conversions: 0, interest: 0, qualified: 0, socialSecurity: 0 }, hh, tp);
  const state = Math.min(1, Math.max(0, t.stateRate)) * Math.max(0, fed.taxableIncome - fed.taxableSocialSecurity);
  return g - payrollTax([g], tp) - fed.total - state;
}

// The gross pay whose modelled take-home is `takeHome`, found by bisection on the
// model's own tax (take-home rises with gross: no rate here reaches 100%). Null
// when no gross can net that much (a flat rate of 100% or more).
export function grossFromTakeHome(takeHome: number, t: TakeHomeTax): number | null {
  if (!(Number.isFinite(takeHome) && takeHome > 0)) return 0;
  let lo = 0, hi = takeHome;
  for (let k = 0; takeHomeFromGross(hi, t) < takeHome; k++) {
    if (k > 40) return null;
    hi *= 2;
  }
  for (let k = 0; k < 200 && hi - lo > 0.001; k++) {
    const mid = (lo + hi) / 2;
    if (takeHomeFromGross(mid, t) < takeHome) lo = mid; else hi = mid;
  }
  return hi;
}

// A saved income that matches the deposits (within 1%) is almost surely the old
// seeding, which put take-home pay in the gross-pay field.
export function looksLikeTakeHome(income: number, depositsAnnual: number): boolean {
  return depositsAnnual > 0 && Number.isFinite(income) && Math.abs(income - depositsAnnual) <= 0.01 * depositsAnnual;
}
