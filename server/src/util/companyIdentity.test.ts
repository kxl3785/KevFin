import { describe, it, expect } from 'vitest';
import {
  resolveCompanies, namesAgree, cusipOf, possiblyLocal, normalizeIssuerName, shareClassTicker, shareClassBaseName, type Sighting,
} from './companyIdentity.js';

// The rows each list of sightings resolves to, as [symbol, name, aliases,
// total weight], plus whether sightings i and j landed together.
function rows(list: Sighting[]) {
  const { groupOf, companies } = resolveCompanies(list);
  const weight = companies.map(() => 0);
  list.forEach((s, i) => { weight[groupOf[i]] += s.weight; });
  return companies.map((c, g) => [c.symbol, c.name, c.aliases, weight[g]]);
}
const together = (list: Sighting[], i: number, j: number) => {
  const { groupOf } = resolveCompanies(list);
  return groupOf[i] === groupOf[j];
};
const s = (symbol: string, name: string, weight: number, extra: Partial<Sighting> = {}): Sighting => ({ symbol, name, weight, ...extra });

describe('helpers', () => {
  it('reads a CUSIP out of a US or CA ISIN, and only those', () => {
    expect(cusipOf({ isin: 'US0378331005' })).toBe('037833100');
    expect(cusipOf({ isin: 'CA11271J1075' })).toBe('11271J107');
    expect(cusipOf({ isin: 'TW0002330008' })).toBeNull();
    expect(cusipOf({ cusip: '084670702', isin: 'US0846707026' })).toBe('084670702');
    expect(cusipOf({ isin: 'junk' })).toBeNull();
  });
  it('treats a sighting with a non-US ISIN as possibly a local code', () => {
    expect(possiblyLocal({ isin: 'TW0002330008' })).toBe(true);
    expect(possiblyLocal({ isin: 'IE00B4BNMY34' })).toBe(true);
    expect(possiblyLocal({ isin: 'US0378331005' })).toBe(false);
    expect(possiblyLocal({})).toBe(false);
  });
  it('agrees on names that are equal once normalized, or cut short', () => {
    expect(normalizeIssuerName('ALPHABET INC-CL A')).toBe('ALPHABET');
    expect(namesAgree('ACCENTURE PLC IRELAND SHS CLASS A', 'ACCENTURE PLC-A')).toBe(true);
    expect(namesAgree('FIDELITY NATIONA', 'Fidelity National Information Services Inc')).toBe(true);
    expect(namesAgree('SAMSUNG ELECTRON', 'Samsung Electronics Co Ltd')).toBe(true);
    expect(namesAgree('BROOKFIELD CORP', 'DANONE')).toBe(false);
    expect(namesAgree('ALLETE INC', 'Allegro.eu SA')).toBe(false);
    // A prefix under 4 characters says nothing.
    expect(namesAgree('ABC', 'ABCAM PLC')).toBe(false);
    expect(namesAgree('', '')).toBe(false);
  });
});

describe('R1: same ISIN or CUSIP', () => {
  it('joins TSMC under two tickers, shown as TSM with 2330 folded in', () => {
    const list = [
      s('TSM', 'Taiwan Semiconductor Manufacturing Co Ltd', 6675, { isin: 'TW0002330008' }),
      s('2330', 'TSMC', 1376, { isin: 'TW0002330008' }),
    ];
    expect(rows(list)).toEqual([['TSM', 'Taiwan Semiconductor Manufacturing Co Ltd', ['2330'], 8051]]);
  });
  it('lets a 13F row with only a CUSIP meet a fund row with only the ISIN', () => {
    const list = [s('AAPL', 'APPLE INC', 10, { cusip: '037833100' }), s('AAPL', 'Apple Inc', 90, { isin: 'US0378331005' })];
    expect(together(list, 0, 1)).toBe(true);
    // …even under different symbols (a named row has no ticker at all).
    expect(together([s('XYZ', 'X', 1, { cusip: '037833100' }), s('APPLE', 'APPLE', 1, { isin: 'US0378331005', named: true })], 0, 1)).toBe(true);
  });
  it('joins a local share and its ADR through any chain of identifiers', () => {
    // DFEMX holds ICICI's Indian share and its US ADR under IBN; Vanguard the
    // Indian share as ICICIBANK.
    const list = [
      s('IBN', 'ICICI Bank Ltd', 300, { isin: 'INE090A01021' }),
      s('IBN', 'ICICI Bank Ltd', 50, { isin: 'US45104G1040' }),
      s('ICICIBANK', 'ICICI BANK LTD', 24, { isin: 'INE090A01021' }),
    ];
    expect(rows(list)).toEqual([['IBN', 'ICICI Bank Ltd', ['ICICIBANK'], 374]]);
  });
});

