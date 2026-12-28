import { randomUUID } from 'node:crypto';
import type { TeamRemoteClient } from './team-remote-client';

/** Lets cards of a team wait for others, first the waiting card, then what it waits for. The server takes one link at a time, so a second try leaves out what is there already. */
export async function linkTeamCards(remote: Pick<TeamRemoteClient, 'board' | 'changeTeamRunOrder'>, { workspaceId, projectId, expectedMemberId }: { workspaceId: string; projectId: string; expectedMemberId: string }, links: readonly (readonly [string, string])[], beforeWrite?: () => Promise<void>): Promise<void> {
  if (!links.length) return;
  const board = await remote.board({ workspaceId, projectId, expectedMemberId, cards: 'all' });
  const revisions = new Map(board.cards.map(({ id, revision }) => [id, revision])), waits = new Map(board.cards.map(({ id, runGate }) => [id, runGate?.dependencies.map(item => item.prerequisiteCardId) ?? []]));
  for (const [childCardId, prerequisiteCardId] of links) {
    if (waits.get(childCardId)?.includes(prerequisiteCardId)) continue;
    if (beforeWrite) await beforeWrite();
    const { revision } = await remote.changeTeamRunOrder({ workspaceId, projectId, expectedMemberId, childCardId, prerequisiteCardId, action: 'add', confirmed: true, mutationId: randomUUID(),
      expectedChildRevision: revisions.get(childCardId) ?? 0, expectedPrerequisiteRevision: revisions.get(prerequisiteCardId) ?? 0 });
    revisions.set(childCardId, revision);
  }
}
