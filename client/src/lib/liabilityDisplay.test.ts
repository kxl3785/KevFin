import { describe, it, expect } from 'vitest';
import { aprLabel, paymentLabel, debtNote, totalOwed, localTodayIso, LIABILITY_OPTIONS } from './liabilityDisplay.ts';
import { fmtMoney } from './format.ts';

const money = (n: number) => fmtMoney(n);
const today = '2026-11-28';

describe('debt chips', () => {
  it('reads an APR and a monthly payment, or nothing', () => {
    expect(aprLabel(6.4)).toBe('6.4% APR');
    expect(aprLabel(0)).toBe('0% APR');
    expect(aprLabel(null)).toBeNull();
    expect(paymentLabel(412, money)).toBe('$412/mo');
    expect(paymentLabel(0, money)).toBeNull();
    expect(paymentLabel(null, money)).toBeNull();
  });

  it('offers the eight types by name', () => {
    expect(LIABILITY_OPTIONS.map(o => o.label)).toEqual(
      ['Car loan', 'Student loan', 'Personal loan', 'Credit card', 'Medical bill', 'Taxes owed', 'Family or friend', 'Other']);
  });
});

describe('debtNote', () => {
  it('says when a paid debt ends and the interest still to pay', () => {
    // $14,200 at 5.9% with $412 a month: 38 payments, about $1,397 of interest.
    expect(debtNote({ balance: 14_200, interest_rate: 5.9, monthly_payment: 412 }, today, money)).toEqual({
      tone: 'muted', text: 'Paid off Jan 2030 · $1,397 interest to go · balance updates itself each month',
    });
    expect(debtNote({ balance: 1_200, interest_rate: null, monthly_payment: 100 }, today, money).text)
      .toBe('Paid off Nov 2027 · no interest · balance updates itself each month');
  });

  it('warns when the payment does not cover the interest', () => {
    // $10,000 at 7%: $58 of interest a month; $40 a month falls short.
    expect(debtNote({ balance: 10_000, interest_rate: 7, monthly_payment: 40 }, today, money)).toEqual({
      tone: 'warn', text: "This payment doesn't cover the interest ($58 a month), so the balance grows.",
    });
  });

  it('asks for a payment when there is none, and says when nothing is owed', () => {
    expect(debtNote({ balance: 2_500, interest_rate: null, monthly_payment: null }, today, money))
      .toEqual({ tone: 'muted', text: 'Add a monthly payment and the Forecast will pay this down.' });
    expect(debtNote({ balance: 0, interest_rate: 5, monthly_payment: 100 }, today, money).text).toBe('Paid off.');
  });

  it('masks amounts through the page formatter', () => {
    expect(debtNote({ balance: 14_200, interest_rate: 5.9, monthly_payment: 412 }, today, () => '••••').text)
      .toContain('•••• interest to go');
  });
});

describe('totalOwed', () => {
  it('adds what is owed', () => {
    expect(totalOwed([{ balance: 14_200 }, { balance: 2_500 }, { balance: 0 }])).toBe(16_700);
    expect(totalOwed([])).toBe(0);
  });
  it('dates today by the local calendar', () => {
    expect(localTodayIso(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
