import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

/**
 * The month's "Spent" is one rule on every screen (shared/spending.ts), and the
 * cash-flow diagram balances: money into its middle block equals money out, in
 * a surplus, an exactly balanced and an overspent month. Built from the sanity
 * test's November: a $400 Shopping refund against $165 of Shopping charges,
 * income below spending plus the mortgage. Same harness as budgetFixes.test.ts.
 */

const TMP = mkdtempSync(path.join(tmpdir(), 'kevfin-numbers-'));
process.env.DB_PATH = path.join(TMP, 'numbers.db');

const { refreshConnection } = await import('./simplefin.js');
const budget = await import('./budget.js');
const { getDb } = await import('../db/schema.js');
const { spendingTotals } = await import('../shared/spending.js');

const NOW = new Date('2026-06-23T12:00:00Z');
const unix = (iso: string) => Math.floor(Date.parse(iso + 'T12:00:00Z') / 1000);

async function seed() {
  const db = getDb();
  let seq = 0;
  const tx = (date: string, amount: number, payee: string) =>
    ({ id: `nb-${seq++}`, posted: unix(date), amount: amount.toFixed(2), description: payee, payee });
  const checking = {
    org: { name: 'Chase' }, id: 'n-checking', name: 'Total Checking (1234)', currency: 'USD', balance: '5000.00',
    'balance-date': unix('2026-06-23'),
    transactions: [
      // March: a surplus (3000 in, 500 out).
      tx('2026-03-01', 3000, 'ZZ PAYROLL'),
      tx('2026-03-05', -500, 'ZZ GROCER'),
      // April: exactly balanced (1000 in, 1000 out).
      tx('2026-04-01', 1000, 'ZZ PAYROLL'),
      tx('2026-04-05', -1000, 'ZZ GROCER'),
      // May: overspent, with Shopping refunded past its charges.
      tx('2026-05-01', 3120, 'ZZ PAYROLL'),
      tx('2026-05-02', -2800, 'ZZ HOME LOAN'),
      tx('2026-05-03', -100, 'ZZ SHOP'),
      tx('2026-05-06', -52.66, 'ZZ SHOP'),
      tx('2026-05-09', -12.34, 'ZZ SHOP'),
      tx('2026-05-20', 400, 'ZZ SHOP'),          // the refund: $235 more than May's Shopping charges
      tx('2026-05-11', -40, 'ZZ CLOTHES'),
      tx('2026-05-12', -25, 'ZZ CLOTHES'),
      tx('2026-05-15', -1500, 'ZZ GROCER'),
    ],
  };
  db.prepare('INSERT INTO simplefin_connections (id, access_url) VALUES (1, ?)')
    .run('https://demo:demo@bridge.example.invalid/simplefin');
  db.prepare('INSERT OR REPLACE INTO provider_cache (key, fetched_at, payload) VALUES (?, ?, ?)')
    .run('sf_cache_1', NOW.getTime(), JSON.stringify([checking]));
  await refreshConnection(1, 'https://demo:demo@bridge.example.invalid/simplefin');

  await budget.applyCategoryRule('zz payroll', 'Paychecks', 'one');
  await budget.applyCategoryRule('zz grocer', 'Groceries', 'one');
  await budget.applyCategoryRule('zz home loan', 'Mortgage', 'one');
  await budget.applyCategoryRule('zz shop', 'Shopping', 'one');
  await budget.applyCategoryRule('zz clothes', 'Clothing', 'one');
  budget.setTarget('Shopping', 400);
}

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  await seed();
});

afterAll(() => {
  vi.useRealTimers();
  rmSync(TMP, { recursive: true, force: true });
});

// May by hand: Shopping 165 - 400 = -235, Clothing 65, Groceries 1500.
const MAY_SPENT = 165 - 400 + 65 + 1500; // 1330
const MAY_MORTGAGE = 2800;
const MAY_INCOME = 3120;

describe("one rule for a month's Spent", () => {
  it('the Spent tile, the category rows, the pace line and the Transactions tiles agree', async () => {
    const b = await budget.getBudget('2026-05');
    expect(b.spending).toBeCloseTo(MAY_SPENT, 2);
    expect(b.income).toBeCloseTo(MAY_INCOME, 2);
    expect(b.mortgage).toBeCloseTo(MAY_MORTGAGE, 2);

    // The pace line ends on the Spent tile's figure.
    const last = b.dailyCumulative[b.dailyCumulative.length - 1];
    expect(last.current).toBeCloseTo(b.spending, 2);

    // The category rows add up to it; Shopping reads its net refund, with its
    // three charges counted (it read "(0)" before).
    const rows = b.byCategory.filter(c => !c.excluded);
    expect(rows.reduce((s, c) => s + c.spent, 0)).toBeCloseTo(b.spending, 2);
    const shopping = rows.find(c => c.category === 'Shopping')!;
    expect(shopping.spent).toBeCloseTo(-235, 2);
    expect(shopping.count).toBe(3);

    // The Transactions tab's tiles: the refund is not income, and nets Spent.
    const list = await budget.getTransactionsList('2026-05');
    const tiles = spendingTotals(list.transactions, c => c === 'Paychecks');
    expect(tiles.spent).toBeCloseTo(b.spending, 2);
    expect(tiles.income).toBeCloseTo(b.income, 2);
    expect(tiles.mortgage).toBeCloseTo(b.mortgage, 2);

    // The cash-flow tiles for the month follow the same rule.
    const cf = await budget.getCashFlow('2026-05');
    expect(cf.spending - cf.mortgage).toBeCloseTo(b.spending, 2);
    expect(cf.savings).toBeCloseTo(MAY_INCOME - MAY_SPENT - MAY_MORTGAGE, 2);
  });

  it('the spending projection reports the same month', async () => {
    const p = await budget.getSpendingProjection();
    expect(p.months.find(m => m.month === '2026-05')!.spending).toBe(MAY_SPENT);
  });
});

