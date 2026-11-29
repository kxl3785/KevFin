import { describe, it, expect } from 'vitest';
import { parseManualEntry, NEGATIVE_ASSET_MESSAGE } from './assets.js';

const asset = { kind: 'asset', value: 4_000, interest_rate: null };
const debt = { kind: 'liability', value: -9_000, interest_rate: 5 };

describe('parseManualEntry: creating', () => {
  it('creates an asset by default', () => {
    expect(parseManualEntry({ name: 'Savings bonds', value: 4000, category: 'banking' }, null)).toEqual({
      fields: { name: 'Savings bonds', kind: 'asset', interest_rate: null, value: 4000, category: 'banking' },
      resetAnchor: false,
    });
  });

  it('files a negative value with no kind as a liability (document import, the assistant)', () => {
    expect(parseManualEntry({ name: 'Old loan', value: -2500 }, null)).toEqual({
      fields: { name: 'Old loan', kind: 'liability', interest_rate: null, value: -2500, liability_type: 'other', category: 'other' },
      resetAnchor: true,
    });
  });

  it('stores a liability as -abs(balance) with its type, APR and payment', () => {
    const r = parseManualEntry({ name: 'Car loan', kind: 'liability', balance: 14200, interest_rate: 5.9, monthly_payment: 412, liability_type: 'auto_loan' }, null);
    expect(r).toMatchObject({ fields: { kind: 'liability', value: -14200, interest_rate: 5.9, monthly_payment: 412, liability_type: 'auto_loan' }, resetAnchor: true });
    // Either sign of balance means the amount owed.
    expect(parseManualEntry({ name: 'x', kind: 'liability', balance: -300 }, null)).toMatchObject({ fields: { value: -300 } });
    // An unknown type falls back to Other, as an unknown category does.
    expect(parseManualEntry({ name: 'x', kind: 'liability', balance: 1, liability_type: 'yacht' }, null)).toMatchObject({ fields: { liability_type: 'other' } });
  });

  it('refuses a negative asset, a negative APR or payment, and junk numbers', () => {
    expect(parseManualEntry({ name: 'x', kind: 'asset', value: -5 }, null)).toEqual({ error: NEGATIVE_ASSET_MESSAGE });
    expect(parseManualEntry({ name: 'x', kind: 'liability', balance: 5, interest_rate: -1 }, null)).toHaveProperty('error');
    expect(parseManualEntry({ name: 'x', kind: 'liability', balance: 5, monthly_payment: -10 }, null)).toHaveProperty('error');
    expect(parseManualEntry({ name: 'x', kind: 'liability', balance: 5, monthly_payment: 'lots' }, null)).toHaveProperty('error');
    expect(parseManualEntry({ name: 'x', value: 'abc' }, null)).toHaveProperty('error');
    expect(parseManualEntry({ name: 'x', value: Infinity }, null)).toHaveProperty('error');
    expect(parseManualEntry({ name: 'x', kind: 'debt' }, null)).toHaveProperty('error');
    expect(parseManualEntry({ value: 5 }, null)).toEqual({ error: 'name required' });
  });
});

describe('parseManualEntry: editing', () => {
  it('refuses to make an asset negative', () => {
    expect(parseManualEntry({ value: -100 }, asset)).toEqual({ error: NEGATIVE_ASSET_MESSAGE });
    expect(parseManualEntry({ value: 4500 }, asset)).toEqual({ fields: { value: 4500 }, resetAnchor: false });
  });

  it("takes a liability's balance as a positive figure and restarts its pay-down", () => {
    expect(parseManualEntry({ balance: 8_500 }, debt)).toEqual({ fields: { value: -8500 }, resetAnchor: true });
    expect(parseManualEntry({ value: 8_500 }, debt)).toEqual({ fields: { value: -8500 }, resetAnchor: true });
    expect(parseManualEntry({ interest_rate: 4.5 }, debt)).toEqual({ fields: { interest_rate: 4.5 }, resetAnchor: true });
    expect(parseManualEntry({ monthly_payment: null }, debt)).toEqual({ fields: { monthly_payment: null }, resetAnchor: true });
  });

  it('leaves the anchor alone for a rename or a new type', () => {
    expect(parseManualEntry({ name: 'Truck loan', liability_type: 'auto_loan' }, debt)).toEqual({
      fields: { name: 'Truck loan', liability_type: 'auto_loan' }, resetAnchor: false,
    });
  });

  it('changes kind, keeping the amount', () => {
    expect(parseManualEntry({ kind: 'liability' }, asset)).toEqual({
      fields: { kind: 'liability', value: -4000, liability_type: 'other' }, resetAnchor: true,
    });
    expect(parseManualEntry({ kind: 'asset' }, debt)).toEqual({ fields: { kind: 'asset', value: 9000 }, resetAnchor: false });
  });
});
