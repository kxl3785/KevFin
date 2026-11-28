import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChartTip, TipRow, tipProps } from './ChartTooltip.tsx';
import { TIP_CURSOR_BAR, TIP_CURSOR_LINE, TIP_WRAPPER_STYLE } from '../lib/chartTooltip.ts';

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();

describe('ChartTip', () => {
  it('draws title, rows and footnote in the shared box', () => {
    const html = renderToStaticMarkup(
      <ChartTip active viewBox={{ width: 260 }} title="Jun 3, 2026"
        rows={[{ name: 'Net Worth', value: '$1,000', color: 'var(--text)' }, { name: 'Range', value: '$1 – $2', muted: true }]}
        foot="today's dollars" />,
    );
    expect(text(html)).toBe("Jun 3, 2026 Net Worth $1,000 Range $1 – $2 today's dollars");
    expect(html).toContain('box-shadow:var(--shadow-pop)');
    expect(html).toContain('background:var(--surface)');
    expect(html).toContain('max-width:260px');
    // A muted row has no swatch; a series row has one.
    expect(html.match(/aria-hidden="true"/g)).toHaveLength(1);
  });

  it('draws nothing while inactive or empty', () => {
    expect(renderToStaticMarkup(<ChartTip active={false} title="x" />)).toBe('');
    expect(renderToStaticMarkup(<ChartTip rows={[]} />)).toBe('');
  });

  it('takes a tighter cap, and children for custom content', () => {
    const html = renderToStaticMarkup(<ChartTip maxWidth={150}><b>Japan</b> · 4.0%</ChartTip>);
    expect(html).toContain('max-width:150px');
    expect(text(html)).toBe('Japan · 4.0%');
  });
});

describe('TipRow', () => {
  it('puts the name left and the value right, unwrapped', () => {
    const html = renderToStaticMarkup(<TipRow name="Income" value="−$2,000" color="var(--accent)" />);
    expect(html).toContain('margin-left:auto');
    expect(html).toContain('white-space:nowrap');
    expect(text(html)).toBe('Income −$2,000');
  });
});

describe('tipProps', () => {
  it('gives line charts a dashed guide and bar charts a band, with the shared wrapper', () => {
    expect(tipProps()).toEqual({ cursor: TIP_CURSOR_LINE, wrapperStyle: TIP_WRAPPER_STYLE });
    expect(tipProps('bar').cursor).toBe(TIP_CURSOR_BAR);
  });
});
