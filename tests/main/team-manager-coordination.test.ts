import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { setTeamMemberCodeAccess } from '../../src/main/coordinator-runtime';
import { StudioStore } from '../../src/main/store';
import * as bases from '../../src/main/team-agent-base';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { teamCoordinationBlocker } from '../../src/main/team-coordination';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { recoverTeamMemberReports } from '../../src/main/team-member-report-recovery';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { PlannerExecutor } from '../../src/main/workflow-planner';
import { MANAGER_CODE_HIDDEN, type TeamManagerProof } from '../../src/shared/team-manager-coordination';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-'));
  const checkout = join(root, 'host');
  mkdirSync(checkout);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=disabled-hooks', ...args],
    { cwd: checkout, windowsHide: true, timeout: 5000 });
  git('init', '-q');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'base');
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Test', path: checkout }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Demo', ownerName: 'Owner', projectId });
  const workspaceId = owner.workspaceId;
  const scope = { projectId, workspaceId };
  const make = (name: string) => {
    const login = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, workspaceId, 'developer').secret, name);
    setTeamCapabilityGrant(store.db, owner.credential, projectId, login.member.id, 'start_agent', true);
    return login;
  };
  const guest = make('Guest'), peer = make('Peer');
  const card = (title: string) => store.createCard({ title, projectId, columnId, description: 'stockLookup privateBrief' }).id;
  const a = card('Shop'), b = card('Inventory');
  const execute = vi.fn<PlannerExecutor>(async ({ outputPath }) => {
    writeFileSync(outputPath, JSON.stringify({ proposals: [{ cardIds: [a, b], relation: 'data' }] }));
  });
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, execute);
  cleanup.push(async () => { await server.close(); store.close(); rmSync(root, { force: true, recursive: true }); });
  const coordinatorUrl = await server.start();
  const client = (memberId: string, credential: string) => new TeamRemoteClient({
    get: async () => ({ workspaceId, coordinatorUrl, memberId, credential }),
  } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  const host = client(owner.owner.id, owner.credential);
  const one = client(guest.member.id, guest.credential), two = client(peer.member.id, peer.credential);
  const check = { kind: 'json-fields' as const, mappingCardId: a, recordsCardId: b, mappingFile: 'shop.json', recordsFile: 'inventory.json' };
  const save = { ...scope, cardId: a, cardIds: [a, b], groupId: null, expectedRevision: 0, expectedMessages: 0,
    expectedCards: { [a]: 0, [b]: 0 }, check, agreement: 'Agree on field names.' };
  const start = async (agent: TeamRemoteClient, cardId: string) => {
    const deviceId = randomUUID();
    const res = await agent.reserveMemberRun({ ...scope, cardId, expectedRevision: 0, deviceId, mutationId: randomUUID(), coordinationVersion: 1 });
    const target = { ...scope, deviceId, runId: res.run.id };
    expect((await agent.claimMemberRun({ ...target, coordination: res.coordination })).claimed).toBe(true);
    return target;
  };
  const status = async () => (await host.teamManagerCoordination(scope)).groups[0]!;
  const join_ = (role: 'planner' | 'admin') => {
    const login = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, workspaceId, role).secret, role);
    return { id: login.member.id, remote: client(login.member.id, login.credential) };
  };
  return { scope, host, one, two, store, guest, owner, coordinatorUrl, save, a, b, execute, start, status, git, join: join_ };
}

it('shares a fixed connection point with both cards, blocking only this pair in a legacy overview', async () => {
  const { host, coordinatorUrl, owner, scope, save, one, two, a, b, status, join } = await fixture();
  const point = { x: 12, y: 3, z: 0, heading: 90, width: 4, height: 7, unit: 'm' as const };
  const check = { ...save.check, kind: 'join-point' as const, point };
  const saved = await host.saveTeamCoordination({ ...save, check });
  expect(saved.group?.revision).toBe(1);
  for (const [member, cardId] of [[one, a], [two, b]] as const) {
    const data = await member.teamCoordination({ ...scope, cardId });
    expect(data.group?.check).toEqual(check);
  }
  expect((await status()).check).toEqual(check);
  expect((await join('planner').remote.teamManagerCoordination(scope)).groups[0]!.check).toBeUndefined();
  const old = await fetch(coordinatorUrl + '/v1/projects/' + scope.projectId + '/manager/coordination', {
    headers: { Authorization: 'Bearer ' + owner.credential },
  });
  const overview = await old.json() as { groups: Record<string, unknown>[] };
  expect(overview.groups[0]).toMatchObject({ state: 'blocked', locked: true });
  expect(overview.groups[0]).not.toHaveProperty('check');
  const reserve = await fetch(coordinatorUrl + '/v1/projects/' + scope.projectId + '/cards/' + a + '/member-runs', {
    method: 'POST', headers: { Authorization: 'Bearer ' + owner.credential, 'Content-Type': 'application/json' },
    body: JSON.stringify({ coordinationVersion: 1, expectedRevision: 0, mutationId: randomUUID(), deviceId: randomUUID() }),
  });
  expect(reserve.ok).toBe(false);
  expect((await status()).runs.every(run => run.runId === null)).toBe(true);
  await expect(host.saveTeamCoordination({ ...save, check, groupId: saved.group!.id })).rejects.toThrow();
});

