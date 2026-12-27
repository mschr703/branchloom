import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { ListChecks } from 'lucide-react';
import { WORKFLOW_GOAL_LIMIT, type WorkflowSuggestionScope } from '../../shared/workflow-plan';
import { useUiLanguage } from '../ui-language';
import { workflowPlanLabels } from './workflow-plan-language';

type Goal = { key: string; text: string; shortened: boolean; token: string };
const Planning = createContext<{
  start?: (goal: Goal) => void; pageKey?: string | null; pending?: Goal; consumed: () => void;
}>({ consumed: () => undefined });

const scopeKey = ({ projectId, team }: WorkflowSuggestionScope) => team
  ? JSON.stringify([team.workspaceId, projectId, team.expectedMemberId]) : projectId;

/** One local handoff. No URL, storage, IPC, or implicit permission to contact another profile. */
export function ConversationPlanProvider({ pageKey, workflows, open, children }: {
  pageKey?: string | null; workflows: boolean; open: () => boolean; children: ReactNode;
}) {
  const [pending, setPending] = useState<Goal>();
  const current = workflows && pending?.key === pageKey ? pending : undefined;
  useLayoutEffect(() => { if (pending && !current) setPending(undefined); }, [pending, current]);
  return <Planning.Provider value={{ pageKey, pending: current, consumed: () => setPending(undefined),
    start: pageKey ? goal => { if (goal.key === pageKey && open()) setPending(goal); } : undefined }}>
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
    if (!pending || pending.key !== key || !ready) return;
    consumed();
    enter(pending);
  }, [pending, key, ready]);
}

export type ConversationGoal = Pick<Goal, 'text' | 'shortened' | 'token'>;
