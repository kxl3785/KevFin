import { describe, it, expect } from 'vitest';
import { displayName, isAllCaps } from './nameCase.ts';

describe('displayName', () => {
  it('title-cases names that arrive in all caps', () => {
    expect(displayName('ALPHABET INC-A')).toBe('Alphabet Inc-A');
    expect(displayName('AMAZON.COM INC')).toBe('Amazon.com Inc');
    expect(displayName('BROADCOM INC')).toBe('Broadcom Inc');
    expect(displayName('TAIWAN SEMICONDUCTOR MANUFACTURING CO LTD')).toBe('Taiwan Semiconductor Manufacturing Co Ltd');
    expect(displayName('BERKSHIRE HATHAWAY INC-CL B')).toBe('Berkshire Hathaway Inc-Cl B');
  });

  it('leaves names that are already mixed case alone', () => {
    expect(displayName('Apple Inc')).toBe('Apple Inc');
    expect(displayName('iShares Core S&P 500 ETF')).toBe('iShares Core S&P 500 ETF');
    expect(displayName('JPMorgan Chase & Co')).toBe('JPMorgan Chase & Co');
  });

  it('leaves tickers alone', () => {
    for (const t of ['VTI', 'BRK.B', 'GOOGL', '2330', 'BF-B', 'SPY']) expect(displayName(t)).toBe(t);
  });

  it('keeps acronyms and initials inside a name', () => {
    expect(displayName('AT&T INC')).toBe('AT&T Inc');
    expect(displayName('VANGUARD TOTAL STOCK MARKET ETF')).toBe('Vanguard Total Stock Market ETF');
    expect(displayName('ISHARES MSCI USA ESG SELECT ETF')).toBe('Ishares MSCI USA ESG Select ETF');
    expect(displayName('SPDR S&P 500 ETF TRUST')).toBe('SPDR S&P 500 ETF Trust');
    expect(displayName('3M CO')).toBe('3M Co');
    expect(displayName('U.S. TREASURY NOTE')).toBe('U.S. Treasury Note');
    expect(displayName('ASML HOLDING NV')).toBe('Asml Holding NV');
    expect(displayName('ALPHABET INC CLASS A')).toBe('Alphabet Inc Class A');
  });

  it('lowers joining words except at the start', () => {
    expect(displayName('BANK OF AMERICA CORP')).toBe('Bank of America Corp');
    expect(displayName('THE HOME DEPOT INC')).toBe('The Home Depot Inc');
    expect(displayName("MOODY'S CORP")).toBe("Moody's Corp");
  });

  it('is safe on empty and odd input', () => {
    expect(displayName('')).toBe('');
    expect(displayName('— non-equity —')).toBe('— non-equity —');
    expect(isAllCaps('123')).toBe(false);
  });
});
