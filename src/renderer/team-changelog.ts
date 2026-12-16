import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamAgentScope } from '../shared/team-agent-setup';
import { reviewBaseMessages } from '../shared/team-review-base';
import { activityAccessDenied } from './team-activity-timeline';
import { activityCardNumbers, adoptedBases, combinedTests, reportTargets, sharedGitReport,
  validOid, visibleCoordination, type TeamGitEvent } from './team-project-activity';

type Scope = Required<TeamAgentScope>;
type Board = CollaborativeTeamBoard;
const reportLimit = 4;
const denied = (reason: unknown) => activityAccessDenied(reason) ||
  /HTTP 40[13]|access denied|access revoked|Teamkonto hat sich geändert|Startberechtigung/i.test(String(reason)) ||
  String(reason).includes(reviewBaseMessages.denied);

/** A missing capability on an older coordinator must not hide independent sources.
 * A denied request, however, invalidates the entire view. */
async function optionalRead<T>(read: () => Promise<T>) {
  try { return await read(); }
  catch (reason) {
    if (denied(reason)) throw reason;
    return null;
  }
}

export async function historyAccess({ workspaceId, projectId, expectedMemberId }: TeamAgentScope) {
  const { member, projects } = await window.studio.teamWorkspace(workspaceId);
  const project = projects.find(item => item.id === projectId);
  if (!project || member.revokedAt || !member.id || member.workspaceId !== workspaceId ||
    (expectedMemberId !== undefined && member.id !== expectedMemberId)) throw Error();
  return { scope: { workspaceId, projectId, expectedMemberId: member.id }, canStartAgent: project.canStartAgent };
}

async function currentReports(scope: Scope, board: Board) {
  const { workspaceId, projectId, expectedMemberId: memberId } = scope;
  const response = await window.studio.teamManagerCoordination(scope);
  if (response.workspaceId !== workspaceId || response.projectId !== projectId) throw Error();
  const overview = visibleCoordination(response, board);
  const targets = reportTargets(overview, board);
  const reports = await Promise.all(targets.slice(0, reportLimit).map(target => optionalRead(async () => {
    const result = await window.studio.teamJointOverview({ workspaceId, projectId, memberId,
      groupId: target.group.groupId, revision: target.group.revision });
    return sharedGitReport(result, overview, memberId, target);
  })));
  const entries = [...combinedTests(overview), ...reports.filter(item => item !== null)];
  return { entries, partial: overview.truncated || targets.length > reportLimit || reports.includes(null) };
}

function sources(board: Board, events: TeamGitEvent[], memberId: string) {
  const labels = activityCardNumbers(board.cards);
  const cards = new Map(board.cards.map(card => [card.id, card]));
  const observed = Date.parse(board.observedAt);
  const recent = board.recentMemberRuns.filter(run => cards.has(run.cardId) && Date.parse(run.updatedAt) <= observed);
  const runs = recent.filter((run, index) => run.actorId === memberId && run.state === 'succeeded' && run.exitCode === 0 &&
    !cards.get(run.cardId)?.memberRun && recent.findIndex(item => item.cardId === run.cardId) === index)
    .map(run => ({ runId: run.runId, cardId: run.cardId, at: run.updatedAt,
      label: labels.get(run.cardId)!, title: cards.get(run.cardId)!.title }));
  const entries = events.filter(event => event.at <= observed).sort((a, b) => b.at - a.at).map(event => ({
    ...event,
    links: event.sources.map(({ cardId, runId, actorId }) => {
      // Only a matching source run can identify a participant. It never establishes Git authorship.
      const source = recent.find(run => run.runId === runId && run.cardId === cardId && run.state === 'succeeded' &&
        run.exitCode === 0 && (!actorId || actorId === run.actorId));
      return { cardId, runId, actor: source?.actorName, title: cards.get(cardId)!.title, label: labels.get(cardId)! };
    }),
  }));
  return { runs, entries };
}

export async function readTeamChangelog(target: TeamAgentScope) {
  const { scope, canStartAgent } = await historyAccess(target);
  const [board, history, setup] = await Promise.all([
    window.studio.teamBoard(scope),
    optionalRead(() => window.studio.reviewBaseHistory(scope)),
    canStartAgent ? optionalRead(() => window.studio.teamAgentSetup(scope)) : null,
  ]);
  if (!Number.isFinite(Date.parse(board.observedAt))) throw Error();
  const bases = history && await optionalRead(async () => adoptedBases(history, scope.projectId, board));
  const reports = board.cards.some(card => card.coordination)
    ? await optionalRead(() => currentReports(scope, board)) : { entries: [], partial: false };
  const events = [...(bases ?? []), ...(reports?.entries ?? [])];
  const { runs, entries } = sources(board, events, scope.expectedMemberId);
  return {
    scope, canStartAgent, observedAt: board.observedAt, entries, runs: canStartAgent ? runs : [],
    current: setup && setup.kind !== 'unset' && setup.commit && validOid(setup.commit)
      ? { commit: setup.commit, revision: setup.revision } : null,
    basesMissing: !bases, reportsMissing: !reports,
    partial: board.truncated || history?.truncated || reports?.partial ||
      (bases && bases.length !== history?.entries.length) || entries.length !== events.length,
  };
}

export type TeamHistory = Awaited<ReturnType<typeof readTeamChangelog>>;
export type TeamHistoryEntry = TeamHistory['entries'][number];
export type TeamHistoryRun = TeamHistory['runs'][number];
