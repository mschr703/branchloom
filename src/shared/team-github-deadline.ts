import type { TeamRole } from '../main/team-workspace';
import { validGithubId, validGithubLogin, type MemberGithub } from './account-github';

export const githubDeadlineDays = [7, 14, 30] as const;
export type GithubDeadlineDays = typeof githubDeadlineDays[number];

/** One member as the owner sees them. "open" has no condition yet. "required" came with the
 * invitation or with additional rights, so there is no date to move. */
export interface GithubDeadlineMember {
  memberId: string;
  displayName: string;
  role: Exclude<TeamRole, 'owner'>;
  state: 'open' | 'deadline' | 'required';
  dueAt?: string;
  /** When the app of this member showed the current date. Older apps cannot report it. */
  seenAt?: string;
  codePaused?: true;
  github?: MemberGithub;
}

/** Names the date the owner saw. The service refuses the change if another one applies by now. */
interface Chosen { memberId: string; expectedDueAt: string | null }
export type GithubDeadlineChange =
  | { action: 'set'; days: GithubDeadlineDays; members: Chosen[] }
  | { action: 'lift'; members: Chosen[] };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roles = ['admin', 'editor', 'developer', 'viewer'];
const states = ['open', 'deadline', 'required'];
const mostMembers = 500;

export const validInstant = (value: unknown): value is string => typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));

export function checkedGithubDeadlineChange(change: GithubDeadlineChange): GithubDeadlineChange {
  const members = Array.isArray(change?.members) ? change.members.map(({ memberId, expectedDueAt }) => ({ memberId, expectedDueAt })) : [];
  if (!members.length || members.length > mostMembers || new Set(members.map(row => row.memberId)).size !== members.length ||
    members.some(row => !uuid.test(row.memberId) || (row.expectedDueAt !== null && !validInstant(row.expectedDueAt))))
    throw new Error('Invalid GitHub date.');
  if (change.action === 'lift') return { action: 'lift', members };
  if (change.action !== 'set' || !githubDeadlineDays.includes(change.days)) throw new Error('Invalid GitHub date.');
  return { action: 'set', days: change.days, members };
}

export function checkedGithubDeadlines(value: unknown): GithubDeadlineMember[] {
  const rows = (value as { members?: unknown } | null)?.members;
  const invalid = () => new Error('Coordinator returned an invalid list of GitHub dates.');
  if (!Array.isArray(rows) || rows.length > mostMembers) throw invalid();
  const ids = new Set<string>();
  return rows.map((row: Partial<GithubDeadlineMember> | null) => {
    if (!row || typeof row.memberId !== 'string' || !uuid.test(row.memberId) || ids.has(row.memberId) ||
      typeof row.displayName !== 'string' || !row.displayName.trim() || row.displayName.length > 80 ||
      !roles.includes(row.role as string) || !states.includes(row.state as string) ||
      (row.state === 'deadline' ? !validInstant(row.dueAt) : row.dueAt !== undefined) ||
      (row.seenAt !== undefined && !validInstant(row.seenAt)) || (row.codePaused !== undefined && row.codePaused !== true) ||
      (row.github !== undefined && (!validGithubId(row.github?.id) || !validGithubLogin(row.github.login)))) throw invalid();
    ids.add(row.memberId);
    return { memberId: row.memberId, displayName: row.displayName, role: row.role!, state: row.state!,
      ...(row.dueAt && { dueAt: row.dueAt }), ...(row.seenAt && { seenAt: row.seenAt }),
      ...(row.codePaused && { codePaused: true as const }),
      ...(row.github && { github: { id: row.github.id, login: row.github.login } }) };
  });
}
