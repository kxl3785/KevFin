import { useId, useRef, useState } from 'react';
import { usePersistentState } from '../../hooks/usePersistentState.ts';
import WorldMap from '../WorldMap.tsx';
import { SecLookThroughNotice } from '../SecContactEmail.tsx';
import { isGeographic } from '../../lib/countryExposure.ts';
import { aliasCue, aliasWords, isPseudoStock, isRealSector, topConcentration } from '../../lib/investments.ts';
import { CARD, CardHeader } from './ui.tsx';
import { displayName } from '../../lib/nameCase.ts';

// "What you own" on the Investments page: the three look-through lists of the
// earlier page (country / region, sector, stock) as tabs of one card. In each
// list the percent leads and dollars follow, every bar is the accent colour,
// and click a row to see what it's made of (and, for a stock, a quiet line of
// the accounts holding it, as Bond quality's "Held in" list has). Rows that
// aren't really members of the list (the bond / cash part of funds,
// "diversified" remainders, places not on the map) are one footnote worded the
// same way on every tab, "Also in your funds: …", with "Show them" to list them
// too. All shares are of invested money (brokerage), excluding real estate and
// other assets.

type Money = (n: number) => string;
interface Contributor { label: string; value: number }
interface Slice { name: string; value: number; pct: number; contributors: Contributor[]; code?: string }
interface AccountHolding { name: string; value: number }
// note: how the row was derived, in plain words (what share of Berkshire was
// opened into the stocks in its 13F, and as of when). aliases: the company's
// other tickers the server folded into this row (GOOG under GOOGL, 2330 under
// TSM). Two rows may share a symbol — one exchange code, two companies (BN is
// Brookfield and Danone) — so the symbol alone isn't a key.
interface StockExposure { symbol: string; name: string; value: number; pct: number; sources: Contributor[]; accounts: AccountHolding[]; note?: string; aliases?: string[] }

interface Row { key: string; label: string; sublabel?: string; footLabel?: string; value: number; pct: number; detail: Contributor[]; detailHeading: string; detailUnit: string; accounts?: AccountHolding[]; note?: string; aliases?: string[] }

type Tab = 'regions' | 'sectors' | 'stocks';
const TABS: [Tab, string][] = [['regions', 'Regions'], ['sectors', 'Sectors'], ['stocks', 'Stocks']];
const LIMIT = 8;

// A share too small to show at one decimal still reads as something, not "0.0%".
const pctText = (p: number) => (p > 0 && p < 0.0005 ? '<0.1%' : `${(p * 100).toFixed(1)}%`);
// Plain names for each list's pseudo-rows: the row's label when shown, and the
// same words in lower case for the footnote.
const PSEUDO_STOCK: Record<string, string> = { '— non-equity —': 'Bonds, commodities and cash', '— diversified —': 'Beyond published holdings' };
const PSEUDO_FOOT: Record<string, string> = { '— non-equity —': 'bonds, commodities and cash', '— diversified —': 'the part beyond their published holdings' };
const PSEUDO_REGION: Record<string, string> = {
  'Bonds / Commodities / Cash': 'Bonds, commodities and cash', 'International / Other': 'International, country not given',
  Other: 'Other places', Crypto: 'Crypto',
};
const PSEUDO_SECTOR: Record<string, string> = {
  Bonds: 'Bonds', 'Cash / Other': 'Cash and other', 'Commodities / Alternatives': 'Commodities and alternatives', Crypto: 'Crypto',
};
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
// The tails of the one footnote wording, per tab.
const FOOT_TAIL: Record<'regions' | 'sectors' | 'stocks', string> = {
  regions: '. These aren’t places on the map.',
  sectors: '. These aren’t company shares, so they have no sector.',
  stocks: '. These aren’t single stocks.',
};

