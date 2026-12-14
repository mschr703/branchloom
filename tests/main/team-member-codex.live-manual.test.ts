import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { expect, it } from 'vitest';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { runTeamMemberWorker, type TeamMemberRunRemote } from '../../src/main/team-member-worker';
import { StudioStore } from '../../src/main/store';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true,
    timeout: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (result.error || result.status !== 0) throw new Error('Synthetic Git setup failed.');
  return result.stdout.trim();
}

/** Opt-in field check: two disposable Branchloom profiles, one local HTTP host, and a real Codex CLI. */
it.skipIf(process.env.BRANCHLOOM_RUN_LIVE_TEAM_MEMBER !== '1')(
  'runs a member-owned Codex CLI with a visible host result and no duplicate launch after a lost claim', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-live-team-member-'));
    if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Synthetic root escaped the temp folder.');
    const hostProfile = join(root, 'host-profile');
    const memberProfile = join(root, 'member-profile');
    const hostRepo = join(root, 'host-repo');
    const memberRepo = join(root, 'member-repo');
    mkdirSync(hostProfile); mkdirSync(memberProfile); mkdirSync(hostRepo);
    git(hostRepo, ['init', '-q']);
    writeFileSync(join(hostRepo, 'README.md'), 'Disposable Branchloom team field check.\n');
    git(hostRepo, ['add', 'README.md']);
    git(hostRepo, ['-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '-qm', 'Synthetic baseline']);
    const baseCommit = git(hostRepo, ['rev-parse', 'HEAD']);
    git(root, ['clone', '-q', hostRepo, memberRepo]);

    const host = new StudioStore(join(hostProfile, 'studio.sqlite'));
    const memberLocal = new StudioStore(join(memberProfile, 'studio.sqlite'));
    const coordinator = new TeamCoordinatorHttp(host);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 150_000);
    try {
      const project = host.createProject({ name: 'Disposable shared project', path: hostRepo });
      memberLocal.createProject({ name: 'Disposable member checkout', path: memberRepo });
      const agent = memberLocal.saveAgent({ name: 'Member Codex CLI', kind: 'codex',
        command: 'codex', args: ['--ignore-user-config'], model: null, enabled: true });
      const columnId = host.snapshot(project.id).columns[0]!.id;
      const lostClaimCard = host.createCard({ projectId: project.id, columnId,
        title: 'Uncertain claim fixture', description: 'No process must start for this card.' });
      const liveCard = host.createCard({ projectId: project.id, columnId,
        title: 'Write a synthetic team result',
        description: 'This is a disposable Git repository. Create member-result.txt with exactly '
          + 'BRANCHLOOM_TEAM_LIVE_OK_1205 followed by a newline. Do not edit any other file. Do not commit.' });
      const owner = createTeamWorkspace(host.db, { workspaceName: 'Disposable team',
        projectId: project.id, ownerName: 'Owner' });
      const joined = acceptTeamMemberInvite(host.db,
        createTeamMemberInvite(host.db, owner.credential, owner.workspaceId, 'developer').secret, 'Member');
      const base = await coordinator.start();
      const call = async (credential: string, path: string, payload?: Record<string, unknown>) => {
        const response = await fetch(`${base}${path}`, { method: payload ? 'POST' : 'GET',
          headers: { Authorization: `Bearer ${credential}`,
            ...(payload ? { 'Content-Type': 'application/json' } : {}) },
          ...(payload ? { body: JSON.stringify(payload) } : {}) });
        if (!response.ok) throw new Error(`Coordinator returned HTTP ${response.status}`);
        return response.json();
      };
      const remote: TeamMemberRunRemote = {
        reserveMemberRun: (input) => call(joined.credential,
          `/v1/projects/${input.projectId}/cards/${input.cardId}/member-runs`, input),
        claimMemberRun: (input) => call(joined.credential,
          `/v1/projects/${input.projectId}/member-runs/${input.runId}/claim`, input),
        reportMemberRun: async (input) => (await call(joined.credential,
          `/v1/projects/${input.projectId}/member-runs/${input.runId}/report`, input)).run,
        cancelMemberRun: async (input) => (await call(joined.credential,
          `/v1/projects/${input.projectId}/member-runs/${input.runId}/cancel`, input)).run,
      };
      const workerInput = (cardId: string) => ({ remote, workspaceId: owner.workspaceId,
        projectId: project.id, cardId, expectedRevision: 0, mutationId: randomUUID(),
        deviceId: randomUUID(), checkoutPath: memberRepo,
        worktreeBase: join(memberProfile, 'worktrees'), agent, signal: controller.signal });

      const denied = workerInput(lostClaimCard.id);
      await expect(runTeamMemberWorker(denied)).rejects.toThrow('403');
      expect((await call(owner.credential,
        `/v1/projects/${project.id}/cards/${lostClaimCard.id}/member-runs`)).run).toBeNull();
      setTeamCapabilityGrant(host.db, owner.credential, project.id, joined.member.id, 'start_agent', true);

      const lostClaim = workerInput(lostClaimCard.id);
      let agentStarts = 0;
      const lostRemote: TeamMemberRunRemote = { ...remote, async claimMemberRun(input) {
        await remote.claimMemberRun(input);
        throw new Error('Synthetic claim response lost');
      } };
      await expect(runTeamMemberWorker({ ...lostClaim, remote: lostRemote,
        onEvent: (event) => { if (event.data.includes('Local agent starting')) agentStarts++; } }))
        .rejects.toThrow('Synthetic claim response lost');
      expect(agentStarts).toBe(0);
      await expect(runTeamMemberWorker(lostClaim)).rejects.toThrow('already been claimed');
      expect(agentStarts).toBe(0);
      const uncertain = (await call(owner.credential,
        `/v1/projects/${project.id}/cards/${lostClaimCard.id}/member-runs`)).run;
      expect(uncertain.state).toBe('dispatching');

      const liveInput = workerInput(liveCard.id);
      const result = await runTeamMemberWorker(liveInput);
      expect(result).toMatchObject({ state: 'succeeded', exitCode: 0,
        changedPaths: ['member-result.txt'], reportConfirmed: true });
      expect(readFileSync(join(result.worktreePath, 'member-result.txt'), 'utf8'))
        .toBe('BRANCHLOOM_TEAM_LIVE_OK_1205\n');
      expect(git(hostRepo, ['rev-parse', 'HEAD'])).toBe(baseCommit);
      expect(git(memberRepo, ['rev-parse', 'HEAD'])).toBe(baseCommit);
      expect(existsSync(join(hostRepo, 'member-result.txt'))).toBe(false);
      const hostRun = (await call(owner.credential,
        `/v1/projects/${project.id}/cards/${liveCard.id}/member-runs`)).run;
      expect(hostRun).toMatchObject({ id: result.runId, actorId: joined.member.id,
        state: 'succeeded', changedPaths: ['member-result.txt'] });
      const board = await call(owner.credential, `/v1/projects/${project.id}/board`);
      expect(board.recentMemberRuns).toEqual(expect.arrayContaining([
        expect.objectContaining({ runId: result.runId, cardId: liveCard.id,
          actorId: joined.member.id, state: 'succeeded', exitCode: 0 }),
      ]));
      const visible = JSON.stringify({ board, hostRun });
      for (const privateValue of [owner.credential, joined.credential, hostProfile, memberProfile]) {
        expect(visible).not.toContain(privateValue);
      }
      expect(visible).not.toContain('BRANCHLOOM_TEAM_LIVE_OK_1205');
      expect(relative(memberProfile, result.worktreePath).startsWith('worktrees' + sep)).toBe(true);
      await expect(runTeamMemberWorker(liveInput)).rejects.toThrow('already been claimed');
      // Only status facts enter the optional retained artifact, never credentials, paths, or CLI output.
      const evidence = JSON.stringify({
        check: 'synthetic-two-profile-member-codex',
        actualAgent: 'codex-cli',
        deniedBeforeGrant: true,
        uncertainClaimState: uncertain.state,
        launchesAfterLostClaim: agentStarts,
        memberResult: result.state,
        reportConfirmed: result.reportConfirmed,
        changedFiles: result.changedPaths,
        hostObservedState: hostRun.state,
        hostCheckoutUnchanged: true,
        exactRetryRejected: true,
        physicalDevices: 1,
      }, null, 2) + '\n';
      if (process.env.BRANCHLOOM_KEEP_LIVE_TEAM_EVIDENCE === '1') {
        writeFileSync(join(tmpdir(), `branchloom-team-field-evidence-${result.runId}.json`), evidence);
      }
    } finally {
      clearTimeout(timeout);
      await coordinator.close();
      host.close(); memberLocal.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    }
  }, 180_000);
