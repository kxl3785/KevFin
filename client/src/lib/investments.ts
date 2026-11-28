// Pure helpers behind the Investments page (pages/Allocation.tsx and
// components/allocation/*): which positions count as invested money, the
// headline figures at the top of the page, the wording of the allocation
// card's drift pills and "what to move" line, the concentration callout, the
// Positions table's sort, and the saved card layout. Dependency-free so the
// rules are unit-tested (investments.test.ts); the components only format.

import { roundToSum, type RebalanceResult, type RebalanceRow } from './rebalance.ts';
import { assetClassLabel } from './riskProfiles.ts';

// ---- Invested money vs other assets ---------------------------------------

// The slice of a position these helpers read (the page's HoldingRow has more).
export interface PositionLike {
  symbol: string;
  name: string;
  value: number;
  costBasis: number | null;
  costBasisCoveredValue: number;
  costBasisComplete: boolean;
  costBasisSource: string | null;
  assetClass: string;
  accounts: { name: string }[];
}

// A position is invested money when it sits in at least one brokerage or
// retirement account. Homes (equity) and manually tracked assets come back
// from the server with no accounts, so they are the "other assets".
export const isInvestment = (h: Pick<PositionLike, 'accounts'>) => h.accounts.length > 0;

export function splitPositions<T extends Pick<PositionLike, 'accounts'>>(rows: T[]): { invested: T[]; other: T[] } {
  const invested: T[] = [], other: T[] = [];
  for (const r of rows) (isInvestment(r) ? invested : other).push(r);
  return { invested, other };
}

// Invested total (the same base the server uses for the sector / country /
// stock shares) and how many distinct accounts hold it.
export function investedSummary(rows: Pick<PositionLike, 'value' | 'accounts'>[]): { total: number; accounts: number; positions: number } {
  const names = new Set<string>();
  let total = 0, positions = 0;
  for (const r of rows) {
    if (!isInvestment(r)) continue;
    positions++;
    total += Number.isFinite(r.value) ? r.value : 0;
    for (const a of r.accounts) names.add(a.name);
  }
  return { total, accounts: names.size, positions };
}

export interface GainSummary {
  gain: number | null;        // null when no position has a cost basis
  pct: number | null;         // gain ÷ cost; null when cost is 0
  cost: number;
  coveredValue: number;       // value of the positions (or lots) with a known basis
  allValue: number;
  withCost: number;           // positions with a cost basis
  count: number;              // positions considered
  anyEstimated: boolean;
  anyPartial: boolean;
}

// Unrealized gain over the positions that have a cost basis. Measured against
// the covered value, not the full value, so a PARTIAL basis (known for only
// some lots) isn't charged against the whole position (which would overstate
// the gain) — the same rule as each row's gain in the Positions table.
export function unrealizedGain(rows: Pick<PositionLike, 'value' | 'costBasis' | 'costBasisCoveredValue' | 'costBasisComplete' | 'costBasisSource'>[]): GainSummary {
  const basisRows = rows.filter(h => h.costBasis != null);
  const cost = basisRows.reduce((s, h) => s + (h.costBasis ?? 0), 0);
  const coveredValue = basisRows.reduce((s, h) => s + h.costBasisCoveredValue, 0);
  const gain = basisRows.length ? coveredValue - cost : null;
  return {
    gain,
    pct: gain != null && cost ? gain / cost : null,
    cost, coveredValue,
    allValue: rows.reduce((s, h) => s + h.value, 0),
    withCost: basisRows.length,
    count: rows.length,
    anyEstimated: basisRows.some(h => h.costBasisSource === 'estimated'),
    anyPartial: basisRows.some(h => !h.costBasisComplete),
  };
}

// ---- "Estimate missing (≈)" -------------------------------------------------

// A position the server could not estimate a cost for, and why (see
// EstimateMiss in server/src/services/allocation.ts).
export interface EstimateMiss { id: string; label: string; reason: 'no-lots' | 'no-price' | 'crypto' }

