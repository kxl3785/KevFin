// Where the Investments page's return windows begin, shared by the server
// (services/performance.ts picks which daily closes to send) and the client
// (lib/perfWindow.ts measures each window), so both read the same dates.
//
// A window's return is measured from the LAST CLOSE ON OR BEFORE its start:
// "YTD" from the last trading day of the previous year, "1Y" from the last
// close on or before the same date a year back, and so on. Measuring from the
// first point after the start instead (as weekly samples used to) began a YTD
// window on Jan 5 one year and Jan 2 the next, leaving out the first days of
// the year. Like chartSpec.ts this module has runtime code used on both sides,
// so it stays dependency-free: no imports.

// The preset ranges counted back in whole calendar years from the last close.
export const RANGE_YEARS = { '1Y': 1, '3Y': 3, '5Y': 5 } as const;

// The same date `n` calendar years before `date` (YYYY-MM-DD). Feb 29 in a
// year without one becomes Feb 28, never Mar 1.
export function yearsBefore(date: string, n: number): string {
  const y = Number(date.slice(0, 4)) - n;
  const md = date.slice(5);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return `${String(y).padStart(4, '0')}-${md === '02-29' && !leap ? '02-28' : md}`;
}

// The date `n` days before `date` (YYYY-MM-DD), in UTC.
export function daysBefore(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

// Index of the last entry of sorted `dates` on or before `date`, or -1 when
// every entry is later.
export function lastIndexOnOrBefore(dates: readonly string[], date: string): number {
  let lo = 0, hi = dates.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

// The dates every preset window is measured from, given the last close:
// Jan 1 of each year back to `from` (YTD of that year, so the close before it
// is the year's opening base) and the 1Y / 3Y / 5Y starts.
export function windowStarts(lastClose: string, from: string): string[] {
  const out: string[] = Object.values(RANGE_YEARS).map(n => yearsBefore(lastClose, n));
  for (let y = Number(lastClose.slice(0, 4)); y >= Number(from.slice(0, 4)); y--) out.push(`${y}-01-01`);
  return out;
}

// Which trading days a performance series carries, from the days the prices
// were published on (`tradingDays`, sorted ascending): every close in the most
// recent year, a close a week apart before that, and in any case the close
// each preset window is measured from (windowStarts), so every window begins
// on its true base whatever weekday the year ended on. `from` is the start of
// the history asked for: its own base (the last close on or before it, or the
// first close when the prices start later) is the first date sent; nothing
// earlier is. All dates returned are real trading days; none is invented.
export function sampleCloseDates(tradingDays: readonly string[], from: string, weekDays = 7): string[] {
  if (!tradingDays.length) return [];
  const days = tradingDays;
  const last = days[days.length - 1];
  const firstIdx = Math.max(0, lastIndexOnOrBefore(days, from));
  const out = new Set<string>([days[firstIdx], last]);
  const onOrBefore = (d: string) => {
    const i = lastIndexOnOrBefore(days, d);
    if (i >= firstIdx) out.add(days[i]);
  };
  // Daily inside the most recent year, from the 1Y base on.
  const dailyFrom = Math.max(firstIdx, lastIndexOnOrBefore(days, yearsBefore(last, 1)));
  for (let i = dailyFrom; i < days.length; i++) out.add(days[i]);
  // Weekly before it, stepping back from the last close.
  for (let d = daysBefore(last, weekDays); d >= days[firstIdx]; d = daysBefore(d, weekDays)) onOrBefore(d);
  for (const d of windowStarts(last, days[firstIdx])) onOrBefore(d);
  return [...out].sort();
}
