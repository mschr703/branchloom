import { checkedTaskPlan } from '../shared/idea-task-plan';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

/** Validate the shape, controls and each field's size first. A whole stage may
 * exceed the limit for a single description. Scan the entire normalized draft. */
export function checkedPlanningDraft(raw: unknown) {
  const draft = checkedTaskPlan(raw);
  if (suspiciousTeamPlanText(JSON.stringify(draft))) throw Error('Protected draft.');
  return draft;
}
