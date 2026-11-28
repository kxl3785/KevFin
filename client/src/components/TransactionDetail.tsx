import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import MerchantIcon from './MerchantIcon.tsx';
import { parseNumOrNull } from '../lib/parseNum.ts';
import { fmtMoney } from '../lib/format.ts';
import { fmtTxnDate } from '../lib/budgetUi.ts';
import { useModalDialog } from '../hooks/useModalDialog.ts';
import { backdropProps, UNSAVED_ATTR } from '../lib/modalStack.ts';
import DialogCloseButton from './DialogCloseButton.tsx';

// Normalized shape any transaction row can hand to the detail popup. Only payee,
// amount and date are required; the rest render when present.
export interface TxnDetail {
  id?: string;                  // transaction id — when present, the amount is editable
  amountEdited?: boolean;       // the amount is already a user override
  payee: string;
  merchant?: string;
  amount: number;
  category?: string;
  account?: string;
  date: string;                 // posted date, YYYY-MM-DD
  postedAt?: number;            // unix seconds (for time-of-day)
  transactedAt?: number | null; // unix seconds — when the purchase actually happened
  description?: string;         // raw bank descriptor (what auto-categorization matches on)
  memo?: string;
  suggested?: string;           // auto keyword guess for this row
  importedCategory?: string;    // original CSV category (Monarch etc.) for imported rows
}

// Module singleton so ANY transaction row can open the one shared popup without
// threading props/context through every list. The provider registers itself.
let _open: (t: TxnDetail) => void = () => {};
export function openTxnDetail(t: TxnDetail) { _open(t); }

