import { validManagerId } from './team-manager-check-validation';

export const REFERENCE_LIMIT = 500;
export const REFERENCE_INVALID = 'Invalid card reference data.';

export type ReferenceChoice = { id: string; stamp: string };
export type ReferenceRequest = { projectId: string } & (
  | { action: 'list' }
  | { action: 'preview'; cardIds: string[] }
  | { action: 'convert' | 'restore'; confirmed: true; cards: ReferenceChoice[] }
);

/** A card kept for context. It has the same ID, content and links as before, but no agent can start it. */
export interface CardReference extends ReferenceChoice { title: string; columnName: string }

/** Work that must not lose its meaning. Undo or finish it on the card first. */
export type ReferenceProtection = 'archived' | 'running' | 'planned' | 'done' | 'reviewed';

export interface ReferencePreview extends CardReference {
  reference: boolean;
  protection: ReferenceProtection | null;
  /** Open cards that stay blocked, because a reference never delivers a result. */
  waiting: { id: string; title: string }[];
  /** Earlier runs. They stay in the history. */
  runs: number;
}

export interface CardReferences { projectId: string; items: CardReference[]; preview?: ReferencePreview[] }

function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(key => !Object.hasOwn(value, key))) throw Error(REFERENCE_INVALID);
  return value as Record<string, unknown>;
}
function list<T>(value: unknown, limit: number, item: (row: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > limit) throw Error(REFERENCE_INVALID);
  return Array.from(value, item);
}
function id(value: unknown) {
  if (!validManagerId(value)) throw Error(REFERENCE_INVALID);
  return value;
}
function label(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 200 || /[\x00-\x1f\x7f]/.test(value)) throw Error(REFERENCE_INVALID);
  return value;
}
function stamp(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36,64}$/.test(value)) throw Error(REFERENCE_INVALID);
  return value;
}
const unique = (ids: string[]) => new Set(ids).size === ids.length;

/** Rebuild the request on both sides of a team connection. */
export function checkedReferenceRequest(value: unknown): ReferenceRequest {
  const action = value && typeof value === 'object' && 'action' in value ? value.action : undefined;
  if (action === 'list') return { projectId: id(fields(value, ['projectId', 'action']).projectId), action };
  if (action === 'preview') {
    const row = fields(value, ['projectId', 'action', 'cardIds']);
    const cardIds = list(row.cardIds, REFERENCE_LIMIT, id);
    if (!cardIds.length || !unique(cardIds)) throw Error(REFERENCE_INVALID);
    return { projectId: id(row.projectId), action, cardIds };
  }
  if (action !== 'convert' && action !== 'restore') throw Error(REFERENCE_INVALID);
  const row = fields(value, ['projectId', 'action', 'confirmed', 'cards']);
  const cards = list(row.cards, REFERENCE_LIMIT, item => {
    const card = fields(item, ['id', 'stamp']);
    return { id: id(card.id), stamp: stamp(card.stamp) };
  });
  if (row.confirmed !== true || !cards.length || !unique(cards.map(card => card.id))) throw Error(REFERENCE_INVALID);
  return { projectId: id(row.projectId), action, confirmed: true, cards };
}

const protections: unknown[] = [null, 'archived', 'running', 'planned', 'done', 'reviewed'] satisfies (ReferenceProtection | null)[];

/** The answer must belong to this exact request. A confirmed change has to be visible in the list. */
export function checkedCardReferences(value: unknown, request: ReferenceRequest): CardReferences {
  const preview = request.action === 'preview';
  const row = fields(value, ['projectId', 'items', ...(preview ? ['preview'] : [])]);
  if (row.projectId !== request.projectId) throw Error(REFERENCE_INVALID);
  const base = (card: Record<string, unknown>) => ({ id: id(card.id), title: label(card.title), columnName: label(card.columnName),
    stamp: stamp(card.stamp) });
  const items = list(row.items, 5000, item => base(fields(item, ['id', 'title', 'columnName', 'stamp'])));
  const known = new Set(items.map(item => item.id));
  if (known.size !== items.length || 'cards' in request &&
      request.cards.some(card => known.has(card.id) !== (request.action === 'convert'))) throw Error(REFERENCE_INVALID);
  if (!preview) return { projectId: request.projectId, items };
  const wanted = new Set(request.cardIds);
  const cards = list(row.preview, REFERENCE_LIMIT, (item): ReferencePreview => {
    const card = fields(item, ['id', 'title', 'columnName', 'stamp', 'reference', 'protection', 'waiting', 'runs']);
    const { reference, protection, runs } = card;
    if (typeof reference !== 'boolean' || !protections.includes(protection) || typeof runs !== 'number' ||
        !Number.isSafeInteger(runs) || runs < 0 || !wanted.delete(id(card.id))) throw Error(REFERENCE_INVALID);
    return { ...base(card), reference, protection: protection as ReferenceProtection | null, runs,
      waiting: list(card.waiting, 5000, child => {
        const next = fields(child, ['id', 'title']);
        return { id: id(next.id), title: label(next.title) };
      }) };
  });
  if (wanted.size) throw Error(REFERENCE_INVALID);
  return { projectId: request.projectId, items, preview: cards };
}
