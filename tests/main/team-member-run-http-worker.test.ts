import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { runTeamMemberWorker, type TeamMemberRunRemote } from '../../src/main/team-member-worker';
import { TeamMemberReportOutboxStore } from '../../src/main/team-member-report-outbox';
import { recoverTeamMemberReports } from '../../src/main/team-member-report-recovery';
import { StudioStore } from '../../src/main/store';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  setTeamCapabilityGrant, setTeamCardPriority } from '../../src/main/team-workspace';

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
  writeFileSync(script, "require('node:fs').writeFileSync('member-result.txt', 'ready');");
  const store = new StudioStore(join(root, 'host.sqlite'));
  const project = store.createProject({ name: 'Synthetic shared project', path: hostPath });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
    title: 'Build a sample', description: 'Only use synthetic data.' });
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
    const remote: TeamMemberRunRemote = {
      reserveMemberRun: (input) => call(`/v1/projects/${input.projectId}/cards/${input.cardId}/member-runs`, input),
      claimMemberRun: (input) => call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/claim`, input),
      reportMemberRun: async (input) => (await call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/report`, input)).run,
      cancelMemberRun: async (input) => (await call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/cancel`, input)).run,
    };
    const output: string[] = [];
    const result = await runTeamMemberWorker({ remote, workspaceId: owner.workspaceId,
      projectId: project.id, cardId: card.id, expectedRevision: 0, mutationId: randomUUID(),
      deviceId: randomUUID(), checkoutPath: memberPath, worktreeBase: join(root, 'member-worktrees'),
      agent: { id: randomUUID(), name: 'Synthetic CLI', kind: 'custom', command: process.execPath,
        args: [script, '{prompt}'], model: null, enabled: true },
      onEvent: (event) => output.push(event.data),
    });
    expect(result).toMatchObject({ state: 'succeeded', reportConfirmed: true, changedPaths: ['member-result.txt'] });
    expect(output).toContain('Local agent finished.');
    expect((await call(`/v1/projects/${project.id}/cards/${card.id}/member-runs`)).run)
      .toMatchObject({ id: result.runId, state: 'succeeded', changedPaths: ['member-result.txt'] });
    expect(setTeamCardPriority(store, { credential: owner.credential, projectId: project.id,
      cardId: card.id, priority: 'high', expectedRevision: 0, mutationId: randomUUID() }).priority).toBe('high');
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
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
      reportMemberRun: async (input) => (await call(`/v1/projects/${input.projectId}/member-runs/${input.runId}/report`, input)).run,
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
