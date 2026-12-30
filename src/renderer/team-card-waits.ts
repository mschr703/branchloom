import { useMemo } from 'react';
import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { handCanRelease, TEAM_RELEASE_UNSUPPORTED } from '../shared/team-card-releases';
import { TEAM_RUN_READY, TEAM_RUN_WAITING, type TeamRunDependency } from '../shared/team-run-gate';
import { awaitsWork, type ShownWait, type WaitActions, type WaitBoard } from './card-waits';
import { needsFreshResult, teamWaitDetail } from './components/joint-message-language';
import type { Mutate } from './components/shared';

type Names = Readonly<Record<string, string>>;

type TeamCard = CollaborativeTeamBoard['cards'][number];
function renewalPath(parent: TeamCard, child: TeamCard, source: TeamRunDependency['source']): ShownWait['withdrawn'] {
  // A plan can designate this exact confirmed edge. A binding alone never authorizes renewal.
  if (source === 'plan') {
    if (!parent.workflowBound || !child.workflowBound) return 'workflow';
    if (parent.workflowStep && child.workflowStep && (parent.workflowStep.planId !== child.workflowStep.planId ||
      parent.workflowStep.planRevision !== child.workflowStep.planRevision)) return 'workflow';
  } else if (parent.workflowBound || child.workflowBound || parent.workflowStep || child.workflowStep) return 'workflow';
  if (parent.base || child.base) return 'branch';
  if (parent.coordination || child.coordination) return 'coordination';
  return source;
}

function shownWait(team: CollaborativeTeamBoard, board: WaitBoard, names: Names, child: TeamCard, dependency: TeamRunDependency): ShownWait {
  const { prerequisiteCardId: cardId, source, status, detail, hand, runId } = dependency;
  const place = board.cards.findIndex(card => card.id === cardId), card = team.cards[place];
  // The state already says it, unless a finished card still lacks something a person has to know about.
  const finished = place >= 0 && !hand && !board.references?.includes(cardId) && !awaitsWork(board, board.cards[place]!);
  const reason = finished && !team.supportsCardReleases && handCanRelease(dependency) ? TEAM_RELEASE_UNSUPPORTED
    : detail === TEAM_RUN_WAITING.archived || detail === TEAM_RUN_WAITING.missing && !finished || detail === TEAM_RUN_READY.released || detail === TEAM_RUN_READY.workflow ? undefined : teamWaitDetail(dependency);
  return { cardId, source, title: card?.title ?? '#' + cardId.slice(0, 6), revision: card?.revision ?? 0, state: status !== 'blocked' ? 'done' : hand ? 'confirm' : 'open',
    ...(hand?.releasedAt && { releasedAt: hand.releasedAt, by: hand.by && names[hand.by] }), ...(hand?.again && { again: true as const }), ...(reason && { reason }), ...(runId && { runId }),
    ...(needsFreshResult(dependency) && !hand && card && { withdrawn: renewalPath(card, child, source) }),
    ...(!card && { away: detail === TEAM_RUN_WAITING.archived ? 'archive' as const : team.truncated ? 'partial' as const : 'trash' as const }) };
}

/** The shared board in the form of an own project, so both show and ask the same. `key` keeps the news of one board out of another. */
export function teamWaitBoard(team: CollaborativeTeamBoard, key: string, references: ReadonlySet<string>, names: Names): WaitBoard {
  const board: WaitBoard = { project: { id: key }, columns: team.columns, references: [...references], partial: team.truncated,
    cards: team.cards.map(({ id, title, columnId, completedAt, revision }, position) => ({ id, title, columnId, completedAt, revision, position })),
    sessions: [...team.cards.filter(card => card.memberRun || card.runningSince).map(card => ({ cardId: card.id, state: 'running' })), ...team.recentMemberRuns ?? []] };
  board.cardWaits = Object.fromEntries(team.cards.flatMap(card => card.runGate?.dependencies.length
    ? [[card.id, card.runGate.dependencies.map(dependency => shownWait(team, board, names, card, dependency))]] : []));
  return board;
}

/** Everything the shared board needs to show what a card waits for and to change it. Null until the board is there. */
export function useTeamCardWaits({ workspaceId, projectId, memberId, board, references, names, offline, canDecide, canRenew, reload }: {
  workspaceId: string; projectId: string; memberId: string | null; board: CollaborativeTeamBoard | null; references: ReadonlySet<string>; names: Names;
  /** The same people who decide the order of the cards. The team server checks it again. */
  offline: boolean; canDecide: boolean; canRenew?: boolean; reload: () => Promise<unknown>;
}): { snapshot: WaitBoard; actions: WaitActions; mutate: Mutate } | null {
  const snapshot = useMemo(() => board && teamWaitBoard(board, JSON.stringify([workspaceId, projectId, memberId]), references, names),
    [board, workspaceId, projectId, memberId, references, names]);
  if (!board || !snapshot) return null;
  const decides = canDecide && !!memberId, scope = { workspaceId, projectId, expectedMemberId: memberId! };
  const revision = (id: string) => board.cards.find(card => card.id === id)!.revision;
  return { snapshot,
    // The board tells about a lost connection itself.
    mutate: async action => { try { return await action(); } finally { await reload().catch(() => undefined); } },
    actions: {
      renewal: !offline && decides && canRenew && board.supportsCardReleases ? scope : undefined,
      held: ({ id }) => {
        const card = board.cards.find(item => item.id === id);
        return offline ? 'offline' : !decides ? 'rights' : board.projectPauseState !== 'active' || board.queueState === 'running' || card?.memberRun || card?.runningSince ? 'busy' : undefined;
      },
      link: async (childCardId, prerequisiteCardId, waits) => window.studio.changeTeamRunOrder({ ...scope, action: waits ? 'add' : 'remove', confirmed: true, childCardId, prerequisiteCardId,
        expectedChildRevision: revision(childCardId), expectedPrerequisiteRevision: revision(prerequisiteCardId), mutationId: crypto.randomUUID() }),
      release: offline || !decides || !board.supportsCardReleases ? undefined : async (wait, cardIds, released) =>
        window.studio.releaseTeamCards({ ...scope, cardId: wait.cardId, expectedRevision: wait.revision, cardIds, released }),
    } };
}
