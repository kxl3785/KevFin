// Pure helpers behind the dashboard's summary cards: how net worth moved over the
// last 30 days and year to date, the 90-day sparkline, how accounts split between
// investing / cash / other, and when a mortgage is scheduled to be paid off.
// Kept free of React so the date and money edges are covered by tests.

import type { Account, ManualAsset, Snapshot } from '@shared/apiTypes';
import { fmtDate } from './format.ts';

/** Which series the user has left switched on (the KPI cards toggle them). */
export interface Composition { accounts: boolean; realEstate: boolean }

/** A snapshot's net worth restricted to the switched-on series. */
export function composedValue(s: Snapshot, c: Composition): number {
  return (c.accounts ? s.accounts_total : 0) + (c.realEstate ? s.real_estate_total : 0);
}

/** Snapshots oldest-first (the API returns newest-first). */
export function ascending(history: Snapshot[]): Snapshot[] {
  return [...history].sort((a, b) => a.date.localeCompare(b.date));
}

/** "YYYY-MM-DD" shifted back `days` calendar days. Done in UTC so DST can't skew it. */
export function isoDaysBefore(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - days));
  return t.toISOString().slice(0, 10);
}

/**
 * The snapshot in effect on `iso`: the last one dated on or before it. Null when
 * history starts after that day, so a change is never measured from a made-up base.
 */
export function snapshotOnOrBefore(asc: Snapshot[], iso: string): Snapshot | null {
  let found: Snapshot | null = null;
  for (const s of asc) {
    if (s.date.slice(0, 10) <= iso) found = s;
    else break;
  }
  return found;
}

export interface Change {
  amount: number;
  /** Fraction (0.08 = 8%). Null when the starting value is zero or negative, where a percentage means nothing. */
  pct: number | null;
}

// How far before the start day the base snapshot may be. History has gaps when the
// machine was off; past this, a "30d" chip would really be measuring months.
const MAX_BASE_GAP_DAYS = 7;

function changeFrom(asc: Snapshot[], fromIso: string, c: Composition): Change | null {
  const latest = asc[asc.length - 1];
  const base = snapshotOnOrBefore(asc, fromIso);
  if (!latest || !base || base === latest) return null;
  if (base.date.slice(0, 10) < isoDaysBefore(fromIso, MAX_BASE_GAP_DAYS)) return null;
  const start = composedValue(base, c);
  const amount = composedValue(latest, c) - start;
  return { amount, pct: start > 0 ? amount / start : null };
}

/**
 * The hero card's two changes, measured from the latest snapshot: against the
 * value 30 days earlier, and against the last value of the previous year (so
 * YTD includes January 1st's own move). Either is null when history doesn't
 * reach back that far.
 */
export function headlineChanges(history: Snapshot[], c: Composition): { d30: Change | null; ytd: Change | null } {
  const asc = ascending(history);
  const latest = asc[asc.length - 1];
  if (!latest) return { d30: null, ytd: null };
  const year = Number(latest.date.slice(0, 4));
  return {
    d30: changeFrom(asc, isoDaysBefore(latest.date, 30), c),
    ytd: changeFrom(asc, `${year - 1}-12-31`, c),
  };
}

/** Values for the hero sparkline: every snapshot in the last `days` days, oldest first. */
export function sparkValues(history: Snapshot[], c: Composition, days = 90): number[] {
  const asc = ascending(history);
  const latest = asc[asc.length - 1];
  if (!latest) return [];
  const from = isoDaysBefore(latest.date, days);
  return asc.filter(s => s.date.slice(0, 10) >= from).map(s => composedValue(s, c));
}

/**
 * The one name for each account category, in sentence case: the Accounts list's
 * group headings and the "Accounts & assets" card's mix legend both use these,
 * so the same money never goes by two names.
 */
export const ACCOUNT_CATEGORY_LABELS: Record<Account['category'], string> = {
  brokerage: 'Brokerage',
  banking: 'Cash & banking',
  credit: 'Credit cards',
  other: 'Other',
};

export type MixKey = 'investing' | 'cash' | 'other';
export interface MixSlice { key: MixKey; label: string; value: number; share: number }

// Slices of the "Accounts & assets" mix bar, from each theme's own palette:
// the accent (as the History chart draws accounts) and a chart step. Cash was
// --accent-2, a bright blue that sits outside Ember's warm palette.
export const MIX_COLORS: Record<MixKey, string> = {
  investing: 'var(--accent)',
  cash: 'var(--mix-cash)',
  other: 'var(--muted)',
};

const MIX: { key: MixKey; label: string; categories: string[] }[] = [
  { key: 'investing', label: ACCOUNT_CATEGORY_LABELS.brokerage, categories: ['brokerage'] },
  { key: 'cash', label: ACCOUNT_CATEGORY_LABELS.banking, categories: ['banking'] },
  { key: 'other', label: ACCOUNT_CATEGORY_LABELS.other, categories: ['other'] },
];

/**
 * How the positive side of "Accounts & assets" splits up. Hidden accounts are
 * left out (they're out of net worth too); credit cards and manual liabilities are
 * debt, so they're left out of the bar rather than shrinking a slice (a debt
 * entered as a negative manual entry used to shrink "Other" by its amount).
 * Empty slices are dropped.
 */
export function accountMix(accounts: Account[], manualAssets: ManualAsset[]): MixSlice[] {
  const items = [
    ...accounts.filter(a => !a.hidden).map(a => ({ category: a.category as string, value: a.balance })),
    ...manualAssets.filter(m => m.value > 0).map(m => ({ category: m.category as string, value: m.value })),
  ];
  const slices = MIX.map(m => ({
    key: m.key,
    label: m.label,
    value: items.filter(i => m.categories.includes(i.category)).reduce((s, i) => s + i.value, 0),
  })).filter(s => s.value > 0);
  const total = slices.reduce((s, x) => s + x.value, 0);
  return slices.map(s => ({ ...s, share: total > 0 ? s.value / total : 0 }));
}

/**
 * The two "as of" notes on the Dashboard mean different things, so each says
 * which it is. The hero's date is the latest daily net-worth point ("recorded
 * Nov 26"; the year only when it isn't this year); the top bar's note is when
 * balances last came in from the banks ("Balances synced 3d ago"). A point is
 * recorded every day from the balances on hand, so it can be newer than the sync.
 */
export function recordedLabel(pointDate: string, now: Date = new Date()): string {
  const sameYear = Number(pointDate.slice(0, 4)) === now.getFullYear();
  return `recorded ${fmtDate(pointDate, { year: !sameYear })}`;
}
export function syncedLabel(relative: string): string {
  return `Balances synced ${relative}`;
}

/** "YYYY-MM" of the final scheduled payment, or null without usable loan terms. */
export function payoffMonth(startISO: string | null, termYears: number | null): string | null {
  if (!startISO) return null;
  const m = /^(\d{4})-(\d{2})/.exec(startISO);
  if (!m) return null;
  const months = Math.round((termYears ?? 30) * 12);
  if (months <= 0) return null;
  // The first payment is due the month after the loan starts, so the last one
  // lands `months` months after the start month.
  const idx = Number(m[1]) * 12 + (Number(m[2]) - 1) + months;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}
