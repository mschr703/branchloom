import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { grantStanding, ownStanding } from '../../src/main/project-repository-access';
import type { StoredGrant } from '../../src/main/project-repository-data';
import type { RepoPermission } from '../../src/shared/project-repositories';
import { admin, fixture, notes, priv, pub, user } from './project-repository-fixture';

const grant: StoredGrant = { repositoryId: '102', key: randomUUID(), userId: '21', login: 'demo-guest', memberId: randomUUID(),
  access: 'write', status: 'invited', invitationId: '415' };
const seen = (permission: RepoPermission, invited = false) => ({ permission, invited, checkedAt: '2026-12-23T08:00:00.000Z' });

it('separates granting, accepting and actual access without inventing any of them', () => {
  const state = (change: Partial<StoredGrant>, check?: ReturnType<typeof seen>) => grantStanding({ ...grant, ...change }, check).state;
  expect(state({})).toBe('invited');
  expect(state({ status: 'existing', invitationId: null })).toBe('connected');
  // GitHub answered without a new invitation. Either an older one is open or the access is already there.
  expect(state({ status: 'untracked' })).toBe('invited');
  expect(state({ status: 'untracked', invitationId: null })).toBe('connected');
  for (const status of ['pending', 'failed'] as const) expect(state({ status, invitationId: null })).toBe('missing');
  // Nobody knows what is left on GitHub here until somebody looks.
  expect(state({ status: 'manual' })).toBeUndefined();
  expect(state({ status: 'removed' }, seen('write'))).toBeUndefined();
  expect(state({ status: 'manual' }, seen('write'))).toBe('connected');
  expect(state({}, seen('write'))).toBe('connected');
  expect(state({}, seen('none', true))).toBe('invited');
  expect(state({}, seen('none'))).toBe('missing');
  expect(state({ status: 'existing', invitationId: null }, seen('none'))).toBe('missing');
  // Reading is less than what was granted, so the row must not claim that everything is in place.
  expect(grantStanding(grant, seen('read'))).toEqual({ state: 'missing', permission: 'read', checkedAt: '2026-12-23T08:00:00.000Z' });
  expect(state({ access: 'read' }, seen('read'))).toBe('connected');
});

it('tells the own device what is left to do', () => {
  const own = (more: object) => ownStanding({ owner: false, grant, accepted: false, local: false, ...more }).state;
  expect(own({})).toBe('invited');
  expect(own({ accepted: true })).toBe('setup');
  expect(own({ accepted: true, local: true })).toBe('connected');
  expect(own({ check: seen('write') })).toBe('setup');
  expect(own({ accepted: true, local: true, check: seen('none') })).toBe('missing');
  expect(own({ owner: true, grant: undefined })).toBe('setup');
  expect(own({ owner: true, grant: undefined, local: true })).toBe('connected');
  expect(own({ owner: true, grant: undefined, local: true, check: seen('none') })).toBe('missing');
});

async function invited() {
  const all = await fixture();
  const guest = await all.joinGuest(await all.invite());
  const target = { memberId: guest.scope.expectedMemberId };
  await all.service.execute({ ...all.scope, action: 'invite', user, target, confirmed: true, choices: [
    { repositoryId: pub.id, revision: 1, access: 'read' }, { repositoryId: priv.id, revision: 1, access: 'write' }] });
  const look = (id = priv.id) => all.host.service().execute({ ...all.scope, action: 'check', repositoryId: id });
  const list = () => all.host.service().execute({ ...all.scope, action: 'list' });
  const mine = (action: 'list' | 'check' = 'list') => guest.service().execute({ ...guest.scope, ...(action === 'check'
    ? { action, repositoryId: priv.id } : { action }) });
  const row = (view: Awaited<ReturnType<typeof look>>, id = priv.id) => view.grants.find(item => item.repositoryId === id);
  return { ...all, guest, target, look, list, mine, row };
}

