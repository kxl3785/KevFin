import { getDb } from '../db/schema.js';
import { fetchHoldings } from './simplefin.js';
import { effectiveChain, fetchDailyCloses, closeAsOf } from './prices.js';
import { fetchSecurityMeta, type SecurityMeta, type FundComposition } from './yahooMeta.js';
import { fetchDeepConstituents, mergeConstituents, type Constituent } from './fundHoldings.js';
import { lump } from './edgarHoldings.js';
import { fetchListedLookThroughs, listedCompanyKey, openListedCompanies, type ListedLookThrough } from './listedHoldings.js';
import { fetchSecCompanyProfile } from './secCompany.js';
import { getHoldingProfiles, type MixPart } from './holdingProfiles.js';
import { countryCode, canonicalCountryName } from './country.js';
import { resolveCompanies, type Sighting } from '../util/companyIdentity.js';
import { getLookThroughIssue, type LookThroughIssue } from './edgarHoldings.js';

export interface Contributor { label: string; value: number }
// code: ISO 3166-1 alpha-2, set on byCountry slices that are real countries (the
// map matches geometry by it); absent for pseudo-buckets like 'Crypto'.
export interface Slice { name: string; value: number; pct: number; contributors: Contributor[]; code?: string }
// costBasis is per-account on AccountHolding so a position can be expanded to
// show which accounts contributed (and which are missing a basis).
export interface AccountHolding { name: string; value: number; costBasis?: number | null }
// note: plain words on how the row was derived — set on what stays of a listed
// company whose own stock portfolio was opened (Berkshire), saying how much.
// aliases: the company's other tickers folded into this row ("2330" for TSM,
// GOOG for GOOGL), heaviest first; absent when there are none. Two rows can
// share a symbol when it's two companies' exchange codes (BN: Brookfield and
// Danone), so the symbol alone doesn't identify a row.
export interface StockExposure { symbol: string; name: string; value: number; pct: number; sources: Contributor[]; accounts: AccountHolding[]; note?: string; aliases?: string[] }
// Cost-basis fields:
//  - costBasis: the resolved basis (null when none available). May be PARTIAL.
//  - costBasisCoveredValue: market value of the portion the basis covers, so the
//    client can compute an honest gain on just that portion.
//  - costBasisComplete: false when the basis covers only some lots.
//  - costBasisSource: where the basis came from, in descending accuracy —
//    'manual' (user-entered) > 'imported' (1099-B/statement) > 'reported'
//    (feed cost_basis or purchase_price×shares) > 'estimated' (shares × price on
//    the acquisition date). null when no basis is available.
export type CostBasisSource = 'manual' | 'imported' | 'reported' | 'estimated';
// How well KevFin can see inside a holding, best first:
//  - 'full': every holding (fund company list, N-PORT filing, or a direct stock)
//  - 'top': only the fund's top holdings, plus its stock/bond/cash split if known
//  - 'split': only the stock/bond/cash split (no holdings at all)
//  - 'name': classified from its name alone (or nothing at all)
// The client offers "describe what this tracks" for the last two.
export type LookThroughQuality = 'full' | 'top' | 'split' | 'name';
export interface HoldingRow {
  symbol: string; name: string; value: number;
  costBasis: number | null; costBasisCoveredValue: number; costBasisComplete: boolean; costBasisSource: CostBasisSource | null;
  pct: number; assetClass: string; overridden: boolean; accounts: AccountHolding[];
  // The user's own description of what the holding tracks (holdingProfiles.ts),
  // and how much KevFin could see inside it. Absent for homes / manual assets.
  // profileId is the key the description is saved under (the feed's own
  // ticker or name — not a stand-in ticker the row may be shown under).
  profileId?: string; profile?: MixPart[] | null; lookThrough?: LookThroughQuality;
}
// Credit quality of the bonds inside the user's funds, weighted by how many
// bond dollars each fund holds. `coverage`: share of bond dollars Yahoo rated.
export interface BondSummary {
  value: number; coverage: number; byRating: BondRating[]; govShare: number | null; avgDuration: number | null; avgMaturity: number | null;
  // Where those bond dollars sit: each position that holds bonds, largest
  // first, with its bond dollars split across the accounts holding it.
  // Optional: results stored before this field existed lack it.
  heldIn?: BondHolding[];
}
// `unrated`: set on a "Held in" row whose fund publishes no credit breakdown,
// so it's in no grade (the bar is scaled up over it; see bondRatings).
export interface BondHolding { symbol: string; name: string; value: number; accounts: { name: string; value: number }[]; unrated?: true }
// One credit grade. `contributors`: the funds whose bonds make it up, largest
// first, each with its dollars at this grade split over its accounts; they add
// up to `value`. Results stored before this existed carry `contributors: []`.
export interface BondRating { name: string; value: number; pct: number; contributors: BondHolding[] }
// A position's bond part as the rating step sees it: its bond dollars, the
// whole position's value and accounts (for the split), and its fund's share of
// bonds at each grade (null or empty when the fund publishes none).
export interface RatedBondFund {
  symbol: string; name: string; bondValue: number; positionValue: number;
  accounts: Map<string, { value: number }>; ratings: Record<string, number> | null;
}

// One position's bond dollars, spread over the accounts that hold it in
// proportion to each account's share of the position (as addStock does for
// stocks). Pure so the bond card's "Held in" list can be unit-tested.
export function bondHolding(symbol: string, name: string, bondValue: number, positionValue: number, accounts: Map<string, { value: number }>): BondHolding {
  const split = positionValue > 0
    ? [...accounts.entries()].map(([a, v]) => ({ name: a, value: bondValue * (v.value / positionValue) })).filter(a => a.value > 0)
    : [];
  return { symbol, name, value: bondValue, accounts: split.sort((x, y) => y.value - x.value) };
}
export function sortBondHoldings(list: BondHolding[]): BondHolding[] {
  return [...list].sort((a, b) => b.value - a.value);
}

