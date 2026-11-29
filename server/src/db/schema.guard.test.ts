import { describe, it, expect, vi, afterEach } from 'vitest';

// A test must never open the real database. Under Vitest, getDb() refuses the
// built-in default path, so a test that forgets its own temporary DB_PATH fails
// instead of reading or writing data/kevfin.db. (The in-app "Run validation
// tests" runner relies on this: it no longer sets one shared DB_PATH.)
describe('getDb refuses the default database under Vitest', () => {
  let prev: string | undefined;
  afterEach(() => {
    if (prev === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prev;
  });

  it('throws, naming DB_PATH, when no DB_PATH was set', async () => {
    prev = process.env.DB_PATH;
    delete process.env.DB_PATH;
    vi.resetModules();
    const schema = await import('./schema.js');
    expect(() => schema.getDb()).toThrow(/Refusing to open the default database from a test: set DB_PATH/);
  });

  it('still refuses when DB_PATH is set only after the module resolved the default', async () => {
    prev = process.env.DB_PATH;
    delete process.env.DB_PATH;
    vi.resetModules();
    const schema = await import('./schema.js');
    process.env.DB_PATH = ':memory:';
    expect(() => schema.getDb()).toThrow(/set DB_PATH/);
  });

  it('opens a database when the test sets its own DB_PATH', async () => {
    prev = process.env.DB_PATH;
    process.env.DB_PATH = ':memory:';
    vi.resetModules();
    const schema = await import('./schema.js');
    expect(() => schema.getDb()).not.toThrow();
    schema.closeDb();
  });

  it('only applies under Vitest', async () => {
    const { assertNotDefaultDbInTest } = await import('./schema.js');
    expect(() => assertNotDefaultDbInTest(true, { VITEST: 'true' })).toThrow();
    expect(() => assertNotDefaultDbInTest(true, {})).not.toThrow();
    expect(() => assertNotDefaultDbInTest(false, { VITEST: 'true' })).not.toThrow();
  });
});