it('shows an acceptance on another device once somebody checks, and keeps the answer across a restart', async () => {
  const { host, guest, look, list, mine, row } = await invited();
  expect(row(await list())).toMatchObject({ state: 'invited' });
  expect(row(await list(), pub.id)).toMatchObject({ state: 'connected' });
  expect((await mine()).own).toMatchObject({ [priv.id]: { state: 'invited' }, [pub.id]: { state: 'setup' } });
  // Looking at the list never asks GitHub about other people.
  expect(host.github.access).not.toHaveBeenCalled();
  host.github.access.mockImplementation(async () => ({ permission: 'write', invited: false }));
  guest.github.access.mockImplementation(async () => ({ permission: 'write', invited: false }));
  const checked = await look();
  expect(checked.problems).toEqual([]);
  expect(row(checked)).toMatchObject({ state: 'connected', permission: 'write', checkedAt: expect.stringMatching(/^\d{4}-/) });
  expect(checked.own?.[priv.id]).toMatchObject({ state: 'setup', permission: 'write' });
  expect(host.github.access.mock.calls.map(call => call.slice(1))).toEqual([[admin, true], [{ id: user.id, login: user.login }, false]]);
  expect(row(await list())).toEqual(row(checked));
  expect((await mine('check')).own?.[priv.id]).toMatchObject({ state: 'setup', permission: 'write' });
  expect(guest.github.access.mock.calls.map(call => call.slice(1))).toEqual([[user, true]]);
  expect((await mine()).own?.[priv.id]?.state).toBe('setup');
});

it('reports a declined invitation and lets the owner send a fresh one after withdrawing the old one', async () => {
  const { host, service, scope, target, look, list, row } = await invited();
  expect(row(await look())).toMatchObject({ state: 'missing', permission: 'none' });
  const send = () => service.execute({ ...scope, action: 'invite', user, target, confirmed: true,
    choices: [{ repositoryId: priv.id, revision: 1, access: 'write' }] });
  await send();
  expect(host.github.invite).toHaveBeenCalledTimes(2);
  await service.execute({ ...scope, action: 'revoke', target, repositoryIds: [priv.id] });
  await send();
  expect(host.github.invite).toHaveBeenCalledTimes(3);
  // The answer belonged to the old invitation.
  expect(row(await list())).toMatchObject({ state: 'invited' });
  expect(row(await list())).not.toHaveProperty('permission');
});

it('keeps the last known state and says so when GitHub does not answer', async () => {
  const { host, look, row } = await invited();
  host.github.access.mockImplementation(async () => ({ permission: 'write', invited: false }));
  await look();
  host.github.access.mockImplementation(async () => { throw Error('offline'); });
  const failed = await look();
  expect(failed.problems).toEqual([{ repositoryId: priv.id, reason: 'unchecked' }]);
  expect(row(failed)).toMatchObject({ state: 'connected', permission: 'write' });
});

it('does not credit one GitHub account with the rights of another', async () => {
  const { guest, mine } = await invited();
  guest.github.access.mockImplementation(async () => ({ permission: 'write', invited: false }));
  // The person switches the account while GitHub answers.
  guest.github.currentUser.mockResolvedValueOnce(user).mockResolvedValueOnce(admin);
  const view = await mine('check');
  expect(view.problems).toEqual([{ repositoryId: priv.id, reason: 'unchecked' }]);
  expect(view.own?.[priv.id]).toEqual({ state: 'invited' });
  guest.github.currentUser.mockResolvedValueOnce(admin);
  await expect(mine('check')).rejects.toThrow();
});

it('checks nothing that is not shared with the member', async () => {
  const { guest } = await invited();
  await expect(guest.service().execute({ ...guest.scope, action: 'check', repositoryId: notes.id })).rejects.toThrow();
  expect(guest.github.access).not.toHaveBeenCalled();
});

it('replaces an old refusal as soon as the member proves the access again', async () => {
  const { guest, mine } = await invited();
  expect((await mine('check')).own?.[priv.id]?.state).toBe('missing');
  const accepted = await guest.service().execute({ ...guest.scope, action: 'accept', repositoryIds: [priv.id] });
  expect(accepted.own?.[priv.id]).toEqual({ state: 'setup' });
  const ready = await guest.service().execute({ ...guest.scope, action: 'setup', repositoryIds: [priv.id] });
  expect(ready.own?.[priv.id]).toEqual({ state: 'connected' });
});
