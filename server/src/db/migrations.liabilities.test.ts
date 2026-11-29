import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations, MIGRATIONS, repairManualLiabilities } from './migrations.js';

// Migration 9 files debts (negative manual assets, as they were entered before)
// as liabilities, and the same repair runs on every boot for restored backups.
const migrateTo = (db: Database.Database, version: number) => {
  for (const m of MIGRATIONS) {
    if (m.version > version) break;
    db.transaction(() => { m.up(db); db.pragma(`user_version = ${m.version}`); })();
  }
};
type Row = { name: string; kind: string; liability_type: string | null; value: number };
const rows = (db: Database.Database) =>
  db.prepare('SELECT name, kind, liability_type, value FROM manual_assets ORDER BY id').all() as Row[];

describe('manual-liabilities migration', () => {
  it('turns a negative manual asset into a liability of type Other and leaves assets alone', () => {
    const db = new Database(':memory:');
    migrateTo(db, 8);
    db.prepare("INSERT INTO manual_assets (name, value) VALUES ('Savings bonds', 4000), ('Loan from a sibling', -2500), ('Empty jar', 0)").run();
    runMigrations(db);
    expect(rows(db)).toEqual([
      { name: 'Savings bonds', kind: 'asset', liability_type: null, value: 4000 },
      { name: 'Loan from a sibling', kind: 'liability', liability_type: 'other', value: -2500 },
      { name: 'Empty jar', kind: 'asset', liability_type: null, value: 0 },
    ]);
    const cols = (db.prepare(`SELECT name FROM pragma_table_info('manual_assets')`).all() as { name: string }[]).map(c => c.name);
    expect(cols).toEqual(expect.arrayContaining(['kind', 'liability_type', 'monthly_payment', 'paydown_balance', 'paydown_from']));
  });

  it('is idempotent, keeps a paid-off liability a liability and repairs a positive one', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    db.prepare("INSERT INTO manual_assets (name, value, kind, liability_type) VALUES ('Paid-off loan', 0, 'liability', 'auto_loan')").run();
    db.prepare("INSERT INTO manual_assets (name, value, kind) VALUES ('Hand-edited debt', 300, 'liability')").run();
    db.prepare("INSERT INTO manual_assets (name, value) VALUES ('Old-style debt', -90)").run();
    repairManualLiabilities(db);
    repairManualLiabilities(db);
    expect(rows(db)).toEqual([
      { name: 'Paid-off loan', kind: 'liability', liability_type: 'auto_loan', value: 0 },
      { name: 'Hand-edited debt', kind: 'liability', liability_type: 'other', value: -300 },
      { name: 'Old-style debt', kind: 'liability', liability_type: 'other', value: -90 },
    ]);
  });
});
