import { Router, type Request, type Response } from 'express';
import { getRecurring } from '../services/recurring.js';
import { billCategories, BILL_RULE } from '../util/bills.js';
import { previewImport, commitImport, readSyncedLedger, CsvImportError } from '../services/csvImport.js';
import { getBudget, getSpendingProjection, getReviewQueue, getCashFlow, getCashFlowTransactions, getTransactionsList, getCategoryGroups, getGroupNames, getCategoryLabeler, applyCategoryRule, suggestRules, countRule, applySmartRules, applyReviewChoice, setTarget, setSignFlip, countSignFlip, getActiveCategories, addCategory, renameCategory, removeCategory, setCategoryGroup, importTransactions, reconcileImported, getImported, clearImported, deleteImported, updateImportedCategory, acceptImported, setTxnAmount, clearTxnAmount, getCategoryState, restoreCategoryState, resetCategoriesToDefault, getCategoryListPrefs, type CategoryState } from '../services/budget.js';

const router = Router();

// Active categories with display labels applied (canonical → renamed).
const labeledCategories = (): string[] => {
  const lab = getCategoryLabeler();
  return getActiveCategories().map(c => lab.label(c));
};

// Upload a CSV of prior transactions (e.g. Monarch). Body is raw CSV text.
router.post('/import', async (req: Request, res: Response) => {
  const csv = typeof req.body === 'string' ? req.body : (req.body?.csv as string | undefined);
  if (!csv) return res.status(400).json({ error: 'CSV body required' });
  try {
    const result = importTransactions(csv);
    const { removed } = await reconcileImported(); // auto-remove SimpleFIN duplicates
    res.json({ ...result, reconciled: removed });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'import failed' });
  }
});

// CSV import with column matching. Preview is a dry run: it reads the file
// through a mapping (guessed when none is given) and labels every row new /
// duplicate / needs a look, writing nothing of its own (it first syncs the bank
// feed table, as every Budget read does). Commit re-reads the file on the
// server and imports the readable rows through the same path as POST /import.
// Body: { csv: string, mapping?: CsvMapping } (mapping required for commit).
const csvErrorStatus = (err: unknown) => (err instanceof CsvImportError ? 400 : 500);
const csvErrorMessage = (err: unknown) =>
  err instanceof CsvImportError ? err.message : 'Could not read that file. Check that it is a CSV and try again.';

router.post('/import/preview', async (req: Request, res: Response) => {
  const { csv, mapping } = (req.body ?? {}) as { csv?: unknown; mapping?: unknown };
  if (typeof csv !== 'string' || !csv.trim()) return res.status(400).json({ error: 'Choose a CSV file first.' });
  try {
    // Against the feed as the commit will see it (synced from the providers).
    res.json(previewImport(csv, mapping ?? undefined, await readSyncedLedger()));
  } catch (err) {
    if (!(err instanceof CsvImportError)) console.error('[budget] import preview failed:', err);
    res.status(csvErrorStatus(err)).json({ error: csvErrorMessage(err) });
  }
});

router.post('/import/commit', async (req: Request, res: Response) => {
  const { csv, mapping } = (req.body ?? {}) as { csv?: unknown; mapping?: unknown };
  if (typeof csv !== 'string' || !csv.trim()) return res.status(400).json({ error: 'Choose a CSV file first.' });
  try {
    res.json(await commitImport(csv, mapping));
  } catch (err) {
    if (!(err instanceof CsvImportError)) console.error('[budget] import commit failed:', err);
    res.status(csvErrorStatus(err)).json({ error: csvErrorMessage(err) });
  }
});

router.post('/reconcile', async (_req: Request, res: Response) => {
  try { res.json(await reconcileImported()); }
  catch (err) { console.error(err); res.status(500).json({ error: 'reconcile failed' }); }
});

router.get('/imported', (_req: Request, res: Response) => res.json(getImported()));
router.delete('/imported', (_req: Request, res: Response) => res.json({ cleared: clearImported() }));
// Accept (mark reviewed) imported rows — one by id, or all pending when none given.
router.post('/imported/accept', (req: Request, res: Response) => {
  const { id } = req.body as { id?: string };
  res.json({ accepted: acceptImported(id) });
});
// Recategorize and/or accept a single imported row.
router.patch('/imported/:id', (req: Request, res: Response) => {
  const { category, accepted } = req.body as { category?: string; accepted?: boolean };
  if (typeof category === 'string') updateImportedCategory(req.params.id, category);
  if (accepted) acceptImported(req.params.id);
  res.json({ success: true });
});
router.delete('/imported/:id', (req: Request, res: Response) => { deleteImported(req.params.id); res.json({ success: true }); });

// Flat transaction list for the All-transactions tab (range = 'all' or YYYY-MM).
router.get('/transactions', async (req: Request, res: Response) => {
  try {
    res.json(await getTransactionsList(typeof req.query.range === 'string' ? req.query.range : 'all'));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'transactions failed' });
  }
});

