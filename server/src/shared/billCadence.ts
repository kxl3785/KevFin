// A recurring bill billed more often than monthly (a weekly dog walker, a
// cleaner every two weeks), read from the gaps in DAYS between its charges.
// Shared by the server's recurring detector (its monthly equivalent) and the
// Recurring tab (its next date and the cadence it names), so both agree.
//
// Bills billed monthly or less often are worked out in whole calendar months
// (server monthlyCost, billingCycleMonths below, client nextChargeDate).
// Working a weekly bill in whole months counted a weekly $25 bill as $100 a
// month (four or five charges per billed month, averaged) and expected its
// next charge a month after the last one. The section at the end covers bills
// charged less often than monthly, and what any bill expects in one month.

export interface SubMonthlyCadence {
  days: number;    // the period: 7 or 14
  perYear: number; // charges a year: 52 or 26
  label: string;   // "weekly", "every 2 weeks"
}

const DAY = 86400_000;
const dayNum = (d: string) => Math.round(Date.parse(d.slice(0, 10) + 'T00:00:00Z') / DAY);

const CADENCES: (SubMonthlyCadence & { maxMedian: number })[] = [
  { days: 7, perYear: 52, label: 'weekly', maxMedian: 10 },
  { days: 14, perYear: 26, label: 'every 2 weeks', maxMedian: 21 },
];

// The cadence of a bill charged on `dates` (YYYY-MM-DD), or null when it isn't
// billed more often than monthly. Needs three charges on different days (two
// gaps); the median gap picks the period. Three in four gaps must then sit on
// a whole number of periods, give or take a quarter of one, so a skipped week
// (a 14-day gap in a weekly run) still reads weekly, while a monthly bill that
// happens to post twice a few days apart (gaps of 2 and 28) is left monthly.
export function subMonthlyCadence(dates: string[]): SubMonthlyCadence | null {
  const days = [...new Set(dates.map(dayNum))].filter(Number.isFinite).sort((a, b) => a - b);
  if (days.length < 3) return null;
  const gaps = days.slice(1).map((d, i) => d - days[i]);
  const sorted = gaps.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const c = CADENCES.find(x => median <= x.maxMedian);
  if (!c) return null;
  const onBeat = gaps.filter(g => {
    const k = Math.round(g / c.days);
    return k >= 1 && Math.abs(g / c.days - k) <= 0.25;
  }).length;
  if (onBeat < gaps.length * 0.75) return null;
  return { days: c.days, perYear: c.perYear, label: c.label };
}

// A sub-monthly bill's monthly equivalent: its average charge times the
// charges a year, over 12 ($25 weekly = 25 × 52 / 12 = $108.33 a month).
export function subMonthlyMonthly(amounts: number[], cadence: SubMonthlyCadence): number {
  if (!amounts.length) return 0;
  const avg = amounts.reduce((s, a) => s + Math.abs(a), 0) / amounts.length;
  return (avg * cadence.perYear) / 12;
}

// The next charge of a sub-monthly bill: one period after the latest one.
export function subMonthlyNext(dates: string[], cadence: SubMonthlyCadence): string {
  const last = Math.max(...dates.map(dayNum));
  return new Date((last + cadence.days) * DAY).toISOString().slice(0, 10);
}

// The name of a billing cycle counted in whole months, for the Recurring tab.
export function monthCycleLabel(months: number): string {
  if (months === 1) return 'monthly';
  if (months === 3) return 'quarterly';
  if (months === 6) return 'every 6 months';
  if (months === 12) return 'yearly';
  return `every ${months} months`;
}

// ── Bills charged less often than monthly, and what a month expects ──────────
// A bill's monthly equivalent (server monthlyCost) is right for totals, but a
// quarterly or yearly bill is never charged that sliver in any one month. The
// Recurring tab shows such a bill's usual charge with its cadence, and the
// Budget overview expects it only in a month a charge is actually due, at the
// real charge. A weekly bill's month expects its scheduled charges.

const monthIdx = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

// The billing cycle in whole months: 12 for an annual bill, otherwise the median
// gap between the distinct months it was charged in (at least 1). null with a
// single charge and nothing saying it's annual, since there's no cycle to read.
export function billingCycleMonths(dates: string[], annual = false): number | null {
  if (annual) return 12;
  const months = [...new Set(dates.map(monthIdx))].sort((a, b) => a - b);
  if (months.length < 2) return null;
  const gaps = months.slice(1).map((m, i) => m - months[i]).sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  return Math.max(1, Math.round(median));
}

