export interface CloudSession {
  id: string;
  current: boolean;
  createdAt: string | null;
  lastUsedAt: string;
  expiresAt: string;
}

export interface CloudRecoveryIssue {
  workspaceId: string;
  currentPassword: string;
}

export interface CloudRecoveryReset {
  username: string;
  code: string;
  newPassword: string;
}

export interface CloudPasswordChange {
  workspaceId: string;
  currentPassword: string;
  newPassword: string;
}

export interface CloudSessionRevoke {
  workspaceId: string;
  sessionId: string;
}

/** Only disclosed after the user checks a single-use code at the configured origin. */
export interface CloudInvitationPreview {
  workspaceName: string;
  projectName: string;
  role: 'owner' | 'admin' | 'developer' | 'editor' | 'viewer';
  expiresAt: string;
}

export interface CloudCapacity {
  /** Optional registration page on the same origin pinned by this desktop. */
  joinUrl?: string;
  projectManagement?: true;
  seats: number;
  used: number;
  endsAt: string;
}

/** A workspace-bound team server may advertise its approved core and a portable client. */
export interface CloudUpdateScope {
  workspaceId: string;
  expectedMemberId: string;
}

export type TeamProjectAccessLevel = 'none' | 'read' | 'edit';

/** Bounds the complete directory, including archived projects. */
export const MAX_TEAM_DIRECTORY_PROJECTS = 100;

export interface TeamProjectDirectory {
  workspaceId: string;
  memberId: string;
  archiving?: true;
  importVersion?: 1;
  workflowImportVersion?: 1;
  limit: number;
  projects: Array<{
    id: string;
    name: string;
    primary: boolean;
    archived?: true;
    revision?: number;
    access: Array<{ memberId: string; access: TeamProjectAccessLevel }>;
  }>;
  members: Array<{ memberId: string; displayName: string; role: 'admin' | 'editor' | 'developer' | 'viewer' }>;
}

export interface ManagedTeamProjectCreate extends CloudUpdateScope {
  name: string;
  requestId: string;
}

export interface ManagedProjectAccess {
  projectId: string;
  memberId: string;
  access: TeamProjectAccessLevel;
}

export interface ManagedProjectAccessChange extends CloudUpdateScope, ManagedProjectAccess {
  expectedAccess: TeamProjectAccessLevel;
}

export interface ManagedProjectArchiveChange extends CloudUpdateScope {
  projectId: string;
  archived: boolean;
  expectedRevision: number;
}

export interface ManagedProjectArchive {
  projectId: string;
  archived: boolean;
  revision: number;
}

export interface CloudCoreInfo {
  coreRevision: string;
  apiVersion: number;
  windows?: { size: number; sha256: string };
}

export interface CloudDesktopDownload extends CloudUpdateScope {
  requestId: string;
  coreRevision: string;
  sha256: string;
}

export interface CloudDesktopProgress {
  requestId: string;
  received: number;
  size: number;
}