it('keeps recommendations read-only and binds paid analysis and approval to distinct live permissions', async () => {
  const { host, one, store, scope, save, b, execute } = await fixture();
  const agent = store.saveAgent({ kind: 'codex', command: process.execPath, name: 'Manager', args: [], enabled: true, model: null });
  const settings = await host.saveTeamManagerSettings({ workspaceId: scope.workspaceId, agentId: agent.id, expectedRevision: 0,
    model: null, effort: null, initiative: 'attentive' });
  const request = { ...scope, expectedManagerId: agent.id, expectedManagerRevision: settings.revision };
  expect(await one.teamManagerCoordination(scope)).toMatchObject({ canAnalyze: false, canManage: false, groups: [] });
  await expect(one.analyzeTeamCoordination(request)).rejects.toMatchObject({ status: 403 });
  await expect(one.saveTeamCoordination(save)).rejects.toMatchObject({ status: 403 });
  await expect(host.analyzeTeamCoordination({ ...request, expectedManagerRevision: 2 })).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
  expect(await host.analyzeTeamCoordination(request)).toMatchObject([{ source: 'manager', cardIds: save.cardIds }]);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]![0].stdin).not.toContain('privateBrief');
  expect((await host.teamManagerCoordination(scope)).groups).toEqual([]);
  await expect(host.saveTeamCoordination({ ...save, expectedMessages: undefined })).rejects.toThrow();
  await expect(host.saveTeamCoordination({ ...save, check: { ...save.check, mappingFile: '../unsafe.json' } })).rejects.toThrow();
  store.db.prepare('UPDATE cards SET completed_at = ? WHERE id = ?').run(new Date().toISOString(), b);
  await expect(host.saveTeamCoordination(save)).rejects.toThrow();
});

it('negotiates manager direction in one request and preserves the exact earlier shape for older apps', async () => {
  const { host, store, scope, owner, coordinatorUrl, a, b, execute } = await fixture();
  const agent = store.saveAgent({ kind: 'codex', command: process.execPath, name: 'Manager', args: [], enabled: true, model: null });
  const settings = await host.saveTeamManagerSettings({ workspaceId: scope.workspaceId, agentId: agent.id, expectedRevision: 0,
    model: null, effort: null, initiative: 'attentive' });
  execute.mockImplementation(async ({ outputPath }) => {
    writeFileSync(outputPath, JSON.stringify({ proposals: [{ cardIds: [b, a], relation: 'order' }] }));
  });
  const body = { workspaceId: scope.workspaceId, expectedManagerId: agent.id, expectedManagerRevision: settings.revision };
  const hints = await host.analyzeTeamCoordination({ ...scope, ...body, expectedMemberId: owner.owner.id });
  expect(execute).toHaveBeenCalledOnce();
  expect(execute.mock.calls[0]![0].stdin).toContain('producer first');
  expect(hints).toMatchObject([{ cardIds: [b, a], source: 'manager', suggestedPredecessorId: b }]);
  const legacy = await fetch(coordinatorUrl + '/v1/projects/' + scope.projectId + '/manager/coordination', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + owner.credential },
    body: JSON.stringify(body),
  });
  expect(legacy.status).toBe(200);
  expect(await legacy.json()).toStrictEqual(hints.map(({ suggestedPredecessorId: _hint, ...rest }) => rest));
  expect(execute).toHaveBeenCalledTimes(2);
  expect((await host.teamManagerCoordination(scope)).groups).toEqual([]);
  expect(store.db.prepare('SELECT COUNT(*) AS n FROM card_run_dependencies').get()).toEqual({ n: 0 });
});

const proof = (role: 'mapping' | 'records', key = 'a'): TeamManagerProof =>
  ({ role, issue: null, digest: 'c'.repeat(64), keys: [key.repeat(64)] });

