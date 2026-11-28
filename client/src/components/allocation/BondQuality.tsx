import { useId, useState } from 'react';
import { namedList } from '../../lib/fundFees.ts';
import { displayName } from '../../lib/nameCase.ts';
import { sharesText } from '../../lib/investments.ts';
import { CARD, CardHeader, NOTE, SubHeading } from './ui.tsx';

// Credit quality of the bonds inside the user's funds (Investments page),
// weighted by how many bond dollars each fund holds. Ratings come from each
// fund's published breakdown (Yahoo); funds without one are left out and the
// coverage note says how much that is. Drawn as one stacked bar with a legend,
// in the Dashboard's .db-bar / .db-legend style. Under it, "Held in" lists
// the positions those bond dollars come from and the accounts holding them,
// as a ranked list in the "What you own" card's style. Choosing a grade (its
// legend entry, or its segment in the bar) narrows that list to the funds
// behind the grade: each one's dollars at it and its share of it.

export interface BondSummary {
  value: number; coverage: number;
  byRating: BondRating[];
  govShare: number | null; avgDuration: number | null; avgMaturity?: number | null;
  // Largest first. Absent from results stored before it existed: the card
  // then shows no "Held in" list.
  heldIn?: BondHolding[];
}
// unrated: the fund publishes no credit breakdown, so it's in no grade.
export interface BondHolding { symbol: string; name: string; value: number; accounts: { name: string; value: number }[]; unrated?: boolean }
// contributors: the funds behind the grade, largest first, adding up to its
// value. Empty (or absent) in results stored before it existed: the grades
// are then not choosable until the result refreshes.
export interface BondRating { name: string; value: number; pct: number; contributors?: BondHolding[] }

// Rows shown before "Show all": a longer list folds to its largest five (six
// or fewer just show, rather than hide a single row behind a button).
const HELD_LIMIT = 5;

