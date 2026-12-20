import type Database from 'better-sqlite3';
import { checkedSharedPlan, type PlanDetail, type PlanScope } from '../shared/team-workflow-plan';
import { TEAM_ORDER_CHANGED } from '../shared/team-run-order';
import { stepProgress } from './team-workflow-progress';

export function teamPlanDetail(db: Database.Database, scope: PlanScope, id: string): PlanDetail {
  const row = db.prepare(`SELECT revision, plan_json, cards_json FROM team_workflow_plans
    WHERE workspace_id = ? AND project_id = ? AND id = ?`).get(scope.workspaceId, scope.projectId, id) as {
      revision: number; plan_json: string; cards_json: string | null;
    } | undefined;
  if (!row) throw Error(TEAM_ORDER_CHANGED);
  const plan = checkedSharedPlan(JSON.parse(row.plan_json));
  const detail: PlanDetail = { id, revision: row.revision, plan, name: plan.name, size: plan.tasks.length, active: row.cards_json !== null,
    cards: row.cards_json ? JSON.parse(row.cards_json) : [] };
  detail.cards.forEach((card, index) => { card.progress = stepProgress(db, detail, index); });
  return detail;
}
