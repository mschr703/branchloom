import type { PlanningCard } from '../shared/project-planning';
import { planningExcerptLimit, planningTextLimit } from '../shared/project-planning';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { withoutTrelloCardLinks } from './trello-card-links';

/** The answer of a team server ends at 32 MB. Beyond this sum, every text is shortened like before. */
const wholeBytes = 24 * 1024 * 1024;

const plain = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').replace(/\r\n?/g,'\n').trim();

/** Model excerpts are separate from the original text retained on the card. */
export function planningDescription(value: string, limit = planningExcerptLimit): Pick<PlanningCard, 'description'|'descriptionTruncated'> {
  if (!value?.trim()) return {};
  const readable = withoutTrelloCardLinks(value);
  if (suspiciousTeamPlanText(readable)) return {descriptionTruncated:true};
  const text = plain(readable);
  if (text.length <= limit) return {description:text};
  const head = Math.round(limit * 11 / 16);
  const start = text.slice(0,head).replace(/[\uD800-\uDBFF]$/,'');
  const end = text.slice(head + 10 - limit).replace(/^[\uDC00-\uDFFF]/,'');
  return {description:start+'\n[…]\n'+end, descriptionTruncated:true};
}

/** The same text with its links, for parts of a note that go back into notes. */
export const linkedDescription = (value: string, shown: Pick<PlanningCard, 'description'|'descriptionTruncated'>) =>
  shown.description && !shown.descriptionTruncated ? {description:plain(value)} : shown;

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
