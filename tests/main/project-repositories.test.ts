import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { createTeamWorkspace, revokeTeamMemberInvite, revokeTeamMember } from '../../src/main/team-workspace';
import { ProjectRepositories } from '../../src/main/project-repositories';
import { checkedPolicy, loginName } from '../../src/main/project-repository-data';
import { memberGithubDiffers, memberGithubMissing } from '../../src/shared/account-github';
import type { GitHubGrant } from '../../src/main/project-github';
import type { RepoInfo } from '../../src/shared/project-repositories';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from('local:' + value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(6), shouldReEncrypt: false }),
};
const user = { login:'demo-guest', id:'21' };
const admin = { login:'demo-owner', id:'12' };
const pub = { id:'101', fullName:'example/core', ownerType:'User', defaultBranch:'main', visibility:'public' } as const;
const priv = { ...pub, id:'102', fullName:'example/billing', visibility:'private' } as const;
const notes = { ...priv, id:'103', fullName:'example/notes' };
const repos = [pub,priv,notes];
const save = (repo: RepoInfo) => ({ action:'save' as const, repo, expectedRevision:0, rules:'Use this project for ' + repo.fullName,
  privatePaths:repo.visibility === 'public' ? ['private/**','notes/*.md'] : [] });
const choices = [{ repositoryId:pub.id, revision:1, access:'read' as const },
  { repositoryId:priv.id, revision:1, access:'write' as const }];

async function fixture() {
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
  const client = () => {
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
      accept:vi.fn(async (grant:GitHubGrant)=>repoInfo(grant.fullName)), revoke:vi.fn(async ()=>'removed' as const),
    };
    const provision = vi.fn(async (parent:string, source:{fullName:string}) =>
      ({path:join(parent,source.fullName),commit:'a'.repeat(40)}));
    const service = () => new ProjectRepositories(db.db,remote,async()=>dir,github,provision);
    return {conn,remote,github,provision,service,dir};
  };
  const host = client();
  await host.conn.save({workspaceId,memberId:owner.id,role:'owner',displayName:'Host',coordinatorUrl,credential});
  const scope = {workspaceId,projectId,expectedMemberId:owner.id};
  const invite = () => host.remote.inviteHostedMember({...scope,role:'developer'});
  async function joinGuest(code: Awaited<ReturnType<typeof invite>>) {
    const guest = client();
    guest.github.currentUser.mockResolvedValue(user);
    const conn = await guest.remote.beginJoin({ coordinatorUrl,inviteSecret:code.inviteSecret,displayName:'Guest' });
    return { ...guest, scope:{ ...scope, expectedMemberId:conn.memberId } };
  }
  const service = host.service();
  for (const repo of repos) await service.execute({...scope,...save(repo)});
  return {host,scope,invite,joinGuest,service,serverStore,credential};
}

