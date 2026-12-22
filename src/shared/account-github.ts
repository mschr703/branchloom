/** A GitHub account that this person confirmed on GitHub. It grants nothing by itself. */
export interface PersonalGithub { id: string; login: string; connectedAt: string }

/** The only page this step opens. The service can neither choose nor change it. */
export const githubVerification = 'https://github.com/login/device';

/** What a team shows of it, and only to the owner and to this person. */
export type MemberGithub = Pick<PersonalGithub, 'id' | 'login'>;
/** Why a service keeps rights for code back. The views explain both in the language of the reader. */
export const memberGithubMissing = 'TEAM_MEMBER_GITHUB_MISSING' as const;
export const memberGithubDiffers = 'TEAM_MEMBER_GITHUB_DIFFERS' as const;
export type MemberGithubRefusal = typeof memberGithubMissing | typeof memberGithubDiffers;
export const memberGithubReason = (issue: unknown): MemberGithubRefusal | null => issue === 'memberUnconfirmed' ? memberGithubMissing
  : issue === 'memberOtherAccount' ? memberGithubDiffers : null;

export type PersonalGithubAction =
  | { action: 'status' | 'start'; accountId: string }
  | { action: 'check' | 'cancel'; accountId: string; attemptId: string }
  | { action: 'disconnect'; accountId: string; githubId: string };
export type PersonalGithubResult =
  | { action: 'status' | 'disconnect'; available: boolean; connection: PersonalGithub | null }
  | { action: 'start'; attemptId: string; userCode: string; expiresAt: string; interval: number }
  | { action: 'check'; state: 'pending'; retryAfter: number }
  | { action: 'check'; state: 'connected'; connection: PersonalGithub }
  | { action: 'check'; state: 'denied' | 'expired' }
  | { action: 'cancel' };

export const validGithubId = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
export const validGithubLogin = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,37}[A-Za-z0-9])?$/.test(value);
