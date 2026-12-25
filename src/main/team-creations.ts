import { creationActions, creationAnswers, CREATIONS_AT_ONCE, isCreationId, needActions, type NeedChange, type SharedCreations, type TeamCreationsRequest } from '../shared/creations';
import { changeNeeds, projectNeeds } from './card-needs';
import { changeCreations, creationPictures, projectCreations } from './creations';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

const NOT_PERMITTED = 'Team member is not permitted for this project action.';
/** The collection uses the way of the design rules, because every member of the project can already read there. */
export const asksForCreations = (value: Record<string, unknown> | undefined): value is Record<string, unknown> => (creationActions as readonly unknown[]).includes(value?.action);

const isNeed = (request: TeamCreationsRequest): request is TeamCreationsRequest & NeedChange => (needActions as readonly string[]).includes(request.action);
/** Whoever starts agents or manages cards puts things in and hangs them on cards. Taking something away is up to the owner and to whoever put it there. */
export function teamCreations(store: StudioStore, credential: string, projectId: string, value: Record<string, unknown>): SharedCreations {
  const { db } = store, request = value as unknown as TeamCreationsRequest;
  return db.transaction((): SharedCreations => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (request.expectedMemberId !== actor.id || request.workspaceId !== actor.workspaceId || request.projectId !== projectId) throw new Error(NOT_PERMITTED);
    const may = teamMemberHasProjectCapability(db, actor.id, projectId, 'start_agent') || teamMemberHasProjectCapability(db, actor.id, projectId, 'manage_task');
    const isMine = (memberId: string | null) => may && (actor.role === 'owner' || memberId === actor.id);
    let pictures: string[] = [];
    if (request.action === 'creations') {
      if (!Array.isArray(request.pictures) || request.pictures.length > CREATIONS_AT_ONCE || !request.pictures.every(isCreationId)) throw new Error('Invalid request body');
      ({ pictures } = request);
    } else {
      if (!may) throw new Error(NOT_PERMITTED);
      if (request.action === 'renameCreation' || request.action === 'removeCreation') {
        const item = projectCreations(store, projectId).find(({ id }) => id === request.creationId);
        if (item && !isMine(item.memberId)) throw new Error(NOT_PERMITTED);
      }
      try { if (isNeed(request)) changeNeeds(store, projectId, request, actor.id); else changeCreations(store, projectId, request, actor.id); }
      catch (reason) { throw creationAnswers.includes((reason as Error).message) ? reason : new Error('Invalid request body'); }
    }
    const names = db.prepare('SELECT display_name FROM team_members WHERE id = ?').pluck(), who = (memberId: string | null) => { const by = memberId && names.get(memberId) as string | undefined; return by ? { by: sharedTeamTitle(by) } : {}; };
    return { may, items: projectCreations(store, projectId).map(({ memberId, ...item }) => ({ ...item, ...who(memberId), mine: isMine(memberId) })),
      needs: projectNeeds(store, projectId).map(({ memberId, ...need }) => ({ ...need, ...who(memberId) })), pictures: creationPictures(store, projectId, pictures) };
  }).immediate();
}
