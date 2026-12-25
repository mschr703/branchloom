import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { StartPartId } from '../shared/start-package';
import { composeStart, type StartPart } from './start-package';
import type { StudioStore } from './store';

/** Claude Code finds a conversation by its ID in the folders of all its projects, and deletes old ones after a while. */
export function claudeConversationSaved(id: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const projects = join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
  try { return readdirSync(projects).some(folder => existsSync(join(projects, folder, `${id}.jsonl`))); }
  catch { return false; }
}

/** What stays true for a card beyond one run. Everything else belongs to a single start. */
const lasting: readonly StartPartId[] = ['area', 'criteria', 'next-step', 'goal', 'split', 'predecessors', 'change', 'findings', 'answers', 'decisions', 'references', 'blocks', 'rules', 'role', 'skills', 'design', 'style', 'wireframe',
  'api-contract', 'components', 'whiteboard', 'corrections', 'tools'];
/** Without a word the agent would go on with these. The others end by themselves, like a finding that is done. */
const revocable: readonly StartPartId[] = ['area', 'description', 'criteria', 'next-step', 'goal', 'split', 'decisions', 'blocks', 'rules', 'role', 'skills', 'design', 'style', 'wireframe', 'api-contract', 'components'];

type Told = Partial<Record<StartPartId, string>>;
const print = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24);

/** Title and description stand here as they are saved. A start leaves them out where the person repeats them. */
function lastingParts(store: StudioStore, cardId: string, drafts: readonly StartPart[]): StartPart[] {
  const { title, description } = store.card(cardId);
  return [{ id: 'title', text: `Task: ${title}`, check: [{ field: 'Kartentitel', text: title }] },
    ...(description.trim() ? [{ id: 'description' as const, text: description.trim(), check: [{ field: 'Kartenbeschreibung', text: description }] }] : []),
    ...drafts.filter(part => lasting.includes(part.id) && part.text)];
}

/** Fingerprints of what an agent was told with this start. Never the text, it can hold private words of the card. */
export function recordTold(store: StudioStore, sessionId: string, cardId: string, drafts: readonly StartPart[]): void {
  store.db.prepare('UPDATE session_start_packages SET told_json = ? WHERE session_id = ?')
    .run(JSON.stringify(Object.fromEntries(lastingParts(store, cardId, drafts).map(part => [part.id, print(part.text)]))), sessionId);
}

/**
 * A message of the person for a conversation that already holds the task: their words, and again only what has changed on the card
 * since then. Null when nothing is known about what the agent was told, so that it gets the whole task.
 */
export function conversationMessage(store: StudioStore, input: { cardId: string; conversation: string; message: string; moved?: boolean; cutOff?: boolean; drafts: readonly StartPart[] }) {
  const saved = store.db.prepare(`SELECT p.told_json FROM session_start_packages p JOIN sessions s ON s.id = p.session_id
    WHERE s.codex_thread_id = ? AND s.card_id = ? AND p.told_json IS NOT NULL ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`)
    .pluck().get(input.conversation, input.cardId) as string | undefined;
  if (!saved) return null;
  const told = JSON.parse(saved) as Told, now = lastingParts(store, input.cardId, input.drafts);
  const changed = now.filter(part => told[part.id] !== print(part.text));
  const gone = revocable.filter(id => told[id] && !now.some(part => part.id === id));
  const start = composeStart([...changed, { id: 'own-task', text: `New message from the user on this card:\n${input.message}`, check: [{ field: 'Agentenauftrag', text: input.message }] }]);
  const text = [input.cutOff && 'Branchloom was closed while you were still working. Check what is already done before you go on.',
    input.moved && 'This folder now holds a newer version of the project. Read files again before you rely on what you remember of them.',
    changed.some(({ id }) => id !== 'corrections') && 'Parts of the task have changed since your last turn and stand here again. Where they differ from before, only this counts.',
    gone.length && `No longer part of the task: ${gone.join(', ')}.`, start.text].filter(Boolean).join('\n\n');
  return { ...start, text, characters: text.length };
}
