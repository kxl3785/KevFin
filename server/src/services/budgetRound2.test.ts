import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

/**
 * DB-backed tests for the round-2 sanity-test findings: what a rule really
 * moves, category renames carrying the saved hidden/added lists, an empty
 * month, the prior-month pace line, Cash flow's per-month card tracking and a
 * range refunded past its charges. Same harness as budgetFixes.test.ts.
 */

const TMP = mkdtempSync(path.join(tmpdir(), 'kevfin-r2-'));
process.env.DB_PATH = path.join(TMP, 'r2.db');

const { refreshConnection } = await import('./simplefin.js');
const budget = await import('./budget.js');
const { getDb } = await import('../db/schema.js');
const { getPref, setPref } = await import('./prefs.js');
const { default: express } = await import('express');
const { default: budgetRouter } = await import('../routes/budget.js');

const NOW = new Date('2026-06-23T12:00:00Z');
const unix = (iso: string) => Math.floor(Date.parse(iso + 'T12:00:00Z') / 1000);

async function seed() {
  const db = getDb();
  let seq = 0;
  const tx = (date: string, amount: number, payee: string) =>
    ({ id: `r2-${seq++}`, posted: unix(date), amount: amount.toFixed(2), description: payee, payee });
  const checking = {
    org: { name: 'Bank' }, id: 'r2-checking', name: 'Total Checking (1234)', currency: 'USD', balance: '5000.00',
    'balance-date': unix('2026-06-23'),
    transactions: [
      tx('2026-03-02', 3000, 'ACME PAYROLL'),
      tx('2026-04-02', 3000, 'ACME PAYROLL'),
      tx('2026-05-02', 3000, 'ACME PAYROLL'),
      // Card payments: April's funded purchases the ledger doesn't have (the card's
      // history starts in May); May's are the card's own charges, counted there.
      tx('2026-04-20', -500, 'SAPPHIRE CARD PAYMENT'),
      tx('2026-05-20', -300, 'SAPPHIRE CARD PAYMENT'),
      // Two charges an exact-merchant rule will keep in Restaurants & Bars.
      tx('2026-05-06', -9, 'ZZ BEAN CAFE'),
      tx('2026-05-13', -9, 'ZZ BEAN CAFE'),
      // A merchant no rule decides yet.
      tx('2026-05-08', -30, 'ZZ GROCER'),
      // March: the 1st spends nothing, the 5th $40 (the prior-month line from day 1).
      tx('2026-03-05', -40, 'ZZ GROCER'),
      // February: refunded past its charges (net -$60), income $1,000.
      tx('2026-02-02', 1000, 'ACME PAYROLL'),
      tx('2026-02-10', -40, 'ZZ GADGETS'),
      tx('2026-02-14', 100, 'ZZ GADGETS'),
    ],
  };
  const card = {
    org: { name: 'Bank' }, id: 'r2-card', name: 'Sapphire Credit Card', currency: 'USD', balance: '-300.00',
    'balance-date': unix('2026-06-23'),
    transactions: [tx('2026-05-11', -300, 'ZZ DEPARTMENT STORE')],
  };
  db.prepare('INSERT INTO simplefin_connections (id, access_url) VALUES (1, ?)')
    .run('https://demo:demo@bridge.example.invalid/simplefin');
  db.prepare('INSERT OR REPLACE INTO provider_cache (key, fetched_at, payload) VALUES (?, ?, ?)')
    .run('sf_cache_1', NOW.getTime(), JSON.stringify([checking, card]));
  await refreshConnection(1, 'https://demo:demo@bridge.example.invalid/simplefin');
  await budget.applyCategoryRule('zz bean cafe', 'Restaurants & Bars', 'one');
  await budget.applyCategoryRule('zz grocer', 'Groceries', 'one');
  await budget.applyCategoryRule('zz gadgets', 'Electronics', 'one');
}