describe('R2: same CUSIP issuer joins share classes', () => {
  const pairs: [string, string, string, string][] = [
    ['GOOGL', 'US02079K3059', 'GOOG', 'US02079K1079'],
    ['BRK-B', 'US0846707026', 'BRK-A', 'US0846701086'],
    ['FOXA', 'US35137L1052', 'FOX', 'US35137L2043'],
    ['NWSA', 'US65249B1098', 'NWS', 'US65249B2088'],
    ['HEI', 'US4228061093', 'HEI-A', 'US4228062083'],
    ['LEN', 'US5260571048', 'LEN-B', 'US5260573028'],
  ];
  it.each(pairs)('%s and %s', (a, ia, b, ib) => {
    const list = [s(a, a, 10, { isin: ia }), s(b, b, 5, { isin: ib })];
    expect(rows(list)).toEqual([[a, a, [b], 15]]);
  });
  it('works from bare CUSIPs too (Berkshire’s 13F)', () => {
    expect(together([s('GOOGL', 'ALPHABET INC', 1, { cusip: '02079K305' }), s('GOOG', 'ALPHABET INC', 1, { cusip: '02079K107' })], 0, 1)).toBe(true);
  });
  it('keeps issuers that only look alike apart', () => {
    expect(together([s('FIS', 'FIDELITY NATIONA', 1, { cusip: '31620M106' }), s('FNF', 'FIDELITY NATIONA', 1, { cusip: '31620R303' })], 0, 1)).toBe(false);
    expect(together([s('BN', 'BROOKFIELD CORP', 1, { cusip: '11271J107' }), s('BAM', 'BROOKFIELD-A', 1, { cusip: '113004105' })], 0, 1)).toBe(false);
  });
  it('never joins funds by issuer: every ETF of one trust shares it', () => {
    const list = [s('IVV', 'ISHARES CORE S&P 500', 1, { cusip: '464287200', fund: true }), s('IWM', 'ISHARES RUSSELL 2000', 1, { cusip: '464287655', fund: true })];
    expect(together(list, 0, 1)).toBe(false);
  });
  it('only joins equity issues (a letter in the issue number is debt or another kind)', () => {
    expect(together([s('XYZ', 'X CORP', 1, { cusip: '98765A101' }), s('X BOND', 'X CORP', 1, { cusip: '98765AAB2', named: true })], 0, 1)).toBe(false);
  });
});

