import { MINUS } from './format.ts';
import { axisScale } from './axis.ts';

// Display helpers for the Forecast page: how figures are written (in the
// year-by-year table and in the number boxes), which table rows are shown, how
// far up the chart's y-axis goes and where the milestone pins sit. Pure and
// presentation-only — nothing here changes a simulated number.

// --- Money, three significant figures ------------------------------------------
// "$228k", "$1.08M", "$12.5M", "$950": for the year-by-year table, where whole
// dollars made every column a wall of digits. Always three figures, trailing
// zeros kept ("$97.0k", "$1.20M"), so a column never mixes "$1.2M" with "$1.05M";
// a value that rounds up to the next unit moves to it ("$1.00M", never "$1000k").
export function fmtMoneyShort(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  const units: [number, string][] = [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']];
  let body = '';
  if (abs < 999.5) body = String(Math.round(abs));
  else {
    // Pick the unit, then round to 3 significant figures; a round-up past 1000
    // (999,999 → "1000k") steps to the next unit.
    let i = units.findIndex(([v]) => abs >= v);
    if (i < 0) i = units.length - 1; // 999.5 … 999.99 rounds to "$1k"
    let scaled = abs / units[i][0];
    const round3 = (x: number) => (x >= 100 ? Math.round(x) : x >= 10 ? Math.round(x * 10) / 10 : Math.round(x * 100) / 100);
    let r = round3(scaled);
    if (r >= 1000 && i > 0) { i -= 1; scaled = abs / units[i][0]; r = round3(scaled); }
    body = r.toFixed(r >= 100 ? 0 : r >= 10 ? 1 : 2) + units[i][1];
  }
  const sign = n < 0 && body !== '0' ? MINUS : '';
  return `${sign}$${body}`;
}

// --- Axis money, one unit per axis ------------------------------------------
// A y-axis label for the Forecast's charts. The unit (k or M) comes from the
// axis's largest tick, not each tick's own size, so one axis never reads "$950k"
// beside "$1.00M"; the decimals are just enough to write the step exactly
// ($0.95M, $1.00M, $1.05M).
export function fmtAxisMoneyAt(v: number, step: number, top: number): string {
  const a = Math.abs(v);
  if (!Number.isFinite(v) || a < 0.5) return '$0';
  const t = Math.max(Math.abs(top), a);
  const unit = t >= 999_500 ? 1e6 : t >= 999.5 ? 1e3 : 1;
  const suffix = unit === 1e6 ? 'M' : unit === 1e3 ? 'k' : '';
  let d = 0;
  const s = Math.abs(step) / unit;
  while (unit > 1 && d < 2 && Math.abs(s * 10 ** d - Math.round(s * 10 ** d)) > 1e-9) d++;
  return `${v < 0 ? MINUS : ''}$${(a / unit).toFixed(d)}${suffix}`;
}

// An axis label when the chart picked the ticks itself (no step known): each tick
// written with just the decimals it needs, so $22.5M is never shown as "$23M"
// (fmtMoneyCompact rounds to whole millions at that size).
export const fmtAxisMoneyAuto = (v: number) => fmtAxisMoneyAt(v, v, v);

// --- Number boxes ------------------------------------------------------------------
// While a box is being edited it holds plain digits (the model value × `mul`,
// to two decimals); otherwise it shows the value written out: money with a $ and
// thousands separators, a percentage with its %, anything else (ages, years,
// counts) as the bare number — never with a $ or separators.
export type InputKind = 'money' | 'percent' | 'plain';

export function inputEditText(value: number, mul = 1): string {
  return String(Math.round(value * mul * 100) / 100);
}

export function inputDisplayText(value: number, mul = 1, kind: InputKind = 'plain'): string {
  const n = Math.round(value * mul * 100) / 100;
  if (kind === 'money') {
    const body = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
    return `${n < 0 ? MINUS : ''}$${body}`;
  }
  if (kind === 'percent') return `${n < 0 ? MINUS : ''}${Math.abs(n)}%`;
  return n < 0 ? `${MINUS}${Math.abs(n)}` : String(n);
}

// --- Plan years ---------------------------------------------------------------------
// The forecast counts years from today: plan year i is the twelve months starting
// i years after the day the plan starts. Unless that day is January 1, a plan
// year runs across two calendar years, so it is named by both: "2026-27" for
// Nov 28, 2026 to Nov 27, 2027. A plan that starts on January 1 keeps the plain
// year. One helper, so the table, the Tax picture, the tooltips and the summary
// line all name a year the same way.
const isJan1 = (d: Date) => d.getMonth() === 0 && d.getDate() === 1;
export function planYearLabel(start: Date, i: number): string {
  const y = start.getFullYear() + Math.round(i);
  if (isJan1(start)) return String(y);
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}

// One plan year's span in words, for the table's caption: "2026-27 runs from
// Nov 28, 2026 to Nov 27, 2027". Empty when the plan starts on January 1 (each
// row is then a calendar year and needs no explaining).
export function planYearSpanText(start: Date, i = 0): string {
  if (isJan1(start)) return '';
  const y = start.getFullYear() + Math.round(i);
  const from = new Date(y, start.getMonth(), start.getDate());
  const to = new Date(y + 1, start.getMonth(), start.getDate() - 1);
  const f = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${planYearLabel(start, i)} runs from ${f(from)} to ${f(to)}`;
}

// The calendar year whose tax tables apply to plan year i: the one in which most
// of that plan year's days fall (an exact half goes to the earlier year). A plan
// starting Nov 28, 2026 runs mostly through 2027, so its first year is taxed
// with 2027's tables; one starting Jun 30 or Jul 2 stays in its own year.
export function planTaxYear(start: Date, i = 0): number {
  const y = start.getFullYear();
  const day = 86_400_000;
  const from = Date.UTC(y, start.getMonth(), start.getDate());
  const to = Date.UTC(y + 1, start.getMonth(), start.getDate());
  const inStartYear = (Date.UTC(y + 1, 0, 1) - from) / day;
  const total = (to - from) / day;
  return (2 * inStartYear >= total ? y : y + 1) + Math.round(i);
}

// The plan year (0 = the twelve months from today) that holds a loan's last
// payment, from its remaining term in years (payoffYearsFromNow): 24 years and 8
// months left puts the last payment in plan year 24; exactly 24 years, in year 23.
export function payoffPlanYear(yearsFromNow: number): number {
  if (!(yearsFromNow > 0)) return 0;
  return Math.max(0, Math.ceil(Math.round(yearsFromNow * 12) / 12) - 1);
}

// The plan's dated milestones for the pin lane besides retirement, Social Security
// and college: each mortgage's payoff (its own pin, in the plan year holding its
// last payment), each manual debt's payoff the same way ("Car loan paid off"; a
// debt whose payment never pays it off has none), the first required withdrawal
// (when there is pre-tax money) and the end of the plan. Ages are the first
// person's; pins on one age share a pin in the lane. Only milestones after today
// and within the plan are returned.
export interface PlanMilestone { key: string; age: number; icon: string; label: string; plural?: string; tone: string; section: string }
export function planMilestones(o: {
  currentAge0: number; endAge: number;
  payoffs: { name: string; yearsFromNow: number }[];
  debtPayoffs?: { name: string; yearsFromNow: number }[];
  rmdAge: number; hasPretax: boolean;
}): PlanMilestone[] {
  const out: PlanMilestone[] = [];
  const several = o.payoffs.length > 1;
  o.payoffs.forEach((p, i) => {
    if (!(p.yearsFromNow > 0)) return;
    const age = o.currentAge0 + payoffPlanYear(p.yearsFromNow);
    if (age <= o.currentAge0 || age > o.endAge) return;
    out.push({ key: `payoff${i}`, age, icon: '🔑', label: several ? `${p.name} paid off` : 'Mortgage paid off', plural: 'Mortgages paid off', tone: 'var(--teal)', section: 'home' });
  });
  (o.debtPayoffs ?? []).forEach((p, i) => {
    if (!(p.yearsFromNow > 0)) return;
    const age = o.currentAge0 + payoffPlanYear(p.yearsFromNow);
    if (age <= o.currentAge0 || age > o.endAge) return;
    out.push({ key: `debt${i}`, age, icon: '✅', label: `${p.name} paid off`, plural: 'Debts paid off', tone: 'var(--teal)', section: 'spending' });
  });
  if (o.hasPretax && o.rmdAge > o.currentAge0 && o.rmdAge <= o.endAge) {
    out.push({ key: 'rmd', age: o.rmdAge, icon: '📤', label: 'Required withdrawals start', tone: 'var(--muted)', section: 'savings' });
  }
  if (o.endAge > o.currentAge0) out.push({ key: 'end', age: o.endAge, icon: '🏁', label: 'Plan ends', tone: 'var(--muted)', section: 'spending' });
  return out;
}

// --- Year-by-year table rows -----------------------------------------------------
// Indices of the yearly bands shown at `interval`: every interval-th year from
// today, the final year, and always the retirement year (a 5- or 10-year step
// would otherwise skip it).
export function tableRowIndices(ages: number[], interval: number, retireAge: number): number[] {
  const step = Math.max(1, Math.round(interval) || 1);
  const out: number[] = [];
  ages.forEach((age, i) => {
    if (i % step === 0 || i === ages.length - 1 || age === retireAge) out.push(i);
  });
  return out;
}

// --- Chart y-axis cap --------------------------------------------------------------
// The 10th–90th band fans out fast: at 90 its top can be several times the
// median, and an axis that fits it squeezes the median into the bottom third.
// When the band's top goes past `factor` × the median's highest point, the axis
// stops there (rounded to a tidy tick) and the band is clipped; the caller notes
// where the range really reaches. Null = no cap needed, keep the automatic axis.
export interface YCap { domain: [number, number]; ticks: number[] }
export function capYAxis(opts: { medianMax: number; rangeMax: number; min: number; factor?: number }): YCap | null {
  const { medianMax, rangeMax, min } = opts;
  const factor = opts.factor ?? 1.25;
  if (!(medianMax > 0) || !Number.isFinite(rangeMax) || !Number.isFinite(min)) return null;
  // A $0 floor (the band's areas stack from it), unless the low end dips below.
  const s = axisScale(Math.min(0, min), medianMax * factor, { zeroBased: min >= 0 });
  if (rangeMax <= s.domain[1]) return null; // the whole band already fits
  return { domain: s.domain, ticks: s.ticks };
}

// --- Milestone pins ----------------------------------------------------------------
// Pins sit on a lane under the plot at their age's x, but two pins can't overlap:
// neighbours end up at least `gap` px apart. A crowded run is spread around its
// own centre (each pin moves as little as it can, so the leaders back to the true
// ages stay short and symmetric) rather than all pushed to the right, which used
// to shove a cluster at 40–45 past the next one. Then the row is kept inside
// [lo, hi]. `xs` must be sorted ascending; returns the drawn x for each.
//
// The centring is least squares under the spacing rule: with z_i = y_i − i·gap
// the rule is just "z never decreases", so pool-adjacent-violators gives the
// closest row — each pooled run of pins sits at the mean of its targets.
export function layoutPins(xs: number[], gap: number, lo: number, hi: number): number[] {
  const blocks: { sum: number; n: number }[] = [];
  xs.forEach((x, i) => {
    blocks.push({ sum: Math.min(hi, Math.max(lo, x)) - i * gap, n: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.sum / a.n <= b.sum / b.n) break;
      a.sum += b.sum; a.n += b.n; blocks.pop();
    }
  });
  const out: number[] = [];
  for (const b of blocks) for (let k = 0; k < b.n; k++) out.push(b.sum / b.n + out.length * gap);
  // Keep the row inside the lane: push right of `lo`, then back left from `hi`.
  if (out.length && out[0] < lo) out[0] = lo;
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + gap);
  if (out.length && out[out.length - 1] > hi) {
    out[out.length - 1] = hi;
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - gap);
  }
  // A row too long for the lane: spread evenly rather than stack past the start.
  if (out.length && out[0] < lo) {
    const span = out.length > 1 ? (hi - lo) / (out.length - 1) : 0;
    return out.map((_, i) => lo + i * span);
  }
  return out;
}

// Pin diameter for `n` pins on a lane `width` px wide: the full size when they
// fit side by side with `pad` px between them, smaller (never below `min`) when
// they don't, e.g. on a phone with a busy plan. Whole pixels.
export function fitPinSize(n: number, width: number, max: number, min: number, pad = 2): number {
  if (n <= 1) return max;
  const room = Math.floor(width / (n - 1) - pad);
  return Math.max(min, Math.min(max, room));
}

// --- Milestone key ------------------------------------------------------------------
// The key under the lane lists each milestone once, by age, emoji and name.
// Repeats of the same thing (three "A kid starts college", a "New car" event
// added twice) fold into one entry with every age: "54 · 57 · 58 🎓 Kids start
// college". Items fold when they are the same kind with the same emoji and the
// same fold name (`plural` when given, else the label); the entry then reads
// `plural`. Entries are ordered by their first age. Each item is kept, so every
// age can still be acted on from the key.
export interface KeyItem { id: string; kind: string; icon: string; label: string; plural?: string; age: number }
export interface KeyEntry<T extends KeyItem> { key: string; kind: string; icon: string; name: string; ages: number[]; items: T[] }

export function foldKey<T extends KeyItem>(items: T[]): KeyEntry<T>[] {
  const byKey = new Map<string, T[]>();
  for (const it of [...items].sort((a, b) => a.age - b.age)) {
    const k = `${it.kind}\u0000${it.icon}\u0000${it.plural ?? it.label}`;
    byKey.set(k, [...(byKey.get(k) ?? []), it]);
  }
  return [...byKey.entries()].map(([key, its]) => ({
    key, kind: its[0].kind, icon: its[0].icon,
    // One item keeps its own wording ("2 kids start college"); a fold uses the plural.
    name: its.length > 1 ? (its[0].plural ?? its[0].label) : its[0].label,
    ages: its.map(i => i.age),
    items: its,
  })).sort((a, b) => a.ages[0] - b.ages[0] || a.key.localeCompare(b.key));
}
