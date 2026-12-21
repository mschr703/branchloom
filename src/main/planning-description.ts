import type { PlanningCard } from '../shared/project-planning';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

/** Model excerpts are separate from the original text retained on the card. */
export function planningDescription(value: string): Pick<PlanningCard, 'description'|'descriptionTruncated'> {
  if (!value?.trim()) return {};
  if (suspiciousTeamPlanText(value)) return {descriptionTruncated:true};
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').replace(/\r\n?/g,'\n').trim();
  if (text.length <= 1600) return {description:text};
  const start = text.slice(0,1100).replace(/[\uD800-\uDBFF]$/,'');
  const end = text.slice(-490).replace(/^[\uDC00-\uDFFF]/,'');
  return {description:start+'\n[…]\n'+end, descriptionTruncated:true};
}
