import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  drawnOnly,
  TIP_BOX, TIP_CURSOR_LINE, TIP_CURSOR_BAR, TIP_MAX_WIDTH, tipMaxWidth, tipRows, type TipPayloadItem,
} from './chartTooltip.ts';
import { fmtMoney } from './format.ts';

describe('tipMaxWidth', () => {
  it('caps the box at the plot width so Recharts can always fit it inside', () => {
    expect(tipMaxWidth({ width: 251.6 })).toBe(251);
    expect(tipMaxWidth({ width: 900 })).toBe(TIP_MAX_WIDTH);
    expect(tipMaxWidth({ width: 900 }, 240)).toBe(240);
  });
  it('falls back to the fixed cap before the chart has a size', () => {
    expect(tipMaxWidth(undefined)).toBe(TIP_MAX_WIDTH);
    expect(tipMaxWidth(null)).toBe(TIP_MAX_WIDTH);
    expect(tipMaxWidth({})).toBe(TIP_MAX_WIDTH);
    expect(tipMaxWidth({ width: 0 })).toBe(TIP_MAX_WIDTH);
    expect(tipMaxWidth({ width: Number.NaN })).toBe(TIP_MAX_WIDTH);
    expect(tipMaxWidth(undefined, 180)).toBe(180);
  });
});

describe('drawnOnly', () => {
  it('drops a line switched off while the tooltip is open, and leaves nothing when all are off', () => {
    const payload = [{ dataKey: 'total', value: 5 }, { dataKey: 'SPY', value: 7 }];
    expect(drawnOnly(payload, k => k === 'total').map(i => i.dataKey)).toEqual(['total']);
    expect(tipRows(drawnOnly(payload, () => false), v => ({ value: String(v) }))).toEqual([]);
    expect(drawnOnly(undefined, () => true)).toEqual([]);
  });
});

describe('tipRows', () => {
  const money = (v: number) => ({ value: fmtMoney(v) });
  it('formats each series with the app formatter, swatch from the stroke', () => {
    const payload: TipPayloadItem[] = [
      { name: 'Net Worth', dataKey: 'net_worth', value: 1_234_567.4, stroke: 'var(--text)', color: 'var(--text)' },
      { name: 'Home equity', dataKey: 'real_estate_total', value: -2500, stroke: 'var(--green)' },
    ];
    expect(tipRows(payload, money)).toEqual([
      { name: 'Net Worth', value: '$1,234,567', color: 'var(--text)' },
      { name: 'Home equity', value: '−$2,500', color: 'var(--green)' },
    ]);
  });
  it('uses the fill (or color) when there is no stroke, e.g. bars', () => {
    expect(tipRows([{ name: 'Income', value: 10, stroke: 'none', fill: 'var(--accent)' }], money)[0].color).toBe('var(--accent)');
    expect(tipRows([{ name: 'Income', value: 10, color: 'var(--red)', fill: 'var(--accent)' }], money)[0].color).toBe('var(--red)');
  });
  it('skips non-numbers, hidden series, legend-only entries and rows the chart drops', () => {
    const payload: TipPayloadItem[] = [
      { name: 'a', value: null }, { name: 'b', value: 'x' }, { name: 'c', value: Number.NaN },
      { name: 'd', value: 1, hide: true }, { name: 'e', value: 1, type: 'none' },
      { name: 'f', value: 2 }, { name: 'g', value: 3 },
    ];
    expect(tipRows(payload, (v, item) => (item.name === 'g' ? null : money(v))).map(r => r.name)).toEqual(['f']);
    expect(tipRows(undefined, money)).toEqual([]);
  });
  it('lets the chart rename a row, and falls back to the dataKey', () => {
    expect(tipRows([{ dataKey: 'total', value: 5 }], v => ({ value: `${v}%`, name: 'All accounts' }))[0])
      .toMatchObject({ name: 'All accounts', value: '5%' });
    expect(tipRows([{ dataKey: 'total', value: 5 }], money)[0].name).toBe('total');
    expect(tipRows([{ dataKey: () => 1, value: 5 }], money)[0].name).toBe('');
  });
  it('passes a privacy mask through untouched', () => {
    expect(tipRows([{ name: 'x', value: 5 }], () => ({ value: '••••' }))[0].value).toBe('••••');
  });
});

describe('the tooltip surface comes from theme tokens', () => {
  it('surface, border, shadow and ink are all tokens', () => {
    expect(TIP_BOX).toMatchObject({
      background: 'var(--surface)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-pop)',
      color: 'var(--text)', borderRadius: 8, fontSize: 12,
    });
    expect(TIP_CURSOR_LINE.stroke).toBe('var(--muted)');
    expect(TIP_CURSOR_BAR.fill).toBe('var(--muted)');
  });
});

// Every chart's tooltip goes through the shared shell (components/ChartTooltip.tsx),
// so none styles its own box again: no contentStyle / labelStyle / itemStyle on
// a Recharts <Tooltip>, and every <Tooltip> takes the shared tipProps().
const src = fileURLToPath(new URL('..', import.meta.url));
function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

// Deliberate exceptions, by file and exact snippet. None today: add one with a
// reason if a chart ever genuinely needs Recharts' default tooltip styling.
const ALLOWED: { file: string; contains: string; why: string }[] = [];

describe('chart tooltips use the shared shell', () => {
  const sources = files(src).map(f => ({ rel: relative(src, f).split('\\').join('/'), text: readFileSync(f, 'utf8') }));

  it('no chart styles its own Recharts tooltip', () => {
    const found: string[] = [];
    for (const { rel, text } of sources) {
      text.split('\n').forEach((line, i) => {
        if (!/\b(contentStyle|labelStyle|itemStyle)\s*=/.test(line)) return;
        if (ALLOWED.some(a => a.file === rel && line.includes(a.contains))) return;
        found.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(found).toEqual([]);
  });

  it('every Recharts <Tooltip> takes the shared tipProps()', () => {
    const charts = sources.filter(s => /import[^;]*\bTooltip\b[^;]*from 'recharts'/s.test(s.text));
    expect(charts.length).toBeGreaterThanOrEqual(8);
    for (const { rel, text } of charts) {
      // Each tag's opening (up to its content/props) names tipProps.
      const tags = text.split('<Tooltip').slice(1);
      for (const t of tags) expect(t.slice(0, 200), rel).toMatch(/tipProps\(/);
    }
  });

  it('every allow-listed exception still exists (drop it when it goes)', () => {
    for (const a of ALLOWED) {
      expect(readFileSync(join(src, a.file), 'utf8'), `${a.file} (${a.why})`).toContain(a.contains);
    }
  });
});
