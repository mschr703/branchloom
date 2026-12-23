import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { revokeTeamMember, changeTeamMemberRole } from '../../src/main/team-workspace';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { RepoPlan, RepoRequest } from '../../src/shared/project-repositories';
import { fixture, notes, priv, pub, save, user } from './project-repository-fixture';

const org = { id: '104', fullName: 'example-team/game', ownerType: 'Organization', defaultBranch: 'main', visibility: 'private' } as const;
type Plan = Extract<RepoRequest, { action: 'plan' }>;
const plan = (repositoryId: string, change: Partial<Plan> = {}) =>
  ({ action: 'plan' as const, repositoryId, need: 'required' as const, access: 'write' as const, people: [], expectedRevision: 0, ...change });

async function team(role?: 'viewer' | 'developer' | 'planner') {
  const all = await fixture();
  const guest = await all.joinGuest(await all.invite(role));
  const { host, scope, service } = all;
  const memberId = guest.scope.expectedMemberId;
  const give = (repositoryId: string, more: object = {}, access: 'read' | 'write' = 'write') => service.execute({ ...scope, action: 'invite',
    user, target: { memberId }, choices: [{ repositoryId, revision: 1, access }], confirmed: true, ...more });
  const change = (id: string, more?: Partial<Plan>) => service.execute({ ...scope, ...plan(id, more) });
  const list = () => host.service().execute({ ...scope, action: 'list' });
  // What an app sends that was built before anybody could choose a rule.
  const older = (repositoryId: string, access: 'read' | 'write' = 'write') => host.remote.repositoryData(scope,
    { action: 'reserve', repositoryId, target: { memberId }, user, access, key: randomUUID(), expectedRevision: 1 });
  return { ...all, guest, memberId, give, change, list, older };
}

it('changes nothing for a project until somebody chooses a rule', async () => {
  const { host, guest, memberId, give, list } = await team();
  expect((await list()).plans).toEqual([]);
  expect((await guest.service().execute({ ...guest.scope, action: 'list' }))).toMatchObject({ repositories: [], plans: [], waiting: 0 });
  const sent = await give(priv.id);
  expect(sent.problems).toEqual([]);
  expect(sent.grants).toMatchObject([{ memberId, repositoryId: priv.id, status: 'invited' }]);
  expect(host.github.invite).toHaveBeenCalledOnce();
});

it('keeps the rule across a restart and when an older app saves the working rules', async () => {
  const { host, scope, memberId, change, list } = await team();
  const saved = await change(notes.id, { need: 'private', people: [memberId] });
  const kept: RepoPlan = { repositoryId: notes.id, need: 'private', access: 'write', people: [memberId], revision: 1 };
  expect(saved.plans).toEqual([kept]);
  // The working copy that everybody selected belongs to the repository revision. A rule must not void it.
  expect(saved.repositories.map(repo => repo.revision)).toEqual([1, 1, 1]);
  await host.remote.repositoryData(scope, { ...save(notes), rules: 'Written by an older app', expectedRevision: 1, commit: 'b'.repeat(40) });
  const after = await list();
  expect(after.plans).toEqual([kept]);
  expect(after.repositories.find(repo => repo.id === notes.id)?.rules).toBe('Written by an older app');
  await expect(change(notes.id, { need: 'optional' })).rejects.toThrow();
  expect((await change(notes.id, { need: 'optional', expectedRevision: 1 })).plans).toEqual([{ ...kept, need: 'optional', people: [], revision: 2 }]);
});

it('forgets the rule together with the repository, so a new connection starts without one', async () => {
  const { host, scope, service, change, list } = await team();
  await change(notes.id);
  await service.execute({ ...scope, action: 'disconnect', repositoryId: notes.id, expectedRevision: 1 });
  await host.service().execute({ ...scope, ...save(notes) });
  expect((await list()).plans).toEqual([]);
});

it('accepts a rule only from the owner, for people who may read the code and with rights that GitHub can give', async () => {
  const { guest, invite, joinGuest, memberId, change, host, scope } = await team('viewer');
  const planner = await joinGuest(await invite('planner'), 'Planner');
  await expect(guest.service().execute({ ...guest.scope, ...plan(pub.id) })).rejects.toThrow();
  for (const more of [{ need: 'everyone' as never }, { access: 'admin' as never }, { people: [memberId] },
    { need: 'private' as const, people: [randomUUID()] }, { need: 'private' as const, people: [memberId, memberId] },
    { need: 'private' as const, people: [planner.scope.expectedMemberId] }, { need: 'private' as const, people: [scope.expectedMemberId] },
    // GitHub knows no read-only access here, so a rule must not promise it.
    { access: 'read' as const },
    // This person may only read. Writing is all that GitHub offers, so nothing can be planned for them.
    { need: 'private' as const, people: [memberId] }]) await expect(change(priv.id, more), JSON.stringify(more)).rejects.toThrow();
  expect((await host.remote.repositoryData(scope)).plans).toEqual([]);
  expect((await change(pub.id, { access: 'read', need: 'private', people: [memberId] })).plans).toHaveLength(1);
});

