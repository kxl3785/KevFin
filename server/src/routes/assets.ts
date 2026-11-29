import { Router, type Request, type Response } from 'express';
import { takeSnapshot } from '../services/netWorth.js';
import { CATEGORIES, type Category } from '../util/categorize.js';
import { getDb } from '../db/schema.js';
import { saveManualEntry, type ManualEntryFields } from '../services/assetEdits.js';
import { isLiabilityType } from '../shared/liability.js';

// Manual entries of both kinds: assets (Treasury bonds, cash, collectibles) and
// liabilities (a car loan, money owed to family). Both are rows of manual_assets;
// a liability's value is stored negative so every total that sums the table nets
// it, and the client sends and shows it as a positive balance owed.

const router = Router();

export const NEGATIVE_ASSET_MESSAGE = "An asset's value can't be negative. Add a debt under Manual liabilities instead.";

export interface ManualRow {
  kind: string; value: number; interest_rate: number | null;
}

// A number from the request: undefined when absent, null when cleared, NaN when
// unreadable. A non-numeric string would otherwise be stored as TEXT under REAL
// affinity and silently sum as 0 in every snapshot.
const num = (v: unknown): number | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return NaN;
};

/**
 * Validate a create (`current` null) or an edit of a manual entry, before
 * anything is written. Returns the columns to write and whether a liability's
 * pay-down anchor restarts, or a plain message for a 400.
 *  - `kind` is 'asset' or 'liability'. A create without one is a liability when it
 *    gives a `balance` or a negative `value` (so document import and the assistant,
 *    which send a debt as a negative value, keep working), else an asset.
 *  - A liability's figure (`balance`, or `value`) is the balance owed, stored as
 *    -abs(); an asset's `value` may not be negative.
 *  - `interest_rate` (an asset's growth rate; a liability's APR, which may not be
 *    negative) and `monthly_payment` (>= 0) are finite numbers, or null to clear.
 *  - Changing `kind` without a new figure keeps the amount and flips its sign.
 */
export function parseManualEntry(body: Record<string, unknown>, current: ManualRow | null):
  { error: string } | { fields: ManualEntryFields; resetAnchor: boolean } {
  const fields: ManualEntryFields = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) return { error: 'name required' };
    fields.name = body.name;
  } else if (!current) return { error: 'name required' };

  if (body.kind !== undefined && body.kind !== 'asset' && body.kind !== 'liability') return { error: 'kind must be asset or liability' };
  const value = num(body.value), balance = num(body.balance);
  if (value !== undefined && (value === null || !Number.isFinite(value))) return { error: 'value must be a number' };
  if (balance !== undefined && (balance === null || !Number.isFinite(balance))) return { error: 'balance must be a number' };
  const kind: 'asset' | 'liability' = (body.kind as 'asset' | 'liability' | undefined)
    ?? (current ? (current.kind === 'liability' ? 'liability' : 'asset')
      : (balance != null || (value != null && value < 0) ? 'liability' : 'asset'));
  const kindChanged = !!current && kind !== (current.kind === 'liability' ? 'liability' : 'asset');
  if (!current || kindChanged) fields.kind = kind;

  const rate = num(body.interest_rate);
  if (rate !== undefined && rate !== null && !Number.isFinite(rate)) return { error: 'interest_rate must be a number' };
  if (kind === 'liability' && rate != null && rate < 0) return { error: "A debt's APR can't be negative." };
  if (rate !== undefined) fields.interest_rate = rate;
  else if (!current) fields.interest_rate = null; // no rate: the Forecast's legacy behavior

  const payment = num(body.monthly_payment);
  if (payment !== undefined && payment !== null && !(Number.isFinite(payment) && payment >= 0)) {
    return { error: 'monthly_payment must be a number of dollars, 0 or more' };
  }

  if (kind === 'liability') {
    const owed = balance ?? value;
    if (owed != null) fields.value = -Math.abs(owed) || 0;
    else if (!current) fields.value = 0;
    else if (kindChanged) fields.value = -Math.abs(current.value) || 0;
    if (isLiabilityType(body.liability_type)) fields.liability_type = body.liability_type;
    else if (!current || kindChanged) fields.liability_type = 'other';
    if (payment !== undefined) fields.monthly_payment = payment;
  } else {
    if (balance !== undefined) return { error: 'balance is for a liability; an asset takes value' };
    if (value != null && value < 0) return { error: NEGATIVE_ASSET_MESSAGE };
    if (value != null) fields.value = value;
    else if (!current) fields.value = 0;
    else if (kindChanged) fields.value = Math.abs(current.value);
  }

  const category = body.category as Category | undefined;
  if (category !== undefined && CATEGORIES.includes(category)) fields.category = category;
  else if (!current) fields.category = 'other';

  // The anchor follows whatever the user set last: a new balance, APR or payment
  // restarts the schedule from the balance now.
  const resetAnchor = kind === 'liability'
    && (!current || kindChanged || fields.value !== undefined || rate !== undefined || payment !== undefined);
  return { fields, resetAnchor };
}

router.get('/', (_req: Request, res: Response) => {
  const db = getDb();
  res.json(db.prepare('SELECT * FROM manual_assets ORDER BY name').all());
});

router.post('/', (req: Request, res: Response) => {
  const parsed = parseManualEntry((req.body ?? {}) as Record<string, unknown>, null);
  if ('error' in parsed) return res.status(400).json({ error: parsed.error });
  const id = saveManualEntry(null, parsed.fields, parsed.resetAnchor);
  takeSnapshot();
  res.json(getDb().prepare('SELECT * FROM manual_assets WHERE id = ?').get(id));
});

router.patch('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const id = Number(req.params.id);
  const current = db.prepare('SELECT kind, value, interest_rate FROM manual_assets WHERE id = ?').get(id) as ManualRow | undefined;
  if (!current) return res.status(404).json({ error: 'not found' });
  const parsed = parseManualEntry((req.body ?? {}) as Record<string, unknown>, current);
  if ('error' in parsed) return res.status(400).json({ error: parsed.error });
  saveManualEntry(id, parsed.fields, parsed.resetAnchor);
  takeSnapshot();
  res.json(db.prepare('SELECT * FROM manual_assets WHERE id = ?').get(id));
});

router.delete('/:id', (req: Request, res: Response) => {
  getDb().prepare('DELETE FROM manual_assets WHERE id = ?').run(req.params.id);
  takeSnapshot();
  res.json({ success: true });
});

export default router;
