import { getDb } from '../db/schema.js';
import { refreshAllAccounts } from './simplefin.js';
import { refreshAllPlaid } from './plaid.js';
import { refreshAllProperties } from './zillow.js';
import { recomputeMortgageBalances } from './mortgage.js';
import { applyLiabilityPaydown } from './liabilities.js';
import { taxBucket, TAX_BUCKETS, type TaxBucket } from '../util/taxBucket.js';
import { recordRealObservation } from './observations.js';
import { ProviderRefreshError } from './refreshErrors.js';
import { getMeta, setMeta } from './meta.js';
import { refreshInvestmentResults } from './investmentResults.js';
import type { Breakdown, Snapshot, Account, ManualAsset, ManualLiability, Property } from '../shared/apiTypes.js';

// Recompute today's snapshot from whatever is currently in the DB.
// Does NOT call Plaid/Zillow — safe to run after every manual edit.
export function takeSnapshot(): void {
  const db = getDb();

  // Refresh amortized mortgage balances so equity reflects paydown to date.
  recomputeMortgageBalances();
  // ...and pay manual debts with a monthly payment down on their schedule.
  applyLiabilityPaydown();

  const { accounts_total } = db.prepare(`
    SELECT
      (SELECT COALESCE(SUM(balance), 0) FROM accounts WHERE hidden = 0)
      + (SELECT COALESCE(SUM(value), 0) FROM manual_assets) AS accounts_total
  `).get() as { accounts_total: number };

  // A property with no Zestimate yet still carries its mortgage liability
  // (backfill values it the same way), so don't drop the whole row on a null.
  const { real_estate_total } = db.prepare(`
    SELECT COALESCE(SUM(COALESCE(zestimate, 0) - COALESCE(mortgage_balance, 0)), 0) AS real_estate_total
    FROM properties
  `).get() as { real_estate_total: number };

  const net_worth = accounts_total + real_estate_total;
  const date = new Date().toISOString().slice(0, 10);

  db.prepare(`
    INSERT OR REPLACE INTO net_worth_snapshots (date, accounts_total, real_estate_total, net_worth)
    VALUES (?, ?, ?, ?)
  `).run(date, accounts_total, real_estate_total, net_worth);

  // Per-asset observations for the same day — the append-only history that
  // net_worth_snapshots (a single total) can't reconstruct after the fact.
  const observe = db.transaction(() => {
    for (const a of db.prepare('SELECT id, balance FROM accounts WHERE hidden = 0').all() as { id: string; balance: number }[]) {
      recordRealObservation(db, a.id, date, a.balance);
    }
    for (const m of db.prepare('SELECT id, value FROM manual_assets').all() as { id: number; value: number }[]) {
      recordRealObservation(db, `manual:${m.id}`, date, m.value);
    }
    for (const p of db.prepare('SELECT id, zestimate, mortgage_balance FROM properties WHERE zestimate IS NOT NULL').all() as { id: number; zestimate: number; mortgage_balance: number }[]) {
      recordRealObservation(db, `property:${p.id}`, date, p.zestimate - p.mortgage_balance);
    }
  });
  observe();

  console.log(`[${date}] Net worth snapshot: $${net_worth.toLocaleString()}`);
}

const LAST_RE_REFRESH = 'last_real_estate_refresh';

// Run every provider refresh to completion and report which ones failed, rather
// than letting the first rejection abort the rest. A provider being briefly
// unreachable must not cost the day its snapshot: the DB still holds the other
// providers' balances, and skipping the write would leave a hole in net-worth
// history that only a full backfill can repair.
async function settleRefreshes(jobs: { label: string; run: () => Promise<void> }[]): Promise<Map<string, unknown>> {
  const results = await Promise.allSettled(jobs.map(j => j.run()));
  const failed = new Map<string, unknown>();
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      failed.set(jobs[i].label, r.reason);
      console.error(`[refresh] ${jobs[i].label} failed:`, r.reason);
    }
  });
  return failed;
}

// A refresh where some sources failed but everything else synced and was
// snapshotted. `message` is safe to send to the browser: see describeRefreshFailures.
export class RefreshFailedError extends Error {
  constructor(message: string, readonly sources: string[]) {
    super(message);
    this.name = 'RefreshFailedError';
  }
}

