import { useRef, useState } from 'react';
import { PLAN_LIMITS, workflowPlanLevels, type WorkflowPlan, type WorkflowPlanTask } from '../../shared/workflow-plan';

/** Only the displayed plan travels into this new draft. Applied cards, runtime
 * fields, profile choices and approval receipts are deliberately not inputs. */
export function copyWorkflowDraft(source: WorkflowPlan, prefix: string, scope: 'local' | 'team', applied: boolean): WorkflowPlan {
  workflowPlanLevels(source.tasks);
  const keys = new Map(source.tasks.map(item => [item.id, crypto.randomUUID()]));
  const name = (prefix + ' · ' + source.name).slice(0, PLAN_LIMITS.name).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  return { name, tasks: source.tasks.map(item => ({
    id: keys.get(item.id)!, title: item.title, description: applied ? '' : item.description,
    after: item.after.map(id => keys.get(id)!),
    steps: item.steps.map(step => {
      const assign = !!(step.role || step.agentId || step.unassigned);
      return { columnId: step.columnId, role: step.role, instruction: step.instruction,
        requireApproval: assign || step.requireApproval,
        ...(assign && scope === 'local' ? { unassigned: true as const } : {}) };
    }),
  })) };
}

export function changeDraftLink(plan: WorkflowPlan, from: string, to: string, insert?: WorkflowPlanTask) {
  const target = plan.tasks.find(item => item.id === to);
  if (!target?.after.includes(from) || (insert && plan.tasks.length >= PLAN_LIMITS.tasks)) return;
  const replacement = { ...target, after: target.after.flatMap(id => id !== from ? [id] : insert ? [insert.id] : []) };
  return { ...plan, tasks: plan.tasks.flatMap(item => item !== target ? [item]
    : insert ? [{ ...insert, after: [from] }, replacement] : [replacement]) };
}

type Frame = { plan: WorkflowPlan; selection: string };
const limit = 60;

/** Text in one field forms one edit until blur, a pause, or a structural operation.
 * Retain references to unchanged tasks rather than copying all instructions per edit. */
export function useWorkflowDraft(initial: WorkflowPlan) {
  const [present, setPresent] = useState<Frame>(() => ({ plan: initial, selection: initial.tasks[0]!.id }));
  const before = useRef<Frame[]>([]), after = useRef<Frame[]>([]);
  const typing = useRef<{ key: string; at: number } | null>(null);
  const endTyping = () => { typing.current = null; };

  function update(plan: WorkflowPlan, selection = present.selection, field?: string) {
    const at = Date.now();
    if (!field || typing.current?.key !== field || at - typing.current.at > 1500) {
      before.current = [...before.current.slice(1 - limit), present];
    }
    typing.current = field ? { key: field, at } : null;
    after.current = [];
    setPresent({ plan, selection });
  }
  function select(selection: string) {
    endTyping();
    setPresent({ ...present, selection });
  }
  function restore(redo: boolean) {
    endTyping();
    const source = redo ? after : before, target = redo ? before : after;
    const frame = source.current.pop();
    if (!frame) return;
    target.current.push(present);
    setPresent(frame);
  }
  return { ...present, update, select, restore, endTyping, canUndo: !!before.current.length, canRedo: !!after.current.length };
}
