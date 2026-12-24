import { projectProfileColors, type ProjectProfile, type ProjectProfileColor } from './team-project-profile';
import { validProfileName, validProfilePicture, validProfileRevision } from './team-profile';

export type LocalProjectScope = { projectId: string };
export type LocalProjectEdit = { expectedRevision: number; name: string; picture: string | null; color: ProjectProfileColor };
export type LocalProjectProfileInput = LocalProjectScope & { change?: LocalProjectEdit };

function appearance({ picture, color }: Partial<LocalProjectEdit>) {
  return validProfilePicture(picture) && projectProfileColors.some(value => value === color);
}

/** Older names can be longer than the form allows. They stay valid until someone changes them. */
export function checkedLocalProjectEdit(value: unknown, currentName: string): LocalProjectEdit {
  const { expectedRevision, name, picture, color } = (value ?? {}) as LocalProjectEdit;
  if (!validProfileRevision(expectedRevision) || !(name === currentName || validProfileName(name)) || !appearance({ picture, color }))
    throw Error('Invalid request body');
  return { expectedRevision, name, picture, color };
}

export function checkedLocalProjectProfile(value: unknown, { projectId }: LocalProjectScope): ProjectProfile {
  const { name, picture, revision, details, projectId: id } = (value ?? {}) as ProjectProfile;
  if (id !== projectId || typeof name !== 'string' || !name || !validProfileRevision(revision) ||
      !appearance({ picture, color: details?.color })) throw Error('Invalid project profile.');
  return { projectId, name, picture, revision, details: { color: details!.color, goal: '', standards: '' } };
}
