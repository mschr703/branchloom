import { trashRequest, type TrashEffects, type TrashRequest } from '../shared/card-trash';
import { ARCHIVE_INVALID, ARCHIVE_LIMIT, ARCHIVE_LOCKED, type ArchiveRequest, type ArchiveScope } from '../shared/team-card-archive';
import { TRASH_PROTECTED, type TeamTrashCommand } from '../shared/team-card-trash';
import type { Card, ProjectSnapshot } from '../shared/types';
import type { Mutate } from './components/shared';

export type TrashIntent = 'trash' | 'propose' | 'restore' | 'purge' | 'accept' | 'reject';
export type TrashProblemKind = 'locked' | 'protected' | 'stale' | 'limit' | 'invalid' | 'denied' | 'failed' | 'unconfirmed';

/** `unconfirmed` means that the answer got lost. Only the very same change may be sent again. */
export class TrashProblem extends Error {
  constructor(readonly kind: TrashProblemKind) { super(kind); }
}

/** One reviewed change. It keeps the state that the person saw, so a newer card is never touched. */
export interface TrashChange {
  intent: TrashIntent;
  title: string;
  /** Where a restored card goes. An archived card returns to the archive, not to the board. */
  place?: string;
  archived?: boolean;
  /** What hangs on the card. Missing where the change cannot affect it. */
  effects?: () => Promise<TrashEffects>;
  save: (input: { mutationId: string; reason: string }) => Promise<unknown>;
}

export interface TrashItem { id: string; title: string; columnName: string; deletedAt: string; archived: boolean; restore: TrashChange; purge: TrashChange }
export interface TrashPage { items: TrashItem[]; next: string | null; requests: { request: ArchiveRequest; accept: TrashChange; reject: TrashChange }[] }
export type TrashSource = (before?: string) => Promise<TrashPage>;

async function local<T>(mutate: Mutate | null, action: () => Promise<T>): Promise<T> {
  let problem: TrashProblem | undefined;
  const run = async () => {
    try { return await action(); }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      problem = new TrashProblem(message.includes('geändert') ? 'stale' : message.includes('verknüpfte Arbeit') ? 'protected' :
        /Warteschlange|Agentensitzung|Workflow/.test(message) ? 'locked' : 'failed');
      throw reason;
    }
  };
  const result = await (mutate ? mutate(run) : run()).catch(() => null);
  if (result === null) throw problem ?? new TrashProblem('failed');
  return result;
}

const localChange = (mutate: Mutate, request: Exclude<TrashRequest, { action: 'list' }>) => () =>
  local(mutate, async () => {
    const result = await window.studio.localCardTrash(request);
    if (result.projectId !== request.projectId || result.items.some(item => item.id === request.cardId) !== (request.action === 'move'))
      throw Error('unexpected');
  });

function trashLocalCard(mutate: Mutate, card: Card): TrashChange {
  const { projectId, id: cardId, title } = card;
  return { intent: 'trash', title, effects: () => local(null, () => window.studio.localCardTrashEffects({ projectId, cardId })),
    save: localChange(mutate, trashRequest(card)) };
}

export const localTrash = (projectId: string, mutate: Mutate, place: (item: { archived: boolean; columnName: string }) => string): TrashSource =>
  async () => {
    const result = await local(null, () => window.studio.localCardTrash({ action: 'list', projectId }));
    if (result.projectId !== projectId) throw new TrashProblem('failed');
    return { next: null, requests: [], items: result.items.map(({ stamp, ...item }) => {
      const base = { projectId, cardId: item.id, stamp, confirmed: true } as const;
      return { ...item,
        restore: { intent: 'restore', title: item.title, place: place(item), archived: item.archived,
          save: localChange(mutate, { ...base, action: 'restore' }) },
        purge: { intent: 'purge', title: item.title,
          effects: () => local(null, () => window.studio.localCardTrashEffects({ projectId, cardId: item.id })),
          save: localChange(mutate, { ...base, action: 'purge', permanent: true }) } };
    }) };
  };

async function shared<T>(action: () => Promise<T>, uncertain: TrashProblemKind): Promise<T> {
  try { return await action(); }
  catch (reason) {
    if (reason instanceof TrashProblem) throw reason;
    const message = reason instanceof Error ? reason.message : String(reason);
    throw new TrashProblem(message.includes(ARCHIVE_LOCKED) ? 'locked' : message.includes(TRASH_PROTECTED) ? 'protected' :
      message.includes(ARCHIVE_LIMIT) ? 'limit' : message.includes(ARCHIVE_INVALID) ? 'invalid' : message.includes('changed') ? 'stale' :
      /revoked|not permitted|HTTP 4\d\d/.test(message) ? 'denied' : uncertain);
  }
}