it('keeps three repository policies across reload and provisions only the repositories granted to the named GitHub user', async () => {
  const {host,scope,invite,joinGuest,service} = await fixture();
  const saved = await host.service().execute({...scope,action:'list'});
  expect(saved.repositories).toHaveLength(3);
  expect(saved.repositories[0]?.privatePaths).toEqual(['private/**','notes/*.md']);
  const code = await invite();
  const guest = await joinGuest(code);
  expect((await guest.remote.repositoryData(guest.scope)).repositories).toEqual([]);
  const target = {memberId:guest.scope.expectedMemberId};
  const sent = await service.execute({...scope,action:'invite',user,target,choices,confirmed:true});
  expect(sent.problems).toEqual([]);
  expect(sent.grants.map(g=>g.status)).toEqual(['existing','invited']);
  const other = await joinGuest(await invite());
  expect((await other.remote.repositoryData(other.scope)).repositories).toHaveLength(0);
  expect(JSON.stringify(await guest.remote.repositoryData(guest.scope))).not.toContain(notes.fullName);
  await expect(guest.remote.repositoryData(guest.scope,{...save(priv),commit:'a'.repeat(40),expectedRevision:1})).rejects.toThrow();
  const api = guest.service();
  guest.github.currentUser.mockResolvedValueOnce(admin);
  expect(await api.execute({...guest.scope,action:'list'})).toMatchObject({connectRequired:true,repositories:[]});
  const accepted = await api.execute({...guest.scope,action:'accept',repositoryIds:[priv.id]});
  expect(accepted.problems).toEqual([]);
  expect(guest.github.accept).toHaveBeenCalledWith(expect.objectContaining({login:user.login,invitationId:'415'}));
  expect(accepted.grants.find(g=>g.repositoryId===priv.id)?.accepted).toBe(true);
  const ready = await guest.service().execute({...guest.scope,action:'setup',repositoryIds:[pub.id,priv.id,notes.id]});
  expect(ready.problems).toEqual([{repositoryId:notes.id,reason:'unavailable'}]);
  expect(Object.keys(ready.local)).toEqual([pub.id,priv.id]);
  expect(guest.provision).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(await host.remote.repositoryData(scope))).not.toContain(guest.dir);
  const removed = await host.service().execute({...scope,action:'revoke',target:{memberId:guest.scope.expectedMemberId},repositoryIds:[priv.id,pub.id]});
  expect(host.github.revoke).toHaveBeenCalledTimes(1);
  expect(removed.grants.map(g=>g.status)).toEqual(['existing','removed']);
  expect((await api.execute({...guest.scope,action:'list'})).repositories.map(r=>r.id)).toEqual([pub.id]);
});

it('blocks pending codes in main and at the coordinator while retaining earlier grant receipts',async()=>{
  const {host,scope,invite,service,serverStore,credential} = await fixture();
  const {inviteId} = await invite();
  const target = {inviteId};
  await expect(service.execute({...scope,action:'invite',user,target,choices,confirmed:true} as never)).rejects.toThrow();
  const key = randomUUID();
  const reserve = {action:'reserve' as const,repositoryId:priv.id,target,user,key,access:'write' as const,expectedRevision:1};
  await expect(host.remote.repositoryData(scope,reserve)).rejects.toThrow();
  expect(host.github.invite).not.toHaveBeenCalled();
  expect((await host.remote.repositoryData(scope)).grants).toEqual([]);
  // Simulate an existing receipt written by a previous coordinator.
  const prior = { repositoryId:priv.id,inviteId,key,access:'write',login:user.login,userId:user.id,
    invitationId:'458',status:'invited' };
  serverStore.db.prepare('INSERT INTO project_repository_access VALUES(?,?,?,?,?)')
    .run(scope.projectId,priv.id,inviteId,inviteId,JSON.stringify(prior));
  revokeTeamMemberInvite(serverStore.db,credential,inviteId);
  expect((await service.execute({...scope,action:'list'})).grants[0]).toMatchObject({inviteId,status:'invited'});
  const reviewed = await service.execute({...scope,action:'revoke',target,repositoryIds:[priv.id]});
  expect(reviewed.grants[0]?.status).toBe('manual');
  expect(host.github.revoke).not.toHaveBeenCalled();
});

it('rejects unauthorized and stale changes before contacting GitHub and isolates retries',async()=>{
  const {host,scope,invite,joinGuest,service,serverStore,credential} = await fixture();
  const code = await invite();
  const guest = await joinGuest(code);
  const memberId = guest.scope.expectedMemberId;
  const cmd = {...scope,action:'invite' as const,user,target:{memberId},choices,confirmed:true as const};
  await expect(service.execute({...cmd,confirmed:false} as never)).rejects.toThrow();
  await expect(service.execute({...cmd,expectedMemberId:randomUUID()})).rejects.toThrow();
  await expect(service.execute({...cmd,projectId:randomUUID()})).rejects.toThrow();
  await expect(service.execute({...cmd,user:{...user,id:'89'}})).rejects.toThrow();
  await expect(service.execute({...cmd,choices:[{...choices[1]!,access:'read'}]})).rejects.toThrow();
  await expect(service.execute({...scope,...save(priv)})).rejects.toThrow();
  await service.execute({...scope,...save(priv),rules:'New policy',expectedRevision:1});
  await expect(service.execute(cmd)).rejects.toThrow();
  revokeTeamMember(serverStore.db,credential,memberId);
  expect((await service.execute({...cmd,choices:choices.slice(0,1)})).problems).toHaveLength(1);
  expect(host.github.invite).not.toHaveBeenCalled();
});