// Cash-flow Sankey (income sources → Income → groups + Savings → categories).
router.get('/cashflow', async (req: Request, res: Response) => {
  try {
    const detail = req.query.detail === '1' || req.query.detail === 'true';
    res.json(await getCashFlow(typeof req.query.range === 'string' ? req.query.range : '12m', detail));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'cashflow failed' });
  }
});

// Transactions behind a clicked Sankey node/band.
router.get('/cashflow/transactions', async (req: Request, res: Response) => {
  const s = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : undefined);
  try {
    res.json(await getCashFlowTransactions(s('range') ?? '12m', s('type') ?? '', s('value')));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'cashflow transactions failed' });
  }
});

// All-time queue of uncategorized expenses for the Quick-review wizard, grouped
// by merchant with ranked one-click category suggestions.
router.get('/review', async (_req: Request, res: Response) => {
  try {
    res.json(await getReviewQueue());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'review failed' });
  }
});

// Expense/income projection derived from historical transactions (for Forecast).
router.get('/projection', async (_req: Request, res: Response) => {
  try {
    res.json(await getSpendingProjection());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'projection failed' });
  }
});

router.get('/', async (req: Request, res: Response) => {
  try {
    // The month's budget, plus which categories are bills (see util/bills.ts):
    // recurring items against each category's trailing monthly average. The
    // bills split is an extra: if working it out fails, the budget still loads
    // with every category shown as flexible spending.
    const [budget, billInputs] = await Promise.all([
      // ?today= is the browser's local date, so "today" isn't a day ahead in a
      // US evening; getBudget validates it and falls back to the server's date.
      getBudget(req.query.month as string | undefined, typeof req.query.today === 'string' ? req.query.today : undefined),
      Promise.all([getRecurring(), getSpendingProjection()])
        .catch(err => { console.error('[budget] bills split failed:', err); return null; }),
    ]);
    // What each bill category expects is worked out for the month shown.
    let billList: ReturnType<typeof billCategories> = [];
    if (billInputs) {
      try {
        const [recurring, projection] = billInputs;
        const typical = new Map(projection.byCategory.map(c => [c.category, c.avgMonthly]));
        billList = billCategories(recurring, typical, new Set([getCategoryLabeler().label('Mortgage')]), { ym: budget.month, asOfDay: budget.asOfDay });
      } catch (err) { console.error('[budget] bills split failed:', err); }
    }
    const bills = { rule: BILL_RULE, categories: billList };
    res.json({ ...budget, bills, categories: labeledCategories(), groups: getCategoryGroups() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'budget failed' });
  }
});

// Snapshot of all category-management state, so the manage UI can offer a
// lossless "Undo changes" (captured when the panel opens, restored on undo).
router.get('/categories/state', (_req: Request, res: Response) => res.json(getCategoryState()));
router.post('/categories/restore', (req: Request, res: Response) => {
  // restore wipes categories/targets/rules before re-inserting, so an empty or
  // malformed body (e.g. POST {}) would silently delete everything — reject it.
  const body = req.body as Partial<CategoryState> | undefined;
  if (!body || !Array.isArray(body.categories) || body.categories.length === 0 ||
      !body.categories.every(c => c && typeof c.name === 'string' && c.name.trim() !== '')) {
    return res.status(400).json({ error: 'categories must be a non-empty array of named categories' });
  }
  restoreCategoryState(body as CategoryState);
  res.json({ categories: labeledCategories(), groups: getCategoryGroups(), prefs: getCategoryListPrefs() });
});
// Reset the taxonomy to the built-in defaults (clears renames, removes customs).
router.post('/categories/reset', (_req: Request, res: Response) => {
  resetCategoriesToDefault();
  res.json({ categories: labeledCategories(), groups: getCategoryGroups(), prefs: getCategoryListPrefs() });
});
// The full ordered list of group names (for the reclassify dropdown).
router.get('/categories/groups', (_req: Request, res: Response) => res.json(getGroupNames()));

// Create a new category; the server auto-picks an emoji from the name. Returns
// the created (display) name so the caller can immediately assign it.
router.post('/category', (req: Request, res: Response) => {
  const { name, emoji } = req.body as { name?: string; emoji?: string };
  if (!name?.trim()) return res.status(400).json({ error: 'name required' });
  const created = addCategory(name, emoji);
  res.json({ created, categories: labeledCategories(), groups: getCategoryGroups() });
});

// Rename a category's display label, change its emoji and/or reclassify it into
// another group. :name is the category's canonical id (groups[].categories[].canonical).
router.patch('/category/:name', (req: Request, res: Response) => {
  const { label, emoji, group } = req.body as { label?: string; emoji?: string; group?: string };
  const name = req.params.name; // Express already URL-decoded the param (decoding twice throws on '%')
  if (label !== undefined || emoji !== undefined) renameCategory(name, label, emoji);
  if (typeof group === 'string') setCategoryGroup(name, group);
  // `prefs`: the saved hidden / added category lists, carried across a rename.
  res.json({ categories: labeledCategories(), groups: getCategoryGroups(), prefs: getCategoryListPrefs() });
});

router.delete('/category/:name', (req: Request, res: Response) => {
  removeCategory(req.params.name);
  res.json({ categories: labeledCategories(), groups: getCategoryGroups(), prefs: getCategoryListPrefs() });
});

