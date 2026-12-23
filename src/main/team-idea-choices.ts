import type { IdeaTransfer } from '../shared/idea-transfer';
import type { PlanningChoice, PlanningScope } from '../shared/project-planning';
import { TEAM_ORDER_INVALID } from '../shared/team-run-order';
import type { TeamIdeaList, TeamTransferRequest, TeamTrelloScope } from '../shared/team-trello';
import { finishTransfer, knownChoices, knownReview, pendingTransfer, rememberSharedRules } from './project-planning-held';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';

const planningScope = ({ projectId, workspaceId, expectedMemberId }: TeamTrelloScope): PlanningScope =>
  ({ projectId, source: 'ideas', team: { workspaceId, expectedMemberId } });

/** Types, topics and priorities are this person's own notes on this device. They join the list after its download and are never sent. */
export async function sharedIdeas(store: StudioStore, remote: Pick<TeamRemoteClient, 'teamIdeas'>, scope: TeamTrelloScope): Promise<TeamIdeaList | undefined> {
  const list = await remote.teamIdeas(scope);
  if (!list) return undefined;
  rememberSharedRules(store, planningScope(scope), list.ideas.flatMap(idea => idea.split?.role === 'rule' && !idea.taken ? idea.id : []));
  const known = new Map(knownChoices(store, planningScope(scope)).map(row => [row.id, row]));
  return { ...list, ideas: list.ideas.map(idea => {
    const review = idea.taken ? undefined : knownReview(idea.title, known.get(idea.id));
    return review ? { ...idea, review } : idea;
  }) };
}

type Remote = Pick<TeamRemoteClient, 'teamTransfer' | 'undoTeamTransfer' | 'projectPlanning'>;

/** The team server decides what goes back. Afterwards this device remembers the confirmed choices again, so nobody has to sort them twice. */
export async function sharedTransfer(store: StudioStore, remote: Remote, input: TeamTransferRequest): Promise<IdeaTransfer | null | undefined> {
  const { projectId, workspaceId, expectedMemberId } = input, scope = { projectId, workspaceId, expectedMemberId };
  if (input.action === 'read') return remote.teamTransfer(scope);
  if (input.action !== 'undo' || input.confirmed !== true) throw Error(TEAM_ORDER_INVALID);
  const read = { action: 'read', source: 'ideas' } as const, planning = planningScope(scope);
  const before = await remote.projectPlanning(scope, read).catch(() => undefined);
  const returned = await remote.undoTeamTransfer(scope, input.stamp);
  // The cards are already back. A failure from here on must not look like a failed undo.
  try {
    // The planning dialog settles a transfer whose answer never arrived. It still needs that record.
    if (before && !pendingTransfer(store, planning)) {
      const choices = returned.filter(row => row.reference || row.area || row.priority !== 'none').map(({ id, reference, priority, area }): PlanningChoice =>
        ({ id, kind: reference ? 'reference' : 'task', timing: 'now', priority, ...(area && { area }) }));
      finishTransfer(store, planning, await remote.projectPlanning(scope, read), { digest: before.digest, completed: 0, ids: [], ...(choices.length && { choices }) }, false);
    }
  } catch { /* Without them the ideas are simply open and not yet sorted. */ }
  return null;
}
