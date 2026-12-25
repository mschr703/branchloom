import type { PlanningCard } from '../shared/project-planning';
import { planningExcerptLimit, planningTextLimit } from '../shared/project-planning';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

/** The answer of a team server ends at 32 MB. Beyond this sum, every text is shortened like before. */
const wholeBytes = 24 * 1024 * 1024;

/** Model excerpts are separate from the original text retained on the card. */
export function planningDescription(value: string, limit = planningExcerptLimit): Pick<PlanningCard, 'description'|'descriptionTruncated'> {
  if (!value?.trim()) return {};
  if (suspiciousTeamPlanText(value)) return {descriptionTruncated:true};
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').replace(/\r\n?/g,'\n').trim();
  if (text.length <= limit) return {description:text};
  const head = Math.round(limit * 11 / 16);
  const start = text.slice(0,head).replace(/[\uD800-\uDBFF]$/,'');
  const end = text.slice(head + 10 - limit).replace(/^[\uDC00-\uDFFF]/,'');
  return {description:start+'\n[…]\n'+end, descriptionTruncated:true};
}

/** Both forms that a board can have shown to an agent. An older app still asks for the excerpt. */
export const shownDescriptions = (value: string) =>
  [planningTextLimit, planningExcerptLimit].map(limit => planningDescription(value, limit).description ?? '');

/** `bytes` holds the UTF-8 length of the stored text of each card, so that nobody has to read it for an estimate. */
export function planningTexts(bytes: Map<string, number>) {
  let sum = 0;
  for (const size of bytes.values()) sum += size;
  const textLimit = sum <= wholeBytes ? planningTextLimit : planningExcerptLimit;
  // No script needs more than three bytes for one UTF-16 unit.
  return { textLimit, sizeOf: (id: string) => Math.min(bytes.get(id) ?? 0, 3 * textLimit) };
}