it('knows the names of personal and company-managed GitHub accounts', () => {
  for (const name of ['demo-guest','a','bea_example','x'.repeat(39)]) expect(loginName(name)).toBe(true);
  for (const name of ['','-bea','bea-','_bea','bea_','bea example','bea/x','x'.repeat(40),null]) expect(loginName(name)).toBe(false);
});

it('asks GitHub for nothing when the service still waits for the confirmed account of the member', async () => {
  const {host,scope,invite,joinGuest,service} = await fixture();
  const target = {memberId:(await joinGuest(await invite())).scope.expectedMemberId};
  const reserve = vi.spyOn(host.remote,'repositoryData');
  const real = reserve.getMockImplementation() ?? TeamRemoteClient.prototype.repositoryData.bind(host.remote);
  for (const reason of [memberGithubMissing,memberGithubDiffers]) {
    reserve.mockImplementation(async (s,change,expected) => {
      if (change?.action === 'reserve') throw Error(reason);
      return real(s,change,expected);
    });
    const sent = await service.execute({...scope,action:'invite',user,target,choices:choices.slice(0,1),confirmed:true});
    expect(sent.problems).toEqual([{repositoryId:pub.id,reason}]);
  }
  expect(host.github.invite).not.toHaveBeenCalled();
});

it('recovers a lost coordinator acknowledgement after restart without a second GitHub invite', async () => {
  const { host, scope, invite, joinGuest, service } = await fixture();
  const guest = await joinGuest(await invite());
  const target = {memberId:guest.scope.expectedMemberId};
  const real = host.remote.repositoryData.bind(host.remote);
  const offline = vi.spyOn(host.remote,'repositoryData').mockImplementation(async (s,change,session) => {
    if (change?.action === 'finish') throw Error('disconnected');
    return real(s,change,session);
  });
  const pending = await service.execute({...scope,action:'invite',user,target,choices:choices.slice(1),confirmed:true});
  expect(pending.grants[0]?.status).toBe('pending');
  offline.mockRestore();
  const restarted = host.service();
  expect((await restarted.execute({...scope,action:'list'})).grants[0]?.status).toBe('invited');
  await restarted.execute({...scope,action:'revoke',target,repositoryIds:[priv.id]});
  expect(host.github.invite).toHaveBeenCalledTimes(1);
  expect(host.github.revoke).toHaveBeenCalledTimes(1);
});

it('retries a transient failure, never duplicates an invitation, and checks server revocation', async()=>{
  const {host,scope,invite,service,joinGuest,serverStore,credential} = await fixture();
  const code = await invite();
  const guest = await joinGuest(code);
  const memberId = guest.scope.expectedMemberId;
  const cmd = {...scope,action:'invite' as const,user,target:{memberId},choices:choices.slice(1),confirmed:true as const};
  host.github.invite.mockRejectedValueOnce(Error('simulated outage'));
  expect((await service.execute(cmd)).grants[0]?.status).toBe('failed');
  await Promise.all([service.execute(cmd),service.execute(cmd)]);
  expect(host.github.invite).toHaveBeenCalledTimes(2);
  await expect(service.execute({...scope,action:'disconnect',repositoryId:priv.id,expectedRevision:1})).rejects.toThrow();
  revokeTeamMember(serverStore.db,credential,memberId);
  await expect(guest.service().execute({...guest.scope,action:'list'})).rejects.toThrow();
  expect(host.github.revoke).not.toHaveBeenCalled();
  await service.execute({...scope,action:'revoke',target:{memberId},repositoryIds:[priv.id]});
  expect(host.github.revoke).toHaveBeenCalledTimes(1);
});