it('rechecks a changed host HEAD without launching Git for each card or recurring unchanged overview', async () => {
  const { host, one, two, save, a, b, start, status, git } = await fixture();
  await host.saveTeamCoordination(save);
  for (const [client, id, role] of [[one, a, 'mapping'], [two, b, 'records']] as const) {
    const target = await start(client, id);
    await client.reportMemberRun({ ...target, state: 'running' });
    await client.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0,
      changedPaths: [role === 'mapping' ? save.check.mappingFile : save.check.recordsFile], managerProof: proof(role) });
  }
  const resolve = vi.spyOn(bases, 'resolveTeamAgentBase');
  try {
    expect((await status()).state).toBe('passed');
    expect((await status()).state).toBe('passed');
    expect(resolve).toHaveBeenCalledTimes(1);
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'next');
    const changed = await status();
    expect(changed.state).toBe('waiting');
    expect(changed.runs.every(run => run.state === 'waiting' && !run.runId && !run.digest)).toBe(true);
    expect(changed.detail).toContain('Git');
    expect(resolve).toHaveBeenCalledTimes(2);
  } finally { resolve.mockRestore(); }
}, 25_000);

it('rejects unconfirmed starts, missing heartbeats, other actors, wrong files, incompatible results and stale successes', async () => {
  const { host, store, one, two, save, a, b, start, status } = await fixture();
  await host.saveTeamCoordination(save);
  const run = await start(one, a);
  expect(await status()).toMatchObject({ locked: true, state: 'blocked', runs: [{ state: 'uncertain' }, { state: 'waiting' }] });
  await one.reportMemberRun({ ...run, state: 'running' });
  expect((await status()).state).toBe('running');
  store.db.prepare('UPDATE team_member_runs SET updated_at = ? WHERE id = ?').run(new Date(Date.now() - 90_000).toISOString(), run.runId);
  expect((await status()).state).toBe('blocked');
  await one.reportMemberRun({ ...run, state: 'running' });
  const report = { ...run, state: 'succeeded' as const, exitCode: 0, changedPaths: ['shop.json'], managerProof: proof('mapping') };
  await expect(two.reportMemberRun(report)).rejects.toThrow();
  await expect(one.reportMemberRun({ ...report, changedPaths: [] })).rejects.toThrow();
  await expect(one.reportMemberRun({ ...report, managerProof: proof('records') })).rejects.toThrow();
  await one.reportMemberRun(report);
  const second = await start(two, b);
  const other = { ...report, ...second, changedPaths: ['inventory.json'], managerProof: proof('records', 'b') };
  await two.reportMemberRun(other);
  expect(await status()).toMatchObject({ state: 'failed', detail: expect.stringContaining('1 von 1') });
  await expect(two.reportMemberRun({ ...other, managerProof: proof('records') })).rejects.toThrow();
  await two.reportMemberRun({ ...other, ...await start(two, b), managerProof: proof('records') });
  expect((await status()).state).toBe('passed');
  expect(teamCoordinationBlocker(store, a, undefined, 'f'.repeat(40))).toMatch(/Git-Stand/);
  const third = await start(one, a);
  await one.reportMemberRun({ ...third, state: 'failed', exitCode: 1 });
  expect((await status()).state).toBe('failed');
}, 25000);

it('confirms an identical offline terminal report after unlink without restoring the agreement or allowing a different proof', async () => {
  const { host, one, guest, scope, save, a, start, coordinatorUrl } = await fixture();
  const group = (await host.saveTeamCoordination(save)).group!;
  const run = await start(one, a);
  const report = { ...run, cardId: a, actorId: guest.member.id, state: 'succeeded' as const, exitCode: 0,
    changedPaths: ['shop.json'], managerProof: proof('mapping') };
  await one.reportMemberRun(report);
  await host.saveTeamCoordination({ ...scope, groupId: group.id, expectedRevision: group.revision, remove: true,
    cardId: a, cardIds: [], agreement: '' });
  const acknowledge = vi.fn(async () => undefined);
  const connections = { get: async () => ({ ...scope, memberId: guest.member.id, credential: guest.credential,
    coordinatorUrl, displayName: 'Guest', workspaceName: 'Demo' }) } as unknown as TeamConnectionStore;
  const recovered = await recoverTeamMemberReports({ ...scope, connections, deviceId: run.deviceId, remote: one,
    outbox: { list: async () => [report], acknowledge } });
  expect(recovered).toMatchObject({ confirmed: 1, retained: 0 });
  expect(acknowledge).toHaveBeenCalledOnce();
  await expect(one.reportMemberRun({ ...report, managerProof: proof('mapping', 'b') })).rejects.toThrow();
  expect((await host.teamManagerCoordination(scope)).groups).toEqual([]);
}, 15000);

