import { describe, it, expect } from 'vitest';
import { carryCategoryLabels, carryCategoryPref } from './categoryPrefs.js';

const labels = (pairs: [string, string][]) => new Map(pairs);

describe('carryCategoryLabels', () => {
  // The tester's steps: "Coffee Shops" shown as "Cafes", hidden, then renamed "Coffee".
  const asCafes = labels([['Coffee Shops', 'Cafes'], ['Groceries', 'Groceries'], ['Paychecks', 'Paychecks']]);
  const asCoffee = labels([['Coffee Shops', 'Coffee'], ['Groceries', 'Groceries'], ['Paychecks', 'Paychecks']]);

  it('a hidden category stays hidden under its new name', () => {
    expect(carryCategoryLabels(['Paychecks', 'Cafes'], asCafes, asCoffee)).toEqual(['Paychecks', 'Coffee']);
  });

  it('renaming back carries an added entry too, so no phantom row is left', () => {
    expect(carryCategoryLabels(['Coffee'], asCoffee, asCafes)).toEqual(['Cafes']);
  });

  it('removing a category removes its entries', () => {
    const removed = labels([['Groceries', 'Groceries'], ['Paychecks', 'Paychecks']]);
    expect(carryCategoryLabels(['Cafes', 'Groceries'], asCafes, removed)).toEqual(['Groceries']);
  });

  it('drops a stale label that names no category, and repeats', () => {
    expect(carryCategoryLabels(['Coffee', 'Groceries', 'Groceries'], asCafes, asCafes)).toEqual(['Groceries']);
  });

  it('follows a swap of two names', () => {
    const before = labels([['A', 'One'], ['B', 'Two']]);
    const after = labels([['A', 'Two'], ['B', 'One']]);
    expect(carryCategoryLabels(['One'], before, after)).toEqual(['Two']);
  });
});

describe('carryCategoryPref', () => {
  const before = labels([['Coffee Shops', 'Cafes']]);
  const after = labels([['Coffee Shops', 'Coffee']]);
  it('rewrites the stored JSON, or says nothing changed', () => {
    expect(carryCategoryPref('["Cafes"]', before, after)).toBe('["Coffee"]');
    expect(carryCategoryPref('["Coffee"]', after, after)).toBeNull();
    expect(carryCategoryPref(null, before, after)).toBeNull();
    expect(carryCategoryPref('not json', before, after)).toBeNull();
    expect(carryCategoryPref('{"a":1}', before, after)).toBeNull();
  });
});
