// A hand-entered debt (a car loan, a student loan, money owed to family): what
// it costs and when it ends. Shared by the server, which pays the stored balance
// down on its schedule (services/liabilities.ts), and the client, which shows the
// payoff on the Dashboard and pays the debt down in the Forecast. Pure and
// dependency-free, so both sides read the same schedule.
//
// The schedule works in whole months. Each month the interest is balance × APR / 12,
// then the payment is applied; the last payment is only what is left, and the
// balance never goes below 0. No APR means no interest. A mortgage has its own
// fixed-term helpers (util/amortization.ts): those start from the loan's original
// terms, these from a balance and a payment, which is what a user knows of a car
// loan. The standard payment formula there is what the tests check these against.

export const LIABILITY_TYPES = [
  'auto_loan', 'student_loan', 'personal_loan', 'credit_card', 'medical', 'tax', 'family', 'other',
] as const;
export type LiabilityType = typeof LIABILITY_TYPES[number];

export const LIABILITY_TYPE_LABELS: Record<LiabilityType, string> = {
  auto_loan: 'Car loan',
  student_loan: 'Student loan',
  personal_loan: 'Personal loan',
  credit_card: 'Credit card',
  medical: 'Medical bill',
  tax: 'Taxes owed',
  family: 'Family or friend',
  other: 'Other',
};

export const isLiabilityType = (v: unknown): v is LiabilityType =>
  typeof v === 'string' && (LIABILITY_TYPES as readonly string[]).includes(v);

// Blank, negative or unreadable inputs count as 0 (no interest, no payment).
const nonNeg = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);
const monthlyRate = (aprPct: number | null | undefined) => nonNeg(aprPct) / 100 / 12;

// One month: interest on the balance, then the payment, capped at what is owed.
function stepMonth(balance: number, i: number, payment: number): { balance: number; paid: number; interest: number } {
  const interest = balance * i;
  const owed = balance + interest;
  const paid = Math.min(payment, owed);
  return { balance: owed - paid, paid, interest };
}

/** The balance owed after `months` monthly payments of `payment`. */
export function balanceAfterMonths(balance: number, aprPct: number | null, payment: number | null, months: number): number {
  let bal = nonNeg(balance);
  const i = monthlyRate(aprPct), pmt = nonNeg(payment);
  const n = Math.max(0, Math.floor(Number.isFinite(months) ? months : 0));
  for (let m = 0; m < n && bal > 0; m++) bal = stepMonth(bal, i, pmt).balance;
  return Math.max(0, bal);
}

// Months to pay off and the interest still to pay; or `never` when the payment
// does not cover the month's interest, with that interest and the shortfall
// (how much the balance grows in the first month).
export type Payoff =
  | { kind: 'paid'; months: number; interest: number }
  | { kind: 'never'; monthlyInterest: number; shortfall: number };

// Past this the payment covers the interest by a hair and the loan would run for
// thousands of years: called `never` too, rather than looping on.
const MAX_MONTHS = 100_000;

export function payoff(balance: number, aprPct: number | null, payment: number | null): Payoff {
  let bal = nonNeg(balance);
  if (bal <= 0) return { kind: 'paid', months: 0, interest: 0 };
  const i = monthlyRate(aprPct), pmt = nonNeg(payment);
  const firstInterest = bal * i;
  // A payment equal to the interest leaves the balance where it is: never paid either.
  if (pmt <= firstInterest) return { kind: 'never', monthlyInterest: firstInterest, shortfall: firstInterest - pmt };
  let months = 0, interest = 0;
  while (bal > 0 && months < MAX_MONTHS) {
    const s = stepMonth(bal, i, pmt);
    bal = s.balance; interest += s.interest; months++;
    // Floating-point dust after the final payment is not another month.
    if (bal < 1e-9) bal = 0;
  }
  if (bal > 0) return { kind: 'never', monthlyInterest: firstInterest, shortfall: 0 };
  return { kind: 'paid', months, interest };
}

const daysInMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/**
 * Whole monthly payments that fell due after `fromIso` up to and including
 * `toIso` (both 'YYYY-MM-DD'). A payment falls due on the same day of each month
 * as `fromIso`; in a month too short for that day, on its last day (from Jan 31,
 * the next one is due Feb 28, or Feb 29 in a leap year). 0 for a `toIso` on or
 * before `fromIso`, or an unreadable date.
 */
export function monthsBetween(fromIso: string, toIso: string): number {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(fromIso ?? ''), b = /^(\d{4})-(\d{2})-(\d{2})/.exec(toIso ?? '');
  if (!a || !b) return 0;
  const [fy, fm, fd] = [Number(a[1]), Number(a[2]) - 1, Number(a[3])];
  const [ty, tm, td] = [Number(b[1]), Number(b[2]) - 1, Number(b[3])];
  let months = (ty - fy) * 12 + (tm - fm);
  // This month's payment is not due yet until its day (clamped to the month's end).
  if (td < Math.min(fd, daysInMonth(ty, tm))) months -= 1;
  return Math.max(0, months);
}

/** 'YYYY-MM' of the month `months` after `fromIso` (the month a payoff lands in). */
export function monthAfter(fromIso: string, months: number): string | null {
  const a = /^(\d{4})-(\d{2})/.exec(fromIso ?? '');
  if (!a || !Number.isFinite(months)) return null;
  const idx = Number(a[1]) * 12 + (Number(a[2]) - 1) + Math.max(0, Math.round(months));
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/**
 * What the Forecast needs for one debt over `years` plan years from today: the
 * balance still owed at the end of each year and the payments made during it
 * (twelve payments, fewer and a partial last one in the payoff year, none after).
 * `payoffMonths` is the month the last payment falls in (1 = next month), or null
 * when the payment never pays it off (the balance then grows and the payments go on).
 */
export interface YearlyPaydown { endBalance: number[]; paid: number[]; payoffMonths: number | null }
export function yearlyPaydown(balance: number, aprPct: number | null, payment: number | null, years: number): YearlyPaydown {
  let bal = nonNeg(balance);
  const i = monthlyRate(aprPct), pmt = nonNeg(payment);
  const n = Math.max(0, Math.floor(years));
  const endBalance: number[] = [], paid: number[] = [];
  let payoffMonths: number | null = bal > 0 ? null : 0;
  for (let y = 0; y < n; y++) {
    let p = 0;
    for (let m = 0; m < 12 && bal > 0; m++) {
      const s = stepMonth(bal, i, pmt);
      bal = s.balance < 1e-9 ? 0 : s.balance; p += s.paid;
      if (bal === 0 && payoffMonths == null) payoffMonths = y * 12 + m + 1;
    }
    endBalance.push(bal); paid.push(p);
  }
  // Paid off beyond the horizon still has a payoff month; past the horizon, ask payoff().
  if (payoffMonths == null && bal > 0) {
    const r = payoff(bal, aprPct, payment);
    if (r.kind === 'paid') payoffMonths = n * 12 + r.months;
  }
  return { endBalance, paid, payoffMonths };
}
