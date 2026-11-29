import { getDb } from '../db/schema.js';
import type { Category } from '../util/categorize.js';

// The single-field edits to manual assets and linked accounts, as one statement
// each. They are shared by the screens that make them (routes/assets.ts,
// routes/simplefin.ts) and by the AI assistant's apply-on-click actions
// (services/assistantActions.ts), so a change proposed in chat goes through
// exactly the write a click in the Dashboard would. Callers validate their input
// and re-snapshot net worth (takeSnapshot) afterwards — these only write.

// Today as the snapshot dates it (UTC day), so a pay-down anchor set today and
// today's net-worth point agree on what "today" is.
export const todayIso = (): string => new Date().toISOString().slice(0, 10);

// A manual entry's value. A liability's figure is the balance owed, stored
// negative whichever sign it arrives with, and setting it restarts the automatic
// pay-down from it, today (services/liabilities.ts). An asset's value is written
// as given; callers refuse a negative one.
export function setManualAssetValue(id: number | string, value: number): void {
  const db = getDb();
  const row = db.prepare('SELECT kind FROM manual_assets WHERE id = ?').get(id) as { kind: string } | undefined;
  if (row?.kind === 'liability') {
    const owed = Math.abs(value);
    db.prepare(`UPDATE manual_assets SET value = ?, paydown_balance = ?, paydown_from = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(-owed, owed, todayIso(), id);
    return;
  }
  db.prepare(`UPDATE manual_assets SET value = ?, updated_at = datetime('now') WHERE id = ?`).run(value, id);
}

// The columns a create or edit of a manual entry may write (routes/assets.ts
// validates the values first). `resetAnchor` restarts a liability's pay-down from
// its balance now, today: done whenever its balance, APR or payment is set.
export interface ManualEntryFields {
  name?: string;
  kind?: 'asset' | 'liability';
  category?: Category;
  value?: number;
  interest_rate?: number | null;
  liability_type?: string | null;
  monthly_payment?: number | null;
}
const WRITABLE = ['name', 'kind', 'category', 'value', 'interest_rate', 'liability_type', 'monthly_payment'] as const;

export function saveManualEntry(id: number | null, fields: ManualEntryFields, resetAnchor: boolean): number {
  const db = getDb();
  const cols = WRITABLE.filter(c => fields[c] !== undefined);
  const vals = cols.map(c => fields[c] as unknown);
  return db.transaction(() => {
    let rowId = id;
    if (rowId == null) {
      const info = db.prepare(`INSERT INTO manual_assets (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals);
      rowId = Number(info.lastInsertRowid);
    } else if (cols.length) {
      db.prepare(`UPDATE manual_assets SET ${cols.map(c => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...vals, rowId);
    }
    const row = db.prepare('SELECT kind, value FROM manual_assets WHERE id = ?').get(rowId) as { kind: string; value: number } | undefined;
    if (row?.kind === 'liability' && resetAnchor) {
      db.prepare('UPDATE manual_assets SET paydown_balance = ?, paydown_from = ? WHERE id = ?').run(Math.abs(row.value), todayIso(), rowId);
    } else if (row && row.kind !== 'liability') {
      // An asset has no debt fields (one turned back from a liability drops them).
      db.prepare('UPDATE manual_assets SET liability_type = NULL, monthly_payment = NULL, paydown_balance = NULL, paydown_from = NULL WHERE id = ?').run(rowId);
    }
    return rowId;
  })();
}

export function setManualAssetCategory(id: number | string, category: Category): void {
  getDb().prepare(`UPDATE manual_assets SET category = ?, updated_at = datetime('now') WHERE id = ?`).run(category, id);
}

export function setAccountCategory(id: string, category: Category): void {
  getDb().prepare('UPDATE accounts SET category = ? WHERE id = ?').run(category, id);
}

// A hidden account drops out of the account list and the net-worth totals.
export function setAccountHidden(id: string, hidden: boolean): void {
  getDb().prepare('UPDATE accounts SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id);
}
