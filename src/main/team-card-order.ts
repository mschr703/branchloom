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
type OrderTarget = Pick<TeamRunOrderChange, 'workspaceId' | 'projectId' | 'expectedMemberId'>;
type OrderReader = Pick<TeamRemoteClient, 'board'> & Partial<Pick<TeamRemoteClient, 'cardReferences'>>;
type OrderScope = OrderTarget & { newCardIds?: readonly string[]; existing?: ReadonlyMap<string, number> };
const changed = (): never => { throw Error(TEAM_ORDER_CHANGED); };

async function activeOrderCards(remote: Pick<TeamRemoteClient, 'board'>, scope: OrderTarget, ids: Iterable<string>) {
  const board = await remote.board({ ...scope, cards: 'all' });
  const cards = new Map(board.cards.map(card => [card.id, card]));
  for (const id of ids) {
    if (cards.has(id)) continue;
    if (!board.truncated) changed();
    const focused = await remote.board({ ...scope, focusCardId: id });
    cards.set(id, focused.cards.find(card => card.id === id) ?? changed());
  }
  return cards;
}

export async function requireExistingTeamCards(remote: OrderReader, scope: OrderTarget,
  existing: ReadonlyMap<string, number>): Promise<void> {
  if (!existing.size) return;
  const cards = await activeOrderCards(remote, scope, existing.keys());
  for (const [id, revision] of existing) if (cards.get(id)!.revision !== revision) changed();
  // Converting an earlier task to a reference does not change its content revision.
  // Read only for a new handoff, never to reinterpret a completed receipt.
  const refs = await remote.cardReferences?.(scope, { projectId: scope.projectId, action: 'list' });
  if (!refs || refs.projectId !== scope.projectId || refs.items.some(item => existing.has(item.id))) changed();
}

/** Only for the new cards of one accepted plan. An empty journal means no order was sent.
 * A missing journal can be an older app's interrupted transfer. Never give it fresh revisions. */
