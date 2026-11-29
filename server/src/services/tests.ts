import { execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, readFileSync, rmSync, mkdtempSync } from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// This file lives in src/services (dev, via tsx) or dist/services (prod build);
// either way the server package root — and node_modules/.bin — is two levels up.
const SERVER_ROOT = path.join(__dirname, '../..');
const VITEST_BIN = path.join(SERVER_ROOT, 'node_modules/.bin/vitest');

// How long a run may take before the child is killed. A fast disk finishes the
// suite in seconds, but from a synced folder it has been seen to take over three
// minutes, so the limit is generous.
export const TEST_RUN_LIMIT_MS = 10 * 60_000;

// Vitest is a dev dependency, so it is absent from a production install. When the
// binary isn't there the feature is simply unavailable — same posture as the
// optional Claude assistant binary.
export function testsAvailable(): boolean {
  return existsSync(VITEST_BIN);
}

export interface TestCase {
  title: string;
  status: string; // 'passed' | 'failed' | 'skipped' | ...
  durationMs: number;
  failureMessages: string[];
}
export interface TestFile {
  name: string;
  status: string;
  tests: TestCase[];
}
export interface TestRunResult {
  available: boolean;
  success: boolean;
  durationMs: number;
  numTotal: number;
  numPassed: number;
  numFailed: number;
  files: TestFile[];
  // Why nothing (or not everything) ran, in plain words. Set when no report came back.
  error?: string;
  // The run was killed by TEST_RUN_LIMIT_MS rather than finishing.
  timedOut?: boolean;
}

/**
 * The environment the test child runs in: the server's own, minus DB_PATH, so
 * the run behaves exactly like `npm test`. On a NAS the server's DB_PATH points
 * at the real database, and one shared DB_PATH for every test file is what made
 * the lookup tests see each other's stored rows. Nothing needs it: each test
 * that uses a database sets its own temporary one, and getDb() refuses the
 * default path under Vitest (db/schema.ts), so no test can open real data.
 * NODE_ENV is pinned to 'test' (what Vitest would pick) so a production
 * server's NODE_ENV doesn't leak into the run.
 */
export function testChildEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...parent, CI: 'true', NODE_ENV: 'test' };
  delete env.DB_PATH;
  return env;
}

// Strip terminal control sequences (colours, cursor moves) so text renders
// cleanly in the browser.
export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

// Shape of the Jest-compatible JSON report Vitest writes.
interface RawAssertion { fullName?: string; title?: string; status?: string; duration?: number; failureMessages?: string[] }
interface RawFile { name?: string; status?: string; assertionResults?: RawAssertion[] }
export interface RawReport { success?: boolean; numTotalTests?: number; numPassedTests?: number; numFailedTests?: number; testResults?: RawFile[] }

/** Turn Vitest's JSON report into the result the Setup row shows. */
export function parseReport(report: RawReport, serverRoot: string, durationMs: number): TestRunResult {
  const files: TestFile[] = (report.testResults ?? []).map(f => ({
    name: f.name ? path.relative(serverRoot, f.name) || f.name : '(unknown)',
    status: f.status ?? 'unknown',
    tests: (f.assertionResults ?? []).map(a => ({
      title: a.fullName || a.title || '(unnamed test)',
      status: a.status ?? 'unknown',
      durationMs: a.duration ?? 0,
      failureMessages: (a.failureMessages ?? []).map(stripAnsi),
    })),
  }));
  const numTotal = report.numTotalTests ?? 0;
  return {
    available: true,
    // A report with no tests in it is not a pass.
    success: !!report.success && numTotal > 0,
    durationMs,
    numTotal,
    numPassed: report.numPassedTests ?? 0,
    numFailed: report.numFailedTests ?? 0,
    files,
  };
}

// "10 minutes", "1 minute", "45 seconds" — the limit as the user reads it.
function formatLimit(ms: number): string {
  if (ms >= 60_000 && ms % 60_000 === 0) {
    const m = ms / 60_000;
    return `${m} minute${m === 1 ? '' : 's'}`;
  }
  const s = Math.round(ms / 1000);
  return `${s} second${s === 1 ? '' : 's'}`;
}

