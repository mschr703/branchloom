import type { AgentPreset, ProjectSnapshot, Workflow } from '../../shared/types';
import { agentProgramMessage, disabledCardAgentMessage, legacyProgramFailure } from '../../shared/agent-program-message';
import { stepFollowsColumn } from '../../shared/card-agent-choice';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { useAgentAvailability } from './AgentAvailability';
import { workflowLabels } from './workflow-language';

interface Advice {
  message: string;
  check: boolean;
  profileId?: string;
}

/** Never infer an editable profile from the step alone. A card may have
 * replaced it. Old paths and non-unique diagnostics can only open the list. */
function profilesFor(flow: Workflow, snapshot: ProjectSnapshot): AgentPreset[] | undefined {
  if (flow.projectId !== snapshot.project.id || flow.plan || flow.waitingForExit || flow.limitWait ||
    flow.queueHold || flow.queueReturned || flow.queueSkip || (flow.state !== 'draft' && flow.state !== 'paused')) return;
  const step = flow.steps[flow.currentStep];
  if (!step?.agentId) return;
  const reason = flow.startError?.message;
  if (flow.state === 'paused' && !reason) return;
  if (legacyProgramFailure(reason)) return [];
  const all = snapshot.agents.filter(agent => !agent.removed);
  const follows = stepFollowsColumn(step, snapshot.columns.find(column => column.id === step.columnId));
  const ids = follows && flow.cardIds.length
    ? new Set(flow.cardIds.map(id => snapshot.cardAgents?.[id]?.agentId ?? step.agentId))
    : new Set([step.agentId]);
  if (flow.state === 'draft') return all.filter(agent => ids.has(agent.id));
  const fixed = snapshot.agents.filter(agent => reason === disabledCardAgentMessage(agent.name));
  if (fixed.length) {
    // The disabled card choice can have gone away, even if the step now uses that same profile.
    const pending = flow.stepCards?.filter(row => row.state === 'pending').map(row => row.cardId) ?? flow.cardIds;
    return follows && fixed.length === 1 && !fixed[0]!.removed &&
      pending.some(id => snapshot.cardAgents?.[id]?.agentId === fixed[0]!.id) ? fixed : [];
  }
  const matches = all.filter(agent => reason === agentProgramMessage(agent.name, true)
    || reason === agentProgramMessage(agent.name, false));
  if (matches.length) return matches.length === 1 && ids.has(matches[0]!.id) ? matches : [];
}

/** Recheck paths on returning to the workflow, without requesting CLI execution.
 * The launch itself still checks the current card and the executable again. */
export function useWorkflowProfiles(snapshot: ProjectSnapshot, workflows: Workflow[], editing: boolean, language: LanguagePreference) {
  const candidates = new Map<string, AgentPreset[]>();
  const needed = new Set<string>();
  if (!snapshot.team) for (const flow of workflows) {
    const profiles = profilesFor(flow, snapshot);
    if (!profiles) continue;
    candidates.set(flow.id, profiles);
    for (const profile of profiles) needed.add(profile.id);
  }
  const programs = useAgentAvailability(snapshot.team ? [] :
    editing ? snapshot.agents : snapshot.agents.filter(agent => needed.has(agent.id)), snapshot.project.id);

  function advice(flow: Workflow): Advice | undefined {
    const profiles = candidates.get(flow.id);
    if (!profiles) return;
    if (!profiles.length && flow.state === 'paused') return {
      message: legacyProgramFailure(flow.startError?.message)
        ? workflowLabels(language)('missingProgram') : shownFailure(language, flow.startError!.message),
      check: true,
    };
    for (const agent of profiles) {
      const status = programs.status(agent);
      if (!agent.enabled && flow.startError?.message === disabledCardAgentMessage(agent.name))
        return { message: shownFailure(language, flow.startError.message), check: true, profileId: agent.id };
      if (!agent.enabled || status === 'missing') return {
        message: shownFailure(language, agentProgramMessage(agent.name, agent.enabled)), check: true, profileId: agent.id,
      };
      if (flow.state === 'paused') return status === 'found'
        ? { message: workflowLabels(language)('programFoundAgain', agent.name), check: false }
        : { message: shownFailure(language, flow.startError!.message), check: true, profileId: agent.id };
    }
  }
  return { programs, advice };
}
