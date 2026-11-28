// The shared shell every chart's hover tooltip is drawn in. The standard it
// follows (surface, type, row layout, formats, staying on screen) is written down
// in lib/chartTooltip.ts; charts give it their own title, rows and footnote, and
// a chart with richer content (a scenario table, say) passes children instead.
import type { ReactNode } from 'react';
import {
  TIP_BOX, TIP_TITLE, TIP_FOOT, TIP_CURSOR_LINE, TIP_CURSOR_BAR, TIP_WRAPPER_STYLE, tipMaxWidth,
  type TipRowData,
} from '../lib/chartTooltip.ts';

/**
 * Swatch, name on the left, value on the right. When the two don't fit on one
 * line (a narrow plot on a phone) the value drops to its own line, still
 * right-aligned, rather than squeezing the name into a sliver.
 */
export function TipRow({ name, value, color, muted }: TipRowData) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 12 }}>
      <span style={{ flex: '1 1 auto', color: 'var(--muted)' }}>
        {color && <span aria-hidden="true" style={{
          display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: color,
          marginRight: 6, verticalAlign: 'middle', position: 'relative', top: -1,
        }} />}
        {name}
      </span>
      <span style={{
        marginLeft: 'auto', fontWeight: muted ? 400 : 600, color: muted ? 'var(--muted)' : 'var(--text)',
        fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
      }}>{value}</span>
    </div>
  );
}

/**
 * The tooltip box. Pass Recharts' `active` and `viewBox` straight through: it
 * draws nothing while inactive, and caps its width at the plot's so Recharts can
 * always place it inside the chart.
 */
export function ChartTip({ active = true, viewBox, title, rows, foot, children, maxWidth }: {
  active?: boolean;
  viewBox?: { width?: number } | null;
  title?: ReactNode;
  rows?: TipRowData[];
  foot?: ReactNode;
  children?: ReactNode;
  /** A tighter cap than the standard one, for a hover card outside Recharts. */
  maxWidth?: number;
}) {
  if (!active) return null;
  if (!rows?.length && !children && title == null) return null;
  return (
    <div className="chart-tip" style={{ ...TIP_BOX, maxWidth: tipMaxWidth(viewBox, maxWidth) }}>
      {title != null && <div style={TIP_TITLE}>{title}</div>}
      {rows?.map((r, i) => <TipRow key={`${r.name}-${i}`} {...r} />)}
      {children}
      {foot != null && <div style={TIP_FOOT}>{foot}</div>}
    </div>
  );
}

/** The <Tooltip> props every chart shares: its cursor and wrapper. */
export function tipProps(kind: 'line' | 'bar' = 'line') {
  return { cursor: kind === 'bar' ? TIP_CURSOR_BAR : TIP_CURSOR_LINE, wrapperStyle: TIP_WRAPPER_STYLE };
}