// The cycle in months of a bill charged less often than monthly (2 or more), or
// null for a monthly, weekly or not-yet-readable one.
export function sparseCycleMonths(dates: string[], annual = false): number | null {
  if (!annual && subMonthlyCadence(dates)) return null;
  const cycle = billingCycleMonths(dates, annual);
  return cycle != null && cycle >= 2 ? cycle : null;
}

// How often a less-than-monthly bill comes, in words: "quarterly", "yearly", or
// "about every 4 months" when its gaps differ (charged 3 and then 4 months apart).
export function sparseCadenceLabel(dates: string[], annual = false): string | null {
  const cycle = sparseCycleMonths(dates, annual);
  if (cycle == null) return null;
  if (annual) return monthCycleLabel(12);
  const months = [...new Set(dates.map(monthIdx))].sort((a, b) => a - b);
  const even = months.slice(1).every((m, i) => m - months[i] === cycle);
  return even ? monthCycleLabel(cycle) : `about ${monthCycleLabel(cycle)}`;
}

// A bill's usual single charge: the median of its (up to six) latest charges.
export function usualCharge(charges: { date: string; amount: number }[]): number {
  const recent = charges.slice().sort((a, b) => a.date.localeCompare(b.date)).slice(-6)
    .map(c => Math.abs(c.amount)).sort((a, b) => a - b);
  if (!recent.length) return 0;
  const mid = recent.length >> 1;
  return recent.length % 2 ? recent[mid] : (recent[mid - 1] + recent[mid]) / 2;
}

const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();

/**
 * What one recurring bill is expected to charge in month `ym` (YYYY-MM): in
 * full (`expected`) and through day `asOfDay` of it (`soFar`; the whole month
 * when asOfDay is null). `monthly` is the bill's monthly figure.
 *
 *   - Billed monthly (or not readable, or a monthly figure the user typed in):
 *     its monthly figure, the whole of it "so far" (a monthly bill is due until
 *     it posts), exactly as before.
 *   - Weekly or every two weeks: its scheduled charges in that month, stepping
 *     the period from its latest charge (Mondays from a Monday), at its average
 *     charge. So far counts the ones on or before asOfDay: four $25 Mondays by
 *     the 28th is $100 so far of a $125 five-Monday month, not "$100 of ~$108".
 *   - Less often than monthly (quarterly, yearly, about every 4 months): its
 *     usual charge in a month it was charged in or is next due in (cycles on
 *     from the latest charge), nothing in any other month.
 */
export function expectedInMonth(
  bill: { charges: { date: string; amount: number }[]; monthly: number; annual?: boolean; edited?: boolean },
  ym: string,
  asOfDay: number | null,
): { expected: number; soFar: number } {
  const flat = { expected: bill.monthly, soFar: bill.monthly };
  const dates = bill.charges.map(c => c.date);
  if (!dates.length || bill.edited) return flat;
  const fast = bill.annual ? null : subMonthlyCadence(dates);
  if (fast) {
    const avg = bill.charges.reduce((s, c) => s + Math.abs(c.amount), 0) / bill.charges.length;
    const last = Math.max(...dates.map(dayNum));
    const first = dayNum(`${ym}-01`);
    const end = first + daysIn(ym) - 1;
    const cut = asOfDay == null ? end : Math.min(end, first + asOfDay - 1);
    let n = 0, sofar = 0;
    // The first scheduled day on or after the 1st: last + k·period.
    for (let d = last + Math.ceil((first - last) / fast.days) * fast.days; d <= end; d += fast.days) {
      n++;
      if (d <= cut) sofar++;
    }
    return { expected: n * avg, soFar: sofar * avg };
  }
  const cycle = sparseCycleMonths(dates, bill.annual);
  if (cycle == null) return flat;
  const m = monthIdx(ym);
  const lastM = Math.max(...dates.map(monthIdx));
  const due = dates.some(d => monthIdx(d) === m) || (m > lastM && (m - lastM) % cycle === 0);
  const usual = due ? usualCharge(bill.charges) : 0;
  return { expected: usual, soFar: usual };
}
