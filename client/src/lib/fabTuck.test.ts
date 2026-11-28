import { describe, it, expect } from 'vitest';
import { nextTuck, TUCK_EDGE, TUCK_THRESHOLD } from './fabTuck.ts';

const VIEW = 800, PAGE = 4000;

describe('nextTuck', () => {
  it('tucks the button away while scrolling down mid-page', () => {
    expect(nextTuck({ tucked: false, anchorY: 500 }, 520, VIEW, PAGE)).toEqual({ tucked: true, anchorY: 520 });
  });

  it('brings it back when scrolling up', () => {
    expect(nextTuck({ tucked: true, anchorY: 1500 }, 1480, VIEW, PAGE)).toEqual({ tucked: false, anchorY: 1480 });
  });

  it('ignores a small move, but slow scrolling still adds up', () => {
    const start = { tucked: false, anchorY: 1000 };
    const small = nextTuck(start, 1000 + TUCK_THRESHOLD - 2, VIEW, PAGE);
    expect(small).toBe(start);
    expect(nextTuck(small, 1000 + TUCK_THRESHOLD + 2, VIEW, PAGE).tucked).toBe(true);
  });

  it('always shows near the top and at the end of the page', () => {
    expect(nextTuck({ tucked: true, anchorY: 0 }, TUCK_EDGE - 1, VIEW, PAGE).tucked).toBe(false);
    expect(nextTuck({ tucked: true, anchorY: 3000 }, PAGE - VIEW, VIEW, PAGE).tucked).toBe(false);
  });
});