export async function linkPlannedTeamCards(remote: OrderReader & Pick<TeamRemoteClient, 'changeTeamRunOrder'>,
  { workspaceId, projectId, expectedMemberId, newCardIds = [], existing = new Map<string, number>() }: OrderScope,
  links: readonly (readonly [string, string])[],
  saved: PlannedTeamOrder | undefined, save: (commands: PlannedTeamOrder) => void | Promise<void>,
  beforeWrite?: () => void | Promise<void>): Promise<void> {
  if (saved !== undefined && (!Array.isArray(saved) || saved.length !== 0 && saved.length !== links.length)) changed();
  const ids = new Set(newCardIds);
  if (ids.size !== newCardIds.length || (existing.size && (!ids.size || saved === undefined))) changed();
  for (const [id, revision] of existing) {
    if (!validManagerId(id) || !Number.isSafeInteger(revision) || revision < 0 || ids.has(id)) changed();
  }
  // Only new cards can acquire dependencies. Never replace or count an earlier
  // card's own dependencies, even when it is shared by several new children.
  const priorByChild = new Map<string, Map<string, number>>();
  const used = new Set<string>();
  for (const [child, parent] of links) {
    if (newCardIds.length && !ids.has(child)) changed();
    ids.add(child);
    if (existing.has(parent)) {
      const prior = priorByChild.get(child) ?? new Map<string, number>();
      prior.set(parent, existing.get(parent)!);
      priorByChild.set(child, prior);
      used.add(parent);
    } else {
      if (newCardIds.length && !ids.has(parent)) changed();
      ids.add(parent);
    }
  }
  if (used.size !== existing.size) changed();
  if (!ids.size) return;
  for (const id of ids) if (!validManagerId(id)) changed();
  const scope = { workspaceId, projectId, expectedMemberId };
  const readCards = () => activeOrderCards(remote, scope, [...ids, ...existing.keys()]);
  // A repeated creation returns its original ID even after archival. Check active membership
  // for every new card, but a plan with no links has no order left to enforce.
  const first = await readCards();
  if (!links.length) return;
  const fresh = saved?.length === 0;
  if (fresh && [...ids].some(id => first.get(id)!.runGate?.dependencies.length)) changed();
  const initial = new Map<string, number>(existing), added = new Map<string, number>();
  const revision = (id: string, recorded?: number) => {
    if (!initial.has(id)) initial.set(id, recorded ?? (fresh ? first.get(id)!.revision : 0));
    return initial.get(id)! + (added.get(id) ?? 0);
  };
  const pairs = new Set<string>(), mutations = new Set<string>();
  const commands = links.map(([childCardId, prerequisiteCardId], index) => {
    const old = saved?.length ? checkedTeamRunOrderChange(saved[index]) : undefined;
    const command = checkedTeamRunOrderChange({ ...scope, childCardId, prerequisiteCardId,
      action: 'add', confirmed: true, mutationId: old ? old.mutationId : randomUUID(),
      expectedChildRevision: revision(childCardId, old?.expectedChildRevision),
      expectedPrerequisiteRevision: revision(prerequisiteCardId, old?.expectedPrerequisiteRevision) });
    if (old && JSON.stringify(old) !== JSON.stringify(command)) changed();
    const pair = [childCardId, prerequisiteCardId].sort().join('/');
    if (pairs.has(pair) || mutations.has(command.mutationId)) changed();
    pairs.add(pair);
    mutations.add(command.mutationId);
    added.set(childCardId, (added.get(childCardId) ?? 0) + 1);
    return command;
  });

  // Even an exact repeat returns the original receipt after a teammate removed
  // the link. Verify the actual prefix before retrying and again after the last write.
  const progress = (cards: typeof first) => {
    const applied = new Map<string, number>();
    let count = 0;
    for (const [index, command] of commands.entries()) {
      const edge = cards.get(command.childCardId)?.runGate?.dependencies.find(
        item => item.prerequisiteCardId === command.prerequisiteCardId);
      if (!edge) continue;
      if (edge.source !== 'manual' || index !== count) changed();
      applied.set(command.childCardId, (applied.get(command.childCardId) ?? 0) + 1);
      count++;
    }
    const pending = new Set(commands.slice(count).flatMap(c => [c.childCardId, c.prerequisiteCardId]));
    const pendingChildren = new Set(commands.slice(count).map(c => c.childCardId));
    for (const [child, prior] of priorByChild) {
      for (const [id, revision] of prior) {
        const current = cards.get(id)!.revision;
        if (!Number.isSafeInteger(current) || (pendingChildren.has(child) ? current !== revision : current < revision)) changed();
      }
    }
    for (const id of ids) {
      const card = cards.get(id)!, done = applied.get(id) ?? 0;
      if ((card.runGate?.dependencies.length ?? 0) !== done) changed();
      const base = initial.get(id);
      if (base === undefined) continue;
      // A title edit does not undo a visible link. Where a write remains possible,
      // both endpoints must still match exactly, even after a lost response.
      const exact = pending.has(id) || saved === undefined;
      if (exact ? card.revision !== base + done : card.revision < base + done) changed();
    }
    return count;
  };

  const start = progress(first);
  if (start === commands.length) return;
  if (!saved?.length) await save(commands.map(command => ({ ...command })));
  for (let i = start; i < commands.length; i++) {
    const command = commands[i]!;
    // The server checks both endpoints of this one command. Also recheck the
    // earlier cards of this child before adding another link to it.
    const prior = priorByChild.get(command.childCardId);
    if (prior) await requireExistingTeamCards(remote, scope, prior);
    if (beforeWrite) await beforeWrite();
    const receipt = checkedTeamRunOrderResult(await remote.changeTeamRunOrder(command), command);
    if (receipt.repeated && i + 1 < commands.length && progress(await readCards()) !== i + 1) changed();
  }
  if (progress(await readCards()) !== commands.length) changed();
}
