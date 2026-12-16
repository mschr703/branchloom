/** The transport is fixed-size RGB. No source file, metadata, scripts or external image references. */
export const profileSide = 96;
export const profileBodyLimit = 40 * 1024;
export const profileChanged = 'Dein Profil wurde inzwischen geändert. Öffne es erneut.';
export const profileTaken = 'Dieser Anzeigename ist im Team bereits vergeben.';
export const profileInvalid = 'Prüfe den Namen und das Profilbild.';
export const profileUnavailable = 'Dieser Teamserver unterstützt noch keine Profile.';

export interface ProfileScope {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  memberId: string;
}

export interface MemberProfile {
  memberId: string;
  displayName: string;
  revision: number;
  picture: string | null;
}

export type ProfileChange = Pick<MemberProfile, 'displayName' | 'picture'> & { expectedRevision: number };

export function profileNameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ').trim();
}

export function validProfileName(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 80 &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(value) &&
    /[^\p{Cf}\s]/u.test(value);
}

export function validProfilePicture(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length === profileSide * profileSide * 4 &&
    !/[^A-Za-z0-9+/]/.test(value));
}

export function validProfileRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function checkedProfileChange(input: Record<string, unknown>): ProfileChange {
  if (Object.keys(input).sort().join(',') !== 'displayName,expectedRevision,picture' ||
      !validProfileName(input.displayName) || !validProfilePicture(input.picture) ||
      !validProfileRevision(input.expectedRevision)) throw Error(profileInvalid);
  return { displayName: input.displayName, picture: input.picture, expectedRevision: input.expectedRevision };
}