describe('R3: same symbol', () => {
  it('joins sightings taken at their word (no ISIN, or a US one)', () => {
    const list = [s('AAPL', 'Apple Inc', 100), s('AAPL', 'Apple', 7), s('AAPL', 'APPLE INC', 50, { isin: 'US0378331005' })];
    expect(rows(list)).toEqual([['AAPL', 'Apple Inc', [], 157]]);
  });
  it('joins a direct holding to a foreign-domiciled fund row when the names agree (ACN, IE ISIN)', () => {
    const list = [s('ACN', 'ACCENTURE PLC IRELAND SHS CLASS A', 100), s('ACN', 'ACCENTURE PLC-A', 400, { isin: 'IE00B4BNMY34' })];
    expect(rows(list)).toEqual([['ACN', 'ACCENTURE PLC-A', [], 500]]);
  });
  it('keeps two companies under one exchange code apart (BN: Brookfield, Danone)', () => {
    const list = [
      s('BN', 'BROOKFIELD CORP', 65, { isin: 'CA11271J1075' }),
      s('BN', 'DANONE', 38, { isin: 'FR0000120644' }),
      s('BN', 'Brookfield Corp', 20), // held directly
    ];
    expect(rows(list)).toEqual([['BN', 'BROOKFIELD CORP', [], 85], ['BN', 'DANONE', [], 38]]);
  });
  it('keeps 1211 apart: BYD and Saudi Arabian Mining', () => {
    const list = [s('1211', 'BYD CO LTD-H', 100, { isin: 'CNE100000296' }), s('1211', 'SAUDI ARABIAN MI', 50, { isin: 'SA123GA0ITH7' })];
    expect(together(list, 0, 1)).toBe(false);
  });
  it('keeps a US ticker apart from a foreign code that collides with it (ALE: Allete, Allegro.eu)', () => {
    const list = [s('ALE', 'ALLETE INC', 30), s('ALE', 'ALLETE INC', 20, { isin: 'US0185223007' }), s('ALE', 'Allegro.eu SA', 60, { isin: 'LU2237380790' })];
    expect(rows(list)).toEqual([['ALE', 'ALLETE INC', [], 50], ['ALE', 'Allegro.eu SA', [], 60]]);
  });
  it('keeps a foreign code apart from a US ticker when both carry identifiers and only the lossy names agree', () => {
    // Merck KGaA's normalized name starts with Merck & Co's; EQT AB and EQT
    // Corp both normalize to EQT; NEXT is a prefix of NEXTDC and NEXTPOWER.
    expect(rows([s('MRK', 'MERCK & CO', 900, { isin: 'US58933Y1055' }), s('MRK', 'MERCK KGAA', 40, { isin: 'DE0006599905' })]))
      .toEqual([['MRK', 'MERCK & CO', [], 900], ['MRK', 'MERCK KGAA', [], 40]]);
    expect(together([s('EQT', 'EQT CORP', 1, { isin: 'US26884L1098' }), s('EQT', 'EQT AB', 1, { isin: 'SE0012853455' })], 0, 1)).toBe(false);
    const nxt = [s('NXT', 'NEXTPOWER INC', 1, { isin: 'US65290E1010' }), s('NXT', 'NEXT PLC', 1, { isin: 'GB0032089863' }), s('NXT', 'NEXTDC LTD', 1, { isin: 'AU000000NXT8' })];
    expect(rows(nxt)).toHaveLength(3);
    // The same company under its ADR ticker, local share and ADR, still joins.
    expect(together([s('IBN', 'ICICI Bank Ltd', 1, { isin: 'INE090A01021' }), s('IBN', 'ICICI BANK LTD.', 1, { isin: 'US45104G1040' })], 0, 1)).toBe(true);
  });
  it('treats symbols case- and space-insensitively', () => {
    expect(together([s('aapl ', 'Apple', 1), s('AAPL', 'Apple', 1)], 0, 1)).toBe(true);
  });
});

