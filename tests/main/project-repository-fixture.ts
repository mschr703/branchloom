import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { createTeamWorkspace, type AssignableTeamRole } from '../../src/main/team-workspace';
import { ProjectRepositories } from '../../src/main/project-repositories';
import type { GitHubGrant } from '../../src/main/project-github';
import type { RepoInfo, RepoPermission } from '../../src/shared/project-repositories';

// One host and any number of guests on synthetic accounts. GitHub is simulated throughout.

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from('local:' + value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(6), shouldReEncrypt: false }),
};
export const user = { login:'demo-guest', id:'21' };
export const admin = { login:'demo-owner', id:'12' };
export const pub = { id:'101', fullName:'example/core', ownerType:'User', defaultBranch:'main', visibility:'public' } as const;
export const priv = { ...pub, id:'102', fullName:'example/billing', visibility:'private' } as const;
export const notes = { ...priv, id:'103', fullName:'example/notes' };
const repos = [pub,priv,notes];
export const save = (repo: RepoInfo) => ({ action:'save' as const, repo, expectedRevision:0, rules:'Use this project for ' + repo.fullName,
  privatePaths:repo.visibility === 'public' ? ['private/**','notes/*.md'] : [] });
export const choices = [{ repositoryId:pub.id, revision:1, access:'read' as const },
  { repositoryId:priv.id, revision:1, access:'write' as const }];

type GitHub = NonNullable<ConstructorParameters<typeof ProjectRepositories>[3]>;

/** `real` replaces the spies with the actual GitHub code on top of a simulated GitHub, one per person. */
export async function fixture(real?: (name: string) => GitHub) {
  const root = mkdtempSync(join(tmpdir(),'git-roles-'));
  const serverStore = new StudioStore(join(root,'team.sqlite'));
  const projectId = serverStore.createProject({ name:'Sample',path:root }).id;
  const { owner,credential,workspaceId } = createTeamWorkspace(serverStore.db,
    { projectId,ownerName:'Host',workspaceName:'Example' });
  const server = new TeamCoordinatorHttp(serverStore);
  const clients: StudioStore[] = [];
  onTestFinished(async () => {
    await server.close();
    for (const c of [...clients,serverStore]) c.close();
    rmSync(root,{recursive:true,force:true,maxRetries:3});
  });
  const coordinatorUrl = await server.start();
  const client = (name = 'Host') => {
    const dir = join(root,randomUUID());
    mkdirSync(dir);
    const db = new StudioStore(join(dir,'client.sqlite'));
    clients.push(db);
    const conn = new TeamConnectionStore(dir,secure);
    const remote = new TeamRemoteClient(conn,new TeamJoinAttemptStore(dir,secure));
    const repoInfo = async (slug: string) => ({ ...repos.find(r=>r.fullName===slug)!, canRead:true,canAdmin:true,canWrite:true });
    const github = {
      currentUser: vi.fn(async () => admin), user:vi.fn(async () => user), repository:vi.fn(repoInfo),
      branchHead:vi.fn(async ()=>'a'.repeat(40)), login:vi.fn(), verifyCheckoutIdentity:vi.fn(),
      invite:vi.fn(async (repo: RepoInfo, target: typeof user, access:'read'|'write'):Promise<GitHubGrant> => ({
        repositoryId:repo.id,fullName:repo.fullName,userId:target.id,login:target.login,access,
        status:access==='read'?'existing':'invited',invitationId:access==='read'?null:'415' })),
      access:vi.fn(async (): Promise<{ permission: RepoPermission; invited: boolean }> => ({ permission:'none',invited:false })),
      accept:vi.fn(async (grant:GitHubGrant)=>repoInfo(grant.fullName)), revoke:vi.fn(async ()=>'removed' as const),
    };
    const provision = vi.fn(async (parent:string, source:{fullName:string}) =>
      ({path:join(parent,source.fullName),commit:'a'.repeat(40)}));
    const service = () => new ProjectRepositories(db.db,remote,async()=>dir,real?.(name) ?? github,provision);
    return {conn,remote,github,provision,service,dir};
  };
  const host = client();
  await host.conn.save({workspaceId,memberId:owner.id,role:'owner',displayName:'Host',coordinatorUrl,credential});
  const scope = {workspaceId,projectId,expectedMemberId:owner.id};
  const invite = (role: AssignableTeamRole = 'developer') => host.remote.inviteHostedMember({...scope,role});
  async function joinGuest(code: Awaited<ReturnType<typeof invite>>, displayName = 'Guest') {
    const guest = client(displayName);
    guest.github.currentUser.mockResolvedValue(user);
    const conn = await guest.remote.beginJoin({ coordinatorUrl,inviteSecret:code.inviteSecret,displayName });
    return { ...guest, scope:{ ...scope, expectedMemberId:conn.memberId } };
  }
  const service = host.service();
  if (!real) for (const repo of repos) await service.execute({...scope,...save(repo)});
  return {host,scope,invite,joinGuest,service,serverStore,credential};
}
