import type Database from 'better-sqlite3';
import { checkActions, isFolderChange, creationActions, creationAnswers, CREATIONS_AT_ONCE, isCreationId, needActions, type CheckChange, type NeedChange, type SharedCreations, type TeamCreationsRequest } from '../shared/creations';
import { changeNeeds, projectNeeds } from './card-needs';
import { cardCheckOverrides, changeChecks, mayPass, projectChecks } from './creation-checks';
import { changeCreations, creationPictures, projectCreations } from './creations';
import { changeFolders, FOLDER_DENIED as NOT_PERMITTED, projectFolders } from './creation-folders';
import { projectPauseRequested } from './project-pause';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

/** The collection uses the way of the design rules, because every member of the project can already read there. */
export const asksForCreations = (value: Record<string, unknown> | undefined): value is Record<string, unknown> => (creationActions as readonly unknown[]).includes(value?.action);

const isCheck = (request: TeamCreationsRequest): request is TeamCreationsRequest & CheckChange => (checkActions as readonly string[]).includes(request.action);
const brings = (db: Database.Database, memberId: string, projectId: string) => teamMemberHasProjectCapability(db, memberId, projectId, 'start_agent') || teamMemberHasProjectCapability(db, memberId, projectId, 'manage_task');
/** Who can bring something in next to the owner. */
export const creationPeople = (db: Database.Database, workspaceId: string, projectId: string): { id: string; name: string }[] =>
  (db.prepare("SELECT id, display_name AS name FROM team_members WHERE workspace_id = ? AND role <> 'owner' AND revoked_at IS NULL ORDER BY display_name COLLATE NOCASE, id").all(workspaceId) as { id: string; name: string }[])
    .flatMap(({ id, name }) => brings(db, id, projectId) ? [{ id, name: sharedTeamTitle(name) }] : []);

const isNeed = (request: TeamCreationsRequest): request is TeamCreationsRequest & NeedChange => (needActions as readonly string[]).includes(request.action);
/** Whoever starts agents or manages cards puts things in and hangs them on cards. Taking something away is up to the owner and to whoever put it there. */
export function teamCreations(store: StudioStore, credential: string, projectId: string, value: Record<string, unknown>): SharedCreations {
  const { db } = store, input = value as unknown as TeamCreationsRequest;
  if (input.action === 'keepCreationInFolder' && !isCreationId(input.folderId)) throw new Error('Invalid request body');
  if (input.action === 'keepCreationVersion' && !isCreationId(input.versionOf)) throw new Error('Invalid request body');
  const request = input.action === 'keepCreationInFolder' || input.action === 'keepCreationVersion' ? { ...input, action: 'keepCreation' as const } : input;
  return db.transaction((): SharedCreations => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (request.expectedMemberId !== actor.id || request.workspaceId !== actor.workspaceId || request.projectId !== projectId) throw new Error(NOT_PERMITTED);
    const may = brings(db, actor.id, projectId), owner = actor.role === 'owner';
    const checksFor = request.action === 'setCardCheck' ? request.cardId : request.checksFor;
    if (request.checksFor !== undefined && 'cardId' in request && request.checksFor !== request.cardId) throw new Error('Invalid request body');
    const isMine = (memberId: string | null) => may && (owner || memberId === actor.id);
    let pictures: string[] = [];
    if (request.action === 'creations') {
      if (!Array.isArray(request.pictures) || request.pictures.length > CREATIONS_AT_ONCE || !request.pictures.every(isCreationId)) throw new Error('Invalid request body');
      ({ pictures } = request);
    } else {
      if (!may) throw new Error(NOT_PERMITTED);
      const own = request.action === 'renameCreation' || request.action === 'removeCreation' ? request.creationId : request.action === 'keepCreation' ? request.versionOf ?? request.instead : undefined;
      if (own !== undefined) {
        const item = projectCreations(store, projectId).find(({ id }) => id === own);
        if (item && !isMine(item.memberId)) throw new Error(NOT_PERMITTED);
      }
      if ((request.action === 'setChecks' || request.action === 'setCardCheck') && !owner || (request.action === 'passCreation' || request.action === 'returnCreation') && !mayPass(store, projectId, actor.id)) throw new Error(NOT_PERMITTED);
      try {
        if (isFolderChange(request)) changeFolders(store, projectId, request, actor.id, isMine);
        else if (isNeed(request)) changeNeeds(store, projectId, request, actor.id);
        else if (isCheck(request)) changeChecks(store, projectId, request);
        else changeCreations(store, projectId, request, actor.id);
      } catch (reason) {
        const message = (reason as Error).message;
        throw message === NOT_PERMITTED || creationAnswers.includes(message) ? reason : new Error('Invalid request body');
      }
    }
    const names = db.prepare('SELECT display_name FROM team_members WHERE id = ?').pluck(), who = (memberId: string | null) => { const by = memberId && names.get(memberId) as string | undefined; return by ? { by: sharedTeamTitle(by) } : {}; };
    const checks = projectChecks(store, projectId, actor.id, owner ? creationPeople(db, actor.workspaceId, projectId) : undefined);
    const cardChecks = checksFor === undefined ? undefined : { cardId: checksFor, overrides: cardCheckOverrides(store, projectId, checksFor), editable: owner && may };
    const canPlace = request.action === 'creations' && request.checkPlacement === true &&
      !projectPauseRequested(store, projectId) && teamMemberHasProjectCapability(db, actor.id, projectId, 'start_agent');
    return { may, ...(canPlace && { canPlace }), checks: { ...checks, may: may && checks.may }, ...(cardChecks && { cardChecks }), items: projectCreations(store, projectId).map(({ memberId, ...item }) => ({ ...item, ...who(memberId), mine: isMine(memberId) })),
      folders: projectFolders(store, projectId, isMine),
      past: projectCreations(store, projectId, true).map(({ memberId, ...item }) => ({ ...item, ...who(memberId), mine: false })),
      needs: projectNeeds(store, projectId).map(({ memberId, ...need }) => ({ ...need, ...who(memberId) })), pictures: creationPictures(store, projectId, pictures) };
  }).immediate();
}