describe('R4: share classes under one ticker root, one country, one name', () => {
  it('reads the ticker shapes it is meant for, and no others', () => {
    expect(shareClassTicker('INVE-A')).toEqual({ root: 'INVE', cls: 'A' });
    expect(shareClassTicker('maersk-b')).toEqual({ root: 'MAERSK', cls: 'B' });
    expect(shareClassTicker('BRK.B')).toEqual({ root: 'BRK', cls: 'B' });
    expect(shareClassTicker('BBDC4')).toEqual({ root: 'BBDC', cls: '4' });
    expect(shareClassTicker('TAEE11')).toEqual({ root: 'TAEE', cls: '11' });
    for (const t of ['857', '601857', 'ITUB', 'SIE', 'INVE-D', 'AB1', 'ABCDE3', 'BBDC9', 'BRK-AB']) expect(shareClassTicker(t)).toBeNull();
  });
  it('drops only the share-class words at the end of a name', () => {
    expect(shareClassBaseName('INVESTOR AB-A')).toBe('INVESTORAB');
    expect(shareClassBaseName('Investor AB Class B')).toBe('INVESTORAB');
    expect(shareClassBaseName('BRADESCO SA-PREF')).toBe('BRADESCOSA');
    expect(shareClassBaseName('Itau Unibanco Holding SA PN')).toBe('ITAUUNIBANCOHOLDINGSA');
    expect(shareClassBaseName('Foo Corp Ser. B')).toBe('FOOCORP');
    // Legal forms stay: they are how Titan Co and Titan SA come to look alike.
    expect(shareClassBaseName('Titan SA')).toBe('TITANSA');
    expect(shareClassBaseName('A')).toBe('');
  });
  // The pairs the sanity test found as separate rows, as Vanguard lists them.
  const pairs: [Sighting, Sighting][] = [
    [s('INVE-B', 'INVESTOR AB-B', 61.94, { isin: 'SE0015811963', cusip: 'W5R777115' }), s('INVE-A', 'INVESTOR AB-A', 17.21, { isin: 'SE0015811955' })],
    [s('ATCO-A', 'ATLAS COPCO-A', 37.85, { isin: 'SE0017486889' }), s('ATCO-B', 'ATLAS COPCO-B', 17.21, { isin: 'SE0017486897' })],
    [s('EPI-A', 'EPIROC AB-A', 10.32, { isin: 'SE0015658109', cusip: 'BDZV11902' }), s('EPI-B', 'EPIROC AB-B', 6.88, { isin: 'SE0015658117' })],
    [s('MAERSK-B', 'AP MOLLER-B', 6.88, { isin: 'DK0010244508' }), s('MAERSK-A', 'AP MOLLER-A', 6.88, { isin: 'DK0010244425' })],
    [s('SSAB-B', 'SSAB-B', 3.44, { isin: 'SE0000120669' }), s('SSAB-A', 'SSAB-A', 3.44, { isin: 'SE0000171100' })],
    [s('INDU-C', 'INDUSTRIVARDEN-C', 6.88, { isin: 'SE0000107203' }), s('INDU-A', 'INDUSTRIVARDEN-A', 3.44, { isin: 'SE0000190126' })],
    // Brazil's common and preferred, with no shared code in either sighting.
    [s('BBDC4', 'BRADESCO SA-PREF', 10.32, { isin: 'BRBBDCACNPR8' }), s('BBDC3', 'BRADESCO SA', 3.44, { isin: 'BRBBDCACNOR1' })],
  ];
  it.each(pairs.map(p => [p[0].symbol, p[1].symbol, p] as const))('joins %s and %s into one row', (_a, _b, p) => {
    const r = rows(p);
    expect(r).toHaveLength(1);
    expect(r[0][2]).toHaveLength(1); // the other class is listed as an alias
  });
  it('leaves a pair alone when the names differ in any other way', () => {
    // Vanguard cuts names at 16 characters: "ITAU UNIBAN-PREF" is not "ITAU UNIBANCO".
    expect(together([s('ITUB4', 'ITAU UNIBAN-PREF', 31, { isin: 'BRITUBACNPR1' }), s('ITUB3', 'ITAU UNIBANCO', 3, { isin: 'BRITUBACNOR4' })], 0, 1)).toBe(false);
    // Two unrelated companies whose tickers differ by a letter after a hyphen.
    expect(together([s('NOVA-A', 'NOVA BANK-A', 5, { isin: 'SE0000000011' }), s('NOVA-B', 'NOVA MINING-B', 5, { isin: 'SE0000000029' })], 0, 1)).toBe(false);
    expect(together([s('LUND-B', 'LUNDBERGFORETAGEN-B', 5, { isin: 'SE0000108847' }), s('LUND-A', 'LUNDIN GOLD-A', 5, { isin: 'SE0000000037' })], 0, 1)).toBe(false);
  });
  it('leaves a pair alone across countries, without an ISIN, or when one side is a fund', () => {
    expect(together([s('ABC-A', 'ABC AB-A', 5, { isin: 'SE0000000045' }), s('ABC-B', 'ABC AB-B', 5, { isin: 'DK0000000052' })], 0, 1)).toBe(false);
    expect(together([s('ABC-A', 'ABC AB-A', 5), s('ABC-B', 'ABC AB-B', 5, { isin: 'SE0000000045' })], 0, 1)).toBe(false);
    expect(together([s('ABC-A', 'ABC AB-A', 5, { isin: 'SE0000000060', fund: true }), s('ABC-B', 'ABC AB-B', 5, { isin: 'SE0000000045' })], 0, 1)).toBe(false);
  });
  it("leaves PetroChina's H and A shares apart: 857 and 601857 are not one root", () => {
    expect(together([s('857', 'PETROCHINA-H', 24, { isin: 'CNE1000003W8' }), s('601857', 'PETROCHINA CO-A', 3, { isin: 'CNE1000007Q1' })], 0, 1)).toBe(false);
  });
  it('keeps the companies the sanity test listed apart', () => {
    const list = [
      s('TITAN', 'Titan Co Ltd', 10, { isin: 'INE280A01028' }), s('TITAN', 'Titan SA', 5, { isin: 'BE0974338700' }),
      s('SIE', 'SIEMENS AG-REG', 10, { isin: 'DE0007236101' }), s('SIEMENS', 'Siemens Ltd', 5, { isin: 'INE003A01024' }),
      s('CL', 'Colgate-Palmolive Co', 10, { isin: 'US1941621039' }), s('COLPAL', 'Colgate-Palmolive (India) Ltd', 5, { isin: 'INE259A01022' }),
      s('APA', 'APA Corp', 10, { isin: 'US03743Q1085' }), s('APA', 'APA GROUP', 5, { isin: 'AU000000APA1' }),
      s('BN', 'Brookfield Corp', 10, { isin: 'CA11271J1075' }), s('BAM', 'Brookfield Asset Management Ltd', 5, { isin: 'CA1130041058' }),
    ];
    expect(rows(list)).toHaveLength(list.length);
  });
});

