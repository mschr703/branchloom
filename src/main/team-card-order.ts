import { randomUUID } from 'node:crypto';
import { checkedTeamRunOrderChange, checkedTeamRunOrderResult, TEAM_ORDER_CHANGED, type TeamRunOrderChange } from '../shared/team-run-order';
import { validManagerId } from '../shared/team-manager-check-validation';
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

export type PlannedTeamOrder = TeamRunOrderChange[];
type OrderScope = Pick<TeamRunOrderChange, 'workspaceId' | 'projectId' | 'expectedMemberId'> & { newCardIds?: readonly string[] };

/** Only for the new cards of one accepted plan. They start at revision zero. Adding
 * each prerequisite increments just the waiting card, including when that card
 * is itself a prerequisite later. Never rebase an uncertain order on a later edit. */
export async function linkPlannedTeamCards(remote: Pick<TeamRemoteClient, 'board' | 'changeTeamRunOrder'>,
  { workspaceId, projectId, expectedMemberId, newCardIds = [] }: OrderScope, links: readonly (readonly [string, string])[],
  saved: PlannedTeamOrder | undefined, save: (commands: PlannedTeamOrder) => void | Promise<void>,
  beforeWrite?: () => void | Promise<void>): Promise<void> {
  const changed = (): never => { throw Error(TEAM_ORDER_CHANGED); };
  if (saved !== undefined && (!Array.isArray(saved) || saved.length !== links.length)) changed();
  if (!links.length && !newCardIds.length) return;
  const scope = { workspaceId, projectId, expectedMemberId };
  const expected = new Map<string, number>(), pairs = new Set<string>(), mutations = new Set<string>();
  // A repeated creation returns its original ID, even when that card has since
  // been archived. Check every new card, including a plan with no links.
  for (const id of newCardIds) {
    if (!validManagerId(id) || expected.has(id)) changed();
    expected.set(id, 0);
  }
  const commands = links.map(([childCardId, prerequisiteCardId], index) => {
    const old = saved && checkedTeamRunOrderChange(saved[index]);
    const command = checkedTeamRunOrderChange({ ...scope, childCardId, prerequisiteCardId,
      action: 'add', confirmed: true, mutationId: old ? old.mutationId : randomUUID(),
      expectedChildRevision: expected.get(childCardId) ?? 0,
      expectedPrerequisiteRevision: expected.get(prerequisiteCardId) ?? 0 });
    if (old && JSON.stringify(old) !== JSON.stringify(command)) changed();
    const pair = [childCardId, prerequisiteCardId].sort().join('/');
    if (pairs.has(pair) || mutations.has(command.mutationId)) changed();
    pairs.add(pair);
    mutations.add(command.mutationId);
    expected.set(childCardId, command.expectedChildRevision + 1);
    expected.set(prerequisiteCardId, command.expectedPrerequisiteRevision);
    return command;
  });

  // Even an exact repeat returns the original receipt after a teammate removed
  // the link. Only a visible prefix with matching endpoint revisions can resume.
  const progress = async () => {
    const board = await remote.board({ ...scope, cards: 'all' });
    const cards = new Map(board.cards.map(card => [card.id, card]));
    // Even the full board has a limit. A focused read includes the requested
    // active card beyond that limit, never an archived card.
    if (board.truncated) {
      for (const id of expected.keys()) {
        if (cards.has(id)) continue;
        const focused = await remote.board({ ...scope, focusCardId: id });
        cards.set(id, focused.cards.find(card => card.id === id) ?? changed());
      }
    }
    const applied = new Map<string, number>();
    let count = 0;
    for (const [index, command] of commands.entries()) {
      const edge = cards.get(command.childCardId)?.runGate?.dependencies.find(
        item => item.prerequisiteCardId === command.prerequisiteCardId);
      if (!edge) continue;
      if (edge.source !== 'manual' || index !== count) changed();
      applied.set(command.childCardId, command.expectedChildRevision + 1);
      count++;
    }
    for (const id of expected.keys()) {
      const card = cards.get(id), revision = applied.get(id) ?? 0;
      if (!card || card.revision !== revision || (card.runGate?.dependencies.length ?? 0) !== revision) changed();
    }
    return count;
  };

  const start = await progress();
  if (start === commands.length) return;
  if (!saved) await save(commands.map(command => ({ ...command })));
  for (let i = start; i < commands.length; i++) {
    const command = commands[i]!;
    if (beforeWrite) await beforeWrite();
    const receipt = checkedTeamRunOrderResult(await remote.changeTeamRunOrder(command), command);
    if (receipt.repeated && i + 1 < commands.length && await progress() !== i + 1) changed();
  }
  if (await progress() !== commands.length) changed();
}
