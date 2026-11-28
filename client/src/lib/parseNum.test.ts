import { describe, expect, it } from 'vitest';
import { parseNum, parseNumOrNull, parseNumStrict, sqliteUtcToIso } from './parseNum.ts';

describe('parseNumOrNull / parseNum', () => {
  it('tolerates commas, $ and spaces', () => {
    expect(parseNumOrNull('1,500')).toBe(1500);
    expect(parseNumOrNull('$1500')).toBe(1500);
    expect(parseNumOrNull(' $495,000.50 ')).toBe(495000.5);
    expect(parseNumOrNull('-20')).toBe(-20);
  });
  it('scales a k / m / b suffix instead of dropping it', () => {
    expect(parseNumOrNull('15k')).toBe(15000);
    expect(parseNumOrNull('$1.2M')).toBe(1200000);
    expect(parseNumOrNull('1.15m')).toBe(1150000);
    expect(parseNumOrNull('$980 K')).toBe(980000);
    expect(parseNumOrNull('2b')).toBe(2e9);
    expect(parseNumOrNull('-1.5k')).toBe(-1500);
    // A letter that isn't a scale is still ignored, as before.
    expect(parseNumOrNull('12mo')).toBe(12);
    expect(parseNumOrNull('k')).toBeNull();
  });
  it('returns null for blank/unparseable input; parseNum falls back to 0', () => {
    expect(parseNumOrNull('')).toBeNull();
    expect(parseNumOrNull('abc')).toBeNull();
    expect(parseNum('')).toBe(0);
    expect(parseNum('0')).toBe(0);
  });
});

describe('parseNumStrict (the Forecast number boxes)', () => {
  it('reads what the box itself shows and the k / m / b scales', () => {
    expect(parseNumStrict('$71,772')).toBe(71772);
    expect(parseNumStrict('15%')).toBe(15);
    expect(parseNumStrict('72k')).toBe(72000);
    expect(parseNumStrict('-1.5k')).toBe(-1500);
    expect(parseNumStrict('\u22125,000')).toBe(-5000);
    expect(parseNumStrict('.5')).toBe(0.5);
  });
  it('rejects letters instead of dropping them (the tester typed 1e12 and got $112)', () => {
    expect(parseNumOrNull('1e12')).toBe(112); // the lenient reader, unchanged
    expect(parseNumStrict('1e12')).toBeNull();
    expect(parseNumStrict('1e9')).toBeNull();
    expect(parseNumStrict('12mo')).toBeNull();
    expect(parseNumStrict('abc')).toBeNull();
    expect(parseNumStrict('')).toBeNull();
    expect(parseNumStrict('1.2.3')).toBeNull();
  });
});

describe('sqliteUtcToIso', () => {
  it('marks SQLite datetime strings as UTC', () => {
    expect(sqliteUtcToIso('2026-07-03 14:05:09')).toBe('2026-07-03T14:05:09Z');
    expect(new Date(sqliteUtcToIso('2026-07-03 14:05:09')).toISOString()).toBe('2026-07-03T14:05:09.000Z');
  });
  it('leaves ISO and date-only strings alone', () => {
    expect(sqliteUtcToIso('2026-07-03T14:05:09Z')).toBe('2026-07-03T14:05:09Z');
    expect(sqliteUtcToIso('2026-07-03')).toBe('2026-07-03');
  });
});
