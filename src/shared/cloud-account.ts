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
  seats: number;
  used: number;
  endsAt: string;
}

/** A workspace-bound team server may advertise its approved core and a portable client. */
export interface CloudUpdateScope {
  workspaceId: string;
  expectedMemberId: string;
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
