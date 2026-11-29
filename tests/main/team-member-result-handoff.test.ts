import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { prepareTeamMemberBundle } from '../../src/main/team-member-bundle';
import { importTeamMemberResultForReview } from '../../src/main/team-member-review-import';
import { TeamMemberTransferStore } from '../../src/main/team-member-transfer-store';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, claimTeamMemberRun, createTeamMemberInvite,
  createTeamWorkspace, reportTeamMemberRun, reserveTeamMemberRun,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr));
  return result.stdout.trim();
}

it('hands a committed member result through HTTP to isolated host review without moving host HEAD', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-handoff-'));
  roots.push(root);
  const host = join(root, 'host');
  const member = join(root, 'member');
  const hostData = join(root, 'host-profile');
  const memberData = join(root, 'member-profile');
  mkdirSync(host); mkdirSync(hostData); mkdirSync(memberData);
  git(host, 'init', '-q');
  writeFileSync(join(host, 'base.txt'), 'base\n');
  git(host, 'add', 'base.txt');
  git(host, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'Base');
  const hostHead = git(host, 'rev-parse', 'HEAD');
  git(root, 'clone', '-q', host, member);

  const store = new StudioStore(join(hostData, 'studio.sqlite'));
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: host });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Synthetic task', description: 'Change only the example file.' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic workspace',
      projectId: project.id, ownerName: 'Owner' });
    const runner = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret,
      'Runner');
    const observer = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret,
      'Observer');
    setTeamCapabilityGrant(store.db, owner.credential, project.id, runner.member.id,
      'start_agent', true);
    setTeamCapabilityGrant(store.db, owner.credential, project.id, runner.member.id,
      'share_result', true);
    const deviceId = randomUUID();
    const reserved = reserveTeamMemberRun(store, { credential: runner.credential,
      projectId: project.id, cardId: card.id, deviceId, expectedRevision: 0,
      mutationId: randomUUID() }).run;
    claimTeamMemberRun(store, { credential: runner.credential, projectId: project.id,
      runId: reserved.id, deviceId });
    const worktreeBase = join(memberData, 'worktrees');
    mkdirSync(join(worktreeBase, project.id), { recursive: true });
    const worktree = join(worktreeBase, project.id, reserved.id);
    git(member, 'worktree', 'add', '-q', '-b', `branchloom/member-${reserved.id}`,
      worktree, reserved.baseCommit);
    mkdirSync(join(worktree, 'src'));
    writeFileSync(join(worktree, 'src', 'example.ts'), 'export const answer = 42;\n');
    git(worktree, 'add', 'src/example.ts');
    git(worktree, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '-qm', 'Add example');
    const memberHead = git(worktree, 'rev-parse', 'HEAD');
    const finished = reportTeamMemberRun(store, { credential: runner.credential,
      projectId: project.id, runId: reserved.id, deviceId, state: 'succeeded',
      exitCode: 0, changedPaths: ['src/example.ts'] });
    const prepared = await prepareTeamMemberBundle({ run: finished, worktreeBase,
      appDataDirectory: memberData, confirmedHeadCommit: memberHead });
    const origin = await coordinator.start();
    const connection = { workspaceId: owner.workspaceId, memberId: runner.member.id,
      coordinatorUrl: origin, credential: runner.credential };
    const client = new TeamRemoteClient({ get: async () => connection } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore);
    const bundle = readFileSync(prepared.bundlePath);
    const receipt = await client.uploadMemberResult({ workspaceId: owner.workspaceId,
      manifest: prepared.manifest, bundle });
    expect(receipt.manifest).toMatchObject({ transferId: prepared.manifest.transferId,
      runId: reserved.id, baseCommit: hostHead, headCommit: memberHead,
      changedPaths: ['src/example.ts'] });
    expect(await client.memberResultReceipt({ workspaceId: owner.workspaceId,
      projectId: project.id, transferId: receipt.manifest.transferId })).toEqual(receipt);
    expect(await client.uploadMemberResult({ workspaceId: owner.workspaceId,
      manifest: prepared.manifest, bundle })).toEqual(receipt);

    const transferStore = new TeamMemberTransferStore(store.db, hostData);
    expect(transferStore.listProjectReceipts(project.id)).toEqual([receipt]);
    expect((await fetch(`${origin}/v1/projects/${project.id}/member-results/${receipt.manifest.transferId}`, {
      headers: { Authorization: `Bearer ${observer.credential}` },
    })).status).toBe(403);
    const review = importTeamMemberResultForReview({ transferStore,
      transferId: receipt.manifest.transferId, hostCheckoutPath: host,
      appDataDirectory: hostData });
    expect(review.headCommit).toBe(memberHead);
    expect(review.hostAdvancedSinceBase).toBe(false);
    expect(relative(realpathSync.native(hostData), realpathSync.native(review.reviewPath)))
      .toMatch(/^team-member-reviews[\\/]/i);
    expect(git(review.reviewPath, 'rev-parse', 'HEAD')).toBe(memberHead);
    expect(readFileSync(join(review.reviewPath, 'src', 'example.ts'), 'utf8'))
      .toBe('export const answer = 42;\n');
    expect(git(host, 'rev-parse', 'HEAD')).toBe(hostHead);
    expect(existsSync(join(host, 'src', 'example.ts'))).toBe(false);
    expect(importTeamMemberResultForReview({ transferStore,
      transferId: receipt.manifest.transferId, hostCheckoutPath: host,
      appDataDirectory: hostData })).toEqual(review);
    expect(JSON.stringify(receipt)).not.toContain(memberData);
    expect(JSON.stringify(receipt)).not.toContain(runner.credential);
  } finally {
    await coordinator.close();
    store.close();
  }
});