const RATING_ORDER = ['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'Below B', 'Not rated'];

// The bond card's grades, each with the funds behind it. Only funds that
// publish a breakdown are rated; the rest are in no grade, and the grades are
// scaled up from the rated bond dollars R to all bond dollars T (they're
// assumed to look like the rated part), so the bar still covers every bond
// dollar:
//   grade g = Σ over rated funds f of  bondValue_f × w_fg × T / R
// where w_fg is fund f's share of its bonds at grade g. Each fund's term is
// its contribution, under the same scale, so a grade's contributors add up to
// it; and since a fund's shares add up to 1, the grades add up to T. With
// every fund rated (T = R) a contribution is exactly the fund's bond dollars
// at that grade. `pct` is the grade's share of all bonds (the same as its
// share of the rated ones). "Not rated" is the share a fund itself reports as
// unrated, not the funds with no breakdown. Pure, for the unit tests.
export function bondRatings(funds: RatedBondFund[], totalBond: number): BondRating[] {
  const rated = funds.map(f => {
    const entries = Object.entries(f.ratings ?? {}).filter(([, w]) => w > 0);
    const sum = entries.reduce((s, [, w]) => s + w, 0);
    return { f, weights: entries.map(([g, w]) => [g, w / sum] as const) };
  }).filter(x => x.weights.length && x.f.bondValue > 0);
  const ratedValue = rated.reduce((s, x) => s + x.f.bondValue, 0);
  if (!(ratedValue > 0) || !(totalBond > 0)) return [];
  const scale = totalBond / ratedValue;
  const grades = new Map<string, BondHolding[]>();
  for (const { f, weights } of rated) {
    for (const [g, w] of weights) {
      const list = grades.get(g) ?? [];
      list.push(bondHolding(f.symbol, f.name, f.bondValue * w * scale, f.positionValue, f.accounts));
      grades.set(g, list);
    }
  }
  return [...grades.entries()]
    .map(([name, list]) => {
      const value = list.reduce((s, h) => s + h.value, 0);
      return { name, value, pct: value / totalBond, contributors: sortBondHoldings(list) };
    })
    .sort((a, b) => RATING_ORDER.indexOf(a.name) - RATING_ORDER.indexOf(b.name));
}
export interface RealEstateLot { id: number; address: string; equity: number; excluded: boolean }
// Bump when what getAllocation returns changes for the same inputs: it is in
// the stored results' fingerprint (investmentResults.ts), so a copy stored by
// an earlier build is recomputed rather than served.
// 2: a described holding's sector follows its description; a fund's published
//    weights that sum past 100% are scaled to its value.
// 3: share classes of one company listed abroad are one stock row
//    (companyIdentity.ts R4: INVE-A / INVE-B, MAERSK-A / MAERSK-B); an
//    estimate lists the positions it could not estimate (estimateMisses);
//    a fund's sector weights place every dollar once (sectorShares); a bond
//    fund held directly follows its published split (bondFundSplit), and a
//    split read from a holdings list spreads the list's gap in proportion.
export const ALLOCATION_FORMAT = 3;
export interface Allocation {
  total: number;
  holdings: HoldingRow[];
  bySector: Slice[];
  byStock: StockExposure[];
  byCountry: Slice[];
  byAssetClass: Slice[];
  assetClasses: string[]; // the buckets a holding can be assigned to (for the picker)
  realEstate: RealEstateLot[]; // homes (equity), for the include/exclude control
  // Set when some fund lacks full holdings AND we know why (no SEC contact
  // email configured, or SEC is refusing us) — the client offers a fix inline.
  lookThrough?: LookThroughIssue;
  bonds?: BondSummary; // only when the portfolio holds bond funds
  // Only when an estimate was asked for: the positions with no cost at all that
  // still have none, and why, so the page can say so instead of nothing.
  estimateMisses?: EstimateMiss[];
}

// Why a position with no cost could not have one estimated:
//  no-lots   some lot in the feed lacks a share count or a purchase date
//  no-price  no price history covers a purchase date
//  crypto    crypto is never estimated
export type EstimateMissReason = 'no-lots' | 'no-price' | 'crypto';
export interface EstimateMiss { id: string; label: string; reason: EstimateMissReason }

// Whether a position can be estimated, and if not, why. `null` when it needs no
// estimate (it has a basis from the feed, the user or an import). Pure so the
// rule can be unit-tested.
export function estimateEligibility(r: {
  isCrypto: boolean; lotsWithBasis: number; lotsTotal: number; estLots: unknown[]; hasOverride: boolean;
}): 'candidate' | 'no-lots' | 'crypto' | null {
  if (r.lotsWithBasis > 0 || r.hasOverride) return null;
  if (r.isCrypto) return 'crypto';
  return r.estLots.length > 0 && r.estLots.length === r.lotsTotal ? 'candidate' : 'no-lots';
}

// Combine "did any fund lack deep holdings" with the EDGAR module's own view of
// what's wrong. Pure so it can be unit-tested without a database.
export function lookThroughNotice(anyFundMissingDeep: boolean, issue: LookThroughIssue | null): LookThroughIssue | undefined {
  return anyFundMissingDeep && issue ? issue : undefined;
}

// The broad (Schwab-style) buckets used by the asset-allocation view and offered
// in the manual-classification picker.
export const ASSET_CLASSES = [
  'Domestic Stock', 'Foreign Stock', 'Bonds', 'Short Term', 'Real Estate',
  'Private Equity', 'Alternatives', 'Commodities', 'Crypto', 'Options', 'Uncategorized',
] as const;

// Stable id for a holding's override row: the display symbol, or the name when
// the holding carries no ticker. Must match what the client sends.
export function holdingId(symbol: string, name: string): string {
  return symbol && symbol.trim() ? symbol.trim() : name.trim();
}

// Refinements that the broad bond/commodity check doesn't catch: option
// contracts (e.g. "SPXW260821P160") and real-estate / REIT funds.
function extraClass(symbol: string, name: string): 'Options' | 'Real Estate' | null {
  const s = `${symbol} ${name}`.toLowerCase();
  if (/\d{6}[cp]\d|\bcall\b|\bput\b|\boption(s)?\b/.test(s)) return 'Options';
  if (/\breit(s)?\b|real estate|\bvnq\b|\bvnqi\b|\bschh\b|\biyr\b|\bxlre\b|\brwr\b|\bicf\b/.test(s)) return 'Real Estate';
  return null;
}

// Default broad asset class for a manually-tracked asset, inferred from its name
// (the user can still override it via the same classify picker as holdings).
function classifyManual(name: string): string {
  const extra = extraClass('', name);       // Real Estate / Options
  if (extra) return extra;
  if (isCryptoAsset('', name, false)) return 'Crypto';
  const ne = broadNonEquity('', name);      // Bonds / Short Term / Commodities
  if (ne) return ne;
  if (/private equity|\bpe\b|venture|\bvc\b|pre.?ipo|\bspv\b|\blp\b|partnership|angel|startup|equity stake/i.test(name)) return 'Private Equity';
  return 'Alternatives';
}

// Detect crypto assets by account context or symbol/name.
function isCryptoAsset(symbol: string, name: string, accountIsCrypto: boolean): boolean {
  if (accountIsCrypto) return true;
  const s = `${symbol} ${name}`.toLowerCase();
  return /\bbtc\b|bitcoin|\beth\b|ethereum|\bdoge\b|dogecoin|\bsol\b|solana|\bada\b|cardano|\bxrp\b|\bltc\b|litecoin|\bavax\b|\bmatic\b|\blink\b|\bdot\b|\bshib\b|\bbch\b|\busdc\b|\busdt\b|crypto|grayscale|\bgdlc\b|\bgbtc\b|digital large/.test(s);
}

// Bucket holdings that carry no equity sector data (gold, bonds, cash).
export function fallbackSector(symbol: string, name: string, isCrypto: boolean): string {
  if (isCrypto) return 'Crypto';
  const s = `${symbol} ${name}`.toLowerCase();
  // gold/silver/oil/treasury need word boundaries so issuer names ("Goldman
  // Sachs", "Treasury Wine Estates") aren't mistaken for commodity/bond funds.
  if (/\bgold\b|\bsilver\b|commodit|\bmetal|\bgld\b|\biau\b|\bslv\b|\bsgol\b|\bgldm\b|\bpdbc\b|\bdbc\b|\boil\b|natural gas/.test(s))
    return 'Commodities / Alternatives';
  if (/bond|\btreasury\b|aggregate|\bagg\b|\bbnd\b|fixed income|\btips\b|municipal|\bgovt\b|\bbndx\b|money market|\bspaxx\b|cash reserves/.test(s))
    return 'Bonds';
  return 'Cash / Other';
}

// Broad non-equity asset class from a fund's symbol/name, for the Schwab-style
// allocation buckets. Returns null for anything that looks like equity.
export function broadNonEquity(symbol: string, name: string): 'Bonds' | 'Short Term' | 'Commodities' | null {
  const s = `${symbol} ${name}`.toLowerCase();
  if (/money market|cash reserves|\bspaxx\b|\bfdrxx\b|\bvmfxx\b|\bswvxx\b|\bfzfxx\b|\bfcash\b|t.?bill|treasury bill|ultra.?short/.test(s)) return 'Short Term';
  if (/\bbonds?\b|\btreasury\b|aggregate|\bagg\b|\bbnd\b|\bbndx\b|fixed income|\btips\b|municipal|\bgovt\b|\bvgsh\b|\bvcsh\b|\bvcit\b|\bvgit\b|\blqd\b|\bhyg\b|\bjnk\b/.test(s)) return 'Bonds';
  if (/\bgold\b|\bsilver\b|commodit|\bmetal\b|\bgld\b|\biau\b|\bslv\b|\bsgol\b|\bgldm\b|\bpdbc\b|\bdbc\b|crude|\boil\b|natural gas/.test(s)) return 'Commodities';
  return null;
}

// Accumulate value into a nested name -> (label -> value) map.
function add(map: Map<string, Map<string, number>>, name: string, label: string, value: number) {
  const inner = map.get(name) ?? new Map<string, number>();
  inner.set(label, (inner.get(label) ?? 0) + value);
  map.set(name, inner);
}

// Name heuristics for funds with no constituent-level country data.
export function looksInternational(symbol: string, name: string): boolean {
  return /\b(international|intl|ex.?us|world|global|emerging|developed|eafe|pacific|europe|asia|foreign)\b/i.test(`${symbol} ${name}`);
}
// Domestic only when the name gives no sign of a foreign or mixed mandate
// (target-date / allocation funds blend US and foreign, so stay unattributed).
export function looksDomesticEquityFund(symbol: string, name: string): boolean {
  return !looksInternational(symbol, name) && !/\b(target|retirement|allocation|balanced|lifestrategy|lifecycle|20[2-6]\d)\b/i.test(name);
}

// Asset class for a fund's non-stock rows.
const KIND_CLASS: Record<NonNullable<Constituent['kind']>, string> = { bond: 'Bonds', cash: 'Short Term', other: 'Alternatives' };

// A fund's stock / bond / cash / other split: from a full holdings list's
// non-stock rows when it has any, else from Yahoo's split, else unknown (null).
// A list that covers less than all of the fund (BND's adds to 99.9%) has the
// gap spread in proportion, as the asset-class and region views spread it;
// counting the gap as stock put $18 of a bond fund in no bond figure, so Bond
// quality and the sectors disagreed with the asset classes.
export function nonStockSplit(deepHoldings: Constituent[] | null, comp: FundComposition | null): FundComposition | null {
  if (deepHoldings?.some(h => h.kind)) {
    const covered = deepHoldings.reduce((s, h) => s + h.percent, 0);
    const scale = covered > 0 && covered < 1 ? 1 / covered : 1;
    const sum = (k: string) => deepHoldings.filter(h => h.kind === k).reduce((s, h) => s + h.percent, 0) * scale;
    const bond = sum('bond'), cash = sum('cash'), other = sum('other');
    return { stock: Math.max(0, 1 - bond - cash - other), bond, cash, other };
  }
  return comp;
}

// A fund's published holdings as shares of the fund that add to at most 100%.
// Filings round, and count a few positions twice (a security and its
// collateral), so the weights can sum past 1: QQQ's sum to 1.0028, which
// counted an $8,000 position as $8,022 of stocks. Over 1, every weight is
// scaled down alike, so the fund's opened holdings add to exactly its value in
// every view (stocks, regions, asset classes, its bond / cash split). Under 1
// the list is left as published: the stocks view keeps the gap as "beyond
// published holdings", and the other views spread it in proportion. Pure.
export function capAtWhole(list: Constituent[]): Constituent[] {
  const sum = list.reduce((s, h) => s + h.percent, 0);
  return sum > 1 ? list.map(h => ({ ...h, percent: h.percent / sum })) : list;
}

// A fund's sector weights (Yahoo's, for its stock part) as shares that place
// every dollar once. They are rounded, so they rarely sum to exactly 1: VTI's,
// VXUS's and DFEMX's left about $3 of the demo's stocks in no sector. Over 1,
// every weight is scaled down alike (as capAtWhole does for holdings); under
// 1, the gap is returned as `rest`, which the caller puts in the fund's "Cash /
// Other" bucket so the sectors add to the fund's value. Pure.
export function sectorShares(weights: Record<string, number>): { weights: [string, number][]; rest: number } {
  const list = Object.entries(weights).filter(([, w]) => Number.isFinite(w) && w > 0);
  const sum = list.reduce((s, [, w]) => s + w, 0);
  if (sum > 1) return { weights: list.map(([k, w]) => [k, w / sum]), rest: 0 };
  return { weights: list, rest: 1 - sum };
}

function addNonStock(map: Map<string, Map<string, number>>, split: FundComposition, label: string, value: number, names: { bond: string; cash: string; other: string }) {
  if (split.bond > 0) add(map, names.bond, label, value * split.bond);
  if (split.cash > 0) add(map, names.cash, label, value * split.cash);
  if (split.other > 0) add(map, names.other, label, value * split.other);
}

/**
 * A user-described mix ("VTI 60, BND 40") as one synthetic fund: its holdings,
 * sector weights, stock/bond/cash split and bond quality are its parts'
 * (already fetched into `metas` / `deep`) weighted by the mix. Pure.
 */
export function composeMix(mix: MixPart[], metas: Map<string, SecurityMeta>, deep: Map<string, Constituent[] | null>): { meta: SecurityMeta; holdings: Constituent[] | null } {
  const list: Constituent[] = [];
  const sectorAbs = new Map<string, number>();
  const comp: FundComposition = { stock: 0, bond: 0, cash: 0, other: 0 };
  const ratings = new Map<string, number>();
  let ratedBond = 0, gov = 0, govBase = 0, dur = 0, durBase = 0;
  for (const { ticker, weight: w } of mix) {
    const m = metas.get(ticker);
    const d = deep.get(ticker) ?? null;
    if (m?.quoteType === 'EQUITY') {
      list.push({ symbol: ticker, name: ticker, percent: w, country: m.country ?? undefined });
      if (m.sector) sectorAbs.set(m.sector, (sectorAbs.get(m.sector) ?? 0) + w);
      comp.stock += w;
      continue;
    }
    const split = nonStockSplit(d, m?.composition ?? null) ?? { stock: 1, bond: 0, cash: 0, other: 0 };
    comp.stock += w * split.stock; comp.bond += w * split.bond; comp.cash += w * split.cash; comp.other += w * split.other;
    for (const [sec, sw] of Object.entries(m?.sectorWeightings ?? {})) sectorAbs.set(sec, (sectorAbs.get(sec) ?? 0) + w * split.stock * sw);
    if (d?.length) list.push(...d.map(c => ({ ...c, percent: c.percent * w })));
    else {
      list.push({ symbol: ticker, name: ticker, percent: w * split.stock, fund: true });
      if (split.bond > 0) list.push(lump('bond', w * split.bond));
      if (split.cash > 0) list.push(lump('cash', w * split.cash));
      if (split.other > 0) list.push(lump('other', w * split.other));
    }
    const b = m?.bonds;
    if (b && split.bond > 0) {
      const bw = w * split.bond;
      if (Object.keys(b.ratings).length) { ratedBond += bw; for (const [k, v] of Object.entries(b.ratings)) ratings.set(k, (ratings.get(k) ?? 0) + bw * v); }
      if (b.govShare != null) { gov += bw * b.govShare; govBase += bw; }
      if (b.duration != null) { dur += bw * b.duration; durBase += bw; }
    }
  }
  const sectorWeightings = comp.stock > 0 && sectorAbs.size
    ? Object.fromEntries([...sectorAbs].map(([k, v]) => [k, v / comp.stock])) : null;
  const meta: SecurityMeta = {
    quoteType: 'MUTUALFUND', sector: null, country: null, sectorWeightings, holdings: null, family: null,
    composition: comp,
    bonds: comp.bond > 0 && (ratedBond > 0 || durBase > 0) ? {
      ratings: Object.fromEntries([...ratings].map(([k, v]) => [k, v / (ratedBond || 1)])),
      govShare: govBase ? gov / govBase : null, duration: durBase ? dur / durBase : null, maturity: null,
    } : null,
  };
  return { meta, holdings: list.length ? mergeConstituents(list) : null };
}

function toSlices(map: Map<string, Map<string, number>>, total: number, withCode = false): Slice[] {
  return [...map.entries()]
    .map(([name, inner]) => {
      const value = [...inner.values()].reduce((a, b) => a + b, 0);
      const contributors = [...inner.entries()]
        .map(([label, v]) => ({ label, value: v }))
        .sort((a, b) => b.value - a.value);
      const slice: Slice = { name, value, pct: total ? value / total : 0, contributors };
      const code = withCode ? countryCode(name) : null;
      if (code) slice.code = code;
      return slice;
    })
    .sort((a, b) => b.value - a.value);
}

export async function getAllocation(opts: { estimate?: boolean } = {}): Promise<Allocation> {
  const db = getDb();
  const accts = db.prepare('SELECT id, name, category, hidden FROM accounts').all() as {
    id: string; name: string; category: string; hidden: number;
  }[];
  const brokerage = new Map(accts.filter(a => a.category === 'brokerage' && !a.hidden).map(a => [a.id, a.name]));

  const holdingsByAccount = await fetchHoldings();
  // The user's own descriptions of untickered / unknown holdings (a 401(k)
  // trust = "VTI 60, BND 40"), keyed by the holding as the feed reports it:
  // its ticker, or its name when it has none.
  const profiles = getHoldingProfiles();

  type AggAccount = { value: number; costBasis: number | null };
  type EstLot = { shares: number; acquired: string };
  const agg = new Map<string, { profileId: string; displaySymbol: string; metaSymbol: string; name: string; value: number; costBasis: number; coveredValue: number; lotsWithBasis: number; lotsTotal: number; estLots: EstLot[]; isCrypto: boolean; accounts: Map<string, AggAccount> }>();
  for (const [accId, holdings] of holdingsByAccount) {
    if (!brokerage.has(accId)) continue;
    const accountName = brokerage.get(accId) ?? 'Unknown';
    const accountIsCrypto = /crypto/i.test(accountName);
    for (const h of holdings) {
      const profileId = holdingId(h.symbol, h.description);
      const metaSymbol = effectiveChain(h.symbol, h.description)[0] ?? '';
      // An untickered holding is shown under its stand-in ticker (ITDD for a 529
      // portfolio) — unless the user described it, in which case it keeps its
      // own name and isn't merged with a real holding of that ticker.
      const displaySymbol = h.symbol || (profiles.has(profileId) ? '' : metaSymbol) || '';
      const key = displaySymbol || h.description || 'Unknown';
      const isCrypto = isCryptoAsset(h.symbol, h.description, accountIsCrypto);
      const row = agg.get(key) ?? { profileId, displaySymbol, metaSymbol, name: h.description || displaySymbol || key, value: 0, costBasis: 0, coveredValue: 0, lotsWithBasis: 0, lotsTotal: 0, estLots: [], isCrypto, accounts: new Map<string, AggAccount>() };
      row.value += h.marketValue;
      row.lotsTotal++;
      // Sum the basis we DO have (partial is fine); coveredValue tracks the
      // market value of just those lots so gain can be honest on the covered
      // portion rather than charging the whole position against a partial basis.
      if (h.costBasis != null) { row.costBasis += h.costBasis; row.coveredValue += h.marketValue; row.lotsWithBasis++; }
      // Capture share count + acquisition date for a last-resort price estimate.
      if (h.shares != null && h.acquired) row.estLots.push({ shares: h.shares, acquired: h.acquired });
      const acc = row.accounts.get(accountName) ?? { value: 0, costBasis: null };
      acc.value += h.marketValue;
      if (h.costBasis != null) acc.costBasis = (acc.costBasis ?? 0) + h.costBasis;
      row.accounts.set(accountName, acc);
      agg.set(key, row);
    }
  }

  const rows = [...agg.values()];
  const total = rows.reduce((s, r) => s + r.value, 0);

  // Manual asset-class overrides, keyed by holdingId (symbol or name).
  const overrides = new Map(
    (db.prepare('SELECT symbol, asset_class FROM asset_class_overrides').all() as { symbol: string; asset_class: string }[])
      .map(o => [o.symbol, o.asset_class] as const),
  );

  // Manual cost-basis overrides, keyed by the same holdingId.
  const cbOverrides = new Map(
    (db.prepare('SELECT symbol, cost_basis FROM cost_basis_overrides').all() as { symbol: string; cost_basis: number }[])
      .map(o => [o.symbol, o.cost_basis] as const),
  );
  // Cost basis imported from a 1099-B / statement (lower precedence than manual).
  const importedCb = new Map(
    (db.prepare('SELECT symbol, cost_basis FROM imported_cost_basis').all() as { symbol: string; cost_basis: number }[])
      .map(o => [o.symbol, o.cost_basis] as const),
  );

  // Last-resort ESTIMATED basis (opt-in): shares × historical close on each
  // lot's acquisition date. Only for positions that have no manual, imported, or
  // feed-reported basis and where every lot carries shares + a date — so the
  // estimate spans the whole position. Best-effort: any unpriceable lot → skip.
  const estimated = new Map<string, number>();
  const estimateMisses: EstimateMiss[] = [];
  if (opts.estimate) {
    const today = new Date().toISOString().slice(0, 10);
    const candidates: typeof rows = [];
    for (const r of rows) {
      const id = holdingId(r.displaySymbol, r.name);
      const e = estimateEligibility({ ...r, hasOverride: cbOverrides.has(id) || importedCb.has(id) });
      if (e === 'candidate') candidates.push(r);
      else if (e) estimateMisses.push({ id, label: r.displaySymbol || r.name, reason: e });
    }
    await Promise.all(candidates.map(async r => {
      const id = holdingId(r.displaySymbol, r.name);
      const from = r.estLots.map(l => l.acquired).sort()[0];
      for (const ticker of effectiveChain(r.displaySymbol, r.name)) {
        const series = await fetchDailyCloses(ticker, from, today).catch(() => []);
        if (!series.length) continue;
        let basis = 0, ok = true;
        for (const lot of r.estLots) {
          const px = closeAsOf(series, lot.acquired);
          if (px == null || px <= 0) { ok = false; break; }
          basis += lot.shares * px;
        }
        if (ok && basis > 0) { estimated.set(id, basis); return; }
      }
    }));
    for (const r of candidates) {
      const id = holdingId(r.displaySymbol, r.name);
      if (!estimated.has(id)) estimateMisses.push({ id, label: r.displaySymbol || r.name, reason: 'no-price' });
    }
    estimateMisses.sort((a, b) => a.label.localeCompare(b.label));
  }

  // --- Real estate (home equity) + manually-tracked assets, folded into the
  // overall allocation so it reflects the whole portfolio, not just brokerage.
  // The primary residence (or any home) can be excluded via opts. ---
  // Exclusion is stored per-property (durable), not per-browser.
  const realEstate: RealEstateLot[] = (db
    .prepare('SELECT id, address, zestimate, mortgage_balance, excluded_from_allocation FROM properties ORDER BY address')
    .all() as { id: number; address: string; zestimate: number | null; mortgage_balance: number; excluded_from_allocation: number }[])
    .map(p => ({
      id: p.id, address: p.address,
      equity: Math.max(0, (p.zestimate ?? 0) - (p.mortgage_balance ?? 0)),
      excluded: !!p.excluded_from_allocation,
    }));
  const includedProps = realEstate.filter(p => !p.excluded && p.equity > 0);

  const manualAssets = (db.prepare('SELECT id, name, value FROM manual_assets').all() as { id: number; name: string; value: number }[])
    .filter(m => m.value > 0);

  const extrasValue =
    includedProps.reduce((s, p) => s + p.equity, 0) +
    manualAssets.reduce((s, m) => s + m.value, 0);
  // Grand total = brokerage holdings + included home equity + manual assets.
  const grandTotal = total + extrasValue;

  // A one-ticker description already reached metaSymbol through
  // effectiveChain(); a mix gets a composite key whose meta and holdings are
  // built below from its parts.
  const mixes = new Map<string, MixPart[]>();
  for (const r of rows) {
    const mix = profiles.get(r.profileId);
    if (mix && mix.length > 1 && !r.isCrypto) { r.metaSymbol = `mix:${r.profileId}`; mixes.set(r.metaSymbol, mix); }
  }

  const distinctSymbols = [...new Set([
    ...rows.filter(r => r.metaSymbol && !r.isCrypto && !mixes.has(r.metaSymbol)).map(r => r.metaSymbol),
    ...[...mixes.values()].flatMap(m => m.map(p => p.ticker)),
  ])];
  const metas = new Map<string, SecurityMeta>();
  const deep = new Map<string, Constituent[] | null>(); // full issuer holdings where reachable
  await Promise.all(distinctSymbols.map(async s => {
    const [m, d] = await Promise.all([fetchSecurityMeta(s), fetchDeepConstituents(s).catch(() => null)]);
    metas.set(s, m);
    deep.set(s, d && capAtWhole(d));
  }));
  for (const [key, mix] of mixes) {
    const { meta, holdings } = composeMix(mix, metas, deep);
    metas.set(key, meta);
    deep.set(key, holdings);
  }

  // Stocks Yahoo knows but can't place (no sector / country): SEC's company
  // record gives an industry code and headquarters. Only for direct holdings.
  const secProfiles = new Map<string, Awaited<ReturnType<typeof fetchSecCompanyProfile>>>();
  await Promise.all([...metas.entries()]
    .filter(([sym, m]) => m.quoteType === 'EQUITY' && (!m.sector || !m.country) && !sym.startsWith('mix:'))
    .map(async ([sym]) => secProfiles.set(sym, await fetchSecCompanyProfile(sym).catch(() => null))));
  for (const [sym, p] of secProfiles) {
    const m = metas.get(sym);
    if (!m || !p) continue;
    metas.set(sym, { ...m, sector: m.sector ?? p.sector, country: m.country ?? p.country });
  }

  // Listed companies opened like funds (Berkshire → the stocks in its 13F; the
  // rest stays as Berkshire). Asked for only when something held contains one.
  const holdsListed = [...deep.values()].some(l => l?.some(c => listedCompanyKey(c))) ||
    [...metas.entries()].some(([sym, m]) => (m.quoteType === 'EQUITY' && listedCompanyKey({ symbol: sym })) || m.holdings?.some(h => listedCompanyKey(h)));
  const listed: Map<string, ListedLookThrough> = holdsListed ? await fetchListedLookThroughs().catch(() => new Map()) : new Map();
  for (const [key, list] of deep) if (list) deep.set(key, openListedCompanies(list, listed));
  // A row that came out of a listed company: one of its 13F stocks, or what
  // stays as the company. Stocks reached through it say so in "Exposure via".
  const remainderOf = (h: Constituent) => (h.via ? listed.get(h.via)?.remainderName === h.name : false);
  const sourceLabel = (h: Constituent, label: string) =>
    (h.via && !remainderOf(h) ? `${label} via ${listed.get(h.via)?.symbol ?? h.via}` : label);
  // A directly held listed company (BRK-B), as the one-row list it opens into.
  const directListed = (symbol: string, name: string, country: string | null): Constituent[] | null => {
    const key = listedCompanyKey({ symbol, name });
    return key && listed.has(key) ? openListedCompanies([{ symbol, name, percent: 1, country: country ?? undefined }], listed) : null;
  };
  // Move the opened part of a listed company out of its own sector (Berkshire:
  // Financial Services) and into its stocks' sectors, for one holding whose
  // sector weights already counted it whole. Capped at what that holding put
  // in the company's sector, so a slice can never go below zero.
  const moveListedSectors = (rows: Constituent[], label: string, value: number) => {
    for (const lt of listed.values()) {
      const from = lt.sector;
      const inner = from ? sectorMap.get(from) : undefined;
      if (!from || !inner?.get(label)) continue;
      const parts = rows.filter(h => h.via === lt.key && !remainderOf(h));
      const want = parts.reduce((s, h) => s + h.percent, 0) * value;
      if (want <= 0) continue;
      const scale = Math.min(1, inner.get(label)! / want);
      for (const h of parts) {
        const sector = lt.positions.find(p => p.cusip === h.cusip)?.sector ?? from;
        const v = h.percent * value * scale;
        inner.set(label, inner.get(label)! - v);
        add(sectorMap, sector, label, v);
      }
    }
  };

  const sectorMap = new Map<string, Map<string, number>>();  // sector -> (holding -> value)
  const countryMap = new Map<string, Map<string, number>>(); // country -> (holding -> value)
  const assetMap = new Map<string, Map<string, number>>();   // broad asset class -> (holding -> value)
  const stockMap = new Map<string, { symbol: string; name: string; aliases: string[]; note?: string; sources: Map<string, number>; accounts: Map<string, number> }>();
  const holdings: HoldingRow[] = [];
  // Bond dollars by rating (weighted by each fund's bond holdings): every
  // position's bond part, kept per fund so each grade can list its funds.
  const bondAgg = { value: 0, rated: 0, funds: [] as RatedBondFund[], gov: 0, govBase: 0, dur: 0, durBase: 0, mat: 0, matBase: 0, heldIn: [] as BondHolding[] };

  // Stock exposure of `value` coming from holding `row`, held back until the
  // loop below has seen every sighting: which company a stock is (and the
  // ticker it's shown under) depends on all of them and their dollars, so the
  // rows are only added up afterwards (util/companyIdentity.ts). `c` is the
  // stock as its source named it; without one the row is a fixed bucket kept
  // under its own symbol (the non-equity and diversified parts, a crypto
  // holding). What stays of a listed company once its own stocks are opened
  // (Berkshire's own businesses) is never merged with anything else either.
  type PendingStock = { key: string | null; sym: string; name: string; source: string; value: number; row: { accounts: Map<string, AggAccount>; value: number }; note?: string };
  const pendingStocks: PendingStock[] = [];
  const sightings: Sighting[] = [];
  const sightingOf: number[] = []; // pendingStocks index -> sightings index (-1: none)
  const addStock = (sym: string, name: string, source: string, value: number, row: { accounts: Map<string, AggAccount>; value: number }, c?: Constituent) => {
    if (c && c.via && remainderOf(c)) {
      pendingStocks.push({ key: `listed:${c.via}`, sym, name, source, value, row, note: listed.get(c.via)?.note });
      sightingOf.push(-1);
    } else if (c) {
      pendingStocks.push({ key: null, sym, name, source, value, row });
      sightingOf.push(sightings.length);
      sightings.push({ symbol: c.symbol, name: c.name, isin: c.isin, cusip: c.cusip, named: c.named, fund: c.fund, weight: value });
    } else {
      pendingStocks.push({ key: `fixed:${sym}`, sym, name, source, value, row });
      sightingOf.push(-1);
    }
  };

  for (const r of rows) {
    const meta = r.metaSymbol ? metas.get(r.metaSymbol) : undefined;
    const id = holdingId(r.displaySymbol, r.name);
    // Contributor label in every breakdown (a described untickered holding has no symbol).
    const label = r.displaySymbol || r.name;
    const override = overrides.get(id);
    // Resolve cost basis in descending order of accuracy: manual override →
    // imported (1099-B) → feed-reported (may be partial) → estimated.
    let costBasis: number | null, coveredValue: number, complete: boolean, source: CostBasisSource | null;
    const manualOv = cbOverrides.get(id), importedOv = importedCb.get(id), estOv = estimated.get(id);
    if (manualOv != null) { costBasis = manualOv; coveredValue = r.value; complete = true; source = 'manual'; }
    else if (importedOv != null) { costBasis = importedOv; coveredValue = r.value; complete = true; source = 'imported'; }
    else if (r.lotsWithBasis > 0) { costBasis = r.costBasis; coveredValue = r.coveredValue; complete = r.lotsWithBasis === r.lotsTotal; source = 'reported'; }
    else if (estOv != null) { costBasis = estOv; coveredValue = r.value; complete = true; source = 'estimated'; }
    else { costBasis = null; coveredValue = 0; complete = true; source = null; }
    const deepHoldings = r.metaSymbol ? deep.get(r.metaSymbol) ?? null : null;
    const comp = meta?.composition ?? null;
    // assetClass is finalized in the broad asset-class block below.
    const holdingRow: HoldingRow = {
      symbol: r.displaySymbol, name: r.name, value: r.value,
      costBasis, costBasisCoveredValue: coveredValue, costBasisComplete: complete, costBasisSource: source,
      pct: grandTotal ? r.value / grandTotal : 0,
      assetClass: 'Uncategorized', overridden: !!override,
      accounts: [...r.accounts.entries()].map(([name, a]) => ({ name, value: a.value, costBasis: a.costBasis })).sort((x, y) => y.value - x.value),
      profileId: r.profileId, profile: profiles.get(r.profileId) ?? null,
      lookThrough: r.isCrypto || meta?.quoteType === 'EQUITY' || deepHoldings?.length ? 'full'
        : meta?.holdings?.length ? 'top' : comp || meta?.sectorWeightings ? 'split' : 'name',
    };
    holdings.push(holdingRow);

    // The fund's non-stock part: from a full holdings list's bond/cash/other
    // rows when there is one, else from its stock/bond/cash split.
    const split = nonStockSplit(deepHoldings, comp);
    // The user's own description beats any guess from the holding's name.
    const described = !!holdingRow.profile?.length;
    // What a name guess goes by: the holding's own symbol and name, or, for one
    // described as a single ticker (QQQ described as "BND"), that ticker. A
    // described mix has no one name; its split is known from its parts.
    const [guessSym, guessName] = described && !mixes.has(r.metaSymbol) ? [r.metaSymbol, ''] : [r.displaySymbol, r.name];
    // Bond funds (by split, or by name when nothing is known) are non-equity
    // throughout — not a "diversified" stock remainder.
    const nonEquityFund = !r.isCrypto && meta?.quoteType !== 'EQUITY' && (split
      ? split.stock < 0.05
      : !deepHoldings && !meta?.sectorWeightings && !meta?.sector &&
        ['Bonds', 'Commodities / Alternatives'].includes(fallbackSector(guessSym, guessName, false)));
    // A bond fund's split is all there is to know about it for these views.
    if (holdingRow.lookThrough === 'split' && nonEquityFund) holdingRow.lookThrough = 'full';
    // A bond fund held directly (BND) whose split is published follows that
    // split in the sectors and asset classes, as a holding described as it
    // does and as Bond quality always has: its cash part is cash. By name
    // alone it was all bonds there ($19,000) while Bond quality counted its
    // bond part ($18,811).
    const bondFundSplit = nonEquityFund && !!split && !described && broadNonEquity(r.displaySymbol, r.name) === 'Bonds';

    // A listed company held directly (BRK-B), opened into its 13F stocks; and a
    // fund's Yahoo top holdings with any such company opened the same way.
    const direct = !r.isCrypto && meta?.quoteType === 'EQUITY' && !deepHoldings
      ? directListed(r.displaySymbol || r.metaSymbol, r.name, meta.country) : null;
    const topHoldings = meta?.holdings?.length
      ? openListedCompanies(meta.holdings.map(h => ({ symbol: h.symbol, name: h.name, percent: h.percent })), listed) : null;

    // --- Sector look-through ---
    // Yahoo's fund sector weights describe the STOCK part only (they sum to 1
    // even for a 60/40 fund), so they're scaled by the fund's stock share and
    // the rest goes to Bonds / Cash / Commodities.
    if (r.isCrypto) {
      add(sectorMap, 'Crypto', label, r.value);
    } else if (nonEquityFund && split && (described || bondFundSplit)) {
      // A holding the user described (QQQ described as "BND") follows the
      // description, as its asset classes, tax location and bond quality do:
      // the described fund's own bond / cash / other split. Placing it by its
      // own name put a bond fund under "Cash and other". The stock sliver a
      // bond fund can carry (under 5%) has no sector of its own here.
      addNonStock(sectorMap, split, label, r.value, { bond: 'Bonds', cash: 'Cash / Other', other: 'Commodities / Alternatives' });
      if (split.stock > 0) add(sectorMap, 'Cash / Other', label, r.value * split.stock);
    } else if (nonEquityFund) {
      add(sectorMap, fallbackSector(guessSym, guessName, false), label, r.value);
    } else if (meta?.sectorWeightings) {
      const stockShare = split ? split.stock : 1;
      const shares = sectorShares(meta.sectorWeightings);
      for (const [sector, w] of shares.weights) add(sectorMap, sector, label, r.value * stockShare * w);
      if (shares.rest > 0) add(sectorMap, 'Cash / Other', label, r.value * stockShare * shares.rest);
      if (split) addNonStock(sectorMap, split, label, r.value, { bond: 'Bonds', cash: 'Cash / Other', other: 'Commodities / Alternatives' });
      moveListedSectors(deepHoldings ?? topHoldings ?? [], label, r.value);
    } else if (meta?.sector) {
      add(sectorMap, meta.sector, label, r.value);
      if (direct) moveListedSectors(direct, label, r.value);
    } else {
      add(sectorMap, fallbackSector(guessSym, guessName, r.isCrypto), label, r.value);
    }

    // --- Stock look-through: full holdings if reachable, else Yahoo top-10 ---
    if (r.isCrypto) {
      addStock(r.displaySymbol || 'Crypto', r.name || 'Crypto', 'Crypto holding', r.value, r);
    } else if (nonEquityFund) {
      addStock('— non-equity —', 'Bonds / commodities / cash', label, r.value, r);
    } else if (direct) {
      for (const h of direct) addStock(h.symbol, h.name, sourceLabel(h, 'Direct holding'), r.value * h.percent, r, h);
    } else if (meta?.quoteType === 'EQUITY' && !deepHoldings) {
      addStock(r.displaySymbol, r.name, 'Direct holding', r.value, r, { symbol: r.displaySymbol, name: r.name, percent: 1 });
    } else if (deepHoldings?.length) {
      let covered = 0, nonEquity = 0;
      for (const h of deepHoldings) {
        if (h.kind) { nonEquity += h.percent; continue; }
        addStock(h.symbol, h.name, sourceLabel(h, label), r.value * h.percent, r, h);
        covered += h.percent;
      }
      if (nonEquity > 0) addStock('— non-equity —', 'Bonds / commodities / cash', label, r.value * nonEquity, r);
      const remainder = r.value * Math.max(0, 1 - covered - nonEquity);
      if (remainder > 0) addStock('— diversified —', 'Beyond reported holdings', label, remainder, r);
    } else if (topHoldings?.length) {
      let covered = 0;
      for (const h of topHoldings) {
        addStock(h.symbol, h.name, sourceLabel(h, label), r.value * h.percent, r, h);
        covered += h.percent;
      }
      // With a known split, only the stock part beyond the top holdings is
      // "diversified"; the bond/cash part is non-equity.
      const stockShare = split ? split.stock : 1;
      const remainder = r.value * Math.max(0, stockShare - covered);
      if (remainder > 0) addStock('— diversified —', 'Beyond reported top holdings', label, remainder, r);
      if (split && split.stock < 1) addStock('— non-equity —', 'Bonds / commodities / cash', label, r.value * (1 - split.stock), r);
    } else if (split && split.stock > 0) {
      addStock('— diversified —', 'Fund (no holdings list)', label, r.value * split.stock, r);
      if (split.stock < 1) addStock('— non-equity —', 'Bonds / commodities / cash', label, r.value * (1 - split.stock), r);
    } else {
      addStock('— non-equity —', 'Bonds / commodities / cash', label, r.value, r);
    }

    // --- Country / region look-through ---
    // Funds use their constituents' countries (remainder distributed
    // proportionally); direct stocks use issuer domicile.
    if (r.isCrypto) {
      add(countryMap, 'Crypto', label, r.value);
    } else if (nonEquityFund) {
      add(countryMap, 'Bonds / Commodities / Cash', label, r.value);
    } else if (deepHoldings?.length) {
      const covered = deepHoldings.reduce((s, h) => s + h.percent, 0) || 1;
      for (const h of deepHoldings) {
        // A fund inside the list that couldn't be opened has no country of its
        // own: place it by its name, as a fund with no holdings list is.
        const place = h.country ?? (h.fund && !h.kind ? (looksDomesticEquityFund(h.symbol, h.name) ? 'United States' : 'International / Other') : 'Other');
        add(countryMap, canonicalCountryName(place), label, r.value * (h.percent / covered));
      }
    } else if (direct) {
      for (const h of direct) add(countryMap, canonicalCountryName(h.country ?? 'Other'), label, r.value * h.percent);
    } else if (meta?.quoteType === 'EQUITY') {
      add(countryMap, canonicalCountryName(meta.country ?? 'United States'), label, r.value);
    } else if (meta?.holdings?.length || meta?.sectorWeightings || split) {
      // No constituent countries (no EDGAR / fund-company source reachable):
      // fall back on the same name heuristic the asset-class split uses.
      // Domestic-looking equity funds count as United States rather than
      // vanishing into an unmappable "International / Other" lump that swamps
      // the world map. The bond/cash part (if known) is listed apart.
      const stockShare = split ? split.stock : 1;
      add(countryMap, looksDomesticEquityFund(r.displaySymbol, r.name) ? 'United States' : 'International / Other', label, r.value * stockShare);
      if (stockShare < 1) add(countryMap, 'Bonds / Commodities / Cash', label, r.value * (1 - stockShare));
    } else {
      add(countryMap, 'Other', label, r.value);
    }

    // --- Bond credit quality (only funds Yahoo rates) ---
    if (!r.isCrypto && meta?.bonds && split) {
      const bondValue = r.value * split.bond;
      if (bondValue > 0) {
        bondAgg.value += bondValue;
        const rated = Object.values(meta.bonds.ratings).some(w => w > 0);
        const held = bondHolding(r.displaySymbol, r.name, bondValue, r.value, r.accounts);
        bondAgg.heldIn.push(rated ? held : { ...held, unrated: true });
        if (rated) bondAgg.rated += bondValue;
        bondAgg.funds.push({ symbol: r.displaySymbol, name: r.name, bondValue, positionValue: r.value, accounts: r.accounts, ratings: meta.bonds.ratings });
        if (meta.bonds.govShare != null) { bondAgg.gov += bondValue * meta.bonds.govShare; bondAgg.govBase += bondValue; }
        if (meta.bonds.duration != null) { bondAgg.dur += bondValue * meta.bonds.duration; bondAgg.durBase += bondValue; }
        if (meta.bonds.maturity != null) { bondAgg.mat += bondValue * meta.bonds.maturity; bondAgg.matBase += bondValue; }
      }
    } else if (!r.isCrypto && split && split.bond > 0) {
      bondAgg.value += r.value * split.bond; // bonds we can't rate still count toward coverage
      bondAgg.heldIn.push({ ...bondHolding(r.displaySymbol, r.name, r.value * split.bond, r.value, r.accounts), unrated: true });
    }

    // --- Broad asset-class look-through (Schwab-style buckets) ---
    // A manual override (if any) wins and forces the whole position into one
    // bucket. Otherwise: bond/commodity/cash funds are caught by name, options
    // and REITs by pattern, and equity funds split Domestic vs Foreign by their
    // constituents' countries, with any bond / cash / other part from the
    // fund's own breakdown. `primaryClass` is the single bucket shown for the
    // holding in the positions table (the dominant one for split funds).
    const ne = broadNonEquity(r.displaySymbol, r.name);
    const extra = extraClass(r.displaySymbol, r.name);
    let primaryClass: string;
    const addSplit = (parts: Record<string, number>) => {
      let best = '', bestV = -1;
      for (const [cls, v] of Object.entries(parts)) {
        if (v <= r.value * 0.001) continue; // a 0.1% sliver isn't worth its own slice
        add(assetMap, cls, label, v);
        if (v > bestV) { best = cls; bestV = v; }
      }
      return best || 'Uncategorized';
    };
    if (override) {
      add(assetMap, override, label, r.value);
      primaryClass = override;
    } else if (r.isCrypto) {
      add(assetMap, 'Crypto', label, r.value);
      primaryClass = 'Crypto';
    } else if (extra && !described) {
      add(assetMap, extra, label, r.value);
      primaryClass = extra;
    } else if (ne && !described && !bondFundSplit && meta?.quoteType !== 'EQUITY') {
      // Name patterns only classify funds — a single stock named e.g. "Treasury
      // Wine Estates" or "Goldman Sachs" falls through to the equity branches.
      add(assetMap, ne, label, r.value);
      primaryClass = ne;
    } else if (deepHoldings?.length) {
      const covered = deepHoldings.reduce((s, h) => s + h.percent, 0) || 1;
      // Non-stock rows carry `kind` (older cached ones only the pseudo-country
      // 'Bonds / Commodities / Cash', which means bonds).
      const parts: Record<string, number> = {};
      const put = (cls: string, v: number) => { parts[cls] = (parts[cls] ?? 0) + v; };
      for (const h of deepHoldings) {
        const v = r.value * (h.percent / covered);
        const c = h.country ?? 'United States';
        if (h.kind) put(KIND_CLASS[h.kind], v);
        else if (h.fund && !h.country) put(looksInternational(h.symbol, h.name) ? 'Foreign Stock' : 'Domestic Stock', v);
        else if (c === 'Bonds / Commodities / Cash') put('Bonds', v);
        else if (c === 'United States') put('Domestic Stock', v);
        else put('Foreign Stock', v);
      }
      primaryClass = addSplit(parts);
    } else if (meta?.quoteType === 'EQUITY') {
      primaryClass = (meta.country ?? 'United States') === 'United States' ? 'Domestic Stock' : 'Foreign Stock';
      add(assetMap, primaryClass, label, r.value);
    } else if (meta?.holdings?.length || meta?.sectorWeightings || split) {
      const stockShare = split ? split.stock : 1;
      primaryClass = addSplit({
        [looksInternational(r.displaySymbol, r.name) ? 'Foreign Stock' : 'Domestic Stock']: r.value * stockShare,
        ...(split ? { Bonds: r.value * split.bond, 'Short Term': r.value * split.cash, Alternatives: r.value * split.other } : {}),
      });
    } else {
      add(assetMap, 'Uncategorized', label, r.value);
      primaryClass = 'Uncategorized';
    }
    holdingRow.assetClass = primaryClass;
  }

  // Properties → Real Estate (excluded homes already dropped). They show as
  // positions (home equity) so they appear when the Real Estate class is
  // selected; overridable via the same picker, keyed by address.
  for (const p of includedProps) {
    const id = holdingId('', p.address);
    const override = overrides.get(id);
    const cls = override ?? 'Real Estate';
    add(assetMap, cls, p.address, p.equity);
    // No cost basis for real estate: the listed value is equity (which also moves
    // as the mortgage is paid down), so equity − purchase price isn't a clean
    // gain. Left non-editable rather than show a misleading number.
    holdings.push({
      symbol: '', name: p.address, value: p.equity,
      costBasis: null, costBasisCoveredValue: 0, costBasisComplete: true, costBasisSource: null,
      pct: grandTotal ? p.equity / grandTotal : 0,
      assetClass: cls, overridden: !!override, accounts: [],
    });
  }

  // Manual assets → classified by name (overridable via the same picker, keyed
  // by name). They appear as positions so they can be reclassified.
  for (const m of manualAssets) {
    const id = holdingId('', m.name);
    const override = overrides.get(id);
    const cls = override ?? classifyManual(m.name);
    add(assetMap, cls, m.name, m.value);
    // Manual assets carry no basis from any feed, but the user can supply one
    // (manual entry, or imported from a statement) via the same cost-basis key.
    const manualOv = cbOverrides.get(id), importedOv = importedCb.get(id);
    const mcb = manualOv ?? importedOv ?? null;
    holdings.push({
      symbol: '', name: m.name, value: m.value,
      costBasis: mcb, costBasisCoveredValue: mcb != null ? m.value : 0, costBasisComplete: true,
      costBasisSource: manualOv != null ? 'manual' : importedOv != null ? 'imported' : null,
      pct: grandTotal ? m.value / grandTotal : 0,
      assetClass: cls, overridden: !!override, accounts: [],
    });
  }

  holdings.sort((a, b) => b.value - a.value);

  // Every stock sighting resolved to a company at once, then added up by
  // company: accounts split in proportion to each holding's, as before.
  const { groupOf, companies } = resolveCompanies(sightings);
  pendingStocks.forEach((p, i) => {
    const si = sightingOf[i];
    const key = p.key ?? `co:${groupOf[si]}`;
    let e = stockMap.get(key);
    if (!e) {
      const co = p.key ? null : companies[groupOf[si]];
      e = { symbol: co?.symbol ?? p.sym, name: co?.name ?? p.name, aliases: co?.aliases ?? [], note: p.note, sources: new Map(), accounts: new Map() };
      stockMap.set(key, e);
    }
    e.sources.set(p.source, (e.sources.get(p.source) ?? 0) + p.value);
    if (p.row.value > 0) for (const [a, v] of p.row.accounts) e.accounts.set(a, (e.accounts.get(a) ?? 0) + p.value * (v.value / p.row.value));
  });

  const byStock: StockExposure[] = [...stockMap.values()]
    .map(e => {
      const value = [...e.sources.values()].reduce((a, b) => a + b, 0);
      const sources = [...e.sources.entries()].map(([label, v]) => ({ label, value: v })).sort((a, b) => b.value - a.value);
      const accounts = [...e.accounts.entries()].map(([name, v]) => ({ name, value: v })).sort((a, b) => b.value - a.value);
      const row: StockExposure = { symbol: e.symbol, name: e.name, value, pct: total ? value / total : 0, sources, accounts };
      if (e.aliases.length) row.aliases = e.aliases;
      if (e.note) row.note = e.note;
      return row;
    })
    .sort((a, b) => b.value - a.value);

  // A fund (not a single stock, crypto or an obvious bond/commodity fund) that
  // came back without full holdings is what the contact-email notice is about.
  const anyFundMissingDeep = rows.some(r =>
    r.metaSymbol && !r.isCrypto && !deep.get(r.metaSymbol) && metas.get(r.metaSymbol)?.quoteType !== 'EQUITY' &&
    !broadNonEquity(r.displaySymbol, r.name));

  const bonds: BondSummary | undefined = bondAgg.value > 0 ? {
    value: bondAgg.value,
    coverage: bondAgg.rated / bondAgg.value,
    byRating: bondRatings(bondAgg.funds, bondAgg.value),
    govShare: bondAgg.govBase ? bondAgg.gov / bondAgg.govBase : null,
    avgDuration: bondAgg.durBase ? bondAgg.dur / bondAgg.durBase : null,
    avgMaturity: bondAgg.matBase ? bondAgg.mat / bondAgg.matBase : null,
    heldIn: sortBondHoldings(bondAgg.heldIn),
  } : undefined;

  return {
    lookThrough: lookThroughNotice(anyFundMissingDeep, getLookThroughIssue()),
    ...(bonds ? { bonds } : {}),
    ...(opts.estimate ? { estimateMisses } : {}),
    total: grandTotal, holdings, byStock,
    // Equity look-throughs stay relative to invested (brokerage) total so their
    // shares still sum to ~100% of the stock portfolio.
    bySector: toSlices(sectorMap, total),
    byCountry: toSlices(countryMap, total, true),
    byAssetClass: toSlices(assetMap, grandTotal),
    assetClasses: [...ASSET_CLASSES],
    realEstate,
  };
}
