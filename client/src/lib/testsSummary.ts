// What Setup's "Run validation tests" row says about a finished run: the short
// badge on the right of the row and the summary line under the description.
// A run in which nothing ran (killed by the time limit, or the runner failed)
// never shows a score — "0/0 passed" reads like a result, and it isn't one.

/** The fields of the server's TestRunResult (services/tests.ts) this reads. */
export interface TestsSummaryInput {
  success: boolean;
  durationMs: number;
  numTotal: number;
  numPassed: number;
  numFailed: number;
  timedOut?: boolean;
}

export interface TestsSummary {
  badge: string;
  line: string;
  ok: boolean;
}

/** 42_000 → "0:42", 605_000 → "10:05". */
export function fmtElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function testsSummary(r: TestsSummaryInput): TestsSummary {
  if (r.numTotal === 0) {
    return {
      badge: 'Did not run',
      line: r.timedOut ? `Did not run · stopped after ${fmtElapsed(r.durationMs)}` : 'Did not run',
      ok: false,
    };
  }
  const ok = r.success && r.numFailed === 0;
  const score = `${r.numPassed}/${r.numTotal}`;
  const secs = `${(r.durationMs / 1000).toFixed(1)}s`;
  return {
    badge: `${ok ? '✓' : '✕'} ${score}`,
    line: `${ok ? '✓' : '✕'} ${score} passed${r.numFailed > 0 ? ` · ${r.numFailed} failed` : ''} · ${secs}`,
    ok,
  };
}
