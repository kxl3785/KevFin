// When a recurring bill is next expected, and whether its latest charge came in
// above the usual amount. Worked out from the charges behind each item (the
// detector sends its recent history), so the Recurring tab can show a "Next"
// date and flag a bill that went up. A bill billed more often than monthly
// (weekly, every two weeks) is read in days by the shared helper the server's
// monthly figure uses; everything monthly or sparser is read in whole months.

import { subMonthlyCadence, subMonthlyNext, monthCycleLabel, billingCycleMonths, sparseCadenceLabel, usualCharge } from '@shared/billCadence';

const iso = (y: number, m0: number, d: number) => {
  // Clamp the day to the target month's length (Jan 31 + 1 month → Feb 28/29).
  const last = new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m0, Math.min(d, last))).toISOString().slice(0, 10);
};

// The billing cycle in whole months (shared with the server's Budget overview,
// which expects a quarterly bill only in the months it is due).
export { billingCycleMonths };

// The next expected charge: the latest charge's day of the month, one cycle on.
// `late` marks a date more than a week in the past (the charge hasn't shown up,
// or the bill has stopped). null when there's no cycle to go on.
// A weekly or fortnightly bill is due one period (7 or 14 days) after the last.
export function nextChargeDate(dates: string[], annual: boolean, today: string): { date: string; late: boolean } | null {
  if (!dates.length) return null;
  const fast = annual ? null : subMonthlyCadence(dates);
  const cycle = fast ? null : billingCycleMonths(dates, annual);
  if (!fast && cycle == null) return null;
  const last = dates.reduce((a, b) => (b > a ? b : a));
  const y = Number(last.slice(0, 4)), m0 = Number(last.slice(5, 7)) - 1, d = Number(last.slice(8, 10));
  const date = fast ? subMonthlyNext(dates, fast) : iso(y, m0 + cycle!, d);
  const weekAgo = new Date(Date.parse(today + 'T00:00:00Z') - 7 * 86400_000).toISOString().slice(0, 10);
  return { date, late: date < weekAgo };
}

// How often the bill comes, in words ("weekly", "every 2 weeks", "monthly",
// "quarterly", "yearly"), or null with too few charges to tell.
export function billingCadenceLabel(dates: string[], annual = false): string | null {
  const fast = annual ? null : subMonthlyCadence(dates);
  if (fast) return fast.label;
  // Less often than monthly: the same words as its Usually column ("about every 4 months").
  const sparse = sparseCadenceLabel(dates, annual);
  if (sparse) return sparse;
  const cycle = billingCycleMonths(dates, annual);
  return cycle == null ? null : monthCycleLabel(cycle);
}

// True for a bill charged more often than monthly: its Usually column is a
// monthly total of several charges, so a single charge isn't compared with it.
export const billedMoreThanMonthly = (dates: string[], annual = false) => !annual && subMonthlyCadence(dates) != null;

// Whether the latest charge came in clearly above the usual amount: the median
// of the (up to six) charges before the last, or the figure a caller passes.
// The Recurring tab passes nothing, for every cadence: its Usually column can
// be a monthly equivalent ($13.64 for a $50 donation every 3 to 4 months),
// and a single charge measured against that read as "▲ 267%". Needs two earlier charges to know what "usual"
// is, and flags a rise of at least 10% and at least $2, so ordinary cents-level
// wobble on a utility bill isn't called out.
export const RISE_MIN_PCT = 0.1;
export const RISE_MIN_DOLLARS = 2;
export function lastChargeRise(charges: { date: string; amount: number }[], shownUsual?: number): { usual: number; last: number; pct: number } | null {
  if (charges.length < 3) return null;
  const sorted = charges.slice().sort((a, b) => a.date.localeCompare(b.date));
  const last = Math.abs(sorted[sorted.length - 1].amount);
  const prior = sorted.slice(-7, -1).map(c => Math.abs(c.amount)).sort((a, b) => a - b);
  const mid = prior.length >> 1;
  const median = prior.length % 2 ? prior[mid] : (prior[mid - 1] + prior[mid]) / 2;
  const usual = shownUsual != null && shownUsual > 0 ? shownUsual : median;
  if (!(usual > 0)) return null;
  const pct = (last - usual) / usual;
  return pct >= RISE_MIN_PCT && last - usual >= RISE_MIN_DOLLARS ? { usual, last, pct } : null;
}

// What the Usually column shows for a bill charged less often than monthly:
// its usual single charge and how often it comes ("$50, about every 4 months"),
// instead of a monthly equivalent no month ever sees. null for a monthly or
// more frequent bill, or one whose monthly figure the user typed in.
export function usualForSparse(item: { transactions: { date: string; amount: number }[]; annual?: boolean; edited?: boolean }): { amount: number; cadence: string } | null {
  if (item.edited || !item.transactions.length) return null;
  const cadence = sparseCadenceLabel(item.transactions.map(t => t.date), !!item.annual);
  return cadence ? { amount: usualCharge(item.transactions), cadence } : null;
}