it('never lets joining, a rule or a restart send a GitHub invitation', async () => {
  const { host, scope, memberId, guest, change, list, invite, joinGuest } = await team();
  await change(priv.id);
  await change(notes.id, { need: 'private', people: [memberId] });
  const late = await joinGuest(await invite(), 'Later');
  await late.service().execute({ ...late.scope, action: 'list' });
  await guest.service().execute({ ...guest.scope, action: 'list' });
  await list();
  for (const app of [host, guest, late]) expect(app.github.invite).not.toHaveBeenCalled();
  expect((await host.remote.repositoryData(scope)).grants).toEqual([]);
});

it('tells a member how many required repositories are missing, never which ones exist', async () => {
  const { guest, memberId, change, give } = await team();
  await change(priv.id);
  await change(notes.id, { need: 'private', people: [memberId] });
  await change(pub.id, { need: 'optional' });
  const raw = await guest.remote.repositoryData(guest.scope);
  expect(raw).toMatchObject({ repositories: [], plans: [], waiting: 1 });
  expect(raw.people).toBeUndefined();
  const view = await guest.service().execute({ ...guest.scope, action: 'list' });
  expect(view.waiting).toBe(1);
  for (const text of [raw, view].map(value => JSON.stringify(value))) for (const repo of [pub, priv, notes]) {
    expect(text).not.toContain(repo.fullName);
    expect(text).not.toContain('"' + repo.id + '"');
  }
  await give(notes.id, { apart: [] });
  const known = await guest.service().execute({ ...guest.scope, action: 'list' });
  // Who else was chosen stays with the owner.
  expect(known).toMatchObject({ waiting: 1, plans: [{ repositoryId: notes.id, need: 'private', people: [] }] });
  await give(priv.id, { apart: [priv.id] });
  expect((await guest.service().execute({ ...guest.scope, action: 'list' })).waiting).toBe(0);
});

it('does not report missing repositories to someone who only plans', async () => {
  const { guest, change } = await team('planner');
  await change(pub.id, { access: 'read' });
  expect(await guest.remote.repositoryData(guest.scope)).toMatchObject({ repositories: [], waiting: 0 });
});

it('asks for a separate confirmation before a private repository goes to a person nobody had chosen', async () => {
  const { host, memberId, change, give, older, list } = await team();
  await change(notes.id, { need: 'private' });
  await expect(give(notes.id)).rejects.toThrow();
  await expect(give(notes.id, { apart: [priv.id] })).rejects.toThrow();
  await expect(older(notes.id)).rejects.toThrow();
  // A repository that GitHub keeps private stays private when everybody needs it.
  await change(priv.id);
  await expect(give(priv.id)).rejects.toThrow();
  expect(host.github.invite).not.toHaveBeenCalled();
  expect((await list()).grants).toEqual([]);
  const sent = await give(notes.id, { apart: [notes.id] });
  expect(sent.problems).toEqual([]);
  expect(sent.grants).toMatchObject([{ memberId, repositoryId: notes.id, status: 'invited' }]);
  expect(sent.plans?.find(row => row.repositoryId === notes.id)?.people).toEqual([]);
  // An older app already asks the owner once for this person and keeps working for repositories that everybody needs.
  expect((await older(priv.id)).grants).toHaveLength(2);
});

it('needs no extra confirmation for a chosen person and for public code', async () => {
  const { host, memberId, change, give } = await team();
  await change(notes.id, { need: 'private', people: [memberId] });
  await change(pub.id);
  expect((await give(notes.id)).problems).toEqual([]);
  expect((await give(pub.id)).problems).toEqual([]);
  expect(host.github.invite).toHaveBeenCalledTimes(2);
});

