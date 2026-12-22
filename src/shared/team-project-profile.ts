import { validManagerId } from './team-manager-check-validation';
import { validProfileName, validProfilePicture, validProfileRevision } from './team-profile';

export type ProjectProfileScope = { workspaceId: string; projectId: string; expectedMemberId: string };
export type ProjectProfileEdit = { expectedRevision: number; name: string; picture: string | null; description?: string };
export type ProjectProfileInput = ProjectProfileScope & { change?: ProjectProfileEdit };
export type ProjectProfile = { projectId: string; name: string; picture: string | null; revision: number; description?: string };
export const projectDescriptionLimit = 160;
export const projectProfileConflict = 'Team data changed. Reload before retrying.';
export const projectProfileTaken = 'This project name is already in use.';

const credentialAssignment = /(?:api[_-]?key|access[_-]?token|client[_-]?secret|secret[_-]?(?:access[_-]?)?key|github_token|password|passwort)["']?\s*[:=]\s*\S/i;

export function validProjectLabel(value: unknown): value is string {
  return validProfileName(value) && !credentialAssignment.test(value) && !/(?:[a-z]:[\\/]|file:|[~/\\][\\/]|(?:^|\s)\/\S)/i.test(value);
}

// Screen both directions before text crosses the client boundary. The server also checks sharedTeamTitle.
const privateDescriptionPatterns = [
  /(?:\bfile:|\\|[a-z]:\/|[.~]\/|(?:^|[^\p{L}\p{N}])\/\S|\/\S+[/.]\S)/iu,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/i,
  /(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})/,
  credentialAssignment,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}/i,
  /BL[CS]?1\.[a-z0-9_-]+/i,
  /(?<![A-Z0-9])(?:[0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}(?![A-Z0-9])/i,
  /(?:\b(?:einladung(?:scode)?|kurzcode|invite(?:[ _-]?code)?|invitation(?:[ _-]?code)?)|\/cloud\/join)["' :=]+(?:[0-9A-HJKMNP-TV-Z]{4}[ -]?){3}[0-9A-HJKMNP-TV-Z]{4}/i,
];

export function validProjectDescription(value: unknown): value is string {
  return typeof value === 'string' && value.length <= projectDescriptionLimit && value === value.trim() &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) && !privateDescriptionPatterns.some(pattern => pattern.test(value));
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
  if (!change || typeof change !== 'object' || Array.isArray(change)) throw Error('Invalid request body');
  const { expectedRevision, name, picture, description } = change;
  if (Object.keys(change).sort().join() !== (description === undefined
        ? 'expectedRevision,name,picture' : 'description,expectedRevision,name,picture') ||
      !validProfileRevision(expectedRevision) || expectedRevision === Number.MAX_SAFE_INTEGER ||
      !validProjectLabel(name) || !validProfilePicture(picture) ||
      (description !== undefined && !validProjectDescription(description))) throw Error('Invalid request body');
  return { ...scope, change: { expectedRevision, name, picture, ...(description === undefined ? {} : { description }) } };
}

export function checkedProjectProfile(value: unknown, input: ProjectProfileInput): ProjectProfile {
  const { projectId, name, picture, revision, description } = (value ?? {}) as ProjectProfile;
  if (projectId !== input.projectId || (name !== '' && !validProjectLabel(name)) || !validProfilePicture(picture) ||
      (description !== undefined && !validProjectDescription(description)) ||
      !validProfileRevision(revision) || (input.change && (revision !== input.change.expectedRevision + 1 ||
        name !== input.change.name || picture !== input.change.picture ||
        (input.change.description !== undefined && description !== input.change.description)))) throw Error('Invalid project profile.');
  return { projectId, name, picture, revision, ...(description === undefined ? {} : { description }) };
}