const MISS_WHY: Record<EstimateMiss['reason'], [one: string, many: string]> = {
  'no-lots': ['the feed has no purchase date or share count', 'the feed has no purchase date or share count'],
  'no-price': ['no price history covers its purchase date', 'no price history covers their purchase dates'],
  crypto: ['crypto is not estimated', 'crypto is not estimated'],
};

// "NVDA", "NVDA and AAPL", "A, B and C", "A, B, C, D, E and 3 more".
function nameList(names: string[]): string {
  const shown = names.length > 6 ? names.slice(0, 5) : names;
  const rest = names.length - shown.length;
  const parts = rest ? [...shown, `${rest} more`] : shown;
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

// The line under "Estimate missing (≈)" once an estimate has come back, so the
// control never looks as if it did nothing. Says how many costs were estimated
// (they show as ≈ in the table), which positions could not be and why, or that
// every position already has a cost. null while no estimate is on hand (the
// box is off, or the estimated payload has not arrived).
export function estimateNote(
  misses: EstimateMiss[] | undefined,
  rows: Pick<PositionLike, 'symbol' | 'name' | 'costBasis' | 'costBasisSource' | 'accounts'>[],
): string | null {
  if (!misses) return null;
  const invested = rows.filter(isInvestment);
  const estimated = invested.filter(h => h.costBasisSource === 'estimated').length;
  // Only positions still shown without a cost (a cost saved since is not a miss).
  const open = new Set(invested.filter(h => h.costBasis == null).map(h => (h.symbol && h.symbol.trim() ? h.symbol.trim() : h.name.trim())));
  const left = misses.filter(m => open.has(m.id));
  const done = estimated ? `Estimated ${estimated} ${estimated === 1 ? 'cost' : 'costs'}, shown with ≈.` : '';
  if (!left.length) return estimated ? done : 'Every position already has a cost, so there is nothing to estimate.';
  const groups = (['no-lots', 'no-price', 'crypto'] as const)
    .map(reason => ({ reason, names: left.filter(m => m.reason === reason).map(m => m.label) }))
    .filter(g => g.names.length);
  const why = groups.map(g => `Couldn't estimate ${nameList(g.names)}: ${MISS_WHY[g.reason][g.names.length === 1 ? 0 : 1]}.`);
  const fix = left.length === 1 ? 'Add its cost by hand.' : 'Add their costs by hand.';
  return [done, ...why, fix].filter(Boolean).join(' ');
}

// ---- Allocation against targets --------------------------------------------

// How far a kind sits outside the band, as text: one decimal ("5.5"), the
// page's drift format; two when one decimal would land on the band's edge
// ("5.04" on ±5, which would otherwise read as inside); null when even two
// would (5.001), for the caller's "just over". Without a band, one decimal.
export function outsidePts(driftPts: number, band?: number): string | null {
  const abs = Math.abs(Number.isFinite(driftPts) ? driftPts : 0);
  const one = abs.toFixed(1);
  if (band == null || Number(one) > band) return one;
  const two = abs.toFixed(2);
  return Number(two) > band ? two : null;
}

// The pill beside each bar: "+15.0 pts" / "−7.2 pts" when outside the band,
// "in band" otherwise; a drift too small to show past the edge reads "just
// over ±5".
export function driftPill(r: Pick<RebalanceRow, 'driftPts' | 'inBand'>, band: number): { text: string; out: boolean } {
  if (r.inBand) return { text: 'in band', out: false };
  const d = Number.isFinite(r.driftPts) ? r.driftPts : 0;
  const n = outsidePts(d, band);
  if (n == null) return { text: `just over ±${band}`, out: true };
  return { text: `${d > 0 ? '+' : '−'}${n} pts`, out: true };
}

export interface OffTarget {
  out: number;                // kinds outside the band
  total: number;              // kinds compared
  worst: { key: string; driftPts: number } | null; // furthest outside, if any
}

// The "Off target" headline: how many kinds sit outside the band and which is
// furthest out. null when there is nothing to compare (no targets, or nothing
// invested in the targeted kinds).
export function offTarget(result: RebalanceResult | null): OffTarget | null {
  if (!result || !result.comparable) return null;
  const outRows = result.rows.filter(r => !r.inBand);
  const worst = outRows.reduce<RebalanceRow | null>((w, r) => (!w || Math.abs(r.driftPts) > Math.abs(w.driftPts) ? r : w), null);
  return { out: outRows.length, total: result.rows.length, worst: worst ? { key: worst.key, driftPts: worst.driftPts } : null };
}

// "15.2 pts over" / "5.5 pts under" for the worst kind on the headline tile,
// the same figure as its pill. With the band given, a kind outside it never
// rounds onto the edge: 5.5 on ±5 is "5.5 pts under", not "5 pts" (which read
// as in band), 5.04 is "5.04 pts", and 5.001 is "just over ±5 pts".
export function driftWords(driftPts: number, band?: number): string {
  const d = Number.isFinite(driftPts) ? driftPts : 0;
  const dir = d > 0 ? 'over' : 'under';
  const n = outsidePts(d, band);
  if (n == null) return `just over ±${band} pts ${dir}`;
  return Number(n) === 0 ? 'just off target' : `${n} pts ${dir}`;
}

// Round an "about" amount so the sentence doesn't pretend to the dollar:
// nearest $100 from $1,000 up, nearest $10 below that.
export function roundAbout(n: number): number {
  const a = Math.abs(n);
  const step = a >= 1000 ? 100 : 10;
  return Math.round(a / step) * step;
}

// One line under the allocation bars saying what would bring the mix back to
// its targets, from the rebalance worksheet's own per-kind amounts (so the two
// always agree). Only kinds outside the band are named; whatever is left over
// goes to (or comes from) the kinds already in band. `money` is the page's
// formatter, so privacy masking applies; `labelOf` turns a class key into its
// display name ("U.S. stocks").
export function movesText(
  result: RebalanceResult,
  money: (n: number) => string,
  labelOf: (key: string) => string,
  band: number,
): string {
  if (!result.comparable) return 'Nothing is invested in these kinds yet, so there is nothing to compare.';
  const outRows = result.rows.filter(r => !r.inBand && r.delta !== 0);
  if (!outRows.length) {
    return `Every kind sits within ±${band} ${band === 1 ? 'point' : 'points'} of its target.`;
  }
  const list = (keys: string[]) => {
    const names = keys.map(k => labelOf(k));
    return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  };
  const trims = outRows.filter(r => r.delta < 0);
  const adds = outRows.filter(r => r.delta > 0);
  const out = trims.reduce((s, r) => s - r.delta, 0);
  const inn = adds.reduce((s, r) => s + r.delta, 0);
  const amt = (n: number) => money(roundAbout(n));
  if (trims.length && adds.length) {
    return out >= inn
      ? `To get back on target: move about ${amt(out)} out of ${list(trims.map(r => r.key))}, with ${amt(inn)} of it into ${list(adds.map(r => r.key))}.`
      : `To get back on target: move about ${amt(inn)} into ${list(adds.map(r => r.key))}, with ${amt(out)} of it from ${list(trims.map(r => r.key))}.`;
  }
  if (trims.length) return `To get back on target: move about ${amt(out)} out of ${list(trims.map(r => r.key))} into the other kinds.`;
  return `To get back on target: move about ${amt(inn)} into ${list(adds.map(r => r.key))} from the other kinds.`;
}

// ---- What you own ------------------------------------------------------------

// Pseudo-rows in the server's look-through lists: they hold real money but
// aren't members of the list they sit in (a bond fund isn't a stock or a
// country). The page lists them in a footnote instead of among the bars.
export const isPseudoStock = (symbol: string) => symbol.startsWith('— ');
// Sector buckets for the parts of a fund that aren't company shares.
export const NON_SECTOR = new Set(['Bonds', 'Cash / Other', 'Commodities / Alternatives', 'Crypto']);
export const isRealSector = (name: string) => !NON_SECTOR.has(name);

// A stock row the server merged by company carries its other tickers (GOOG
// under GOOGL). aliasCue is the short muted text the row shows after the name,
// sized never to need truncating: the first alias, then a count of the rest
// ("GOOG", "CIBEST +1"). aliasWords is the full list said in words, for the
// tooltip and screen readers ("also GOOG", "also CIBEST and PFCIBEST").
export const aliasCue = (aliases: string[]) => aliases.length > 1 ? `${aliases[0]} +${aliases.length - 1}` : aliases[0] ?? '';
export const aliasWords = (aliases: string[]) => aliases.length
  ? `also ${aliases.length > 1 ? `${aliases.slice(0, -1).join(', ')} and ${aliases[aliases.length - 1]}` : aliases[0]}`
  : '';

export interface Concentration {
  pct: number;                // share of invested money (0..1)
  symbols: string[];          // the top stocks, largest first
  viaFunds: number;           // share of their value that comes through funds (0..1)
}

// How the server's stock look-through (server/src/services/allocation.ts,
// addStock) labels a source that ISN'T a fund: a share or coin you hold
// yourself is "Direct holding" / "Crypto holding"; every other source is the
// fund it came through, labelled with that fund's ticker (or name).
export const DIRECT_SOURCE_LABELS = new Set(['Direct holding', 'Crypto holding']);
export const isDirectSource = (label: string) => DIRECT_SOURCE_LABELS.has(label);

// "Your top 3 stocks are 29.7% of everything invested": the largest real stocks
// (pseudo-rows left out) by value, and how much of that came in through funds
// (everything not labelled as a direct holding).
export function topConcentration(
  stocks: { symbol: string; value: number; pct: number; sources: { label: string; value: number }[] }[],
  n = 3,
): Concentration | null {
  const top = stocks.filter(s => !isPseudoStock(s.symbol) && s.value > 0).sort((a, b) => b.value - a.value).slice(0, n);
  if (top.length < Math.min(n, 2)) return null;
  const value = top.reduce((s, x) => s + x.value, 0);
  const direct = top.reduce((s, x) => s + x.sources.filter(src => isDirectSource(src.label)).reduce((t, src) => t + src.value, 0), 0);
  return {
    pct: top.reduce((s, x) => s + x.pct, 0),
    symbols: top.map(x => x.symbol),
    viaFunds: value > 0 ? Math.max(0, Math.min(1, 1 - direct / value)) : 0,
  };
}

// ---- Shares of a whole, as text ----------------------------------------------

// Shares of one whole (fractions, 0..1) as text that adds up as it should:
// whole percents by the largest-remainder method ("60%", "40%"); when any share
// is under 1%, every share takes one decimal instead, so a 99.9% / 0.1% split
// reads that way and never "100%" beside "0.1%". A share too small even for
// that reads "<0.1%" (or "<1%"). Used by Bond quality's "Held in" and grades
// and Fund fees' list, whose shares are each of their own total.
export function sharesText(shares: number[]): string[] {
  const pos = shares.map(s => (Number.isFinite(s) && s > 0 ? s : 0));
  const fine = pos.some(s => s > 0 && s < 0.01);
  const scale = fine ? 10 : 1;
  const raw = pos.map(s => s * 100 * scale);
  const rounded = roundToSum(raw, Math.round(raw.reduce((t, v) => t + v, 0)));
  return rounded.map((v, i) => (pos[i] > 0 && v === 0
    ? (fine ? '<0.1%' : '<1%')
    : `${(v / scale).toFixed(fine ? 1 : 0)}%`));
}

// ---- Positions table sort -----------------------------------------------------

export type PositionSortKey = 'name' | 'class' | 'value' | 'cost' | 'gain' | 'fee' | 'feeCost';
export interface PositionSort { key: PositionSortKey; dir: 'asc' | 'desc' }

// What each sortable column reads. Fee figures come from the fee check-up
// (looked up by the position's id); a missing figure is null and always sorts
// last, whichever way the column runs.
export function sortValue(
  h: Pick<PositionLike, 'symbol' | 'name' | 'value' | 'assetClass' | 'costBasis' | 'costBasisCoveredValue'>,
  key: PositionSortKey,
  fee?: { expenseRatio: number | null; annualCost: number | null } | null,
): number | string | null {
  switch (key) {
    case 'name': return (h.symbol || h.name).toLowerCase();
    // By the name on screen ("U.S. stocks"), not the stored key.
    case 'class': return assetClassLabel(h.assetClass).toLowerCase();
    case 'value': return h.value;
    case 'cost': return h.costBasis;
    case 'gain': return h.costBasis != null ? h.costBasisCoveredValue - h.costBasis : null;
    case 'fee': return fee?.expenseRatio ?? null;
    case 'feeCost': return fee?.annualCost ?? null;
  }
}

export function sortPositions<T extends Pick<PositionLike, 'symbol' | 'name' | 'value' | 'assetClass' | 'costBasis' | 'costBasisCoveredValue'>>(
  rows: T[],
  sort: PositionSort,
  feeOf: (h: T) => { expenseRatio: number | null; annualCost: number | null } | null | undefined = () => null,
): T[] {
  const mul = sort.dir === 'asc' ? 1 : -1;
  return rows
    .map((h, i) => ({ h, i, v: sortValue(h, sort.key, feeOf(h)) }))
    .sort((a, b) => {
      if (a.v == null || b.v == null) return a.v == null && b.v == null ? a.i - b.i : a.v == null ? 1 : -1;
      const c = typeof a.v === 'string' || typeof b.v === 'string'
        ? String(a.v).localeCompare(String(b.v))
        : (a.v as number) - (b.v as number);
      // Ties keep the server's order (largest first), so the sort is stable.
      return c !== 0 ? c * mul : a.i - b.i;
    })
    .map(x => x.h);
}

// Text columns start A→Z; number columns start largest first.
export const defaultSortDir = (key: PositionSortKey): 'asc' | 'desc' => (key === 'name' || key === 'class' ? 'asc' : 'desc');

// ---- Saved card layout ----------------------------------------------------------

// Which half-width card sits beside which, row by row, by the same walk as
// cardsFillingRow below: a half card starts a row and the next half card (if
// no full one comes first) shares it. Both directions are in the map.
export function rowPartners(keys: string[], isFull: (k: string) => boolean): Map<string, string> {
  const out = new Map<string, string>();
  let waiting: string | null = null;
  for (const k of keys) {
    if (isFull(k)) { waiting = null; continue; }
    if (waiting) { out.set(waiting, k); out.set(k, waiting); waiting = null; } else waiting = k;
  }
  return out;
}

export type CardWidth = 'half' | 'full';
// Default order. "Fund fees" sits beside "Where your investments sit" (both
// half width); a saved order from before it existed gets it there too.
export const INV_CARDS = ['assets', 'exposure', 'positions', 'location', 'fees', 'bonds'] as const;
export const INV_DEFAULT_WIDTHS: Record<string, CardWidth> = { positions: 'full' };
// Cards the earlier page had, folded into one card here: the three exposure
// cards became the tabbed "What you own" card.
const RENAMED: Record<string, string> = { country: 'exposure', sector: 'exposure', stock: 'exposure' };

// Clean a saved card order (mon.allocOrder) for the cards that exist now. A
// layout saved by the earlier page names the old cards: those are renamed (the
// first of the three exposure cards takes their place), anything unknown or
// repeated is dropped, and a card the saved order lacks goes back where the
// default order has it (after the card it follows there), so no card is lost.
export function migrateOrder(saved: unknown): string[] {
  const known = new Set<string>(INV_CARDS);
  const out: string[] = [];
  for (const raw of Array.isArray(saved) ? saved : []) {
    if (typeof raw !== 'string') continue;
    const k = RENAMED[raw] ?? raw;
    if (known.has(k) && !out.includes(k)) out.push(k);
  }
  INV_CARDS.forEach((k, i) => {
    if (out.includes(k)) return;
    // Insert after the nearest earlier default card already placed; else first.
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const p = out.indexOf(INV_CARDS[j]);
      if (p >= 0) { at = p + 1; break; }
    }
    out.splice(at, 0, k);
  });
  return out;
}