it('reports general overlap even without a file contract and never promotes exit code zero into a passed integration', async () => {
  const { host, one, two, save, a, b, start, status } = await fixture();
  await host.saveTeamCoordination({ ...save, check: undefined });
  const outcome = { state: 'succeeded' as const, exitCode: 0, changedPaths: ['file.lua'] };
  await one.reportMemberRun({ ...outcome, ...await start(one, a) });
  await two.reportMemberRun({ ...outcome, ...await start(two, b), changedPaths: ['FILE.lua'] });
  expect(await status()).toMatchObject({ state: 'blocked', detail: expect.stringContaining('dieselbe Datei') });
  await two.reportMemberRun({ ...outcome, ...await start(two, b), changedPaths: ['other.lua'] });
  expect(await status()).toMatchObject({ state: 'unchecked', detail: expect.stringContaining('Funktionstest') });
}, 25000);

it('shows a planning-only member which runs ended but no file names, fingerprints or verdict about the code', async () => {
  const { scope, host, one, two, save, a, b, start, status, join: invite } = await fixture();
  const planner = invite('planner').remote;
  await host.saveTeamCoordination(save);
  const seen = async () => (await planner.teamManagerCoordination(scope)).groups[0]!;
  const report = { state: 'succeeded' as const, exitCode: 0 };
  const first = await start(one, a);
  expect(await seen()).toMatchObject({ state: 'blocked', agreement: save.agreement, runs: [{ state: 'uncertain' }, { state: 'waiting' }] });
  await one.reportMemberRun({ ...first, ...report, changedPaths: ['shop.json'], managerProof: proof('mapping') });
  expect((await status()).runs[0]).toHaveProperty('digest');
  expect(await seen()).toMatchObject({ state: 'waiting', runs: [{ state: 'finished', runId: first.runId }, { state: 'waiting' }] });
  expect((await seen()).runs[0]).not.toHaveProperty('digest');
  // Passed, failed and overlapping results look the same. The difference would already describe the code.
  const outcomes = [
    ['passed', { changedPaths: ['inventory.json'], managerProof: proof('records') }],
    ['failed', { changedPaths: ['inventory.json'], managerProof: proof('records', 'b') }],
    ['blocked', { changedPaths: ['inventory.json', 'shop.json'], managerProof: proof('records') }],
  ] as const;
  for (const [state, result] of outcomes) {
    await two.reportMemberRun({ ...await start(two, b), ...report, ...result, changedPaths: [...result.changedPaths] });
    expect(await status()).toMatchObject({ state, check: save.check });
    const group = await seen();
    expect(group).toMatchObject({ state: 'unchecked', detail: MANAGER_CODE_HIDDEN, runs: [{ state: 'finished' }, { state: 'finished' }] });
    expect(JSON.stringify(group)).not.toMatch(/\.json|digest|[a-f0-9]{40}/);
  }
  const card = await planner.teamCoordination({ ...scope, cardId: a });
  expect(card.group).toMatchObject({ agreement: save.agreement });
  expect(card.group).not.toHaveProperty('check');
}, 25_000);

it('lets a paused admin change an agreement without seeing, replacing or losing its file check', async () => {
  const { scope, host, store, save, a, join: invite } = await fixture();
  const admin = invite('admin');
  const group = (await host.saveTeamCoordination(save)).group!;
  expect((await admin.remote.teamCoordination({ ...scope, cardId: a })).group).toMatchObject({ check: save.check });
  expect(setTeamMemberCodeAccess(store.db, admin.id, false)).toBe(true);
  const change = { ...save, groupId: group.id, expectedRevision: 1, check: undefined, agreement: 'Agree on units as well.' };
  for (const check of [null, { ...save.check, mappingFile: 'guess.json' }])
    await expect(admin.remote.saveTeamCoordination({ ...change, check })).rejects.toThrow('hat sich geändert');
  const saved = await admin.remote.saveTeamCoordination(change);
  expect(saved.group).toMatchObject({ revision: 2, agreement: change.agreement });
  expect(saved.group).not.toHaveProperty('check');
  expect((await host.teamCoordination({ ...scope, cardId: a })).group).toMatchObject({ revision: 2, check: save.check });
  await expect(admin.remote.saveTeamCoordination({ ...change, remove: true, cardIds: [], agreement: '',
    expectedRevision: 2, expectedCards: undefined })).rejects.toThrow('hat sich geändert');
  setTeamMemberCodeAccess(store.db, admin.id, true);
  expect((await admin.remote.teamCoordination({ ...scope, cardId: a })).group).toMatchObject({ check: save.check });
}, 25_000);
