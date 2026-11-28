// The one look for every chart's hover tooltip (and the map / exposure hover
// cards), so they stop drifting apart chart by chart.
//
// The standard, taken from the best of what the charts already did:
// - Surface: --surface card with a 1px --border, 8px radius, 8px 12px padding and
//   the theme's --shadow-pop (Midnight's is a dark drop, Mist and Ember a soft one).
// - Type: 12px at 1.5 line height in --text. The title (a date, an age, a label)
//   is 600 weight; a footnote ("today's dollars") is 11px --muted.
// - Rows: an 8px colour swatch, the series name in --muted on the left, the value
//   on the right in 600 weight tabular figures, never broken. When the two don't
//   fit side by side the value drops to its own line, still right-aligned, and a
//   long name wraps; nothing is cut off.
// - Numbers: the app's own formatters (lib/format.ts): whole dollars on chart
//   points, a true minus sign (−$1,234), dates as "Oct 24, 2026". Each chart keeps
//   its privacy rule by handing in its masking money function.
// - Cursor: a dashed --muted guide line on line/area charts, a faint --muted band
//   on bar charts.
// - On screen: Recharts keeps the tooltip inside the plot area unless it is wider
//   than the plot (allowEscapeViewBox defaults to false in 2.15), in which case it
//   pins it to the plot's left edge and lets it run off the card's right side. So
//   the box is capped at the plot's width (tipMaxWidth), which Recharts hands every
//   custom tooltip as `viewBox`; with that cap it always fits.
import type { CSSProperties } from 'react';

/** The tooltip's surface: background, border, radius, padding, shadow, type. */
export const TIP_BOX: CSSProperties = {
  background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8,
  padding: '8px 12px', boxShadow: 'var(--shadow-pop)',
  fontSize: 12, lineHeight: 1.5, color: 'var(--text)',
  boxSizing: 'border-box', whiteSpace: 'normal', overflowWrap: 'break-word',
};

/** The title line (date / age / label). */
export const TIP_TITLE: CSSProperties = { fontWeight: 600, marginBottom: 2, color: 'var(--text)' };

/** A muted footnote under the rows. */
export const TIP_FOOT: CSSProperties = { color: 'var(--muted)', fontSize: 11, marginTop: 2 };

/** Hover guides: a dashed line on line/area charts, a faint band on bar charts. */
export const TIP_CURSOR_LINE = { stroke: 'var(--muted)', strokeWidth: 1, strokeDasharray: '3 3' };
export const TIP_CURSOR_BAR = { fill: 'var(--muted)', fillOpacity: 0.12 };

/** Widest a tooltip may be: never wider than this, nor than the plot it sits on. */
export const TIP_MAX_WIDTH = 360;

/**
 * The cap for a tooltip on a plot `viewBox.width` wide. Recharts clamps the box's
 * left edge to the plot's left edge, so a box no wider than the plot ends inside
 * it. Before the first layout (no width yet) only the fixed cap applies.
 */
export function tipMaxWidth(viewBox?: { width?: number } | null, cap = TIP_MAX_WIDTH): number {
  const w = viewBox?.width;
  if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) return cap;
  return Math.max(0, Math.min(cap, Math.floor(w)));
}

/** One readout row: swatch colour (optional), name, already-formatted value. */
export interface TipRowData { name: string; value: string; color?: string; muted?: boolean }

/** What Recharts passes a custom tooltip for each series under the pointer. */
export interface TipPayloadItem {
  name?: string | number; dataKey?: unknown; value?: unknown;
  color?: string; stroke?: string; fill?: string;
  hide?: boolean; type?: string;
  payload?: Record<string, unknown>;
}

/**
 * Rows for the series under the pointer, in the order given. `format` turns an
 * item into its row value and name; return null to leave the item out (e.g. a
 * stacked base or a line that only repeats another). Items without a finite
 * number are skipped, as are hidden series and legend-only ('none') entries,
 * as Recharts' own content does. The swatch is the series' stroke (or fill) colour.
 */
export function tipRows(
  payload: readonly TipPayloadItem[] | undefined,
  format: (value: number, item: TipPayloadItem) => { name?: string; value: string } | null,
): TipRowData[] {
  const rows: TipRowData[] = [];
  for (const item of payload ?? []) {
    if (item.hide || item.type === 'none') continue;
    const v = item.value;
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const out = format(v, item);
    if (!out) continue;
    const color = item.stroke && item.stroke !== 'none' ? item.stroke : item.color ?? item.fill;
    const key = typeof item.dataKey === 'string' || typeof item.dataKey === 'number' ? item.dataKey : '';
    rows.push({ name: out.name ?? String(item.name ?? key), value: out.value, color });
  }
  return rows;
}

/**
 * The payload items for lines still drawn. Recharts keeps the last payload
 * until the pointer moves, so a line switched off while the tooltip is open
 * would go on showing its value (with every line off, a tooltip for a chart
 * with nothing on it). The chart says which series are drawn.
 */
export function drawnOnly<T extends TipPayloadItem>(payload: readonly T[] | undefined, isDrawn: (key: string) => boolean): T[] {
  return (payload ?? []).filter(item => isDrawn(String(item.dataKey ?? '')));
}

/**
 * Wrapper props every chart's <Tooltip> shares. The outline is dropped because
 * the box is only a readout (Recharts' wrapper is not focusable), and it sits
 * above the plot's own layers.
 */
export const TIP_WRAPPER_STYLE: CSSProperties = { outline: 'none', zIndex: 5 };
