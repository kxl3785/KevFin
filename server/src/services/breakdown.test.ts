import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';

// GET /api/net-worth/breakdown: manual assets and manual liabilities go out as
// two lists, a debt with its balance owed as a positive number.
let dir: string;
let closeDb: () => void;
let db: Database.Database;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kevfin-breakdown-'));
  process.env.DB_PATH = join(dir, 'test.db');
  vi.resetModules();
  const schema = await import('../db/schema.js');
  ({ closeDb } = schema);
  db = schema.getDb();
}, 60_000);

afterEach(() => { closeDb(); rmSync(dir, { recursive: true, force: true }); });

describe('getCurrentBreakdown', () => {
  it('splits manual entries into assets and liabilities', async () => {
    db.prepare("INSERT INTO manual_assets (name, value, category) VALUES ('Savings bonds', 4000, 'banking')").run();
    db.prepare(`INSERT INTO manual_assets (name, value, kind, liability_type, interest_rate, monthly_payment)
      VALUES ('Car loan', -14200, 'liability', 'auto_loan', 5.9, 412), ('Paid off', 0, 'liability', 'other', NULL, NULL)`).run();
    const { getCurrentBreakdown } = await import('./netWorth.js');
    const b = getCurrentBreakdown();
    expect(b.manualAssets.map(a => a.name)).toEqual(['Savings bonds']);
    expect(b.manualLiabilities).toEqual([
      expect.objectContaining({ name: 'Car loan', liability_type: 'auto_loan', balance: 14200, interest_rate: 5.9, monthly_payment: 412 }),
      expect.objectContaining({ name: 'Paid off', liability_type: 'other', balance: 0, interest_rate: null, monthly_payment: null }),
    ]);
    expect(Object.is(b.manualLiabilities[1].balance, -0)).toBe(false);
  });

  it('a debt still counts against net worth', async () => {
    db.prepare("INSERT INTO manual_assets (name, value) VALUES ('Gold', 10000)").run();
    db.prepare("INSERT INTO manual_assets (name, value, kind, liability_type) VALUES ('Medical bill', -1500, 'liability', 'medical')").run();
    const { takeSnapshot } = await import('./netWorth.js');
    takeSnapshot();
    const snap = db.prepare('SELECT net_worth FROM net_worth_snapshots').get() as { net_worth: number };
    expect(snap.net_worth).toBe(8500);
  });
});
