import { ARCHIVE_INVALID, checkedArchiveReceipt, checkedCardPage, commandBase, commandKeys, fields, revision, scope, scopeKeys, time,
  validArchiveStamp, validReason, type ArchiveCommandBase, type ArchivePreview, type ArchiveQuery, type ArchiveRequest,
  type ArchiveScope } from './team-card-archive';
import { validManagerId } from './team-manager-check-validation';

/** Separate from the archive version. An older app keeps its archive and simply never sees a trash. */
export const TRASH_VERSION = 1;
export const TRASH_PROTECTED = 'Team card still has protected links.';

export interface TrashedTeamCard extends ArchivePreview {
  id: string; title: string; revision: number; deletedAt: string; archived: boolean;
}
export interface TeamTrashPage extends ArchiveScope { cards: TrashedTeamCard[]; next: string | null; requests: ArchiveRequest[] }

export interface TrashEffectsQuery extends ArchiveScope { cardId: string }
/** Counts only. Wording, authors and private work on the host never leave the coordinator. */
export interface TrashLinks { discussions: number; drafts: number; dependencies: number; proofs: number; other: boolean }
export interface TeamTrashEffects extends TrashEffectsQuery, TrashLinks {
  revision: number; archiveStamp: string; archivedAt: string | null; deletedAt: string | null; locked: boolean;
  /** What a repeated Trello import does once the card is gone for good: nothing to import, create it again, or keep it away. */
  trello: 'none' | 'again' | 'away';
}

export type TeamTrashCommand = ArchiveCommandBase & (
  | { action: 'trash'; expectedArchivedAt: string | null }
  | { action: 'restore'; expectedDeletedAt: string }
  | { action: 'purge'; expectedDeletedAt: string; permanent: true }
  | { action: 'propose'; reason: string }
  | { action: 'accept' | 'reject'; requestId: string }
);
export interface TeamTrashReceipt {
  cardId: string; mutationId: string; action: TeamTrashCommand['action']; revision: number; repeated: boolean;
}

export const protectedLinks = (links: TrashLinks) =>
  links.other || links.discussions + links.drafts + links.dependencies + links.proofs > 0;

export function checkedTrashPage(value: unknown, query: ArchiveQuery): TeamTrashPage {
  return checkedCardPage(value, query, ['deletedAt', 'archived'], ({ deletedAt, archived }) => {
    if (!time(deletedAt) || typeof archived !== 'boolean') throw Error(ARCHIVE_INVALID);
    return { deletedAt, archived };
  });
}

export function checkedTrashEffectsQuery(value: unknown): TrashEffectsQuery {
  const row = fields(value, [...scopeKeys, 'cardId']);
  if (!validManagerId(row.cardId)) throw Error(ARCHIVE_INVALID);
  return { ...scope(row), cardId: row.cardId };
}

export function checkedTrashEffects(value: unknown, query: TrashEffectsQuery): TeamTrashEffects {
  const row = fields(value, [...scopeKeys, 'cardId', 'revision', 'archiveStamp', 'archivedAt', 'deletedAt', 'locked', 'trello',
    'discussions', 'drafts', 'dependencies', 'proofs', 'other']);
  const { cardId, revision: version, archiveStamp, archivedAt, deletedAt, locked, trello, discussions, drafts, dependencies, proofs, other } = row;
  const reader = scope(row);
  if (reader.workspaceId !== query.workspaceId || reader.projectId !== query.projectId || reader.expectedMemberId !== query.expectedMemberId ||
      cardId !== query.cardId || !revision(version) || !validArchiveStamp(archiveStamp) ||
      (archivedAt !== null && !time(archivedAt)) || (deletedAt !== null && (!time(deletedAt) || archivedAt === null)) ||
      typeof locked !== 'boolean' || typeof other !== 'boolean' || (trello !== 'none' && trello !== 'again' && trello !== 'away') ||
      !revision(discussions) || !revision(drafts) || !revision(dependencies) || !revision(proofs)) throw Error(ARCHIVE_INVALID);
  return { ...reader, cardId, revision: version, archiveStamp, archivedAt, deletedAt, locked, trello,
    discussions, drafts, dependencies, proofs, other };
}

const extraKeys: Record<string, string[]> = { trash: ['expectedArchivedAt'], restore: ['expectedDeletedAt'],
  purge: ['expectedDeletedAt', 'permanent'], propose: ['reason'], accept: ['requestId'], reject: ['requestId'] };

export function checkedTrashCommand(value: unknown): TeamTrashCommand {
  const action = value && typeof value === 'object' && 'action' in value ? value.action : null;
  if (typeof action !== 'string' || !Object.hasOwn(extraKeys, action)) throw Error(ARCHIVE_INVALID);
  const row = fields(value, [...commandKeys, ...extraKeys[action]!]);
  const base = commandBase(row);
  const { expectedArchivedAt, expectedDeletedAt, reason, requestId } = row;
  if (action === 'trash' && (expectedArchivedAt === null || time(expectedArchivedAt))) return { ...base, action, expectedArchivedAt };
  if (action === 'restore' && time(expectedDeletedAt)) return { ...base, action, expectedDeletedAt };
  if (action === 'purge' && time(expectedDeletedAt) && row.permanent === true) return { ...base, action, expectedDeletedAt, permanent: true };
  if (action === 'propose' && validReason(reason)) return { ...base, action, reason };
  if ((action === 'accept' || action === 'reject') && validManagerId(requestId)) return { ...base, action, requestId };
  throw Error(ARCHIVE_INVALID);
}

export const checkedTrashReceipt = (value: unknown, change: TeamTrashCommand): TeamTrashReceipt => checkedArchiveReceipt(value, change);
