import { agentPrograms } from './agent-program';
import type { Card, ProjectQueue, ProjectSnapshot } from './types';
import type { ProjectCodexWorkflowAccess } from './project-agent-rights';
import type { IntegrationPolicy } from './integration-queue';
import { cardAgent, stepFollowsColumn } from './card-agent-choice';
import { stepUsesOwnFolder } from './card-workspace';
import { wantsApproval } from './phase-rules';

export interface QueueStartReview {
  project: { id: string; name: string; path: string };
  route: { id: string; name: string; steps: string[]; usesCodex: boolean; agentStepsWithoutApproval: number; agentStepsWithApproval: number };
  /** `fixedAgent`: this card brings its own agent for the steps that only follow their column. */
  /** `unreleased`: the team fixed it, but this device may not start it yet. The queue stops at this card. */
  /** `ownFolder`: this card works in its own folder although a step does not ask for one. */
  candidates: Array<{ id: string; title: string; fixedAgent?: string; unreleased?: true; ownFolder?: true }>;
  gitDependencyWarning: string | null;
  codexMode: ProjectCodexWorkflowAccess['mode'];
  integrationMode: IntegrationPolicy['mode'];
  continueBlocked: boolean;
  autoResumeIdle: boolean;
  autoResumeAfterRestart: boolean;
  autoTest: boolean;
  autoQa: boolean;
  autoIntegrateUnreviewed: boolean;
  autoApproveRouteSteps: boolean;
  queueState: ProjectQueue['state'];
  pauseReason: string | null;
  durationHours: 0 | 1 | 4 | 8;
  endAt: string | null;
  canRequestStopAtDeadline?: true;
  requestStopAtDeadline?: true;
  token: string;
}

export function queueStartReview(snapshot: ProjectSnapshot, templateId: string, candidates: Card[],
  codex: ProjectCodexWorkflowAccess, integration: IntegrationPolicy, durationHours: 0 | 1 | 4 | 8, token = '', endAt: string | null = null): QueueStartReview {
  const route = snapshot.workflows.find((item) => item.id === templateId);
  if (!route) throw new Error('Die gewählte Route existiert nicht mehr. Wähle eine aktuelle Vorlage.');
  const follows = route.steps.some(step => stepFollowsColumn(step, snapshot.columns.find(item => item.id === step.columnId)));
  const fixedAgent = (cardId: string) => cardAgent(follows ? snapshot.cardAgents?.[cardId] : null, undefined, snapshot.agents);
  const approved = route.steps.map((step, index) => step.requireApproval || (index ? [route.steps[index - 1]!] : candidates)
    .some(({ columnId }) => wantsApproval(snapshot.phaseRules, snapshot.columns, columnId, step.columnId)));
  return {
    project: { id: snapshot.project.id, name: snapshot.project.name, path: snapshot.project.path },
    route: { id: route.id, name: route.name, usesCodex: route.steps.some((step) => snapshot.agents.find((item) => item.id === step.agentId)?.kind === 'codex')
        || snapshot.cards.some(card => !card.archivedAt && fixedAgent(card.id)?.agent?.kind === 'codex'),
      agentStepsWithoutApproval: route.steps.filter((step, index) => step.agentId && !approved[index]).length,
      agentStepsWithApproval: route.steps.filter((step, index) => step.agentId && approved[index]).length,
      steps: route.steps.map((step, index) => {
        const column = snapshot.columns.find((item) => item.id === step.columnId)?.name ?? 'Entfernte Spalte';
        const preset = step.agentId ? snapshot.agents.find((item) => item.id === step.agentId) : null;
        const agent = step.agentId ? preset?.name ?? 'Entfernter Agent' : 'manuell';
        const model = step.model ?? preset?.model;
        return `${column} · ${agent}${model ? ` · ${model}` : ''}${step.effort ? ` · ${step.effort}` : ''}${approved[index] ? ' · Freigabe' : ''}${step.qualityReview ? ' · unabhängiger Review' : ''}`;
      }) },
    candidates: candidates.map(({ id, title }) => {
      const fixed = fixedAgent(id);
      const unreleased = fixed?.problem === 'unreleased';
      return { id, title, ...(fixed && { fixedAgent: [fixed.agent?.name ?? (unreleased && fixed.kind && fixed.kind !== 'custom' ? agentPrograms[fixed.kind].name : 'Entfernter Agent'), fixed.model, fixed.effort].filter(Boolean).join(' · ') }),
        ...(unreleased && { unreleased: true as const }),
        ...(route.steps.some(step => !step.useWorktree && stepUsesOwnFolder(step, false, snapshot.cardWorkspaces?.[id]?.folder)) && { ownFolder: true as const }) };
    }),
    gitDependencyWarning: null,
    codexMode: codex.mode, integrationMode: integration.mode,
    continueBlocked: snapshot.queue.continueBlocked === true,
    autoResumeIdle: snapshot.queue.autoResumeIdle === true,
    autoResumeAfterRestart: snapshot.queue.autoResumeAfterRestart === true,
    autoTest: snapshot.queue.autoTest === true,
    autoQa: snapshot.queue.autoQa === true,
    autoIntegrateUnreviewed: snapshot.queue.autoIntegrateUnreviewed === true,
    autoApproveRouteSteps: snapshot.queue.autoApproveRouteSteps === true,
    queueState: snapshot.queue.state,
    pauseReason: snapshot.queue.pauseReason,
    ...(!snapshot.team && snapshot.queue.state !== 'running' && !snapshot.queue.activeWorkflowId &&
      (durationHours || endAt) && route.steps.some(step => step.agentId) && { canRequestStopAtDeadline: true as const }),
    durationHours,
    endAt,
    token,
  };
}
