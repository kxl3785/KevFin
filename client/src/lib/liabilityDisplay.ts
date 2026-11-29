// The words on the Dashboard's "Manual liabilities" card: each debt's APR and
// payment chips, the one line under it saying when it is paid off (or why it
// never will be), and the card's total. The schedule itself is the shared one
// (server/src/shared/liability.ts) the server pays the stored balance down by,
// so the payoff here is the payoff the balance will actually follow. Pure, with
// the page's money formatter passed in (it masks amounts in privacy mode).

import { payoff, monthAfter, LIABILITY_TYPES, LIABILITY_TYPE_LABELS, type LiabilityType } from '@shared/liability';
import type { ManualLiability } from '@shared/apiTypes';
import { fmtMonth } from './format.ts';

type Money = (n: number) => string;

/** The type select's options. */
export const LIABILITY_OPTIONS: { value: LiabilityType; label: string }[] =
  LIABILITY_TYPES.map(t => ({ value: t, label: LIABILITY_TYPE_LABELS[t] }));

/** "6.4% APR", or null when no APR is set. */
export function aprLabel(rate: number | null): string | null {
  return rate != null && Number.isFinite(rate) ? `${rate}% APR` : null;
}

/** "$412/mo", or null when no payment is set. */
export function paymentLabel(payment: number | null, money: Money): string | null {
  return payment != null && payment > 0 ? `${money(payment)}/mo` : null;
}

export interface DebtNote { tone: 'muted' | 'warn'; text: string }

/**
 * The line under a debt. With a payment: when it is paid off and the interest
 * still to pay ("Paid off Mar 2031 · $2,140 interest to go · balance updates
 * itself each month"), or a warning when the payment doesn't cover the month's
 * interest. Without one: how to have the Forecast pay it down. `todayIso` is the
 * day the balance is as of (the server pays it down to today).
 */
export function debtNote(l: Pick<ManualLiability, 'balance' | 'interest_rate' | 'monthly_payment'>, todayIso: string, money: Money): DebtNote {
  if (!(l.balance > 0)) return { tone: 'muted', text: 'Paid off.' };
  if (!(l.monthly_payment != null && l.monthly_payment > 0)) {
    return { tone: 'muted', text: 'Add a monthly payment and the Forecast will pay this down.' };
  }
  const p = payoff(l.balance, l.interest_rate, l.monthly_payment);
  if (p.kind === 'never') {
    return {
      tone: 'warn',
      text: p.shortfall > 0.005
        ? `This payment doesn't cover the interest (${money(p.monthlyInterest)} a month), so the balance grows.`
        : `This payment only covers the interest (${money(p.monthlyInterest)} a month), so the balance never goes down.`,
    };
  }
  const month = monthAfter(todayIso, p.months);
  const when = month ? `Paid off ${fmtMonth(`${month}-01`)}` : 'Paid off';
  const interest = Math.round(p.interest) > 0 ? ` · ${money(p.interest)} interest to go` : ' · no interest';
  return { tone: 'muted', text: `${when}${interest} · balance updates itself each month` };
}

/** What the card's header shows: everything owed. */
export function totalOwed(list: Pick<ManualLiability, 'balance'>[]): number {
  return list.reduce((t, l) => t + Math.max(0, l.balance), 0);
}

/** Today as a local calendar day, 'YYYY-MM-DD'. */
export function localTodayIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