describe('named sightings (the symbol is a company name)', () => {
  it('take the ticker of the company their identifier links to', () => {
    const list = [
      s('TAIWAN SEMICONDUCTOR MANUFACTURING', 'TAIWAN SEMICONDUCTOR MANUFACTURING', 500, { isin: 'TW0002330008', named: true }),
      s('2330', 'TSMC', 100, { isin: 'TW0002330008' }),
    ];
    expect(rows(list)).toEqual([['2330', 'TSMC', [], 600]]);
  });
  it('without an identifier, join by the same normalized name, as before', () => {
    const list = [s('BERKSHIRE HATHAWAY', 'BERKSHIRE HATHAWAY INC-CL B', 10, { named: true }), s('BERKSHIRE HATHAWAY', 'Berkshire Hathaway Inc', 30, { named: true })];
    expect(rows(list)).toEqual([['BERKSHIRE HATHAWAY', 'Berkshire Hathaway Inc', [], 40]]);
  });
  it('never meet a ticker that happens to be spelled like the name', () => {
    expect(together([s('META', 'META', 1, { named: true }), s('META', 'Meta Platforms', 1)], 0, 1)).toBe(false);
  });
  it('join each other by name-symbol even across share classes (Petrobras common and preferred)', () => {
    const list = [
      s('PETR4', 'PETROBRAS-PREF', 34, { isin: 'BRPETRACNPR6' }),
      s('PETR3', 'PETROBRAS', 31, { isin: 'BRPETRACNOR9' }),
      s('PETROLEO BRASILEIRO PETROBRAS', 'Petroleo Brasileiro SA', 173, { isin: 'BRPETRACNPR6', named: true }),
      s('PETROLEO BRASILEIRO PETROBRAS', 'Petroleo Brasileiro SA', 170, { isin: 'BRPETRACNOR9', named: true }),
    ];
    // A real ticker is shown even though the name keys carry more weight.
    expect(rows(list)).toEqual([['PETR4', 'PETROBRAS-PREF', ['PETR3'], 408]]);
  });
  it('do not join two insurers whose names only key alike (New China Life, China Life)', () => {
    const list = [
      s('CHINA LIFE INSURANCE', 'China Life Insurance Co Ltd', 80, { isin: 'CNE1000002L3', named: true }),
      s('CHINA LIFE INSURANCE', 'New China Life Insurance Co Ltd', 20, { isin: 'CNE100001922', named: true }),
      s('2628', 'CHINA LIFE-H', 30, { isin: 'CNE1000002L3' }),
      s('1336', 'NEW CHINA LIFE-H', 10, { isin: 'CNE100001922' }),
    ];
    expect(rows(list)).toEqual([['2628', 'CHINA LIFE-H', [], 110], ['1336', 'NEW CHINA LIFE-H', [], 30]]);
  });
  it('do not join two companies from different countries under one name key (Titan)', () => {
    const list = [
      s('TITAN', 'Titan Co Ltd', 10, { isin: 'INE280A01028', named: true }),
      s('TITAN', 'Titan SA', 5, { isin: 'BE0974338700', named: true }),
    ];
    expect(together(list, 0, 1)).toBe(false);
    // The same name from the same country is one issuer's two lines of shares.
    expect(together([
      s('SAMSUNG ELECTRONICS', 'Samsung Electronics Co Ltd', 10, { isin: 'KR7005930003', named: true }),
      s('SAMSUNG ELECTRONICS', 'SAMSUNG ELECTRONICS CO., LTD.', 5, { isin: 'KR7005931001', named: true }),
    ], 0, 1)).toBe(true);
  });
  it('join a local share and its US ADR under the very same issuer name', () => {
    const list = [
      s('FOMENTO ECONOMICO MEXICANO SAB DE CV', 'Fomento Economico Mexicano SAB de CV', 10, { isin: 'MXP320321310', named: true }),
      s('FOMENTO ECONOMICO MEXICANO SAB DE CV', 'Fomento Economico Mexicano SAB de CV', 5, { isin: 'US3444191064', cusip: '344419106', named: true }),
    ];
    expect(together(list, 0, 1)).toBe(true);
    // …but a US ISIN is no licence for a different name.
    expect(together([
      s('CHINA LIFE INSURANCE', 'China Life Insurance Co Ltd', 1, { isin: 'CNE1000002L3', named: true }),
      s('CHINA LIFE INSURANCE', 'New China Life Insurance Co Ltd', 1, { isin: 'US0000000001', named: true }),
    ], 0, 1)).toBe(false);
  });
  it('without an identifier on one side, still join by the name key', () => {
    const list = [s('TITAN', 'Titan Co Ltd', 10, { isin: 'INE280A01028', named: true }), s('TITAN', 'TITAN CO', 5, { named: true })];
    expect(together(list, 0, 1)).toBe(true);
  });
});