// Investment grade (BBB and up) in the accent colour, getting lighter down the
// scale; below investment grade in amber, unrated in muted grey. Never colour
// alone: the legend names each rating and the facts line states the IG share.
const INVESTMENT_GRADE = new Set(['AAA', 'AA', 'A', 'BBB']);
const ORDER = ['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'Below B', 'Not rated'];
const IG_SHADE: Record<string, number> = { AAA: 100, AA: 72, A: 46, BBB: 26 };

function swatch(name: string): string {
  if (INVESTMENT_GRADE.has(name)) return `color-mix(in srgb, var(--accent) ${IG_SHADE[name]}%, var(--surface-2))`;
  return name === 'Not rated' ? 'var(--muted)' : 'var(--amber)';
}

// "3%" / "0.4%" / "<0.1%": whole percents unless that would hide a sliver.
const share = (p: number) => (p >= 0.01 ? `${Math.round(p * 100)}%` : p >= 0.001 ? `${(p * 100).toFixed(1)}%` : '<0.1%');

// A grade as an adjective: "AA bonds", "Below-B bonds", "Unrated bonds".
const gradeWords = (name: string) => (name === 'Not rated' ? 'Unrated' : name === 'Below B' ? 'Below-B' : name);

export default function BondQuality({ bonds, money, reserveRight = 0, initialGrade = null }: {
  bonds: BondSummary; money: (n: number) => string; reserveRight?: number;
  /** The grade chosen on first render (the tests start with one chosen). */
  initialGrade?: string | null;
}) {
  const rated = bonds.byRating.filter(r => r.pct > 0.0005).sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name));
  // The grades' shares as text, adding up to 100% between them.
  const gradeText = new Map(sharesText(rated.map(r => r.pct)).map((t, i) => [rated[i].name, t]));
  const shareOf = (r: BondRating) => gradeText.get(r.name) ?? share(r.pct);
  const ig = rated.filter(r => INVESTMENT_GRADE.has(r.name)).reduce((s, r) => s + r.pct, 0);
  // One grade at a time; choosing it again goes back to all of them. A stored
  // result from before grades listed their funds leaves them as plain labels.
  const [grade, setGrade] = useState<string | null>(initialGrade);
  const choosable = rated.some(r => r.contributors?.length);
  const chosen = choosable ? rated.find(r => r.name === grade) ?? null : null;
  const toggle = (name: string) => setGrade(g => (g === name ? null : name));
  // The funds with no breakdown (in no grade), by name, for the notes below.
  const noBreakdown = (bonds.heldIn ?? []).filter(h => h.unrated).map(h => h.symbol || h.name);
  const facts: string[] = [];
  if (rated.length) facts.push(`${(ig * 100).toFixed(0)}% investment grade`);
  if (bonds.govShare != null) facts.push(`${(bonds.govShare * 100).toFixed(0)}% U.S. government`);
  if (bonds.avgDuration != null) facts.push(`average duration ${bonds.avgDuration.toFixed(1)} years`);
  else if (bonds.avgMaturity != null) facts.push(`average maturity ${bonds.avgMaturity.toFixed(1)} years`);
  return (
    <section aria-label="Bond quality" style={{ ...CARD, height: '100%', boxSizing: 'border-box' }}>
      <CardHeader reserveRight={reserveRight} title="Bond quality"
        tip="Credit ratings of the bonds inside your funds, from each fund's published breakdown. US government bonds are rated AA, so they're counted there too; the US-government share is shown separately. Duration is how much a fund's price moves when rates change: about that many percent per 1-point move. Maturity is how long until the bonds are repaid, on average."
        subtitle={`${money(bonds.value)} of bonds inside your funds, weighted by bond dollars.`} />
      {rated.length === 0 ? (
        <p style={NOTE}>None of your bond funds publish a credit-quality breakdown.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* The bar's segments answer a click too (a mouse shortcut); the
              legend's buttons are the controls a keyboard and a screen reader
              use, so the bar stays one described picture. The chosen grade is
              outlined and the others fade, in both. */}
          <span className={'db-bar' + (choosable ? ' bq-bar' : '')} style={{ height: 12 }} role="img"
            aria-label={`Bonds by credit rating: ${rated.map(r => `${r.name} ${shareOf(r)}`).join(', ')}`}>
            {rated.map(r => (
              <i key={r.name} title={`${r.name} · ${shareOf(r)} · ${money(r.value)}${choosable ? (chosen?.name === r.name ? ' · click to show every grade' : ' · click for the funds behind it') : ''}`}
                className={chosen ? (chosen.name === r.name ? 'on' : 'off') : undefined}
                onClick={choosable ? () => toggle(r.name) : undefined}
                style={{ width: `${r.pct * 100}%`, background: swatch(r.name) }} />
            ))}
          </span>
          {choosable ? (
            <span className="db-legend bq-legend" role="group" aria-label="Credit grades: choose one to see the funds behind it">
              {rated.map(r => (
                <button key={r.name} type="button" className="bq-grade"
                  aria-pressed={chosen?.name === r.name} onClick={() => toggle(r.name)}>
                  {/* The dollars on hover sit on the content, not the button, so
                      the button's name stays "AA 73%". */}
                  <span title={money(r.value)}><GradeLabel r={r} text={shareOf(r)} dim={!!chosen && chosen.name !== r.name} /></span>
                </button>
              ))}
            </span>
          ) : (
            <span className="db-legend">
              {rated.map(r => <span key={r.name} title={money(r.value)}><GradeLabel r={r} text={shareOf(r)} /></span>)}
            </span>
          )}
        </div>
      )}
      {facts.length > 0 && <p style={{ fontSize: 13, marginTop: 14 }}>{facts.join(' · ')}</p>}
      {bonds.coverage < 0.95 && (
        <p style={{ ...NOTE, marginTop: 8 }}>
          Ratings cover {(bonds.coverage * 100).toFixed(0)}% of your bond holdings; the rest are in funds that don’t publish a breakdown{noBreakdown.length ? ` (${namedList(noBreakdown)})` : ''}.
        </p>
      )}
      {chosen ? (
        <HeldIn key={chosen.name} rows={chosen.contributors ?? []} total={chosen.value} money={money} grade={chosen.name} onClear={() => setGrade(null)}
          note={[
            chosen.name === 'Not rated' ? 'Bonds that their own funds report as unrated.' : '',
            bonds.coverage < 0.9995
              ? `${noBreakdown.length ? namedList(noBreakdown) : 'Funds that publish no breakdown'} ${noBreakdown.length === 1 ? 'is' : 'are'} in no grade; as in the bar, these dollars are scaled up to cover ${noBreakdown.length === 1 ? 'it' : 'them'}.`
              : '',
          ].filter(Boolean).join(' ')} />
      ) : bonds.heldIn && bonds.heldIn.length > 0 && <HeldIn rows={bonds.heldIn} total={bonds.value} money={money} />}
    </section>
  );
}