let server: import('http').Server;
let base = '';

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  await seed();
  const app = express();
  app.use(express.json());
  app.use('/api/budget', budgetRouter);
  await new Promise<void>(r => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/budget`;
});

afterAll(() => {
  vi.useRealTimers();
  server?.close();
  rmSync(TMP, { recursive: true, force: true });
});

const post = async (url: string, body: unknown) =>
  (await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

describe('what a new rule moves (finding 4)', () => {
  it('a rule an exact-merchant rule outranks matches 2 and moves 0', async () => {
    const r = await post('/rule/count', { contains: 'bean cafe', category: 'Coffee Shops' });
    expect(r.count).toBe(2);
    expect(r.effect).toEqual({ matched: 2, moves: 0, already: 0, keptBy: { merchant: 2 } });
  });

  it('a rule for rows already in its category (the popup after a recategorize) moves 0', async () => {
    const r = await post('/rule/count', { base: 'zz grocer', category: 'Groceries' });
    expect(r.effect).toMatchObject({ matched: 2, moves: 0, already: 2 });
  });

  it('a rule nothing outranks moves what it matches', async () => {
    const r = await post('/rule/count', { contains: 'department store', category: 'Clothing' });
    expect(r.effect).toMatchObject({ matched: 1, moves: 1, already: 0, keptBy: {} });
  });

  it('applying reports what changed category, not what matched', async () => {
    const kept = await post('/rule/smart', { rules: [{ contains: 'bean cafe', category: 'Coffee Shops' }] });
    expect(kept).toMatchObject({ matched: 2, moved: 0 });
    const moved = await post('/rule/smart', { rules: [{ contains: 'department store', category: 'Clothing' }] });
    expect(moved).toMatchObject({ matched: 1, moved: 1 });
    // And the counting saved nothing: still exactly the two rules applied above.
    expect((getDb().prepare(`SELECT COUNT(*) AS n FROM rules WHERE kind = 'smart'`).get() as { n: number }).n).toBe(2);
  });
});

describe('renaming a category carries the saved lists (finding 7)', () => {
  const patch = async (name: string, body: unknown) =>
    (await fetch(`${base}/category/${encodeURIComponent(name)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

  it("the tester's steps: hide Cafes, rename it Coffee, it stays hidden; un-hide, rename back, no phantom", async () => {
    await patch('Coffee Shops', { label: 'Cafes' });
    setPref('mon.budgetHiddenCats', JSON.stringify(['Paychecks', 'Cafes']));
    const r1 = await patch('Coffee Shops', { label: 'Coffee' });
    expect(JSON.parse(getPref('mon.budgetHiddenCats')!)).toEqual(['Paychecks', 'Coffee']);
    expect(JSON.parse(r1.prefs['mon.budgetHiddenCats'])).toEqual(['Paychecks', 'Coffee']); // the page adopts these

    // Un-hide (the page moves it to the added list), then rename back.
    setPref('mon.budgetHiddenCats', JSON.stringify(['Paychecks']));
    setPref('mon.budgetExtraCats', JSON.stringify(['Coffee']));
    await patch('Coffee Shops', { label: 'Cafes' });
    expect(JSON.parse(getPref('mon.budgetExtraCats')!)).toEqual(['Cafes']);
  });

  it('removing a category removes its entries', async () => {
    budget.addCategory('Pet Care');
    setPref('mon.budgetExtraCats', JSON.stringify(['Cafes', 'Pet Care']));
    await fetch(`${base}/category/${encodeURIComponent('Pet Care')}`, { method: 'DELETE' });
    expect(JSON.parse(getPref('mon.budgetExtraCats')!)).toEqual(['Cafes']);
  });

  it('a reset carries them back to the default names', async () => {
    await post('/categories/reset', {});
    expect(JSON.parse(getPref('mon.budgetExtraCats')!)).toEqual(['Coffee Shops']);
  });
});

describe('the Overview', () => {
  it('a month asked for by name with no data is that month, empty', async () => {
    const b = await budget.getBudget('2025-07', '2026-06-23');
    expect(b.month).toBe('2025-07');
    expect(b.income).toBe(0);
    expect(b.spending).toBe(0);
    expect(b.transactions).toEqual([]);
    expect(b.months).not.toContain('2025-07');
    // No month asked for: the latest month with data, as before.
    expect((await budget.getBudget(undefined, '2026-06-23')).month).toBe('2026-05');
  });

  it('the prior-month line starts on day 1 when the 1st spent nothing', async () => {
    const b = await budget.getBudget('2026-04', '2026-06-23');
    expect(b.dailyCumulative[0].prior).toBe(0); // was null: the line began on the 2nd
    expect(b.dailyCumulative[4].prior).toBe(40);
    // A month with no prior month in the data draws no prior line.
    const feb = await budget.getBudget('2026-02', '2026-06-23');
    expect(feb.dailyCumulative.every(d => d.prior == null)).toBe(true);
  });
});

describe('Cash flow', () => {
  it('counts a card payment as spending in a month before the card was tracked, per month', async () => {
    // April: no card history, so the $500 payment is the only record of that spending.
    const apr = await budget.getCashFlow('2026-04');
    expect(apr.spending).toBe(500);
    // A range covering April and May: April's payment counts, May's ($300, the
    // card's own charge counted instead) doesn't. Deciding once per range
    // ("the card is tracked") dropped April's $500.
    const all = await budget.getCashFlow('all');
    const groceries = 30 + 40, cafe = 18, card = 300, gadgets = -60;
    expect(all.spending).toBe(500 + groceries + cafe + card + gadgets);
    // The Overview agrees month by month.
    expect((await budget.getBudget('2026-04', '2026-06-23')).spending).toBe(500);
  });

  it('a range refunded past its charges: the Savings link is the Saved tile', async () => {
    const feb = await budget.getCashFlow('2026-02');
    expect(feb.spending).toBe(0);
    expect(feb.savings).toBe(1000);
    const sv = feb.nodes.findIndex(n => n.kind === 'savings');
    const link = feb.links.find(l => l.target === sv)!;
    expect(link.value).toBe(1000); // was 1,060: income plus the $60 got back beyond its charges
    // Money in still equals money out at the hub.
    const hub = feb.nodes.findIndex(n => n.kind === 'hub');
    const inSum = feb.links.filter(l => l.target === hub).reduce((s, l) => s + l.value, 0);
    const outSum = feb.links.filter(l => l.source === hub).reduce((s, l) => s + l.value, 0);
    expect(inSum).toBeCloseTo(outSum, 2);
  });
});
