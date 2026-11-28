// A recurring bill billed more often than monthly (a weekly dog walker, a
// cleaner every two weeks), read from the gaps in DAYS between its charges.
// Shared by the server's recurring detector (its monthly equivalent) and the
// Recurring tab (its next date and the cadence it names), so both agree.
//
// Bills billed monthly or less often are deliberately not handled here: their
// figures are worked out in whole calendar months (server monthlyCost,
// client billingCycleMonths / nextChargeDate) and stay exactly as they were.
// Working those in whole months counted a weekly $25 bill as $100 a month
// (four or five charges per billed month, averaged) and expected its next
// charge a month after the last one.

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