// User-facing sentence naming what failed, e.g.
// "Couldn't refresh Chase (Plaid: ITEM_LOGIN_REQUIRED), real estate — everything else synced."
// Provider failures list each institution with its short reason code (built in
// refreshErrors.ts from allow-listed pieces); any other failure is reduced to just
// the source name, since an arbitrary error may carry request headers or tokens and
// must never reach a response body. Capped so a bad day stays one line.
const MAX_LISTED_FAILURES = 3;
export function describeRefreshFailures(failed: Map<string, unknown>): string {
  const items: string[] = [];
  for (const [label, reason] of failed) {
    if (reason instanceof ProviderRefreshError && reason.failures.length) {
      for (const f of reason.failures) items.push(`${f.label} (${reason.provider}: ${f.reason})`);
    } else {
      items.push(label);
    }
  }
  const shown = items.slice(0, MAX_LISTED_FAILURES).join(', ');
  const more = items.length > MAX_LISTED_FAILURES ? `, +${items.length - MAX_LISTED_FAILURES} more` : '';
  return `Couldn't refresh ${shown}${more} — everything else synced.`;
}

// Full refresh: pull latest from all account sources + Zillow, then snapshot.
// Forces a fresh SimpleFIN fetch (bypasses the daily cache) since this is the
// explicit "Sync now" action — newly-linked accounts should appear at once.
// Records the real-estate refresh time too, so the Setup "last synced" readout
// reflects that this path also pulled property values.
// This one is user-initiated, so it still reports failure after snapshotting —
// "Sync now" must not claim success when a provider didn't sync.
export async function refreshAndSnapshot(): Promise<void> {
  const failed = await settleRefreshes([
    { label: 'SimpleFIN', run: () => refreshAllAccounts(true) },
    { label: 'Plaid', run: () => refreshAllPlaid() },
    { label: 'real estate', run: () => refreshAllProperties() },
  ]);
  // Only stamp the real-estate clock on an actual refresh — stamping it after a
  // failure would suppress the startup catch-up for another 15 days.
  if (!failed.has('real estate')) setMeta(LAST_RE_REFRESH, new Date().toISOString());
  takeSnapshot();
  // The stored Investments results predate this sync: recompute them now, in
  // the background, rather than on the next visit to the page.
  refreshInvestmentResults();
  if (failed.size) throw new RefreshFailedError(describeRefreshFailures(failed), [...failed.keys()]);
}

// Accounts only (SimpleFIN + Plaid), then snapshot. Leaves real estate untouched.
// Forces a fresh SimpleFIN fetch: this is the scheduled daily refresh, and the
// 23h read-cache is also warmed by ordinary page views — so without force a
// casual visit before 6 AM would make the cron a no-op and new transactions /
// balances wouldn't sync until the cache happened to expire.
// Unattended: a failing provider is logged, and the snapshot still happens.
export async function refreshAccountsAndSnapshot(): Promise<void> {
  await settleRefreshes([
    { label: 'SimpleFIN', run: () => refreshAllAccounts(true) },
    { label: 'Plaid', run: () => refreshAllPlaid() },
  ]);
  takeSnapshot();
  refreshInvestmentResults(); // so the morning's first Investments load is already current
}

// Real estate only (Zillow), then snapshot. Leaves accounts untouched.
export async function refreshRealEstateAndSnapshot(): Promise<void> {
  const failed = await settleRefreshes([
    { label: 'real estate', run: () => refreshAllProperties() },
  ]);
  if (!failed.size) setMeta(LAST_RE_REFRESH, new Date().toISOString());
  takeSnapshot();
  refreshInvestmentResults(); // home equity is part of the allocation
}

// On startup: if real estate hasn't been refreshed in >15 days, catch up now.
// Covers the case where the server was asleep/stopped on the 1st or 15th.
export async function catchUpRealEstate(): Promise<void> {
  const last = getMeta(LAST_RE_REFRESH);
  const daysSince = last
    ? (Date.now() - new Date(last).getTime()) / (1000 * 60 * 60 * 24)
    : Infinity;

  if (daysSince > 15) {
    console.log(`[startup] Real estate last refreshed ${last ?? 'never'} — catching up...`);
    await refreshRealEstateAndSnapshot();
  }
}

