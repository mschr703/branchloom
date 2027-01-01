import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { authenticateTeamMember, createTeamMemberInvite, setTeamProjectAccess } from '../../src/main/team-workspace';
import { newSupplementProof, RunSupplementChannels } from '../../src/main/team-run-supplement-channel';
import { needsSupplementReview } from '../../src/main/team-run-supplement-store';
import { TeamAgentBridge } from '../../src/main/team-agent-bridge';
import { prepareStagedCoordinatorCopy } from '../../src/main/team-coordinator-backup';
import { insertManualRunDependency } from '../../src/main/parallel-runs';
import { teamRunGate } from '../../src/main/team-run-gate';
import { setProjectRunPause } from '../../src/main/project-pause';
import { prepareEmptyTeamCheckout } from '../../src/main/team-agent-checkout';
import { runTeamMemberWorker } from '../../src/main/team-member-worker';
import * as launch from '../../src/main/cli';
import * as profiles from '../../src/main/visual-review-cli';

async function fixture(enabled = true) {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-change-'));
  const database = join(dataDirectory, 'team.sqlite');
  let store = new StudioStore(database);
  let server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
  const bridge = new TeamAgentBridge();
  onTestFinished(async () => {
    bridge.close(); await server.close(); store.close();
    rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 3 });
  });
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, {
    dataDirectory, workspaceName: 'Synthetic', projectName: 'Example', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const scope = { workspaceId, projectId };
  const ownerId = authenticateTeamMember(store.db, credential).id;
  let coordinatorUrl = await server.start();
  async function restart() {
    await server.close();
    store.close();
    store = new StudioStore(database);
    server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
    coordinatorUrl = await server.start();
  }
  const client = (memberId: string, token: string) => new TeamRemoteClient({
    get: async () => ({ workspaceId, memberId, credential: token, coordinatorUrl }),
  } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  function member(name: string) {
    const token = randomBytes(32).toString('base64url');
    const inviteSecret = createTeamMemberInvite(store.db, credential, workspaceId, 'developer').secret;
    const { member } = claimHostedTeamInvite(store.db, { inviteSecret, requestId: randomUUID(), credential: token, displayName: name });
    return { id: member.id, remote: client(member.id, token) };
  }
  const owner = client(ownerId, credential), worker = member('Worker'), peer = member('Peer');
  await owner.saveTeamAgentBase({ ...scope, kind: 'empty', commit: emptyTeamCommit(projectId), expectedRevision: 0 });
  await owner.setTeamAgentStart({ ...scope, memberId: worker.id, grant: true, expectedRoleRevision: 0, expectedCanStartAgent: false });
  const columnId = store.snapshot(projectId).columns.find(c => c.name === 'Executing')!.id;
  const cardId = store.createCard({ projectId, columnId, title: 'Shop', description: 'Private synthetic prompt' }).id;
  const nextId = store.createCard({ projectId, columnId, title: 'Receipt', description: 'Show amount' }).id;
  insertManualRunDependency(store, nextId, cardId);
  const nextGate = () => teamRunGate(store, projectId, nextId, true);
  const deviceId = randomUUID();
  const { run } = await worker.remote.reserveMemberRun({ ...scope, cardId, deviceId, mutationId: randomUUID(),
    coordinationVersion: 1, expectedRevision: 0 });
  const runId = run.id;
  const report = { ...scope, deviceId, runId };
  const channel = newSupplementProof();
  await worker.remote.claimMemberRun({ ...report, ...(enabled && { supplementDigest: channel.digest }) });
  const target = { ...scope, cardId, runId, expectedMemberId: worker.id };
  const requestId = randomUUID();
  const manager = { ...target, expectedMemberId: ownerId };
  const offer = { ...manager, action: 'offer' as const, actorId: worker.id, revision: 0, requestId, text: 'Mark empty fields in red.', confirmed: true as const };
  const release = { ...target, action: 'release' as const, requestId, confirmed: true as const };
  const status = () => owner.teamRunSupplement({ ...manager, action: 'status' });
  const finish = () => worker.remote.reportMemberRun({ ...report, state: 'succeeded', exitCode: 0, changedPaths: ['shop.ts'] });
  const channels = new RunSupplementChannels();
  const start = async () => {
    const exchange = await channels.register(target, deviceId, channel.proof, command => worker.remote.teamRunSupplementWorker(command), async () => {});
    await worker.remote.reportMemberRun({ ...report, state: 'running' });
    return exchange;
  };
  return { get store() { return store; }, dataDirectory, columnId, restart, scope, credential, bridge, owner, worker, peer, channels, target,
    manager, offer, release, status, finish, start, report, nextGate };
}

it('runs a synthetic tool client in an isolated worktree with a claim-bound capability and no group', async () => {
  const f = await fixture();
  const { workspaceId, projectId } = f.scope;
  const cardId = f.store.createCard({ projectId, columnId: f.columnId, title: 'Extra', description: 'Validate amount.' }).id;
  const checkoutPath = await prepareEmptyTeamCheckout(f.dataDirectory, workspaceId, projectId, f.worker.id);
  const script = join(f.dataDirectory, 'codex.mjs');
  writeFileSync(script, `
    import { writeFileSync } from 'node:fs';
    if (process.argv[2] === 'mcp') {
      console.log('[{"name":"Roblox_Studio"},{"name":"notes"}]');
      process.exit(0);
    }
    if (!process.argv.includes('mcp_servers.Roblox_Studio.enabled=false') || process.argv.some(v => v.includes('mcp_servers.notes'))) process.exit(6);
    if (!process.argv.some(v => v.startsWith('mcp_servers.branchloom_team=')) || process.env.BRANCHLOOM_STUDIO_TOKEN) process.exit(7);
    const url = process.env.BRANCHLOOM_TEAM_URL;
    if (new URL(url).hostname !== '127.0.0.1' || !process.argv.some(v => v.includes('team_change_read'))) process.exit(2);
    async function rpc(method, params = {}) {
      const response = await fetch(url + '/mcp', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + process.env.BRANCHLOOM_TEAM_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      return (await response.json()).result;
    }
    if ((await rpc('tools/list')).tools.map(t => t.name).join() !== 'team_change_read,team_change_reply') process.exit(3);
    const { request } = JSON.parse((await rpc('tools/call', { name: 'team_change_read', arguments: {} })).content[0].text);
    if (!request || process.argv.some(v => v.includes(request.text))) process.exit(4);
    const { receipt, requestId } = request;
    console.error(url, receipt);
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'mcp_tool_call', result: request } }));
    writeFileSync('amount.txt', request.text);
    const reply = await rpc('tools/call', { name: 'team_change_reply', arguments: {
      receipt, requestId, outcome: 'considered', text: 'Recorded the amount.' } });
    if (reply.isError) process.exit(5);
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Local check complete.' } }));
  `);
  // Only the test process and the synthetic file are executable, also if either mock is missing.
  const profile = { id: randomUUID(), kind: 'codex' as const, model: null, enabled: true, name: 'Synthetic',
    command: process.execPath, args: [] };
  const events: string[] = [];
  const input = { ...f.scope, cardId, expectedRevision: 0, agent: profile, checkoutPath, remote: f.worker.remote,
    deviceId: randomUUID(), mutationId: randomUUID(), worktreeBase: join(f.dataDirectory, 'runs'),
    checkoutSession: { memberId: f.worker.id, assertCurrent: async () => {} }, supplements: f.channels, allowSupplements: true as const,
    signal: AbortSignal.timeout(20_000), onEvent: ({ data }: { data: string }) => events.push(data) };
  await expect(runTeamMemberWorker(input)).rejects.toThrow('Codex-Standardprofil');
  const launcher = vi.spyOn(launch, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const reviewer = vi.spyOn(profiles, 'isVisualReviewer').mockImplementation(agent => agent === profile);
  onTestFinished(() => { launcher.mockRestore(); reviewer.mockRestore(); });
  const ready = Promise.withResolvers<void>();
  const client = f.worker.remote;
  const exchange = client.teamRunSupplementWorker.bind(client);
  vi.spyOn(client, 'teamRunSupplementWorker').mockImplementation(async command => {
    if (command.action === 'read') await ready.promise;
    return exchange(command);
  });
  const report = client.reportMemberRun.bind(client);
  let addition = '';
  vi.spyOn(client, 'reportMemberRun').mockImplementation(async input => {
    const saved = await report(input);
    if (saved.state === 'running' && !addition) {
      addition = 'Quantity ' + randomUUID().slice(-6);
      try {
        await f.owner.teamRunSupplement({ ...f.offer, requestId: f.offer.requestId, cardId, runId: saved.id, text: addition });
        await f.channels.member(client, { ...f.release, cardId, runId: saved.id });
      } finally { ready.resolve(); }
    }
    return saved;
  });
  const result = await runTeamMemberWorker(input);
  expect(result).toMatchObject({ state: 'succeeded', exitCode: 0, reportConfirmed: true, changedPaths: ['amount.txt'] });
  expect(readFileSync(join(result.worktreePath, 'amount.txt'), 'utf8')).toBe(addition);
  expect(events.join('')).toContain('Local check complete.');
  expect(events.join('')).not.toMatch(/127\.0\.0\.1|receipt|mcp|Quantity|tool_call/i);
  const status = await f.owner.teamRunSupplement({ ...f.manager, cardId, runId: result.runId, action: 'status' });
  expect(status).toMatchObject({ state: 'review', reply: { outcome: 'considered', text: 'Recorded the amount.' } });
}, 35_000);

it('cannot attach an unrequested channel after claim even with the executing account and device ID', async () => {
  const f = await fixture(false);
  await expect(f.start()).rejects.toThrow();
  await f.worker.remote.reportMemberRun({ ...f.report, state: 'running' });
  await expect(f.owner.teamRunSupplement(f.offer)).rejects.toThrow();
  expect((await f.owner.board(f.scope)).cards.find(item => item.id === f.target.cardId)?.supplement).toBeUndefined();
});

it('keeps the manager request out of the team channel until released and proves fetch, reply and review separately', async () => {
  const f = await fixture();
  const exchange = await f.start();
  const { runId, cardId } = f.target;
  const card = async () => (await f.owner.board(f.scope)).cards.find(item => item.id === cardId)!;
  expect((await card()).supplement).toEqual({ runId, state: 'available' });
  await f.bridge.start();
  const env = f.bridge.authorize({ runId, cardId, supplement: exchange });
  const call = async (name: string, args = {}) => {
    const response = await fetch(env.BRANCHLOOM_TEAM_URL + '/mcp', { method: 'POST',
      headers: { Authorization: 'Bearer ' + env.BRANCHLOOM_TEAM_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const data = await response.json() as { result?: { content: { text: string }[]; isError: boolean } };
    return data.result && !data.result.isError ? JSON.parse(data.result.content[0]!.text) : null;
  };
  expect(await call('team_read')).toBeNull();
  const offered = await f.owner.teamRunSupplement(f.offer);
  expect(offered).toMatchObject({ state: 'offered', requestId: f.offer.requestId, fetchedAt: null, canRelease: false });
  expect(await f.owner.teamRunSupplement(f.offer)).toEqual(offered);
  expect(await call('team_change_read')).toEqual({ request: null });
  expect((await f.status()).fetchedAt).toBeNull();
  expect(await f.channels.member(f.worker.remote, f.release)).toMatchObject({ state: 'released', fetchedAt: null });
  expect((await card()).supplement).toEqual({ runId, state: 'released' });
  const { request } = await call('team_change_read');
  expect(request).toEqual({ requestId: f.offer.requestId, receipt: expect.any(String), text: f.offer.text });
  expect(await call('team_change_read')).toEqual({ request });
  const fetched = await f.status();
  expect(fetched).toMatchObject({ state: 'fetched', fetchedAt: expect.any(String), reply: null });
  expect(JSON.stringify(fetched)).not.toContain(request.receipt);
  const reply = { requestId: request.requestId, receipt: request.receipt, outcome: 'considered', text: 'I can check required fields.' };
  expect(await call('team_change_reply', { ...reply, receipt: randomUUID() })).toBeNull();
  expect(await call('team_change_reply', { ...reply, text: request.receipt })).toBeNull();
  expect(await call('team_change_reply', { ...reply, text: env.BRANCHLOOM_TEAM_URL })).toBeNull();
  expect(await call('team_change_reply', { ...reply, text: 'Called team_change_read.' })).toBeNull();
  expect((await f.status()).reply).toBeNull();
  expect(await call('team_change_reply', reply)).toEqual({ confirmed: true });
  expect(await call('team_change_reply', reply)).toEqual({ confirmed: true });
  expect(await call('team_change_reply', { ...reply, text: 'Other reply' })).toBeNull();
  expect(await f.status()).toMatchObject({ state: 'answered', reply: { outcome: 'considered', text: reply.text } });
  await f.finish();
  expect(await call('team_change_read')).toBeNull();
  const pending = await f.status();
  expect(pending).toMatchObject({ state: 'review', evidence: expect.any(String), review: null });
  expect(needsSupplementReview(f.store.db, runId)).toBe(true);
  expect(f.nextGate()).toMatchObject({ canStart: false, dependencies: [{ status: 'blocked', detail: expect.stringContaining('Nachtrag') }] });
  const review = { ...f.manager, action: 'review' as const, accepted: true, requestId: request.requestId,
    confirmed: true as const, note: 'Checked the empty required field manually.', evidence: pending.evidence! };
  await expect(f.owner.teamRunSupplement({ ...review, evidence: '0'.repeat(64) })).rejects.toThrow();
  expect(await f.owner.teamRunSupplement(review)).toMatchObject({ state: 'approved', review: { accepted: true } });
  expect(needsSupplementReview(f.store.db, runId)).toBe(false);
  expect(f.nextGate()).toMatchObject({ canStart: true, dependencies: [{ status: 'member', runId }] });
  expect(f.store.card(cardId).nextStep).toBeNull();
});

it('does not disclose or grant the channel to a peer, a replaced client or an ordinary team member', async () => {
  const f = await fixture();
  await f.start();
  await expect(f.worker.remote.teamRunSupplement({ ...f.offer, ...f.target })).rejects.toThrow();
  await expect(f.owner.teamRunSupplement({ ...f.offer, actorId: f.peer.id })).rejects.toThrow();
  for (const text of ['access_token=123', '/private/data', 'C:\\private\\file', 'a'.repeat(241)])
    await expect(f.owner.teamRunSupplement({ ...f.offer, text })).rejects.toThrow();
  await f.owner.teamRunSupplement(f.offer);
  await expect(f.owner.teamRunSupplement({ ...f.offer, text: 'Replaced' })).rejects.toThrow();
  await expect(f.peer.remote.teamRunSupplement({ ...f.target, action: 'status', expectedMemberId: f.peer.id })).rejects.toThrow();
  expect((await f.peer.remote.board(f.scope)).cards.find(card => card.id === f.target.cardId)?.supplement).toBeUndefined();
  await expect(new RunSupplementChannels().member(f.worker.remote, f.release)).rejects.toThrow();
  await expect(f.worker.remote.teamRunSupplement(f.release)).rejects.toThrow();
  await expect(f.worker.remote.teamRunSupplementWorker({ ...f.target, deviceId: f.report.deviceId,
    action: 'register', proof: randomBytes(32).toString('base64url') })).rejects.toThrow();
  await f.channels.member(f.worker.remote, { ...f.release, action: 'decline' });
  await expect(f.channels.member(f.worker.remote, f.release)).rejects.toThrow();
  expect((await f.status()).state).toBe('declined');
});

it('rejects the exact fetched receipt after access is removed and restored, including after a coordinator restart', async () => {
  const f = await fixture();
  const exchange = await f.start();
  await f.owner.teamRunSupplement(f.offer);
  await f.channels.member(f.worker.remote, f.release);
  const fetched = await exchange();
  if (!('request' in fetched) || !fetched.request) throw Error('Expected the released request');
  const { requestId, receipt } = fetched.request;
  const reply = { requestId, receipt, outcome: 'considered' as const, text: 'I checked the required fields.' };
  const before = await f.status();
  expect(before).toMatchObject({ state: 'fetched', fetchedAt: expect.any(String), reply: null });
  setTeamProjectAccess(f.store.db, f.credential, f.scope.projectId, f.worker.id, 'read');
  setTeamProjectAccess(f.store.db, f.credential, f.scope.projectId, f.worker.id, 'edit');
  const rejected = async () => {
    await expect(exchange(reply)).rejects.toThrow();
    expect(await f.status()).toMatchObject({ state: 'expired', fetchedAt: before.fetchedAt, reply: null, review: null });
    expect(needsSupplementReview(f.store.db, f.target.runId)).toBe(true);
    expect(f.nextGate().canStart).toBe(false);
  };
  await rejected();
  await f.restart();
  await rejected();
});

it('cannot recreate the worker channel from its last receipt after a worker restart', async () => {
  const f = await fixture();
  const exchange = await f.start();
  await f.owner.teamRunSupplement(f.offer);
  await f.channels.member(f.worker.remote, f.release);
  const fetched = await exchange();
  if (!('request' in fetched) || !fetched.request) throw Error('Expected the released request');
  const { requestId, receipt } = fetched.request;
  const reply = { requestId, receipt, outcome: 'considered' as const, text: 'Checked the label.' };
  f.channels.close(f.target.runId);
  await expect(exchange(reply)).rejects.toThrow();
  const replacement = newSupplementProof();
  await expect(new RunSupplementChannels().register(f.target, f.report.deviceId, replacement.proof,
    command => f.worker.remote.teamRunSupplementWorker(command), async () => {})).rejects.toThrow();
  await expect(f.worker.remote.teamRunSupplementWorker({ ...f.target, ...reply, action: 'reply',
    deviceId: f.report.deviceId, proof: replacement.proof })).rejects.toThrow();
  expect(await f.status()).toMatchObject({ state: 'fetched', reply: null, review: null });
});

it.each(['rights','end','backup','withdraw','deadline','pause','stale','stop'] as const)('does not deliver after %s or make an exit code a review', async mode => {
  const f = await fixture();
  const exchange = await f.start();
  await f.owner.teamRunSupplement(f.offer);
  await f.channels.member(f.worker.remote, f.release);
  if (mode === 'rights') {
    setTeamProjectAccess(f.store.db, f.credential, f.scope.projectId, f.worker.id, 'read');
    setTeamProjectAccess(f.store.db, f.credential, f.scope.projectId, f.worker.id, 'edit');
  }
  if (mode === 'backup') prepareStagedCoordinatorCopy(f.store.db, 'backup');
  if (mode === 'end') await f.finish();
  if (mode === 'deadline') f.store.db.prepare("UPDATE cards SET planned_due_date='2027-01-03' WHERE id=?").run(f.target.cardId);
  if (mode === 'pause') setProjectRunPause(f.store, { projectId: f.scope.projectId, paused: true });
  if (mode === 'stale') f.store.db.prepare("UPDATE team_member_runs SET updated_at='2024-01-01T10:00:00Z' WHERE id=?").run(f.target.runId);
  if (mode === 'stop') f.store.db.prepare('UPDATE team_member_runs SET stop_requested_at=? WHERE id=?')
    .run(new Date().toISOString(), f.target.runId);
  if (mode === 'withdraw') {
    const result = await f.owner.teamRunSupplement({ ...f.manager, action: 'withdraw', confirmed: true, requestId: f.offer.requestId });
    expect(result.state).toBe('withdrawn');
  }
  await expect(exchange()).rejects.toThrow();
  expect(await f.status()).toMatchObject({ fetchedAt: null, reply: null, review: null });
  if (mode === 'end') {
    expect(await f.status()).not.toHaveProperty('evidence');
    expect(f.nextGate().canStart).toBe(false);
  }
  expect(needsSupplementReview(f.store.db, f.target.runId)).toBe(mode !== 'withdraw');
});
