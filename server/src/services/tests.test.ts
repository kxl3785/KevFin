import { describe, it, expect } from 'vitest';
import { testChildEnv } from './tests.js';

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
