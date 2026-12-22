import { validManagerId } from './team-manager-check-validation';
import { validCalendarDate } from './card-schedule';

export const ARCHIVE_PAGE = 40;
export const ARCHIVE_VERSION = 2;
export const validArchiveStamp = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
export const ARCHIVE_REASON = 300;
export const ARCHIVE_LIMIT = 'Duplicate or too many open archive requests.';
export const ARCHIVE_INVALID = 'Invalid team card archive data.';
export const ARCHIVE_LOCKED = 'Team card archive is locked by active work.';
export const ARCHIVE_CHANGED = 'Card changed. Reload before applying this team action.';

export interface ArchiveScope { workspaceId: string; projectId: string; expectedMemberId: string }
export interface ArchiveQuery extends ArchiveScope { before?: string }
export interface ArchivePreview {
  archiveStamp: string; columnName: string; plannedDueDate: string | null; completedAt: string | null;
}
export interface ArchivedTeamCard extends ArchivePreview {
  id: string; title: string; archivedAt: string; revision: number;
}
export interface ArchiveRequest extends ArchivePreview {
  id: string; cardId: string; title: string; authorName: string; revision: number; reason: string; createdAt: string;
}
export interface TeamArchivePage extends ArchiveScope { cards: ArchivedTeamCard[]; next: string | null; requests: ArchiveRequest[] }
export interface ArchiveCommandBase extends ArchiveScope {
  cardId: string; expectedRevision: number; expectedArchiveStamp: string; mutationId: string; confirmed: true;
}
export interface TeamArchiveChange extends ArchiveCommandBase {
  expectedArchivedAt: string | null; action: 'archive' | 'restore';
}
export type TeamArchiveReview = ArchiveCommandBase & (
  { action: 'propose'; reason: string } | { action: 'accept' | 'reject'; requestId: string }
);
export type TeamArchiveCommand = TeamArchiveChange | TeamArchiveReview;
export interface TeamArchiveReceipt {
  cardId: string; mutationId: string; action: TeamArchiveCommand['action']; revision: number; repeated: boolean;
}

export const scopeKeys = ['workspaceId', 'projectId', 'expectedMemberId'];
/** Exact keys only. An unknown field is a protocol error, never silently ignored. */
export function fields(input: unknown, keys: string[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) throw Error(ARCHIVE_INVALID);
  return input as Record<string, unknown>;
}
export function scope(row: Record<string, unknown>): ArchiveScope {
  const { workspaceId, projectId, expectedMemberId } = row;
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId)) throw Error(ARCHIVE_INVALID);
  return { workspaceId, projectId, expectedMemberId };
}
export const time = (v: unknown): v is string => typeof v === 'string' && v.length === 24 &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
export const revision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) &&
  v >= 0 && v < Number.MAX_SAFE_INTEGER;
const title = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 160 && !/[\x00-\x1f\x7f]/.test(v);
export const validReason = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= ARCHIVE_REASON &&
  v.trim() === v && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v);

export function checkedArchiveQuery(value: unknown): ArchiveQuery {
  const cursor = !!value && Object.hasOwn(value, 'before');
  const row = fields(value, cursor ? [...scopeKeys, 'before'] : scopeKeys);
  if (!cursor) return scope(row);
  if (!validManagerId(row.before)) throw Error(ARCHIVE_INVALID);
  return { ...scope(row), before: row.before };
}

const previewKeys = ['archiveStamp', 'columnName', 'plannedDueDate', 'completedAt'];
function preview(row: Record<string, unknown>): ArchivePreview {
  const { archiveStamp, columnName, plannedDueDate, completedAt } = row;
  if (!validArchiveStamp(archiveStamp) || !title(columnName) ||
      (plannedDueDate !== null && (typeof plannedDueDate !== 'string' || !validCalendarDate(plannedDueDate))) ||
      (completedAt !== null && !time(completedAt))) throw Error(ARCHIVE_INVALID);
  return { archiveStamp, columnName, plannedDueDate, completedAt };
}

