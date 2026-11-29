import { describe, it, expect } from 'vitest';
import { testChildEnv, parseReport, describeNoReport, stderrTail, singleFlight } from './tests.js';

// Setup's "Run validation tests" runs this suite in a child process. These
// cover the pure parts of that runner.
describe('testChildEnv', () => {
  it("drops the server's DB_PATH so the run matches npm test", () => {
    const env = testChildEnv({ PATH: '/usr/bin', DB_PATH: '/volume1/kevfin/kevfin.db', NODE_ENV: 'production' });
    expect('DB_PATH' in env).toBe(false);
    expect(env.PATH).toBe('/usr/bin');
    expect(env.CI).toBe('true');
    expect(env.NODE_ENV).toBe('test');
  });

  it('does not change the environment it was given', () => {
    const parent = { DB_PATH: '/x.db' };
    testChildEnv(parent);
    expect(parent.DB_PATH).toBe('/x.db');
  });
});

describe('parseReport', () => {
  const root = '/srv/kevfin/server';
  it('maps the Vitest JSON report into the result, paths relative and colours stripped', () => {
    const r = parseReport({
      success: false, numTotalTests: 3, numPassedTests: 2, numFailedTests: 1,
      testResults: [{
        name: '/srv/kevfin/server/src/util/amortization.test.ts', status: 'failed',
        assertionResults: [
          { fullName: 'pays off on time', status: 'passed', duration: 3 },
          { title: 'rounds cents', status: 'failed', failureMessages: ['\x1b[31mexpected 1 to be 2\x1b[39m'] },
        ],
      }],
    }, root, 4200);
    expect(r).toMatchObject({ available: true, success: false, durationMs: 4200, numTotal: 3, numPassed: 2, numFailed: 1 });
    expect(r.files[0].name).toBe('src/util/amortization.test.ts');
    expect(r.files[0].tests[0]).toEqual({ title: 'pays off on time', status: 'passed', durationMs: 3, failureMessages: [] });
    expect(r.files[0].tests[1].failureMessages).toEqual(['expected 1 to be 2']);
    expect(r.error).toBeUndefined();
  });

  it('is a pass only when tests ran and all passed', () => {
    expect(parseReport({ success: true, numTotalTests: 5, numPassedTests: 5 }, root, 1).success).toBe(true);
    expect(parseReport({ success: true, numTotalTests: 0 }, root, 1).success).toBe(false);
    expect(parseReport({}, root, 1)).toMatchObject({ success: false, numTotal: 0, files: [] });
  });
});

describe('describeNoReport', () => {
  it('says plainly that the time limit stopped the run', () => {
    const r = describeNoReport({ killed: true, signal: 'SIGTERM', code: null, stderr: 'RUN v2.1.9' }, 10 * 60_000);
    expect(r.timedOut).toBe(true);
    expect(r.error).toBe(
      'The tests were stopped after 10 minutes without finishing. On a slow disk the run can take '
      + 'several minutes; try again, or run `npm test --prefix server` in a terminal.');
  });

  it('names a short limit in seconds', () => {
    expect(describeNoReport({ killed: true }, 5000).error).toMatch(/^The tests were stopped after 5 seconds/);
  });

  it('tells a crash apart, with the end of stderr trimmed and uncoloured', () => {
    const stderr = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')
      + '\n\x1b[31mError: Cannot find module vitest/config\x1b[39m\n\n';
    const r = describeNoReport({ killed: false, code: 1, stderr }, 10 * 60_000);
    expect(r.timedOut).toBe(false);
    expect(r.error).toMatch(/^The test runner exited \(code 1\) without writing a report\.\n\nLast output:\n/);
    expect(r.error).toContain('Error: Cannot find module vitest/config');
    expect(r.error).not.toContain('\x1b');
    expect(r.error).not.toContain('line 5\n');
    expect(r.error.trimEnd()).toBe(r.error);
  });

  it('reports a signal, and leaves out an empty stderr', () => {
    expect(describeNoReport({ signal: 'SIGKILL', stderr: '' }, 1).error)
      .toBe('The test runner was ended by SIGKILL without writing a report.');
  });
});

describe('stderrTail', () => {
  it('caps a very long tail', () => {
    const t = stderrTail('x'.repeat(5000), 12, 100);
    expect(t.length).toBe(101);
    expect(t.startsWith('…')).toBe(true);
  });
});

describe('singleFlight', () => {
  it('a second call while one is running joins it instead of starting another', async () => {
    let starts = 0;
    let release!: (v: number) => void;
    const run = singleFlight(() => { starts++; return new Promise<number>(r => { release = r; }); });
    const a = run();
    const b = run();
    expect(b).toBe(a);
    release(42);
    expect(await a).toBe(42);
    expect(await b).toBe(42);
    expect(starts).toBe(1);
    // Once settled, the next call is a fresh run.
    const c = run();
    expect(starts).toBe(2);
    release(7);
    expect(await c).toBe(7);
  });

  it('a failed run does not block the next one', async () => {
    let n = 0;
    const run = singleFlight(async () => { n++; if (n === 1) throw new Error('boom'); return n; });
    await expect(run()).rejects.toThrow('boom');
    expect(await run()).toBe(2);
  });
});
