import { useMemo, useCallback, useRef, useState, useEffect, useDeferredValue } from 'react';
import { ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, ReferenceArea } from 'recharts';
import { useApi } from '../hooks/useApi.ts';
import { usePersistentState, writePersistent } from '../hooks/usePersistentState.ts';
import TopNav, { type View } from '../components/TopNav.tsx';
import { ssClaimFactor, ssPaidAnnual, ssEstimateAtFullAge, ssBestClaimAge, clampClaimAge, SS_FULL_AGE } from '../lib/socialSecurity.ts';
import { MONTE_CARLO_RUNS, DEFAULT_ASSUMPTIONS, DEFAULT_EARNERS, MARKET_PRESET_DATA, MAX_VOLATILITY, padEarners, type Assumptions, type Earner } from '../lib/forecastConfig.ts';
import { runForecastSim, backcastHistory, bandOnReaching, balanceYearsOut, flowYearsOut, deflateReal, baselineMedianAt, medianGrowth, presetAverageReturn, GLIDE_EQUITY_START, GLIDE_EQUITY_END, DEFAULT_REPEAT_EVERY_YEARS, repeatEveryYears, rmdStartAge, birthYearFor, type SimInput, type SimRealEstate, type SimResult } from '../lib/forecastSim.ts';
import { startingPools, grossFromTakeHome, looksLikeTakeHome, forecastManual, type TakeHomeTax } from '../lib/forecastInputs.ts';
import { monthAfter } from '@shared/liability';
import { localTodayIso } from '../lib/liabilityDisplay.ts';
import { fmtMoney, fmtMoneyCompact, fmtDate, fmtMonth, MINUS } from '../lib/format.ts';
import { DEFAULT_TAX_PLAN, normalizeTaxPlan, resolveFiling, simTaxFor, type TaxPlan } from '../lib/taxPlan.ts';
import TaxPicture, { TaxControls } from '../components/forecast/TaxPicture.tsx';
import Backtest from '../components/forecast/Backtest.tsx';
import SpendingRule from '../components/forecast/SpendingRule.tsx';
import PlanAnswers from '../components/forecast/PlanAnswers.tsx';
import NumberInput from '../components/forecast/NumberInput.tsx';
import { limitRate, limitEarnerAge, limitEndAge, endAgeAfterAges, limitRetireAge, limitUntilAge, limitCollegeStart, contributionWarning, type Limited, type LimitedRate } from '../lib/forecastLimits.ts';
import { HeadTile, AnswerHeadTiles, HEADLINE_ANSWERS } from '../components/forecast/HeadlineTiles.tsx';
import { usePlanAnswers } from '../components/forecast/usePlanAnswers.ts';
import MilestoneLane, { type LaneMark } from '../components/forecast/MilestoneLane.tsx';
import BaselineMenu from '../components/forecast/BaselineMenu.tsx';
import YearTable from '../components/forecast/YearTable.tsx';
import { FitTip } from '../components/forecast/FitTip.tsx';
import { CardHead } from '../components/forecast/ui.tsx';
import { capYAxis, fmtAxisMoneyAt, fmtAxisMoneyAuto, planMilestones, planYearLabel, planYearSpanText, planTaxYear, payoffPlanYear } from '../lib/forecastDisplay.ts';
import { ChartTip, tipProps } from '../components/ChartTooltip.tsx';
import { earnerSummary, ssSummary, spendingSummary, savingsSummary, homeSummary, familySummary, assumptionsSummary, leverPhrases, whatIfSentence,
  peopleShort, spendingShort, savingsShort, homeFamilyShort, ratesShort, retiresLabel } from '../lib/forecastSummaries.ts';
import PlanTabs, { type PlanTabNote } from '../components/forecast/PlanTabs.tsx';
import { resolvePlanTab, tabForSection, sectionAnchor, type PlanTab } from '../components/forecast/planTabs.ts';
import TodayTile from '../components/forecast/TodayTile.tsx';
import ScenarioSwitcher from '../components/forecast/ScenarioSwitcher.tsx';
import { ScenarioChips, ScenarioTable, SaveAsScenarioButton } from '../components/forecast/ScenarioCompare.tsx';
import { useScenarios } from '../components/forecast/useScenarios.ts';
import { successStatus } from '../lib/forecastHeadline.ts';
import { makePin, canTrack, type PinnedBaseline } from '../lib/planTrack.ts';
import { withTodaysAges, withScenarioLines, applyLevers, leversToPlan, leversAgainstPlan, type ScenarioSettings } from '../lib/forecastScenarios.ts';
import { DEFAULT_BACKTEST_SETTINGS, normalizeBacktestSettings, simExtrasFor, summarizeCuts, type BacktestSettings } from '../lib/backtest.ts';
import { DEFAULT_WITHDRAWAL_RULE, normalizeWithdrawalRule, RULE_LABELS, type WithdrawalRule } from '../lib/withdrawalRules.ts';
import { monthlyMortgagePayment, payoffYearsFromNow } from '../lib/mortgage.ts';

interface Snapshot { date: string; accounts_total: number; real_estate_total: number; net_worth: number }
// Properties from the Net Worth breakdown — loan terms + carrying costs drive the
// Forecast's explicit real-estate model (value appreciates, mortgage amortizes,
// housing outflow charged until payoff).
interface FcProperty {
  id: number; address: string;
  zestimate: number | null; mortgage_balance: number;
  mortgage_principal: number | null; mortgage_rate: number | null;
  mortgage_start: string | null; mortgage_term_years: number | null;
  property_tax_annual: number | null; insurance_annual: number | null; hoa_annual: number | null;
  rental_income_annual: number | null;
}
// Manual assets/liabilities from the Net Worth breakdown. A set interest_rate
// pulls the entry out of the volatile investment pool and grows it steadily.
interface FcManualAsset { id: number; value: number; interest_rate: number | null }
// Manual debts: the balance owed is positive here (net worth stores it negative).
interface FcManualLiability { id: number; name: string; liability_type: string; balance: number; interest_rate: number | null; monthly_payment: number | null }
interface Breakdown { properties: FcProperty[]; manualAssets: FcManualAsset[]; manualLiabilities?: FcManualLiability[] }
interface Projection {
  months: { month: string; spending: number; income: number }[];
  monthsAnalyzed: number;
  avgMonthlySpending: number;
  avgMonthlyIncome: number;
  trendPctPerYear: number;
  byCategory: { category: string; avgMonthly: number }[];
}

type TaxBucket = 'taxable' | 'pretax' | 'roth' | 'hsa' | 'college';
interface TaxAccount { id: string; name: string; org_name: string; balance: number; bucket: TaxBucket }
interface TaxBucketsResp { buckets: TaxBucket[]; totals: Record<TaxBucket, number>; accounts: TaxAccount[] }

const BUCKET_META: Record<TaxBucket, { label: string; color: string; hint: string }> = {
  taxable: { label: 'Taxable', color: 'var(--accent)', hint: 'Brokerage, checking, savings: withdrawn first, no penalty.' },
  pretax: { label: 'Pre-tax', color: 'var(--amber)', hint: '401(k)/403(b)/IRA: taxed on withdrawal, 10% penalty before 59½, required withdrawals from 73 (born 1951–1959) or 75 (born 1960 or later).' },
  roth: { label: 'Roth', color: 'var(--green)', hint: 'Roth IRA/401(k): tax-free growth and withdrawals.' },
  hsa: { label: 'HSA', color: 'var(--chart-5)', hint: 'Triple tax-advantaged: left to grow until needed last.' },
  college: { label: '529', color: 'var(--accent-2)', hint: 'Education savings (529, Coverdell, Trump Account): spent first on college costs.' },
};

// Life events live as draggable chips on the chart. Retirement is per-earner (below).
//   oneTime        — a one-off cost / big purchase at `age` (e.g. a home, a car)
//   recurring      — an annual expense from `age` to `untilAge`
//   recurringEvery — a repeat purchase every `everyYears` (e.g. a new car every 8y)
//   income         — an income change at `age`; `amount` is $/yr, or a % if `isPct`
//   kid            — a (future) child born when earner 0 is `age`; feeds the kid model
type EventType = 'oneTime' | 'recurring' | 'recurringEvery' | 'income' | 'kid';
interface LifeEvent {
  id: string; label: string; icon: string; type: EventType; age: number; amount: number;
  untilAge?: number;   // recurring / recurringEvery end age
  everyYears?: number; // recurringEvery period
  isPct?: boolean;     // income: amount is a % raise rather than $/yr
  isSale?: boolean;    // oneTime: amount is cash in (a sale/windfall), not a cost
}
const EVENT_TYPE_META: Record<EventType, { icon: string; label: string }> = {
  oneTime: { icon: '💸', label: 'Big purchase / one-time cost' },
  recurring: { icon: '🔁', label: 'Recurring expense / yr' },
  recurringEvery: { icon: '🚗', label: 'Repeat purchase every N yrs' },
  income: { icon: '📈', label: 'Income change' },
  kid: { icon: '🧒', label: 'Have a kid' },
};
// Quick-add presets for common life events. Each seeds a fully-formed event (type,
// icon, amount, sign) the user can then fine-tune.
const EVENT_PRESETS: { label: string; icon: string; type: EventType; amount: number; isSale?: boolean; everyYears?: number }[] = [
  { label: 'Buy a home', icon: '🏠', type: 'oneTime', amount: 150000 },
  { label: 'Buy vacation home', icon: '🏖️', type: 'oneTime', amount: 120000 },
  { label: 'Go part time', icon: '🐢', type: 'income', amount: -60000 },
  { label: 'Business sale', icon: '💰', type: 'oneTime', amount: 500000, isSale: true },
  { label: 'New car', icon: '🚗', type: 'recurringEvery', amount: 40000, everyYears: DEFAULT_REPEAT_EVERY_YEARS },
  { label: 'Have a kid', icon: '🧒', type: 'kid', amount: 0 },
];
// Quick icon palette so a "big purchase" can be a home, car, trip, etc.
const ICON_CHOICES = ['💸', '🏠', '🏖️', '🚗', '✈️', '💍', '🛠️', '🏥', '🎓', '💰', '🧒', '🎉'];

// A tax return tells us how many dependent children there are, but not their
// ages. New kid chips from an import seed at this placeholder (and are flagged so
// the user knows to set the real age).
const IMPORTED_KID_AGE = 8;

const DEFAULT_EVENTS: LifeEvent[] = [
  { id: 'home', label: 'Buy a home', icon: '🏠', type: 'oneTime', age: 44, amount: 150000 },
  { id: 'income', label: 'Income raise', icon: '📈', type: 'income', age: 50, amount: 40000 },
  { id: 'expense', label: 'New expense', icon: '💳', type: 'recurring', age: 55, amount: 12000 },
];

// Average US college sticker prices (today's $, ~2024). Tuition & fees vs the
// all-in cost including room & board, for public (in-state) vs private.
const COLLEGE_PRESETS: { label: string; value: number }[] = [
  { label: 'Public · tuition', value: 11000 },
  { label: 'Public · all-in', value: 28000 },
  { label: 'Private · tuition', value: 43000 },
  { label: 'Private · all-in', value: 62000 },
];
// Market presets (lib/forecastConfig.ts): each enters the average yearly return
// whose median path compounds at the preset's annualized rate.
const MARKET_PRESETS = MARKET_PRESET_DATA.map(p => ({ ...p, investReturn: presetAverageReturn(p) }));

// Official IRS contribution limits by calendar year (today's $). Refreshed
// yearly by .github/workflows/update-irs-limits.yml after the IRS publishes its
// COLA adjustments — retirement limits drop in late Oct/Nov, HSA limits the
// prior May. (Edit by hand too if needed.)
//   k401Employee — 402(g) employee elective-deferral cap (401(k)/403(b))
//   k401Total    — 415(c) overall cap (employee + employer), excl. catch-up
//   ira          — Traditional/Roth IRA cap
//   hsaFamily    — HSA family-coverage cap (self-only is ~half)
// Sources: IRS Notice 2025-67 (retirement) & Rev. Proc. 2025-19 (HSA).
interface IrsLimits { k401Employee: number; k401Total: number; ira: number; hsaFamily: number }
const IRS_LIMITS_BY_YEAR: Record<number, IrsLimits> = {
  2024: { k401Employee: 23000, k401Total: 69000, ira: 7000, hsaFamily: 8300 },
  2025: { k401Employee: 23500, k401Total: 70000, ira: 7000, hsaFamily: 8550 },
  2026: { k401Employee: 24500, k401Total: 72000, ira: 7500, hsaFamily: 8750 },
};
// Limits for `year`: exact if known; for future years grow the latest known
// values by `growth` and round to the IRS's typical step so the buttons still
// show sensible round numbers until the table is updated.
function irsLimitsFor(year: number, growth: number): IrsLimits {
  const known = Object.keys(IRS_LIMITS_BY_YEAR).map(Number).sort((a, b) => a - b);
  if (IRS_LIMITS_BY_YEAR[year]) return IRS_LIMITS_BY_YEAR[year];
  if (year <= known[0]) return IRS_LIMITS_BY_YEAR[known[0]];
  const last = known[known.length - 1];
  if (year < last) return IRS_LIMITS_BY_YEAR[last]; // gap in table — use latest
  const base = IRS_LIMITS_BY_YEAR[last], n = year - last;
  const grow = (v: number, step: number) => Math.round(v * Math.pow(1 + growth, n) / step) * step;
  return { k401Employee: grow(base.k401Employee, 500), k401Total: grow(base.k401Total, 1000), ira: grow(base.ira, 500), hsaFamily: grow(base.hsaFamily, 50) };
}

// A child's education cost reported in the dollars of the years they attend
// (nominal — grown by education inflation from today's cost), so the figures
// match what the sim actually spends rather than today's sticker price.
//   ageNow   — the child's age today (negative if not yet born)
//   coverage — fraction the family pays (1 for college, gradCoverage for grad)
// Returns the first attended year (years from now), that year's cost, and the
// nominal total — or null if the child is already past this stage.
function eduCost(ageNow: number, startAge: number, years: number, costToday: number, eduInfl: number, coverage = 1):
  { startsIn: number; perYear0: number; total: number } | null {
  const lastI = startAge - ageNow + years - 1;        // last attended year, from now
  if (lastI < 0) return null;                          // entirely in the past
  const firstI = Math.max(0, startAge - ageNow);
  let total = 0;
  for (let i = firstI; i <= lastI; i++) total += costToday * coverage * Math.pow(1 + eduInfl, i);
  return { startsIn: startAge - ageNow, perYear0: costToday * coverage * Math.pow(1 + eduInfl, firstI), total };
}

// Ages at which an event lands on the chart. Repeat-purchase events (e.g. a new
// car every N years) recur from `age` to `untilAge`; everything else is a single
// point at `age`.
function eventOccurrences(e: LifeEvent, endAge: number): number[] {
  if (e.type !== 'recurringEvery') return [e.age];
  const until = e.untilAge ?? endAge, every = repeatEveryYears(e); // the model's own default when unset
  const out: number[] = [];
  for (let a = e.age; a <= until; a += every) out.push(a);
  return out;
}

const TABS = ['Net Worth', 'Cash Flow', 'Investable assets'] as const;
type Tab = typeof TABS[number];
const TAB_LABEL: Record<Tab, string> = { 'Net Worth': 'Net worth', 'Cash Flow': 'Cash flow', 'Investable assets': 'Investable assets' };

// What-if levers under the chart: temporary overrides layered on the plan so a
// change can be tried without editing the saved inputs. null = follow the plan.
// (The spending lever is the long-standing `spendingAdjust` multiplier.)
interface Levers { retireAge: number | null; extraSave: number; investReturn: number | null }
const NO_LEVERS: Levers = { retireAge: null, extraSave: 0, investReturn: null };

// Status colour for a success probability (the word is successStatus, same thresholds).
const successColor = (pct: number) => (pct >= 90 ? 'var(--green)' : pct >= 70 ? 'var(--amber)' : 'var(--red)');
// A tint is the status colour at 12% (theme tokens, as .db-chip.up/.down are).
const successTint = (pct: number) => `color-mix(in srgb, ${successColor(pct)} 12%, transparent)`;
// Cash-flow colours: the accent against --cf-spend (blue/orange, or orange/sky
// blue in Ember), not green/red, so saving vs drawing down reads by lightness
// too, not hue alone.
const CF_INCOME = 'var(--accent)', CF_SPEND = 'var(--cf-spend)';
// The Cash flow line and table column for what a spending rule actually spends.
const RULE_SPEND_LABEL = 'Spending under your rule (median)';
const RUNS = MONTE_CARLO_RUNS;
const PLOT_LEFT = 60, PLOT_RIGHT = 16;
// The Monte Carlo simulation (and its PRNG/percentile helpers) lives in
// ../lib/forecastSim.ts so it can be unit-tested in isolation.

// Text counterpart to NumberInput: commits on every keystroke and flashes the
// same green "✓ saved" on blur, so renaming an earner gives the same persistence
// feedback the numeric fields do.
function TextInput({ value, onCommit, placeholder, style, ariaLabel, className }: {
  value: string; onCommit: (s: string) => void; placeholder?: string; style?: React.CSSProperties; ariaLabel?: string; className?: string;
}) {
  const [text, setText] = useState(value);
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; setText(value); } }, [value]);
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <input value={text} placeholder={placeholder} aria-label={ariaLabel} className={className} autoComplete="off"
        onChange={e => { setText(e.target.value); last.current = e.target.value; onCommit(e.target.value); dirty.current = true; }}
        onBlur={() => {
          if (!dirty.current) return;
          dirty.current = false; setSaved(true);
          window.clearTimeout(savedTimer.current);
          savedTimer.current = window.setTimeout(() => setSaved(false), 1200);
        }}
        style={{
          ...style,
          borderColor: saved ? 'var(--green)' : (style?.borderColor),
          background: saved ? 'color-mix(in srgb, var(--green) 12%, transparent)' : (style?.background),
          transition: 'border-color 0.3s ease, background-color 0.3s ease',
        }} />
      <span title="Saved" style={{ width: 12, fontSize: 12, fontWeight: 700, color: 'var(--green)', opacity: saved ? 1 : 0, transition: 'opacity 0.3s ease', pointerEvents: 'none' }}>✓</span>
    </span>
  );
}

// Small "×" dismiss / remove control as a real, labelled button.
function XButton({ onClick, label, color = 'var(--muted)', style }: {
  onClick: () => void; label: string; color?: string; style?: React.CSSProperties;
}) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      style={{ background: 'none', border: 'none', padding: '0 3px', borderRadius: 4, color, fontSize: 16, fontWeight: 400, lineHeight: 1, ...style }}>×</button>
  );
}

