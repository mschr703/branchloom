import type { TeamCardBrief, TeamCardBriefRequest } from '../shared/team-card-brief';
import { checkedCardTask, type TeamCardTask } from '../shared/team-card-task';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { StudioStore } from './store';
import { resolveCardRunBase } from './team-card-base';
import { teamCardTask } from './team-card-task';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { requireTeamProjectCapability, type TeamCapability } from './team-workspace';

/** The one place that decides who may read an approved description: here, in its comparison and in manager answers built from it. */
export const READ_DESCRIPTION = 'start_agent' satisfies TeamCapability;

export function checkedBriefRequest(input: unknown): TeamCardBriefRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid request body');
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, withTask } = input as Partial<TeamCardBriefRequest>;
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId) ||
      !validManagerId(cardId) || typeof expectedRevision !== 'number' ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('Invalid request body');
  // Forward just the scope and version, even if a renderer passed a complete local card.
  return { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, ...(withTask === true && { withTask }) };
}

/** A protected text is withheld as a whole, from people and from the shared manager alike. */
export function withheldCardDescription(description: string): boolean {
  return description.length > 100_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(description) || suspiciousTeamPlanText(description);
}

const checkedTitle = (title: unknown): string => {
  if (typeof title !== 'string' || !title.trim() || title.length > 200) throw Error('Invalid team card brief.');
  return title;
};
/** The rest of the task follows the description: one protected text withholds all of it. */
const openCardTask = (task: TeamCardTask & { title: string }) =>
  [task.title, task.area, ...task.labels, task.nextStep, ...task.criteria, ...task.reasons, task.design].some(withheldCardDescription) ? null : task;

export function checkedCardBrief(input: TeamCardBriefRequest, result: unknown): TeamCardBrief {
  const value = result as Partial<TeamCardBrief> | null;
  if (!value || value.workspaceId !== input.workspaceId || value.projectId !== input.projectId ||
      value.memberId !== input.expectedMemberId || value.cardId !== input.cardId ||
      value.revision !== input.expectedRevision ||
      (value.description !== null && typeof value.description !== 'string')) throw Error('Invalid team card brief.');
  const { workspaceId, projectId, expectedMemberId: memberId, cardId, expectedRevision: revision } = input;
  const { description } = value;
  const withheld = description === null || withheldCardDescription(description);
  const base = input.withTask && typeof value.base === 'string' && /^[0-9a-f]{40,64}$/i.test(value.base) ? value.base : undefined;
  return { workspaceId, projectId, memberId, cardId, revision, description: withheld ? null : description, ...(base && { base }),
    ...(input.withTask && value.task !== undefined && { task: value.task && openCardTask({ title: checkedTitle(value.task.title), ...checkedCardTask(value.task) }) }) };
}

export function readTeamCardBrief(store: StudioStore, credential: string, input: TeamCardBriefRequest, hosted = false): TeamCardBrief {
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision } = input;
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, READ_DESCRIPTION);
    if (actor.workspaceId !== workspaceId || actor.id !== expectedMemberId) {
      throw Error('Team member is not permitted for this project action.');
    }
    const card = store.db.prepare('SELECT description, content_revision AS revision FROM cards ' +
      'WHERE project_id = ? AND id = ? AND archived_at IS NULL AND content_revision = ?')
      .get(projectId, cardId, expectedRevision);
    if (!card) throw Error('Card changed. Reload before applying this team action.');
    return checkedCardBrief(input, { workspaceId, projectId, memberId: actor.id, cardId, ...card,
      ...(input.withTask && { task: { title: store.card(cardId).title, ...teamCardTask(store, cardId, hosted) }, base: resolveCardRunBase(store, projectId, cardId, hosted).commit }) });
  })();
}