// One ranked list with drill-down. `extra` rows (the footnoted pseudo-rows) are
// appended, muted, when the user asks to see them.
function RankList({ rows, extra, money, label, showExtra, initialOpen = null }: { rows: Row[]; extra: Row[]; money: Money; label: string; showExtra: boolean; initialOpen?: string | null }) {
  const [open, setOpen] = useState<string | null>(initialOpen);
  const [showAll, setShowAll] = useState(false);
  const listId = useId();
  const shown = showAll ? rows : rows.slice(0, LIMIT);
  const all = showExtra ? [...shown, ...extra] : shown;
  // Bars are scaled to the biggest row on screen, so a 79% "United States"
  // doesn't leave everything else as a sliver… but they still read as shares.
  const max = Math.max(0.0001, ...all.map(r => r.pct));
  const extraKeys = new Set(extra.map(r => r.key));
  return (
    <div>
      <div id={listId} role="list" aria-label={label}>
        {all.map(r => {
          const isOpen = open === r.key;
          const hasAccts = !!r.accounts?.length;
          return (
            <div key={r.key} role="listitem" style={{ position: 'relative' }}>
              <button type="button" className={'inv-rank-row' + (extraKeys.has(r.key) ? ' muted' : '')} aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : r.key)}
                title={[r.aliases?.length ? `${r.label}, ${aliasWords(r.aliases)}` : null, r.note, hasAccts ? 'Click for the accounts and the breakdown' : "Click to see what's counted here"].filter(Boolean).join('\n')}>
                {/* A stock's symbol and its other-tickers cue never truncate; the
                    name between them is what gives way (an ellipsis, down to
                    nothing in a narrow card). The cue is short and hidden from
                    screen readers, which hear every alias in words right after
                    the symbol: "GOOGL, also GOOG, Alphabet Inc". */}
                <span className="inv-rank-label inv-rank-split">
                  <span aria-hidden="true" className="inv-marker">{isOpen ? '▾' : '▸'}</span>
                  <strong className={r.sublabel !== undefined ? 'inv-rank-sym' : undefined} style={{ fontWeight: 600 }}>{r.label}</strong>
                  {r.aliases?.length ? <span className="sr-only">{`, ${aliasWords(r.aliases)}, `}</span> : null}
                  {r.sublabel && <small className="inv-rank-name">{r.sublabel}</small>}
                  {r.aliases?.length ? <small className="inv-rank-also" aria-hidden="true">· {aliasCue(r.aliases)}</small> : null}
                </span>
                <span className="inv-rank-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (r.pct / max) * 100)}%` }} /></span>
                <span className="inv-rank-pct">{pctText(r.pct)}</span>
                <span className="inv-rank-amt">{money(r.value)}</span>
              </button>
              {isOpen && (
                <div style={{ margin: '4px 0 8px 18px', paddingLeft: 10, borderLeft: '2px solid var(--border)' }}>
                  {r.note && <p style={{ fontSize: 12, color: 'var(--muted)', margin: '0 0 6px' }}>{r.note}</p>}
                  {r.aliases?.length ? <p style={{ fontSize: 12, color: 'var(--muted)', margin: '0 0 6px' }}>Also listed as {r.aliases.join(', ')}, counted here as one company.</p> : null}
                  {/* The accounts holding it: one quiet line, each with its
                      dollars, as Bond quality's "Held in" list shows them. */}
                  {hasAccts && (
                    <p className="inv-held-accts" style={{ margin: '0 0 6px' }}>
                      Held in {r.accounts!.map((a, i) => (
                        <span key={a.name}>{i > 0 && ' · '}{a.name} <span style={{ fontVariantNumeric: 'tabular-nums' }}>{money(a.value)}</span></span>
                      ))}
                    </p>
                  )}
                  <p className="section-label" style={{ marginBottom: 4 }}>{r.detailHeading}</p>
                  {r.detail.map(c => (
                    <div key={c.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, padding: '3px 0', color: 'var(--muted)' }}>
                      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName(c.label)}</span>
                      <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        <strong style={{ color: 'var(--text)', fontWeight: 600 }}>{r.value ? (c.value / r.value * 100).toFixed(1) : '0.0'}%</strong> of this {r.detailUnit} · {money(c.value)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {rows.length > LIMIT && (
        <button type="button" className="inv-link" aria-expanded={showAll} aria-controls={listId} onClick={() => setShowAll(s => !s)}
          style={{ marginTop: 6 }}>
          {showAll ? 'Show fewer' : `Show all ${rows.length.toLocaleString('en-US')}`}
        </button>
      )}
    </div>
  );
}

// "Also in your funds: bonds, commodities and cash 5.9% and the part beyond
// their published holdings 1.5% (7.4% in all). These aren't single stocks."
// The footnote naming the pseudo-rows, with a toggle that lists them.
function Footnote({ extra, tail, show, onToggle }: { extra: Row[]; tail: string; show: boolean; onToggle: () => void }) {
  if (!extra.length) return null;
  const total = extra.reduce((s, r) => s + r.pct, 0);
  return (
    <p className="inv-fine">
      Also in your funds:{' '}
      {extra.map((r, i) => (
        <span key={r.key}>{i > 0 ? (i === extra.length - 1 ? ' and ' : ', ') : ''}{r.footLabel ?? r.label} {r.pct > 0 && r.pct < 0.0005 ? 'under 0.1%' : pctText(r.pct)}</span>
      ))}
      {extra.length > 1 ? ` (${pctText(total)} in all)` : ''}{/^[.,;]/.test(tail) ? tail : ` ${tail}`}{' '}
      <button type="button" className="inv-link" aria-expanded={show} onClick={onToggle}>{show ? 'Hide them' : 'Show them'}</button>
    </p>
  );
}

export default function ExposureCard({ byCountry, bySector, byStock, money, lookThrough, onLookThroughSaved, reserveRight = 0, initialOpen = null }: {
  byCountry: Slice[];
  bySector: Slice[];
  byStock: StockExposure[];
  money: Money;
  lookThrough?: { issue: 'no-contact' | 'blocked'; detail: string };
  onLookThroughSaved: () => void;
  reserveRight?: number;
  /** The row open on first render, by its key (the tests start with one open). */
  initialOpen?: string | null;
}) {
  const [tabPref, setTab] = usePersistentState<Tab>('mon.exposureTab', 'regions');
  const tab: Tab = TABS.some(([t]) => t === tabPref) ? tabPref : 'regions';
  // "Show them" is per tab: listing the sector footnote's rows says nothing
  // about the regions or stocks lists.
  const [showExtraBy, setShowExtraBy] = useState<Record<Tab, boolean>>({ regions: false, sectors: false, stocks: false });
  const showExtra = showExtraBy[tab];
  const toggleExtra = () => setShowExtraBy(m => ({ ...m, [tab]: !m[tab] }));
  const tabIds = useId();
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ regions: null, sectors: null, stocks: null });

  const slice = (s: Slice, unit: string, names?: Record<string, string>): Row => {
    const label = names?.[s.name] ?? s.name;
    return { key: s.name, label, footLabel: names ? lower(label) : undefined, value: s.value, pct: s.pct, detail: s.contributors, detailHeading: 'Counted from', detailUnit: unit };
  };
  const regionRows = byCountry.filter(s => isGeographic(s.name)).map(s => slice(s, 'country'));
  const regionExtra = byCountry.filter(s => !isGeographic(s.name)).map(s => slice(s, 'bucket', PSEUDO_REGION));
  const sectorRows = bySector.filter(s => isRealSector(s.name)).map(s => slice(s, 'sector'));
  // Every bucket of at least a cent is named, however small its share: the
  // rows and the footnote then account for all of it (a $134 sliver of
  // commodities used to vanish, leaving the card at 99.9%). Below a cent is
  // rounding left over from moving Berkshire's part into its stocks' sectors.
  const sectorExtra = bySector.filter(s => !isRealSector(s.name) && s.value >= 0.01).map(s => slice(s, 'bucket', PSEUDO_SECTOR));
  // Keys: symbol and name, with a count should even that pair repeat.
  const seenKeys = new Map<string, number>();
  const stockKey = (s: StockExposure) => {
    const base = `${s.symbol}|${s.name}`;
    const n = seenKeys.get(base) ?? 0;
    seenKeys.set(base, n + 1);
    return n ? `${base}|${n}` : base;
  };
  const stock = (s: StockExposure, pseudo: boolean): Row => ({
    key: stockKey(s), aliases: pseudo ? undefined : s.aliases, label: pseudo ? (PSEUDO_STOCK[s.symbol] ?? s.name) : s.symbol, footLabel: pseudo ? PSEUDO_FOOT[s.symbol] : undefined, sublabel: pseudo ? undefined : displayName(s.name), value: s.value, pct: s.pct,
    detail: s.sources, detailHeading: 'Exposure via', detailUnit: pseudo ? 'bucket' : 'stock', accounts: s.accounts, note: s.note,
  });
  const stockRows = byStock.filter(s => !isPseudoStock(s.symbol)).map(s => stock(s, false));
  const stockExtra = byStock.filter(s => isPseudoStock(s.symbol)).map(s => stock(s, true));
  const conc = topConcentration(byStock);

  // Arrow keys move between tabs (the WAI-ARIA tabs pattern).
  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.findIndex(([t]) => t === tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
    setTab(next);
    tabRefs.current[next]?.focus();
    e.preventDefault();
  };

  const tabs = (
    <div className="inv-tabs" role="tablist" aria-label="What you own by" onKeyDown={onTabKey}>
      {TABS.map(([t, label]) => (
        <button key={t} ref={el => { tabRefs.current[t] = el; }} type="button" role="tab" id={`${tabIds}-${t}`}
          aria-selected={tab === t} aria-controls={`${tabIds}-panel`} tabIndex={tab === t ? 0 : -1}
          onClick={() => setTab(t)}>{label}</button>
      ))}
    </div>
  );

  return (
    <section aria-label="What you own" style={{ ...CARD, height: '100%', boxSizing: 'border-box' }}>
      <CardHeader reserveRight={reserveRight} title="What you own" controls={tabs}
        tip="Includes what's inside your funds, added up across every account. Shares are of invested money, excluding real estate and other assets. Click any row to see what it's made of."
        subtitle="Inside your funds too · share of invested money" />
      {lookThrough && <SecLookThroughNotice issue={lookThrough.issue} detail={lookThrough.detail} onSaved={onLookThroughSaved} />}

      <div id={`${tabIds}-panel`} role="tabpanel" aria-labelledby={`${tabIds}-${tab}`}>
        {tab === 'regions' && (
          <>
            <div style={{ marginBottom: 12 }}><WorldMap data={byCountry} money={money} /></div>
            <RankList rows={regionRows} extra={regionExtra} money={money} label="Exposure by country" showExtra={showExtra} />
            <Footnote extra={regionExtra} tail={FOOT_TAIL.regions} show={showExtra} onToggle={toggleExtra} />
          </>
        )}
        {tab === 'sectors' && (
          <>
            <RankList rows={sectorRows} extra={sectorExtra} money={money} label="Exposure by sector" showExtra={showExtra} />
            <Footnote extra={sectorExtra} tail={FOOT_TAIL.sectors} show={showExtra} onToggle={toggleExtra} />
          </>
        )}
        {tab === 'stocks' && (
          <>
            {conc && (
              <p className="inv-callout" style={{ marginBottom: 10 }}>
                Your top {conc.symbols.length} stocks ({conc.symbols.join(', ')}) are <strong>{pctText(conc.pct)}</strong> of everything invested
                {conc.viaFunds >= 0.5 ? ', mostly through your funds.' : conc.viaFunds > 0 ? ', mostly held directly.' : ', all held directly.'}
              </p>
            )}
            <RankList rows={stockRows} extra={stockExtra} money={money} label="Exposure by stock" showExtra={showExtra} initialOpen={initialOpen} />
            <Footnote extra={stockExtra} tail={FOOT_TAIL.stocks} show={showExtra} onToggle={toggleExtra} />
          </>
        )}
      </div>
    </section>
  );
}