// The last few non-empty lines of the child's stderr, colour codes removed and
// capped in length, so a crash message is readable without drowning the page.
export function stderrTail(stderr: string, maxLines = 12, maxChars = 1500): string {
  const lines = stripAnsi(stderr).split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim() !== '');
  let tail = lines.slice(-maxLines).join('\n').trim();
  if (tail.length > maxChars) tail = '…' + tail.slice(-maxChars);
  return tail;
}

export interface ChildOutcome {
  // Node marks a child it killed for the `timeout` option with killed=true.
  killed?: boolean;
  signal?: string | null;
  code?: number | string | null;
  stderr?: string;
}

/**
 * Explain a run that left no report: either the time limit stopped it, or the
 * runner itself failed (crashed, or could not start), in which case the end of
 * its stderr says why.
 */
export function describeNoReport(outcome: ChildOutcome, limitMs: number): { error: string; timedOut: boolean } {
  if (outcome.killed) {
    return {
      timedOut: true,
      error: `The tests were stopped after ${formatLimit(limitMs)} without finishing. `
        + 'On a slow disk the run can take several minutes; try again, or run '
        + '`npm test --prefix server` in a terminal.',
    };
  }
  const how = outcome.signal ? `was ended by ${outcome.signal}`
    : outcome.code !== undefined && outcome.code !== null ? `exited (code ${outcome.code})`
    : 'stopped';
  const tail = stderrTail(outcome.stderr ?? '');
  return {
    timedOut: false,
    error: `The test runner ${how} without writing a report.` + (tail ? `\n\nLast output:\n${tail}` : ''),
  };
}

/**
 * Wrap an async job so overlapping calls share one run: while it is in flight,
 * every caller gets the same promise; once it settles the next call starts anew.
 */
export function singleFlight<T>(job: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return () => {
    if (!inFlight) inFlight = job().finally(() => { inFlight = null; });
    return inFlight;
  };
}

async function runTestsOnce(): Promise<TestRunResult> {
  const empty = { durationMs: 0, numTotal: 0, numPassed: 0, numFailed: 0, files: [] as TestFile[] };
  if (!testsAvailable()) {
    return { available: false, success: false, ...empty };
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'kevfin-vitest-'));
  const outFile = path.join(tmpDir, 'results.json');
  const started = Date.now();
  try {
    let outcome: ChildOutcome = { code: 0 };
    try {
      await execFileAsync(
        VITEST_BIN,
        ['run', '--reporter=json', `--outputFile=${outFile}`],
        { cwd: SERVER_ROOT, timeout: TEST_RUN_LIMIT_MS, maxBuffer: 20 * 1024 * 1024, env: testChildEnv(process.env) },
      );
    } catch (e) {
      // Vitest exits non-zero when any test fails; the JSON report is still
      // written, so keep what happened and look for the report below.
      const err = e as ChildOutcome & { stderr?: string | Buffer };
      outcome = { killed: err.killed, signal: err.signal, code: err.code, stderr: err.stderr?.toString() ?? '' };
    }

    const durationMs = Date.now() - started;
    // A killed run may have left a partial file behind; it only counts when the
    // run finished on its own.
    if (outcome.killed || !existsSync(outFile)) {
      return { available: true, success: false, ...empty, durationMs, ...describeNoReport(outcome, TEST_RUN_LIMIT_MS) };
    }
    let report: RawReport;
    try {
      report = JSON.parse(readFileSync(outFile, 'utf8')) as RawReport;
    } catch {
      return { available: true, success: false, ...empty, durationMs, error: 'The test runner wrote a report that could not be read.' };
    }
    return parseReport(report, SERVER_ROOT, durationMs);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Run the server's unit test suite and return a structured summary. The command
 * is fixed (no user input reaches the shell) and runs in a separate process in
 * which every test uses its own temporary database, so it never touches the live
 * app or its data. Only one run at a time: a request made while a run is going
 * joins it and gets the same result.
 */
export const runTests = singleFlight(runTestsOnce);