interface SharedCard { id: string; title: string; revision: number; archiveStamp: string }
type Step = TeamTrashCommand extends infer C ? C extends TeamTrashCommand
  ? Omit<C, keyof ArchiveScope | 'cardId' | 'expectedRevision' | 'expectedArchiveStamp' | 'mutationId' | 'confirmed'> : never : never;

function sharedChange(scope: ArchiveScope, card: SharedCard, step: Step): TrashChange {
  const base = { ...scope, cardId: card.id, expectedRevision: card.revision, expectedArchiveStamp: card.archiveStamp, confirmed: true } as const;
  return {
    intent: step.action, title: card.title,
    ...(step.action === 'restore' || step.action === 'reject' ? {} : { effects: () => shared(async () => {
      const effects = await window.studio.teamCardTrashEffects({ ...scope, cardId: card.id });
      // The board may be a few seconds old. Its card and the effects must belong to the same state.
      if (effects.revision !== card.revision || effects.archiveStamp !== card.archiveStamp) throw new TrashProblem('stale');
      return effects;
    }, 'failed') }),
    save: ({ mutationId, reason }) => shared(() => window.studio.changeTeamCardTrash({ ...base, ...step, mutationId,
      ...(step.action === 'propose' ? { reason } : {}) } as TeamTrashCommand), 'unconfirmed'),
  };
}

/** Whoever may decide moves the card. Everyone else with a say sends the same change to the admins. */
export const trashSharedCard = (scope: ArchiveScope, card: SharedCard, propose: boolean): TrashChange =>
  sharedChange(scope, card, propose ? { action: 'propose', reason: '' } : { action: 'trash', expectedArchivedAt: null });

/** The board of the hosting device knows the revision only. The check adds the stamp that the change needs. */
function trashHostedCard(scope: ArchiveScope, { id, title, archivedAt }: Card, revision: number): TrashChange {
  let reviewed: TrashChange | undefined;
  return { intent: 'trash', title,
    effects: () => shared(async () => {
      const effects = await window.studio.teamCardTrashEffects({ ...scope, cardId: id });
      if (effects.revision !== revision || effects.archivedAt !== archivedAt || effects.deletedAt) throw new TrashProblem('stale');
      reviewed = sharedChange(scope, { id, title, revision, archiveStamp: effects.archiveStamp }, { action: 'trash', expectedArchivedAt: archivedAt });
      return effects;
    }, 'failed'),
    save: async input => {
      if (!reviewed) throw new TrashProblem('stale');
      return reviewed.save(input);
    } };
}

/** A shared project needs its confirmed owner on this device. Then the change takes the same way as in the team view. */
export function hostedTrashScope({ team, project }: ProjectSnapshot, ownerMemberId?: string): ArchiveScope | undefined {
  return team && ownerMemberId ? { workspaceId: team.workspaceId, projectId: project.id, expectedMemberId: ownerMemberId } : undefined;
}

/** `undefined` where this board must not offer the trash. */
export function trashBoardCard(mutate: Mutate, snapshot: ProjectSnapshot, card: Card, ownerMemberId?: string): TrashChange | undefined {
  if (!snapshot.team) return trashLocalCard(mutate, card);
  const scope = hostedTrashScope(snapshot, ownerMemberId), revision = snapshot.team.revisions[card.id];
  return scope && revision !== undefined ? trashHostedCard(scope, card, revision) : undefined;
}

export const sharedTrash = (scope: ArchiveScope, place: (item: { archived: boolean; columnName: string }) => string): TrashSource =>
  async before => {
    const page = await shared(() => window.studio.teamCardTrash({ ...scope, ...(before ? { before } : {}) }), 'failed');
    return { next: page.next,
      items: page.cards.map(card => {
        const expectedDeletedAt = card.deletedAt;
        return { id: card.id, title: card.title, columnName: card.columnName, deletedAt: card.deletedAt, archived: card.archived,
          restore: { ...sharedChange(scope, card, { action: 'restore', expectedDeletedAt }), place: place(card), archived: card.archived },
          purge: sharedChange(scope, card, { action: 'purge', expectedDeletedAt, permanent: true }) };
      }),
      requests: page.requests.map(request => {
        const card = { ...request, id: request.cardId };
        return { request, accept: sharedChange(scope, card, { action: 'accept', requestId: request.id }),
          reject: sharedChange(scope, card, { action: 'reject', requestId: request.id }) };
      }) };
  };
