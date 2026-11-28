import { describe, it, expect } from 'vitest';
import { assistantStatusLine } from './assistantStatus.ts';

describe('assistantStatusLine', () => {
  it('says on and signed in only when both are true', () => {
    expect(assistantStatusLine('ok')).toMatch(/^On\. /);
  });

  it('says when the assistant is on but not signed in, as the chat panel does', () => {
    expect(assistantStatusLine('logged_out')).toBe('On, but not signed in to Claude. Open the chat to sign in.');
  });

  it('says when Claude Code is missing', () => {
    expect(assistantStatusLine('no_binary')).toMatch(/^On, but Claude Code is missing/);
  });

  it('says off', () => {
    expect(assistantStatusLine('disabled')).toMatch(/^Off\. /);
  });
});
