import type { CloudInvitationPreview } from './cloud-account';
import type { MemberProfile } from './team-profile';
import type { TeamRole } from '../main/team-workspace';

export interface PersonalProfile extends Omit<MemberProfile, 'memberId'> { id: string; username: string }

export interface Membership {
  workspaceId: string;
  workspaceName: string;
  memberId: string;
  displayName: string;
  role: TeamRole;
  planningOnly?: true;
  /** Code actions wait for a confirmed GitHub account. */
  codePaused?: true;
  projects: Array<{ id: string; name: string }>;
  access?: { status: 'active'; endsAt: string; seats?: number; used?: number; projectLimit?: number; kind?: 'beta' };
}

export interface PersonalAccount {
  account: PersonalProfile;
  teams: Membership[];
  inactiveOwnedTeams?: Array<{
    workspaceId: string; workspaceName: string; status: 'expired' | 'suspended'; endsAt: string;
  }>;
}

/** A personal session that ended by itself, after a longer break or from another device. */
export interface EndedAccount { username: string | null }

export type AccountAction =
  | { action: 'current' }
  | { action: 'register'; username: string; password: string; displayName: string }
  | { action: 'login'; username: string; password: string; totp?: string }
  | { action: 'logout'; accountId: string }
  | { action: 'profile'; accountId: string; expectedRevision: number; displayName: string; picture: string | null }
  | { action: 'share'; accountId: string; expectedRevision: number; workspaceId: string }
  | { action: 'activateBeta'; accountId: string; previewId: string; confirmed: true }
  | { action: 'accept'; accountId: string; previewId: string; displayName: string; sharePicture: boolean };

export const betaTeamCode = (code: string) => /^BLB1\.[A-Za-z0-9_-]{43}$/.test(code);
export interface BetaTeamPreview {
  kind: 'beta';
  workspaceId: string;
  workspaceName: string;
  projectName: string;
  previewId: string;
  redeemBy: string;
  days: 30;
  seats: 5;
  projectLimit: 3;
}
export type AccountInvitation = BetaTeamPreview |
  (CloudInvitationPreview & { kind?: 'invite'; workspaceId: string; previewId: string });
export interface OpenMembership { accountId: string; workspaceId: string; expectedMemberId: string }
