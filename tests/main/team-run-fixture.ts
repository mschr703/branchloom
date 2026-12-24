import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { teamCardFixture } from './team-card-fixture';

export type TeamWho = Awaited<ReturnType<typeof teamCardFixture>>['editor'];

/** Members with their own devices on a real local coordinator. Agents are only simulated by their reports. The reader starts no agents. */
export async function teamRunFixture() {
  const f = await teamCardFixture();
  for (const who of [f.editor, f.admin]) setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, who.member.id, 'start_agent', true);
  const path = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'Start');
  const scoped = (who: TeamWho) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, expectedMemberId: who.member.id });
  const revision = () => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number;
  const reserve = async (who: TeamWho, deviceId: string = randomUUID()) => (await f.client(who).reserveMemberRun({ ...scoped(who), cardId: f.card.id,
    expectedRevision: revision(), deviceId, mutationId: randomUUID(), coordinationVersion: 1 })).run;
  const act = (run: { id: string; deviceId: string }) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, runId: run.id, deviceId: run.deviceId });
  const start = async (who: TeamWho, deviceId?: string) => {
    const run = await reserve(who, deviceId);
    await f.client(who).claimMemberRun(act(run));
    return run;
  };
  const end = async (who: TeamWho, run: { id: string; deviceId: string }, state: 'succeeded' | 'failed' = 'succeeded') =>
    f.client(who).reportMemberRun({ ...act(run), state, exitCode: state === 'failed' ? 1 : 0, changedPaths: ['src/stops.css'] });
  const finish = async (who: TeamWho, state?: 'failed') => { const run = await start(who); await end(who, run, state); return run; };
  /** Something stood in the way before the agent began. */
  const callOff = async (who: TeamWho, deviceId?: string) => f.client(who).cancelMemberRun(act(await reserve(who, deviceId)));
  return { ...f, get store() { return f.store; }, path, git, scoped, act, start, end, finish, callOff };
}
