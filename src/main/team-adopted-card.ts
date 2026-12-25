import { randomUUID } from 'node:crypto';
import { adoptedColumn } from '../shared/adopted-column';
import { finishedColumnName } from '../shared/review-destination';
import type { CollaborativeTeamBoard, TeamRemoteClient } from './team-remote-client';

type Remote = Pick<TeamRemoteClient, 'board' | 'moveCard' | 'releaseTeamCards'>;
export interface AdoptionScope { workspaceId: string; projectId: string; expectedMemberId: string }
type SharedCard = CollaborativeTeamBoard['cards'][number];

const read = (remote: Remote, { workspaceId, projectId, expectedMemberId }: AdoptionScope) => remote.board({ workspaceId, projectId, expectedMemberId, cards: 'all' });
/** Somebody works on it, or a joint plan of several cards decides where it goes. */
const held = (card: SharedCard) => !!(card.memberRun || card.runningSince || card.coordination || card.workflowBound);

/**
 * The result of a card in a cloud project is in the project now, so the card belongs to the finished ones. Returns the column it is in,
 * or `null` when it stays where it was. The project has the result already, so nothing here may make the adoption fail.
 */
export async function finishAdoptedCard(remote: Remote, scope: AdoptionScope, cardId: string): Promise<string | null> {
  try {
    const { columns, cards } = await read(remote, scope), card = cards.find(item => item.id === cardId);
    if (!card || held(card)) return null;
    const target = adoptedColumn(columns.map((column, position) => ({ ...column, position, autoStart: column.startsAgent })), card.columnId);
    if (!target || target.startsAgent) return null;
    if (target.id !== card.columnId) await remote.moveCard({ workspaceId: scope.workspaceId, projectId: scope.projectId, cardId, columnId: target.id,
      expectedRevision: card.revision, mutationId: randomUUID(), expectedAutoStart: false });
    else if (!card.completedAt && !finishedColumnName(target.name)) return null;
    return target.name;
  } catch { return null; }
}

/** New runs start from a state that holds these results, so cards that waited for them need no further answer. */
export async function releaseBehind(remote: Remote, scope: AdoptionScope, adopted: ReadonlySet<string>): Promise<void> {
  if (!adopted.size) return;
  try {
    const { cards } = await read(remote, scope);
    for (const card of cards) {
      if (!adopted.has(card.id)) continue;
      const cardIds = cards.filter(item => item.runGate?.dependencies.some(link => link.prerequisiteCardId === card.id && link.status === 'blocked' && link.hand && !link.hand.releasedAt)).map(item => item.id);
      if (cardIds.length) await remote.releaseTeamCards({ ...scope, cardId: card.id, expectedRevision: card.revision, cardIds, released: true });
    }
  } catch { /* The cards still say that they wait for somebody to let them go. */ }
}