export function getNetWorthHistory(days = 90): Snapshot[] {
  const db = getDb();
  // Take the most recent `days` rows, but keep them in ascending order so the
  // backfill-artifact check below sees the oldest point of the window first.
  const rows = db.prepare(`
    SELECT * FROM (
      SELECT date, accounts_total, real_estate_total, net_worth
      FROM net_worth_snapshots
      ORDER BY date DESC
      LIMIT ?
    ) ORDER BY date ASC
  `).all(days) as Snapshot[];

  // Drop the oldest point if it's a backfill boundary artifact. The first
  // backfilled date sits right at the edge of the Plaid transaction window;
  // balanceAsOf() mis-counts if a large Plaid transaction falls exactly on
  // that date, producing a >15% overnight jump that isn't a real change.
  if (rows.length >= 2) {
    const jump = Math.abs(rows[1].net_worth - rows[0].net_worth) /
      Math.max(rows[0].net_worth, rows[1].net_worth);
    if (jump > 0.15) rows.shift();
  }

  return rows.reverse();
}

export function getCurrentBreakdown(): Breakdown {
  const db = getDb();

  const accounts = db.prepare(`
    SELECT id, org_name,
           COALESCE(custom_name, name) AS name,
           (custom_name IS NOT NULL) AS renamed,
           balance, currency, category, hidden, updated_at
    FROM accounts
    ORDER BY org_name, name
  `).all() as (Omit<Account, 'renamed' | 'hidden'> & { renamed: number; hidden: number })[];

  const manualAssets = db.prepare(`
    SELECT id, name, category, value, interest_rate, updated_at FROM manual_assets WHERE kind = 'asset' ORDER BY name
  `).all() as ManualAsset[];
  // Debts go out with the balance owed as a positive number (stored negative).
  const manualLiabilities = db.prepare(`
    SELECT id, name, COALESCE(liability_type, 'other') AS liability_type, -value AS balance,
           interest_rate, monthly_payment, updated_at
    FROM manual_assets WHERE kind = 'liability' ORDER BY name
  `).all() as ManualLiability[];

  const properties = db.prepare(`
    SELECT id, address, zestimate, mortgage_balance,
           mortgage_principal, mortgage_rate, mortgage_start, mortgage_term_years,
           property_tax_annual, insurance_annual, hoa_annual, rental_income_annual, updated_at
    FROM properties ORDER BY address
  `).all() as Property[];

  // SQLite has no boolean type; convert its 0/1 here so the wire format (and
  // the shared Account type) carries real booleans instead of leaking the
  // storage convention to every consumer.
  return {
    accounts: accounts.map(a => ({ ...a, renamed: !!a.renamed, hidden: !!a.hidden })),
    manualAssets,
    manualLiabilities: manualLiabilities.map(l => ({ ...l, balance: l.balance || 0 })), // never −0
    properties,
  };
}

// Classify every visible cash/investment account into a tax bucket (by name) and
// sum balances per bucket — the starting pools for the Forecast retirement model.
// Credit-card (liability) accounts are excluded; they aren't investable assets.
export function getTaxBuckets() {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, COALESCE(custom_name, name) AS name, org_name, balance, category
    FROM accounts
    WHERE hidden = 0 AND category != 'credit'
    ORDER BY org_name, name
  `).all() as { id: string; name: string; org_name: string; balance: number; category: string }[];

  const totals: Record<TaxBucket, number> = { taxable: 0, pretax: 0, roth: 0, hsa: 0, college: 0 };
  const accounts = rows.map(r => {
    const bucket = taxBucket(`${r.name} ${r.org_name}`);
    totals[bucket] += r.balance;
    return { id: r.id, name: r.name, org_name: r.org_name, balance: r.balance, bucket };
  });

  // Manual assets named like a tax-advantaged account (e.g. a "Trump Account" no
  // aggregator can reach, or a hand-entered pension) join the list so the Forecast
  // can bucket, reassign or exclude them. Skipped:
  //  - names that classify as taxable (a car, gold): they keep the legacy behavior
  //    of being spread across the connected accounts' buckets;
  //  - rated entries (interest_rate set): the Forecast already grows those in their
  //    own fixed-rate sleeve, so bucketing them too would double-count;
  //  - liabilities (value <= 0), mirroring the credit-account exclusion above.
  // `manual:<id>` matches the observation key, and can't collide with a provider id.
  const manual = db.prepare(`
    SELECT id, name, value FROM manual_assets
    WHERE interest_rate IS NULL AND value > 0
    ORDER BY name
  `).all() as { id: number; name: string; value: number }[];
  for (const m of manual) {
    const bucket = taxBucket(m.name);
    if (bucket === 'taxable') continue;
    totals[bucket] += m.value;
    accounts.push({ id: `manual:${m.id}`, name: m.name, org_name: 'Manual assets', balance: m.value, bucket });
  }

  return { buckets: TAX_BUCKETS, totals, accounts };
}
