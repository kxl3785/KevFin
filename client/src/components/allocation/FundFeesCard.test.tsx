import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import FundFeesCard, { FeeList } from './FundFeesCard.tsx';
import { feeGroups } from '../../lib/fundFees.ts';
import HeadlineTiles from './HeadlineTiles.tsx';
import type { FeeCheckupData, FeeRow } from './FeeCheckup.tsx';
import { unrealizedGain } from '../../lib/investments.ts';
import { DEFAULT_RANGE } from '../../lib/perfWindow.ts';

// Static renders of the "Fund fees" card (no DOM in this test setup), in the
// style of InvestmentsCards.test.tsx. The Forecast's saved plan is read from
// localStorage, so a stub stands in for it.

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
});
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const masked = () => '••••••';

const fee = (symbol: string, value: number, expenseRatio: number | null, source: FeeRow['source'] = expenseRatio == null ? 'unknown' : 'provider', more: Partial<FeeRow> = {}): FeeRow => ({
  id: symbol, symbol, name: `${symbol} Fund`, value, expenseRatio, source,
  annualCost: expenseRatio == null ? null : value * expenseRatio, ...more,
});

function checkup(rows: FeeRow[]): FeeCheckupData {
  const known = rows.filter(r => r.expenseRatio != null);
  const coveredValue = known.reduce((s, r) => s + r.value, 0);
  const totalAnnualCost = known.reduce((s, r) => s + (r.annualCost ?? 0), 0);
  const totalValue = rows.reduce((s, r) => s + r.value, 0);
  return {
    rows, totalValue, coveredValue, coverage: totalValue ? coveredValue / totalValue : 0,
    weightedRatio: coveredValue > 0 ? totalAnnualCost / coveredValue : null, totalAnnualCost,
    unknownCount: rows.length - known.length, largestId: null,
    location: { buckets: [], classes: [], cells: {}, bucketTotals: {} as never, classTotals: {}, total: 0, observations: [] },
  } as FeeCheckupData;
}

const ROWS = [
  fee('VTI', 400_000, 0.0003, 'provider', { provider: 'yahoo' }),          // $120
  fee('ARKK', 20_000, 0.0075, 'provider', { provider: 'sec', asOf: '2026-06-30' }), // $150
  fee('MINE', 10_000, 0.005, 'manual'),                                     // $50
  fee('AAPL', 50_000, 0, 'stock'),
  fee('MSFT', 40_000, 0, 'stock'),
  fee('CASH', 5_000, 0, 'cash'),
  fee('PLAN529', 30_000, null),
];
const DATA = checkup(ROWS);
const state = (data: FeeCheckupData | null, over: Partial<{ loading: boolean; error: string | null }> = {}) =>
  ({ data, loading: false, error: null, refetch: () => {}, ...over });
const render = (data: FeeCheckupData | null, over: Partial<Parameters<typeof FundFeesCard>[0]> = {}, st: Partial<{ loading: boolean; error: string | null }> = {}) =>
  renderToStaticMarkup(<FundFeesCard fees={state(data, st)} money={usd} privacy={false} {...over} />);