// Clean saved card widths (mon.allocWidths): only known cards, only 'half' or
// 'full'. Old card names are dropped, so the merged card starts at its default.
export function migrateWidths(saved: unknown): Record<string, CardWidth> {
  const out: Record<string, CardWidth> = {};
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
      if ((INV_CARDS as readonly string[]).includes(k) && (v === 'half' || v === 'full')) out[k] = v;
    }
  }
  return out;
}

export const cardWidth = (widths: Record<string, CardWidth>, key: string): CardWidth =>
  widths[key] ?? INV_DEFAULT_WIDTHS[key] ?? 'half';

// A half-width card with nothing beside it (the next card is full width, or
// it's the last one) fills its row instead of leaving a blank half. Display
// only: the saved width is unchanged.
export function cardsFillingRow(keys: string[], isFull: (k: string) => boolean): Set<string> {
  const fills = new Set<string>();
  let waiting: string | null = null; // a half card that started a row
  for (const k of keys) {
    if (isFull(k)) { if (waiting) fills.add(waiting); waiting = null; }
    else waiting = waiting ? null : k;
  }
  if (waiting) fills.add(waiting);
  return fills;
}

// ---- Jump row --------------------------------------------------------------

// Each card's anchor and its jump-row label: the card's title or an obvious
// short form of it. `inv-fees` belongs to the "Fund fees" card: it was once
// the fee check-up's, then lent to "Where your investments sit" while the fees
// lived only in Positions, so an old bookmark to it still lands on the fees.
export const INV_ANCHORS: Record<string, { id: string; label: string }> = {
  assets: { id: 'inv-allocation', label: 'Allocation' },
  exposure: { id: 'inv-exposure', label: 'What you own' },
  positions: { id: 'inv-positions', label: 'Positions' },
  location: { id: 'inv-location', label: 'Where investments sit' },
  fees: { id: 'inv-fees', label: 'Fund fees' },
  bonds: { id: 'inv-bonds', label: 'Bond quality' },
};

