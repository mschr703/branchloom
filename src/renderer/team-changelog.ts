import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamAgentScope } from '../shared/team-agent-setup';
import { reviewBaseMessages } from '../shared/team-review-base';
import { activityAccessDenied } from './team-activity-timeline';
import { codeLimitFor } from './team-code-limit';
import { projectActivityText } from './team-project-language';
import { teamCardNumbers } from './team-card-numbers';
import { adoptedBases, combinedTests, reportTargets, sharedGitReport,
  validOid, visibleCoordination, type TeamGitEvent } from './team-project-activity';

type Scope = Required<TeamAgentScope>;
type Board = CollaborativeTeamBoard;
export type TeamHistoryView = 'changelog' | 'milestones';
const reportLimit = 4;
export const historyAccessDenied = (reason: unknown) => activityAccessDenied(reason) ||
  /HTTP 40[13]|access denied|access revoked|Teamkonto hat sich geändert|Startberechtigung/i.test(String(reason)) ||
  String(reason).includes(reviewBaseMessages.denied);

/** A missing capability on an older coordinator must not hide independent sources.
 * A denied request, however, invalidates the entire view. */
async function optionalRead<T>(read: () => Promise<T> | T) {
  try { return await read(); }
  catch (reason) {
    if (historyAccessDenied(reason)) throw reason;
    return null;
  }
}

/** When the owner adopted what members handed over. Only the list of results names the time, and not everybody may read it. */
async function adoptionTimes(scope: Scope, board: Board): Promise<ReadonlyMap<string, number>> {
  if (!board.cards.some(card => card.lastResult?.decision === 'adopted')) return new Map();
  try {
    return new Map((await window.studio.teamResults(scope)).flatMap(({ manifest, decision, decidedAt }) =>
      decision === 'adopted' && decidedAt ? [[manifest.transferId, Date.parse(decidedAt)] as const] : []));
  } catch { return new Map(); }
}

export async function historyAccess({ workspaceId, projectId, expectedMemberId }: TeamAgentScope) {
  const { member, projects } = await window.studio.teamWorkspace(workspaceId);
  const project = projects.find(item => item.id === projectId);
  if (!project || member.revokedAt !== null || !member.id || member.workspaceId !== workspaceId ||
    (expectedMemberId !== undefined && member.id !== expectedMemberId)) throw Error();
  return { scope: { workspaceId, projectId, expectedMemberId: member.id }, decidesResults: member.role === 'owner', canStartAgent: project.canStartAgent === true && !project.archived,
    codeLimit: codeLimitFor(member, project) };
}

async function currentReports(scope: Scope, board: Board, t: typeof projectActivityText.de) {
  const { workspaceId, projectId, expectedMemberId: memberId } = scope;
  const response = await window.studio.teamManagerCoordination(scope);
  if (response.workspaceId !== workspaceId || response.projectId !== projectId) throw Error();
  const overview = visibleCoordination(response, board);
  const targets = reportTargets(overview, board);
  const reports = await Promise.all(targets.slice(0, reportLimit).map(target => optionalRead(async () => {
    const result = await window.studio.teamJointOverview({ workspaceId, projectId, memberId,
      groupId: target.group.groupId, revision: target.group.revision });
    return sharedGitReport(result, overview, memberId, target, t);
  })));
  const entries = [...combinedTests(overview, t), ...reports.filter(item => item !== null)];
  return { entries, partial: overview.truncated || targets.length > reportLimit || reports.includes(null) };
}

function sources(board: Board, events: TeamGitEvent[], memberId: string) {
  const labels = teamCardNumbers(board.cards);
  const cards = new Map(board.cards.map(card => [card.id, card]));
  const observed = Date.parse(board.observedAt);
  const recent = board.recentMemberRuns.filter(run => cards.has(run.cardId) && Date.parse(run.updatedAt) <= observed);
  const runs = recent.filter((run, index) => run.actorId === memberId && run.state === 'succeeded' && run.exitCode === 0 &&
    !cards.get(run.cardId)?.memberRun && recent.findIndex(item => item.cardId === run.cardId) === index)
    .map(run => ({ runId: run.runId, cardId: run.cardId, at: run.updatedAt,
      label: labels.get(run.cardId)!, title: cards.get(run.cardId)!.title }));
  const entries = events.filter(event => event.at <= observed).map(event => ({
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

export async function readTeamHistory({ scope, decidesResults, canStartAgent, codeLimit }: Awaited<ReturnType<typeof historyAccess>>, view: TeamHistoryView,
  t = projectActivityText.de) {
  const changelog = view === 'changelog';
  const [board, history, setup] = await Promise.all([
    window.studio.teamBoard(scope),
    // Without code rights the coordinator refuses every record. Asking anyway would look like lost access.
    codeLimit ? null : optionalRead(() => window.studio.reviewBaseHistory(scope)),
    // The milestones setup panel owns its own authenticated refresh and any open confirmation.
    changelog && canStartAgent ? optionalRead(() => window.studio.teamAgentSetup(scope)) : null,
  ]);
  if (!Number.isFinite(Date.parse(board.observedAt))) throw Error();
  const bases = history && await optionalRead(() => adoptedBases(history, scope.projectId, board, t));
  const joint = changelog && !codeLimit && board.cards.some(card => card.coordination);
  const reports = joint
    ? await optionalRead(() => currentReports(scope, board, t)) : { entries: [], partial: false };
  const events = [...(bases ?? []), ...(reports?.entries ?? [])];
  // The adoption history already comes in authoritative descending revision order.
  if (changelog) events.sort((a, b) => b.at - a.at);
  const { runs, entries } = sources(board, events, scope.expectedMemberId);
  const adoptedAt = changelog && !codeLimit ? await adoptionTimes(scope, board) : new Map<string, number>();
  return {
    /** What members hand over waits for this person. */
    decidesResults,
    adoptedAt,
    resultCards: board.cards.map(({ id, title, revision, completedAt, lastResult }) => ({ id, title, revision, completedAt, lastResult })),
    jointBoard: joint ? board : undefined,
    codeLimit, view, scope, canStartAgent, observedAt: board.observedAt, entries, runs: changelog && canStartAgent ? runs : [],
    current: setup && setup.kind !== 'unset' && setup.commit && validOid(setup.commit)
      ? { commit: setup.commit, revision: setup.revision } : null,
    basesMissing: !codeLimit && !bases, reportsMissing: !reports,
    partial: !codeLimit && (board.truncated || history?.truncated || reports?.partial ||
      (bases && bases.length !== history?.entries.length) || entries.length !== events.length),
  };
}

export type TeamHistory = Awaited<ReturnType<typeof readTeamHistory>>;
export type TeamHistoryEntry = TeamHistory['entries'][number];
export type TeamHistoryRun = TeamHistory['runs'][number];