it('never gives more than the rule allows, in this app and in an older one', async () => {
  const { host, scope, service, memberId, change, give, older } = await team();
  host.github.repository.mockImplementation(async slug => ({ ...[pub, priv, notes, org].find(repo => repo.fullName === slug)!,
    canRead: true, canAdmin: true, canWrite: true }) as never);
  await service.execute({ ...scope, ...save(org) });
  await change(org.id, { access: 'read', need: 'private', people: [memberId] });
  await expect(give(org.id)).rejects.toThrow();
  await expect(older(org.id)).rejects.toThrow();
  expect(host.github.invite).not.toHaveBeenCalled();
  expect((await give(org.id, {}, 'read')).problems).toEqual([]);
  expect(host.github.invite).toHaveBeenCalledWith(expect.objectContaining({ id: org.id }), user, 'read');
});

it('answers a second confirmation with the first invitation and never raises it', async () => {
  const { host, change, give, memberId } = await team();
  await change(notes.id, { need: 'private', people: [memberId] });
  const [one, two] = await Promise.all([give(notes.id), give(notes.id)]);
  const again = await give(notes.id);
  for (const view of [one, two, again]) expect(view.problems).toEqual([]);
  expect(again.grants).toMatchObject([{ status: 'invited', repositoryId: notes.id }]);
  expect(host.github.invite).toHaveBeenCalledOnce();
  await give(pub.id, {}, 'read');
  expect((await give(pub.id)).problems).toEqual([{ repositoryId: pub.id, reason: 'failed' }]);
  expect(host.github.invite).toHaveBeenCalledTimes(2);
});

it('refuses an invitation when the rule changed after the review', async () => {
  const { host, scope, change, give, memberId, older } = await team();
  await change(notes.id, { need: 'private', people: [memberId] });
  const reviewed = { choices: [{ repositoryId: notes.id, revision: 1, access: 'write', plan: 1 }] };
  await change(notes.id, { need: 'private', expectedRevision: 1 });
  await expect(give(notes.id, { ...reviewed, apart: [notes.id] })).rejects.toThrow();
  // The service decides as well, should the rule change in the very last moment.
  await expect(host.remote.repositoryData(scope, { action: 'reserve', repositoryId: notes.id, target: { memberId }, user, access: 'write',
    key: randomUUID(), expectedRevision: 1, expectedPlan: 1, apart: true })).rejects.toThrow();
  await expect(older(notes.id)).rejects.toThrow();
  expect(host.github.invite).not.toHaveBeenCalled();
});

it('leaves GitHub rights alone when a rule or a role changes and when a person leaves the selection', async () => {
  const { host, scope, serverStore, credential, guest, memberId, change, give, list } = await team();
  await change(notes.id, { need: 'private', people: [memberId] });
  await give(notes.id);
  const grants = (await list()).grants;
  await change(notes.id, { need: 'private', expectedRevision: 1 });
  expect((await list()).grants).toEqual(grants);
  expect((await guest.remote.repositoryData(guest.scope)).repositories).toHaveLength(1);
  changeTeamMemberRole(serverStore.db, { credential, memberId, role: 'planner', expectedRevision: 0, mutationId: randomUUID() });
  const planning = await host.remote.repositoryData(scope);
  expect(planning.grants).toHaveLength(1);
  expect(planning.people).toEqual([]);
  revokeTeamMember(serverStore.db, credential, memberId);
  expect((await list()).grants).toHaveLength(1);
  expect(host.github.revoke).not.toHaveBeenCalled();
});

it('shows the owner who may read the code and drops people who left from the selection', async () => {
  const { host, scope, serverStore, credential, memberId, invite, joinGuest, change } = await team();
  const reader = await joinGuest(await invite('viewer'), 'Ada');
  await joinGuest(await invite('planner'), 'Planner');
  await change(notes.id, { need: 'private', people: [memberId] });
  expect((await host.remote.repositoryData(scope)).people).toEqual([
    { id: reader.scope.expectedMemberId, displayName: 'Ada', write: false }, { id: memberId, displayName: 'Guest', write: true }]);
  revokeTeamMember(serverStore.db, credential, memberId);
  const left = await host.remote.repositoryData(scope);
  expect(left.people).toHaveLength(1);
  expect(left.plans).toMatchObject([{ people: [] }]);
});

it('sends no rule to a service that would drop it', async () => {
  const { host, change, list } = await team();
  const real = TeamRemoteClient.prototype.repositoryData.bind(host.remote);
  const sent = vi.spyOn(host.remote, 'repositoryData').mockImplementation(async (scope, command, session) => {
    const { plans, people, waiting, ...row } = await real(scope, command, session);
    return row;
  });
  expect(await list()).not.toHaveProperty('plans');
  await expect(change(notes.id)).rejects.toThrow();
  expect(sent.mock.calls.every(([, command]) => command?.action !== 'plan')).toBe(true);
});
