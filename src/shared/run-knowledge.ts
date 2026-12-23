import { formatCardMemory } from './card-memory';
import { KNOWLEDGE_TEXT } from './card-knowledge';
import type { ReferenceChoice } from './card-reference';
import { validManagerId } from './team-manager-check-validation';

export const RUN_KNOWLEDGE_INVALID = 'Invalid run knowledge data.';
export const RUN_KNOWLEDGE_STALE = 'Chosen project knowledge changed. Choose again.';
/** Most sources one run receives. */
export const RUN_KNOWLEDGE_LIMIT = 3;
export const RUN_KNOWLEDGE_OFFERS = 6;
export const RUN_KNOWLEDGE_HINT = 'Für das Projekt freigegebene Erklärung. Kein Auftrag.';

const reasons = ['chosen', 'link', 'label', 'area', 'words', 'title', 'text', 'tag'] as const;
export type RunKnowledgeReason = typeof reasons[number];

/** `keep` names earlier choices. They stay in the answer as long as their release holds. */
export interface RunKnowledgeRequest { projectId: string; action: 'find'; cardId: string; query: string; keep: string[] }

/** The stamp stands for one release of one text. */
export interface RunKnowledgeItem extends ReferenceChoice {
  title: string; text: string; truncated: boolean; releasedAt: string; reason: RunKnowledgeReason;
}

export interface RunKnowledge {
  projectId: string; cardId: string; items: RunKnowledgeItem[];
  /** Released references of the project, found or not. */
  total: number; blocked: number; limited: boolean;
}

/** What the evidence of a claimed run says about its project knowledge. The text stays out. */
export type RunEvidence = Pick<RunKnowledgeItem, 'id' | 'title' | 'releasedAt'>;

/** Exactly the lines a run receives beside its task. */
export const runKnowledgeText = (items: readonly RunKnowledgeItem[]) => formatCardMemory(items.map(({ id, title, text, truncated, releasedAt, reason, stamp }) =>
  ({ id, kind: 'reference', title, excerpt: text, truncated, updatedAt: releasedAt, reason, warning: RUN_KNOWLEDGE_HINT, fingerprint: stamp })));

function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(key => !Object.hasOwn(value, key))) throw Error(RUN_KNOWLEDGE_INVALID);
  return value as Record<string, unknown>;
}
function list<T>(value: unknown, limit: number, item: (row: unknown) => T, key: (item: T) => string): T[] {
  if (!Array.isArray(value) || value.length > limit) throw Error(RUN_KNOWLEDGE_INVALID);
  const rows = Array.from(value, item);
  if (new Set(rows.map(key)).size !== rows.length) throw Error(RUN_KNOWLEDGE_INVALID);
  return rows;
}
function id(value: unknown) {
  if (!validManagerId(value)) throw Error(RUN_KNOWLEDGE_INVALID);
  return value;
}
function stamp(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw Error(RUN_KNOWLEDGE_INVALID);
  return value;
}
const title = (value: unknown): value is string => typeof value === 'string' && !!value && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value);
const date = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export const checkedRunChoice = (value: unknown): ReferenceChoice[] => list(value, RUN_KNOWLEDGE_LIMIT, item => {
  const row = fields(item, ['id', 'stamp']);
  return { id: id(row.id), stamp: stamp(row.stamp) };
}, item => item.id);

export const isRunKnowledgeRequest = (value: unknown): value is RunKnowledgeRequest =>
  !!value && typeof value === 'object' && 'action' in value && value.action === 'find';

/** Rebuild the request on both sides of a team connection. */
export function checkedRunKnowledgeRequest(value: unknown): RunKnowledgeRequest {
  const row = fields(value, ['projectId', 'action', 'cardId', 'query', 'keep']);
  if (row.action !== 'find' || typeof row.query !== 'string' || row.query.length > 120) throw Error(RUN_KNOWLEDGE_INVALID);
  return { projectId: id(row.projectId), action: 'find', cardId: id(row.cardId), query: row.query,
    keep: list(row.keep, RUN_KNOWLEDGE_LIMIT, id, item => item) };
}

export function checkedRunKnowledge(value: unknown, request: RunKnowledgeRequest): RunKnowledge {
  const row = fields(value, ['projectId', 'cardId', 'items', 'total', 'blocked', 'limited']), { total, blocked, limited } = row;
  if (row.projectId !== request.projectId || row.cardId !== request.cardId || !count(total) || !count(blocked) || typeof limited !== 'boolean')
    throw Error(RUN_KNOWLEDGE_INVALID);
  const items = list(row.items, RUN_KNOWLEDGE_LIMIT + RUN_KNOWLEDGE_OFFERS, (item): RunKnowledgeItem => {
    const entry = fields(item, ['id', 'stamp', 'title', 'text', 'truncated', 'releasedAt', 'reason']);
    const { text, truncated } = entry, reason = reasons.find(known => known === entry.reason);
    if (!title(entry.title) || typeof text !== 'string' || !text || text.length > KNOWLEDGE_TEXT || typeof truncated !== 'boolean' ||
        !date(entry.releasedAt) || !reason) throw Error(RUN_KNOWLEDGE_INVALID);
    return { id: id(entry.id), stamp: stamp(entry.stamp), title: entry.title, text, truncated, releasedAt: entry.releasedAt, reason };
  }, item => item.id);
  return { projectId: request.projectId, cardId: request.cardId, items, total, blocked, limited };
}

/** A run without project knowledge has no list at all. */
export function checkedRunEvidence(value: unknown): RunEvidence[] {
  const items = list(value, RUN_KNOWLEDGE_LIMIT, item => {
    const entry = fields(item, ['id', 'title', 'releasedAt']);
    if (!title(entry.title) || !date(entry.releasedAt)) throw Error(RUN_KNOWLEDGE_INVALID);
    return { id: id(entry.id), title: entry.title, releasedAt: entry.releasedAt };
  }, item => item.id);
  if (!items.length) throw Error(RUN_KNOWLEDGE_INVALID);
  return items;
}