// One what-if slider: label + current value and the range input. The combined
// effect of every moved slider is one sentence under them (whatIfSentence).
function Lever({ id, label, valueText, min, max, step, value, onChange, active, note, disabled = false }: {
  id: string; label: string; valueText: string; min: number; max: number; step: number; value: number;
  onChange: (n: number) => void; active: boolean;
  disabled?: boolean; // the lever has no effect right now (the return lever while replaying past markets)
  note?: string; // a standing caveat (the return lever while replaying past markets)
}) {
  return (
    <div style={{ background: 'var(--bg)', border: '1px solid ' + (active ? 'color-mix(in srgb, var(--accent) 55%, transparent)' : 'var(--border)'), borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      {/* Label over value at every width: side by side, a long value wrapped
          under its label on some levers and not others. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <label htmlFor={id} style={{ fontSize: 13, color: 'var(--muted)' }}>{label}</label>
        <span style={{ fontSize: 14, fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{valueText}</span>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        onChange={e => onChange(parseFloat(e.target.value))}
        style={{ width: '100%', accentColor: 'var(--accent)', cursor: disabled ? 'not-allowed' : 'pointer', margin: 0, opacity: disabled ? 0.5 : 1 }} />
      {note && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{note}</span>}
    </div>
  );
}

// Chart tooltip: one tidy "Median $X · Range $a – $b" readout (the raw series are a
// stacked transparent base + band WIDTH, which are meaningless on their own). Values
// arrive already deflated when the chart is in today's dollars.
type ChartRow = Record<string, number | undefined>;
function ForecastTooltip({ active, payload, viewBox, tab, yearLabel, currentAge0, money, unit, spendLabel = 'Spending', scenarios = [], currentName }: {
  active?: boolean; payload?: { payload?: ChartRow }[]; viewBox?: { width?: number }; tab: Tab;
  yearLabel: (age: number) => string; // the plan year lived at an age ("2026-27", see planYearLabel)
  currentAge0: number;
  money: (n: number) => string; unit: string; spendLabel?: string;
  scenarios?: { key: string; name: string; color: string }[];   // compared scenarios' median lines, by name
  currentName?: string;   // while comparing: the page's own line's name ("A (current)" / "Current inputs")
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row || typeof row.age !== 'number') return null;
  const num = (k: string) => (typeof row[k] === 'number' ? (row[k] as number) : null);
  const lines: { label: string; value: string; color: string }[] = [];
  const addMedianRange = (medianLabel: string, med: string, lo: string, band: string, color: string, baseKey: string) => {
    const m = num(med), l = num(lo), w = num(band), b = num(baseKey);
    if (m != null) lines.push({ label: medianLabel, value: money(m), color });
    // The past (modeled back-projection) has no spread — nothing to show as a range.
    if (l != null && w != null && w > 0.5) lines.push({ label: 'Range (10th–90th pct)', value: `${money(l)} – ${money(l + w)}`, color: 'var(--muted)' });
    if (b != null) lines.push({ label: 'Baseline median', value: money(b), color: 'var(--muted)' });
  };
  if (tab === 'Net Worth') {
    addMedianRange(currentName ? `${currentName} median` : 'Median net worth', 'p50', 'p10', 'band', 'var(--accent)', 'basep50');
    for (const s of scenarios) { const v = num(s.key); if (v != null) lines.push({ label: `${s.name} median`, value: money(v), color: s.color }); }
  }
  else if (tab === 'Investable assets') addMedianRange('Median investable assets', 'invP50', 'invP10', 'invBand', 'var(--amber)', 'baseInvP50');
  else {
    // Under a spending rule the line is what the rule spends (median); the plan's
    // own spending follows as a muted reference.
    const planned = num('spending'), ruled = num('ruleSpending');
    const inc = num('income'), sp = ruled ?? planned;
    if (inc != null) lines.push({ label: 'Income + SS', value: money(inc), color: CF_INCOME });
    if (sp != null) lines.push({ label: ruled != null ? RULE_SPEND_LABEL : spendLabel, value: money(sp), color: CF_SPEND });
    if (ruled != null && planned != null) lines.push({ label: spendLabel, value: money(planned), color: 'var(--muted)' });
    if (inc != null && sp != null && Math.abs(inc - sp) > 0.5) {
      lines.push(inc >= sp
        ? { label: 'Saving', value: money(inc - sp), color: CF_INCOME }
        : { label: 'Drawing from savings', value: money(sp - inc), color: CF_SPEND });
    }
  }
  // Series rows carry their line's colour as a swatch; the range and baseline
  // rows describe the median above them, so they read muted with no swatch.
  return (
    <ChartTip viewBox={viewBox}
      title={<>Age {row.age} · {yearLabel(row.age)}{row.age < currentAge0 ? ' (modeled past)' : ''}</>}
      rows={lines.map(l => (l.color === 'var(--muted)'
        ? { name: l.label, value: l.value, muted: true }
        : { name: l.label, value: l.value, color: l.color }))}
      foot={unit} />
  );
}

export default function Forecast({ onNavigate, privacy, onTogglePrivacy }: {
  onNavigate: (v: View) => void; privacy: boolean; onTogglePrivacy: () => void;
}) {
  const { data: hist, loading: histLoading, error: histError, refetch: refetchHist } = useApi<Snapshot[]>('/api/net-worth/history?days=10000');
  const { data: projection } = useApi<Projection>('/api/budget/projection');
  const { data: taxData, loading: taxLoading } = useApi<TaxBucketsResp>('/api/net-worth/tax-buckets');
  const { data: breakdown, loading: breakdownLoading } = useApi<Breakdown>('/api/net-worth/breakdown');
  const latest = hist?.[0];
  // Nothing to simulate until the starting balances exist: without a net-worth
  // snapshot (and the tax-bucket / property breakdowns that split it) the sim would
  // run on $0 and flash a bogus "Current net worth $0" before the real data lands.
  const dataReady = !!latest && !taxLoading && !breakdownLoading;
  const baseAccounts = latest?.accounts_total ?? 0;
  const baseRE = latest?.real_estate_total ?? 0;
  // currentNW (and the effective, exclusion-aware bases) are derived below, once
  // the per-asset exclusion state and the property breakdown are available.

  const [tabRaw, setTab] = usePersistentState<string>('mon.fcTab', 'Net Worth');
  // The third tab was called "Success %" before it was renamed to what it plots.
  const tab: Tab = (TABS as readonly string[]).includes(tabRaw) ? tabRaw as Tab : tabRaw === 'Success %' ? 'Investable assets' : 'Net Worth';
  const [a, setA] = usePersistentState<Assumptions>('mon.fcAssumptions', DEFAULT_ASSUMPTIONS);
  const [earnersRaw, setEarnersRaw] = usePersistentState<Earner[]>('mon.fcEarners', DEFAULT_EARNERS);
  // The page and the sim index earners[0] and earners[1]; a persisted list that is
  // too short (or has a junk entry) is padded with the defaults rather than crashing.
  const earners = useMemo(() => padEarners(earnersRaw), [earnersRaw]);
  // padEarners states a Social Security benefit saved before v1.34 at 67 (paying
  // the same amount, lib/socialSecurity.ts). Save that once, so the stored plan
  // (and what the assistant reads) carries the converted benefit too.
  useEffect(() => {
    if (Array.isArray(earnersRaw) && earnersRaw.some(e => e && typeof e === 'object' && !e.ssAtFra)) setEarnersRaw(earners);
  }, [earnersRaw, earners, setEarnersRaw]);
  const setEarners = useCallback((u: Earner[] | ((prev: Earner[]) => Earner[])) =>
    setEarnersRaw(prev => (typeof u === 'function' ? u(padEarners(prev)) : u)), [setEarnersRaw]);
  // Set once the user edits (or imports into) the earner inputs. Until then the
  // age / income / Social Security figures are the built-in placeholders, and the
  // page says so rather than letting them pass for real data.
  const [earnersEdited, setEarnersEdited] = usePersistentState('mon.fcEarnersEdited', false);
  const [events, setEvents] = usePersistentState<LifeEvent[]>('mon.fcEvents', DEFAULT_EVENTS);
  const [kidAges, setKidAges] = usePersistentState<number[]>('mon.fcKidAges', []);
  const [bucketOverrides, setBucketOverrides] = usePersistentState<Record<string, TaxBucket>>('mon.fcBucketOverrides', {});
  // Fields populated by a document import (keys like 'earner0.income',
  // 'assumptions.effTaxRate'), so they can be rendered in the imported colour.
  const [importedSet, setImported] = usePersistentState<Record<string, boolean>>('mon.fcImported', {});
  // A queued import (e.g. from a tax return) handed over by the document importer.
  // Applied here — where the earner/assumption setters live — then cleared.
  const [pendingImport, setPendingImport] = usePersistentState<{
    fields: { annualIncome?: number; spouseIncome?: number; effTaxRate?: number; filingStatus?: string; dependents?: number };
    at: number;
  } | null>('mon.fcPendingImport', null);
  const clearImported = (k: string) => setImported(prev => { if (!prev[k]) return prev; const c = { ...prev }; delete c[k]; return c; });

  // Apply a queued import (e.g. a tax return) into the earner/household inputs and
  // flag the touched fields so they render highlighted. Runs whenever the importer
  // queues one (persisted state syncs across components live), even from another page.
  useEffect(() => {
    if (!pendingImport) return;
    const f = pendingImport.fields ?? {};
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const marks: Record<string, boolean> = {};

    const income = num(f.annualIncome);
    if (income != null || num(f.spouseIncome) != null) setEarnersEdited(true);
    if (income != null) {
      setEarners(prev => prev.map((e, i) => (i === 0 ? { ...e, income } : e)));
      marks['earner0.income'] = true;
    }
    // A joint return (or any spouse wages) implies a two-earner household: turn on
    // the partner earner and fill their income.
    const spouse = num(f.spouseIncome);
    const married = f.filingStatus === 'married';
    if (spouse != null || married) {
      setEarners(prev => prev.map((e, i) => (i === 1
        ? { ...e, enabled: true, ...(spouse != null ? { income: spouse } : {}) }
        : e)));
      if (spouse != null) marks['earner1.income'] = true;
    }
    const eff = num(f.effTaxRate);
    if (eff != null) {
      // Accept a percent (e.g. 24) or an already-fractional rate (0.24).
      const frac = eff > 1 ? eff / 100 : eff;
      setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, effTaxRate: frac }));
      marks['assumptions.effTaxRate'] = true;
    }
    // Dependents (qualifying children) → kid chips, only when none are set yet so
    // we never clobber ages the user already entered. Ages aren't on a return, so
    // they seed at a placeholder and are highlighted for the user to correct.
    const deps = num(f.dependents);
    if (deps != null && deps > 0 && kidAges.length === 0) {
      setKidAges(Array.from({ length: Math.min(Math.round(deps), 8) }, () => IMPORTED_KID_AGE));
      marks['kids'] = true;
    }

    if (Object.keys(marks).length) setImported(prev => ({ ...prev, ...marks }));
    setPendingImport(null);
  }, [pendingImport, kidAges, setEarners, setA, setKidAges, setImported, setPendingImport, setEarnersEdited]);
  const [accountContribs, setAccountContribs] = usePersistentState<Record<string, number>>('mon.fcAccountContribs', {}); // annual $/yr per account id
  // Accounts / properties the user has switched off — excluded from the forecast's
  // starting balances (and contributions). Keyed by account id / property id.
  const [excludedAccounts, setExcludedAccounts] = usePersistentState<Record<string, boolean>>('mon.fcExcludedAccounts', {});
  const [excludedRE, setExcludedRE] = usePersistentState<Record<string, boolean>>('mon.fcExcludedRE', {});
  // Chart unit: "today's dollars" (default — deflated by inflation, so the numbers
  // read like real money) vs nominal "future dollars". A new key, so everyone
  // starts on today's dollars once rather than keeping the old nominal default.
  const [realDollars, setRealDollars] = usePersistentState('mon.fcTodayDollars', true);
  const [hsaLast, setHsaLast] = usePersistentState('mon.fcHsaLast', true);
  // Per-property opt-in: this property's equity may be sold/tapped to cover late-life
  // shortfalls (downsize / reverse mortgage). Keyed by property id.
  const [sellableRE, setSellableRE] = usePersistentState<Record<string, boolean>>('mon.fcSellableRE', {});
  const [glidePath, setGlidePath] = usePersistentState('mon.fcGlidePath', false); // de-risk equity exposure with age
  // Bracket tax model + Roth conversions (opt-in; flat rates by default). Its own key, not sent to the assistant.
  const [taxPlanRaw, setTaxPlan] = usePersistentState<TaxPlan>('mon.fcTaxPlan', DEFAULT_TAX_PLAN);
  const taxPlan = useMemo(() => normalizeTaxPlan(taxPlanRaw), [taxPlanRaw]);
  // Historical backtest / return model and the retirement spending rule — their own
  // keys (not fcAssumptions), so they never ship to the AI assistant. Default off.
  const [backtestRaw, setBacktest] = usePersistentState<BacktestSettings>('mon.fcReturnModel', DEFAULT_BACKTEST_SETTINGS);
  const backtestSettings = useMemo(() => normalizeBacktestSettings(backtestRaw), [backtestRaw]);
  const [spendRuleRaw, setSpendRule] = usePersistentState<WithdrawalRule>('mon.fcSpendingRule', DEFAULT_WITHDRAWAL_RULE);
  const spendRule = useMemo(() => normalizeWithdrawalRule(spendRuleRaw), [spendRuleRaw]);
  // A pinned "baseline" snapshot of the projection. When set, the chart overlays it
  // as a dashed ghost line and shows the delta vs. now — so the effect of an edit is
  // visible at a glance without flipping back and forth.
  // New pins also record each band's range and the starting net worth (plan vs actual,
  // lib/planTrack.ts); older pins without them still load.
  const [baseline, setBaseline] = usePersistentState<PinnedBaseline | null>('mon.fcBaseline', null);
  const [collegeOn, setCollegeOn] = usePersistentState('mon.fcCollegeOn', true);
  const [gradOn, setGradOn] = usePersistentState('mon.fcGradOn', false);
  const [seeded, setSeeded] = usePersistentState('mon.fcSeeded', false);
  const [projAnnual, setProjAnnual] = usePersistentState('mon.fcProjAnnual', true); // spending breakdown: show amounts per year vs per month
  // Which "Your plan" tab is open (components/forecast/planTabs.ts). Until one has
  // been picked, the sections left open in the old folding layout (mon.fcGroups,
  // read only) choose it, so the panel opens where the user last worked.
  const [planTabRaw, setPlanTabRaw] = usePersistentState<string>('mon.fcPlanTab', '');
  const [legacyGroups] = usePersistentState<Record<string, boolean>>('mon.fcGroups', {});
  const planTab = resolvePlanTab(planTabRaw, legacyGroups);
  const setPlanTab = (t: PlanTab) => setPlanTabRaw(t);
  // Open the tab that holds an input section (old section ids: 'you', 'ss', …).
  const openGroup = (k: string) => { const t = tabForSection(k); if (t) setPlanTab(t); };
  const [showSpending, setShowSpending] = usePersistentState('mon.fcShowBreakdown', false); // spending breakdown (from transactions) on the Spending tab
  const [showAccounts, setShowAccounts] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null); // open life-event editor
  const [addMode, setAddMode] = useState(false); // arm chart click-to-add so stray clicks don't spawn events
  const [addMenuOpen, setAddMenuOpen] = useState(false); // life-event quick-add preset menu
  // Inputs section to scroll to once its tab has opened (from a milestone pin).
  const [scrollTo, setScrollTo] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false); // header ⋯ menu (reset)
  const addMenuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  // Close the header / add-event menus on a press anywhere outside them.
  useEffect(() => {
    if (!addMenuOpen && !moreOpen) return;
    function onDown(e: PointerEvent) {
      const t = e.target as Node;
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(t)) setAddMenuOpen(false);
      if (moreOpen && moreRef.current && !moreRef.current.contains(t)) setMoreOpen(false);
    }
    // Escape closes them too, like the Baseline menu.
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') { setAddMenuOpen(false); setMoreOpen(false); } }
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey); };
  }, [addMenuOpen, moreOpen]);

  // Restore the planning inputs to their defaults. Account bucket/contribution
  // settings are intentionally preserved (they reflect the user's real accounts);
  // clearing `seeded` lets income/spending re-seed from transaction data.
  function resetAll() {
    setMoreOpen(false);
    if (!confirm('Reset forecast assumptions, earners, and life events to defaults? Your account buckets and per-account contributions are kept.')) return;
    setA(DEFAULT_ASSUMPTIONS);
    setLevers(NO_LEVERS);
    setSpendingAdjust(1);
    setEarners(DEFAULT_EARNERS);
    setEarnersEdited(false);
    setEvents(DEFAULT_EVENTS);
    setKidAges([]);
    setSeeded(false);
    setAddMode(false);
    setImported({});
    setPendingImport(null);
    setTaxPlan(DEFAULT_TAX_PLAN);
    setBacktest(DEFAULT_BACKTEST_SETTINGS);
    setSpendRule(DEFAULT_WITHDRAWAL_RULE);
  }
  const [prevApplied, setPrevApplied] = usePersistentState<{ income: number; spending: number } | null>('mon.fcPrevApplied', null); // undo for "use my actual"
  const [spendingAdjust, setSpendingAdjust] = usePersistentState('mon.fcSpendingAdjust', 1); // what-if spending multiplier (the Spending lever)
  const [leversRaw, setLevers] = usePersistentState<Levers>('mon.fcLevers', NO_LEVERS);
  const levers = useMemo(() => ({ ...NO_LEVERS, ...leversRaw }), [leversRaw]);

  // Backfill any assumption fields added after a user's state was persisted.
  // Memoized so it keeps a stable reference across renders — otherwise the
  // expensive `sim` useMemo below (which lists A as a dependency) would re-run
  // on every render, e.g. when switching tabs.
  const A = useMemo(() => ({ ...DEFAULT_ASSUMPTIONS, ...a }), [a]);
  const infl = A.inflation, costPerKid = A.costPerKid, kidIndependentAge = A.kidIndependentAge;
  // Current-year IRS contribution limits, used by the per-account "max" buttons.
  const limitYear = new Date().getFullYear();
  const irs = useMemo(() => irsLimitsFor(limitYear, A.limitGrowth), [limitYear, A.limitGrowth]);
  // Timeline is driven by earner 0's current age (both earners now show the row).
  const currentAge0 = earners[0]?.currentAge ?? A.currentAge;
  // Pin the chart card only while it fits in the window (see .fc-sticky.fits).
  const stickyRef = useRef<HTMLDivElement>(null);
  const [stickyFits, setStickyFits] = useState(true);
  useEffect(() => {
    const el = stickyRef.current;
    if (!el) return;
    const check = () => setStickyFits(el.offsetHeight + 72 <= window.innerHeight);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    window.addEventListener('resize', check);
    return () => { ro.disconnect(); window.removeEventListener('resize', check); };
  }, [dataReady]); // the card mounts once the data has loaded
  const yearNow = new Date().getFullYear(); // for the chart's age→year axis labels
  // The plan counts years from today: plan year i is the twelve months from today's
  // date i years on, named by the span it covers ("2026-27") and taxed with the
  // tables of the calendar year most of it falls in (lib/forecastDisplay.ts).
  const planStart = useMemo(() => new Date(), []);
  const taxYear0 = planTaxYear(planStart);
  const yearLabel = useCallback((age: number) => planYearLabel(planStart, age - currentAge0), [planStart, currentAge0]);
  // Age required withdrawals begin for the primary earner (73 or 75 by birth year),
  // the same rule the simulation applies.
  const rmdAge = rmdStartAge(birthYearFor(yearNow, currentAge0));
  // Preceding years shown on the chart (modeled back-projection). The axis starts
  // at startAge; events can be placed back to there to set past life events whose
  // forward implications (a mortgage, recurring costs, a kid) the model carries.
  const [historyYears, setHistoryYears] = usePersistentState('mon.fcHistoryYears', 0);
  const startAge = Math.max(0, currentAge0 - Math.max(0, historyYears));

  // Explicit real-estate model from the user's properties (loan terms + carrying
  // costs). Null when there are no properties, which keeps the legacy baseRE path.
  const realEstate = useMemo<SimRealEstate | null>(() => {
    const props = (breakdown?.properties ?? []).filter(p => !excludedRE[String(p.id)]);
    if (!props.length) return null;
    const properties = props.map(p => {
      const hasTerms = p.mortgage_principal != null && p.mortgage_rate != null && !!p.mortgage_start;
      // With loan terms the mortgage amortizes; a manual balance is held static
      // (subtracts from equity, no paydown and no modeled payment).
      const ratePct = hasTerms ? (p.mortgage_rate as number) : 0;
      const monthlyPI = hasTerms ? monthlyMortgagePayment(p.mortgage_principal as number, p.mortgage_rate as number, p.mortgage_term_years ?? 30) : 0;
      return { value: p.zestimate ?? 0, balance: p.mortgage_balance ?? 0, ratePct, monthlyPI, sellable: !!sellableRE[String(p.id)] };
    });
    if (properties.reduce((t, p) => t + p.value, 0) <= 0) return null;
    const sum = (sel: (p: FcProperty) => number | null) => props.reduce((t, p) => t + (sel(p) ?? 0), 0);
    return {
      properties,
      propertyTaxAnnual: sum(p => p.property_tax_annual),
      insuranceAnnual: sum(p => p.insurance_annual),
      hoaAnnual: sum(p => p.hoa_annual),
      rentalIncomeAnnual: sum(p => p.rental_income_annual),
      taxGrowth: A.propertyTaxGrowth, insuranceGrowth: A.insuranceGrowth, hoaGrowth: A.hoaGrowth, rentalGrowth: A.rentalGrowth,
    };
  }, [breakdown, excludedRE, sellableRE, A.propertyTaxGrowth, A.insuranceGrowth, A.hoaGrowth, A.rentalGrowth]);
  // Each included loan's remaining term, for its own payoff pin and chart line
  // (planMilestones puts each in the plan year that holds its last payment, the
  // same row the Year by year table shows it in). Named by the street part of
  // the address, which the page already shows.
  const payoffs = useMemo(() => (breakdown?.properties ?? [])
    .filter(p => !excludedRE[String(p.id)] && p.mortgage_start && p.mortgage_principal != null)
    .map(p => ({ name: (p.address || 'Home').split(',')[0].trim(), yearsFromNow: payoffYearsFromNow(p.mortgage_start as string, p.mortgage_term_years ?? 30) })),
  [breakdown, excludedRE]);
  const payoffAges = payoffs.filter(p => p.yearsFromNow > 0).map(p => currentAge0 + payoffPlanYear(p.yearsFromNow));

  // Drop any events persisted under the old schema (e.g. the retired 'retire'
  // type) so they don't render as dead chips. Runs once on mount.
  useEffect(() => {
    setEvents(prev => {
      const validTypes: EventType[] = ['oneTime', 'recurring', 'recurringEvery', 'income', 'kid'];
      const valid = prev.filter(e => validTypes.includes(e.type));
      return valid.length === prev.length ? prev : valid;
    });
    // Earner 0's age used to live in Assumptions.currentAge. Carry it over once
    // for users migrating from that schema — but ONLY while earner 0's age is
    // still the untouched default. Never overwrite an age the user has set, or
    // it silently reverts on every remount (the legacy field is frozen now).
    if (a.currentAge != null) setEarners(prev => prev.map((e, i) =>
      (i === 0 && e.currentAge === DEFAULT_EARNERS[0].currentAge && a.currentAge !== e.currentAge)
        ? { ...e, currentAge: a.currentAge! } : e));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The Budget's income is the average of deposits: take-home pay. The income box
  // is gross pay, which the model taxes, so a seeded figure is grossed up first by
  // undoing the plan's own year-one tax (lib/forecastInputs.ts). `incomeEstimate`
  // remembers the take-home it came from, to say so under the box while the box
  // still holds that gross. Pre-tax payroll deductions can't be seen in deposits,
  // so they are not added back (the income tip says so).
  const [incomeEstimate, setIncomeEstimate] = usePersistentState<{ takeHome: number; gross: number } | null>('mon.fcIncomeEstimate', null);
  const [takeHomeHintOff, setTakeHomeHintOff] = usePersistentState('mon.fcTakeHomeHintOff', false);
  const takeHomeTax = useMemo<TakeHomeTax>(() => {
    const ages = earners.filter((e, i) => i === 0 || e.enabled).map(e => e.currentAge);
    return {
      mode: taxPlan.mode, effTaxRate: A.effTaxRate, filing: resolveFiling(taxPlan, !!earners[1]?.enabled),
      stateRate: taxPlan.stateRate, year: taxYear0, infl, age65Count: ages.filter(a => a >= 65).length,
    };
  }, [taxPlan, A.effTaxRate, earners, infl, taxYear0]);
  const grossOf = useCallback((takeHome: number) => {
    const g = grossFromTakeHome(takeHome, takeHomeTax);
    return g == null ? takeHome : Math.round(g);
  }, [takeHomeTax]);

  // Seed income/spending from real transaction data, once. A value imported from
  // a document (e.g. income from a tax return) is an explicit choice and wins, so
  // don't overwrite a field the user has imported.
  useEffect(() => {
    if (projection && projection.monthsAnalyzed > 0 && !seeded) {
      setSeeded(true);
      if (projection.avgMonthlySpending > 0) setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, annualSpending: projection.avgMonthlySpending * 12 }));
      if (projection.avgMonthlyIncome > 0 && !importedSet['earner0.income']) {
        const takeHome = projection.avgMonthlyIncome * 12, gross = grossOf(takeHome);
        setEarners(prev => prev.map((e, i) => (i === 0 ? { ...e, income: gross } : e)));
        setIncomeEstimate({ takeHome, gross });
      }
    }
  }, [projection, seeded, importedSet, setA, setEarners, setSeeded, grossOf, setIncomeEstimate]);

  const money = (n: number, opts?: { cents?: boolean; sign?: boolean }) => (privacy ? '••••••' : fmtMoney(n, opts));
  const moneyM = (n: number) => (privacy ? '•••' : fmtMoneyCompact(n));

  const bucketOf = (acc: TaxAccount): TaxBucket => bucketOverrides[acc.id] ?? acc.bucket;
  const acctExcluded = (acc: TaxAccount) => !!excludedAccounts[acc.id];

  // Effective starting balances after the user's per-asset exclusions: the dashboard
  // totals minus anything switched off. With nothing excluded these equal the raw
  // totals, so the default forecast is unchanged.
  const excludedAcctBal = (taxData?.accounts ?? []).filter(acctExcluded).reduce((t, a) => t + a.balance, 0);
  const effBaseAccounts = Math.max(0, baseAccounts - excludedAcctBal);
  const effBaseRE = breakdown
    ? breakdown.properties.filter(p => !excludedRE[String(p.id)]).reduce((t, p) => t + ((p.zestimate ?? 0) - (p.mortgage_balance ?? 0)), 0)
    : baseRE;
  const currentNW = effBaseAccounts + effBaseRE;

  // Manual assets/liabilities (lib/forecastInputs.ts forecastManual): entries the
  // user gave an explicit rate are pulled out of the volatile investment pool and
  // grown steadily at their own rate in the sim instead; a debt with a monthly
  // payment is paid down on its schedule; anything else stays in the pool (legacy).
  const manualIn = useMemo(
    () => forecastManual(breakdown?.manualAssets ?? [], breakdown?.manualLiabilities ?? []),
    [breakdown],
  );
  const manualRated = manualIn.rated;
  const debtsIn = manualIn.debts;
  // The investment pools start from the accounts total minus the rated sleeve, so
  // those dollars aren't double-counted (they compound in the sleeve instead), and
  // plus what the paid-down debts owe (the sim subtracts their balance each year).
  const manualSleeveTotal = manualIn.sleeveTotal;
  const effLiquidAccounts = Math.max(0, effBaseAccounts - manualSleeveTotal + manualIn.debtOwed);
  // Each paid-down debt's payoff, for its pin and the Spending line (months from
  // today; null = the payment never pays it off).
  const debtPayoffs = useMemo(() => manualIn.payoffs.map(p => ({ name: p.name, yearsFromNow: p.months == null ? 0 : p.months / 12 })), [manualIn]);
  const debtNote = useMemo(() => {
    if (!manualIn.debts.length) return null;
    const yearly = manualIn.debts.reduce((t, d) => t + 12 * d.payment, 0);
    const never = manualIn.payoffs.some(p => p.months == null);
    const last = Math.max(...manualIn.payoffs.map(p => p.months ?? 0));
    const month = monthAfter(localTodayIso(), last);
    return { yearly, ends: never || !month ? null : fmtMonth(`${month}-01`) };
  }, [manualIn]);

  // Starting pool balances by tax bucket (excluded accounts dropped). Each
  // tax-advantaged bucket starts at what its accounts hold; money outside the
  // accounts (manual assets without a rate, less card and other debts) is taxable.
  // They still sum to the liquid total, so the headline is unchanged
  // (lib/forecastInputs.ts startingPools).
  const startPools = useMemo(() => {
    const raw: Record<TaxBucket, number> = { taxable: 0, pretax: 0, roth: 0, hsa: 0, college: 0 };
    for (const acc of taxData?.accounts ?? []) { if (acctExcluded(acc)) continue; raw[bucketOf(acc)] += acc.balance; }
    return startingPools(raw, effLiquidAccounts);
  }, [taxData, bucketOverrides, excludedAccounts, effLiquidAccounts]); // eslint-disable-line react-hooks/exhaustive-deps
  const pools0 = startPools.pools;

  // Annual contributions (today's $) summed per bucket — excluded accounts don't contribute.
  // A callback too, so a saved scenario's contributions map onto today's accounts the same way.
  const contribFor = useCallback((contribs: Record<string, number>) => {
    const r: Record<TaxBucket, number> = { taxable: 0, pretax: 0, roth: 0, hsa: 0, college: 0 };
    for (const acc of taxData?.accounts ?? []) { if (acctExcluded(acc)) continue; r[bucketOf(acc)] += contribs[acc.id] || 0; }
    return r;
  }, [taxData, bucketOverrides, excludedAccounts]); // eslint-disable-line react-hooks/exhaustive-deps
  const contribByBucket = useMemo(() => contribFor(accountContribs), [contribFor, accountContribs]);

  // Bracket tax settings for the sim — undefined in flat mode, so the default sim
  // input is exactly what it was before. A blank conversion start is left for the
  // sim to resolve from earner 0's retirement age, so the Retire lever moves it.
  const simTax = useMemo(() => simTaxFor(taxPlan, { twoEarners: !!earners[1]?.enabled }), [taxPlan, earners]);
  // Return model + spending rule fields for the sim — {} with the defaults.
  const simExtras = useMemo(() => simExtrasFor(backtestSettings, spendRule), [backtestSettings, spendRule]);
  // The plan's sim input (no levers). Each what-if variant below is this with a
  // few fields swapped, so the plan, the combined what-if and each lever's own
  // effect all come from the same model.
  const planInput = useMemo<SimInput>(() => ({
    A, currentAge0, infl, costPerKid, kidIndependentAge,
    kidAges, events, earners, pools0, contribByBucket, baseRE: effBaseRE,
    hsaLast, collegeOn, gradOn, spendingAdjust: 1, glidePath,
    realEstate: realEstate ?? undefined, manualAssets: manualRated, runs: RUNS,
    // Only when there are any, so a plan without debts is the input it was.
    ...(debtsIn.length ? { debts: debtsIn } : {}),
    yearNow, taxYearNow: taxYear0,
    ...(simTax ? { tax: simTax } : {}),
    ...simExtras,
  }), [A, currentAge0, infl, costPerKid, kidIndependentAge, kidAges, events, earners, pools0, contribByBucket, effBaseRE, hsaLast, collegeOn, gradOn, glidePath, realEstate, manualRated, debtsIn, simTax, simExtras, yearNow, taxYear0]);
  // Apply lever overrides: retirement age (earner 0), a spending multiplier,
  // extra yearly saving and the return (lib/forecastScenarios.ts applyLevers).
  // The plan's own simulation, without levers: whether it replays past markets,
  // which the return lever then has no part in.
  const planSim = useMemo<SimResult>(() => (dataReady ? runForecastSim(planInput) : { bands: [], successPct: 0 }),
    [planInput, dataReady]);
  const pastMarkets = !!planSim.historical && !planSim.historical.fallback;
  const withLevers = useCallback((l: Levers, spendAdj: number): SimInput => applyLevers(planInput, l, spendAdj, { ignoreReturn: pastMarkets }),
    [planInput, pastMarkets]);

  // Sliders update every tick while dragged; let the sims trail a frame behind so
  // the thumb stays smooth.
  const dLevers = useDeferredValue(levers);
  const dSpendAdj = useDeferredValue(spendingAdjust);
  const retireLeverOn = dLevers.retireAge != null && dLevers.retireAge !== (earners[0]?.retireAge ?? 65);
  const returnLeverOn = !pastMarkets && dLevers.investReturn != null && Math.abs(dLevers.investReturn - A.investReturn) > 1e-9;
  const saveLeverOn = dLevers.extraSave > 0;
  const spendLeverOn = Math.abs(dSpendAdj - 1) > 1e-9;
  const anyLever = retireLeverOn || returnLeverOn || saveLeverOn || spendLeverOn;

  const EMPTY_SIM: SimResult = { bands: [], successPct: 0 };
  // What the page shows: the plan with every active lever applied.
  const sim = useMemo<SimResult>(() => (!dataReady ? EMPTY_SIM : anyLever ? runForecastSim(withLevers(dLevers, dSpendAdj)) : planSim),
    [withLevers, dLevers, dSpendAdj, anyLever, planSim, dataReady]); // eslint-disable-line react-hooks/exhaustive-deps
  // The shown plan without its Roth conversions, for the Tax picture's comparison.
  // With brackets and conversions on, one simulation costs ~100 ms, so it is run
  // only while the Tax picture is open, and a moment after the inputs settle (not
  // on every tick of a lever drag). Until then the last comparison stays shown.
  const [taxPictureOpen] = usePersistentState('mon.fcTaxOpen', true);
  const noConvInput = useMemo(() => (dataReady && taxPictureOpen && simTax?.conversions ? { ...withLevers(dLevers, dSpendAdj), tax: { ...simTax, conversions: null } } : null),
    [withLevers, dLevers, dSpendAdj, simTax, dataReady, taxPictureOpen]);
  const [simNoConv, setSimNoConv] = useState<SimResult | null>(null);
  useEffect(() => {
    if (!noConvInput) { setSimNoConv(null); return; }
    const t = setTimeout(() => setSimNoConv(runForecastSim(noConvInput)), 250);
    return () => clearTimeout(t);
  }, [noConvInput]);

  // The assistant's summary always describes the default model (random futures,
  // steady spending), so the backtest settings never reach it. That takes its
  // own simulation when they are on; it is run in the summary's (debounced)
  // effect below rather than on every render.
  const extrasOn = Object.keys(simExtras).length > 0;
  // The shown forecast's input, for the on-demand backtest (stable between renders).
  const shownInput = useMemo(() => (dataReady ? withLevers(dLevers, dSpendAdj) : null), [withLevers, dLevers, dSpendAdj, dataReady]);
  const histOn = !!sim.historical && !sim.historical.fallback;
  // Where the shown numbers come from, for the header, hero and table wording:
  // "N past starting years (first–last)" when replaying history, else the Monte Carlo runs.
  const histStarts = histOn ? sim.historical!.starts : [];
  const histSpanText = histStarts.length
    ? `${histStarts.length} past starting year${histStarts.length === 1 ? '' : 's'} (${histStarts[0].startYear}–${histStarts[histStarts.length - 1].startYear})`
    : '';
  // A non-steady spending rule trades running out for spending cuts, so the success
  // figure is labelled as such and shown with the cuts it took; the spending line
  // and column stay the plan (before the rule).
  const ruleOn = spendRule.kind !== 'fixed';
  const ruleCuts = useMemo(() => (ruleOn && sim.paths?.length ? summarizeCuts(sim.paths) : null), [ruleOn, sim.paths]);
  const spendLabel = ruleOn ? 'Planned spending' : 'Spending';

  // Modeled back-projection for the preceding years (empty when historyYears = 0).
  const backBands = useMemo(() => dataReady && historyYears > 0 ? backcastHistory(withLevers(dLevers, dSpendAdj), startAge) : [],
    [historyYears, startAge, withLevers, dLevers, dSpendAdj, dataReady]);
  // Full age series = past (back-projection) + future (Monte Carlo).
  const allBands = useMemo(() => [...backBands, ...sim.bands], [backBands, sim.bands]);

  const finalBand = sim.bands.length ? sim.bands[sim.bands.length - 1] : null;
  const futureNW = finalBand ? finalBand.p50 : currentNW;
  // 10th–90th percentile spread of the final-year simulated outcomes (an 80% range of outcomes, not a statistical confidence interval).
  const futureLo = finalBand ? finalBand.p10 : currentNW;
  const futureHi = finalBand ? finalBand.p10 + finalBand.band : currentNW;
  const deltaPct = currentNW ? ((futureNW - currentNW) / currentNW) * 100 : 0;
  // Follows the Retire lever, so the hero, markers and table match what's charted.
  const retireAge0 = dLevers.retireAge ?? earners[0]?.retireAge ?? 65;
  // Projected net worth ON REACHING the primary earner's retirement age. A band
  // labeled age X is the balance at the END of age X, so the balance at the start of
  // retirement is the band for retireAge0 − 1 (not retireAge0, which already includes
  // a full year of retirement draws). Today's net worth if retirement is now/past;
  // the final band if it lands beyond the plan horizon.
  const retireBand = bandOnReaching(sim.bands, currentAge0, retireAge0);
  // Years from today that the retirement figure is actually priced at (for the
  // today's-dollars deflator): the shown band's own age, never the nominal retireAge0.
  const retireYearsOut = retireBand ? balanceYearsOut(retireBand.age, currentAge0) : 0;
  const finalYearsOut = finalBand ? balanceYearsOut(finalBand.age, currentAge0) : 0;
  const retireNW = retireBand ? retireBand.p50 : currentNW;
  const retireLo = retireBand ? retireBand.p10 : currentNW;
  const retireHi = retireBand ? retireBand.p10 + retireBand.band : currentNW;

  // Named scenarios (PlanAnswers): the page's full set of plan inputs, and loading one back.
  const currentScenario = useMemo<ScenarioSettings>(() => ({
    assumptions: A, earners, events, kidAges, collegeOn, gradOn, hsaLast, glidePath, spendingAdjust, levers,
    accountContribs, taxPlan, returnModel: backtestSettings, spendingRule: spendRule,
  }), [A, earners, events, kidAges, collegeOn, gradOn, hsaLast, glidePath, spendingAdjust, levers, accountContribs, taxPlan, backtestSettings, spendRule]);
  // Today's ages stay as they are on the page (a scenario holds the ages it was
  // saved with, which may be out of date); everything else comes from it.
  const loadScenario = useCallback((saved: ScenarioSettings) => {
    const s = withTodaysAges(saved, { currentAge: currentAge0, earners, kidAges });
    setA(s.assumptions); setEarners(s.earners); setEarnersEdited(true);
    setEvents(s.events as LifeEvent[]); setKidAges(s.kidAges);
    setCollegeOn(s.collegeOn); setGradOn(s.gradOn); setHsaLast(s.hsaLast); setGlidePath(s.glidePath);
    setSpendingAdjust(s.spendingAdjust); setLevers(s.levers); setAccountContribs(s.accountContribs);
    setTaxPlan(s.taxPlan); setBacktest(s.returnModel); setSpendRule(s.spendingRule);
  }, [currentAge0, earners, kidAges, setA, setEarners, setEarnersEdited, setEvents, setKidAges, setCollegeOn, setGradOn, setHsaLast, setGlidePath, setSpendingAdjust, setLevers, setAccountContribs, setTaxPlan, setBacktest, setSpendRule]);
  // Saved scenarios: the title's switcher, What if's "Save as scenario" and the
  // comparison lines on the chart (components/forecast/useScenarios.ts).
  const scn = useScenarios({ current: dataReady ? currentScenario : null, baseInput: dataReady ? planInput : null, contribFor, onLoad: loadScenario });
  const scnLines = useMemo(() => scn.slots.filter(s => s.shown && s.bands).map(s => ({ key: s.key, name: s.name, color: s.color, bands: s.bands! })), [scn.slots]);

  // Merge the pinned baseline's median lines into the chart data (matched by age),
  // and compute the headline deltas the badge shows. No baseline → pass-through.
  // Compared scenarios' median lines join the same rows (scn0…).
  const chartData = useMemo(() => {
    if (!baseline) return withScenarioLines(allBands, scnLines);
    const byAge = new Map(baseline.bands.map(b => [b.age, b]));
    return withScenarioLines(allBands.map(b => {
      const base = byAge.get(b.age);
      return base ? { ...b, basep50: base.p50, baseInvP50: base.invP50 } : b;
    }), scnLines);
  }, [allBands, baseline, scnLines]);
  // "Today's dollars" view: deflate a nominal value at `age` back to present
  // purchasing power. The identity when realDollars is off (factor = 1). Used for
  // both the chart series and the headline figures so they stay in sync.
  // Balances (net worth, investable, real-estate equity, baseline) are END-of-year
  // values: the band at age X is (X − currentAge0 + 1) years out. Income/spending are
  // the year's flows, priced at the middle of the year, so they are half a year less out.
  const deflYears = (v: number, yearsOut: number) => (realDollars ? deflateReal(v, yearsOut, infl) : v);
  const unitLabel = realDollars ? 'in today’s dollars' : 'in future dollars';
  // The chart renders this: the same band series, optionally deflated per-year,
  // plus the Cash Flow tab's gap fills. The gap is drawn as two stacks on a
  // transparent base of min(income, spending): `cfSave` on top where income is
  // higher, `cfDraw` where spending is.
  const displayData = useMemo(() => {
    const balanceKeys = ['p10', 'p50', 'band', 'invP10', 'invP50', 'invBand', 're', 'basep50', 'baseInvP50', 'scn0', 'scn1', 'scn2', 'scn3'] as const;
    const flowKeys = ['income', 'spending', 'ruleSpending'] as const;
    return chartData.map(b => {
      const o: Record<string, number> = { ...b };
      if (realDollars) {
        for (const k of balanceKeys) if (typeof o[k] === 'number') o[k] = deflYears(o[k], balanceYearsOut(b.age, currentAge0));
        for (const k of flowKeys) if (typeof o[k] === 'number') o[k] = deflYears(o[k], flowYearsOut(b.age, currentAge0));
      }
      // The gap is against what is spent: the rule's spending when there is one.
      const out = typeof o.ruleSpending === 'number' ? o.ruleSpending : o.spending;
      if (typeof o.income === 'number' && typeof out === 'number') {
        o.cfBase = Math.min(o.income, out);
        o.cfSave = Math.max(0, o.income - out);
        o.cfDraw = Math.max(0, out - o.income);
      }
      return o;
    });
  }, [chartData, realDollars, infl, currentAge0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Compare now vs the pin at the SAME final age and deflate both sides with the same
  // factor, so the delta follows the Future $/Today's $ toggle like everything else.
  const baseDeltaNW = baseline && finalBand
    ? deflYears(futureNW, finalYearsOut) - deflYears(baselineMedianAt(baseline, finalBand.age), finalYearsOut)
    : null;
  const baseDeltaSucc = baseline ? sim.successPct - baseline.successPct : null;
  const pinnedWhen = baseline ? (() => {
    const d = new Date(baseline.at);
    return `${fmtDate(d, { year: d.getFullYear() !== new Date().getFullYear() })}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  })() : '';
  const pinnedShort = baseline ? fmtDate(new Date(baseline.at), { year: new Date(baseline.at).getFullYear() !== new Date().getFullYear() }) : '';
  const pinBaseline = () => setBaseline(makePin(sim.bands, {
    futureNW, successPct: sim.successPct, startNW: currentNW, recordedNW: latest?.net_worth, at: Date.now(),
  }));
  // Pinning again replaces the plan the Today tile tracks against, so a tracked pin asks first.
  const repinBaseline = () => {
    if (baseline && canTrack(baseline)
      && !confirm(`Replace the baseline? Your net worth has been tracked against it since ${fmtDate(new Date(baseline.at))} (the “Today against your baseline” tile). The new baseline starts tracking from today.`)) return;
    pinBaseline();
  };
  // The pin is also the plan that Plan versus actual tracks, so clearing a pin
  // that is being tracked asks first.
  const clearBaseline = () => {
    if (baseline && canTrack(baseline)
      && !confirm(`Clear the baseline? Your net worth has been tracked against it since ${fmtDate(new Date(baseline.at))} (the “Today against your baseline” tile). Pinning again starts tracking from today.`)) return;
    setBaseline(null);
  };

  // Persist a compact summary of the (client-side) Monte Carlo so the AI assistant
  // can answer planning questions ("am I on track to retire?") with the actual
  // projected numbers — it can't run the simulation itself. Keyed for the assistant
  // to ship with each chat (see AiAssistant). Reflects the last Forecast render.
  // Skipped until the data it's derived from has loaded: before then currentNW is 0
  // and the summary would overwrite the last good one with a net worth of $0.
  // Describes the saved plan, never the unsaved what-if levers.
  const summaryReady = dataReady && !!hist && !!taxData && !!breakdown;
  useEffect(() => {
    if (!summaryReady) return;
    const write = () => {
      const summarySim = extrasOn
        ? runForecastSim({ ...planInput, returnModel: undefined, historicalStockShare: undefined, withdrawal: undefined })
        : planSim;
      const summaryFinal = summarySim.bands.length ? summarySim.bands[summarySim.bands.length - 1] : null;
      if (!summaryFinal) return;
      writePersistent('mon.fcSummary', {
        currentNetWorth: Math.round(currentNW),
        currentAge: currentAge0,
        planToAge: A.endAge,
        // Nominal throughout, with the same balances restated in today's purchasing
        // power (the page's default view) so the assistant can quote the figure the
        // user actually sees on screen.
        dollars: "future (nominal) dollars, except fields ending in TodaysDollars",
        medianNetWorthAtPlanEnd: Math.round(summaryFinal.p50),
        medianNetWorthAtPlanEndTodaysDollars: Math.round(deflateReal(summaryFinal.p50, balanceYearsOut(summaryFinal.age, currentAge0), infl)),
        range80pct: [Math.round(summaryFinal.p10), Math.round(summaryFinal.p10 + summaryFinal.band)],
        successProbabilityPct: summarySim.successPct,
        changeVsTodayPct: Math.round(currentNW ? ((summaryFinal.p50 - currentNW) / currentNW) * 100 : 0),
        // The path, not just the endpoint: every fifth birthday plus the first and
        // last year, so the assistant can speak to (and chart) when the balance
        // peaks, dips or runs low. Same nominal dollars as the figures above.
        trajectory: summarySim.bands
          .filter((b, i, all) => i === 0 || i === all.length - 1 || b.age % 5 === 0)
          .map(b => ({
            age: b.age, year: b.year,
            p10: Math.round(b.p10), median: Math.round(b.p50), p90: Math.round(b.p10 + b.band),
            medianTodaysDollars: Math.round(deflateReal(b.p50, balanceYearsOut(b.age, currentAge0), infl)),
            income: Math.round(b.income), spending: Math.round(b.spending),
          })),
        retirement: earners
          .map((e, i) => (i === 0 || e.enabled ? { earner: e.label, retireAge: e.retireAge } : null))
          .filter(Boolean),
        // Which tax model produced these figures (a setting, no amounts). In bracket
        // mode the flat effTaxRate / retireTaxRate in the assumptions are not used.
        taxModel: taxPlan.mode === 'brackets'
          ? 'federal tax worked out from the IRS brackets each year (the flat effTaxRate and retireTaxRate are not used)'
          : 'flat effective rates (effTaxRate while working, retireTaxRate in retirement)',
        ...(taxPlan.mode === 'brackets' ? { rothConversions: taxPlan.convOn } : {}),
        computedAt: new Date().toISOString(),
      });
    };
    // With the default model the page's own simulation is the summary's: write it
    // now. Otherwise wait for the edits to settle before running the extra one.
    if (!extrasOn) { write(); return; }
    const t = setTimeout(write, 800);
    return () => clearTimeout(t);
  }, [summaryReady, currentNW, currentAge0, A.endAge, planSim, planInput, extrasOn, earners, infl, taxPlan.mode, taxPlan.convOn]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- What-if levers -------------------------------------------------------
  const leverRetire = levers.retireAge ?? earners[0]?.retireAge ?? 65;
  const leverReturn = (pastMarkets ? null : levers.investReturn) ?? A.investReturn;
  const leversDirty = levers.retireAge != null || (levers.investReturn != null && !pastMarkets) || levers.extraSave > 0 || Math.abs(spendingAdjust - 1) > 1e-9;
  // A lever left at the plan's own value is not set (leversAgainstPlan): clear it,
  // so a later change to the plan is followed rather than overridden.
  useEffect(() => {
    const next = leversAgainstPlan(levers, { retireAge: earners[0]?.retireAge ?? 65, investReturn: A.investReturn });
    if (next !== levers) setLevers(next);
  }, [levers, earners, A.investReturn, setLevers]);
  function resetLevers() { setLevers(NO_LEVERS); setSpendingAdjust(1); }
  // Commit every moved lever into the plan's own inputs, then clear the levers.
  // The saved plan simulates exactly as the preview did (leversToPlan).
  function saveLevers() {
    const next = leversToPlan({ assumptions: A, earners, events }, levers, spendingAdjust, {
      currentAge0, ignoreReturn: pastMarkets,
      saveEvent: (amount, untilAge): LifeEvent => ({ id: 's' + Date.now(), label: 'Save more', icon: '💰', type: 'recurring', age: currentAge0, untilAge, amount }),
    });
    if (next.earners !== earners) { setEarnersEdited(true); setEarners(next.earners); }
    if (next.assumptions !== A) setA(next.assumptions);
    if (next.events !== events) setEvents(next.events);
    setSpendingAdjust(1);
    setLevers(NO_LEVERS);
  }

  function updateEvent(id: string, patch: Partial<LifeEvent>) { setEvents(prev => prev.map(e => (e.id === id ? { ...e, ...patch } : e))); }
  function removeEvent(id: string) { setEvents(prev => prev.filter(e => e.id !== id)); }
  function updateEarner(idx: number, patch: Partial<Earner>) { setEarnersEdited(true); setEarners(prev => prev.map((e, i) => (i === idx ? { ...e, ...patch } : e))); }
  const setNum = (key: keyof Assumptions, mul = 1) => (v: string) => setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, [key]: (parseFloat(v) || 0) / mul }));

  // Deep-link a spending category to the Budget page's filtered transactions list.
  function viewCategoryTxns(category: string) {
    try {
      // `from` lets Budget show a "← Back to Forecast" control; the return flag
      // lets us scroll back to this spending box when the user comes back.
      localStorage.setItem('mon.budgetDeepLink', JSON.stringify({ tab: 'transactions', filter: category, from: 'forecast' }));
      localStorage.setItem('mon.forecastReturn', '1');
    } catch { /* ignore */ }
    onNavigate('budget');
  }

  // When returning from a category deep-link, scroll back to the spending box the
  // user was looking at (once the projection data has rendered it).
  const spendingRef = useRef<HTMLDivElement>(null);
  const returnDone = useRef(false);
  useEffect(() => {
    if (returnDone.current) return;
    let want = false;
    try { want = localStorage.getItem('mon.forecastReturn') === '1'; } catch { /* ignore */ }
    if (!want) { returnDone.current = true; return; }
    // The breakdown lives on the Spending tab — make sure it and the breakdown are open.
    if (planTab !== 'spending') setPlanTab('spending');
    if (!showSpending) setShowSpending(true);
    if (projection && spendingRef.current) {
      returnDone.current = true;
      try { localStorage.removeItem('mon.forecastReturn'); } catch { /* ignore */ }
      // Next frame, not now: when the data is already cached this effect runs in
      // the page's first commit, and the app's own scroll-to-top on a tab change
      // (a parent effect, so it runs after this one) would undo the scroll.
      const el = spendingRef.current;
      requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
    }
  }, [projection, dataReady, planTab, showSpending]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- Draggable event markers over the chart ---
  const wrapRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(920);
  const dragId = useRef<string | null>(null);
  // Active drag of the X-axis to pull the timeline into the past (replaces the old
  // History slider). pxPerYear is captured at drag start so the axis rescaling
  // mid-drag doesn't make the gesture jumpy.
  const axisDrag = useRef<{ startX: number; startYears: number; pxPerYear: number } | null>(null);
  const HISTORY_MAX = 30;
  useEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, [dataReady]); // the chart column only mounts once the data has loaded
  const plotW = Math.max(1, w - PLOT_LEFT - PLOT_RIGHT);
  // Age↔pixel mapping spans the full plotted range [startAge, endAge] so event
  // chips and markers line up once the axis is extended into the past.
  const ageToX = (age: number) => PLOT_LEFT + ((age - startAge) / Math.max(1, A.endAge - startAge)) * plotW;
  const xToAge = (clientX: number) => {
    if (!wrapRef.current) return currentAge0;
    const x = clientX - wrapRef.current.getBoundingClientRect().left;
    const age = Math.round(startAge + ((x - PLOT_LEFT) / plotW) * (A.endAge - startAge));
    return Math.max(startAge, Math.min(A.endAge, age));
  };
  const dragMoved = useRef(false);
  useEffect(() => {
    function move(e: PointerEvent) {
      if (!dragId.current) return;
      dragMoved.current = true;
      updateEvent(dragId.current, { age: xToAge(e.clientX) });
    }
    function up() {
      // A press without movement is a click — open that marker's editor.
      if (dragId.current && !dragMoved.current) setEditingId(dragId.current);
      dragId.current = null; dragMoved.current = false;
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [currentAge0, startAge, A.endAge, plotW]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drag the X-axis horizontally to extend the timeline into the past (drag right)
  // or pull it back toward today (drag left) — the back-projection grows/shrinks.
  useEffect(() => {
    function move(e: PointerEvent) {
      const d = axisDrag.current; if (!d) return;
      const deltaYears = Math.round((e.clientX - d.startX) / d.pxPerYear);
      setHistoryYears(Math.max(0, Math.min(HISTORY_MAX, d.startYears + deltaYears)));
    }
    function up() { axisDrag.current = null; }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [setHistoryYears]);

  function startAxisDrag(e: React.PointerEvent) {
    e.preventDefault();
    const span = Math.max(1, A.endAge - startAge);
    axisDrag.current = { startX: e.clientX, startYears: historyYears, pxPerYear: plotW / span };
  }

  // Click empty chart area to insert a new event at that age, then edit it.
  function addEventAt(clientX: number) {
    const age = xToAge(clientX);
    const id = 'e' + Date.now();
    setEvents(prev => [...prev, { id, label: 'Event', icon: EVENT_TYPE_META.oneTime.icon, type: 'oneTime', age, amount: 10000 }]);
    setEditingId(id);
  }
  // Quick-add a preset event a few years out, then open its editor to tune.
  function addPreset(p: typeof EVENT_PRESETS[number]) {
    const id = 'e' + Date.now();
    const age = Math.min(A.endAge, currentAge0 + 5);
    setEvents(prev => [...prev, { id, label: p.label, icon: p.icon, type: p.type, age, amount: p.amount, isSale: p.isSale, ...(p.everyYears ? { everyYears: p.everyYears } : {}) }]);
    setAddMenuOpen(false);
    setEditingId(id);
  }
  const editingEvent = events.find(e => e.id === editingId) ?? null;

  // Retirement and Social Security reference ages (for labelled chart markers),
  // on earner 0's age axis. Earner 0's retirement follows the Retire lever.
  const twoEarners = !!earners[1]?.enabled;
  const ageOnAxis = (e: Earner, i: number, age: number) => (i === 0 ? age : currentAge0 + (age - e.currentAge));
  const retireMarks = earners.flatMap((e, i) => (i === 0 || e.enabled
    ? [{ age: ageOnAxis(e, i, i === 0 ? retireAge0 : e.retireAge), label: twoEarners ? retiresLabel(e.label || (i ? 'Partner' : 'You')) : 'Retire', section: i === 0 ? 'you' : 'partner' }]
    : []));
  const ssMarks = earners.flatMap((e, i) => ((i === 0 || e.enabled) && e.ssEnabled
    ? [{ age: ageOnAxis(e, i, e.ssClaimAge), label: twoEarners ? `${e.label || (i ? 'Partner' : 'You')}: Social Security` : 'Social Security starts' }]
    : []));
  // Derived 🎓 markers: the age (earner 0's) at which each child — current kids
  // plus any "have a kid" events — starts college. Auto-updates as kids change.
  const collegeMarks = collegeOn
    ? [...kidAges.map(k => currentAge0 + (A.collegeStartAge - k)), ...events.filter(e => e.type === 'kid').map(e => e.age + A.collegeStartAge)]
        .filter(age => age > currentAge0 && age <= A.endAge)
        .sort((a, b) => a - b)
    : [];

  // Every child we model — current kids plus planned future-kid events — with the
  // child's age today (negative until born) and a label. Drives the education
  // cost projections, which are reported in the dollars of the years attended.
  const eduChildren: { key: string; label: string; ageNow: number }[] = [
    ...kidAges.map((k, i) => ({ key: 'k' + i, label: `age ${k}`, ageNow: k })),
    ...events.filter(e => e.type === 'kid').map(e => ({
      key: e.id,
      label: e.age > currentAge0 ? `born in ${e.age - currentAge0}y` : `age ${currentAge0 - e.age}`,
      ageNow: currentAge0 - e.age,
    })),
  ];
  // Planned future kids (the "+ Plan future kid" life events), shown as chips
  // alongside the current kids under Family.
  const futureKids = events.filter(e => e.type === 'kid');

  // The plan's own milestones for the pin lane under the chart (life events are
  // pinned there too). Two earners retiring at the same age read as one line.
  const laneMarks: LaneMark[] = [
    ...(() => {
      const byAge = new Map<number, typeof retireMarks>();
      for (const m of retireMarks) byAge.set(m.age, [...(byAge.get(m.age) ?? []), m]);
      return [...byAge.values()].map(ms => ms.length > 1
        ? { key: 'r' + ms[0].age, age: ms[0].age, icon: '🏖️', label: ms.length === 2 ? 'You both retire' : 'Everyone retires', tone: 'var(--amber)', section: 'you' }
        : { key: 'r' + ms[0].age + ms[0].section, age: ms[0].age, icon: '🏖️', label: ms[0].label, tone: 'var(--amber)', section: ms[0].section });
    })(),
    ...(() => {
      // Both claiming at one age: one line.
      const byAge = new Map<number, number>();
      for (const m of ssMarks) byAge.set(m.age, (byAge.get(m.age) ?? 0) + 1);
      return [...byAge.entries()].map(([age, n]) => ({
        key: 's' + age, age, icon: '🏛️', tone: 'var(--muted)', section: 'ss',
        label: n > 1 || ssMarks.length === 1 ? 'Social Security starts' : (ssMarks.find(m => m.age === age)?.label ?? 'Social Security starts'),
      }));
    })(),
    // Each mortgage's and manual debt's payoff, the first required withdrawal and the plan's end.
    ...planMilestones({ currentAge0, endAge: A.endAge, payoffs, debtPayoffs, rmdAge, hasPretax: pools0.pretax > 0.5 || contribByBucket.pretax > 0 || earners.some((e, i) => (i === 0 || e.enabled) && (e.employerMatch ?? 0) > 0) }),
    ...[...new Set(collegeMarks)].map(age => {
      const n = collegeMarks.filter(a => a === age).length;
      return { key: 'c' + age, age, icon: '🎓', label: n > 1 ? `${n} kids start college` : 'A kid starts college', plural: 'Kids start college', tone: 'var(--accent-2)', section: 'family' };
    }),
  ];
  // Open the tab holding an input section and bring it into view (from a milestone pin).
  const showSection = (k: string) => { openGroup(k); setScrollTo(k); };

  // One label + field row in the input groups (same height everywhere).
  const rowStyle: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '4px 0', minHeight: 38 };
  // The ages of everyone in the plan today: the plan has to run past the oldest.
  const oldestAge = Math.max(currentAge0, ...(earners[1]?.enabled ? [earners[1].currentAge] : []));
  // Each limited assumption's rule (lib/forecastLimits.ts); the box notes any change.
  const assumptionLimit = (key: keyof Assumptions): ((n: number) => Limited) | undefined => {
    if (key === 'endAge') return n => limitEndAge(n, oldestAge);
    if (key === 'collegeStartAge') return limitCollegeStart;
    if (key === 'investReturn' || key === 'volatility' || key === 'inflation' || key === 'effTaxRate' || key === 'retireTaxRate') return n => limitRate(key as LimitedRate, n);
    return undefined;
  };
  const numRow = (label: string, key: keyof Assumptions, step: number, mul: number, prefix?: string, suffix?: string) => {
    const impKey = `assumptions.${key}`;
    return (
    <div key={key} style={rowStyle}>
      <span style={{ fontSize: 13, color: 'var(--muted)' }}>{label}</span>
      <NumberInput value={A[key] as number} mul={mul} step={step} width={104} prefix={prefix} suffix={suffix} imported={!!importedSet[impKey]} limit={assumptionLimit(key)}
        onCommit={n => { setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, [key]: n })); clearImported(impKey); }} />
    </div>
  );};

  const card: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: '20px 22px' };
  // Sub-section heading used inside the controls groups (Earners, Kids, Taxes, …).
  const subHead: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.5 };

  // "What your plan supports": one solve shared by the headline tiles and its card.
  const answers = usePlanAnswers(shownInput);
  // A section opened from a milestone pin scrolls into view once its tab has
  // rendered: the panel's top, or the part of the tab it sits in (Social Security,
  // Family, the home growth rates). A part hidden at this width (display: none,
  // no offsetParent) falls back to the panel's top.
  useEffect(() => {
    if (!scrollTo) return;
    const part = document.getElementById(sectionAnchor(scrollTo));
    const el = part && part.offsetParent !== null ? part : document.getElementById('fc-inputs');
    if (el) {
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    }
    // Land keyboard and screen-reader users on the tab that just opened.
    document.getElementById(`fc-plan-tab-${planTab}`)?.focus({ preventScroll: true });
    setScrollTo(null);
  }, [scrollTo, planTab]);

  // Loading / error / empty states: never simulate (or show "$0") without real data.
  if (!dataReady) {
    const noHistory = !histError && !histLoading && hist != null && hist.length === 0;
    return (
      <div className="page" style={{ maxWidth: 1280, margin: '0 auto', padding: '32px 24px' }}>
        <TopNav view="forecast" onNavigate={onNavigate} privacy={privacy} onTogglePrivacy={onTogglePrivacy} />
        <h1 style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.5px', marginBottom: 16 }}>Forecast</h1>
        <div style={{ ...card, textAlign: 'center', padding: '48px 20px' }} role={histError ? 'alert' : 'status'}>
          {histError ? (<>
            <p style={{ fontSize: 15, fontWeight: 600, color: 'var(--red)', marginBottom: 6 }}>Couldn’t load your net-worth history</p>
            <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 14 }}>The forecast starts from your latest tracked net worth ({histError}). Check that the server is running, then try again.</p>
            <button className="btn-ghost btn-sm" onClick={() => refetchHist()}>Retry</button>
          </>) : noHistory ? (<>
            <p style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>No net-worth history yet</p>
            <p style={{ fontSize: 13, color: 'var(--muted)' }}>Connect accounts on the Dashboard. The forecast projects forward from your latest tracked net worth.</p>
          </>) : (
            <p style={{ fontSize: 14, color: 'var(--muted)' }}>Loading your net worth…</p>
          )}
        </div>
      </div>
    );
  }

  // Derived figures for the grouped controls and the chart labels.
  const placeholders = !earnersEdited && earners[0]?.currentAge === DEFAULT_EARNERS[0].currentAge;
  const anySellable = !!realEstate?.properties.some(p => p.sellable);
  // A "failing" plan can still own a valuable home whose equity isn't counted.
  const homeEquityIdle = sim.successPct < 100 && effBaseRE > 0 && !anySellable;
  const totalBal = pools0.taxable + pools0.pretax + pools0.roth + pools0.hsa + pools0.college;
  // What the plan's answers call investable savings: the pools that can be drawn
  // for spending (no 529, no fixed-rate manual assets), as investableOf counts it.
  const investableNow = pools0.taxable + pools0.pretax + pools0.roth + pools0.hsa;
  const totalContribAnnual = contribByBucket.taxable + contribByBucket.pretax + contribByBucket.roth + contribByBucket.hsa + contribByBucket.college;
  // The employer match going in this year (today's $), from earners still working.
  const matchAnnual = earners.reduce((t, e, i) => t + ((i === 0 || e.enabled) && e.currentAge < e.retireAge ? Math.max(0, e.employerMatch ?? 0) : 0), 0);
  const hasAccounts = !!taxData && taxData.accounts.length > 0;
  const hasProjection = !!projection && projection.monthsAnalyzed > 0;
  const pctTxt = (v: number) => `${Math.round(v * 1000) / 10}%`;
  // What-if: one sentence for the combined effect of every moved slider, against
  // the plan's own chance and value at retirement (same dollar basis as the tiles).
  const planRetireAge = earners[0]?.retireAge ?? 65;
  const planRetireBand = bandOnReaching(planSim.bands, currentAge0, planRetireAge);
  const planRetireValue = planRetireBand ? deflYears(planRetireBand.p50, balanceYearsOut(planRetireBand.age, currentAge0)) : currentNW;
  const whatIfText = anyLever ? whatIfSentence({
    changes: leverPhrases({
      retire: retireLeverOn ? { plan: planRetireAge, now: retireAge0 } : null,
      spend: spendLeverOn ? { pct: Math.round((dSpendAdj - 1) * 100), amount: A.annualSpending * dSpendAdj } : null,
      extraSave: saveLeverOn ? dLevers.extraSave : 0,
      ret: returnLeverOn ? { plan: A.investReturn, now: dLevers.investReturn as number } : null,
    }, n => (privacy ? '••••••' : fmtMoney(n))),
    chance: { plan: planSim.successPct, now: sim.successPct },
    retire: { planAge: planRetireAge, planValue: planRetireValue, nowAge: retireAge0, nowValue: deflYears(retireNW, retireYearsOut) },
    money: n => money(n),
  }) : null;
  // The first year's spending as the forecast spends it: everyday living plus
  // housing, from the plan's own simulation (so it matches the table's first row),
  // in the table's dollars (flows are priced at mid-year, see flowYearsOut).
  const firstBand = planSim.bands[0];
  const firstFlow = (v: number) => (firstBand ? deflYears(v, flowYearsOut(firstBand.age, currentAge0)) : v);
  const firstSpending = firstBand ? firstFlow(firstBand.spending) : 0;
  const firstHousing = firstBand ? firstFlow(firstBand.housing ?? 0) : 0;
  const firstLiving = firstBand ? (firstBand.living != null ? firstFlow(firstBand.living) : firstSpending - firstHousing) : A.annualSpending;
  // Life events and college in that first year: neither living nor housing. A
  // "Save more" event is negative here, since it lowers what the year spends.
  const firstOther = firstBand ? firstSpending - firstHousing - firstLiving : 0;
  // Y-axis cap for the balance charts: the band's top can run several times past
  // the median by 90; stop the axis near the median's highest point and note how
  // far the range really reaches (see capYAxis).
  const yCap = (() => {
    if (tab === 'Cash Flow' || !displayData.length) return null;
    const nw = tab === 'Net Worth';
    let medMax = -Infinity, top = -Infinity, topAge = 0, lo = Infinity;
    for (const r of displayData) {
      const med = nw ? r.p50 : r.invP50, base = nw ? r.basep50 : r.baseInvP50;
      const p10 = nw ? r.p10 : r.invP10, band = nw ? r.band : r.invBand;
      if (typeof med === 'number') medMax = Math.max(medMax, med);
      if (typeof base === 'number') medMax = Math.max(medMax, base);
      if (nw) for (const l of scnLines) { const v = r[l.key]; if (typeof v === 'number') medMax = Math.max(medMax, v); }
      if (typeof p10 === 'number') {
        lo = Math.min(lo, p10);
        const hi = p10 + (typeof band === 'number' ? band : 0);
        if (hi > top) { top = hi; topAge = r.age; }
      }
    }
    const cap = capYAxis({ medianMax: medMax, rangeMax: top, min: Number.isFinite(lo) ? lo : 0 });
    return cap ? { ...cap, top, topAge } : null;
  })();
  // Whose retirement the headline tile describes: "you retire" / "Alex retires".
  const leadName = earners[0]?.label?.trim();
  const retireWho = retiresLabel(!leadName || /^you$/i.test(leadName) ? 'you' : leadName);
  const leverRetireMin = Math.min(leverRetire, Math.max(currentAge0 + 1, 45));
  const leverRetireMax = Math.max(80, leverRetire, leverRetireMin + 1);
  const leverSpendPct = Math.round((spendingAdjust - 1) * 100);
  const pill = (color: string, bg: string): React.CSSProperties => ({ fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '2px 8px', color, background: bg, whiteSpace: 'nowrap' });
  const hoverBg = {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => { e.currentTarget.style.background = 'var(--bg)'; },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => { e.currentTarget.style.background = 'transparent'; },
  };
  // Jump bar: scroll to a card (below the sticky bar via .fc-anchor's
  // scroll-margin) and move focus there, so keyboard users land on it too.
  const JUMPS: [string, string][] = [
    ['fc-plan', 'Chart'], ['fc-answers', 'What your plan supports'], ['fc-inputs', 'Your plan'],
    ['fc-taxes', 'Tax picture'], ['fc-past', 'Past markets'], ['fc-table', 'Year by year'],
  ];
  const jumpTo = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // A folded card would land you on a closed header; open it first, and scroll
    // once it has rendered: scrolling at once measured the folded page, so a
    // card near the bottom stopped well short of the top.
    const closed = el.querySelector<HTMLButtonElement>('button.fc-head-btn[aria-expanded="false"]');
    const go = () => { el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); el.focus({ preventScroll: true }); };
    if (closed) { closed.click(); window.setTimeout(go, 80); } else go();
  };
  // Pairs of analysis cards sit side by side on wide screens, unless one needs
  // the width: the open conversions chart.
  const taxWide = taxPictureOpen && taxPlan.mode === 'brackets' && taxPlan.convOn;
  const anchor = (cls = '') => ({ className: `fc-anchor ${cls}`.trim(), tabIndex: -1, style: { outline: 'none', minWidth: 0 } as React.CSSProperties });

  // The People tab: one column per earner in the plan, a label column on the
  // left (the mockup's "label | You | Partner" grid). Each cell repeats its label,
  // hidden while the columns sit side by side (it names the box for screen
  // readers) and shown when a narrow panel stacks each person's fields under
  // their name (index.css, .fc-plan-people).
  const people = earners.map((e, idx) => ({ e, idx })).filter(({ e, idx }) => idx === 0 || e.enabled);
  const personName = (e: Earner, idx: number) => e.label?.trim() || (idx ? 'Partner' : 'You');
  const personRow = (key: string, label: React.ReactNode, labelText: string, cell: (e: Earner, idx: number) => React.ReactNode,
    opts: { title?: string; field?: boolean } = {}) => (
    <div key={key} className="fc-plan-row" style={{ display: 'contents' }}>
      <span className="fc-plan-lab" title={opts.title}>{label}</span>
      {people.map(({ e, idx }) => {
        const inner = (<>
          <span className="fc-plan-cell-lab" title={opts.title}>{labelText}<span className="sr-only">, {personName(e, idx)}</span></span>
          <span className="fc-plan-val">{cell(e, idx)}</span>
        </>);
        // A single box: the cell is its <label>, so the box is named "Age now, You".
        return opts.field
          ? <label key={idx} className="fc-plan-cell" style={{ '--p': idx } as React.CSSProperties}>{inner}</label>
          : <div key={idx} className="fc-plan-cell" style={{ '--p': idx } as React.CSSProperties}>{inner}</div>;
      })}
    </div>
  );
  // An earner's number box on the People grid, with its import highlight. An age
  // is an adult earner's, 18 to 100 (lib/forecastLimits.ts); one past the plan's
  // end moves the end with it, and the box says so. A negative income is refused.
  const ageAfter = (idx: number, age: number) => Math.max(idx === 0 ? age : currentAge0, ...(earners[1]?.enabled ? [idx === 1 ? age : earners[1].currentAge] : []));
  const earnerAgeLimit = (idx: number) => (n: number): Limited => {
    const r = limitEarnerAge(n);
    // The plan's end is on the first person's ages: the partner's age counts as is,
    // as the end age rule does (the oldest person's age + 1).
    const end = endAgeAfterAges(A.endAge, ageAfter(idx, r.value));
    return { value: r.value, note: [r.note, end.note].filter(Boolean).join('. ') || null };
  };
  const earnerNum = (key: 'currentAge' | 'income', pre?: string) => (e: Earner, idx: number) => {
    const impKey = `earner${idx}.${key}`;
    return (
      <NumberInput value={e[key]} prefix={pre} width={key === 'income' ? 100 : 64} imported={!!importedSet[impKey]}
        limit={key === 'currentAge' ? earnerAgeLimit(idx) : undefined}
        onCommit={n => {
          const v = key === 'currentAge' ? n : Math.max(0, n);
          updateEarner(idx, { [key]: v } as Partial<Earner>); clearImported(impKey);
          if (key === 'currentAge') {
            const end = endAgeAfterAges(A.endAge, ageAfter(idx, v));
            if (end.value !== A.endAge) setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, endAge: end.value }));
          }
          if (key === 'income' && idx === 0) setIncomeEstimate(null);
        }} />
    );
  };
  // Under the first person's income: where an estimated figure came from, or, for
  // a plan saved before the gross-up (income ≈ the deposits), an offer to fix it.
  // The deposits are the household's, so with two people the wording says so.
  const depositsAnnual = projection && projection.monthsAnalyzed > 0 ? projection.avgMonthlyIncome * 12 : 0;
  const income0 = earners[0]?.income ?? 0;
  const householdWord = twoEarners ? 'household ' : '';
  const incomeNote = (() => {
    if (incomeEstimate && Math.abs(income0 - incomeEstimate.gross) < 0.5 && incomeEstimate.gross !== incomeEstimate.takeHome) {
      return (
        <div className="fc-plan-note" key="income-note">
          <span>
            Estimated from {money(incomeEstimate.takeHome)} a year of {householdWord}take-home deposits{twoEarners ? `, all counted for ${personName(earners[0], 0)}` : ''}.
            {' '}Change it if you know {twoEarners ? 'the' : 'your'} gross pay.
          </span>
        </div>
      );
    }
    if (takeHomeHintOff || importedSet['earner0.income'] || !looksLikeTakeHome(income0, depositsAnnual)) return null;
    const gross = Math.round(grossOf(depositsAnnual) / 100) * 100;
    if (!(gross > depositsAnnual * 1.01)) return null; // no tax to add back
    return (
      <div className="fc-plan-note" key="income-note">
        <span>This looks like {twoEarners ? 'the household’s ' : ''}take-home pay. Gross would be about {money(gross)}.</span>
        <button type="button" className="btn-ghost btn-sm"
          onClick={() => { updateEarner(0, { income: gross }); setIncomeEstimate({ takeHome: depositsAnnual, gross }); }}>Use {money(gross)}</button>
        <XButton label="Dismiss the take-home note" onClick={() => setTakeHomeHintOff(true)} />
      </div>
    );
  })();
  const anySS = people.some(({ e }) => e.ssEnabled);
  const ssOff = <span className="fc-plan-tickless" style={{ fontSize: 12, color: 'var(--muted)' }}>off</span>;
  const peopleGrid = (
    <div className={'fc-plan-people' + (people.length > 1 ? ' two' : '')} style={{ '--cols': people.length } as React.CSSProperties}>
      {/* Names head the columns (and each stacked block). */}
      {personRow('name', '', 'Name', (e, idx) => (
        <TextInput value={e.label} placeholder="Name" ariaLabel={idx ? 'Partner’s name' : 'Your name'} onCommit={v => updateEarner(idx, { label: v })}
          className="fc-name" style={{ width: 104 }} />
      ))}
      {personRow('age', 'Age now', 'Age now', earnerNum('currentAge'), { field: true })}
      {personRow('income', (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          Income a year
          <FitTip label="About income" width={300} text="Gross pay a year, before tax: the forecast takes payroll and income tax off it. When it is estimated from your take-home deposits, the plan’s own tax for this year is added back. Pre-tax payroll deductions, such as 401(k) contributions and health premiums, never reach your bank, so they can’t be seen in deposits and are not added back: if you have them, enter your gross pay from a pay stub." />
        </span>
      ), 'Income a year', earnerNum('income', '$'), { field: true, title: 'Gross pay a year, before tax' })}
      {incomeNote}
      {/* Yearly raise: the income's own growth rate, independent of inflation. */}
      {personRow('raise', 'Yearly raise', 'Yearly raise', (e, idx) => (
        <NumberInput value={e.raisePct ?? 0.02} mul={100} step={0.5} suffix="%" width={64} required={false}
          limit={n => limitRate('raisePct', n)} onCommit={n => updateEarner(idx, { raisePct: n })} />
      ), { field: true, title: 'Income’s own yearly growth, compounded each working year. Independent of inflation: set 0% for a field with no cost-of-living raises.' })}
      {/* Employer match: free money into pre-tax, on top of the per-account
          contributions under Savings (which are employee dollars only). */}
      {personRow('match', 'Employer match a year', 'Employer match a year', (e, idx) => (
        <NumberInput value={e.employerMatch ?? 0} prefix="$" required={false}
          onCommit={n => updateEarner(idx, { employerMatch: n })} />
      ), { field: true, title: 'Employer 401(k)/403(b) match or profit-sharing. Added straight to the pre-tax pool on top of your own contributions. It isn’t part of your cash income and isn’t your tax deduction. Grows with the raise and stops at retirement.' })}
      {personRow('retire', 'Retire at', 'Retire at', (e, idx) => (
        <NumberInput value={e.retireAge} width={64}
          // Past the plan's end (on this person's own ages) it is brought back to the end.
          limit={n => limitRetireAge(n, A.endAge + (idx === 0 ? 0 : e.currentAge - currentAge0))}
          onCommit={n => updateEarner(idx, { retireAge: n })} />
      ), { field: true })}

      {/* Social Security, in the same columns. */}
      <span id="fc-group-ss" className="fc-plan-lab fc-plan-sub fc-anchor">
        <span style={{ ...subHead, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          🏛️ Social Security
          <FitTip label="About Social Security" text={`Enter the yearly benefit at full retirement age (67), in today's dollars: the figure your Social Security statement shows. The plan pays it from the claim age, scaled the way Social Security scales it: 70% of it at 62, rising to 124% at 70. ${taxPlan.mode === 'brackets' ? 'Taxed through the IRS brackets: up to 85% of it counts as income, depending on your other income.' : 'Taxed at the retirement rate once you stop working.'} The estimate under each column is worked out from that person's income.`} />
        </span>
      </span>
      {people.map(({ idx }) => (
        <div key={idx} className="fc-plan-cell fc-plan-sub" style={{ '--p': idx } as React.CSSProperties}>
          <span className="fc-plan-cell-lab" style={subHead}>🏛️ Social Security</span>
        </div>
      ))}
      {personRow('ssOn', 'Include', 'Include', (e, idx) => (
        <input type="checkbox" className="fc-plan-tickless" checked={e.ssEnabled} onChange={ev => updateEarner(idx, { ssEnabled: ev.target.checked })} style={{ width: 'auto' }} />
      ), { field: true })}
      {anySS && personRow('ssAmt', 'Benefit at 67, a year', 'Benefit at 67, a year', (e, idx) => (e.ssEnabled
        ? <NumberInput value={e.ssAnnual} prefix="$" required={false} onCommit={n => updateEarner(idx, { ssAnnual: n, ssAtFra: true })} />
        : ssOff), { field: true, title: "Your yearly benefit at full retirement age (67), in today's dollars, as your Social Security statement shows it" })}
      {/* The claim age, with the yearly amount it pays (the benefit at 67 scaled
          by the claim-age factor). */}
      {anySS && personRow('ssClaim', 'Claim at', 'Claim at', (e, idx) => (e.ssEnabled
        ? (
          <span className="fc-ss-claim">
            <NumberInput value={e.ssClaimAge} width={64} limit={clampClaimAge} onCommit={n => updateEarner(idx, { ssClaimAge: n })} />
            <span className="fc-ss-paid">At {e.ssClaimAge}: {money(ssPaidAnnual(e))} a year</span>
          </span>
        )
        : ssOff), { field: true, title: 'Claim between 62 and 70. Claiming early pays less each year; waiting pays more.' })}
      {/* The claim-age estimate, per person, with its Apply action. */}
      {anySS && personRow('ssBest', (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          Best to claim at
          <FitTip label="About the best claim age" text={`The claim age that collects the most total Social Security by age ${A.endAge}, the plan's end, counting every year's benefit in today's dollars. It doesn't count what the money would earn invested, so the forecast itself may favour claiming a little earlier. Claiming earlier pays less a year but for more years; waiting pays more a year. Ages in brackets come within about 2% of it. “Apply” sets the claim age only. The estimated benefit is worked out from that person's income; use it only if you don't have your statement's figure.`} />
        </span>
      ), 'Best to claim at', (e, idx) => {
        if (!e.ssEnabled) return null;
        const o = ssBestClaimAge(A.endAge);
        const est = ssEstimateAtFullAge(e.income, yearNow);
        const atBest = e.ssAnnual * ssClaimFactor(o.best);
        return (
          <span className="fc-plan-best fc-plan-tickless">
            <span title={`Claiming at ${o.best} collects the most total Social Security by age ${A.endAge}${o.hi > o.lo ? `, though ages ${o.lo}–${o.hi} come within about 2% of it` : ''}. Investment growth isn't counted.`}>
              <strong>{o.best}</strong> → {money(atBest)} a year
            </span>
            {o.hi > o.lo && <span style={{ color: 'var(--muted)' }}>{o.lo}–{o.hi} about equal</span>}
            {e.ssClaimAge !== o.best ? (
              <button type="button" className="btn-ghost btn-sm" style={{ whiteSpace: 'nowrap' }}
                aria-label={`Claim at ${o.best} for ${personName(e, idx)}`}
                title={`Set the claim age to ${o.best}. Your benefit at 67 stays as it is.`}
                onClick={() => updateEarner(idx, { ssClaimAge: o.best })}>Apply</button>
            ) : <span style={{ color: 'var(--muted)' }}>Your claim age</span>}
            {/* The app's own estimate, offered separately and never bundled with Apply. */}
            {Math.abs(est - e.ssAnnual) >= 50 && (
              <button type="button" className="btn-ghost btn-sm fc-ss-est"
                title={`Worked out from ${money(e.income)} a year of pay with this year's Social Security formula. Your statement's figure is better if you have it.`}
                onClick={() => updateEarner(idx, { ssAnnual: est, ssAtFra: true })}>Use the estimated benefit, {money(est)} at {SS_FULL_AGE}</button>
            )}
          </span>
        );
      })}
    </div>
  );
  // The plan tabs' footer: a few words for each tab, with the longer one-line
  // summaries (lib/forecastSummaries.ts) as tooltips.
  const savingsBuckets = (['taxable', 'pretax', 'roth', 'hsa', 'college'] as TaxBucket[]).filter(b => pools0[b] > 0.5)
    .map(b => (b === 'taxable' || b === 'pretax' ? BUCKET_META[b].label.toLowerCase() : BUCKET_META[b].label));
  const homesIn = breakdown ? breakdown.properties.filter(p => !excludedRE[String(p.id)]).length : 0;
  const planNotes: Record<PlanTab, PlanTabNote> = {
    people: placeholders
      ? { short: 'placeholder values', warn: true, detail: 'Age and income are still the built-in placeholders' }
      : {
          short: peopleShort(people.map(({ e }) => ({ income: e.income, retireAge: e.retireAge })), n => money(n)),
          detail: [
            ...people.map(({ e, idx }) => `${personName(e, idx)}: ${earnerSummary({ currentAge: e.currentAge, income: e.income, retireAge: e.retireAge }, n => money(n))}`),
            `Social Security: ${ssSummary(people.map(({ e }) => ({ enabled: e.ssEnabled, annual: ssPaidAnnual(e), claimAge: e.ssClaimAge })), n => money(n))}`,
          ].join('\n'),
        },
    spending: {
      short: spendingShort({ living: firstLiving, housing: firstHousing }, n => money(n)),
      detail: spendingSummary({ living: firstLiving, housing: firstHousing, debts: debtNote }, n => money(n), ruleOn ? RULE_LABELS[spendRule.kind].toLowerCase() : undefined),
    },
    savings: {
      short: savingsShort({ total: totalBal, contribPerYear: totalContribAnnual + matchAnnual, connected: hasAccounts }, n => money(n)),
      detail: savingsSummary({ total: totalBal, connected: hasAccounts, contribPerYear: totalContribAnnual, match: matchAnnual, buckets: savingsBuckets }, n => money(n)),
      warn: hasAccounts && totalContribAnnual === 0 && matchAnnual === 0,
    },
    home: {
      short: homeFamilyShort({ homes: homesIn, kids: kidAges.length + futureKids.length }),
      detail: [
        ...(breakdown && breakdown.properties.length > 0 ? [homeSummary({ count: homesIn, equity: effBaseRE, sellable: anySellable }, n => money(n))] : []),
        familySummary({ kids: kidAges.length, planned: futureKids.length, college: collegeOn }),
      ].join('\n'),
      warn: homeEquityIdle,
    },
    rates: {
      short: ratesShort({ investReturn: A.investReturn, inflation: A.inflation }),
      detail: assumptionsSummary({ investReturn: A.investReturn, inflation: A.inflation, brackets: taxPlan.mode === 'brackets', effTaxRate: A.effTaxRate, retireTaxRate: A.retireTaxRate }),
    },
  };

  return (
    <div className="page fc-page" style={{ maxWidth: 1280, margin: '0 auto', padding: '32px 24px' }}>
      <TopNav view="forecast" onNavigate={onNavigate} privacy={privacy} onTogglePrivacy={onTogglePrivacy} />
      <div className="fc-title-row">
        <h1 style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.5px' }}>Forecast</h1>
        <ScenarioSwitcher scn={scn} />
        <FitTip label="How this forecast works" width={320} text={
          'How this forecast works. Your starting point is your latest tracked net worth: accounts and other assets (sorted into tax buckets: taxable, pre-tax, Roth, HSA, 529) plus real-estate equity. Income and spending are seeded from your budget history; document imports (e.g. a tax return) can fill income, filing status, dependents, and your effective tax rate. Real estate is modeled explicitly: each home appreciates while its mortgage amortizes, and its housing cost (mortgage P&I until payoff, plus property tax/insurance/HOA, each growing at its own rate) is charged every year. It then runs a Monte Carlo simulation (hundreds of randomized market paths) and charts the median outcome and its range, shown in today’s or future dollars.'
          + (histOn ? ' Right now it replays past US markets instead: one path per past starting year, with that stretch’s actual returns and inflation.' : '')
        } />
        {/* On a phone the note drops to its own line (.fc-title-note) so the ⋯ stays on the title's. */}
        <span className="fc-title-note">{histOn ? histSpanText : `${RUNS} simulated market paths`} · drag the pins under the chart to move life events, click to edit</span>
        {/* Reset is destructive, so it lives in a menu rather than beside the title. */}
        <div ref={moreRef} className="db-menu-wrap fc-title-more">
          <button type="button" className="btn-icon sm" aria-label="More actions" aria-haspopup="menu" aria-expanded={moreOpen}
            onClick={() => setMoreOpen(o => !o)}>⋯</button>
          {moreOpen && (
            <div role="menu" className="db-menu fc-more-menu">
              <button type="button" role="menuitem" onClick={resetAll}
                title="Restore default assumptions, earners, and life events (account contributions and exclusions are kept)">↺ Reset to defaults</button>
            </div>
          )}
        </div>
      </div>

      <nav className="fc-jump" aria-label="Forecast sections">
        <div className="fc-jump-row">
          {JUMPS.map(([id, label]) => <a key={id} href={`#${id}`} className="fc-jump-link" onClick={e => jumpTo(e, id)}>{label}</a>)}
        </div>
      </nav>

      {Object.keys(importedSet).length > 0 && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16,
          padding: '8px 12px', borderRadius: 10,
          background: 'var(--imported-dim)', border: '1px solid var(--imported)',
          fontSize: 12.5, color: 'var(--text)',
        }}>
          <span style={{ color: 'var(--imported)', fontSize: 13 }}>●</span>
          <span>Highlighted fields were imported from a document. Edit any field to clear its highlight.</span>
          <button className="btn-ghost btn-sm" style={{ marginLeft: 'auto' }}
            onClick={() => setImported({})} title="Clear all import highlights">Clear highlights</button>
        </div>
      )}

      {/* Headline row: the answers first — will the money last, what it is worth at
          retirement, what the plan supports, and today's starting point — before
          any chart or input. */}
      <section className="fc-kpis" aria-label="Forecast at a glance">
        <HeadTile hero label={`${histOn ? `Past starts that lasted to ${A.endAge}` : `Chance money lasts to ${A.endAge}`}${ruleOn ? ' (spending flexes)' : ''}`}
          value={sim.bands.length ? `${sim.successPct}%` : <span className="fc-kpi-wait" aria-hidden="true" />} color={successColor(sim.successPct)}
          tag={<span style={pill(successColor(sim.successPct), successTint(sim.successPct))}>{successStatus(sim.successPct)}</span>}
          sub={ruleCuts && ruleCuts.anyCut > 0 ? `typical spending cut ${Math.round(ruleCuts.median * 100)}% · hardest tenth ${Math.round(ruleCuts.worstTenth * 100)}%` : `of ${histOn ? histSpanText : `${RUNS} simulated futures`}`}
          tip={`${histOn
            ? `Share of the ${histSpanText} where your money never ran out before age ${A.endAge}, replaying actual returns and inflation.`
            : `Share of ${RUNS} simulated futures where your money never runs out before age ${A.endAge}.`} Real-estate equity isn’t counted unless you mark a property “Sell” under Home.${ruleOn
            ? ` With the “${RULE_LABELS[spendRule.kind]}” spending rule, everyday spending is cut instead of running out, so a high figure here can still mean deep cuts${ruleCuts ? `: ${Math.round(ruleCuts.median * 100)}% at most in a typical ${histOn ? 'starting year' : 'future'}, ${Math.round(ruleCuts.worstTenth * 100)}% in the hardest tenth` : ''}.`
            : ' Higher is safer: aim for 90% or more.'}`} />
        {/* A retirement age at or below today's age means already retired: the
            tile shows today's net worth and says so. */}
        {retireAge0 <= currentAge0 ? (
          <HeadTile label="Already retired" value={money(currentNW)} sub="today’s net worth"
            tip={`The retirement age (${retireAge0}) is not after today’s age (${currentAge0}), so the plan treats ${retireWho.replace(/ retires?$/, '')} as already retired: no pay from today. This is today’s net worth; the chart and Year by year table show how it lasts.`} />
        ) : (
          <HeadTile label={`At retirement · age\u00a0${retireAge0}`} value={money(deflYears(retireNW, retireYearsOut))}
          sub={`likely ${money(deflYears(retireLo, retireYearsOut))} – ${money(deflYears(retireHi, retireYearsOut))}`} tip={(() => {
          const yrs = retireAge0 - currentAge0;
          const dRet = deflYears(retireNW, retireYearsOut), dDelta = currentNW ? ((dRet - currentNW) / currentNW) * 100 : 0;
          return `Projected median net worth when ${retireWho}${yrs > 0 ? `, in ${yrs} year${yrs === 1 ? '' : 's'}` : ' (already reached)'}, ${unitLabel}: ${money(dRet - currentNW, { sign: true })} (${dDelta >= 0 ? '+' : MINUS}${Math.abs(Math.round(dDelta))}%) vs today. “Likely” is the 10th–90th percentile range: 1 in 10 ${histOn ? 'past starting years ends' : 'futures ends'} below it, 1 in 10 above.`;
        })()} />
        )}
        <AnswerHeadTiles answers={answers} money={n => money(n)} endAge={A.endAge} earnerLabel={i => earners[i]?.label} todaysLabel={!realDollars} />
        {/* Today's net worth against the pinned plan; opens the tracking detail. */}
        <TodayTile value={money(currentNW)} asOf={latest ? fmtDate(latest.date) : null} baseline={baseline} history={hist ?? null}
          money={money} privacy={privacy} onPin={pinBaseline} onRepin={repinBaseline} onClear={clearBaseline} breakdown={
          <>
            <p style={{ margin: 0 }}>Your latest tracked total: accounts and other assets, plus real-estate equity (home value minus mortgage).</p>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
              <span>Accounts &amp; assets</span><span style={{ fontWeight: 600, color: 'var(--text)' }}>{money(effBaseAccounts)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2 }}>
              <span>Real-estate equity</span><span style={{ fontWeight: 600, color: 'var(--text)' }}>{money(effBaseRE)}</span>
            </div>
            {/* "What your plan supports" counts only what can be drawn for spending
                (lib/forecastSolve.ts investableOf), so say why its figure is lower. */}
            {Math.abs(effBaseAccounts - investableNow) > 0.5 && (
              <p style={{ margin: '8px 0 0', fontSize: 12 }}>
                {[manualSleeveTotal > 0.5 && `${money(manualSleeveTotal)} grows at its own fixed rate`, pools0.college > 0.5 && `${money(pools0.college)} is in 529s`,
                  manualIn.debtOwed > 0.5 && `the ${money(manualIn.debtOwed)} owed on debts is paid down from spending`].filter(Boolean).join(' and ')}, so
                the plan’s answers count {money(investableNow)} as investable savings.
              </p>
            )}
            {(excludedAcctBal > 0 || (effBaseRE !== baseRE)) && (
              <p style={{ margin: '8px 0 0', fontSize: 12, opacity: 0.8 }}>Excludes assets you've switched off.</p>
            )}
          </>
        } />
      </section>
      <p className="fc-kpi-line">
        Median path: <strong>{money(currentNW)} today → {money(deflYears(futureNW, finalYearsOut))} at {A.endAge}</strong>, {unitLabel}.
        {sim.successPct < 90 && ' Try retiring later or spending less with the What-if sliders.'}
        {anyLever && <span style={{ color: 'var(--accent)' }}> Includes your what-if changes.</span>}
      </p>

      {/* Two-column split: the chart column pins (sticky) on wide screens while the
          grouped controls scroll alongside it; stacks to one column when narrow. */}
      <div className="forecast-split">
      <div id="fc-plan" {...anchor('forecast-chart-col')}>
      <div ref={stickyRef} className={'fc-sticky' + (stickyFits ? ' fits' : '')} style={card}>
        {/* Toolbar: chart tabs, then dollar basis, baseline and add-event in one row. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <div className="seg" role="group" aria-label="Chart">
            {TABS.map(t => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)} className={'seg-btn' + (tab === t ? ' active' : '')}>{TAB_LABEL[t]}</button>)}
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginLeft: 'auto', flexWrap: 'wrap' }}>
            <div className="seg" role="group" aria-label="Dollar basis">
              <button type="button" className={'seg-btn' + (realDollars ? ' active' : '')} aria-pressed={realDollars}
                title="Inflation-adjusted: every amount in today’s purchasing power" onClick={() => setRealDollars(true)}>Today’s $</button>
              <button type="button" className={'seg-btn' + (!realDollars ? ' active' : '')} aria-pressed={!realDollars}
                title="Nominal dollars of each future year (not adjusted for inflation)" onClick={() => setRealDollars(false)}>Future $</button>
            </div>
            {/* Baseline: pin the projection (a comparison line and the plan that
                Plan versus actual tracks), pin again, or clear it. */}
            <BaselineMenu pinned={!!baseline} pinnedShort={pinnedShort} pinnedWhen={pinnedWhen}
              deltas={baseline && ((baseDeltaNW != null && Math.round(baseDeltaNW) !== 0) || (baseDeltaSucc != null && baseDeltaSucc !== 0)) ? (<>
                {baseDeltaNW != null && Math.round(baseDeltaNW) !== 0 && (
                  <div style={{ color: baseDeltaNW >= 0 ? 'var(--green)' : 'var(--red)', fontWeight: 600 }}>
                    {baseDeltaNW >= 0 ? '▲' : '▼'} {money(Math.abs(baseDeltaNW))} median net worth at {A.endAge} <span style={{ fontWeight: 400, color: 'var(--muted)' }}>({unitLabel})</span>
                  </div>
                )}
                {baseDeltaSucc != null && baseDeltaSucc !== 0 && (
                  <div style={{ color: baseDeltaSucc >= 0 ? 'var(--green)' : 'var(--red)', fontWeight: 600 }}>
                    {baseDeltaSucc > 0 ? '+' : '−'}{Math.abs(baseDeltaSucc)} pts chance of success
                  </div>
                )}
              </>) : null}
              onPin={pinBaseline} onRepin={repinBaseline} onClear={clearBaseline} />
            {addMode ? (
              <button className="btn-primary btn-sm" onClick={() => setAddMode(false)}
                title="Then click the chart at the age where the event happens">✕ Cancel placing</button>
            ) : (
              <div ref={addMenuRef} className="db-menu-wrap">
                <button type="button" className={(addMenuOpen ? 'btn-primary' : 'btn-ghost') + ' btn-sm'} aria-haspopup="menu" aria-expanded={addMenuOpen}
                  onClick={() => setAddMenuOpen(o => !o)} title="Add a common life event, or place a custom one on the chart">
                  + Event ▾
                </button>
                {addMenuOpen && (
                  // On a phone the toolbar wraps this button to the left edge, where a
                  // right-anchored menu opened half off-screen (.fc-event-menu flips it).
                  <div role="menu" className="db-menu fc-event-menu">
                    {EVENT_PRESETS.map(p => (
                      <button key={p.label} type="button" role="menuitem" onClick={() => addPreset(p)}>
                        <span aria-hidden="true" className="fc-menu-icon">{p.icon}</span>{p.label}
                      </button>
                    ))}
                    <div className="fc-menu-sep" role="separator" />
                    <button type="button" role="menuitem" className="fc-menu-muted" onClick={() => { setAddMenuOpen(false); setAddMode(true); }}>
                      <span aria-hidden="true" className="fc-menu-icon">📍</span>Custom: place it on the chart
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        {/* Compared scenarios: a chip per line (ScenarioCompare.tsx). */}
        <ScenarioChips scn={scn} onChart={tab === 'Net Worth'} />
        <div ref={wrapRef} style={{ position: 'relative' }}>
          <div style={{ position: 'relative' }}>
            <div onClick={e => { if (addMode) { addEventAt(e.clientX); setAddMode(false); } }}
              title={addMode ? 'Click to place the event at this age' : undefined}
              style={{ width: '100%', height: 330, filter: privacy ? 'blur(7px)' : 'none', cursor: addMode ? 'crosshair' : 'default' }}>
              <ResponsiveContainer>
                <ComposedChart data={displayData} margin={{ top: 14, right: PLOT_RIGHT, left: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="gBand" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.18} />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                {/* Age only — the year is still shown in the tooltip; a second axis
                    line per tick cluttered the axis. */}
                <XAxis dataKey="age" tickLine={false} axisLine={false} height={22}
                  tick={({ x, y, payload }: { x: number; y: number; payload: { value: number } }) => (
                    <g transform={`translate(${x},${y})`}>
                      <text x={0} y={0} dy={12} textAnchor="middle" fill="var(--muted)" fontSize={11}>{payload.value}</text>
                    </g>
                  )} />
                <YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} tickLine={false} axisLine={false} width={52}
                  tickFormatter={yCap && yCap.ticks.length > 1 ? (v: number) => (privacy ? '•••' : fmtAxisMoneyAt(v, yCap.ticks[1] - yCap.ticks[0], Math.max(...yCap.ticks.map(Math.abs)))) : (v: number) => (privacy ? '•••' : fmtAxisMoneyAuto(v))}
                  {...(yCap ? { domain: yCap.domain, ticks: yCap.ticks, allowDataOverflow: true } : {})} />
                <Tooltip {...tipProps('line')} content={p => (
                  <ForecastTooltip active={p.active} payload={p.payload} viewBox={p.viewBox} tab={tab} yearLabel={yearLabel} currentAge0={currentAge0}
                    money={money} unit={realDollars ? 'today’s dollars' : 'future dollars'} spendLabel={spendLabel} scenarios={scnLines} currentName={scn.ticked ? scn.currentName : undefined} />
                )} />
                {/* Retirement years, lightly shaded from the primary earner's retirement. */}
                {retireAge0 < A.endAge && retireAge0 >= startAge && (
                  <ReferenceArea x1={retireAge0} x2={A.endAge} fill="var(--amber)" fillOpacity={0.03} stroke="none" />
                )}
                {/* Faint guides from each milestone pin up through the plot (the
                    labels live in the pin lane and its key, below the chart). */}
                {events.flatMap(e => eventOccurrences(e, A.endAge).map((a, j) =>
                  <ReferenceLine key={e.id + '@' + j} x={a} stroke="var(--border)" strokeDasharray="2 4" />))}
                {retireMarks.map((m, i) => <ReferenceLine key={'r' + i} x={m.age} stroke="var(--amber)" strokeOpacity={0.7} strokeWidth={1.5} />)}
                {ssMarks.map((m, i) => <ReferenceLine key={'s' + i} x={m.age} stroke="var(--muted)" strokeDasharray="2 3" />)}
                {collegeMarks.map((age, i) => <ReferenceLine key={'c' + i} x={age} stroke="var(--accent-2)" strokeDasharray="2 4" />)}
                {/* "Today" divider between the modeled past and the Monte Carlo future. */}
                {historyYears > 0 && <ReferenceLine x={currentAge0} stroke="var(--muted)" strokeWidth={1.5}
                  label={{ value: 'Today', position: 'insideTopRight', fontSize: 10, fill: 'var(--muted)' }} />}
                {/* Mortgage payoff — housing outflow drops here. */}
                {payoffAges.filter(a => a > currentAge0 && a <= A.endAge).map((a, i) => <ReferenceLine key={'p' + i} x={a} stroke="var(--teal)" strokeDasharray="3 3" />)}
                {tab === 'Net Worth' && <>
                  <Area dataKey="p10" stackId="nw" stroke="none" fill="transparent" name=" " legendType="none" />
                  <Area dataKey="band" stackId="nw" stroke="none" fill="url(#gBand)" name="Likely range (10th–90th pct)" />
                  <Line dataKey="p50" name="Median net worth" stroke="var(--accent)" strokeWidth={2.5} dot={false} />
                  {baseline && <Line dataKey="basep50" name="Baseline" stroke="var(--muted)" strokeWidth={1.6} strokeDasharray="5 4" dot={false} />}
                  {scnLines.map(l => <Line key={l.key} dataKey={l.key} name={l.name} stroke={l.color} strokeWidth={2} dot={false} isAnimationActive={false} />)}
                </>}
                {/* Cash flow: the gap between the lines is shaded — blue where income
                    covers spending (saving), orange where savings fill the gap. */}
                {tab === 'Cash Flow' && <>
                  <Area dataKey="cfBase" stackId="cfs" stroke="none" fill="transparent" name=" " legendType="none" isAnimationActive={false} />
                  <Area dataKey="cfSave" stackId="cfs" stroke="none" fill={CF_INCOME} fillOpacity={0.22} name="Saving" isAnimationActive={false} />
                  <Area dataKey="cfBase" stackId="cfd" stroke="none" fill="transparent" name="  " legendType="none" isAnimationActive={false} />
                  <Area dataKey="cfDraw" stackId="cfd" stroke="none" fill={CF_SPEND} fillOpacity={0.3} name="Drawing from savings" isAnimationActive={false} />
                  <Line dataKey="income" name="Income + SS" stroke={CF_INCOME} strokeWidth={2} dot={false} />
                  {ruleOn ? <>
                    {/* The plan's spending as a faint reference; the rule's, solid. */}
                    <Line dataKey="spending" name={spendLabel} stroke={CF_SPEND} strokeOpacity={0.4} strokeDasharray="4 4" strokeWidth={1.5} dot={false} />
                    <Line dataKey="ruleSpending" name={RULE_SPEND_LABEL} stroke={CF_SPEND} strokeWidth={2} dot={false} />
                  </> : <Line dataKey="spending" name={spendLabel} stroke={CF_SPEND} strokeWidth={2} dot={false} />}
                </>}
                {tab === 'Investable assets' && <>
                  <Area dataKey="invP10" stackId="iv" stroke="none" fill="transparent" name=" " legendType="none" />
                  <Area dataKey="invBand" stackId="iv" stroke="none" fill="url(#gBand)" name="Likely range (10th–90th pct)" />
                  <Line dataKey="invP50" name="Median investable assets" stroke="var(--amber)" strokeWidth={2.5} dot={false} />
                  {baseline && <Line dataKey="baseInvP50" name="Baseline" stroke="var(--muted)" strokeWidth={1.6} strokeDasharray="5 4" dot={false} />}
                  <ReferenceLine y={0} stroke="var(--red)" strokeWidth={1.5} />
                </>}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            {/* With the axis capped, where the top of the likely range really goes. */}
            {yCap && (
              <span className="fc-cap-note" style={{ right: PLOT_RIGHT + 4 }}>
                <span aria-hidden="true">↑ </span>top of range reaches {moneyM(yCap.top)} at {yCap.topAge}
              </span>
            )}
            {/* Drag the age axis to pull the timeline into the past (the Baseline menu
                and this zone's tooltip say so). Disabled while placing an event so
                axis clicks still land. */}
            <div
              onPointerDown={startAxisDrag}
              title={historyYears
                ? `Showing ${historyYears} past year${historyYears === 1 ? '' : 's'} (a modeled back-projection). Drag left to return to today, right for more.`
                : 'Drag right to show past years (a modeled back-projection); drag left to return to today'}
              style={{
                position: 'absolute', left: PLOT_LEFT, width: plotW, bottom: 0, height: 24,
                cursor: 'ew-resize', touchAction: 'none', zIndex: 6,
                pointerEvents: addMode ? 'none' : 'auto',
              }}
            />
          </div>
          {/* Milestones: emoji pins under the plot and a key beneath. */}
          <MilestoneLane
            events={events.map(e => ({ id: e.id, label: e.label, icon: e.icon, age: e.age, repeats: eventOccurrences(e, A.endAge).slice(1) }))}
            marks={laneMarks} ageToX={ageToX} left={PLOT_LEFT} right={PLOT_LEFT + plotW}
            startAge={startAge} endAge={A.endAge} editingId={editingId} addMode={addMode}
            onDragStart={id => { dragId.current = id; dragMoved.current = false; }}
            onEdit={id => setEditingId(id)}
            onMove={(id, age) => updateEvent(id, { age })}
            onOpenSection={showSection} />
          {historyYears > 0 && (
            <p className="fc-lane-history">
              <span aria-hidden="true">⟲ </span>Showing {historyYears} past year{historyYears === 1 ? '' : 's'} (modeled) · drag the age axis to change
              <button type="button" className="btn-ghost btn-sm" onClick={() => setHistoryYears(0)}>Hide past</button>
            </p>
          )}
          {/* Inline editor popover for the selected event */}
          {editingEvent && (
            <div onClick={ev => ev.stopPropagation()}
              style={{
                position: 'absolute', left: Math.max(118, Math.min(w - 118, ageToX(editingEvent.age))), top: 86,
                transform: 'translateX(-50%)', width: 232, zIndex: 30,
                background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: 12,
                boxShadow: 'var(--shadow-pop)',
              }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.4 }}>Life event · age {editingEvent.age}</span>
                <XButton onClick={() => setEditingId(null)} label="Close event editor" />
              </div>
              <input value={editingEvent.label} onChange={ev => updateEvent(editingEvent.id, { label: ev.target.value })}
                placeholder="Label" aria-label="Event label" style={{ fontSize: 13, padding: '4px 8px', width: '100%', marginBottom: 8 }} />
              <select value={editingEvent.type} aria-label="Event type"
                onChange={ev => { const t = ev.target.value as EventType; updateEvent(editingEvent.id, { type: t, icon: EVENT_TYPE_META[t].icon, ...(t === 'recurringEvery' ? { everyYears: repeatEveryYears(editingEvent) } : {}) }); }}
                style={{ width: '100%', marginBottom: 8 }}>
                {(Object.keys(EVENT_TYPE_META) as EventType[]).map(t => <option key={t} value={t}>{EVENT_TYPE_META[t].icon} {EVENT_TYPE_META[t].label}</option>)}
              </select>
              {/* Icon picker — a big purchase can be a home, car, trip… (kids stay 🧒) */}
              {editingEvent.type !== 'kid' && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 8 }}>
                  {ICON_CHOICES.map(ic => (
                    <button key={ic} type="button" onClick={() => updateEvent(editingEvent.id, { icon: ic })} title="Use this icon" aria-label={`Use ${ic} as the icon`}
                      aria-pressed={editingEvent.icon === ic} className={'fc-icon-pick' + (editingEvent.icon === ic ? ' on' : '')}>{ic}</button>
                  ))}
                </div>
              )}
              {editingEvent.type === 'kid' ? (
                <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 10, lineHeight: 1.4 }}>
                  A child born when you're {editingEvent.age} ({editingEvent.age <= currentAge0 ? `age ${currentAge0 - editingEvent.age} today` : `in ${editingEvent.age - currentAge0}y`}). Adds your per-kid cost while dependent, plus college{gradOn ? ' & grad school' : ''}.
                </p>
              ) : (<>
                {/* Income: choose $ amount or % change */}
                {editingEvent.type === 'income' && (
                  <div className="seg" role="group" aria-label="Income change as" style={{ marginBottom: 8 }}>
                    {([['$ amount', false], ['% change', true]] as [string, boolean][]).map(([lbl, v]) => (
                      <button key={lbl} type="button" aria-pressed={(editingEvent.isPct ?? false) === v} onClick={() => updateEvent(editingEvent.id, { isPct: v })}
                        className={'seg-btn' + ((editingEvent.isPct ?? false) === v ? ' active' : '')}>{lbl}</button>
                    ))}
                  </div>
                )}
                {/* One-time: purchase (cash out) vs sale / windfall (cash in) */}
                {editingEvent.type === 'oneTime' && (
                  <div className="seg" role="group" aria-label="Money out or in" style={{ marginBottom: 8 }}>
                    {([['💸 Purchase', false], ['💰 Sale (money in)', true]] as [string, boolean][]).map(([lbl, v]) => (
                      <button key={lbl} type="button" aria-pressed={(editingEvent.isSale ?? false) === v} onClick={() => updateEvent(editingEvent.id, { isSale: v })}
                        className={'seg-btn' + ((editingEvent.isSale ?? false) === v ? ' active' : '')}>{lbl}</button>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 13, color: 'var(--muted)' }}>{
                    editingEvent.type === 'income' ? (editingEvent.isPct ? 'Change %' : 'Change / yr')
                    : editingEvent.type === 'recurringEvery' ? 'Each time'
                    : editingEvent.type === 'oneTime' ? (editingEvent.isSale ? 'Proceeds' : 'Cost')
                    : 'Amount'}</span>
                  <NumberInput value={editingEvent.amount} required={false} signed
                    prefix={editingEvent.type === 'income' && editingEvent.isPct ? undefined : '$'}
                    suffix={editingEvent.type === 'income' && editingEvent.isPct ? '%' : undefined}
                    onCommit={n => updateEvent(editingEvent.id, { amount: n })} />
                </div>
                {editingEvent.type === 'recurringEvery' && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>Every</span>
                    <NumberInput value={repeatEveryYears(editingEvent)} suffix="yrs" required={false}
                      onCommit={n => updateEvent(editingEvent.id, { everyYears: Math.max(1, Math.round(n)) })} />
                  </div>
                )}
                {(editingEvent.type === 'recurring' || editingEvent.type === 'recurringEvery') && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>Until age</span>
                    <NumberInput value={editingEvent.untilAge ?? A.endAge} required={false}
                      limit={n => limitUntilAge(n, editingEvent.age)} onCommit={n => updateEvent(editingEvent.id, { untilAge: n })} />
                  </div>
                )}
              </>)}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button type="button" className="btn-danger-text btn-sm"
                  onClick={() => { removeEvent(editingEvent.id); setEditingId(null); }}>Remove</button>
                <button className="btn-primary btn-sm" onClick={() => setEditingId(null)}>Done</button>
              </div>
            </div>
          )}
        </div>
        {/* Legend for the lines and bands (Recharts' own sat between the plot and the pins). */}
        <p className="fc-legend" aria-hidden="true">
          {tab === 'Cash Flow' ? (<>
            <span><span className="fc-legend-line" style={{ borderTopColor: CF_INCOME }} />Income + SS</span>
            {ruleOn && <span><span className="fc-legend-line" style={{ borderTopColor: CF_SPEND }} />{RULE_SPEND_LABEL}</span>}
            <span><span className={'fc-legend-line' + (ruleOn ? ' dashed' : '')} style={{ borderTopColor: CF_SPEND, opacity: ruleOn ? 0.5 : 1 }} />{spendLabel}</span>
            <span><span className="fc-swatch" style={{ background: CF_INCOME, opacity: 0.35 }} />Saving</span>
            <span><span className="fc-swatch" style={{ background: CF_SPEND, opacity: 0.45 }} />Drawing from savings</span>
          </>) : (<>
            <span><span className="fc-legend-line" style={{ borderTopColor: tab === 'Net Worth' ? 'var(--accent)' : 'var(--amber)' }} />{tab === 'Net Worth' ? (scn.ticked ? `${scn.currentName} median` : 'Median net worth') : 'Median investable assets'}</span>
            <span><span className="fc-swatch" style={{ background: 'color-mix(in srgb, var(--accent) 22%, transparent)' }} />Likely range (10th–90th pct)</span>
            {baseline && <span><span className="fc-legend-line dashed" />Baseline</span>}
            {tab === 'Net Worth' && scnLines.map(l => <span key={l.key}><span className="fc-legend-line" style={{ borderTopColor: l.color }} />{l.name}</span>)}
          </>)}
        </p>
        <ScenarioTable scn={scn} money={n => money(n)} />
        {tab === 'Investable assets' && (
          <p style={{ color: 'var(--muted)', fontSize: 12, marginTop: 8 }}>
            Success counts the {histOn ? 'past starting years' : 'futures'} where these assets never hit $0 before {A.endAge}. {histOn
              ? <>Each line of the band is a past starting year replayed with actual returns and inflation, restated at your plan’s inflation.</>
              : <>Returns are sampled around {pctTxt(leverReturn)} ± {Math.round(A.volatility * 100)}%{glidePath ? `, with equity gliding from ${Math.round(GLIDE_EQUITY_START * 100)}% to ${Math.round(GLIDE_EQUITY_END * 100)}% by retirement` : ''}.</>}
          </p>
        )}

        {tab === 'Cash Flow' && ruleOn && (
          <p style={{ color: 'var(--muted)', fontSize: 12, marginTop: 8 }}>
            The solid line is what your spending rule spends in a typical future (the median each year); the dashed line is your planned spending before the rule.
          </p>
        )}

        {/* What-if levers: temporary overrides; nothing changes until "Save to plan". */}
        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <CardHead title="What if…" />
            <span style={{ fontSize: 13, color: 'var(--muted)' }}>Try changes without touching your plan</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
              <button type="button" className="btn-ghost btn-sm" disabled={!leversDirty} onClick={resetLevers}>Reset</button>
              <button type="button" className="btn-primary btn-sm" disabled={!leversDirty} onClick={saveLevers}
                title="Make these the plan: sets your retirement age, annual spending and return, and adds any extra saving as a “Save more” life event (spending that much less until you retire)">Save to plan</button>
              <SaveAsScenarioButton scn={scn} disabled={!leversDirty} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
            <Lever id="fc-lever-retire" label="Retire at" valueText={String(leverRetire)} min={leverRetireMin} max={leverRetireMax} step={1}
              value={leverRetire} onChange={n => setLevers(p => ({ ...NO_LEVERS, ...p, retireAge: n === (earners[0]?.retireAge ?? 65) ? null : n }))} active={retireLeverOn} />
            <Lever id="fc-lever-spend" min={-50} max={50} step={5} value={leverSpendPct}
              label="Living spending"
              valueText={`${leverSpendPct ? `${leverSpendPct > 0 ? '+' : MINUS}${Math.abs(leverSpendPct)}% · ` : ''}${moneyM(A.annualSpending * spendingAdjust)}/yr`}
              onChange={n => setSpendingAdjust(1 + n / 100)} active={spendLeverOn} />
            <Lever id="fc-lever-save" label="Extra saving" min={0} max={50000} step={1000} value={levers.extraSave}
              valueText={levers.extraSave ? `+${moneyM(levers.extraSave)}/yr` : '$0/yr'}
              onChange={n => setLevers(p => ({ ...NO_LEVERS, ...p, extraSave: n }))} active={saveLeverOn} />
            <Lever id="fc-lever-return" label="Return" min={Math.min(3, leverReturn * 100)} max={Math.max(11, leverReturn * 100)} step={0.5}
              value={Math.round(leverReturn * 1000) / 10} valueText={pctTxt(leverReturn)}
              onChange={n => setLevers(p => ({ ...NO_LEVERS, ...p, investReturn: Math.abs(n / 100 - A.investReturn) < 1e-9 ? null : n / 100 }))}
              disabled={pastMarkets} note={pastMarkets ? 'Not used with past markets' : undefined} active={returnLeverOn} />
          </div>
          {/* One line for the combined effect of whatever was moved. */}
          <p className={'fc-whatif' + (whatIfText ? ' on' : '')} role="status" aria-live="polite">
            {whatIfText ?? 'Move a slider to try a change.'}
          </p>
        </div>
      </div>
      </div>{/* /forecast-chart-col */}

      {/* The answers: straight under the hero in one column, under both columns on wide screens. */}
      <div id="fc-answers" {...anchor('forecast-answers')}>
        <PlanAnswers input={shownInput} money={n => money(n)} answers={answers} shownAbove={HEADLINE_ANSWERS} />
      </div>

      <div id="fc-inputs" {...anchor('forecast-controls-col')}>
      {/* Your plan: five tabs, one topic at a time (PlanTabs). The footer sums up
          the other tabs; each part of it opens its tab. */}
      <div style={{ ...card, padding: '2px 22px' }}>
        <div className="fc-inputs-head">
          <CardHead title="Your plan" />
        </div>
        <PlanTabs active={planTab} onSelect={setPlanTab} notes={planNotes}>
        {planTab === 'people' && (<>
          <div className="fc-plan-top">
            <span style={{ ...subHead, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              Earnings &amp; retirement
              <FitTip label="About earnings and retirement" text="Each earner's income grows by its yearly raise until retirement, then stops. It is independent of inflation (set 0% for a field with no cost-of-living raises). Set per-account contributions under Savings." />
            </span>
            {placeholders && <span style={pill('var(--amber)', 'color-mix(in srgb, var(--amber) 12%, transparent)')} title="Age and income are still the built-in placeholders: set yours below">Placeholder values</span>}
            {twoEarners ? (
              <button type="button" className="btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => updateEarner(1, { enabled: false })}
                title="Back to a one-earner plan (the partner's figures are kept if you add them again)">Remove partner</button>
            ) : (
              <button type="button" className="btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => updateEarner(1, { enabled: true })}
                title="Plan for two earners: a second column for your partner's pay, retirement and Social Security">+ Add partner</button>
            )}
          </div>
          {peopleGrid}
        </>)}

        {planTab === 'spending' && (<>
          <div>
            {numRow('Plan to age', 'endAge', 1, 1)}
            <div style={rowStyle}>
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>Annual spending</span>
              <NumberInput value={A.annualSpending} prefix="$"
                onCommit={n => setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, annualSpending: n }))} />
            </div>
            {/* What "spending" includes: the forecast's own first year, so it always
                matches the year-by-year table. */}
            {firstHousing > 0.5 && firstBand && (
              <p className="fc-spend-split">
                In {yearLabel(firstBand.age)} the forecast spends <strong>{money(firstSpending)}</strong>: {money(firstLiving)} living + {money(firstHousing)} housing
                {/* The three figures are rounded apart, so a dollar or so either way is rounding, not a life event. */}
                {Math.abs(firstOther) >= 2 && <> {firstOther > 0 ? '+' : '−'} {money(Math.abs(firstOther))} from life events{firstOther < 0 ? ' that cut spending' : ' and college'}</>}
                <FitTip label="About living and housing spending" text="Housing is added on top of Annual spending: mortgage payments until payoff, plus property tax, insurance and HOA, each growing at its own rate (set under Rates). Living is everything else the forecast spends that year: your Annual spending plus any kids, college or life events. If your tracked spending already includes these housing costs, lower Annual spending." />
              </p>
            )}
            {/* Manual debts with a payment: counted inside Annual spending, flat, until payoff. */}
            {debtNote && (
              <p className="fc-spend-split">
                Annual spending includes <strong>{money(debtNote.yearly)}</strong> a year of debt payments, which stay flat and
                {debtNote.ends ? <> stop when the debts are paid off (the last in {debtNote.ends}).</> : <> go on: a payment doesn’t cover its debt’s interest.</>}
                <FitTip label="About debt payments" text="A manual liability with a monthly payment (Dashboard) is paid down on its schedule. Your spending comes from the Budget, where a loan payment is ordinary spending, so the payments are taken to be inside Annual spending already: the rest of it grows with inflation, the payments stay the same dollars, and each stops when its debt is paid off. A spending rule never trims them." />
              </p>
            )}
            <SpendingRule rule={spendRule} onChange={setSpendRule} paths={sim.paths} historical={histOn} />
            {hasProjection && projection && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 2 }}>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                  Your {projection.monthsAnalyzed}-month average: {money(projection.avgMonthlySpending * 12)} a year spending · {money(projection.avgMonthlyIncome * 12)} a year take-home pay
                </span>
                <button className="btn-ghost btn-sm" style={{ marginLeft: 'auto' }}
                  onClick={() => {
                    setPrevApplied({ income: earners[0]?.income ?? 0, spending: A.annualSpending });
                    setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, annualSpending: projection.avgMonthlySpending * 12 }));
                    const takeHome = projection.avgMonthlyIncome * 12, gross = grossOf(takeHome);
                    updateEarner(0, { income: gross });
                    setIncomeEstimate({ takeHome, gross });
                    clearImported('earner0.income');
                  }}>Use my averages</button>
                {prevApplied && (
                  <button className="btn-ghost btn-sm"
                    onClick={() => { setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, annualSpending: prevApplied.spending })); updateEarner(0, { income: prevApplied.income }); setPrevApplied(null); }}>
                    ↩ Revert
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Spending breakdown from transactions — the source of the spending figure. */}
          {hasProjection && projection && (
            <div ref={spendingRef} style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 10, scrollMarginTop: 16 }}>
              <button type="button" aria-expanded={showSpending} onClick={() => setShowSpending(s => !s)}
                style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', background: 'none', border: 'none', padding: '4px 0', color: 'var(--text)', font: 'inherit', fontSize: 13, fontWeight: 600, textAlign: 'left' }}>
                <span aria-hidden="true" style={{ color: 'var(--muted)', fontSize: 12, width: 10 }}>{showSpending ? '▾' : '▸'}</span>
                Spending breakdown
                <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 400, color: 'var(--muted)' }}>{projection.monthsAnalyzed} month{projection.monthsAnalyzed === 1 ? '' : 's'} of transactions</span>
              </button>
              {showSpending && (<div style={{ marginTop: 10 }}>
                <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
                  <div>
                    <p style={{ color: 'var(--muted)', fontSize: 12 }}>Avg spending / {projAnnual ? 'yr' : 'mo'}</p>
                    <p style={{ fontSize: 18, fontWeight: 700 }}>{money(projection.avgMonthlySpending * (projAnnual ? 12 : 1))}</p>
                  </div>
                  <div>
                    <p style={{ color: 'var(--muted)', fontSize: 12 }}>Avg income / {projAnnual ? 'yr' : 'mo'}</p>
                    <p style={{ fontSize: 18, fontWeight: 700 }}>{money(projection.avgMonthlyIncome * (projAnnual ? 12 : 1))}</p>
                  </div>
                  <div>
                    <p style={{ color: 'var(--muted)', fontSize: 12 }}>Spending trend</p>
                    <p style={{ fontSize: 18, fontWeight: 700, color: projection.trendPctPerYear > 0 ? 'var(--red)' : 'var(--green)' }}>
                      {projection.trendPctPerYear >= 0 ? '+' : ''}{Math.round(projection.trendPctPerYear * 100)}%/yr
                    </p>
                  </div>
                  <div className="seg" role="group" aria-label="Amounts per" style={{ marginLeft: 'auto' }}>
                    {([['Per year', true], ['Per month', false]] as [string, boolean][]).map(([label, val]) => (
                      <button key={label} type="button" aria-pressed={projAnnual === val} onClick={() => setProjAnnual(val)}
                        className={'seg-btn' + (projAnnual === val ? ' active' : '')}>{label}</button>
                    ))}
                  </div>
                </div>
                {projection.byCategory.length > 0 && (() => {
                  const max = projection.byCategory[0].avgMonthly || 1;
                  return (
                    <div style={{ display: 'grid', gap: 2 }}>
                      {projection.byCategory.slice(0, 8).map(c => (
                        <div key={c.category} onClick={() => viewCategoryTxns(c.category)}
                          role="button" tabIndex={0} aria-label={`View ${c.category} transactions`}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); viewCategoryTxns(c.category); } }}
                          title={`View ${c.category} transactions`}
                          style={{ display: 'grid', gridTemplateColumns: '120px 1fr 80px', gap: 10, alignItems: 'center', fontSize: 12, cursor: 'pointer', padding: '4px 6px', margin: '0 -6px', borderRadius: 6 }}
                          {...hoverBg}>
                          <span style={{ color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.category} <span style={{ opacity: 0.5 }}>›</span></span>
                          <div style={{ height: 6, background: 'var(--bg)', borderRadius: 4, overflow: 'hidden' }}>
                            <div style={{ width: `${(c.avgMonthly / max) * 100}%`, height: '100%', background: 'var(--accent)', borderRadius: 4 }} />
                          </div>
                          <span style={{ textAlign: 'right' }}>{money(c.avgMonthly * (projAnnual ? 12 : 1))}/{projAnnual ? 'yr' : 'mo'}</span>
                        </div>
                      ))}
                    </div>
                  );
                })()}
                {projection.trendPctPerYear > 0 && (
                  <button className="btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => setNum('inflation', 1)(String(projection.trendPctPerYear))}>
                    Set inflation to my {Math.round(projection.trendPctPerYear * 100)}%/yr trend
                  </button>
                )}
              </div>)}
            </div>
          )}
        </>)}

        {planTab === 'savings' && (<>
          {taxData ? (<>
          {/* Bucket totals bar */}
          {taxData.accounts.length > 0 && (
            <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', marginBottom: 12 }}>
              {(['taxable', 'pretax', 'roth', 'hsa', 'college'] as TaxBucket[]).map(b => {
                const pct = effBaseAccounts > 0 ? (pools0[b] / effBaseAccounts) * 100 : 0;
                return pct > 0 ? <div key={b} title={`${BUCKET_META[b].label}: ${money(pools0[b])}`} style={{ width: `${pct}%`, background: BUCKET_META[b].color }} /> : null;
              })}
            </div>
          )}
          {/* Per-bucket: starting balance + total annual contribution flowing in */}
          <div style={{ display: 'grid', gap: 2 }}>
            {(['taxable', 'pretax', 'roth', 'hsa', 'college'] as TaxBucket[]).map(b => (
              <div key={b} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0' }}>
                <span title={BUCKET_META[b].hint} style={{ width: 9, height: 9, borderRadius: 2, background: BUCKET_META[b].color, display: 'inline-block', flex: '0 0 auto' }} />
                <span title={BUCKET_META[b].hint} style={{ fontSize: 13, color: 'var(--muted)', width: 64 }}>{BUCKET_META[b].label}</span>
                <span style={{ fontSize: 13, fontWeight: 600, width: 110, textAlign: 'right' }}>{taxData.accounts.length > 0 ? money(pools0[b]) : ''}</span>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: contribByBucket[b] > 0 ? 'var(--green)' : 'var(--muted)' }}>
                  {contribByBucket[b] > 0 ? `+${money(contribByBucket[b])}/yr` : '—'}
                </span>
              </div>
            ))}
            {/* Totals across all buckets */}
            {taxData.accounts.length > 0 && (() => {
              const totalBal = pools0.taxable + pools0.pretax + pools0.roth + pools0.hsa + pools0.college;
              const totalContribAnnual = contribByBucket.taxable + contribByBucket.pretax + contribByBucket.roth + contribByBucket.hsa + contribByBucket.college;
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0 0', marginTop: 2, borderTop: '1px solid var(--border)' }}>
                  <span style={{ width: 9, flex: '0 0 auto' }} />
                  <span style={{ fontSize: 13, fontWeight: 600, width: 64 }}>Total</span>
                  <span style={{ fontSize: 13, fontWeight: 700, width: 110, textAlign: 'right' }}>{money(totalBal)}</span>
                  <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 600, color: totalContribAnnual > 0 ? 'var(--green)' : 'var(--muted)' }}>
                    {totalContribAnnual > 0 ? `+${money(totalContribAnnual)}/yr` : '—'}
                  </span>
                </div>
              );
            })()}
            {/* Money outside the accounts is counted as taxable (startingPools). */}
            {taxData.accounts.length > 0 && (startPools.debtBeyondTaxable > 0.5 ? (
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
                Card and other debts are more than the taxable accounts hold, so taxable starts at $0 and the other {money(startPools.debtBeyondTaxable)} is taken from the other accounts in proportion.
              </p>
            ) : Math.abs(startPools.outsideAccounts) > 0.5 && (
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
                {startPools.outsideAccounts > 0
                  ? `Taxable includes ${money(startPools.outsideAccounts)} held outside your accounts: assets without a fixed rate, less card and other debts.`
                  : `Taxable is ${money(-startPools.outsideAccounts)} less than its accounts hold, for card and other debts.`}
              </p>
            ))}
          </div>
          <div style={{ borderTop: '1px solid var(--border)', marginTop: 8, paddingTop: 8 }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 0', fontSize: 13, color: 'var(--muted)', cursor: 'pointer' }}>
              <span>💗 Spend HSA last (leave to grow)</span>
              <input type="checkbox" checked={hsaLast} onChange={e => setHsaLast(e.target.checked)} style={{ width: 'auto' }} />
            </label>
          </div>
          {hasAccounts && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderTop: '1px solid var(--border)', marginTop: 8, paddingTop: 10 }}>
              <span style={{ ...subHead, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                Contributions by account
                <FitTip label="About contributions by account" width={300} text={`Your own yearly contribution to each account, employee dollars only (the employer match goes under People). EE / EE+ER / Max fill the ${limitYear} IRS limit. Pre-tax & HSA contributions are tax-deductible and stop once everyone has retired. Buckets are guessed from account names: fix any that are wrong. Withdrawals draw taxable → pre-tax → Roth, HSA last.`} />
              </span>
              <button className={(totalContribAnnual === 0 && !showAccounts ? 'btn-primary' : 'btn-ghost') + ' btn-sm'} onClick={() => setShowAccounts(s => !s)}>
                {showAccounts ? 'Hide accounts' : 'Set contributions'}
              </button>
            </div>
          )}
          {showAccounts && taxData.accounts.length > 0 && (() => {
            // Group by institution, mirroring the dashboard's default grouping.
            const groups = new Map<string, TaxAccount[]>();
            for (const acc of taxData.accounts) { const g = groups.get(acc.org_name) ?? []; g.push(acc); groups.set(acc.org_name, g); }
            return (
              <div style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                {/* Two lines per account: name + balance, then tax bucket + contribution.
                    On a single line the fixed controls left the name ~45px in this
                    narrow column, so names broke mid-word (and phones had to scroll
                    sideways). */}
                {[...groups.entries()].map(([org, accs]) => (
                  <div key={org} style={{ marginBottom: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '2px 0 4px' }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.4 }}>{org}</span>
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>{money(accs.reduce((t, x) => t + x.balance, 0))}</span>
                    </div>
                    {accs.map(acc => { const off = acctExcluded(acc); return (
                      <div key={acc.id} style={{ display: 'grid', gridTemplateColumns: '24px minmax(0, 1fr) auto', columnGap: 10, rowGap: 4, alignItems: 'center', padding: '5px 0 5px 10px', fontSize: 12, opacity: off ? 0.4 : 1 }}>
                        <input type="checkbox" checked={!off} title={off ? 'Excluded: click to include in the forecast' : 'Included: click to exclude from the forecast'}
                          onChange={() => setExcludedAccounts(prev => { const c = { ...prev }; if (off) delete c[acc.id]; else c[acc.id] = true; return c; })}
                          style={{ width: 'auto', justifySelf: 'center' }} />
                        <span style={{ whiteSpace: 'normal', overflowWrap: 'break-word', lineHeight: 1.3, textDecoration: off ? 'line-through' : 'none' }} title={acc.name}>{acc.name}</span>
                        <span style={{ textAlign: 'right', color: 'var(--muted)' }}>{money(acc.balance)}</span>
                        <div style={{ gridColumn: '2 / -1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 8px' }}>
                          <select value={bucketOf(acc)} title="Tax bucket" aria-label={`Tax bucket for ${acc.name}`}
                            onChange={ev => setBucketOverrides(prev => ({ ...prev, [acc.id]: ev.target.value as TaxBucket }))}
                            style={{ fontSize: 12, padding: '3px 6px' }}>
                            {(['taxable', 'pretax', 'roth', 'hsa', 'college'] as TaxBucket[]).map(b => <option key={b} value={b}>{BUCKET_META[b].label}</option>)}
                          </select>
                        {/* Max-fill buttons sit inline, just left of the input, so the input's
                            right edge lines up across every row. Only shown for federally-limited buckets. */}
                        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'nowrap', gap: 5 }}>
                          {(() => {
                            const b = bucketOf(acc);
                            const set = (v: number) => setAccountContribs(prev => ({ ...prev, [acc.id]: v }));
                            const mb: React.CSSProperties = { whiteSpace: 'nowrap', flex: '0 0 auto' };
                            if (b === 'pretax') return (<>
                              <button type="button" className="btn-ghost btn-sm" style={mb} title={`${limitYear} max employee deferral (401(k)/403(b)): ${money(irs.k401Employee)} a year`} onClick={() => set(irs.k401Employee)}>EE</button>
                              <button type="button" className="btn-ghost btn-sm" style={mb} title={`${limitYear} overall 401(k)/403(b) additions cap (§415(c)): ${money(irs.k401Total)} a year. Use only if YOUR OWN dollars reach it (e.g. after-tax / mega-backdoor); enter the employer match on the earner card instead.`} onClick={() => set(irs.k401Total)}>EE+ER</button>
                            </>);
                            if (b === 'roth') return <button type="button" className="btn-ghost btn-sm" style={mb} title={`${limitYear} max Roth IRA: ${money(irs.ira)} a year`} onClick={() => set(irs.ira)}>Max</button>;
                            if (b === 'hsa') return <button type="button" className="btn-ghost btn-sm" style={mb} title={`${limitYear} max HSA, family coverage: ${money(irs.hsaFamily)} a year`} onClick={() => set(irs.hsaFamily)}>Max</button>;
                            return null;
                          })()}
                          <NumberInput value={accountContribs[acc.id] ?? 0} prefix="$" suffix="/yr" width={64} required={false}
                            // Above the IRS limit: a warning, not a clamp (catch-up and plan rules vary).
                            note={contributionWarning(bucketOf(acc), accountContribs[acc.id] ?? 0, irs, limitYear, n => money(n))}
                            onCommit={n => setAccountContribs(prev => ({ ...prev, [acc.id]: n }))} />
                        </div>
                        </div>
                      </div>
                    ); })}
                  </div>
                ))}
              </div>
            );
          })()}
          </>) : (
            <p style={{ fontSize: 13, color: 'var(--muted)' }}>Connect accounts to break your balances down by tax treatment.</p>
          )}
        </>)}

        {/* Home & family: the properties (with their Sell options), then kids and
            education. The home growth rates are under Rates. */}
        {planTab === 'home' && (<>
          {breakdown && breakdown.properties.length > 0 ? (
            <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
              <span style={{ ...subHead, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                Properties
                <FitTip label="About properties" width={300} text="Each property grows as its own asset: the value appreciates and the mortgage amortizes. Its housing cost (P&I until payoff, plus tax/insurance/HOA) is charged every year, on top of Annual spending; lower that if your tracked spending already includes these. Equity only counts toward retirement solvency for a property marked “Sell” (downsize or reverse mortgage)." />
              </span>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{money(effBaseRE)} equity</span>
            </div>
              {breakdown.properties.map(p => {
                const off = !!excludedRE[String(p.id)];
                const sell = !!sellableRE[String(p.id)];
                const eq = (p.zestimate ?? 0) - (p.mortgage_balance ?? 0);
                return (
                  <div key={p.id} style={{ display: 'grid', gridTemplateColumns: '24px 1fr auto auto', gap: 10, alignItems: 'center', padding: '3px 0 3px 10px', fontSize: 12, opacity: off ? 0.4 : 1 }}>
                    <input type="checkbox" checked={!off} title={off ? 'Excluded: click to include in the forecast' : 'Included: click to exclude from the forecast'}
                      onChange={() => setExcludedRE(prev => { const c = { ...prev }; if (off) delete c[String(p.id)]; else c[String(p.id)] = true; return c; })}
                      style={{ width: 'auto', justifySelf: 'center' }} />
                    <span style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.3, textDecoration: off ? 'line-through' : 'none' }} title={p.address}>{p.address}</span>
                    <span style={{ textAlign: 'right', color: 'var(--muted)' }}>{money(eq)}</span>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, whiteSpace: 'nowrap', cursor: off ? 'default' : 'pointer', color: sell ? 'var(--green)' : 'var(--muted)' }}
                      title="Sell/draw this property's equity as a last resort to cover retirement shortfalls (downsize / reverse mortgage)">
                      <input type="checkbox" disabled={off} checked={sell}
                        onChange={() => setSellableRE(prev => { const c = { ...prev }; if (c[String(p.id)]) delete c[String(p.id)]; else c[String(p.id)] = true; return c; })}
                        style={{ width: 'auto' }} />
                      💵 Sell
                    </label>
                  </div>
                );
              })}
            {homeEquityIdle && (
              <p style={{ fontSize: 12, color: 'var(--text)', background: 'color-mix(in srgb, var(--amber) 12%, transparent)', border: '1px solid var(--amber)', borderRadius: 8, padding: '7px 10px', margin: '8px 0 0' }}>
                Your home equity ({money(effBaseRE)}) isn’t counted toward solvency, so a projection can “fail” while you still own a valuable home. Tick <strong>“💵 Sell”</strong> to let a property’s equity cover late-life shortfalls.
              </p>
            )}
            </div>
          ) : (
            <p style={{ fontSize: 13, color: 'var(--muted)', margin: '2px 0 0' }}>No properties in your net worth. Add a home on the Dashboard to model its value, mortgage and costs here.</p>
          )}
          <div id="fc-group-family" className="fc-anchor" style={{ borderTop: '1px solid var(--border)', marginTop: 14, paddingTop: 12 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ ...subHead, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  Kids
                  <FitTip label="About kids" text="Each kid’s share of spending is not an extra cost for a kid you have now: it is already inside your Annual spending, and the forecast takes it off once they reach independence (so a larger share means a bigger drop later, which helps the forecast). A planned kid adds it from birth to the independence age. College is modeled separately below." />
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn-ghost btn-sm" onClick={() => setKidAges(prev => [...prev, 0])}>+ Add kid</button>
                  <button className="btn-ghost btn-sm"
                    title="Adds a draggable 🧒 marker to the chart for a child born in a future year"
                    onClick={() => { const id = 'k' + Date.now(); setEvents(prev => [...prev, { id, label: 'New kid', icon: '🧒', type: 'kid', age: Math.min(A.endAge, currentAge0 + 2), amount: 0 }]); setEditingId(id); }}>
                    + Plan future kid
                  </button>
                </div>
              </div>
              {(kidAges.length > 0 || futureKids.length > 0) && (<>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0' }}>
                  {kidAges.map((k, idx) => (
                    <span key={idx} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 14, padding: '2px 6px 2px 8px', fontSize: 12 }}>
                      🧒
                      <NumberInput value={k} width={38} required={false} suffix="yo" title="Kid's current age" imported={!!importedSet['kids']}
                        onCommit={n => { const age = Math.min(30, Math.max(0, Math.round(n))); setKidAges(prev => prev.map((v, i2) => (i2 === idx ? age : v))); clearImported('kids'); }} />
                      <XButton onClick={() => setKidAges(prev => prev.filter((_, i2) => i2 !== idx))} label={`Remove kid (age ${k})`} color="var(--red)" />
                    </span>
                  ))}
                  {/* Planned future kids — dashed chip, editable "born in N years"; mirrors the chart 🧒 marker. */}
                  {futureKids.map(e => (
                    <span key={e.id} title="Planned future child: set the years until they're born, or drag the 🧒 on the chart"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 3, background: 'var(--bg)', border: '1px dashed var(--border)', borderRadius: 14, padding: '2px 6px 2px 8px', fontSize: 12 }}>
                      🧒
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>in</span>
                      <NumberInput value={e.age - currentAge0} width={30} required={false} suffix="y" title="Years until this child is born"
                        onCommit={n => updateEvent(e.id, { age: Math.round(currentAge0 + Math.max(0, n)) })} />
                      <XButton onClick={() => removeEvent(e.id)} label="Remove planned kid" color="var(--red)" />
                    </span>
                  ))}
                </div>
                {numRow('Each kid’s share of spending / yr', 'costPerKid', 1000, 1, '$')}
                {numRow('Independent at age', 'kidIndependentAge', 1, 1)}
                {/* Show each kid's actual effect on the projection so it's clearly not a dead-end field. */}
                {kidAges.length > 0 && (<>
                  <div style={{ marginTop: 8, display: 'grid', gap: 3 }}>
                    {kidAges.map((k, idx) => {
                      const yearsToIndep = kidIndependentAge - k;
                      return yearsToIndep <= 0
                        ? <p key={idx} style={{ fontSize: 12, color: 'var(--muted)' }}>🧒 age {k}: already independent, no spending effect</p>
                        : <p key={idx} style={{ fontSize: 12, color: 'var(--text)' }}>🧒 age {k}: independent in {yearsToIndep}y → spending <strong>{money(-costPerKid)} a year</strong> after</p>;
                    })}
                  </div>
                </>)}
              </>)}
            </div>
          <div style={{ borderTop: '1px solid var(--border)', marginTop: 16, paddingTop: 14 }}>
            <h3 style={{ ...subHead, marginBottom: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              Education
              <FitTip label="About education costs" text="Modeled per child, funded from 529 first then taxable. Cost/year is entered in today's dollars but reported in the dollars of the years attended (grown by education inflation)." />
            </h3>
          {eduChildren.length === 0 && (
            <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: -6, marginBottom: 12 }}>Add kids above to project college &amp; grad-school costs.</p>
          )}
          <div className="fc-two-up">
            {/* College */}
            <div>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', marginBottom: collegeOn ? 4 : 0 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>🎓 College</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                  <input type="checkbox" checked={collegeOn} onChange={e => setCollegeOn(e.target.checked)} style={{ width: 'auto' }} /> Include
                </span>
              </label>
              {collegeOn && (<>
                {numRow("Cost / year (today's $)", 'collegeCostPerYear', 1000, 1, '$')}
                {numRow('Years', 'collegeYears', 1, 1)}
                {numRow('Starts at kid age', 'collegeStartAge', 1, 1)}
                {numRow('Education inflation %', 'eduInflation', 0.5, 100, '', '%')}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {COLLEGE_PRESETS.map(p => (
                    <button key={p.label} className="btn-ghost btn-sm" title={`Set cost/year to ${fmtMoney(p.value)} (today's $)`}
                      onClick={() => setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, collegeCostPerYear: p.value }))}>
                      {p.label} {fmtMoneyCompact(p.value)}
                    </button>
                  ))}
                </div>
                {/* Reported in the dollars of the years attended (grown by education inflation). */}
                {eduChildren.length > 0 && (
                  <div style={{ marginTop: 8, display: 'grid', gap: 3 }}>
                    {eduChildren.map(c => {
                      const p = eduCost(c.ageNow, A.collegeStartAge, A.collegeYears, A.collegeCostPerYear, A.eduInflation);
                      if (!p) return <p key={c.key} style={{ fontSize: 12, color: 'var(--muted)' }}>🧒 {c.label}: past college age</p>;
                      const when = p.startsIn > 0 ? `in ${p.startsIn}y` : 'now';
                      return (
                        <p key={c.key} style={{ fontSize: 12, color: 'var(--text)' }}>
                          🧒 {c.label}: college {when} → <strong>~{money(p.perYear0)}/yr</strong> · ~{money(p.total)} total <span style={{ color: 'var(--muted)' }}>(at college)</span>
                        </p>
                      );
                    })}
                  </div>
                )}
              </>)}
            </div>

            {/* Grad school */}
            <div>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', marginBottom: gradOn ? 4 : 0 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>📚 Grad school</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                  <input type="checkbox" checked={gradOn} onChange={e => setGradOn(e.target.checked)} style={{ width: 'auto' }} /> Include
                </span>
              </label>
              {gradOn && (<>
                {numRow("Cost / year (today's $)", 'gradCostPerYear', 1000, 1, '$')}
                {numRow('Years', 'gradYears', 1, 1)}
                {numRow('Starts at kid age', 'gradStartAge', 1, 1)}
                <div style={rowStyle}>
                  <span style={{ fontSize: 13, color: 'var(--muted)' }}>You cover</span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <div className="seg" role="group" aria-label="You cover">
                      {([['Full', 1], ['Partial', 0.5]] as [string, number][]).map(([lbl, v]) => {
                        const active = lbl === 'Full' ? A.gradCoverage >= 1 : A.gradCoverage < 1;
                        return <button key={lbl} type="button" aria-pressed={active} className={'seg-btn' + (active ? ' active' : '')}
                          onClick={() => setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, gradCoverage: v }))}>{lbl}</button>;
                      })}
                    </div>
                    {A.gradCoverage < 1 && <NumberInput value={A.gradCoverage * 100} suffix="%" width={58} required={false}
                      onCommit={n => setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, gradCoverage: Math.max(0, Math.min(1, n / 100)) }))} />}
                  </div>
                </div>
                {/* Reported in the dollars of the years attended (grown by education inflation). */}
                {eduChildren.length > 0 && (
                  <div style={{ marginTop: 8, display: 'grid', gap: 3 }}>
                    {eduChildren.map(c => {
                      const p = eduCost(c.ageNow, A.gradStartAge, A.gradYears, A.gradCostPerYear, A.eduInflation, A.gradCoverage);
                      if (!p) return <p key={c.key} style={{ fontSize: 12, color: 'var(--muted)' }}>🧒 {c.label}: past grad-school age</p>;
                      const when = p.startsIn > 0 ? `in ${p.startsIn}y` : 'now';
                      return (
                        <p key={c.key} style={{ fontSize: 12, color: 'var(--text)' }}>
                          🧒 {c.label}: grad school {when} → <strong>~{money(p.perYear0)}/yr</strong> · ~{money(p.total)} total <span style={{ color: 'var(--muted)' }}>(at grad school)</span>
                        </p>
                      );
                    })}
                  </div>
                )}
              </>)}
            </div>
          </div>
          </div>
          </div>
        </>)}

        {/* Rates: market, glide path, the home growth rates and taxes. */}
        {planTab === 'rates' && (<>
          <span style={{ ...subHead, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            Market
            <FitTip label="About the market rates" width={300} text={`Returns are nominal (before inflation); spending grows with inflation, income at each earner’s raise rate. With returns that vary, the typical (median) path grows more slowly than the average return: about ${(Math.round(medianGrowth(A.investReturn, Math.min(MAX_VOLATILITY, A.volatility)) * 1000) / 10).toFixed(1)}% a year at the current settings. Presets use approximate historical S&P 500 returns & volatility, U.S. CPI inflation and Case-Shiller home-price growth over each window. They are hard-coded rounded figures, not live data. Each preset’s annualized return is entered as the average whose median path grows at that rate.`} />
          </span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0 6px' }}>
            {MARKET_PRESETS.map(p => (
              <button key={p.label} className="btn-ghost btn-sm"
                title={`S&P 500 ${p.label.toLowerCase()} (historical, approximate): annualized ${Math.round(p.annualized * 1000) / 10}%, entered as an average of ${Math.round(p.investReturn * 1000) / 10}%; ${Math.round(p.volatility * 100)}% volatility, ${Math.round(p.inflation * 1000) / 10}% inflation, ${Math.round(p.realEstateGrowth * 1000) / 10}% home-price growth`}
                onClick={() => setA(prev => ({ ...DEFAULT_ASSUMPTIONS, ...prev, investReturn: p.investReturn, volatility: p.volatility, inflation: p.inflation, realEstateGrowth: p.realEstateGrowth }))}>
                {p.label} · {Math.round(p.annualized * 1000) / 10}% a year
              </button>
            ))}
          </div>
          {numRow('Investment return %', 'investReturn', 0.5, 100, '', '%')}
          {numRow('Return volatility %', 'volatility', 1, 100, '', '%')}
          {histOn && (
            <p style={{ fontSize: 12, color: 'var(--muted)', margin: '2px 0 6px', lineHeight: 1.45 }}>
              Not used while the forecast replays past markets: each starting year earns its actual past returns. They still shape the modeled past on the chart.
            </p>
          )}
          {numRow('Inflation %', 'inflation', 0.5, 100, '', '%')}
          <label style={{ ...rowStyle, fontSize: 13, color: 'var(--muted)', cursor: 'pointer' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              📉 Equity glide path (de-risk with age)
              <FitTip label="About the equity glide path" text={`Target-date style: equity exposure falls from ${Math.round(GLIDE_EQUITY_START * 100)}% today to ${Math.round(GLIDE_EQUITY_END * 100)}% by retirement, then holds. The rest sits in bonds (≈ inflation + 1%), so both the average return and the swings shrink as you approach retirement.`} />
            </span>
            <input type="checkbox" checked={glidePath} onChange={e => setGlidePath(e.target.checked)} style={{ width: 'auto' }} />
          </label>
          {/* Home: moved here from the Home tab so every rate is in one place. */}
          <div id="fc-group-home-rates" className="fc-anchor" style={{ borderTop: '1px solid var(--border)', marginTop: 10, paddingTop: 10 }}>
            <span style={{ ...subHead, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              Home
              <FitTip label="About the home rates" text="How fast home values grow, and the yearly costs of owning that grow at their own rates: property tax, insurance and HOA (and rent, for a rental). Housing costs are charged on top of Annual spending." />
            </span>
          {numRow('Home value growth %', 'realEstateGrowth', 0.5, 100, '', '%')}
          {realEstate && (<>
            {numRow('Property tax growth %', 'propertyTaxGrowth', 0.5, 100, '', '%')}
            {numRow('Insurance growth %', 'insuranceGrowth', 0.5, 100, '', '%')}
            {numRow('HOA growth %', 'hoaGrowth', 0.5, 100, '', '%')}
            {realEstate.rentalIncomeAnnual > 0 && numRow('Rental income growth %', 'rentalGrowth', 0.5, 100, '', '%')}
          </>)}
          </div>
          <div style={{ borderTop: '1px solid var(--border)', marginTop: 10, paddingTop: 10 }}>
            <span style={{ ...subHead, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              Taxes
              <FitTip label="About the tax rates" text={taxPlan.mode === 'brackets'
                ? `Future years’ federal tax is worked out from the IRS brackets (see the Tax picture card). The two flat rates are not used for the forecast; they only shape the modelled past-years line when the chart shows history. Pre-tax withdrawals before age 60 add a 10% penalty; required withdrawals start at ${rmdAge}.`
                : `Effective blended rates. Social Security is taxed at the retirement rate once you stop working; pre-tax withdrawals before age 60 add a 10% penalty; required withdrawals start at ${rmdAge}.`} />
            </span>
            <TaxControls plan={taxPlan} onChange={setTaxPlan} twoEarners={!!earners[1]?.enabled} />
            {/* Bracket mode: the flat rates only drive the past-years line, so they
                show (relabelled) only while the chart shows history. */}
            {(taxPlan.mode !== 'brackets' || historyYears > 0) && numRow(taxPlan.mode === 'brackets' ? 'Past years: tax rate while working %' : 'Tax rate while working %', 'effTaxRate', 1, 100, '', '%')}
            {(taxPlan.mode !== 'brackets' || historyYears > 0) && numRow(taxPlan.mode === 'brackets' ? 'Past years: tax rate in retirement %' : 'Tax rate in retirement %', 'retireTaxRate', 1, 100, '', '%')}
          </div>
        </>)}
        </PlanTabs>
      </div>
      </div>{/* /forecast-controls-col */}
      </div>{/* /forecast-split */}

      <div className="fc-stack">
        <div className={'fc-pair' + (taxWide ? ' fc-pair-stack' : '')}>
          <div id="fc-taxes" {...anchor()}>
            <TaxPicture plan={taxPlan} onChange={setTaxPlan} sim={sim} simNoConv={simNoConv} infl={infl} realDollars={realDollars}
              currentAge0={currentAge0} endAge={A.endAge} retireAge={retireAge0}
              filing={resolveFiling(taxPlan, !!earners[1]?.enabled)} twoEarners={!!earners[1]?.enabled} hasRent={(realEstate?.rentalIncomeAnnual ?? 0) > 0} money={money} privacy={privacy} yearLabel={yearLabel} />
          </div>
          <div id="fc-past" {...anchor()}>
            <Backtest input={shownInput} sim={sim} settings={backtestSettings} onSettings={setBacktest}
              glidePath={glidePath} endAge={A.endAge} money={n => money(n)} privacy={privacy} />
          </div>
        </div>

        {/* Year-by-year forecast table — the raw numbers the Monte Carlo produces.
            Follows the Future $/Today's $ toggle: balances are end-of-year, flows
            mid-year (same pricing as the chart and headline stats). */}
        <div id="fc-table" {...anchor()}>
          <YearTable bands={sim.bands} retireAge={retireAge0} money={n => money(n)} privacy={privacy}
            bal={(v, b) => deflYears(v, balanceYearsOut(b.age, currentAge0))}
            flow={(v, b) => deflYears(v, flowYearsOut(b.age, currentAge0))}
            spendLabel={spendLabel} unitLabel={realDollars ? 'today’s dollars' : 'future dollars'}
            yearLabel={b => yearLabel(b.age)} firstYearSpan={planYearSpanText(planStart)}
            footnote={<>Income and spending are single projections; the median and 10th–90th figures come from {histOn ? `the ${histSpanText}, replayed with actual returns and inflation` : `the ${RUNS} simulated market paths`}.{ruleOn ? ' Planned spending is your plan before the spending rule; the next column is what the rule spends in a typical future (the median each year).' : ''} Spending includes housing costs (mortgage until payoff, plus property tax, insurance and HOA).</>} />
        </div>
      </div>{/* /fc-stack */}

    </div>
  );
}
