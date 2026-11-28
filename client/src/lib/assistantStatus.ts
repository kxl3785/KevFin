// Setup's one-line description of the AI assistant switch. It says what is
// true, so it agrees with the chat panel: switched on but not signed in, the
// panel asks you to sign in to Claude, and this line says the same.

/** Mirrors ClaudeAuth in components/ClaudeLoginGate.tsx. */
export type AssistantAuth = 'ok' | 'logged_out' | 'no_binary' | 'disabled';

export function assistantStatusLine(auth: AssistantAuth): string {
  switch (auth) {
    case 'disabled': return 'Off. Nothing is sent to Claude, and the chat button is hidden.';
    case 'logged_out': return 'On, but not signed in to Claude. Open the chat to sign in.';
    case 'no_binary': return 'On, but Claude Code is missing. Open the chat to see how to fix it.';
    default: return 'On. Chat, document import and report commentary can use Claude.';
  }
}
