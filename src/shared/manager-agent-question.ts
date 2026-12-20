import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { memberRunFreshness } from './member-run-freshness';
import type { TeamCoordinationGroup, TeamCoordinationMessage, TeamCoordinationSnapshot } from './team-coordination';
import type { DeviceManagerScope, ManagerFocus } from './device-manager';
import { validManagerId } from './team-manager-check-validation';
import type { TeamSpecialistRole } from './team-manager-specialists';

/** A reference to a single public coordination question. Never an agent credential or a model instruction. */
export type AgentQuestionRef = {
  groupId: string; revision: number; questionId: string; runId: string; cardId: string; cardRevision: number; createdAt: string;
};
export type AgentQuestionSelection = { ref: AgentQuestionRef; text: string };
export type AgentQuestionAdvice = { ref: AgentQuestionRef; includeText: boolean; topic: 'coordination' | TeamSpecialistRole };
export type AgentQuestionStatus = 'open' | 'uncertain' | 'ended' | 'waiting' | 'missed' | 'unknown' | 'fetched';
export type AgentQuestionEvidence = {
  status: AgentQuestionStatus; question: TeamCoordinationMessage; answer?: TeamCoordinationMessage;
  cards: TeamCoordinationGroup['cards'];
};

export function selectAgentQuestion(group: TeamCoordinationGroup, item: TeamCoordinationMessage): AgentQuestionSelection | undefined {
  const card = group.cards.find(row => row.id === item.cardId);
  if (group.stale || item.kind !== 'question' || item.replyTo || !card?.active || card.changed ||
    card.revision === undefined || group.messages.some(message => message.replyTo === item.id)) return;
  return { ref: { groupId: group.id, revision: group.revision, questionId: item.id, runId: item.runId,
    cardId: item.cardId, cardRevision: card.revision, createdAt: item.createdAt }, text: item.text };
}

export function validAgentAdvice(data: AgentQuestionAdvice, focus?: ManagerFocus): boolean {
  const ref = data?.ref;
  return !!ref && !!focus && Object.keys(data).length === 3 && Object.keys(ref).length === 7 &&
    typeof data.includeText === 'boolean' && ['coordination', 'design', 'disclosure'].includes(data.topic) &&
    [ref.groupId, ref.runId, ref.questionId, ref.cardId].every(validManagerId) &&
    Number.isSafeInteger(ref.revision) && ref.revision > 0 && ref.cardId === focus.cardId && ref.cardRevision === focus.revision &&
    typeof ref.createdAt === 'string' && Number.isFinite(Date.parse(ref.createdAt));
}

/** The human snapshot is deliberately distinct from the worker read that records an answer fetch. */
export function questionEvidence(ref: AgentQuestionRef, scope: DeviceManagerScope, snapshot: TeamCoordinationSnapshot,
  board: CollaborativeTeamBoard, muted: Array<string | null>): AgentQuestionEvidence | undefined {
  const group = snapshot.group;
  if (!group || !snapshot.canManage || snapshot.workspaceId !== scope.workspaceId || snapshot.projectId !== scope.projectId ||
    snapshot.cardId !== ref.cardId || group.id !== ref.groupId || group.revision !== ref.revision || group.stale ||
    muted.includes(ref.cardId) || board.projectPauseState !== 'active' || group.cards.some(row => !row.active || row.changed)) return;
  const question = group.messages.find(message => message.id === ref.questionId);
  const card = board.cards.find(item => item.id === ref.cardId);
  if (!question || question.kind !== 'question' || question.cardId !== ref.cardId || question.runId !== ref.runId ||
    question.createdAt !== ref.createdAt || !card || card.coordination?.id !== ref.groupId ||
    group.cards.find(row => row.id === ref.cardId)?.revision !== card.revision) return;
  const answer = group.messages.find(message => message.kind === 'answer' && message.replyTo === question.id);
  const run = card.memberRun;
  const fresh = run && run.runId === ref.runId && run.state === 'running' && !run.stopRequestedAt &&
    Date.parse(question.createdAt) <= Date.parse(board.observedAt) &&
    memberRunFreshness(run.state, run.updatedAt, board.observedAt) === 'fresh' &&
    (!card.assigneeMemberId || card.assigneeMemberId === run.actorId);
  const status: AgentQuestionStatus = answer
    ? answer.fetchedAt ? 'fetched' : answer.fetchedAt === undefined ? 'unknown' : question.askingRunEnded ? 'missed' : 'waiting'
    : question.askingRunEnded ? 'ended' : fresh && !card.completedAt && card.revision === ref.cardRevision &&
      card.coordination.openQuestions > 0 ? 'open' : 'uncertain';
  return { status, question, answer, cards: group.cards };
}
