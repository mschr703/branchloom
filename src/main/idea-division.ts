import { ideaPassages, joinPassages, type IdeaPassage } from '../shared/idea-split';
import { ideaText } from '../shared/ideas';
import { validPlanningDivision, type PlanningCard, type PlanningDivision } from '../shared/project-planning';
import { TEAM_ORDER_INVALID } from '../shared/team-run-order';
import { ideaList } from './idea-columns';
import { splitIdea } from './idea-split';
import type { StudioStore } from './store';

/** The sentences of a note, without the lines about its Trello list. A shortened or single sentence cannot be divided. */
export function divisiblePassages(entry: PlanningCard): IdeaPassage[] | undefined {
  if (!entry.description || entry.descriptionTruncated) return;
  const passages = ideaPassages(ideaText({ body: entry.description, trelloList: ideaList(entry) ? entry.column : undefined }));
  return passages.length > 1 ? passages : undefined;
}

/** Keeps the original and the rule as notes and returns the new note for the task. The caller holds the transaction. */
export function divideIdea(store: StudioStore, projectId: string, entry: PlanningCard, updatedAt: string, division: PlanningDivision): string {
  const { passages } = entry;
  if (!passages || !validPlanningDivision(division, passages.length)) throw Error(TEAM_ORDER_INVALID);
  const task = new Set(division.task);
  return splitIdea(store, { projectId, ideaId: entry.id, expectedUpdatedAt: updatedAt, confirmed: true,
    task: { title: division.title, body: joinPassages(passages, index => task.has(index)) },
    rule: { title: division.ruleTitle, body: joinPassages(passages, index => !task.has(index)) } }).taskId;
}
