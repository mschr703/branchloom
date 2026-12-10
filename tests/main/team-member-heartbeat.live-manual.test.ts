import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expect, it } from 'vitest';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { runTeamMemberWorker, type TeamMemberRunRemote } from '../../src/main/team-member-worker';
import { StudioStore } from '../../src/main/store';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';

const enabled = process.env.BRANCHLOOM_REAL_MEMBER_HEARTBEAT === '1';
const fullQuarterHour = process.env.BRANCHLOOM_REAL_MEMBER_QUARTER_HOUR === '1';

function git(cwd: string, args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr));
}

async function until(check: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Synthetic member run did not reach the observed condition within ${timeoutMs} ms.`);
}

it.skipIf(!enabled)('receives real member CLI heartbeats and optionally a quarter-hour source over two credentials',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-real-member-heartbeat-'));
    if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Fixture escaped temp folder.');
    const hostPath = join(root, 'host');
    const memberPath = join(root, 'member');
    mkdirSync(hostPath);
    git(hostPath, ['init', '-q']);
    git(hostPath, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '--allow-empty', '-qm', 'base']);
    git(root, ['clone', '-q', hostPath, memberPath]);
    const startedFile = join(root, 'cli-started');
    const releaseFile = join(root, 'release-cli');
    const script = join(root, 'synthetic-cli.cjs');
    writeFileSync(script, `const fs = require('node:fs');
      fs.writeFileSync(${JSON.stringify(startedFile)}, 'started');
      const deadline = Date.now() + 17 * 60_000;
      const timer = setInterval(() => {
        if (Date.now() >= deadline) { clearInterval(timer); process.exitCode = 124; return; }
        if (!fs.existsSync(${JSON.stringify(releaseFile)})) return;
        fs.writeFileSync('synthetic-result.txt', 'done');
        clearInterval(timer);
      }, 100);`);
    const store = new StudioStore(join(root, 'host.sqlite'));
    const project = store.createProject({ name: 'Synthetic project', path: hostPath });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic member task' });
    const team = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const member = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, team.credential, team.workspaceId, 'developer').secret, 'Member');
    setTeamCapabilityGrant(store.db, team.credential, project.id, member.member.id, 'start_agent', true);
    const coordinator = new TeamCoordinatorHttp(store);
    let pending: ReturnType<typeof runTeamMemberWorker> | undefined;
    try {
      const origin = await coordinator.start();
      const call = async (credential: string, path: string, payload?: Record<string, unknown>) => {
        const response = await fetch(`${origin}${path}`, { method: payload ? 'POST' : 'GET',
          headers: { Authorization: `Bearer ${credential}`,
            ...(payload ? { 'Content-Type': 'application/json' } : {}) },
          ...(payload ? { body: JSON.stringify(payload) } : {}) });
        if (!response.ok) throw new Error(`Coordinator returned ${response.status}`);
        return response.json();
      };
      const remote: TeamMemberRunRemote = {
        reserveMemberRun: (input) => call(member.credential,
          `/v1/projects/${input.projectId}/cards/${input.cardId}/member-runs`, input),
        claimMemberRun: (input) => call(member.credential,
          `/v1/projects/${input.projectId}/member-runs/${input.runId}/claim`, input),
        reportMemberRun: async (input) => (await call(member.credential,
          `/v1/projects/${input.projectId}/member-runs/${input.runId}/report`, input)).run,
        cancelMemberRun: async (input) => (await call(member.credential,
          `/v1/projects/${input.projectId}/member-runs/${input.runId}/cancel`, input)).run,
      };
      pending = runTeamMemberWorker({ remote, workspaceId: team.workspaceId, projectId: project.id,
        cardId: card.id, expectedRevision: 0, mutationId: randomUUID(), deviceId: randomUUID(),
        checkoutPath: memberPath, worktreeBase: join(root, 'member-worktrees'),
        agent: { id: randomUUID(), name: 'Synthetic CLI', kind: 'custom', command: process.execPath,
          args: [script, '{prompt}'], model: null, enabled: true } });
      let initial: { runId: string; updatedAt: string } | undefined;
      await until(async () => {
        if (!existsSync(startedFile)) return false;
        const page = await call(team.credential, `/v1/projects/${project.id}/member-runs/active`);
        const run = page.runs?.[0];
        if (run?.state !== 'running') return false;
        initial = { runId: run.runId, updatedAt: run.updatedAt };
        return true;
      }, 15_000);
      expect(initial).toBeDefined();
      const observed = initial!;
      // The owner reads the coordinator; the member's local CLI stays active on a separate checkout.
      await until(async () => {
        const page = await call(team.credential, `/v1/projects/${project.id}/member-runs/active`);
        return page.runs?.some((run: { runId: string; updatedAt: string }) =>
          run.runId === observed.runId && Date.parse(run.updatedAt) > Date.parse(observed.updatedAt));
      }, 25_000);
      const memberView = await call(member.credential, `/v1/projects/${project.id}/member-runs/active`);
      expect(memberView.runs).toContainEqual(expect.objectContaining({ runId: observed.runId,
        cardId: card.id, actorId: member.member.id, state: 'running' }));
      const eventPath = `/v1/projects/${project.id}/cards/${card.id}/member-run-events?run=${observed.runId}`;
      const events = await call(team.credential, eventPath);
      expect(events.events.some((event: { kind: string; runId: string }) =>
        event.kind === 'running' && event.runId === observed.runId)).toBe(true);
      expect(events.checkpoints).toEqual([]);
      expect((await call(member.credential, eventPath)).checkpoints).toEqual([]);
      if (fullQuarterHour) {
        await until(async () => {
          const page = await call(team.credential, eventPath);
          return page.checkpoints?.some((source: { runId: string; sourceId: number }) =>
            source.runId === observed.runId && source.sourceId > 0);
        }, 16 * 60_000);
        const page = await call(team.credential, eventPath);
        expect(page.checkpoints).toHaveLength(1);
        expect(page.checkpoints[0]).toMatchObject({ runId: observed.runId, cardId: card.id,
          actorId: member.member.id });
        expect((await call(member.credential, eventPath)).checkpoints[0].sourceId)
          .toBe(page.checkpoints[0].sourceId);
      }
      writeFileSync(releaseFile, 'finish');
      const result = await pending;
      expect(result).toMatchObject({ runId: observed.runId, state: 'succeeded',
        reportConfirmed: true, changedPaths: ['synthetic-result.txt'] });
      const final = await call(team.credential, `/v1/projects/${project.id}/cards/${card.id}/member-runs`);
      expect(final.run).toMatchObject({ id: observed.runId, state: 'succeeded' });
    } finally {
      writeFileSync(releaseFile, 'finish');
      await pending?.catch(() => undefined);
      await coordinator.close();
      store.close();
      if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Cleanup escaped temp folder.');
      rmSync(root, { recursive: true, force: true });
    }
  }, 18 * 60_000);
