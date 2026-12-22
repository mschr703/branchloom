import { validManagerId } from './team-manager-check-validation';
import { validProfileName, validProfilePicture, validProfileRevision } from './team-profile';

export type ProjectProfileScope = { workspaceId: string; projectId: string; expectedMemberId: string };
export type ProjectProfileEdit = { expectedRevision: number; name: string; picture: string | null };
export type ProjectProfileInput = ProjectProfileScope & { change?: ProjectProfileEdit };
export type ProjectProfile = { projectId: string; name: string; picture: string | null; revision: number };
export const projectProfileConflict = 'Team data changed. Reload before retrying.';
export const projectProfileTaken = 'This project name is already in use.';

export function validProjectLabel(value: unknown): value is string {
  return validProfileName(value) && !/(?:[a-z]:[\\/]|file:|[~/\\][\\/]|(?:^|\s)\/\S)/i.test(value);
}

export function checkedProjectProfileInput(value: unknown, writing = false): ProjectProfileInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid request body');
  const { workspaceId, projectId, expectedMemberId, change } = value as ProjectProfileInput;
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId) ||
      Object.keys(value).sort().join() !== (change === undefined
        ? 'expectedMemberId,projectId,workspaceId' : 'change,expectedMemberId,projectId,workspaceId'))
    throw Error('Invalid request body');
  const scope = { workspaceId, projectId, expectedMemberId };
  if (!writing && change === undefined) return scope;
  if (!change || typeof change !== 'object' || Object.keys(change).sort().join() !== 'expectedRevision,name,picture' ||
      !validProfileRevision(change.expectedRevision) || change.expectedRevision === Number.MAX_SAFE_INTEGER ||
      !validProjectLabel(change.name) || !validProfilePicture(change.picture)) throw Error('Invalid request body');
  return { ...scope, change: { expectedRevision: change.expectedRevision, name: change.name, picture: change.picture } };
}

export function checkedProjectProfile(value: unknown, input: ProjectProfileInput): ProjectProfile {
  const { projectId, name, picture, revision } = (value ?? {}) as ProjectProfile;
  if (projectId !== input.projectId || (name !== '' && !validProjectLabel(name)) || !validProfilePicture(picture) ||
      !validProfileRevision(revision) || (input.change && (revision !== input.change.expectedRevision + 1 ||
        name !== input.change.name || picture !== input.change.picture))) throw Error('Invalid project profile.');
  return { projectId, name, picture, revision };
}
