import type { ReferenceChoice } from './card-reference';
import { validManagerId } from './team-manager-check-validation';

export const KNOWLEDGE_INVALID = 'Invalid card knowledge data.';
/** One bulk selection of the board. */
export const KNOWLEDGE_LIMIT = 100;
/** Longest passage of one source that a run can receive. */
export const KNOWLEDGE_TEXT = 550;

export type KnowledgeAction = 'release' | 'withdraw';
export type KnowledgeRequest = { projectId: string } & (
  | { action: 'knowledge'; cardIds: string[] }
  | { action: KnowledgeAction; confirmed: true; cards: ReferenceChoice[] }
);

/** `changed` was released with another text. `protected` may hold credentials and can never be released. */
export type KnowledgeState = 'open' | 'released' | 'changed' | 'protected';

export interface KnowledgeCard extends ReferenceChoice {
  title: string;
  state: KnowledgeState;
  releasedAt: string | null;
  /** Exactly the passage an agent can receive. Null where it is protected or this person may not read it. */
  text: string | null;
  truncated: boolean;
}

export interface CardKnowledge { projectId: string; cards: KnowledgeCard[] }

function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(key => !Object.hasOwn(value, key))) throw Error(KNOWLEDGE_INVALID);
  return value as Record<string, unknown>;
}
function list<T extends { id: string }>(value: unknown, item: (row: unknown) => T): T[] {
  if (!Array.isArray(value) || !value.length || value.length > KNOWLEDGE_LIMIT) throw Error(KNOWLEDGE_INVALID);
  const rows = Array.from(value, item);
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw Error(KNOWLEDGE_INVALID);
  return rows;
}
function id(value: unknown) {
  if (!validManagerId(value)) throw Error(KNOWLEDGE_INVALID);
  return value;
}
function stamp(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw Error(KNOWLEDGE_INVALID);
  return value;
}

export const isKnowledgeRequest = (value: unknown): value is KnowledgeRequest => !!value && typeof value === 'object' && 'action' in value &&
  ['knowledge', 'release', 'withdraw'].includes(value.action as string);

/** Rebuild the request on both sides of a team connection. */
export function checkedKnowledgeRequest(value: unknown): KnowledgeRequest {
  const action = value && typeof value === 'object' && 'action' in value ? value.action : undefined;
  if (action === 'knowledge') {
    const row = fields(value, ['projectId', 'action', 'cardIds']);
    return { projectId: id(row.projectId), action, cardIds: list(row.cardIds, item => ({ id: id(item) })).map(card => card.id) };
  }
  if (action !== 'release' && action !== 'withdraw') throw Error(KNOWLEDGE_INVALID);
  const row = fields(value, ['projectId', 'action', 'confirmed', 'cards']);
  if (row.confirmed !== true) throw Error(KNOWLEDGE_INVALID);
  return { projectId: id(row.projectId), action, confirmed: true, cards: list(row.cards, item => {
    const card = fields(item, ['id', 'stamp']);
    return { id: id(card.id), stamp: stamp(card.stamp) };
  }) };
}

const states: unknown[] = ['open', 'released', 'changed', 'protected'] satisfies KnowledgeState[];

/** The answer must name exactly the requested cards. A confirmed change has to be visible in it. */
export function checkedCardKnowledge(value: unknown, request: KnowledgeRequest): CardKnowledge {
  const row = fields(value, ['projectId', 'cards']);
  if (row.projectId !== request.projectId) throw Error(KNOWLEDGE_INVALID);
  const wanted = request.action === 'knowledge' ? request.cardIds : request.cards.map(card => card.id);
  const cards = list(row.cards, (item): KnowledgeCard => {
    const card = fields(item, ['id', 'stamp', 'title', 'state', 'releasedAt', 'text', 'truncated']);
    const { title, state, releasedAt, text, truncated } = card;
    if (typeof title !== 'string' || !title || title.length > 200 || /[\x00-\x1f\x7f]/.test(title) || !states.includes(state) ||
        releasedAt !== null && (typeof releasedAt !== 'string' || !Number.isFinite(Date.parse(releasedAt))) ||
        text !== null && (typeof text !== 'string' || text.length > KNOWLEDGE_TEXT) || typeof truncated !== 'boolean' ||
        (state === 'released' || state === 'changed') && releasedAt === null || state === 'open' && releasedAt !== null ||
        request.action === 'release' && state !== 'released' || request.action === 'withdraw' && releasedAt !== null) throw Error(KNOWLEDGE_INVALID);
    return { id: id(card.id), stamp: stamp(card.stamp), title, state: state as KnowledgeState, releasedAt, text, truncated };
  });
  if (cards.length !== wanted.length || cards.some((card, index) => card.id !== wanted[index])) throw Error(KNOWLEDGE_INVALID);
  return { projectId: request.projectId, cards };
}
