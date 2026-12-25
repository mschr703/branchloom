import type { TeamCardTask } from '../shared/team-card-task';
import type { AskedPoint } from './run-proof';

/** How the manager of a team chat ends the description of a new card, see team-chat-prompt.ts, in the languages of the app. */
const heading = /^[\s#*_-]*(?:fertig,? wenn|done when|(?:c[’']est )?(?:terminé|fini|prêt) (?:quand|lorsque|si)|完成(?:条件|标准|标志|的?条件)?|готово,? (?:когда|если))[\s*_]*[:：][\s*_]*$/i;
const mark = /^\s*(?:[-*•–]|\d{1,2}[.)、])\s*/;
const MAX_POINTS = 10, MAX_POINT = 300;

/** The points below that line, or none. */
export function writtenPoints(description: string): string[] {
  const lines = description.replace(/\r\n?/g, '\n').split('\n'), at = lines.map(line => heading.test(line)).lastIndexOf(true);
  if (at < 0) return [];
  const rest = lines.slice(at + 1), first = rest.findIndex(line => line.trim());
  if (first < 0) return [];
  const block = rest.slice(first), end = block.findIndex(line => !line.trim());
  return (end < 0 ? block : block.slice(0, end)).map(line => line.replace(mark, '').trim()).filter(line => line && line.length <= MAX_POINT).slice(0, MAX_POINTS);
}

/** What a team card says about when it is done: its criteria, or else what its description ends with. */
export function memberPoints({ description, task }: { description: string; task?: TeamCardTask }): AskedPoint[] {
  return task?.criteria.length ? task.criteria.map((text, index) => ({ criterionId: String(index + 1), text })) : writtenPoints(description).map(text => ({ criterionId: null, text }));
}