// Recategorize a merchant. scope 'one' = just this merchant's transactions;
// scope 'all' = also propagate to similar merchants. Returns how many OTHER
// transactions an "apply to all" covers, so the UI can estimate / offer it.
router.put('/rule', async (req: Request, res: Response) => {
  const { merchant, category, scope } = req.body as { merchant?: string; category?: string; scope?: string };
  if (!merchant || !category) return res.status(400).json({ error: 'merchant and category required' });
  try {
    const result = await applyCategoryRule(merchant, category, scope === 'all' ? 'all' : 'one');
    res.json({ success: true, ...result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'recategorize failed' });
  }
});

// Suggest smart rules (merchant / amount / description text) for a transaction,
// with a count of how many existing transactions each would cover. The category is
// optional: Quick review asks for the conditions before one has been picked.
router.post('/rule/suggest', async (req: Request, res: Response) => {
  const { merchant, payee, description, amount, category } = req.body as
    { merchant?: string; payee?: string; description?: string; amount?: number; category?: string };
  if (!merchant) return res.status(400).json({ error: 'merchant required' });
  try {
    res.json(await suggestRules({ merchant, payee, description, amount: Number(amount) || 0, category: category ?? '' }));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'rule suggest failed' });
  }
});

// Count transactions matching an AND-combination of conditions (live as the user
// builds a rule).
router.post('/rule/count', async (req: Request, res: Response) => {
  const { base, contains, amount, category } = req.body as { base?: string; contains?: string; amount?: number; category?: string };
  try {
    // With the rule's category, also what it would move (see countRule).
    res.json(await countRule({ base, contains, amount: amount != null ? Number(amount) : undefined }, typeof category === 'string' && category ? category : undefined));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'rule count failed' });
  }
});

// Persist chosen smart rules; returns how many existing transactions they cover
// (`matched`) and how many changed category (`moved`).
router.post('/rule/smart', async (req: Request, res: Response) => {
  const { rules } = req.body as { rules?: { base?: string | null; contains?: string | null; amount?: number | null; category: string }[] };
  if (!Array.isArray(rules) || !rules.length) return res.status(400).json({ error: 'rules required' });
  try {
    res.json(await applySmartRules(rules));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'rule apply failed' });
  }
});

// Quick review's one-tap apply: one smart rule from the ticked conditions (or none),
// plus the charges listed on the card, which always end up in the category.
// Body: { ids: string[], category, merchant, rule: {base?, contains?, amount?} | 'payee' | null }.
router.post('/review/apply', async (req: Request, res: Response) => {
  const { ids, category, merchant, rule } = req.body as { ids?: unknown; category?: unknown; merchant?: unknown; rule?: unknown };
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(i => typeof i === 'string' && i)) {
    return res.status(400).json({ error: 'ids must be a non-empty list of transaction ids' });
  }
  if (typeof category !== 'string' || !category.trim()) return res.status(400).json({ error: 'category required' });
  if (rule != null && rule !== 'payee' && typeof rule !== 'object') return res.status(400).json({ error: 'rule must be conditions, "payee" or null' });
  try {
    res.json(await applyReviewChoice({
      ids: ids as string[], category, merchant: typeof merchant === 'string' ? merchant : undefined,
      rule: (rule ?? null) as Parameters<typeof applyReviewChoice>[0]['rule'],
    }));
  } catch (err) {
    if (err instanceof RangeError) return res.status(400).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'review apply failed' });
  }
});

// Set (or clear, with 0) a monthly budget target for a category.
router.put('/target', (req: Request, res: Response) => {
  const { category, limit, period } = req.body as { category?: string; limit?: number; period?: string };
  if (!category) return res.status(400).json({ error: 'category required' });
  setTarget(category, Number(limit) || 0, period === 'annual' ? 'annual' : 'monthly');
  res.json({ success: true });
});

// Reverse the +/- sign for a merchant (e.g. a payment that posts as a positive
// credit but is really money out). Omit `flip` to toggle. Generalises to a rule
// matching the merchant's normalised base, so name variants and future
// transactions are caught too. `matched` is how many existing transactions it covers.
router.put('/sign', async (req: Request, res: Response) => {
  const { merchant, flip } = req.body as { merchant?: string; flip?: boolean };
  if (!merchant) return res.status(400).json({ error: 'merchant required' });
  try {
    const flipped = setSignFlip(merchant, typeof flip === 'boolean' ? flip : undefined);
    res.json({ success: true, flipped, matched: await countSignFlip(merchant) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'sign flip failed' });
  }
});

// Override a transaction's amount (magnitude; sign preserved). Works for any txn.
router.put('/transaction/:id/amount', (req: Request, res: Response) => {
  const amount = Number((req.body as { amount?: unknown })?.amount);
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be a positive number' });
  try {
    setTxnAmount(req.params.id, amount);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'amount edit failed' });
  }
});

// Reset a transaction's amount back to the original feed/import value.
router.delete('/transaction/:id/amount', (req: Request, res: Response) => {
  try {
    clearTxnAmount(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'amount reset failed' });
  }
});

export default router;
