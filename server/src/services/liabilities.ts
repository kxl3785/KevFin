import { getDb } from '../db/schema.js';
import { balanceAfterMonths, monthsBetween } from '../shared/liability.js';
import { todayIso } from './assetEdits.js';

/**
 * Pay every manual liability with a monthly payment down to where its schedule
 * says it is today, the way an amortized mortgage already follows its schedule
 * (services/mortgage.ts): the balance owed on its anchor (`paydown_balance` on
 * `paydown_from`, reset whenever the user sets the balance, APR or payment),
 * less the payments that have fallen due since, with interest at its APR
 * (shared/liability.ts). Run at the start of every snapshot, so net worth, the
 * Dashboard and the history chart stay true without the balance being retyped.
 * A liability without a payment (or without an anchor) keeps what the user typed.
 * `updated_at` is left alone: it says when the user last edited the entry.
 */
export function applyLiabilityPaydown(today: string = todayIso()): void {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, value, interest_rate, monthly_payment, paydown_balance, paydown_from FROM manual_assets
    WHERE kind = 'liability' AND monthly_payment > 0 AND paydown_balance IS NOT NULL AND paydown_from IS NOT NULL
  `).all() as { id: number; value: number; interest_rate: number | null; monthly_payment: number; paydown_balance: number; paydown_from: string }[];
  const update = db.prepare('UPDATE manual_assets SET value = ? WHERE id = ?');
  for (const r of rows) {
    const owed = balanceAfterMonths(r.paydown_balance, r.interest_rate, r.monthly_payment, monthsBetween(r.paydown_from, today));
    const value = -Math.round(owed * 100) / 100 || 0; // cents, as a mortgage balance is; never −0
    if (value !== r.value) update.run(value, r.id);
  }
}