it('keeps a device selection pinned across restart and invalidates it on policy, identity or origin changes', async () => {
  const {host,scope,service} = await fixture();
  const folder = join(host.dir,'copy');
  mkdirSync(folder);
  const git = (...args:string[])=>execFileSync('git',['-c','user.name=Synthetic','-c','user.email=test@example.invalid',
    '-c','core.hooksPath='+(process.platform==='win32'?'NUL':'/dev/null'),...args],{cwd:folder,windowsHide:true,encoding:'utf8',
      env:{...process.env,GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();
  git('init','-q','--initial-branch=main');
  git('commit','--allow-empty','-qm','Initial');
  git('remote','add','origin','https://github.com/'+pub.fullName+'.git');
  const commit = git('rev-parse','HEAD');
  host.github.branchHead.mockResolvedValue(commit);
  host.provision.mockResolvedValue({path:folder,commit});
  await service.execute({...scope,...save(pub),expectedRevision:1});
  const linked = await service.execute({...scope,action:'setup',repositoryIds:[pub.id]});
  expect(linked.local[pub.id]?.commit).toBe(commit);
  expect(linked.activeId).toBeUndefined();
  const selected = await service.execute({...scope,action:'use',repositoryId:pub.id,expectedRevision:2});
  expect(selected.activeId).toBe(pub.id);
  expect((await host.service().selected(scope,true))?.repo.fullName).toBe(pub.fullName);
  host.github.currentUser.mockResolvedValueOnce(user);
  await expect(service.selected(scope,true)).rejects.toThrow();
  git('remote','set-url','origin','https://github.com/'+priv.fullName+'.git');
  await expect(service.selected(scope,true)).rejects.toThrow();
  git('remote','set-url','origin','https://github.com/'+pub.fullName+'.git');
  mkdirSync(join(folder,'notes'));
  writeFileSync(join(folder,'notes','private.md'),'Internal test');
  git('add','--','notes/private.md');
  git('commit','-qm','Note');
  expect((await service.execute({...scope,action:'preview',repositoryId:pub.id})).preview)
    .toMatchObject({allowed:false,reason:'private',files:[]});
  await expect(service.selected(scope,true)).rejects.toThrow();
  await service.execute({...scope,...save(pub),expectedRevision:2,rules:'New rules'});
  expect((await service.execute({...scope,action:'list'})).activeId).toBeUndefined();
  await expect(service.selected(scope,true)).rejects.toThrow();
},30_000);

it('does not trust coordinator invitations as proof of the right to remove a GitHub collaborator',async()=>{
  const {host,scope,service,invite,joinGuest} = await fixture();
  const guest = await joinGuest(await invite()),key=randomUUID();
  const target={memberId:guest.scope.expectedMemberId};
  await host.remote.repositoryData(scope,{action:'reserve',repositoryId:priv.id,target,user,
    key,access:'write',expectedRevision:1});
  await host.remote.repositoryData(scope,{action:'finish',key,repositoryId:priv.id,status:'invited',invitationId:'647'});
  const manual = await service.execute({...scope,action:'revoke',target,repositoryIds:[priv.id]});
  expect(manual.grants[0]?.status).toBe('manual');
  expect(host.github.revoke).not.toHaveBeenCalled();
  const forgotten=await service.execute({...scope,action:'forget',target,repositoryIds:[priv.id]});
  expect(forgotten.grants).toEqual([]);
});

it('rejects credentials, unsafe patterns and ambiguous Git references in project policy',()=>{
  const base = {...priv,commit:'a'.repeat(40),revision:1,rules:'Only server features',privatePaths:[]};
  expect(checkedPolicy(base)).toEqual(base);
  for(const delta of [{rules:'Bearer '+'a'.repeat(24)},{rules:'x'.repeat(2001)},{privatePaths:['../.git']},
    {privatePaths:['C:/repo']},{privatePaths:['*.[a]']},{fullName:'user:secret@example.com/repo'},
    {defaultBranch:'../main'},{fullName:'user/..'}]) expect(()=>checkedPolicy({...base,...delta})).toThrow();
});
