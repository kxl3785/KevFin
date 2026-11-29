import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';

// A balance owed read from a document (a loan statement) arrives as a negative
// manual asset and is filed as a manual liability; a positive one stays an asset.
let dir: string;
let closeDb: () => void;
let db: Database.Database;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kevfin-ingest-liab-'));
  process.env.DB_PATH = join(dir, 'test.db');
  vi.resetModules();
  const schema = await import('../db/schema.js');
  ({ closeDb } = schema);
  db = schema.getDb();
}, 60_000);

afterEach(() => { closeDb(); rmSync(dir, { recursive: true, force: true }); });

describe('commitProposals: manual entries', () => {
  it('files a negative balance as a liability and a positive one as an asset', async () => {
    const { commitProposals } = await import('./ingest.js');
    const { todayIso } = await import('./assetEdits.js');
    commitProposals([
      { table: 'manual_assets', summary: 'Loan statement', confidence: 0.9, fields: { name: 'Student loan', category: 'other', value: -8000 } },
      { table: 'manual_assets', summary: 'Bond statement', confidence: 0.9, fields: { name: 'I bonds', category: 'banking', value: 5000 } },
    ]);
    const rows = db.prepare('SELECT name, kind, liability_type, value, paydown_balance, paydown_from FROM manual_assets ORDER BY name').all();
    expect(rows).toEqual([
      { name: 'I bonds', kind: 'asset', liability_type: null, value: 5000, paydown_balance: null, paydown_from: null },
      { name: 'Student loan', kind: 'liability', liability_type: 'other', value: -8000, paydown_balance: 8000, paydown_from: todayIso() },
    ]);
  });
});
