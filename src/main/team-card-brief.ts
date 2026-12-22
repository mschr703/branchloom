import type { TeamCardBrief, TeamCardBriefRequest } from '../shared/team-card-brief';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { StudioStore } from './store';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { requireTeamProjectCapability, type TeamCapability } from './team-workspace';

/** The one place that decides who may read an approved description: here, in its comparison and in manager answers built from it. */
export const READ_DESCRIPTION = 'start_agent' satisfies TeamCapability;

export function checkedBriefRequest(input: unknown): TeamCardBriefRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid request body');
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision } = input as Partial<TeamCardBriefRequest>;
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId) ||
      !validManagerId(cardId) || typeof expectedRevision !== 'number' ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('Invalid request body');
  // Forward just the scope and version, even if a renderer passed a complete local card.
  return { workspaceId, projectId, expectedMemberId, cardId, expectedRevision };
}

/** A protected text is withheld as a whole, from people and from the shared manager alike. */
export function withheldCardDescription(description: string): boolean {
  return description.length > 100_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(description) || suspiciousTeamPlanText(description);
}

export function checkedCardBrief(input: TeamCardBriefRequest, result: unknown): TeamCardBrief {
  const value = result as Partial<TeamCardBrief> | null;
  if (!value || value.workspaceId !== input.workspaceId || value.projectId !== input.projectId ||
      value.memberId !== input.expectedMemberId || value.cardId !== input.cardId ||
      value.revision !== input.expectedRevision ||
      (value.description !== null && typeof value.description !== 'string')) throw Error('Invalid team card brief.');
  const { workspaceId, projectId, expectedMemberId: memberId, cardId, expectedRevision: revision } = input;
  const { description } = value;
  const withheld = description === null || withheldCardDescription(description);
  return { workspaceId, projectId, memberId, cardId, revision, description: withheld ? null : description };
}

export function readTeamCardBrief(store: StudioStore, credential: string, input: TeamCardBriefRequest): TeamCardBrief {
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
    return checkedCardBrief(input, { workspaceId, projectId, memberId: actor.id, cardId, ...card });
  })();
}
