import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { ListChecks } from 'lucide-react';
import { WORKFLOW_GOAL_LIMIT, type WorkflowSuggestionScope } from '../../shared/workflow-plan';
import type { TeamTaskDraft } from '../../shared/team-task-workflow';
import { useUiLanguage } from '../ui-language';
import { workflowPlanLabels } from './workflow-plan-language';

type Goal = { key: string; text: string; shortened: boolean; token: string };
export type TaskCardSelection = { planId: string; cardIds: string[]; teamDraft?: TeamTaskDraft };
type CardSelection = TaskCardSelection & { key: string };
type Handoff = Goal | CardSelection;
const Planning = createContext<{
  start?: (goal: Handoff) => boolean; pageKey?: string | null; pending?: Handoff; consumed: () => void;
}>({ consumed: () => undefined });

const scopeKey = ({ projectId, team }: WorkflowSuggestionScope) => team
  ? JSON.stringify([team.workspaceId, projectId, team.expectedMemberId]) : projectId;

/** One local handoff. No URL, storage, IPC, or implicit permission to contact another profile. */
export function ConversationPlanProvider({ pageKey, workflows, open, children }: {
  pageKey?: string | null; workflows: boolean; open: () => boolean; children: ReactNode;
}) {
  const [pending, setPending] = useState<Handoff>();
  const current = workflows && pending?.key === pageKey ? pending : undefined;
  useLayoutEffect(() => { if (pending && !current) setPending(undefined); }, [pending, current]);
  return <Planning.Provider value={{ pageKey, pending: current, consumed: () => setPending(undefined),
    start: pageKey ? goal => {
      if (goal.key !== pageKey || !open()) return false;
      setPending(goal);
      return true;
    } : undefined }}>
    {children}
  </Planning.Provider>;
}

export function ConversationPlanButton({ scope, goal, disabled, templateLabel }: {
  scope: WorkflowSuggestionScope; goal: string; disabled?: boolean; templateLabel?: string;
}) {
  const { start, pageKey } = useContext(Planning);
  const t = workflowPlanLabels(useUiLanguage());
  if (!start || pageKey !== scopeKey(scope) || !goal.trim() || typeof window === 'undefined' ||
    typeof window.studio?.suggestWorkflowPlan !== 'function') return null;
  return <button type="button" className={templateLabel ? 'text-button' : 'secondary-button small'} disabled={disabled}
    onClick={() => start({ key: scopeKey(scope), token: crypto.randomUUID(),
      text: goal.trim().slice(0, WORKFLOW_GOAL_LIMIT).replace(/[\ud800-\udbff]$/, ''),
      shortened: goal.trim().length > WORKFLOW_GOAL_LIMIT })}>
    <ListChecks size={16} aria-hidden />{templateLabel ?? t('planConversation')}
  </button>;
}

export function useConversationPlan(scope: WorkflowSuggestionScope, enter: (goal: Goal) => void, ready: boolean) {
  const { pending, consumed } = useContext(Planning);
  const key = scopeKey(scope);
  useLayoutEffect(() => {
    if (!pending || 'cardIds' in pending || pending.key !== key || !ready) return;
    consumed();
    enter(pending);
  }, [pending, key, ready]);
}

/** Hand off identifiers only. Local workflows and team templates have separate destinations. */
export function useTaskWorkflow(scope: WorkflowSuggestionScope) {
  const { start, pageKey } = useContext(Planning);
  const key = scopeKey(scope);
  if (!start || pageKey !== key || typeof window === 'undefined' ||
      typeof (scope.team ? window.studio?.teamWorkflowPlans : window.studio?.createWorkflow) !== 'function') return;
  return ({ planId, cardIds, teamDraft }: TaskCardSelection) => start({ key, planId, cardIds: [...cardIds],
    ...(scope.team && teamDraft && { teamDraft }) });
}

export function useWorkflowCards(scope: WorkflowSuggestionScope, enter: (selection: TaskCardSelection) => void, ready = true) {
  const key = scopeKey(scope);
  const { pending, consumed } = useContext(Planning);
  // Run after the project's normal reset. Reopening Workflows must not replay this action.
  useEffect(() => {
    if (!ready || !pending || !('cardIds' in pending) || pending.key !== key) return;
    consumed();
    enter({ planId: pending.planId, cardIds: pending.cardIds, ...(pending.teamDraft && { teamDraft: pending.teamDraft }) });
  }, [pending, key, ready]);
}

export type ConversationGoal = Pick<Goal, 'text' | 'shortened' | 'token'>;
