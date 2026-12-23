import { expect, it } from 'vitest';
import { ProjectGitHub } from '../../src/main/project-github';
import { revokeTeamMember } from '../../src/main/team-workspace';
import { fixture, save } from './project-repository-fixture';
import { simulatedGitHub } from './simulated-github';

const game = { id: '501', fullName: 'demo-owner/game', ownerType: 'User', defaultBranch: 'main', visibility: 'private' } as const;
const notes = { ...game, id: '502', fullName: 'demo-owner/notes' };

/** Two people, a game that everybody needs and a notes archive for chosen people. The real desktop and service code runs on a simulated GitHub. */
async function team() {
  const github = simulatedGitHub([{ id: 12, login: 'demo-owner' }, { id: 21, login: 'demo-guest' }, { id: 22, login: 'other-account' }],
    [game, notes].map(repo => ({ id: Number(repo.id), name: repo.fullName, owner: 'User', visibility: 'private', roles: { 'demo-owner': 'admin' } })));
  const signedIn: Record<string, string> = { Host: 'demo-owner', Bea: 'demo-guest' };
  const all = await fixture(name => { const api = github.as(() => signedIn[name]!); return new ProjectGitHub(api, api); });
  const { scope, host, service } = all;
  for (const repo of [game, notes]) await service.execute({ ...scope, ...save(repo) });
  await service.execute({ ...scope, action: 'plan', repositoryId: game.id, need: 'required', access: 'write', people: [], expectedRevision: 0 });
  await service.execute({ ...scope, action: 'plan', repositoryId: notes.id, need: 'private', access: 'write', people: [], expectedRevision: 0 });
  const bea = await all.joinGuest(await all.invite(), 'Bea');
  const target = { memberId: bea.scope.expectedMemberId };
  const share = async (ids: string[], apart = ids) => host.service().execute({ ...scope, action: 'invite', target, confirmed: true, apart,
    user: { login: 'demo-guest', id: '21' }, choices: ids.map(repositoryId => ({ repositoryId, revision: 1, access: 'write', plan: 1 })) });
  const owner = (action: 'list' | 'check' = 'list', repositoryId: string = game.id) =>
    host.service().execute({ ...scope, ...(action === 'check' ? { action, repositoryId } : { action }) });
  const guest = (command: { action: 'list' } | { action: 'check'; repositoryId: string } | { action: 'accept' | 'setup'; repositoryIds: string[] } = { action: 'list' }) =>
    bea.service().execute({ ...bea.scope, ...command });
  const seen = async (view: ReturnType<typeof owner>, id: string = game.id) => (await view).grants.find(row => row.repositoryId === id)?.state;
  const invites = () => github.writes.filter(line => line.startsWith('demo-owner PUT'));
  return { ...all, github, signedIn, bea, target, share, owner, guest, seen, invites };
}

it('leads from joining to a working copy in separate, visible steps', async () => {
  const { github, share, owner, guest, seen, invites } = await team();
  expect(await guest()).toMatchObject({ waiting: 1, repositories: [] });
  expect(github.writes).toEqual([]);
  await expect(share([game.id], [])).rejects.toThrow();
  expect((await share([game.id])).problems).toEqual([]);
  expect(await seen(owner())).toBe('invited');
  expect((await guest()).own).toEqual({ [game.id]: { state: 'invited' } });
  // The archive stays unnamed for the member until the owner shares it.
  expect(JSON.stringify(await guest())).not.toContain('notes');
  await guest({ action: 'accept', repositoryIds: [game.id] });
  expect((await guest()).own).toEqual({ [game.id]: { state: 'setup' } });
  expect(await seen(owner())).toBe('invited');
  expect(await seen(owner('check'))).toBe('connected');
  await guest({ action: 'setup', repositoryIds: [game.id] });
  expect((await guest()).own).toEqual({ [game.id]: { state: 'connected' } });
  expect(invites()).toHaveLength(1);
});

it('recognizes an acceptance in the browser on another device', async () => {
  const { github, share, guest, seen, owner } = await team();
  await share([game.id]);
  await github.as(() => 'demo-guest')('PATCH', 'user/repository_invitations/' + github.invitations[0]!.id);
  expect((await guest()).own?.[game.id]?.state).toBe('invited');
  expect((await guest({ action: 'check', repositoryId: game.id })).own?.[game.id]).toMatchObject({ state: 'setup', permission: 'write' });
  expect(await seen(owner('check'))).toBe('connected');
});

it('sends one invitation when the owner confirms twice, also with one that exists on GitHub already', async () => {
  const { github, share, invites, owner, seen } = await team();
  await Promise.all([share([game.id]), share([game.id])]);
  await share([game.id]);
  expect(invites()).toHaveLength(1);
  // Sent by hand on GitHub before anybody used Branchloom for it.
  await github.as(() => 'demo-owner')('PUT', 'repos/demo-owner/notes/collaborators/demo-guest', {});
  const adopted = await share([notes.id]);
  expect(adopted.grants.find(row => row.repositoryId === notes.id)).toMatchObject({ status: 'untracked', state: 'invited' });
  expect(invites()).toHaveLength(2);
  expect(github.invitations).toHaveLength(2);
  expect(await seen(owner('check', notes.id), notes.id)).toBe('invited');
});

it('names nothing to another GitHub account and keeps the invitation for the right one', async () => {
  const { signedIn, share, guest } = await team();
  await share([game.id]);
  signedIn.Bea = 'other-account';
  const wrong = await guest();
  expect(wrong).toMatchObject({ connectRequired: true, repositories: [], own: {} });
  expect(JSON.stringify(wrong)).not.toContain(game.fullName);
  expect((await guest({ action: 'accept', repositoryIds: [game.id] })).problems).toHaveLength(1);
  signedIn.Bea = 'demo-guest';
  expect((await guest()).own?.[game.id]?.state).toBe('invited');
});

it('survives an outage, a refusal and a withdrawal and never takes away rights by itself', async () => {
  const { github, share, owner, guest, seen, target, scope, host, serverStore, credential, invites } = await team();
  github.setOffline(true);
  await expect(share([game.id])).rejects.toThrow();
  github.setOffline(false);
  await share([game.id]);
  await github.as(() => 'demo-guest')('DELETE', 'user/repository_invitations/' + github.invitations[0]!.id);
  expect(await seen(owner('check'))).toBe('missing');
  await host.service().execute({ ...scope, action: 'revoke', target, repositoryIds: [game.id] });
  await share([game.id]);
  expect(invites()).toHaveLength(2);
  await guest({ action: 'accept', repositoryIds: [game.id] });
  await owner('check');
  github.setOffline(true);
  await expect(owner('check')).rejects.toThrow();
  expect(await seen(owner())).toBe('connected');
  github.setOffline(false);
  revokeTeamMember(serverStore.db, credential, target.memberId);
  await owner();
  expect(github.repos[0]!.roles).toEqual({ 'demo-owner': 'admin', 'demo-guest': 'write' });
  await host.service().execute({ ...scope, action: 'revoke', target, repositoryIds: [game.id] });
  expect(github.repos[0]!.roles).toEqual({ 'demo-owner': 'admin' });
});
