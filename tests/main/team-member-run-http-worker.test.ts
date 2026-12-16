import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expect, it } from 'vitest';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { decideDesignGuide } from '../../src/main/design-guide';
import { DesignProofCollector, designProofs } from '../../src/main/design-proofs';
import { runTeamMemberWorker, type TeamMemberRunRemote } from '../../src/main/team-member-worker';
import { TeamMemberReportOutboxStore } from '../../src/main/team-member-report-outbox';
import { recoverTeamMemberReports } from '../../src/main/team-member-report-recovery';
import { StudioStore } from '../../src/main/store';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamCapabilityGrant, setTeamCardPriority } from '../../src/main/team-workspace';

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr));
  return result.stdout.trim();
}

const syntheticSecureStore = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
  decryptStringAsync: async (value: Buffer) => ({ result: Buffer.from(value.toString().slice(7), 'base64').toString(),
    shouldReEncrypt: false }),
};

it('runs a member-owned CLI through the real coordinator from a separate checkout', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-http-worker-'));
  const hostPath = join(root, 'host'); const memberPath = join(root, 'member');
  mkdirSync(hostPath);
  git(hostPath, ['init', '-q']);
  git(hostPath, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '--allow-empty', '-qm', 'base']);
  git(root, ['clone', '-q', hostPath, memberPath]);
  const script = join(root, 'synthetic-cli.cjs');
  writeFileSync(script, `
    const fs = require('node:fs');
    fs.writeFileSync('member-result.txt', process.argv[2]);
    fs.writeFileSync(process.env.BRANCHLOOM_DESIGN_SCREENSHOT,
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  `);
  const store = new StudioStore(join(root, 'host.sqlite'));
  const project = store.createProject({ name: 'Synthetic shared project', path: hostPath });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
    title: 'Build a sample', description: 'Only use synthetic data.' });
  store.updateCard({ id: card.id, planningArea: 'Onboarding',
    nextStep: 'Check the setup path in the running app', plannedDueDate: '2026-12-09' });
  const cardRevision = (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
    .get(card.id) as { revision: number }).revision;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic workspace', projectId: project.id, ownerName: 'Owner' });
  const design = { workspaceId: owner.workspaceId, projectId: project.id };
  decideDesignGuide(store, { ...design, action: 'save', expectedRevision: 0, draft: { text: 'Warm surfaces.', requestScreenshot: true } });
  decideDesignGuide(store, { ...design, action: 'approve', expectedRevision: 1 });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Member');
  setTeamCapabilityGrant(store.db, owner.credential, project.id, member.member.id, 'start_agent', true);
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const base = await coordinator.start();
    const call = async (path: string, payload?: Record<string, unknown>) => {
      const response = await fetch(`${base}${path}`, { method: payload ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${member.credential}`,
          ...(payload ? { 'Content-Type': 'application/json' } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}) });
      if (!response.ok) throw new Error(`Coordinator rejected member run: ${response.status}`);
      return response.json();
    };
    const remote: TeamMemberRunRemote = {
      reserveMemberRun: (input) => call(`/v1/projects/${input.projectId}/cards/${input.cardId}/member-runs`, input),
      claimMemberRun: (input) => call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/claim`, input),
      reportMemberRun: async ({ expectedMemberId: _local, ...input }) =>
        (await call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/report`, input)).run,
      cancelMemberRun: async (input) => (await call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/cancel`, input)).run,
    };
    const output: string[] = [];
    const eventOwners: Array<{ actorId: string; runId: string }> = [];
    const result = await runTeamMemberWorker({ remote, workspaceId: owner.workspaceId,
      designProofCollector: new DesignProofCollector(store, bytes => bytes),
      projectId: project.id, cardId: card.id, expectedRevision: cardRevision, mutationId: randomUUID(),
      deviceId: randomUUID(), checkoutPath: memberPath, worktreeBase: join(root, 'member-worktrees'),
      agent: { id: randomUUID(), name: 'Synthetic CLI', kind: 'custom', command: process.execPath,
        args: [script, '{prompt}'], model: null, enabled: true },
      onEvent: (event) => { output.push(event.data); eventOwners.push({ actorId: event.actorId, runId: event.runId }); },
    });
    expect(result).toMatchObject({ state: 'succeeded', reportConfirmed: true, changedPaths: ['member-result.txt'] });
    const deliveredPrompt = readFileSync(join(result.worktreePath, 'member-result.txt'), 'utf8');
    expect(deliveredPrompt).toContain('Warm surfaces.');
    expect(designProofs(store, project.id)).toEqual([]);
    expect(designProofs(store, project.id, { workspaceId: owner.workspaceId, memberId: owner.owner.id })).toEqual([]);
    expect(designProofs(store, project.id, { workspaceId: owner.workspaceId, memberId: member.member.id }))
      .toEqual([expect.objectContaining({ cardId: card.id, source: 'agent', sessionId: result.runId })]);
    expect(deliveredPrompt).toContain('Saved card plan (current card data, not completion evidence):');
    expect(deliveredPrompt).toContain('Planning area: Onboarding');
    expect(deliveredPrompt).toContain('Next planned step: Check the setup path in the running app');
    expect(deliveredPrompt).toContain('Planned date: 2026-12-09');
    expect((store.db.prepare('SELECT card_plan_context AS plan FROM team_member_runs WHERE id = ?')
      .get(result.runId) as { plan: string }).plan).toContain('Planning area: Onboarding');
    expect(output).toContain('Local agent finished.');
    expect(eventOwners.length).toBeGreaterThan(0);
    expect(eventOwners.every((event) => event.actorId === member.member.id && event.runId === result.runId)).toBe(true);
    const visibleRun = (await call(`/v1/projects/${project.id}/cards/${card.id}/member-runs`)).run;
    expect(visibleRun).toMatchObject({ id: result.runId, state: 'succeeded', changedPaths: ['member-result.txt'] });
    expect(visibleRun).not.toHaveProperty('cardPlanningContext');
    const sharedBoard = await call(`/v1/projects/${project.id}/board`);
    expect(sharedBoard.recentMemberRuns).toEqual([expect.objectContaining({ runId: result.runId,
      cardId: card.id, actorId: member.member.id, state: 'succeeded', exitCode: 0 })]);
    expect(JSON.stringify(sharedBoard)).not.toContain('member-result.txt');
    expect(JSON.stringify(sharedBoard)).not.toContain('Local agent finished.');
    const eventFeed = await call(`/v1/projects/${project.id}/member-runs/events`);
    expect(eventFeed.events.map((event: { kind: string }) => event.kind))
      .toEqual(['reserved', 'dispatching', 'running', 'succeeded']);
    expect(eventFeed.events.every((event: { actorId: string; cardId: string }) =>
      event.actorId === member.member.id && event.cardId === card.id)).toBe(true);
    expect(JSON.stringify(eventFeed)).not.toContain('member-result.txt');
    expect(JSON.stringify(eventFeed)).not.toContain('Local agent finished.');
    expect((await call(`/v1/projects/${project.id}/member-runs/events?after=${eventFeed.events.at(-1).sequence}`)).events)
      .toEqual([]);
    expect(setTeamCardPriority(store, { credential: owner.credential, projectId: project.id,
      cardId: card.id, priority: 'high', expectedRevision: cardRevision, mutationId: randomUUID() }).priority).toBe('high');
    revokeTeamMember(store.db, owner.credential, member.member.id);
    await expect(call(`/v1/projects/${project.id}/member-runs/events`)).rejects.toThrow('401');
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('runs two members on separate cards with personal CLIs and independent worktrees', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-two-member-workers-'));
  if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Synthetic team root escaped the temp folder.');
  const hostPath = join(root, 'host');
  const firstCheckout = join(root, 'first-checkout');
  const secondCheckout = join(root, 'second-checkout');
  mkdirSync(hostPath);
  git(hostPath, ['init', '-q']);
  git(hostPath, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '--allow-empty', '-qm', 'base']);
  const hostHead = git(hostPath, ['rev-parse', 'HEAD']);
  git(root, ['clone', '-q', hostPath, firstCheckout]);
  git(root, ['clone', '-q', hostPath, secondCheckout]);
  const firstScript = join(root, 'first-cli.cjs');
  const secondScript = join(root, 'second-cli.cjs');
  writeFileSync(firstScript, "require('node:fs').writeFileSync('first-result.txt', 'first member');");
  writeFileSync(secondScript, "require('node:fs').writeFileSync('second-result.txt', 'second member');");
  const store = new StudioStore(join(root, 'host.sqlite'));
  const project = store.createProject({ name: 'Two local agents', path: hostPath });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const firstCard = store.createCard({ projectId: project.id, columnId, title: 'First independent task',
    description: 'Use the first synthetic CLI.' });
  const secondCard = store.createCard({ projectId: project.id, columnId, title: 'Second independent task',
    description: 'Use the second synthetic CLI.' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Two-member team', projectId: project.id, ownerName: 'Owner' });
  const first = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'First member');
  const second = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Second member');
  for (const member of [first, second]) {
    setTeamCapabilityGrant(store.db, owner.credential, project.id, member.member.id, 'start_agent', true);
  }
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const origin = await coordinator.start();
    const call = async (credential: string, path: string, payload?: Record<string, unknown>) => {
      const response = await fetch(`${origin}${path}`, { method: payload ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${credential}`,
          ...(payload ? { 'Content-Type': 'application/json' } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}) });
      if (!response.ok) throw new Error(`Coordinator rejected independent member run: ${response.status}`);
      return response.json();
    };
    const remoteFor = (credential: string): TeamMemberRunRemote => ({
      reserveMemberRun: (input) => call(credential,
        `/v1/projects/${input.projectId}/cards/${input.cardId}/member-runs`, input),
      claimMemberRun: (input) => call(credential,
        `/v1/projects/${input.projectId}/member-runs/${input.runId}/claim`, input),
      reportMemberRun: async ({ expectedMemberId: _local, ...input }) => (await call(credential,
        `/v1/projects/${input.projectId}/member-runs/${input.runId}/report`, input)).run,
      cancelMemberRun: async (input) => (await call(credential,
        `/v1/projects/${input.projectId}/member-runs/${input.runId}/cancel`, input)).run,
    });
    const worker = (member: typeof first, cardId: string, checkoutPath: string, script: string) =>
      runTeamMemberWorker({ remote: remoteFor(member.credential), workspaceId: owner.workspaceId,
        projectId: project.id, cardId, expectedRevision: 0, mutationId: randomUUID(), deviceId: randomUUID(),
        checkoutPath, worktreeBase: join(root, `worktrees-${member.member.id}`),
        agent: { id: randomUUID(), name: `Personal CLI ${member.member.displayName}`, kind: 'custom',
          command: process.execPath, args: [script, '{prompt}'], model: null, enabled: true } });
    const [firstResult, secondResult] = await Promise.all([
      worker(first, firstCard.id, firstCheckout, firstScript),
      worker(second, secondCard.id, secondCheckout, secondScript),
    ]);
    expect(firstResult).toMatchObject({ state: 'succeeded', reportConfirmed: true,
      changedPaths: ['first-result.txt'] });
    expect(secondResult).toMatchObject({ state: 'succeeded', reportConfirmed: true,
      changedPaths: ['second-result.txt'] });
    expect(firstResult.runId).not.toBe(secondResult.runId);
    const firstVisible = (await call(owner.credential,
      `/v1/projects/${project.id}/cards/${firstCard.id}/member-runs`)).run;
    const secondVisible = (await call(owner.credential,
      `/v1/projects/${project.id}/cards/${secondCard.id}/member-runs`)).run;
    expect(firstVisible).toMatchObject({ id: firstResult.runId, actorId: first.member.id,
      cardId: firstCard.id, state: 'succeeded', changedPaths: ['first-result.txt'] });
    expect(secondVisible).toMatchObject({ id: secondResult.runId, actorId: second.member.id,
      cardId: secondCard.id, state: 'succeeded', changedPaths: ['second-result.txt'] });
    const collision = await call(owner.credential,
      `/v1/projects/${project.id}/member-runs/${firstResult.runId}/collisions`);
    expect(collision).toMatchObject({ comparedRuns: 1, incomplete: false, matches: [] });
    expect(git(hostPath, ['rev-parse', 'HEAD'])).toBe(hostHead);
    expect(git(hostPath, ['status', '--porcelain'])).toBe('');
  } finally {
    await coordinator.close(); store.close();
    if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Synthetic team cleanup escaped the temp folder.');
    rmSync(root, { recursive: true, force: true });
  }
});

it('does not repeat a local CLI after a lost claim or final-report response', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-reconnect-'));
  const hostPath = join(root, 'host'); const memberPath = join(root, 'member');
  mkdirSync(hostPath);
  git(hostPath, ['init', '-q']);
  git(hostPath, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '--allow-empty', '-qm', 'base']);
  git(root, ['clone', '-q', hostPath, memberPath]);
  const launchMarker = join(root, 'launches.txt');
  const script = join(root, 'synthetic-cli.cjs');
  writeFileSync(script, `require('node:fs').appendFileSync(${JSON.stringify(launchMarker)}, 'x');`);
  const store = new StudioStore(join(root, 'host.sqlite'));
  const project = store.createProject({ name: 'Synthetic shared project', path: hostPath });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const firstCard = store.createCard({ projectId: project.id, columnId, title: 'Lost claim response' });
  const secondCard = store.createCard({ projectId: project.id, columnId, title: 'Lost final report' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic workspace', projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Member');
  setTeamCapabilityGrant(store.db, owner.credential, project.id, member.member.id, 'start_agent', true);
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const base = await coordinator.start();
    const call = async (path: string, payload?: Record<string, unknown>) => {
      const response = await fetch(`${base}${path}`, { method: payload ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${member.credential}`,
          ...(payload ? { 'Content-Type': 'application/json' } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}) });
      if (!response.ok) throw new Error(`Coordinator rejected member run: ${response.status}`);
      return response.json();
    };
    const realRemote: TeamMemberRunRemote = {
      reserveMemberRun: (input) => call(`/v1/projects/${input.projectId}/cards/${input.cardId}/member-runs`, input),
      claimMemberRun: (input) => call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/claim`, input),
      reportMemberRun: async ({ expectedMemberId: _local, ...input }) =>
        (await call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/report`, input)).run,
      cancelMemberRun: async (input) => (await call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/cancel`, input)).run,
    };
    const workerInput = (cardId: string) => ({ remote: realRemote, workspaceId: owner.workspaceId,
      projectId: project.id, cardId, expectedRevision: 0, mutationId: randomUUID(), deviceId: randomUUID(),
      checkoutPath: memberPath, worktreeBase: join(root, 'member-worktrees'),
      agent: { id: randomUUID(), name: 'Synthetic CLI', kind: 'custom' as const, command: process.execPath,
        args: [script, '{prompt}'], model: null, enabled: true } });

    const lostClaim = workerInput(firstCard.id);
    const claimResponseLost: TeamMemberRunRemote = { ...realRemote, async claimMemberRun(input) {
      await realRemote.claimMemberRun(input);
      throw new Error('Synthetic claim response lost');
    } };
    await expect(runTeamMemberWorker({ ...lostClaim, remote: claimResponseLost }))
      .rejects.toThrow('Synthetic claim response lost');
    const claimStatus = (await call(`/v1/projects/${project.id}/cards/${firstCard.id}/member-runs`)).run;
    expect(claimStatus.state).toBe('dispatching');
    expect(existsSync(launchMarker)).toBe(false);
    await expect(runTeamMemberWorker(lostClaim)).rejects.toThrow('already been claimed');
    expect((await call(`/v1/projects/${project.id}/cards/${firstCard.id}/member-runs`)).run.id).toBe(claimStatus.id);
    expect(existsSync(launchMarker)).toBe(false);

    const lostReport = workerInput(secondCard.id);
    const reportOutbox = new TeamMemberReportOutboxStore(root, syntheticSecureStore);
    const finalResponseLost: TeamMemberRunRemote = { ...realRemote, async reportMemberRun(input) {
      if (input.state === 'succeeded') {
        await realRemote.reportMemberRun(input);
        throw new Error('Synthetic final response lost after coordinator commit');
      }
      return realRemote.reportMemberRun(input);
    } };
    const local = await runTeamMemberWorker({ ...lostReport, remote: finalResponseLost,
      reportOutbox });
    expect(local).toMatchObject({ state: 'succeeded', reportConfirmed: false });
    expect(readFileSync(launchMarker, 'utf8')).toBe('x');
    const reportStatus = (await call(`/v1/projects/${project.id}/cards/${secondCard.id}/member-runs`)).run;
    expect(reportStatus).toMatchObject({ id: local.runId, state: 'succeeded' });
    expect(await reportOutbox.list()).toMatchObject([{ runId: local.runId, state: 'succeeded' }]);
    const replay = await recoverTeamMemberReports({ workspaceId: owner.workspaceId,
      projectId: project.id, deviceId: lostReport.deviceId,
      connections: { get: async () => ({ workspaceId: owner.workspaceId,
        memberId: member.member.id, displayName: 'Member', role: 'developer',
        coordinatorUrl: base, credential: member.credential }) },
      outbox: reportOutbox, remote: realRemote });
    expect(replay).toEqual({ attempted: 1, confirmed: 1, retained: 0 });
    expect(await reportOutbox.list()).toEqual([]);
    await expect(runTeamMemberWorker(lostReport)).rejects.toThrow('already been claimed');
    expect(readFileSync(launchMarker, 'utf8')).toBe('x');
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
