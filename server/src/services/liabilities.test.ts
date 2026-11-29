import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { balanceAfterMonths, monthsBetween } from '../shared/liability.js';

// A liability with a monthly payment pays its stored balance down on schedule,
// from the anchor its last edit set (services/liabilities.ts).
let dir: string;
let closeDb: () => void;
let db: Database.Database;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kevfin-liabilities-'));
  process.env.DB_PATH = join(dir, 'test.db');
  vi.resetModules();
  const schema = await import('../db/schema.js');
  ({ closeDb } = schema);
  db = schema.getDb();
}, 60_000);

afterEach(() => { closeDb(); rmSync(dir, { recursive: true, force: true }); });

type Row = { value: number; paydown_balance: number | null; paydown_from: string | null };
const row = (id: number) => db.prepare('SELECT value, paydown_balance, paydown_from FROM manual_assets WHERE id = ?').get(id) as Row;
// A made-up car loan, entered as the Dashboard would.
async function addLoan(fields: { balance: number; apr: number | null; payment: number | null }) {
  const { saveManualEntry } = await import('./assetEdits.js');
  return saveManualEntry(null, {
    name: 'Car loan', kind: 'liability', liability_type: 'auto_loan', category: 'other',
    value: -fields.balance, interest_rate: fields.apr, monthly_payment: fields.payment,
  }, true);
}
const isoMonthsBefore = (iso: string, months: number) => {
  const [y, m] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 - months, 1)); // the 1st, so every month has the day
  return t.toISOString().slice(0, 10);
};

describe('applyLiabilityPaydown', () => {
  it('three months on, the stored balance is what the schedule says', async () => {
    const id = await addLoan({ balance: 14_200, apr: 5.9, payment: 412 });
    const { todayIso } = await import('./assetEdits.js');
    expect(row(id)).toEqual({ value: -14_200, paydown_balance: 14_200, paydown_from: todayIso() });
    db.prepare("UPDATE manual_assets SET paydown_from = '2026-01-15' WHERE id = ?").run(id);
    const { applyLiabilityPaydown } = await import('./liabilities.js');
    const later = '2026-04-15';
    expect(monthsBetween('2026-01-15', later)).toBe(3);
    applyLiabilityPaydown(later);
    const expected = balanceAfterMonths(14_200, 5.9, 412, 3);
    expect(row(id).value).toBeCloseTo(-expected, 2);
    expect(row(id).value).toBeGreaterThan(-14_200 + 3 * 412 - 300); // ~$1,030 of principal
    // Same day again: nothing changes.
    applyLiabilityPaydown(later);
    expect(row(id).value).toBeCloseTo(-expected, 2);
  });

  it('editing the balance (or the APR or payment) resets the anchor to the balance now, today', async () => {
    const id = await addLoan({ balance: 14_200, apr: 5.9, payment: 412 });
    db.prepare("UPDATE manual_assets SET paydown_from = '2025-01-15' WHERE id = ?").run(id);
    const { setManualAssetValue, saveManualEntry, todayIso } = await import('./assetEdits.js');
    setManualAssetValue(id, 9_000); // a positive balance owed
    expect(row(id)).toEqual({ value: -9_000, paydown_balance: 9_000, paydown_from: todayIso() });

    db.prepare("UPDATE manual_assets SET paydown_from = '2025-01-15' WHERE id = ?").run(id);
    const { parseManualEntry } = await import('../routes/assets.js');
    const parsed = parseManualEntry({ monthly_payment: 500 }, { kind: 'liability', value: -9_000, interest_rate: 5.9 });
    if ('error' in parsed) throw new Error(parsed.error);
    saveManualEntry(id, parsed.fields, parsed.resetAnchor);
    expect(row(id).paydown_from).toBe(todayIso());
  });

  it('never touches a liability without a payment', async () => {
    const id = await addLoan({ balance: 3_000, apr: 9, payment: null });
    const zero = await addLoan({ balance: 2_000, apr: 9, payment: 0 });
    const { applyLiabilityPaydown } = await import('./liabilities.js');
    applyLiabilityPaydown('2040-01-01');
    expect(row(id).value).toBe(-3_000);
    expect(row(zero).value).toBe(-2_000);
  });

  it('moves the net-worth snapshot with it', async () => {
    db.prepare("INSERT INTO accounts (id, org_name, name, balance, category) VALUES ('a1', 'Bank', 'Checking', 50000, 'banking')").run();
    const id = await addLoan({ balance: 14_200, apr: 5.9, payment: 412 });
    const { takeSnapshot } = await import('./netWorth.js');
    const { todayIso } = await import('./assetEdits.js');
    const today = todayIso();
    const from = isoMonthsBefore(today, 3);
    db.prepare('UPDATE manual_assets SET paydown_from = ? WHERE id = ?').run(from, id);
    takeSnapshot();
    const owed = Math.round(balanceAfterMonths(14_200, 5.9, 412, monthsBetween(from, today)) * 100) / 100;
    expect(monthsBetween(from, today)).toBe(3);
    const snap = db.prepare('SELECT accounts_total, net_worth FROM net_worth_snapshots WHERE date = ?').get(today) as { accounts_total: number; net_worth: number };
    expect(snap.accounts_total).toBeCloseTo(50_000 - owed, 2);
    expect(snap.net_worth).toBeCloseTo(50_000 - owed, 2);
    expect(owed).toBeLessThan(14_200);
  });
});
