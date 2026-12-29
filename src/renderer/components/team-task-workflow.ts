import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { acceptsTeamDraft, canLinkTeamCard, externalWorkflowLinks, type TaskCardLink } from '../../shared/team-task-workflow';
import { PLAN_LIMITS, validateWorkflowPlan } from '../../shared/workflow-plan';
import type { TaskCardSelection } from './ConversationPlan';
import { compactCardTitle } from './WorkflowCardLink';

type Binding = CollaborativeTeamBoard['cards'][number];

/** Carry only current titles and ordering. The team must explicitly choose any role
 * and confirm the assignments. Never prefill a hidden description or a device profile. */
export function taskTemplate(board: CollaborativeTeamBoard, selection: TaskCardSelection) {
  const { cardIds, teamDraft } = selection;
  if (!acceptsTeamDraft(board) || cardIds.length < 2 || cardIds.length > PLAN_LIMITS.tasks ||
      new Set(cardIds).size !== cardIds.length) return;
  if (externalWorkflowLinks(board, cardIds).some(link => !link.safe)) return;
  const manual = board.columns.filter(col => col.startsAgent === false);
  const links = new Map<string, Binding>();
  const keys = new Map(cardIds.map(id => [id, teamDraft?.links.find(link => link.cardId === id)?.taskId ?? crypto.randomUUID()]));
  const tasks = [];
  for (const id of cardIds) {
    const card = board.cards.find(item => item.id === id);
    if (!card || !canLinkTeamCard(card)) return;
    const taskId = keys.get(id)!;
    const after: string[] = [];
    for (const edge of card.runGate?.dependencies ?? []) {
      const parent = keys.get(edge.prerequisiteCardId);
      if (edge.source !== 'manual') return;
      if (!parent) continue; // An external prerequisite stays on its original board card.
      after.push(parent);
    }
    const column = manual.find(col => col.id === card.columnId) ?? manual[0]!;
    tasks.push({ id: taskId, title: compactCardTitle(card.title, PLAN_LIMITS.title), description: '', after,
      steps: [{ columnId: column.id, role: null, requireApproval: true, instruction: '' }] });
    links.set(taskId, card);
  }
  try {
    const plan = validateWorkflowPlan({ name: compactCardTitle(board.projectName?.trim() || tasks[0]!.title, PLAN_LIMITS.name), tasks });
    return { plan, links };
  } catch { return; }
}

/** A missing assignment must never silently become “create a new card”. */
export function confirmedBindings(board: CollaborativeTeamBoard, selection: TaskCardSelection,
  tasks: { id: string }[], rows: TaskCardLink[]) {
  if (!acceptsTeamDraft(board) || !rows.length) return;
  if (externalWorkflowLinks(board, rows.map(row => row.cardId)).some(link => !link.safe)) return;
  const links = new Map<string, Binding>();
  for (const { taskId, cardId, revision } of rows) {
    const current = board.cards.find(card => card.id === cardId);
    if (!current || !canLinkTeamCard(current) || !selection.cardIds.includes(cardId) ||
        !tasks.some(task => task.id === taskId) || links.has(taskId)) return;
    links.set(taskId, { ...current, revision });
  }
  return links;
}