// Local calendar day — bank dates are local 'YYYY-MM-DD' strings and the
// timestamps render via toLocaleString, so a UTC day here would mismatch both.
const dayStr = (unix?: number | null) => (unix ? new Date(unix * 1000).toLocaleDateString('en-CA') : '');
function fmtDate(iso: string) { return fmtTxnDate(iso); }
function fmtDateTime(unix: number) {
  const d = new Date(unix * 1000);
  return `${fmtTxnDate(d)}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

// A charge is entered as one bill; Recurring tracks a monthly equivalent. The
// cadence says how often the charge actually recurs so the right run-rate is added.
const CADENCES = [
  { key: 'monthly', label: 'Monthly', months: 1 },
  { key: 'quarterly', label: 'Quarterly', months: 3 },
  { key: 'annual', label: 'Annual', months: 12 },
] as const;
type Cadence = (typeof CADENCES)[number]['key'];

// What Escape does in the detail popup: cancel an open amount edit first, then close.
export function txnEscape(amtDraft: string | null, cancelEdit: () => void, close: () => void) {
  return () => { if (amtDraft != null) cancelEdit(); else close(); };
}

function DetailRow({ label, value, mono }: { label: string; value?: string; mono?: boolean }) {
  if (!value) return null;
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '8px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }}>
      <span style={{ color: 'var(--muted)', flexShrink: 0 }}>{label}</span>
      <span style={{ textAlign: 'right', wordBreak: 'break-word', fontFamily: mono ? 'ui-monospace, SFMono-Regular, monospace' : undefined }}>{value}</span>
    </div>
  );
}

/**
 * Renders ONE shared transaction-detail modal. Mount it once inside the area
 * whose rows should be clickable; rows call `openTxnDetail(txn)` to show it, so
 * the popup looks and behaves identically everywhere.
 */
export function TransactionDetailProvider({ children, privacy, onChanged }: { children: ReactNode; privacy?: boolean; onChanged?: () => void }) {
  const [txn, setTxn] = useState<TxnDetail | null>(null);
  // Per-open status of the "mark as recurring" action.
  const [recurring, setRecurring] = useState<'idle' | 'choosing' | 'saving' | 'done' | 'error'>('idle');
  const [cadence, setCadence] = useState<Cadence>('monthly');
  const [addedMonthly, setAddedMonthly] = useState(0);
  // Amount editing: an in-progress draft (null = not editing) and a saved local
  // override so the modal reflects the new value without a refetch.
  const [amtDraft, setAmtDraft] = useState<string | null>(null);
  const [localAmount, setLocalAmount] = useState<number | null>(null);
  const [amtBusy, setAmtBusy] = useState(false);
  const openTxn = (t: TxnDetail) => { setRecurring('idle'); setCadence('monthly'); setAmtDraft(null); setLocalAmount(null); setAmtBusy(false); setTxn(t); };
  useEffect(() => { _open = openTxn; return () => { if (_open === openTxn) _open = () => {}; }; }, []);
  // A single transaction shows its cents ($4.99, not "$5").
  const money = (n: number) => (privacy ? '••••••' : fmtMoney(n, { cents: true }));
  const close = () => setTxn(null);
  // Focus kept inside, page behind held still, focus back on the row on close.
  // Esc closes the popup — but while the amount editor is open it just cancels the edit.
  const dialogRef = useModalDialog(!!txn, txnEscape(amtDraft, () => setAmtDraft(null), close));

  // The amount currently shown (a just-saved override wins over the loaded value).
  const shownAmount = txn ? (localAmount ?? txn.amount) : 0;
  const isEdited = !!txn && (localAmount != null || !!txn.amountEdited);

  async function saveAmount() {
    if (!txn?.id || amtDraft == null) return;
    // Amounts are money: keep cents, drop anything finer (a typo like 3120.443).
    const parsed = parseNumOrNull(amtDraft);
    const v = parsed == null ? 0 : Math.round(parsed * 100) / 100;
    if (!(v > 0)) { setAmtDraft(null); return; }
    setAmtBusy(true);
    try {
      const r = await fetch(`/api/budget/transaction/${encodeURIComponent(txn.id)}/amount`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: v }),
      });
      if (r.ok) { setLocalAmount((shownAmount < 0 ? -1 : 1) * Math.abs(v)); setAmtDraft(null); onChanged?.(); }
    } finally { setAmtBusy(false); }
  }
  async function resetAmount() {
    if (!txn?.id) return;
    setAmtBusy(true);
    try {
      await fetch(`/api/budget/transaction/${encodeURIComponent(txn.id)}/amount`, { method: 'DELETE' });
      onChanged?.();
      setTxn(null); // reverted on the server; close so the refreshed list shows it
    } finally { setAmtBusy(false); }
  }

  // Recurring takes a MONTHLY amount, so a quarterly or annual bill is spread over
  // its period (÷3 / ÷12) rather than being added at the full charge every month.
  const monthsPer = CADENCES.find(c => c.key === cadence)!.months;
  const monthlyEquiv = Math.round((Math.abs(shownAmount) / monthsPer) * 100) / 100;
  async function markRecurring() {
    if (!txn) return;
    setRecurring('saving');
    try {
      const res = await fetch('/api/recurring', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payee: txn.payee, category: txn.category, amount: monthlyEquiv }),
      });
      if (res.ok) setAddedMonthly(monthlyEquiv);
      setRecurring(res.ok ? 'done' : 'error');
    } catch { setRecurring('error'); }
  }

  const postedDay = txn ? (txn.postedAt ? dayStr(txn.postedAt) : txn.date) : '';
  const transDay = txn ? dayStr(txn.transactedAt) : '';
  const showTransacted = !!transDay && transDay !== postedDay;

  return (
    <>
      {children}
      {txn && createPortal(
        <div {...backdropProps(close)}
          style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 5000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Transaction: ${txn.payee}`}
            ref={dialogRef} tabIndex={-1}
            // A changed amount that isn't saved yet: a stray backdrop click mustn't drop it.
            {...{ [UNSAVED_ATTR]: amtDraft != null && amtDraft !== String(Math.abs(Math.round(shownAmount * 100) / 100)) ? '' : undefined }}
            style={{ outline: 'none', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, width: 440, maxWidth: '100%', maxHeight: '85vh', overflowY: 'auto', boxShadow: 'var(--shadow-modal)' }}>
            {/* Header: merchant, category, amount */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '18px 20px', borderBottom: '1px solid var(--border)' }}>
              <MerchantIcon merchant={txn.merchant || txn.payee} label={txn.payee} size={40} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <p style={{ fontSize: 16, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{txn.payee}</p>
                {txn.category && <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>{txn.category}</p>}
              </div>
              {amtDraft != null && !privacy ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }} onClick={e => e.stopPropagation()}>
                  <span style={{ color: 'var(--muted)', fontSize: 14 }}>$</span>
                  <input value={amtDraft} onChange={e => setAmtDraft(e.target.value)} autoFocus inputMode="decimal"
                    onFocus={e => e.currentTarget.select()} // typing replaces the old amount instead of appending to it
                    onKeyDown={e => { if (e.key === 'Enter') saveAmount(); if (e.key === 'Escape') { e.preventDefault(); setAmtDraft(null); } }}
                    aria-label="Amount"
                    style={{ width: 84, padding: '4px 6px', fontSize: 15, textAlign: 'right' }} />
                  <button className="btn-primary" disabled={amtBusy} onClick={saveAmount} style={{ fontSize: 12, padding: '4px 9px' }}>{amtBusy ? '…' : 'Save'}</button>
                </div>
              ) : (
                txn.id && !privacy ? (
                  <button type="button"
                    onClick={() => setAmtDraft(String(Math.abs(Math.round(shownAmount * 100) / 100)))}
                    title="Click to edit the amount"
                    style={{ background: 'transparent', padding: 0, fontSize: 18, fontWeight: 700, color: shownAmount > 0 ? 'var(--green)' : 'var(--text)', flexShrink: 0, cursor: 'text', borderBottom: '1px dashed var(--border)' }}
                  >{money(shownAmount)}{isEdited && <span title="You edited this amount — reset it below to restore the original"> ✎</span>}</button>
                ) : (
                  <p style={{ fontSize: 18, fontWeight: 700, color: shownAmount > 0 ? 'var(--green)' : 'var(--text)', flexShrink: 0 }}>
                    {money(shownAmount)}{isEdited && <span title="You edited this amount"> ✎</span>}
                  </p>
                )
              )}
              <DialogCloseButton onClick={close} style={{ marginTop: 0, marginRight: -8 }} />
            </div>
            {/* Detail rows — the extra data we normally hide per-row */}
            <div style={{ padding: '6px 20px 8px' }}>
              <DetailRow label="Account" value={txn.account} />
              <DetailRow label="Posted" value={txn.postedAt ? fmtDateTime(txn.postedAt) : fmtDate(txn.date)} />
              {showTransacted && <DetailRow label="Transacted" value={fmtDate(transDay)} />}
              <DetailRow label="Bank description" value={txn.description} mono />
              <DetailRow label="Memo" value={txn.memo} />
              {txn.merchant && txn.merchant.toLowerCase() !== txn.payee.toLowerCase() && (
                <DetailRow label="Merchant" value={txn.merchant} mono />
              )}
              {txn.importedCategory && txn.importedCategory !== txn.category && (
                <DetailRow label="Imported category" value={txn.importedCategory} />
              )}
              {txn.suggested && txn.suggested !== 'Miscellaneous' && txn.suggested !== txn.category && (
                <DetailRow label="Auto-suggested" value={`✨ ${txn.suggested}`} />
              )}
            </div>
            {isEdited && (
              <div style={{ padding: '0 20px 4px' }}>
                <button className="btn-ghost" disabled={amtBusy} onClick={resetAmount}
                  style={{ fontSize: 12, padding: '5px 12px', color: 'var(--muted)' }}>
                  ↩ Reset to original amount
                </button>
              </div>
            )}
            {/* Mark as recurring: first say how often it bills, so the monthly equivalent is right. */}
            {(recurring === 'choosing' || recurring === 'saving' || recurring === 'error') && (
              <div style={{ margin: '0 20px 10px', padding: '10px 12px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10 }}>
                <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>How often is this {money(Math.abs(shownAmount))} charge billed?</p>
                <div role="radiogroup" aria-label="Billing cadence" style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                  {CADENCES.map(c => (
                    <button key={c.key} type="button" role="radio" aria-checked={cadence === c.key} onClick={() => setCadence(c.key)}
                      style={{ flex: 1, fontSize: 12, padding: '6px 4px', borderRadius: 8, cursor: 'pointer',
                        background: cadence === c.key ? 'var(--accent-dim)' : 'transparent', color: 'var(--text)',
                        border: `1px solid ${cadence === c.key ? 'var(--accent)' : 'var(--border)'}` }}>{c.label}</button>
                  ))}
                </div>
                <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>Will be added at <strong style={{ color: 'var(--text)' }}>{money(monthlyEquiv)}/mo</strong>.</p>
                {recurring === 'error' && <p style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>Couldn’t add it — try again.</p>}
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button className="btn-ghost" disabled={recurring === 'saving'} onClick={() => setRecurring('idle')} style={{ fontSize: 12, padding: '5px 12px' }}>Cancel</button>
                  <button className="btn-primary" disabled={recurring === 'saving'} onClick={markRecurring} style={{ fontSize: 12, padding: '5px 12px' }}>
                    {recurring === 'saving' ? 'Adding…' : 'Add to Recurring'}
                  </button>
                </div>
              </div>
            )}
            <div style={{ padding: '4px 20px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              {recurring === 'done' ? (
                <span role="status" style={{ fontSize: 12, color: 'var(--green)' }}>✓ Added at {money(addedMonthly)}/mo — edit in Recurring</span>
              ) : (
                <button className="btn-ghost" style={{ fontSize: 13, padding: '6px 14px' }}
                  disabled={recurring === 'choosing' || recurring === 'saving' || recurring === 'error'}
                  title="Track this merchant on the Recurring page"
                  onClick={() => setRecurring('choosing')}>
                  🔁 Mark as recurring
                </button>
              )}
              <button className="btn-ghost" style={{ fontSize: 13, padding: '6px 16px' }} onClick={close}>Close</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
