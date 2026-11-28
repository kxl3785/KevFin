import { describe, it, expect } from 'vitest';
import { scrollLeftToShow } from './scrollRow.ts';

describe('scrollLeftToShow', () => {
  // A 300px-wide row of eight 48px buttons (384px in all), opened at the start.
  const row = { scrollLeft: 0, clientWidth: 300, scrollWidth: 384 };
  const btn = (i: number) => ({ offsetLeft: i * 48, offsetWidth: 48 });
  it('scrolls the selected "ALL" (the last button), cut off at the right, fully into view', () => {
    const left = scrollLeftToShow(row, btn(7));
    expect(left).toBe(84); // the row's end: 336 + 48 − 300, capped at 384 − 300
    expect(btn(7).offsetLeft + 48).toBeLessThanOrEqual(left + 300);
  });
  it('leaves a button already in view where it is', () => {
    expect(scrollLeftToShow(row, btn(2))).toBe(0);
    expect(scrollLeftToShow({ ...row, scrollLeft: 40 }, btn(3))).toBe(40);
  });
  it('scrolls back for a button off the left edge', () => {
    expect(scrollLeftToShow({ ...row, scrollLeft: 84 }, btn(0))).toBe(0);
    expect(scrollLeftToShow({ ...row, scrollLeft: 84 }, btn(1))).toBe(40);
  });
  it('never scrolls past either end', () => {
    expect(scrollLeftToShow({ scrollLeft: 0, clientWidth: 400, scrollWidth: 384 }, btn(7))).toBe(0);
  });
});
