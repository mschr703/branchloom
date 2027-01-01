import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { StartPartId, StartPartInfo, StartPartLeft } from '../shared/start-package';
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
  'api-contract', 'components', 'pictures', 'creations', 'whiteboard', 'corrections', 'tools'];
/** Without a word the agent would go on with these. The others end by themselves, like a finding that is done. */
const revocable: readonly StartPartId[] = ['area', 'description', 'criteria', 'next-step', 'goal', 'split', 'decisions', 'blocks', 'rules', 'role', 'skills', 'design', 'style', 'wireframe', 'api-contract', 'components', 'pictures', 'creations'];

type Told = Partial<Record<StartPartId, string>>;
const print = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24);
const partPrint = (part: StartPart) => part.revision ? print(JSON.stringify([part.text, part.revision])) : print(part.text);

/** A continuation without a fresh task inherits only the rules of this card's own thread.
 * A later message may have sent just a delta. In that case told_json carries the effective text stamps. */
export function assertConversationRules(store: StudioStore, cardId: string, from: { threadId?: string | null; sessionId?: string },
  current: readonly StartPart[]): void {
  const prior = store.db.prepare(`SELECT p.parts_json AS parts, p.left_json AS omitted, p.told_json AS told
    FROM session_start_packages p JOIN sessions s ON s.id = p.session_id
    WHERE s.card_id = ? AND (s.codex_thread_id = ? OR s.id = ?) ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`)
    .get(cardId, from.threadId ?? null, from.sessionId ?? null) as { parts: string; omitted: string; told: string | null } | undefined;
  const sent = prior ? JSON.parse(prior.parts) as StartPartInfo[] : [];
  const left = prior ? JSON.parse(prior.omitted) as StartPartLeft[] : [];
  const told = prior?.told ? JSON.parse(prior.told) as Told : undefined;
  for (const id of ['rules', 'design'] as const) {
    const part = current.find(item => item.id === id);
    const previous = sent.find(item => item.id === id);
    const stamp = previous?.version?.slice(0, 24) ?? told?.[id];
    if (left.some(item => item.id === id) || (previous && !stamp) || stamp !== (part ? print(part.text) : undefined))
      throw new Error('Die geltenden Regeln passen nicht mehr zum Gespräch. Prüfe den Auftrag und starte einen neuen Lauf.');
  }
}

/** Title and description stand here as they are saved. A start leaves them out where the person repeats them. */
function lastingParts(store: StudioStore, cardId: string, drafts: readonly StartPart[]): StartPart[] {
  const { title, description } = store.card(cardId);
  return [{ id: 'title', text: `Task: ${title}`, check: [{ field: 'Kartentitel', text: title }] },
    ...(description.trim() ? [{ id: 'description' as const, text: description.trim(), check: [{ field: 'Kartenbeschreibung', text: description }] }] : []),
    ...drafts.filter(part => lasting.includes(part.id) && part.text)];
}

// Only these two sources belong to the conversation. Pictures and material
// from Create have a separate, single-run approval and are never inherited.
type FileReads = Partial<Record<'skills' | 'blocks', string>>;
const lastingFile = (id: StartPartId): id is keyof FileReads => id === 'skills' || id === 'blocks';

function recordedReads(parts: readonly StartPartInfo[], left: readonly StartPartLeft[]): FileReads {
  const reads: FileReads = {};
  for (const { id, version } of parts) {
    if (lastingFile(id) && version && !left.some(item => item.id === id)) reads[id] = version;
  }
  return reads;
}

/** Carry a read grant across a message-only turn only if the previous
 * delivery, the current selection and the same conversation all agree. */
export function conversationFileParts(store: StudioStore, cardId: string, agentId: string, thread: string,
  current: { parts: readonly StartPartInfo[]; left: readonly StartPartLeft[] },
  parts: readonly StartPartInfo[], left: readonly StartPartLeft[]): readonly StartPartInfo[] {
  const candidates = current.parts.filter(({ id, version }) => lastingFile(id) && version &&
    !parts.some(item => item.id === id) && !left.some(item => item.id === id) &&
    !current.left.some(item => item.id === id));
  if (!candidates.length) return parts;
  const prior = store.db.prepare(`SELECT s.agent_id AS agentId, p.parts_json AS parts, p.left_json AS omitted, p.told_json AS told
    FROM session_start_packages p JOIN sessions s ON s.id = p.session_id
    WHERE s.card_id = ? AND s.codex_thread_id = ? ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`)
    .get(cardId, thread) as { agentId: string; parts: string; omitted: string; told: string | null } | undefined;
  if (!prior || prior.agentId !== agentId) return parts;
  // Older receipts can prove a full delivery, never an omitted item or
  // a previous delta. The general told stamps include unselected drafts.
  const reads: FileReads = (prior.told ? JSON.parse(prior.told)?.fileReads : undefined) ??
    recordedReads(JSON.parse(prior.parts), JSON.parse(prior.omitted));
  return [...parts, ...candidates.filter(({ id, version }) => lastingFile(id) && reads[id] === version)];
}

/** Fingerprints of what an agent was told with this start. Never the text, it can hold private words of the card. */
export function recordTold(store: StudioStore, sessionId: string, cardId: string, drafts: readonly StartPart[],
  readable: readonly StartPartInfo[], left: readonly StartPartLeft[]): void {
  const told = Object.fromEntries(lastingParts(store, cardId, drafts).map(part => [part.id, partPrint(part)]));
  store.db.prepare('UPDATE session_start_packages SET told_json = ? WHERE session_id = ?')
    .run(JSON.stringify({ ...told, fileReads: recordedReads(readable, left) }), sessionId);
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
  // A stamp can describe a draft that did not fit. Only a receipt can retire a full pending reply.
  const changed = now.filter(part => part.pendingQuestions?.length || told[part.id] !== partPrint(part));
  const gone = revocable.filter(id => told[id] && !now.some(part => part.id === id));
  const reports: string[] = [];
  const start = composeStart([...changed, { id: 'own-task', text: `New message from the user on this card:\n${input.message}`, check: [{ field: 'Agentenauftrag', text: input.message }] }], [], undefined, reports);
  const text = [input.cutOff && 'Branchloom was closed while you were still working. Check what is already done before you go on.',
    input.moved && 'This folder now holds a newer version of the project. Read files again before you rely on what you remember of them.',
    changed.some(({ id }) => id !== 'corrections') && 'Parts of the task have changed since your last turn and stand here again. Where they differ from before, only this counts.',
    gone.length && `No longer part of the task: ${gone.join(', ')}.`, start.text].filter(Boolean).join('\n\n');
  const refreshedDecisions = gone.includes('decisions') ? 'removed' as const
    : start.parts.some(item => item.id === 'decisions') && !start.left.some(item => item.id === 'decisions')
      ? 'sent' as const : undefined;
  return { ...start, text, reports, characters: text.length, refreshedDecisions, styleWithdrawn: gone.includes('style') };
}
