import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ExposureCard from './ExposureCard.tsx';

// The stock list with rows the server merged by company (aliases) and rows
// that share a symbol but are different companies (BN). Static renders, as in
// InvestmentsCards.test.tsx; the saved tab is read from a localStorage stub.

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  store.set('mon.exposureTab', JSON.stringify('stocks'));
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
});
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const stock = (symbol: string, name: string, value: number, aliases?: string[]) => ({
  symbol, name, value, pct: value / 10000, accounts: [{ name: 'Brokerage', value }],
  sources: [{ label: 'VXUS', value }], ...(aliases ? { aliases } : {}),
});
const render = (byStock: ReturnType<typeof stock>[]) => renderToStaticMarkup(
  <ExposureCard byCountry={[]} bySector={[]} byStock={byStock} money={usd} onLookThroughSaved={() => {}} />,
);

describe('ExposureCard stock rows', () => {
  it('shows one other ticker in full after the name, and says it once to screen readers', () => {
    const html = render([stock('TSM', 'Taiwan Semiconductor', 800, ['2330'])]);
    expect(html).toContain('<small class="inv-rank-name">Taiwan Semiconductor</small><small class="inv-rank-also" aria-hidden="true">· 2330</small>');
    expect(html).toContain('<strong class="inv-rank-sym" style="font-weight:600">TSM</strong><span class="sr-only">, also 2330, </span>');
    expect(html).toMatch(/title="TSM, also 2330\n/);
  });

  it('shows the first of several other tickers and a count, with every one in words', () => {
    const html = render([stock('CIB', 'Grupo Cibest', 700, ['CIBEST', 'PFCIBEST'])]);
    expect(html).toContain('<small class="inv-rank-also" aria-hidden="true">· CIBEST +1</small>');
    expect(html).toContain('<span class="sr-only">, also CIBEST and PFCIBEST, </span>');
    expect(html).toMatch(/title="CIB, also CIBEST and PFCIBEST\n/);
  });

  it('shows nothing extra for a row with no other tickers', () => {
    const html = render([stock('AAPL', 'Apple', 900), stock('MSFT', 'Microsoft', 500)]);
    expect(html).not.toContain('also ');
    expect(html).not.toContain('inv-rank-also');
    expect(html).not.toContain('sr-only');
    expect(html).toContain('<strong class="inv-rank-sym" style="font-weight:600">AAPL</strong><small class="inv-rank-name">Apple</small>');
  });

  it('lists two companies under one symbol as two rows', () => {
    const html = render([stock('BN', 'BROOKFIELD CORP', 65), stock('BN', 'DANONE', 38), stock('AAPL', 'Apple', 900)]);
    expect(html).toContain('Brookfield Corp');
    expect(html).toContain('Danone');
    expect(html.match(/<strong class="inv-rank-sym" style="font-weight:600">BN<\/strong>/g)).toHaveLength(2);
  });
});

describe('ExposureCard names, accounts and footnotes', () => {
  it('shows a name sent in capitals in title case, and the ticker as sent', () => {
    const html = render([stock('GOOGL', 'ALPHABET INC-A', 900), stock('AAPL', 'Apple Inc', 800)]);
    expect(html).toContain('<strong class="inv-rank-sym" style="font-weight:600">GOOGL</strong><small class="inv-rank-name">Alphabet Inc-A</small>');
    expect(html).toContain('<small class="inv-rank-name">Apple Inc</small>');
  });

  it('lists the accounts on a quiet line when a stock is opened, with no hover card', () => {
    const s = { ...stock('AAPL', 'Apple', 900), accounts: [{ name: 'Brokerage', value: 600 }, { name: 'Roth IRA', value: 300 }] };
    const closed = render([s]);
    expect(closed).not.toContain('Held in');
    expect(closed).toContain('Click for the accounts and the breakdown');
    const open = renderToStaticMarkup(<ExposureCard byCountry={[]} bySector={[]} byStock={[s]} money={usd} onLookThroughSaved={() => {}} initialOpen="AAPL|Apple" />);
    const text = open.replace(/<[^>]+>/g, '');
    expect(text).toContain('Held in Brokerage $600 · Roth IRA $300');
    expect(open).toContain('aria-expanded="true"');
  });

  it('words the not-a-member footnote the same way on every tab, with no dash', () => {
    const pseudo = [
      { symbol: '— non-equity —', name: 'x', value: 590, pct: 0.059, accounts: [], sources: [] },
      { symbol: '— diversified —', name: 'y', value: 150, pct: 0.015, accounts: [], sources: [] },
    ];
    const stocks = render([stock('AAPL', 'Apple', 900), ...pseudo] as ReturnType<typeof stock>[]).replace(/<[^>]+>/g, '');
    expect(stocks).toContain('Also in your funds: bonds, commodities and cash 5.9% and the part beyond their published holdings 1.5% (7.4% in all). These aren’t single stocks.');
    expect(stocks).not.toContain('—');
    const slices = (names: [string, number][]) => names.map(([name, pct]) => ({ name, value: pct * 10000, pct, contributors: [] }));
    store.set('mon.exposureTab', JSON.stringify('sectors'));
    const sectors = renderToStaticMarkup(<ExposureCard byCountry={[]} bySector={slices([['Technology', 0.3], ['Bonds', 0.055], ['Cash / Other', 0.005]])} byStock={[]} money={usd} onLookThroughSaved={() => {}} />).replace(/<[^>]+>/g, '');
    expect(sectors).toContain('Also in your funds: bonds 5.5% and cash and other 0.5% (6.0% in all). These aren’t company shares, so they have no sector.');
    store.set('mon.exposureTab', JSON.stringify('regions'));
    const regions = renderToStaticMarkup(<ExposureCard byCountry={slices([['United States', 0.8], ['Bonds / Commodities / Cash', 0.059]])} bySector={[]} byStock={[]} money={usd} onLookThroughSaved={() => {}} />).replace(/<[^>]+>/g, '');
    expect(regions).toContain('Also in your funds: bonds, commodities and cash 5.9%. These aren’t places on the map.');
  });

  it('names a sector bucket too small to show at one decimal, so the card accounts for all of it', () => {
    // The tester's sectors: commodities $133.67 of $342,973 (0.04%).
    const total = 342973;
    const slices = (rows: [string, number][]) => rows.map(([name, value]) => ({ name, value, pct: value / total, contributors: [] }));
    store.set('mon.exposureTab', JSON.stringify('sectors'));
    const html = renderToStaticMarkup(<ExposureCard byCountry={[]} byStock={[]} money={usd} onLookThroughSaved={() => {}}
      bySector={slices([['Technology', 300000], ['Bonds', 42839.33], ['Commodities / Alternatives', 133.67], ['Cash / Other', 0.000001]])} />).replace(/<[^>]+>/g, '');
    expect(html).toContain('Also in your funds: bonds 12.5% and commodities and alternatives under 0.1% (12.5% in all).');
    expect(html).not.toContain('cash and other');
  });
});
