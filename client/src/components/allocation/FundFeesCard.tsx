import { useId, useState } from 'react';
import { fmtRatio } from '../../lib/feeDrag.ts';
import { displayName } from '../../lib/nameCase.ts';
import { sharesText } from '../../lib/investments.ts';
import { roundToSum } from '../../lib/rebalance.ts';
import { feeGroups, foldList, freeLine, holdingLabel, namedList } from '../../lib/fundFees.ts';
import { feeDragOver, fineMoney, sourceLabel, useForecastRates, type FeeCheckupData, type FeeRow, type Money } from './FeeCheckup.tsx';
import { CARD, CardHeader, NOTE, StatTile, SubHeading } from './ui.tsx';

// "Fund fees" on the Investments page: what the user's funds charge a year,
// the same three figures as the headline tile (yearly cost, value-weighted
// average, long-run drag; all from the one fee check-up request, so they can't
// disagree), then which holdings the fees go to. Read-only: a fee is entered or
// corrected in Positions' Fee column, which the note about missing figures
// links to. Privacy mode masks every amount (the page's formatters); fee
// percentages aren't private.

// One headline figure's slot: grows to fill its row, wraps below ~140px.
const FIGURE: React.CSSProperties = { flex: '1 1 140px', minWidth: 0, display: 'grid' };
const SR_ONLY: React.CSSProperties ={ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' };

export default function FundFeesCard({ fees, money, privacy, onShowPositions, reserveRight = 0 }: {
  fees: { data: FeeCheckupData | null; loading: boolean; error: string | null; refetch: () => unknown };
  money: Money;
  privacy: boolean;
  /** Jump to Positions, where a missing fee is entered. Gets the link's click. */
  onShowPositions?: (e: React.MouseEvent) => void;
  reserveRight?: number;
}) {
  const { data, loading, error, refetch } = fees;
  const rates = useForecastRates();
  const drag = feeDragOver(data, rates);
  const groups = feeGroups(data?.rows ?? []);
  const rate = `${Math.round(rates.expectedReturn * 1000) / 10}%`;

  let body: React.ReactNode;
  if (loading && !data) {
    body = <p role="status" style={NOTE}>Looking up fund fees…</p>;
  } else if (!data) {
    body = (
      <p role="alert" style={{ color: 'var(--red)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        Fees unavailable{error ? `: ${error}` : ''}.
        <button type="button" className="btn-ghost btn-sm" onClick={() => refetch()}>Retry</button>
      </p>
    );
  } else {
    body = (
      <>
        {data.weightedRatio == null ? (
          <p style={{ fontSize: 13 }}>
            No fee figures yet{groups.unknown.length ? '' : ': there are no holdings to look up'}.
          </p>
        ) : (
          <>
            {/* Three across when they fit; in a narrow card the first two share a
                row and the long-run figure takes the next one whole. */}
            <div role="group" aria-label="Fund fee figures" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <div style={FIGURE}><StatTile label="Cost per year" value={money(data.totalAnnualCost)} unit="/ yr" sub="at today’s balances"
                tip="Each holding’s value times its yearly fee, added up. Funds take the fee out of their value day by day, so it never shows up as a bill." /></div>
              <div style={FIGURE}><StatTile label="Average fee" value={fmtRatio(data.weightedRatio)} sub="weighted by value"
                tip="The expense ratio across your holdings with a known fee, each weighted by its value. Single stocks and cash count as 0%." /></div>
              <div style={FIGURE}><StatTile label={`Over ${rates.years} yrs`} value={drag != null ? money(drag) : '—'}
                sub={rates.fromSavedPlan ? 'with your Forecast’s rates' : 'with the Forecast’s defaults'}
                tip={`How much smaller these holdings would be after the Forecast’s horizon because of fees: each fund grown at ${rate} a year and at ${rate} less its own fee, with nothing added or taken out, the gap stated in today’s dollars. More than ${rates.years} times the yearly cost, because each year’s fee also loses the growth it would have earned. Rates ${rates.fromSavedPlan ? 'from your Forecast' : 'are the Forecast’s defaults until you set your own there'}.`} /></div>
            </div>
            {/* Nothing charging (only stocks and cash): the line below says so. */}
            {groups.charging.length > 0 && <FeeList rows={groups.charging} total={data.totalAnnualCost} money={money} privacy={privacy} />}
          </>
        )}
        {(() => {
          const line = freeLine(groups.free);
          return line && (
            <p style={{ ...NOTE, marginTop: 12 }} title={groups.free.map(holdingLabel).join(', ')}>{line}</p>
          );
        })()}
        {groups.unknown.length > 0 && (
          <p className="inv-callout" style={{ marginTop: 12 }}>
            {groups.unknown.length === 1 ? '1 holding has' : `${groups.unknown.length} holdings have`} no fee figure, so{' '}
            {groups.unknown.length === 1 ? 'it isn’t' : 'they aren’t'} in these totals: {namedList(groups.unknown.map(holdingLabel))}.{' '}
            <a href="#inv-positions" className="inv-link" onClick={onShowPositions} style={{ fontSize: 13 }}>
              Add {groups.unknown.length === 1 ? 'its fee' : 'their fees'} in Positions
            </a>
          </p>
        )}
      </>
    );
  }

  return (
    <section aria-label="Fund fees" style={{ ...CARD, height: '100%', boxSizing: 'border-box' }}>
      <CardHeader reserveRight={reserveRight} title="Fund fees"
        tip="An expense ratio is the share of a fund's value it charges each year for running it. It's taken out of the fund's value day by day, so it never shows up as a bill. Single stocks and cash charge none. Enter or correct a fee in the Fee column of Positions."
        subtitle="What your funds charge each year at today’s balances." />
      {body}
    </section>
  );
}

// "Where the fees go": each holding that charges a fee, largest yearly cost
// first, with its fee, its yearly cost and (a bar) its share of all yearly
// fees, in Bond quality's "Held in" columns. A row opens, as "What you own"
// rows do, onto the accounts holding it: the value in each and the fee that
// value pays (value × the fee, so they add up to the row). One open at a time.
// A stored result from before rows carried accounts shows plain rows.
export function FeeList({ rows, total, money, privacy, initialOpen = null }: {
  rows: { row: FeeRow; share: number }[]; total: number; money: Money; privacy: boolean;
  /** The row open on first render (the tests start with one open). */
  initialOpen?: string | null;
}) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(initialOpen);
  const listId = useId();
  const fine = fineMoney(privacy);
  // An account's share of a fee in whole dollars, as the row's own figure,
  // split by the largest-remainder method so the parts add up to exactly the
  // row's dollars ($90 + $30 is the $120 a year shown for it).
  const parts = (r: FeeRow, accounts: { value: number }[]) => roundToSum(
    accounts.map(a => (r.expenseRatio ?? 0) * a.value),
    Math.round(r.annualCost ?? accounts.reduce((t, a) => t + (r.expenseRatio ?? 0) * a.value, 0)),
  );
  const { shown, folds } = foldList(rows, all);
  const opens = rows.some(({ row }) => row.accounts?.length);
  // Each holding's share of the fees, as text that adds up across the list.
  const texts = sharesText(rows.map(x => x.share));
  return (
    <>
      <SubHeading tipLabel="Where the fees go" style={{ margin: '18px 0 6px' }}
        tip={`The holdings that charge a fee, largest yearly cost first. The bar is each one’s share of the ${money(total)} a year.${opens ? ' Click a holding to see the accounts it’s in and the fee paid in each.' : ''}`}>
        Where the fees go
      </SubHeading>
      <div className="inv-held-row" aria-hidden="true" style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4, paddingTop: 0 }}>
        <span>Holding</span>
        <span className="inv-rank-bar" style={{ background: 'none' }} />
        <span style={{ textAlign: 'right' }}>Fee</span>
        <span style={{ textAlign: 'right' }}>Cost / yr</span>
      </div>
      <ul id={listId} className="inv-held">
        {shown.map(({ row: r, share: s }, i) => {
          const label = holdingLabel(r);
          const accounts = r.accounts?.length ? r.accounts : null;
          const isOpen = !!accounts && open === r.id;
          const cells = (
            <>
              <span className="inv-rank-label">
                {accounts && <span aria-hidden="true" className="inv-marker">{isOpen ? '▾' : '▸'}</span>}
                <strong style={{ fontWeight: 600 }}>{label}</strong>
                {r.symbol && r.name && r.name !== r.symbol && <small>{displayName(r.name)}</small>}
              </span>
              <span className="inv-rank-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, s * 100)}%` }} /></span>
              <span className="inv-rank-pct">
                {fmtRatio(r.expenseRatio)}
                {r.source === 'manual' && <span aria-hidden="true" style={{ color: 'var(--accent)' }}> •</span>}
                <span style={SR_ONLY}> a year ({sourceLabel(r)}), </span>
              </span>
              <span className="inv-rank-amt">
                {fine(r.annualCost ?? 0)}<span style={SR_ONLY}> a year, {texts[i]} of your fund fees</span>
              </span>
            </>
          );
          if (!accounts) return <li key={r.id} className="inv-held-row" title={`${label} · ${sourceLabel(r)}`}>{cells}</li>;
          return (
            <li key={r.id} className="inv-held-item">
              <button type="button" className="inv-held-row inv-held-toggle" aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : r.id)} title={`${label} · ${sourceLabel(r)}`}>
                {cells}
              </button>
              {isOpen && (
                <div className="inv-held-detail">
                  <p className="inv-held-detail-head">Held in</p>
                  <ul>
                    {(() => {
                      const split = parts(r, accounts);
                      return accounts.map((a, i) => (
                        <li key={a.name}>
                          <span className="inv-held-detail-name">{a.name}</span>
                          <span className="inv-held-detail-fig">
                            <strong>{fine(split[i])}</strong> a year on {money(a.value)}
                          </span>
                        </li>
                      ));
                    })()}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {folds && (
        <button type="button" className="inv-link" aria-expanded={all} aria-controls={listId} onClick={() => setAll(a => !a)} style={{ marginTop: 4 }}>
          {all ? 'Show fewer' : `Show all ${rows.length.toLocaleString('en-US')}`}
        </button>
      )}
    </>
  );
}
