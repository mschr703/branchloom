export interface CloudSession {
  id: string;
  current: boolean;
  createdAt: string | null;
  lastUsedAt: string;
  expiresAt: string;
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

export interface CloudCapacity {
  seats: number;
  used: number;
  endsAt: string;
}
