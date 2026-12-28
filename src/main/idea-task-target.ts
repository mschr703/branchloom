import type { PlanningInventory } from '../shared/project-planning';
import { appendedTaskDescription, validTaskTarget, type StarterCards, type StarterCardsCall, type TaskTarget } from '../shared/starter-pack';
import { DESCRIPTION_MAX } from '../shared/team-card-description';
import { ARCHIVE_CHANGED } from '../shared/team-card-archive';
import { requireManualColumn } from './manual-card-column';
import { projectPauseRequested } from './project-pause';
import { planningDigest, projectPlanningData, PLANNING_CHANGED } from './project-planning-store';
import type { StarterPackParts } from './starter-pack';
import type { StudioStore } from './store';
import { withheldCardDescription } from './team-card-brief';
import { assertCardPlanningIdle } from './team-workspace';

const ideas = { action: 'read', source: 'ideas', whole: true } as const;
const board = { action: 'read', whole: true, sorting: true } as const;
function available(sources: PlanningInventory, tasks: PlanningInventory, digest: string) {
  if (!sources.canPlan || !sources.canApply || !tasks.canPlan || !tasks.canApply || sources.digest !== digest)
    throw Error(PLANNING_CHANGED);
  const columns = new Set(sources.ideaColumns?.map(column => column.id));
  return tasks.cards.filter(card => columns.has(card.columnId));
}

/** The planning inventory already excludes locked, finished, archived and reference cards.
 * Only the selected card needs a full description, never an excerpt from the planner. */
export async function taskTargets({ store, remote }: StarterPackParts,
  { projectId, team, cardId, digest }: Extract<StarterCardsCall, { action: 'targets' }>): Promise<StarterCards> {
  if (!planningDigest(digest) || projectPauseRequested(store, projectId)) throw Error(PLANNING_CHANGED);
  const read = (input: typeof ideas | typeof board) => team ? remote.projectPlanning!({ projectId, ...team }, input)
    : projectPlanningData(store, projectId, input);
  const sources = await read(ideas);
  if (team && !sources.taskAppend) return { cards: [], unsupported: true };
  const tasks = await read(board);
  const cards = available(sources, tasks, digest);
  if (cardId === undefined) return { cards: [], targets: cards.map(({ id, title, column }) => ({ id, title, column })) };
  const entry = cards.find(card => card.id === cardId);
  if (!entry) throw Error(PLANNING_CHANGED);
  let description: string | null, revision: number;
  if (team) {
    const current = await remote.cardDescription!({ projectId, ...team, cardId });
    if (!current.mayAccept || current.locked) throw Error(PLANNING_CHANGED);
    description = current.current;
    revision = current.revision;
  } else {
    assertCardPlanningIdle(store.db, cardId);
    description = store.card(cardId).description;
    revision = store.db.prepare('SELECT content_revision FROM cards WHERE id=? AND project_id=?').pluck().get(cardId, projectId) as number;
  }
  if (description === null || withheldCardDescription(description) || description.length > DESCRIPTION_MAX)
    return { cards: [], protected: true };
  return { cards: [], preview: { title: entry.title, description, target: {
    id: cardId, columnId: entry.columnId, revision, board: tasks.digest, source: digest,
  } } };
}

/** Called inside the same immediate transaction as the local or team write.
 * Never move the target, replace an existing passage or approve a shared draft. */
export function taskAddition(store: StudioStore, projectId: string, target: TaskTarget, text: string, credential?: string) {
  if (!validTaskTarget(target) || !text.trim() || withheldCardDescription(text)) throw Error(ARCHIVE_CHANGED);
  const tasks = projectPlanningData(store, projectId, board, credential);
  const sources = projectPlanningData(store, projectId, ideas, credential);
  if (tasks.digest !== target.board || !available(sources, tasks, target.source)
    .some(card => card.id === target.id && card.columnId === target.columnId)) throw Error(ARCHIVE_CHANGED);
  requireManualColumn(store, projectId, target.columnId);
  assertCardPlanningIdle(store.db, target.id);
  const { description } = store.card(target.id);
  const version = store.db.prepare('SELECT content_revision FROM cards WHERE id=? AND project_id=?').pluck().get(target.id, projectId);
  const after = appendedTaskDescription(description, text);
  if (version !== target.revision || after.length > DESCRIPTION_MAX || withheldCardDescription(after)
    || description.includes(text.trim())) throw Error(ARCHIVE_CHANGED);
  return after;
}
