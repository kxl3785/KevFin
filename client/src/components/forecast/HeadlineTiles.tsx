import type { ReactNode } from 'react';
import { answerTiles, type AnswerTile } from '../../lib/planAnswersText.ts';
import { InlineTip } from './ui.tsx';
import type { PlanAnswersState } from './usePlanAnswers.ts';

// The row of headline tiles at the top of the Forecast page: the chance the money
// lasts, the value at retirement, today's net worth, and the plan's main answers
// (safe yearly spending, earliest workable retirement, enough to stop working) —
// the figures people come to the page for, before any chart or input. Styles are
// the .fc-kpi* rules in index.css. Presentational: the numbers arrive worked out.

// One tile: label (with an optional status tag and "i"), value, one sub-line.
// `tip` is the tile's "i": the same focusable, clickable tip as everywhere else
// on the page (FitTip), never a hover-only popover.
export function HeadTile({ label, value, sub, color, tag, tip, tipLabel, hero = false, dim = false, children }: {
  label: string; value: ReactNode; sub?: ReactNode; color?: string; tag?: ReactNode;
  tip?: string; tipLabel?: string; hero?: boolean; dim?: boolean; children?: ReactNode;
}) {
  return (
    <div className={'fc-kpi' + (hero ? ' hero' : '')} style={{ opacity: dim ? 0.55 : 1 }}>
      <p className="fc-kpi-label">
        <span>
          {label}
          {tip && <InlineTip label={tipLabel ?? `About ${label.toLowerCase()}`} text={tip} width={280} />}
        </span>
      </p>
      <p className="fc-kpi-value" style={color ? { color } : undefined}>{value}{tag && <span className="fc-kpi-tag">{tag}</span>}</p>
      {children}
      {sub ? <p className="fc-kpi-sub">{sub}</p> : null}
    </div>
  );
}

// The answers shown up top, in this order; the rest stay on the "What your plan
// supports" card.
export const HEADLINE_ANSWERS: AnswerTile['key'][] = ['spend', 'retire', 'independence'];
// Shorter labels than the card's, to fit six tiles across; the "i" on each says
// exactly what the figure is.
const SHORT_LABELS: Record<AnswerTile['key'], string> = {
  spend: 'Safe living spending', retire: 'Earliest retirement', independence: 'Enough to stop working', coast: 'Enough to stop saving',
};

// The answer tiles, with a loading state while the first solve runs (and the
// previous answers dimmed while a newer one does).
// The answers are amounts in today's dollars (a yearly spending that keeps its
// buying power, a balance today), so with the page in future dollars their tiles
// say so (`todaysLabel`) rather than pass for the future dollars around them.
export function AnswerHeadTiles({ answers, money, endAge, earnerLabel, todaysLabel = false }: {
  answers: PlanAnswersState;
  money: (n: number) => string;
  endAge: number;
  earnerLabel: (i: number) => string | undefined;
  todaysLabel?: boolean;
}) {
  const r = answers.result;
  const working = answers.progress != null;
  const pctDone = Math.round((answers.progress ?? 0) * 100);
  if (!r) {
    const sub = answers.failed ? 'couldn’t be worked out' : !answers.ready ? 'waiting for your balances' : `working it out… ${pctDone}%`;
    return (<>
      {HEADLINE_ANSWERS.map(k => (
        <HeadTile key={k} label={SHORT_LABELS[k]} value={<span className="fc-kpi-wait" aria-hidden="true" />} sub={sub} />
      ))}
    </>);
  }
  const tiles = answerTiles(r, { money, endAge, earnerLabel });
  // A share-of-savings spending rule never runs out, so these answers don't apply.
  if (!tiles.length) {
    return (<>
      {HEADLINE_ANSWERS.map(k => (
        <HeadTile key={k} label={SHORT_LABELS[k]} value="—" sub="not used with a share-of-savings rule" />
      ))}
    </>);
  }
  return (<>
    {HEADLINE_ANSWERS.map(k => {
      const t = tiles.find(x => x.key === k);
      if (!t) return null;
      return (
        <HeadTile key={k} label={`${k === 'spend' ? t.label : SHORT_LABELS[k]}${todaysLabel && k !== 'retire' ? ' (today’s $)' : ''}`} value={t.value}
          tip={t.tip} tipLabel={`About ${t.label.toLowerCase()}`} dim={answers.stale}
          sub={answers.stale && working ? `${t.sub} · updating…` : t.sub}>
          {t.bar != null && (
            <div role="progressbar" aria-label={`${t.label}: progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(t.bar * 100)}
              className="fc-kpi-bar">
              <div style={{ width: `${t.bar * 100}%` }} />
            </div>
          )}
        </HeadTile>
      );
    })}
  </>);
}