// A legend entry: swatch, grade, share, and in words when it's below
// investment grade (the swatch's amber is never the only sign).
// Dimmed (another grade is chosen): the swatch fades and the share drops to
// the muted text colour, so the words keep their contrast.
function GradeLabel({ r, text, dim = false }: { r: BondRating; text: string; dim?: boolean }) {
  return (
    <>
      <span className="db-swatch" style={{ background: swatch(r.name), opacity: dim ? 0.35 : 1 }} />
      {r.name} <strong style={{ color: dim ? 'var(--muted)' : 'var(--text)', fontWeight: dim ? 500 : 600 }}>{text}</strong>
      {!INVESTMENT_GRADE.has(r.name) && r.name !== 'Not rated' && <span> (below investment grade)</span>}
    </>
  );
}

// Where the bond dollars sit: each position with its bond dollars, its share of
// all bond dollars (a bar, as in "What you own") and, muted under it, the
// accounts holding it (each account's bond dollars in its tooltip). With a
// grade chosen, the same list for that grade alone: each fund's dollars at it
// and its share of it, and a way back to every grade.
function HeldIn({ rows, total, money, grade, onClear, note }: {
  rows: BondHolding[]; total: number; money: (n: number) => string;
  grade?: string; onClear?: () => void; note?: string;
}) {
  const [all, setAll] = useState(false);
  const listId = useId();
  const folds = rows.length > HELD_LIMIT + 1;
  const shown = folds && !all ? rows.slice(0, HELD_LIMIT) : rows;
  const of = grade ? `${grade} ` : '';
  // Each row's share of the total, as text that adds up across the whole list.
  const texts = sharesText(rows.map(r => (total > 0 ? r.value / total : 0)));
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: '18px 0 6px' }}>
        {grade ? (
          <SubHeading tip={`The funds whose bonds are rated ${grade === 'Not rated' ? 'as unrated' : grade}, largest first: each one’s dollars at this grade and its share of the grade, with the accounts that hold it.`}
            tipLabel={`${gradeWords(grade)} bonds`} style={{ margin: 0 }}>{gradeWords(grade)} bonds are held in</SubHeading>
        ) : (
          <SubHeading tip="The funds your bond dollars come from, largest first, with the accounts that hold them. A fund that's only partly bonds (a balanced or target-date fund) counts only its bond part."
            tipLabel="Held in" style={{ margin: 0 }}>Held in</SubHeading>
        )}
        {grade && onClear && <button type="button" className="inv-link" onClick={onClear}>Show every grade</button>}
      </div>
      {note && <p style={{ ...NOTE, margin: '0 0 6px' }}>{note}</p>}
      <ul id={listId} className="inv-held">
        {shown.map((r, i) => {
          const pct = total > 0 ? r.value / total : 0;
          const label = r.symbol || r.name;
          return (
            <li key={label} className="inv-held-row">
              <span className="inv-rank-label" title={r.symbol && r.name ? `${r.symbol} · ${displayName(r.name)}` : label}>
                <strong style={{ fontWeight: 600 }}>{label}</strong>
                {r.symbol && r.name && r.name !== r.symbol && <small>{displayName(r.name)}</small>}
              </span>
              <span className="inv-rank-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, pct * 100)}%` }} /></span>
              <span className="inv-rank-pct">{texts[i]}</span>
              <span className="inv-rank-amt">{money(r.value)}</span>
              {r.accounts.length > 0 && (
                <span className="inv-held-accts">
                  <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>in </span>
                  {r.accounts.map((a, i) => (
                    <span key={a.name} title={`${money(a.value)} of ${of}bonds in ${a.name}`}>{i > 0 && ' · '}{a.name}</span>
                  ))}
                </span>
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
