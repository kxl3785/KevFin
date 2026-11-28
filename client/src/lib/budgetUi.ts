import type { KeyboardEvent } from 'react';
import { fmtDate, fmtMoney } from './format.ts';

// Small UI helpers shared by the Budget page and its popups.

// A transaction's amount the way every Budget row shows it: signed and with
// cents, "−$45.10" for money out and "+$3,120.44" for money in. Totals stay
// unsigned (fmtMoney); only individual transactions carry the sign.
export function fmtTxnAmount(n: number): string {
  return fmtMoney(n, { cents: true, sign: true });
}

// The colour of a category's group, as the server supplies it in the budget
// taxonomy. Every category pill on the Budget page tints itself with it, so a
// category is the same colour on every tab. Unknown categories are muted.
export function categoryColor(groups: { color?: string; categories: { name: string }[] }[] | undefined, category: string): string {
  return groups?.find(g => g.categories.some(c => c.name === category))?.color ?? 'var(--muted)';
}

// A transaction date the way every Budget list shows it: "Jun 18" within the
// current year, "Jun 18, 2025" otherwise. Never ISO ("2026-06-18") or "6/18/26".
export function fmtTxnDate(d: string | Date): string {
  const y = typeof d === 'string' ? Number(d.slice(0, 4)) : d.getFullYear();
  return fmtDate(d, { year: y !== new Date().getFullYear() });
}

// Whether a posted timestamp carries a time of day. A row that only has a date
// (an imported CSV row, a feed that posts dates) is stored as midnight UTC of
// that date; read in local time west of UTC that is the evening before, so the
// detail popup said "Posted Nov 23, 6:00 PM" for a row dated Nov 24. Such a
// timestamp is a date, not a moment, and is shown as its date alone.
export const postedHasTime = (postedAt?: number | null): boolean => !!postedAt && postedAt % 86400 !== 0;

// When a transaction posted: "Nov 24, 9:15 AM" when the bank gave a time,
// otherwise just the row's own date, "Nov 24".
export function fmtPosted(date: string, postedAt?: number | null): string {
  if (!postedHasTime(postedAt)) return fmtTxnDate(date);
  const d = new Date(postedAt! * 1000);
  return `${fmtTxnDate(d)}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

// The local calendar day a transaction posted on (YYYY-MM-DD), for comparing
// with the day it was transacted. A date-only row posted on its own date.
export function postedDay(date: string, postedAt?: number | null): string {
  return postedHasTime(postedAt) ? new Date(postedAt! * 1000).toLocaleDateString('en-CA') : date;
}

// Props that make a non-<button> element (a table row with controls inside it)
// act as one: focusable, announced as a button, and activated with Enter/Space.
// The key handler ignores keys that bubbled up from a control INSIDE the row
// (its category picker, a remove button), so those keep working on their own.
export function rowProps(onActivate: () => void, opts: { role?: 'button' | 'checkbox'; checked?: boolean } = {}) {
  return {
    role: opts.role ?? 'button',
    tabIndex: 0,
    ...(opts.checked !== undefined ? { 'aria-checked': opts.checked } : {}),
    onClick: onActivate,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); }
    },
  };
}