describe('display', () => {
  it('prefers a ticker taken at its word over a possible local code, then a letter over a digit', () => {
    // HDB seen on a direct holding beats the heavier Indian code.
    const list = [s('HDFCBANK', 'HDFC BANK LTD', 900, { isin: 'INE040A01034' }), s('HDB', 'HDFC Bank Ltd', 10), s('HDB', 'HDFC Bank Ltd', 5, { isin: 'INE040A01034' })];
    expect(rows(list)[0].slice(0, 3)).toEqual(['HDB', 'HDFC Bank Ltd', ['HDFCBANK']]);
    // Both local: a letter beats a digit regardless of weight.
    expect(rows([s('000660', 'SK HYNIX INC', 465, { isin: 'KR7000660001' }), s('SKHY', 'SK hynix Inc', 2, { isin: 'KR7000660001' })])[0][0]).toBe('SKHY');
  });
  it('then the heaviest, then alphabetical — whatever order the sources arrive in', () => {
    const list = [
      s('BBB', 'Co', 5, { isin: 'GB0000000001' }), s('AAA', 'Co', 5, { isin: 'GB0000000001' }),
      s('CCC', 'Co', 7, { isin: 'GB0000000001' }), s('CCC', 'Co too', 1, { isin: 'GB0000000001' }),
    ];
    const forward = rows(list), backward = rows([...list].reverse());
    expect(forward).toEqual([['CCC', 'Co', ['AAA', 'BBB'], 18]]);
    expect(backward).toEqual(forward);
    expect(rows(list.slice(0, 2))[0][0]).toBe('AAA');
  });
  it('lists the other tickers heaviest first, each once, never the shown one or a name key', () => {
    const list = [
      s('GOOGL', 'ALPHABET INC-A', 40, { isin: 'US02079K3059' }),
      s('GOOG', 'ALPHABET INC-C', 30, { isin: 'US02079K1079' }),
      s('GOOG', 'ALPHABET INC-C', 30, { isin: 'US02079K1079' }),
      s('ALPHABET', 'ALPHABET INC', 50, { isin: 'US02079K1079', named: true }),
    ];
    // GOOG outweighs GOOGL here, so GOOG is shown.
    expect(rows(list)).toEqual([['GOOG', 'ALPHABET INC-C', ['GOOGL'], 150]]);
  });
  it('numbers groups in order of their first sighting', () => {
    const { groupOf, companies } = resolveCompanies([s('B', 'B', 1), s('A', 'A', 1), s('B', 'B', 1)]);
    expect(groupOf).toEqual([0, 1, 0]);
    expect(companies.map(c => c.symbol)).toEqual(['B', 'A']);
  });
  it('handles no sightings', () => {
    expect(resolveCompanies([])).toEqual({ groupOf: [], companies: [] });
  });
});
