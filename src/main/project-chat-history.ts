import { chatStamp } from '../shared/chat-time';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { MAX_CHAT_SOURCES, ORGANIZE_GOAL_LIMIT, ORGANIZE_IDEAS_LIMIT, chatOverviews, projectChatBases } from '../shared/project-chat';
import type { ChatOverview, ChatSource, ProjectChatBasis, ProjectChatThread, ProjectChatThreadInput, ProjectChatThreadSummary, ProjectChatTurn, SaveProjectChatThreadInput } from '../shared/project-chat';
import { DECISIONS_FOUND } from '../shared/decisions';
import { RULES_FOUND } from '../shared/rule-suggestions';
import { scanModelContext } from './sensitive-content';
import type { StudioStore } from './store';

const MAX_TURNS = 200;
const MAX_LISTED_THREADS = 50;
type Row = { id: string; project_id: string; title: string; turns_json: string; turn_count: number; created_at: string; updated_at: string };

export function installProjectChatHistory(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS project_chat_threads (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL, turns_json TEXT NOT NULL, turn_count INTEGER NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_project_chat_threads_project ON project_chat_threads(project_id, updated_at DESC);`);
}

function string(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) throw new Error(`Invalid ${label}`);
  return value;
}

function optionalString(value: unknown, max: number, label: string): string | null {
  return value === null ? null : string(value, max, label);
}

function source(value: unknown): ChatSource {
  if (!value || typeof value !== 'object') throw new Error('Invalid project chat source');
  const hit = value as Record<string, unknown>;
  if (hit.kind !== 'task' && hit.kind !== 'conversation' && hit.kind !== 'commit' && hit.kind !== 'code' && hit.kind !== 'idea' && hit.kind !== 'decision') throw new Error('Invalid project chat source kind');
  return { kind: hit.kind, sourceId: string(hit.sourceId, 500, 'source ID'), title: string(hit.title, 500, 'source title'),
    snippet: '', ...(hit.archived === true && { archived: true as const }), updatedAt: string(hit.updatedAt, 60, 'source date'),
    gitRef: optionalString(hit.gitRef, 160, 'source Git reference'), path: null,
    cardId: optionalString(hit.cardId, 160, 'source card ID'), sessionId: optionalString(hit.sessionId, 160, 'source session ID') };
}

function validatedTurns(value: unknown): ProjectChatTurn[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_TURNS || value.length % 2 !== 0) throw new Error('Invalid project chat turns');
  return value.map((item, index): ProjectChatTurn => {
    if (!item || typeof item !== 'object') throw new Error('Invalid project chat turn');
    const turn = item as Record<string, unknown>;
    const role = index % 2 === 0 ? 'user' : 'assistant';
    if (turn.role !== role) throw new Error('Project chat turns must alternate user and assistant');
    const text = string(turn.text, role === 'user' ? 4_000 : 5_000, 'project chat message');
    if (!text.trim()) throw new Error('Project chat message must not be empty');
    const stamp = chatStamp({ sentAt: turn.sentAt });
    if (role === 'user') return { role, text, ...stamp };
    if (turn.recipientKey !== undefined && (typeof turn.recipientKey !== 'string' || !/^[a-f0-9]{64}$/.test(turn.recipientKey)))
      throw new Error('Invalid project chat recipient');
    if (turn.sources !== undefined && (!Array.isArray(turn.sources) || turn.sources.length > MAX_CHAT_SOURCES)) throw new Error('Invalid project chat sources');
    if (turn.basis !== undefined && !projectChatBases.includes(turn.basis as ProjectChatBasis)) throw new Error('Invalid project chat basis');
    if (turn.overview !== undefined && (!Array.isArray(turn.overview) || turn.overview.length > chatOverviews.length || !turn.overview.every(id => chatOverviews.includes(id)))) throw new Error('Invalid project chat sources');
    const organize = turn.organize === undefined ? '' : string(turn.organize, ORGANIZE_GOAL_LIMIT, 'project chat goal').trim();
    if (turn.organizeFrom !== undefined && turn.organizeFrom !== 'ideas') throw new Error('Invalid project chat goal');
    if (turn.organizeIds !== undefined && (!Array.isArray(turn.organizeIds) || turn.organizeIds.length > ORGANIZE_IDEAS_LIMIT)) throw new Error('Invalid project chat goal');
    const organizeIds = (turn.organizeIds as unknown[] | undefined)?.map(id => string(id, 160, 'project chat goal')) ?? [];
    if (turn.rules !== undefined && (!Array.isArray(turn.rules) || turn.rules.length > RULES_FOUND)) throw new Error('Invalid project chat rules');
    const rules = (turn.rules as unknown[] | undefined)?.map(id => string(id, 160, 'project chat rules')) ?? [];
    if (turn.decisions !== undefined && (!Array.isArray(turn.decisions) || turn.decisions.length > DECISIONS_FOUND)) throw new Error('Invalid project chat decisions');
    const decisions = (turn.decisions as unknown[] | undefined)?.map(id => string(id, 160, 'project chat decisions')) ?? [];
    return { role, text, ...stamp, sources: (turn.sources as unknown[] | undefined)?.map(source) ?? [],
      ...(typeof turn.recipientKey === 'string' && { recipientKey: turn.recipientKey }),
      ...(turn.basis !== undefined && { basis: turn.basis as ProjectChatBasis }), ...(turn.unproven === true && { unproven: true as const }),
      ...((turn.overview as ChatOverview[] | undefined)?.length && { overview: turn.overview as ChatOverview[] }),
      ...(organize && { organize, ...(turn.organizeFrom && { organizeFrom: 'ideas' as const, ...(organizeIds.length && { organizeIds }) }) }),
      ...(rules.length && { rules }), ...(decisions.length && { decisions }),
      indexedAt: optionalString(turn.indexedAt ?? null, 60, 'project chat index date') };
  });
}

function summary(row: Row): ProjectChatThreadSummary {
  return { id: row.id, projectId: row.project_id, title: row.title, createdAt: row.created_at,
    updatedAt: row.updated_at, turnCount: row.turn_count };
}

export function listProjectChatThreads(store: StudioStore, projectId: string): ProjectChatThreadSummary[] {
  store.project(projectId);
  const rows = store.db.prepare(`SELECT id, project_id, title, turn_count, created_at, updated_at
    FROM project_chat_threads WHERE project_id = ? ORDER BY updated_at DESC, id DESC LIMIT ${MAX_LISTED_THREADS}`).all(projectId) as Row[];
  return rows.map(summary);
}

export function getProjectChatThread(store: StudioStore, input: ProjectChatThreadInput): ProjectChatThread {
  store.project(input.projectId);
  const row = store.db.prepare('SELECT * FROM project_chat_threads WHERE project_id = ? AND id = ?')
    .get(input.projectId, input.id) as Row | undefined;
  if (!row) throw new Error('Project conversation not found');
  return { ...summary(row), turns: validatedTurns(JSON.parse(row.turns_json) as unknown) };
}

export function saveProjectChatThread(store: StudioStore, input: SaveProjectChatThreadInput): ProjectChatThread {
  store.project(input.projectId);
  const turns = validatedTurns(input.turns);
  const storageFields = turns.flatMap((turn, index) => [
    { field: `Conversation turn ${index + 1}`, text: turn.text },
    ...(turn.organize ? [{ field: `Proposal goal ${index + 1}`, text: turn.organize }] : []),
    ...(turn.sources ?? []).flatMap((hit, sourceIndex) => [
      { field: `Source title ${index + 1}.${sourceIndex + 1}`, text: hit.title },
      { field: `Source ID ${index + 1}.${sourceIndex + 1}`, text: hit.sourceId },
    ]),
  ]);
  if (scanModelContext(storageFields).length)
    throw new Error('Conversation contains sensitive text and was not saved');
  const id = input.id === null ? randomUUID() : string(input.id, 160, 'project conversation ID');
  const title = turns[0]!.text.replace(/\s+/g, ' ').trim().slice(0, 72);
  const stamp = new Date().toISOString();
  const encoded = JSON.stringify(turns);
  if (encoded.length > 500_000) throw new Error('Project conversation is too large');
  if (input.id === null) store.db.prepare(`INSERT INTO project_chat_threads
    (id, project_id, title, turns_json, turn_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, input.projectId, title, encoded, turns.length, stamp, stamp);
  else {
    const result = store.db.prepare(`UPDATE project_chat_threads SET turns_json = ?, turn_count = ?, updated_at = ?
      WHERE id = ? AND project_id = ?`).run(encoded, turns.length, stamp, id, input.projectId);
    if (!result.changes) throw new Error('Project conversation not found');
  }
  return getProjectChatThread(store, { projectId: input.projectId, id });
}

export function deleteProjectChatThread(store: StudioStore, input: ProjectChatThreadInput): void {
  store.project(input.projectId);
  const result = store.db.prepare('DELETE FROM project_chat_threads WHERE project_id = ? AND id = ?')
    .run(input.projectId, input.id);
  if (!result.changes) throw new Error('Project conversation not found');
}
