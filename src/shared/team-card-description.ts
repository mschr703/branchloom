import { ARCHIVE_INVALID, fields, revision, scope, scopeKeys, time, type ArchiveScope } from './team-card-archive';
import { validManagerId } from './team-manager-check-validation';

export const DESCRIPTION_VERSION = 1;
/** Limit of a stored card description. The shared draft itself may grow longer. */
export const DESCRIPTION_MAX = 30_000;
const DRAFT_MAX = 100_000;
const VERSIONS = 20;

export interface DescriptionTarget extends ArchiveScope { cardId: string }
/** Someone replaced the description at this time. The version keeps the text from before. */
export interface DescriptionVersion { id: string; actorName: string; createdAt: string }
export interface DescriptionReview extends DescriptionTarget {
  revision: number; draftRevision: number;
  /** null means withheld. A protected text is never compared or approved here. */
  current: string | null; proposed: string | null;
  /** Everyone who changed the draft since it was last approved. */
  authors: string[];
  locked: boolean; mayAccept: boolean; versions: DescriptionVersion[];
}
export interface DescriptionVersionQuery extends DescriptionTarget { versionId: string }
export interface DescriptionVersionText extends DescriptionVersionQuery { text: string | null }
export interface DescriptionAccept extends DescriptionTarget {
  expectedRevision: number; expectedDraftRevision: number; mutationId: string; confirmed: true;
}
export interface DescriptionReceipt { cardId: string; mutationId: string; revision: number; repeated: boolean }
export type DescriptionRequest = ({ action: 'review' } & DescriptionTarget) | ({ action: 'version' } & DescriptionVersionQuery) |
  ({ action: 'accept' } & DescriptionAccept);

const targetKeys = [...scopeKeys, 'cardId'];
const text = (value: unknown): value is string | null => value === null || (typeof value === 'string' && value.length <= DRAFT_MAX);
const name = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;

function target(row: Record<string, unknown>): DescriptionTarget {
  if (!validManagerId(row.cardId)) throw Error(ARCHIVE_INVALID);
  return { ...scope(row), cardId: row.cardId };
}
function sameTarget(row: Record<string, unknown>, query: DescriptionTarget): DescriptionTarget {
  const found = target(row);
  if (found.workspaceId !== query.workspaceId || found.projectId !== query.projectId ||
      found.expectedMemberId !== query.expectedMemberId || found.cardId !== query.cardId) throw Error(ARCHIVE_INVALID);
  return found;
}

export function checkedDescriptionRequest(value: unknown): DescriptionRequest {
  const action = value && typeof value === 'object' && 'action' in value ? value.action : null;
  if (action === 'review') return { action, ...target(fields(value, [...targetKeys, 'action'])) };
  if (action === 'version') {
    const row = fields(value, [...targetKeys, 'action', 'versionId']);
    if (!validManagerId(row.versionId)) throw Error(ARCHIVE_INVALID);
    return { action, ...target(row), versionId: row.versionId };
  }
  if (action !== 'accept') throw Error(ARCHIVE_INVALID);
  const row = fields(value, [...targetKeys, 'action', 'expectedRevision', 'expectedDraftRevision', 'mutationId', 'confirmed']);
  const { expectedRevision, expectedDraftRevision, mutationId, confirmed } = row;
  if (!revision(expectedRevision) || !revision(expectedDraftRevision) || !validManagerId(mutationId) || confirmed !== true)
    throw Error(ARCHIVE_INVALID);
  return { action, ...target(row), expectedRevision, expectedDraftRevision, mutationId, confirmed };
}

export function checkedDescriptionReview(value: unknown, query: DescriptionTarget): DescriptionReview {
  const row = fields(value, [...targetKeys, 'revision', 'draftRevision', 'current', 'proposed', 'authors', 'locked', 'mayAccept', 'versions']);
  const { revision: version, draftRevision, current, proposed, authors, locked, mayAccept, versions } = row;
  if (!revision(version) || !revision(draftRevision) || !text(current) || !text(proposed) || typeof locked !== 'boolean' ||
      typeof mayAccept !== 'boolean' || !Array.isArray(authors) || !authors.every(name) || !Array.isArray(versions) ||
      versions.length > VERSIONS) throw Error(ARCHIVE_INVALID);
  return { ...sameTarget(row, query), revision: version, draftRevision, current, proposed, authors, locked, mayAccept,
    versions: versions.map(item => {
      const { id, actorName, createdAt } = fields(item, ['id', 'actorName', 'createdAt']);
      if (!validManagerId(id) || !name(actorName) || !time(createdAt)) throw Error(ARCHIVE_INVALID);
      return { id, actorName, createdAt };
    }) };
}

export function checkedDescriptionVersion(value: unknown, query: DescriptionVersionQuery): DescriptionVersionText {
  const row = fields(value, [...targetKeys, 'versionId', 'text']);
  if (row.versionId !== query.versionId || !text(row.text)) throw Error(ARCHIVE_INVALID);
  return { ...sameTarget(row, query), versionId: query.versionId, text: row.text };
}

export function checkedDescriptionReceipt(value: unknown, change: DescriptionAccept): DescriptionReceipt {
  const { cardId, mutationId, revision: version, repeated } = fields(value, ['cardId', 'mutationId', 'revision', 'repeated']);
  if (cardId !== change.cardId || mutationId !== change.mutationId || version !== change.expectedRevision + 1 ||
      typeof repeated !== 'boolean') throw Error(ARCHIVE_INVALID);
  return { cardId: change.cardId, mutationId: change.mutationId, revision: version as number, repeated };
}
