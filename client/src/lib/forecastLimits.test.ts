import { describe, it, expect } from 'vitest';
import { limitRate, limitEarnerAge, limitEndAge, endAgeAfterAges, limitRetireAge, limitUntilAge, limitCollegeStart, contributionWarning } from './forecastLimits.ts';
import { MAX_VOLATILITY } from './forecastConfig.ts';
import { FORECAST_FIELDS } from '@shared/assistantAction';

// The tester's nonsense inputs, each brought to a sensible value with a note.
describe('ages', () => {
  it('an earner is 18 to 100 (a partner aged 10 with a salary)', () => {
    expect(limitEarnerAge(10)).toEqual({ value: 18, note: expect.stringContaining('18') });
    expect(limitEarnerAge(110)).toEqual({ value: 100, note: expect.stringContaining('100') });
    expect(limitEarnerAge(41.6)).toEqual({ value: 42, note: null });
  });
  it('the plan ends after the oldest person’s age and by 120 (plan to 30 or 0 at age 40)', () => {
    expect(limitEndAge(30, 40).value).toBe(41);
    expect(limitEndAge(0, 40).note).toMatch(/41/);
    expect(limitEndAge(150, 40).value).toBe(120);
    expect(limitEndAge(90, 40)).toEqual({ value: 90, note: null });
  });
  it('an age past the plan’s end moves the end (age 95 with the plan to 90)', () => {
    expect(endAgeAfterAges(90, 95)).toEqual({ value: 96, note: 'Plan to age moved to 96' });
    expect(endAgeAfterAges(90, 60)).toEqual({ value: 90, note: null });
  });
  it('retiring before today is allowed; after the plan’s end is clamped (retire at 95, plan to 90)', () => {
    expect(limitRetireAge(30, 90)).toEqual({ value: 30, note: null });
    expect(limitRetireAge(95, 90)).toEqual({ value: 90, note: expect.stringContaining('90') });
  });
  it('an event never ends before it starts (it used to vanish)', () => {
    expect(limitUntilAge(50, 55)).toEqual({ value: 55, note: expect.stringContaining('55') });
    expect(limitUntilAge(60, 55)).toEqual({ value: 60, note: null });
  });
  it('college starts at 16 to 25 (college at kid age 5)', () => {
    expect(limitCollegeStart(5).value).toBe(16);
    expect(limitCollegeStart(30).value).toBe(25);
    expect(limitCollegeStart(18).note).toBeNull();
  });
});

describe('rates', () => {
  it('volatility is 0 to the model’s maximum, which is also the assistant’s', () => {
    expect(FORECAST_FIELDS.volatility.max).toBe(MAX_VOLATILITY);
    expect(limitRate('volatility', -0.1)).toEqual({ value: 0, note: expect.stringContaining('0%') });
    expect(limitRate('volatility', 1.5)).toEqual({ value: MAX_VOLATILITY, note: 'Set to 60%: the most the model uses' });
  });
  it('return, inflation, raise and the flat tax rates have their ranges', () => {
    expect(limitRate('investReturn', 0.5).value).toBe(0.2);
    expect(limitRate('investReturn', -0.2).value).toBe(-0.1);
    expect(limitRate('inflation', 0.2).value).toBe(0.15);
    expect(limitRate('raisePct', 0.6).value).toBe(0.2);
    expect(limitRate('effTaxRate', 1.5).value).toBe(0.6);
    expect(limitRate('retireTaxRate', -0.1).value).toBe(0);
    expect(limitRate('investReturn', 0.07)).toEqual({ value: 0.07, note: null });
  });
});

describe('contribution warnings', () => {
  const L = { k401Employee: 24500, ira: 7500, hsaFamily: 8750 };
  const m = (n: number) => `$${n.toLocaleString('en-US')}`;
  it('warns, without changing it, above the year’s limit (a $50,000 Roth)', () => {
    expect(contributionWarning('roth', 50000, L, 2026, m)).toMatch(/\$24,500/);
    expect(contributionWarning('roth', 10000, L, 2026, m)).toMatch(/Roth IRA limit, \$7,500/);
    expect(contributionWarning('pretax', 30000, L, 2026, m)).toMatch(/401\(k\)/);
    expect(contributionWarning('hsa', 9000, L, 2026, m)).toMatch(/HSA/);
  });
  it('says nothing within the limits or for other accounts', () => {
    expect(contributionWarning('pretax', 24500, L, 2026, m)).toBeNull();
    expect(contributionWarning('roth', 7000, L, 2026, m)).toBeNull();
    expect(contributionWarning('taxable', 1e6, L, 2026, m)).toBeNull();
  });
});