// Where the "Fund fees" headline tile leads: the card when it's on the page,
// else Positions (each holding's fee is in its Fee column).
export function feesJumpTarget(keys: string[]): string {
  return keys.includes('fees') ? INV_ANCHORS.fees.id : INV_ANCHORS.positions.id;
}

// The jump row for the cards on screen, in their on-screen order (so a
// rearranged page reads top to bottom), after the fixed Overview link.
export function jumpLinks(keys: string[]): { id: string; label: string }[] {
  return [{ id: 'inv-overview', label: 'Overview' }, ...keys.flatMap(k => (INV_ANCHORS[k] ? [INV_ANCHORS[k]] : []))];
}

// ---- "Where your investments sit": fitting the table to its card -----------

// The asset-location table has a column per account tax type plus Total, and
// at half width seven-figure balances don't fit. Rather than scroll, it steps
// down until it fits: 'full' figures; then 'compact' figures ($1.7M) with
// tighter padding; then 'tight', which also lets the headers and row labels
// wrap (a narrow desktop window). Only when even that is too wide (a phone)
// does it scroll sideways, at compact figures with nothing wrapped. The component measures each layout's width with
// the browser's own font metrics; this is the arithmetic.
export type LocationLayout = 'full' | 'compact' | 'tight';
export interface MeasuredColumn { header: number; cells: number[] }

// A table's width: each column as wide as its widest cell or header, plus its
// left padding (the first column has none).
export function measuredTableWidth(columns: MeasuredColumn[], pad: number): number {
  return columns.reduce((sum, c, i) => sum + Math.max(c.header, ...c.cells, 0) + (i ? pad : 0), 0);
}

// `available` is the card's inner width; null before it has been measured,
// when the full figures show in a scroll area as they always have.
export function locationFit(available: number | null, widths: Record<LocationLayout, number>): { layout: LocationLayout; scroll: boolean } {
  if (available == null) return { layout: 'full', scroll: true };
  if (available >= widths.full) return { layout: 'full', scroll: false };
  if (available >= widths.compact) return { layout: 'compact', scroll: false };
  if (available >= widths.tight) return { layout: 'tight', scroll: false };
  // Nothing fits (a phone): scroll the compact table, labels kept whole.
  return { layout: 'compact', scroll: true };
}