const tiles = (over: Partial<Parameters<typeof HeadlineTiles>[0]> = {}) => renderToStaticMarkup(
  <HeadlineTiles invested={1000} accounts={1} gain={unrealizedGain([])} off={null} band={5} hasTargets={false}
    fees={DATA} feesLoading={false} money={usd} privacy={false} perf={null}
    perfRange={{ ...DEFAULT_RANGE, range: 'ALL' }} onJump={() => {}} {...over} />,
);
// The Fund fees tile's value and sub-line, as text.
function feeTile(html: string): string {
  const m = html.match(/<div class="inv-kpi inv-kpi-go"><span class="inv-kpi-label"><span[^>]*>Fund fees<\/span>.*?<button[^>]*class="inv-kpi-hit".*?<\/button>/);
  return (m?.[0] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

describe('FundFeesCard', () => {
  it('shows the same three figures as the headline tile', () => {
    const html = render(DATA);
    const tile = feeTile(tiles());
    // $320 a year, 0.06% average, and the drag over the Forecast's years.
    const drag = tile.match(/(\$[\d,]+) over (\d+) yrs/);
    expect(drag).toBeTruthy();
    expect(tile).toContain('$320');
    expect(tile).toContain('0.06% average');
    expect(html).toContain('$320');
    expect(html).toContain('0.06%');
    expect(html).toContain(drag![1]);
    expect(html).toContain(`Over ${drag![2]} yrs`);
    expect(html).toContain('Forecast’s defaults');
  });

  it('ranks the holdings that charge a fee by yearly cost, with each one’s source', () => {
    const html = render(DATA);
    const order = ['ARKK', 'VTI', 'MINE'].map(s => html.indexOf(`<strong style="font-weight:600">${s}</strong>`));
    expect(order.every(i => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('ARKK · From the fund’s SEC shareholder report (period ending 2026-06-30)');
    expect(html).toContain('VTI · Published fund data (Yahoo Finance)');
    expect(html).toContain('MINE · Your figure');
    // Stocks and cash aren't rows; one line says they charge nothing.
    expect(html).not.toContain('<strong style="font-weight:600">AAPL</strong>');
    expect(html).toContain('3 holdings charge nothing: single stocks and cash.');
    // Bars are decorative; the list is a list.
    expect(html).toContain('<ul');
    expect(html).toMatch(/class="inv-rank-bar" aria-hidden="true"/);
  });

  it('folds a long list behind "Show all N"', () => {
    const many = checkup(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((s, i) => fee(s, 10_000 - i * 100, 0.001)));
    const html = render(many);
    expect(html).toContain('Show all 7');
    expect((html.match(/<li /g) ?? []).length).toBe(5);
    expect(render(checkup(ROWS.slice(0, 3)))).not.toContain('Show all');
  });

  it('names the holdings with no fee figure, and links to Positions to add one', () => {
    const html = render(DATA);
    expect(html).toContain('1 holding has no fee figure, so it isn’t in these totals: PLAN529.');
    expect(html).toMatch(/<a href="#inv-positions" class="inv-link"[^>]*>Add its fee in Positions<\/a>/);
    const lots = render(checkup([...ROWS, fee('U1', 9, null), fee('U2', 8, null), fee('U3', 7, null), fee('U4', 6, null)]));
    expect(lots).toContain('5 holdings have no fee figure, so they aren’t in these totals: PLAN529, U1, U2 and 2 more.');
    expect(lots).toContain('Add their fees in Positions');
    expect(render(checkup(ROWS.filter(r => r.expenseRatio != null)))).not.toContain('no fee figure');
  });

  it('privacy mode masks every dollar amount but keeps the fee percentages', () => {
    const html = render(DATA, { money: masked, privacy: true });
    expect(html).not.toMatch(/\$\d/);
    expect(html).toContain('••••••');
    expect(html).toContain('0.75%');
  });

  it('says when it is loading, unavailable, or has no fee figures yet', () => {
    expect(render(null, {}, { loading: true })).toContain('Looking up fund fees…');
    const failed = render(null, {}, { error: 'HTTP 500' });
    expect(failed).toContain('Fees unavailable: HTTP 500.');
    expect(failed).toContain('Retry');
    const none = render(checkup([fee('PLAN529', 30_000, null)]));
    expect(none).toContain('No fee figures yet.');
    expect(none).not.toContain('Cost per year');
    expect(none).toContain('Add its fee in Positions');
    expect(feeTile(tiles({ fees: checkup([fee('PLAN529', 30_000, null)]) }))).toContain('No fee figures yet');
  });

  it('with only stocks and cash, shows $0 and the one line, no list', () => {
    const html = render(checkup(ROWS.filter(r => r.expenseRatio === 0)));
    expect(html).toContain('$0');
    expect(html).toContain('3 holdings charge nothing');
    expect(html).not.toContain('Where the fees go');
  });
});

describe('Where the fees go: the accounts behind a row', () => {
  // VTI $400k at 0.03%, $300k + $100k in two accounts; ARKK in one.
  const withAccounts = [
    fee('VTI', 400_000, 0.0003, 'provider', { accounts: [{ name: 'Joint Brokerage at a Very Long Institution Name', value: 300_000 }, { name: 'Roth IRA', value: 100_000 }] }),
    fee('ARKK', 20_000, 0.0075, 'provider', { accounts: [{ name: 'Roth IRA', value: 20_000 }] }),
  ];
  const list = (rows: FeeRow[], over: Partial<Parameters<typeof FeeList>[0]> = {}) => {
    const groups = feeGroups(rows);
    return renderToStaticMarkup(<FeeList rows={groups.charging} total={320} money={usd} privacy={false} {...over} />);
  };
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('makes each row a closed disclosure button, the list as scannable as before', () => {
    const html = list(withAccounts);
    expect((html.match(/<button type="button" class="inv-held-row inv-held-toggle" aria-expanded="false"/g) ?? []).length).toBe(2);
    expect(html).not.toContain('Held in');
    expect(html).toContain('Click a holding to see the accounts it’s in');
  });

  it('an open row lists its accounts, the value in each and the fee it pays, adding up to the row', () => {
    const html = list(withAccounts, { initialOpen: 'VTI' });
    expect(html).toMatch(/aria-expanded="true"[^>]*>.*?VTI/);
    const t = text(html);
    // $300k × 0.03% = $90 and $100k × 0.03% = $30, whole dollars: the row's $120.
    expect(t).toContain('Held in Joint Brokerage at a Very Long Institution Name $90 a year on $300,000 Roth IRA $30 a year on $100,000');
    expect(t).toContain('$120');
    expect((html.match(/class="inv-held-detail"/g) ?? []).length).toBe(1);
  });

  it('splits a fee in whole dollars that add up to the row exactly', () => {
    const rows = [fee('VTI', 94_900, 0.0003, 'provider', { accounts: [{ name: 'A', value: 52_000 }, { name: 'B', value: 42_900 }] })];
    const t = text(list(rows, { initialOpen: 'VTI' }));
    // 52,000 × 0.03% = 15.60 and 42,900 × 0.03% = 12.87: $15 + $13 = the row's $28.
    expect(t).toContain('$28');
    expect(t).toContain('A $15 a year on $52,000 B $13 a year on $42,900');
  });

  it('privacy mode masks the accounts’ dollars, keeps their names', () => {
    const html = list(withAccounts, { initialOpen: 'VTI', money: masked, privacy: true });
    expect(html).not.toMatch(/\$\d/);
    expect(html).toContain('Roth IRA');
  });

  it('keeps plain rows for a stored result with no accounts on its rows', () => {
    const html = list(ROWS, { initialOpen: 'VTI' });
    expect(html).not.toContain('<button type="button" class="inv-held-row');
    expect(html).not.toContain('Held in');
    expect(html).not.toContain('Click a holding');
  });
});

describe('Fund fees tile', () => {
  it('leads to the Fund fees card when it is on the page, else to Positions', () => {
    expect(tiles({ feesJump: 'inv-fees' })).toMatch(/Click the tile for the Fund fees card\..*?<button[^>]*class="inv-kpi-hit"[^>]*title="Go to the Fund fees card"/);
    expect(tiles()).toMatch(/each holding&#x27;s fee in Positions\..*?<button[^>]*class="inv-kpi-hit"[^>]*title="Go to Positions"/);
  });
});