type CardRow = Pick<ArchivedTeamCard, 'id' | 'title' | 'revision'> & ArchivePreview;
/** One bounded page of archived or trashed cards. It belongs to the account that asked, and only its first part carries open requests. */
export function checkedCardPage<T>(value: unknown, query: ArchiveQuery, keys: string[],
  extra: (row: Record<string, unknown>) => T): ArchiveScope & { cards: (CardRow & T)[]; next: string | null; requests: ArchiveRequest[] } {
  const row = fields(value, [...scopeKeys, 'cards', 'next', 'requests']);
  const reader = scope(row);
  if (reader.workspaceId !== query.workspaceId || reader.projectId !== query.projectId || reader.expectedMemberId !== query.expectedMemberId ||
      !Array.isArray(row.cards) || row.cards.length > ARCHIVE_PAGE || !Array.isArray(row.requests) ||
      row.requests.length > (query.before ? 0 : ARCHIVE_PAGE)) throw Error(ARCHIVE_INVALID);
  const seen = new Set([query.before]);
  const cards = Array.from(row.cards, item => {
    const row = fields(item, ['id', 'title', 'revision', ...keys, ...previewKeys]);
    const { id, title: name, revision: version } = row;
    if (!validManagerId(id) || seen.has(id) || !title(name) || !revision(version)) throw Error(ARCHIVE_INVALID);
    seen.add(id);
    return { id, title: name, ...extra(row), revision: version, ...preview(row) };
  });
  if (row.next !== null && (!validManagerId(row.next) || cards.length !== ARCHIVE_PAGE ||
    row.next !== cards.at(-1)?.id)) throw Error(ARCHIVE_INVALID);
  const ids = new Set<string>();
  const requests = Array.from(row.requests, item => {
    const row = fields(item, ['id', 'cardId', 'title', 'authorName', 'revision', 'reason', 'createdAt', ...previewKeys]);
    const { id, cardId, title: name, authorName, revision: version, reason, createdAt } = row;
    if (!validManagerId(id) || ids.has(id) || !validManagerId(cardId) || seen.has(cardId) ||
        !title(name) || !title(authorName) || !revision(version) || !validReason(reason) || !time(createdAt))
      throw Error(ARCHIVE_INVALID);
    ids.add(id);
    return { id, cardId, title: name, authorName, revision: version, reason, createdAt, ...preview(row) };
  });
  return { ...reader, cards, next: row.next, requests };
}

export function checkedArchivePage(value: unknown, query: ArchiveQuery): TeamArchivePage {
  return checkedCardPage(value, query, ['archivedAt'], ({ archivedAt }) => {
    if (!time(archivedAt)) throw Error(ARCHIVE_INVALID);
    return { archivedAt };
  });
}

export const commandKeys = [...scopeKeys, 'cardId', 'expectedRevision', 'expectedArchiveStamp', 'action', 'mutationId', 'confirmed'];
export function commandBase(row: Record<string, unknown>): ArchiveCommandBase {
  const { mutationId, cardId, expectedRevision, expectedArchiveStamp, confirmed } = row;
  if (!validManagerId(cardId) || !validManagerId(mutationId) || !revision(expectedRevision) ||
    !validArchiveStamp(expectedArchiveStamp) || confirmed !== true) throw Error(ARCHIVE_INVALID);
  return { ...scope(row), mutationId, cardId, expectedRevision, expectedArchiveStamp, confirmed };
}

export function checkedArchiveChange(value: unknown): TeamArchiveChange {
  const row = fields(value, [...commandKeys, 'expectedArchivedAt']);
  const { action, expectedArchivedAt } = row;
  if ((action !== 'archive' && action !== 'restore') || (expectedArchivedAt !== null && !time(expectedArchivedAt)) ||
    (action === 'archive') !== (expectedArchivedAt === null)) throw Error(ARCHIVE_INVALID);
  return { ...commandBase(row), action, expectedArchivedAt };
}

export function checkedArchiveReview(value: unknown): TeamArchiveReview {
  const proposal = !!value && Object.hasOwn(value, 'reason');
  const row = fields(value, [...commandKeys, proposal ? 'reason' : 'requestId']);
  const { action, reason, requestId } = row;
  const base = commandBase(row);
  if (proposal && action === 'propose' && validReason(reason)) return { ...base, action, reason };
  if (!proposal && (action === 'accept' || action === 'reject') && validManagerId(requestId)) return { ...base, action, requestId };
  throw Error(ARCHIVE_INVALID);
}

type Command<A extends string> = Pick<ArchiveCommandBase, 'cardId' | 'mutationId' | 'expectedRevision'> & { action: A };
export function archiveResultRevision(change: Command<string>) {
  return change.expectedRevision + Number(change.action !== 'reject' && change.action !== 'propose');
}

export function checkedArchiveReceipt<A extends string>(value: unknown, change: Command<A>) {
  const { cardId, mutationId, action, revision, repeated } = fields(value, ['cardId', 'mutationId', 'action', 'revision', 'repeated']);
  if (cardId !== change.cardId || mutationId !== change.mutationId || action !== change.action ||
    revision !== archiveResultRevision(change) || typeof repeated !== 'boolean') throw Error(ARCHIVE_INVALID);
  return { cardId, mutationId, action: change.action, revision, repeated };
}
