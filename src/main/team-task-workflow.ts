import { checkedPlanRequest, type TeamWorkflowPlanRequest } from '../shared/team-workflow-plan';
import { acceptsTeamDraft, canLinkTeamCard, externalWorkflowLinks, type TeamTaskDraft, type TaskCardLink, type TeamWorkflowPlanCall } from '../shared/team-task-workflow';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import type { StarterScope } from '../shared/starter-pack';
import { PLANNING_CHANGED } from './project-planning-store';
import type { StarterPackParts } from './starter-pack';

type Receipt = { approval: string; receipt: string | null; planId: string };
type Find = (scope: StarterScope) => Receipt | undefined;
type Save = Extract<TeamWorkflowPlanRequest['operation'], { action: 'save' }>;

function confirmedLinks(save: Save, entry: Receipt, links: TaskCardLink[]) {
  const ids: unknown = JSON.parse(entry.receipt ?? 'null');
  if (!Array.isArray(ids) || ids.length < 2 || !Array.isArray(links) || !links.length || links.length > ids.length)
    throw Error(TEAM_ORDER_CHANGED);
  const clean = links.map(({ cardId, taskId, revision }) => {
    if (!uuid(cardId) || !ids.includes(cardId) || !save.plan.tasks.some(task => task.id === taskId)
        || !Number.isSafeInteger(revision) || revision < 0) throw Error(TEAM_ORDER_CHANGED);
    return { taskId, cardId, revision };
  });
  if (new Set(clean.map(item => item.taskId)).size !== clean.length ||
      new Set(clean.map(item => item.cardId)).size !== clean.length) throw Error(TEAM_ORDER_CHANGED);
  return clean;
}

/** The server receives a normal template save. Only the device which holds the unseen
 * card receipt remembers its exact task, card and revision pairs until acknowledgement. */
export class TeamTaskDrafts {
  constructor(private readonly parts: StarterPackParts, private readonly find: Find,
    private readonly requireAccess: (scope: StarterScope) => Promise<void>) {
    parts.store.db.exec(`CREATE TABLE IF NOT EXISTS task_plan_team_drafts (
      approval TEXT PRIMARY KEY REFERENCES task_plan_unseen(approval) ON DELETE CASCADE,
      links_json TEXT NOT NULL, template_id TEXT, revision INTEGER)`);
  }

  read(approval: string): TeamTaskDraft | undefined {
    const row = this.parts.store.db.prepare('SELECT * FROM task_plan_team_drafts WHERE approval=?').get(approval) as
      { links_json: string; template_id: string | null; revision: number } | undefined;
    if (!row) return;
    return { links: JSON.parse(row.links_json), ...(row.template_id &&
      { source: { id: row.template_id, revision: row.revision } }) };
  }

  async send(input: TeamWorkflowPlanCall) {
    const { remote, store } = this.parts;
    if (!remote.teamWorkflowPlans) throw Error(PLANNING_CHANGED);
    if (input.fromTaskPlan === undefined) return remote.teamWorkflowPlans(input);
    const command = checkedPlanRequest(input);
    const { projectId, workspaceId, expectedMemberId, operation } = command;
    const scope = { projectId, team: { workspaceId, expectedMemberId } };
    const entry = this.find(scope);
    if (operation.action !== 'save' || operation.previous || !entry?.receipt ||
        operation.mutationId !== entry.planId) throw Error(TEAM_ORDER_CHANGED);
    const links = confirmedLinks(operation, entry, input.fromTaskPlan);
    await this.requireAccess(scope);
    const board = await remote.board({ projectId, workspaceId, expectedMemberId });
    if (this.find(scope)?.approval !== entry.approval || !acceptsTeamDraft(board))
      throw Error(TEAM_ORDER_CHANGED);
    const prior = this.read(entry.approval);
    // A prior attempt may have failed before it ever reached the team. Only the
    // same task/card pairs may be confirmed again, always on the current board.
    if (prior?.source || prior && (prior.links.length !== links.length || prior.links.some(old =>
      !links.some(item => item.taskId === old.taskId && item.cardId === old.cardId)))) throw Error(TEAM_ORDER_CHANGED);
    if (externalWorkflowLinks(board, links.map(item => item.cardId)).some(link => !link.safe)) throw Error(TEAM_ORDER_CHANGED);
    if (links.some(item => !board.cards.some(card =>
      item.cardId === card.id && item.revision === card.revision && canLinkTeamCard(card)))) throw Error(TEAM_ORDER_CHANGED);

    // Keep no title, prompt, instruction, agent or other private text. An ambiguous
    // response leaves the links in place for an explicit lookup or exact retry.
    if (!prior) store.db.prepare('INSERT INTO task_plan_team_drafts(approval,links_json) VALUES (?,?)')
      .run(entry.approval, JSON.stringify(links));
    const reply = await remote.teamWorkflowPlans(command).catch(error => {
      if (!prior && [TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED].some(code => String(error).includes(code)))
        store.db.prepare('DELETE FROM task_plan_team_drafts WHERE approval=? AND template_id IS NULL').run(entry.approval);
      throw error;
    });
    const detail = reply.selected;
    if (reply.receipt?.mutationId !== entry.planId || !detail || detail.active || detail.revision !== 1 ||
        JSON.stringify(detail.plan) !== JSON.stringify(operation.plan) || this.find(scope)?.approval !== entry.approval)
      throw Error(TEAM_ORDER_CHANGED);
    // Only a first save proves the newly confirmed revisions. A replay returns
    // the original receipt, so leave its original bindings for explicit review.
    const basis = reply.receipt.repeated && prior ? prior.links : links;
    if (!store.db.prepare(`UPDATE task_plan_team_drafts SET template_id=?,revision=?,links_json=?
        WHERE approval=? AND template_id IS NULL`)
      .run(detail.id, detail.revision, JSON.stringify(basis), entry.approval).changes) throw Error(TEAM_ORDER_CHANGED);
    return reply;
  }
}
