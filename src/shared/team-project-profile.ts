import { validManagerId } from './team-manager-check-validation';
import { validProfileName, validProfilePicture, validProfileRevision } from './team-profile';

export const projectProfileColors = ['none', 'teal', 'blue', 'plum', 'ochre'] as const;
export type ProjectProfileColor = typeof projectProfileColors[number];
export type ProjectProfileDetails = { color: ProjectProfileColor; goal: string; standards: string };
export type ProjectProfileScope = { workspaceId: string; projectId: string; expectedMemberId: string };
export type ProjectProfileEdit = {
  expectedRevision: number; name: string; picture: string | null; description?: string; details?: ProjectProfileDetails;
};
export type ProjectProfileInput = ProjectProfileScope & { change?: ProjectProfileEdit };
export type ProjectProfile = {
  projectId: string; name: string; picture: string | null; revision: number; description?: string; details?: ProjectProfileDetails;
};
export const projectDescriptionLimit = 160;
export const projectProfileConflict = 'Team data changed. Reload before retrying.';
export const projectProfileTaken = 'This project name is already in use.';

const credentialAssignment = /(?:api[_-]?key|access[_-]?token|client[_-]?secret|secret[_-]?(?:access[_-]?)?key|github_token|password|passwort)["']?\s*[:=]\s*\S/i;

export function validProjectLabel(value: unknown): value is string {
  return validProfileName(value) && !containsPrivateProjectName(value);
}

// Screen both directions before text crosses the client boundary. The server also checks sharedTeamTitle.
const privatePath = /(?:\bfile:|\\|[a-z]:\/|[.~]\/|(?:^|[^\p{L}\p{N}])\/\S|\/\.)/iu;
const privateProjectPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/i,
  /(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})/,
  credentialAssignment,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}/i,
  /BL[BCS]?1\.[a-z0-9_-]+/i,
  /(?<![A-Z0-9])(?:[0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}(?![A-Z0-9])/i,
  /(?:\b(?:einladung(?:scode)?|kurzcode|invite(?:[ _-]?code)?|invitation(?:[ _-]?code)?)|\/cloud\/join)["' :=]+(?:[0-9A-HJKMNP-TV-Z]{4}[ -]?){3}[0-9A-HJKMNP-TV-Z]{4}/i,
];

const relativePath = /\/\S+[/.]\S/;
const directoryPrefix = /^(?:docs?|src|lib|config|users|home|projects?|private|tmp|work)\//i;

function calendarDate(word: string) {
  const match = /^(\d{1,2})\/(\d{1,2})\/([1-9]\d{3})$/.exec(word);
  if (!match) return false;
  const day = Number(match[1]), month = Number(match[2]) - 1;
  const date = new Date(Date.UTC(Number(match[3]), month, day));
  return date.getUTCMonth() === month && date.getUTCDate() === day;
}

// Only recognize complete labels. A slash inside a file path must stay visible to the path checks.
function stackName(word: string) {
  if (directoryPrefix.test(word)) return false;
  if (/^(?:node|react|vue)\/(?:express|next|nuxt|nest)\.js$/i.test(word)) return true;
  const parts = word.split('/');
  if (parts.every(part => /^(?:frontend|backend|infra(?:structure)?|devops|api|ui|ux)$/i.test(part))) return true;
  return parts.every(part => /^\p{L}[\p{L}\p{N}]*(?:\.js)?$/u.test(part) && /\p{Lu}/u.test(part)) &&
    (parts.length === 2 || parts.some(part => /\p{L}\p{Lu}/u.test(part)));
}

export function containsPrivateProjectName(value: string) {
  if (privateProjectPatterns.some(pattern => pattern.test(value))) return true;
  const words = value.split(/\s+/);
  const hasDirectory = words.some(word => directoryPrefix.test(word));
  return words.some(word => {
    // A folder name can include spaces before a date or a technology label.
    if (/^[CF]#\/\.NET$/i.test(word) || calendarDate(word)) return hasDirectory;
    return privatePath.test(word) || (relativePath.test(word) && !stackName(word));
  });
}

export function validProjectDescription(value: unknown): value is string {
  return typeof value === 'string' && value.length <= projectDescriptionLimit && value === value.trim() &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) && !relativePath.test(value) &&
    !privatePath.test(value) && !privateProjectPatterns.some(pattern => pattern.test(value));
}

function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

export function validProjectProfileDetails(value: unknown): value is ProjectProfileDetails {
  return exact(value, ['color', 'goal', 'standards']) && projectProfileColors.some(color => color === value.color) &&
    validProjectDescription(value.goal) && validProjectDescription(value.standards);
}

function checkedOptionalFields(value: unknown, required: string[], error: string) {
  const { description, details } = (value ?? {}) as ProjectProfile;
  const fields: Pick<ProjectProfile, 'description' | 'details'> = {};
  if (description !== undefined) {
    if (!validProjectDescription(description)) throw Error(error);
    fields.description = description;
  }
  if (details !== undefined) {
    if (!validProjectProfileDetails(details)) throw Error(error);
    fields.details = { color: details.color, goal: details.goal, standards: details.standards };
  }
  if (!exact(value, [...required, ...Object.keys(fields)])) throw Error(error);
  return fields;
}

export function checkedProjectProfileInput(value: unknown, writing = false): ProjectProfileInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid request body');
  const { workspaceId, projectId, expectedMemberId, change } = value as ProjectProfileInput;
  const scope = { workspaceId, projectId, expectedMemberId };
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId) ||
      !exact(value, change === undefined ? Object.keys(scope) : [...Object.keys(scope), 'change']))
    throw Error('Invalid request body');
  if (!writing && change === undefined) return scope;
  if (!change) throw Error('Invalid request body');
  const { expectedRevision, name, picture } = change;
  const fields = checkedOptionalFields(change, ['expectedRevision', 'name', 'picture'], 'Invalid request body');
  if (!validProfileRevision(expectedRevision) || expectedRevision === Number.MAX_SAFE_INTEGER ||
      !validProjectLabel(name) || !validProfilePicture(picture)) throw Error('Invalid request body');
  return { ...scope, change: { expectedRevision, name, picture, ...fields } };
}

// Compare only fields the client supplied, both for no-op detection and for the write receipt.
export function matchesProjectProfileEdit(profile: ProjectProfile, edit: ProjectProfileEdit): boolean {
  const { details } = profile;
  return profile.name === edit.name && profile.picture === edit.picture &&
    (edit.description === undefined || profile.description === edit.description) &&
    (edit.details === undefined || (details !== undefined && details.color === edit.details.color &&
      details.goal === edit.details.goal && details.standards === edit.details.standards));
}

export function checkedProjectProfile(value: unknown, input: ProjectProfileInput): ProjectProfile {
  const { projectId, name, picture, revision } = (value ?? {}) as ProjectProfile;
  const fields = checkedOptionalFields(value, ['projectId', 'name', 'picture', 'revision'], 'Invalid project profile.');
  const profile = { projectId, name, picture, revision, ...fields };
  const { change } = input;
  if (projectId !== input.projectId || (name !== '' && !validProjectLabel(name)) || !validProfilePicture(picture) ||
      !validProfileRevision(revision) || (change && (revision !== change.expectedRevision + 1 || !matchesProjectProfileEdit(profile, change))))
    throw Error('Invalid project profile.');
  return profile;
}
