import { TEAM_HISTORY_LIMIT, TEAM_MESSAGE_LIMIT } from './team-coordination';
import { validManagerId as uuid } from './team-manager-check-validation';

/** References into the already visible team agreement. A local QA session is never identified. */
export type TeamHandoffEntry = { cardId: string } & (
  | { status: 'current'; runId: string | null; messageId: string; createdAt: string; limit: number; characters: number }
  | { status: 'outside' | 'older' | 'missing' | 'blocked' }
);

export interface TeamHandoffPreview {
  projectId: string;
  cardId: string;
  groupId: string | null;
  groupRevision: number | null;
  messageCount: number;
  lastMessageId: string | null;
  state: 'ready' | 'blocked' | 'stale' | 'unbound' | 'idle';
  entries: TeamHandoffEntry[];
}

/** Shared by the real launch and the read-only preview. Counts are JavaScript string lengths.
 * Corrections and answers often end with the actual field name or decision. */
export function teamHandoffExcerpt(text: string, limit: number, keepEnd = true) {
  if (text.length <= limit) return text;
  const tail = keepEnd ? text.slice(-Math.floor(limit / 3)).replace(/^[\udc00-\udfff]/, '') : '';
  const gap = tail ? ' […] ' : '…';
  return text.slice(0, limit - tail.length - gap.length).replace(/[\ud800-\udbff]$/, '') + gap + tail;
}

export const TEAM_LAUNCH_MESSAGE_BUDGET = 2400;

function invalid(): never { throw Error('Die Übergaben passen nicht zum aktuellen Stand. Bitte neu laden.'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  return value as Record<string, unknown>;
}
function exact(row: Record<string, unknown>, fields: string[]) {
  if (Object.keys(row).length !== fields.length || !fields.every(k => Object.hasOwn(row, k))) invalid();
}
const integer = (n: unknown, min: number, max = Number.MAX_SAFE_INTEGER): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;

/** A preview is not a launch receipt. Reject inconsistent scope and all unsolicited message bodies. */
export function checkedTeamHandoffPreview(value: unknown, projectId: string, cardId: string): TeamHandoffPreview {
  const view = record(value);
  exact(view, ['projectId', 'cardId', 'groupId', 'groupRevision', 'messageCount', 'lastMessageId', 'state', 'entries']);
  const { groupId, groupRevision, messageCount, lastMessageId, state } = view;
  if (!uuid(projectId) || !uuid(cardId) || view.projectId !== projectId || view.cardId !== cardId ||
    !(state === 'ready' || state === 'blocked' || state === 'stale' || state === 'unbound' || state === 'idle') ||
    !(groupId === null && groupRevision === null || uuid(groupId) && integer(groupRevision, 1)) ||
    !integer(messageCount, 0, TEAM_HISTORY_LIMIT) || (lastMessageId !== null && !uuid(lastMessageId)) ||
    (messageCount === 0) !== (lastMessageId === null) ||
    (!groupId && messageCount !== 0) || (state !== 'idle' && (state === 'unbound') !== !groupId) ||
    !Array.isArray(view.entries) || view.entries.length > 8 || (state === 'idle') !== !view.entries.length) invalid();

  const cards = new Set([cardId.toLowerCase()]), runs = new Set<string>(), messages = new Set<string>();
  let older = 0, budget = 0, commonLimit: number | undefined;
  const entries = Array.from(view.entries, (item): TeamHandoffEntry => {
    const row = record(item);
    const { cardId: source, status } = row;
    if (!uuid(source) || cards.has(source.toLowerCase())) invalid();
    cards.add(source.toLowerCase());
    if (status !== 'current') {
      exact(row, ['cardId', 'status']);
      if (!(status === 'outside' || (status === 'blocked' && (state === 'blocked' || state === 'stale')) ||
        ((status === 'older' || status === 'missing') && state === 'ready'))) invalid();
      if (status === 'older') older++;
      return { cardId: source, status };
    }
    exact(row, ['cardId', 'status', 'runId', 'messageId', 'createdAt', 'limit', 'characters']);
    const { runId, messageId, createdAt, limit, characters } = row;
    if (state !== 'ready' || !uuid(messageId) || messages.has(messageId.toLowerCase()) ||
      (runId !== null && (!uuid(runId) || runs.has(runId.toLowerCase()))) ||
      typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt ||
      !integer(limit, Math.floor(TEAM_LAUNCH_MESSAGE_BUDGET / TEAM_HISTORY_LIMIT), TEAM_MESSAGE_LIMIT) ||
      !integer(characters, 1, limit) || (commonLimit !== undefined && commonLimit !== limit)) invalid();
    commonLimit = limit;
    budget += characters;
    messages.add(messageId.toLowerCase());
    if (runId) runs.add(runId.toLowerCase());
    return { cardId: source, status, runId, messageId, createdAt, limit, characters };
  });
  if (messages.size + older > messageCount || budget > TEAM_LAUNCH_MESSAGE_BUDGET ||
    (lastMessageId && messages.size === messageCount && !messages.has(lastMessageId.toLowerCase())) ||
    (commonLimit !== undefined && !Array.from({ length: messageCount }, (_, i) => i + 1).some(n =>
      n >= messages.size && Math.min(TEAM_MESSAGE_LIMIT, Math.floor(TEAM_LAUNCH_MESSAGE_BUDGET / n)) === commonLimit)) ||
    (state === 'blocked' && !entries.some(entry => entry.status === 'blocked'))) invalid();
  return { projectId, cardId, groupId, groupRevision, messageCount, lastMessageId, state, entries };
}
