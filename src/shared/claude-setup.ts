import type { Session } from './types';

/** What Claude Code asks in its terminal before it looks at a task. The answer always comes from the person, never from Branchloom. */
export type ClaudeSetup = 'setup' | 'trust';

const questions: Record<ClaudeSetup, RegExp> = {
  setup: /welcometoclaudecode|choosethetextstyle|selectloginmethod|detectedacustomapikey/g,
  trust: /trustthisfolder|trustthefilesinthisfolder/g,
};
/** Its work begins with its own name in the window title. The other signs stand below the input field. */
const title = /\x1b\]0;[^\x07\x1b]*Claude Code/, field = /\?forshortcuts|shift\+tabtocycle|esctointerrupt/;

/** Null as soon as Claude Code works, and for every other program. */
export function claudeSetup(output: string): ClaudeSetup | null {
  if (title.test(output)) return null;
  // Claude Code moves the cursor from word to word, and Windows draws the same screen with blanks.
  const words = output.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\s+/g, '').toLowerCase();
  if (field.test(words)) return null;
  const last = (kind: ClaudeSetup) => [...words.matchAll(questions[kind])].at(-1)?.index ?? -1;
  const setup = last('setup'), trust = last('trust');
  return setup < 0 && trust < 0 ? null : trust > setup ? 'trust' : 'setup';
}

/** Only Claude Code in a terminal asks this. Any other run can print the same words while it works. */
export const terminalSetup = (session: Pick<Session, 'state' | 'output' | 'claudeTerminal'>): ClaudeSetup | null =>
  session.state === 'running' && session.claudeTerminal ? claudeSetup(session.output) : null;