describe('the cash-flow diagram balances', () => {
  const sums = (cf: Awaited<ReturnType<typeof budget.getCashFlow>>) => {
    const hub = cf.nodes.findIndex(n => n.kind === 'hub');
    const into = cf.links.filter(l => l.target === hub).reduce((s, l) => s + l.value, 0);
    const out = cf.links.filter(l => l.source === hub).reduce((s, l) => s + l.value, 0);
    return { hub: cf.nodes[hub], into, out };
  };
  const node = (cf: Awaited<ReturnType<typeof budget.getCashFlow>>, kind: string) => {
    const i = cf.nodes.findIndex(n => n.kind === kind);
    return i < 0 ? null : { node: cf.nodes[i], value: cf.links.filter(l => l.source === i || l.target === i).reduce((s, l) => s + l.value, 0) };
  };

  it('a surplus month: Income feeds spending and Savings', async () => {
    const cf = await budget.getCashFlow('2026-03', true);
    const { hub, into, out } = sums(cf);
    expect(into).toBeCloseTo(out, 2);
    expect(hub.name).toBe('Income');
    expect(into).toBeCloseTo(3000, 2);
    expect(node(cf, 'savings')!.value).toBeCloseTo(2500, 2);
    expect(node(cf, 'shortfall')).toBeNull();
  });

  it('an exactly balanced month: no Savings, no shortfall', async () => {
    const cf = await budget.getCashFlow('2026-04', true);
    const { hub, into, out } = sums(cf);
    expect(into).toBeCloseTo(out, 2);
    expect(hub.name).toBe('Income');
    expect(into).toBeCloseTo(1000, 2);
    expect(node(cf, 'savings')).toBeNull();
    expect(node(cf, 'shortfall')).toBeNull();
  });

  it('an overspent month: the shortfall and the net refund feed in, and the hub is not "Income"', async () => {
    const cf = await budget.getCashFlow('2026-05', true);
    const { hub, into, out } = sums(cf);
    expect(into).toBeCloseTo(out, 2);
    expect(hub.name).toBe('Money out');
    // The income sources still read income, and only income.
    const srcIn = cf.links.filter(l => cf.nodes[l.source].kind === 'source').reduce((s, l) => s + l.value, 0);
    expect(srcIn).toBeCloseTo(MAY_INCOME, 2);
    // "From savings" is the Overspent tile; "Refunds" the $235 Shopping got back.
    expect(node(cf, 'shortfall')!.value).toBeCloseTo(-cf.savings, 2);
    expect(node(cf, 'shortfall')!.node.name).toBe('From savings');
    expect(node(cf, 'refund')!.value).toBeCloseTo(235, 2);
    expect(node(cf, 'savings')).toBeNull();
    // No block is negative, and Shopping (net refunded) isn't drawn as spending.
    expect(cf.links.every(l => l.value > 0)).toBe(true);
    expect(cf.nodes.some(n => n.kind === 'category' && n.name.endsWith('Shopping'))).toBe(false);
  });

  it('the hub is named for what feeds it', () => {
    expect(budget.hubLabel(false, false).name).toBe('Income');
    expect(budget.hubLabel(true, false).name).toBe('Income + refunds');
    expect(budget.hubLabel(true, true).name).toBe('Money out');
    expect(budget.hubLabel(false, true).name).toBe('Money out');
  });
});

describe('the drill-down header is the net of the block clicked', () => {
  it('a group: its blocks net, not the size of every row', async () => {
    const cf = await budget.getCashFlow('2026-05', true);
    const gi = cf.nodes.findIndex(n => n.kind === 'group' && n.name === 'Shopping');
    const block = cf.links.find(l => l.target === gi)!.value;
    expect(block).toBeCloseTo(65, 2);
    const d = await budget.getCashFlowTransactions('2026-05', 'group', 'Shopping');
    expect(d.total).toBeCloseTo(block, 2); // was $630: 400 + 165 + 65 added as sizes
    expect(d.txns).toHaveLength(2);        // the two Clothing charges; Shopping's rows sit under Refunds
  });

  it('Refunds lists the over-refunded category and nets to its block', async () => {
    const d = await budget.getCashFlowTransactions('2026-05', 'refunds');
    expect(d.txns).toHaveLength(4);
    expect(d.total).toBeCloseTo(235, 2);
  });

  it('the overspent hub lists the spending blocks and totals them', async () => {
    const cf = await budget.getCashFlow('2026-05', true);
    const hub = cf.nodes.findIndex(n => n.kind === 'hub');
    const out = cf.links.filter(l => l.source === hub).reduce((s, l) => s + l.value, 0);
    const d = await budget.getCashFlowTransactions('2026-05', 'outflow');
    expect(d.total).toBeCloseTo(out, 2);
  });

  it('a category: a refund nets against its charges', async () => {
    const d = await budget.getCashFlowTransactions('2026-03', 'category', 'Groceries');
    expect(d.total).toBeCloseTo(500, 2);
  });
});
