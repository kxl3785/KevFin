import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { categorize } from '../util/categorize.js';
import { runMigrations, repairManualLiabilities } from './migrations.js';

// DB_PATH can be overridden via env (e.g. to point at a Docker volume mount).
// Falls back to project-root-relative path so the dev workflow is unchanged.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Exported so the backup/restore service can copy and swap the underlying file.
export const DB_PATH = process.env.DB_PATH ?? path.join(__dirname, '../../../data/kevfin.db');
// Whether DB_PATH above is the built-in default (the real database), decided
// at the same moment DB_PATH was, so a test that sets the env var later still
// counts as using the default it actually resolved to.
const USING_DEFAULT_DB = process.env.DB_PATH === undefined;

let db: Database.Database | undefined;

// A test must never open the real database: under Vitest the default path is
// refused outright, so a test that forgets its own temporary DB_PATH fails
// loudly instead of reading (or writing) data/kevfin.db. Exported for its test.
export function assertNotDefaultDbInTest(usingDefault = USING_DEFAULT_DB, env: NodeJS.ProcessEnv = process.env): void {
  if (usingDefault && env.VITEST) {
    throw new Error(
      'Refusing to open the default database from a test: set DB_PATH to a temporary database '
      + '(a temp file or ":memory:") before importing db/schema.',
    );
  }
}

export function getDb(): Database.Database {
  if (!db) {
    assertNotDefaultDbInTest();
    db = new Database(DB_PATH);
    // DELETE (rollback) journaling keeps the DB as a single self-contained file
    // (no persistent -wal/-shm), which is safe for cloud-synced folders.
    db.pragma('journal_mode = DELETE');
    migrate(db);
  }
  return db;
}

// Close the connection so the file can be replaced on disk (restore). The next
// getDb() transparently reopens and re-runs the idempotent migration.
export function closeDb(): void {
  if (db) {
    db.close();
    db = undefined;
  }
}

function migrate(db: Database.Database) {
  runMigrations(db);
  perBootMaintenance(db);
}

// Housekeeping that intentionally runs on EVERY boot (not once per schema
// version) — cheap fixups whose inputs can change between runs.
function perBootMaintenance(db: Database.Database) {
  // A debt entered as a negative manual asset (by an older version, a restored
  // backup or a hand edit) is filed as a liability (see migrations.ts).
  repairManualLiabilities(db);

  // Drop negative EDGAR rows (holdings IS NULL) on every boot: a symbol wrongly
  // marked "nothing on EDGAR" by a bad crawl (e.g. requests rejected over the
  // User-Agent contact policy) must not stick for the 7-day TTL. Negatives are
  // cheap to recompute — plain stocks resolve against the in-memory fund-ticker
  // map without any network call.
  db.exec(`DELETE FROM edgar_fund_holdings WHERE holdings IS NULL`);

  // Backfill categories for accounts still on the default (keyword rules can
  // improve between releases, so retry on every boot).
  const uncategorized = db
    .prepare(`SELECT id, name FROM accounts WHERE category = 'other'`)
    .all() as { id: string; name: string }[];
  const setCat = db.prepare(`UPDATE accounts SET category = ? WHERE id = ?`);
  for (const a of uncategorized) {
    const c = categorize(a.name);
    if (c !== 'other') setCat.run(c, a.id);
  }
}
