import { describe, it, expect } from 'vitest';
import { testsSummary, fmtElapsed } from './testsSummary.ts';

describe('testsSummary', () => {
  it('passed: a tick and the score', () => {
    expect(testsSummary({ success: true, durationMs: 4230, numTotal: 1167, numPassed: 1167, numFailed: 0 }))
      .toEqual({ badge: '✓ 1167/1167', line: '✓ 1167/1167 passed · 4.2s', ok: true });
  });

  it('some failed: a cross, the score and how many failed', () => {
    expect(testsSummary({ success: false, durationMs: 61_000, numTotal: 1167, numPassed: 1152, numFailed: 15 }))
      .toEqual({ badge: '✕ 1152/1167', line: '✕ 1152/1167 passed · 15 failed · 61.0s', ok: false });
  });

  it('did not run: no score, never "0/0"', () => {
    const s = testsSummary({ success: false, durationMs: 1800, numTotal: 0, numPassed: 0, numFailed: 0 });
    expect(s).toEqual({ badge: 'Did not run', line: 'Did not run', ok: false });
    expect(s.badge + s.line).not.toContain('0/0');
  });

  it('timed out: did not run, and when it was stopped', () => {
    const s = testsSummary({ success: false, durationMs: 600_100, numTotal: 0, numPassed: 0, numFailed: 0, timedOut: true });
    expect(s).toEqual({ badge: 'Did not run', line: 'Did not run · stopped after 10:00', ok: false });
  });
});

describe('fmtElapsed', () => {
  it('reads as minutes and seconds', () => {
    expect(fmtElapsed(0)).toBe('0:00');
    expect(fmtElapsed(42_900)).toBe('0:42');
    expect(fmtElapsed(605_000)).toBe('10:05');
  });
});
