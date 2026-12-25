import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import type { TeamMemberRunSummary } from '../../src/main/team-workspace';
import type { TeamMemberResultPreview } from '../../src/main/team-member-result-preview';
import type { MemberTransferManifest, MemberTransferReceipt } from '../../src/main/team-member-transfer-store';
import type { PendingTeamMemberBundle } from '../../src/main/team-member-bundle-outbox';
import { TeamMemberResultSharing, type TeamMemberResultSharingDependencies } from '../../src/main/team-member-result-sharing';

function fixture() {
  const workspaceId = randomUUID();
  const projectId = randomUUID();
  const cardId = randomUUID();
  const runId = randomUUID();
  const memberId = randomUUID();
  const deviceId = randomUUID();
  const baseCommit = 'a'.repeat(40);
  const headCommit = 'b'.repeat(40);
  const bundle = Buffer.from('Synthetic bounded bundle.\n');
  const target = { workspaceId, projectId, cardId, runId };
  const manifest: MemberTransferManifest = {
    protocolVersion: 1, transferId: randomUUID(), workspaceId, projectId, cardId,
    runId, memberId, deviceId, baseCommit, headCommit, bundleBytes: bundle.length,
    bundleSha256: createHash('sha256').update(bundle).digest('hex'),
    changedPaths: ['src/example.ts'], createdAt: new Date().toISOString(),
  };
  const run: TeamMemberRunSummary = {
    id: runId, workspaceId, projectId, cardId, actorId: memberId, deviceId,
    mutationId: randomUUID(), cardRevision: 0, baseCommit, cardTitle: 'Synthetic result',
    state: 'succeeded', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    expiresAt: new Date().toISOString(), exitCode: 0, changedPaths: ['src/example.ts'],
  };
  const preview: TeamMemberResultPreview = {
    runId, cardId, baseCommit, headCommit, branch: `branchloom/member-${runId}`,
    commitCount: 1, commits: [{ hash: headCommit, subject: 'Synthetic change' }],
    commitsTruncated: false, changedPaths: ['src/example.ts'], pathsTruncated: false,
    blockers: [], eligibleForContentReview: true,
  };
  const receipt: MemberTransferReceipt = { manifest, state: 'quarantined',
    receivedAt: new Date().toISOString() };
  const bundlePath = join(tmpdir(), `synthetic-${randomUUID()}`, 'result.bundle');
  let saved: PendingTeamMemberBundle | null = null;
  let canShareResult = true;
  let noResultPickup = false;
  let savedMemberId = memberId;
  let currentRun = run;
  let remoteReceipt: MemberTransferReceipt | null = null;
  let corrupt = false;
  const buildBundle = vi.fn(async () => ({ manifest, bundlePath }));
  const inspect = vi.fn(() => preview);
  const uploadMemberResult = vi.fn(async () => receipt);
  const memberResultReceipt = vi.fn(async () => remoteReceipt);
  const discardBundle = vi.fn(() => undefined);
  const outbox = {
    list: vi.fn(async (filter: { workspaceId: string; projectId: string; memberId: string; deviceId: string }) =>
      saved && saved.manifest.workspaceId === filter.workspaceId &&
      saved.manifest.projectId === filter.projectId && saved.manifest.memberId === filter.memberId &&
      saved.manifest.deviceId === filter.deviceId ? [saved] : []),
    get: vi.fn(async (identity: { transferId: string; workspaceId: string; projectId: string;
      cardId: string; runId: string; memberId: string; deviceId: string }) => {
      if (corrupt) throw new Error('Pending member bundle is missing or changed.');
      return saved && Object.entries(identity).every(([key, value]) =>
        saved!.manifest[key as keyof MemberTransferManifest] === value) ? saved : null;
    }),
    enqueue: vi.fn(async (item: PendingTeamMemberBundle) => {
      if (saved) throw new Error('This member run already has a different pending bundle.');
      saved = item;
    }),
    acknowledge: vi.fn(async () => { saved = null; }),
  };
  const dependencies = {
    connections: { get: async () => ({ workspaceId, memberId: savedMemberId }) },
    device: { deviceId: () => deviceId },
    outbox,
    remote: {
      workspace: async () => ({ member: { id: memberId, workspaceId,
        displayName: 'Synthetic member', role: 'developer' as const, revokedAt: null },
      projects: [{ id: projectId, name: 'Synthetic project', canEditDraft: true,
        canManageTask: false, canStartAgent: true, canShareResult }], ...(noResultPickup && { noResultPickup }) }),
      memberRunForCard: async () => currentRun,
      memberResultReceipt,
      uploadMemberResult,
    },
    worktreeBase: join(tmpdir(), 'synthetic-worktrees'),
    appDataDirectory: join(tmpdir(), 'synthetic-app-data'),
    buildBundle,
    inspect,
    discardBundle,
    readBundle: async () => bundle,
  } as unknown as TeamMemberResultSharingDependencies;
  const sharing = new TeamMemberResultSharing(dependencies);
  return { target, manifest, receipt, bundle, run, sharing, outbox, buildBundle, inspect,
    uploadMemberResult, memberResultReceipt, discardBundle,
    pending: () => saved, setReceipt: (value: MemberTransferReceipt | null) => { remoteReceipt = value; },
    setShareRight: (value: boolean) => { canShareResult = value; },
    setNoPickup: (value: boolean) => { noResultPickup = value; },
    setSavedMember: (value: string) => { savedMemberId = value; },
    setRun: (value: typeof run) => { currentRun = value; },
    setCorrupt: (value: boolean) => { corrupt = value; },
    setPreview: (value: TeamMemberResultPreview) => { inspect.mockReturnValue(value); },
  };
}

it('prepares once, exposes no local path and uploads the exact saved package on a separate click', async () => {
  const f = fixture();
  const prepared = await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  expect(prepared).toEqual(f.manifest);
  expect(JSON.stringify(prepared)).not.toContain('synthetic-app-data');
  expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
  expect(await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit })).toEqual(f.manifest);
  expect(f.buildBundle).toHaveBeenCalledTimes(1);
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
  expect(await f.sharing.send({ ...f.target, transferId: f.manifest.transferId })).toEqual(f.receipt);
  expect(f.memberResultReceipt).toHaveBeenCalledWith({ workspaceId: f.target.workspaceId,
    projectId: f.target.projectId, transferId: f.manifest.transferId });
  expect(f.uploadMemberResult).toHaveBeenCalledTimes(1);
  expect(f.uploadMemberResult).toHaveBeenCalledWith({ workspaceId: f.target.workspaceId,
    manifest: f.manifest, bundle: f.bundle });
  expect(await f.sharing.pending(f.target)).toBeNull();
});

it('keeps an uncertain package and resolves the same transfer ID without a second upload', async () => {
  const f = fixture();
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  f.uploadMemberResult.mockRejectedValueOnce(new Error('Member result upload status is uncertain.'));
  await expect(f.sharing.send({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('uncertain');
  expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
  expect(await f.sharing.checkReceipt({ ...f.target, transferId: f.manifest.transferId })).toBeNull();
  f.setReceipt(f.receipt);
  expect(await f.sharing.checkReceipt({ ...f.target, transferId: f.manifest.transferId }))
    .toEqual(f.receipt);
  expect(f.uploadMemberResult).toHaveBeenCalledTimes(1);
  expect(f.buildBundle).toHaveBeenCalledTimes(1);
  expect(await f.sharing.pending(f.target)).toBeNull();
});

it('blocks revoked sharing rights and stale or edited worktrees, while allowing local cancellation', async () => {
  const f = fixture();
  f.setShareRight(false);
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit }))
    .rejects.toThrow('not permitted');
  f.setShareRight(true);
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  f.setPreview({ ...f.inspect.mock.results.at(-1)!.value, eligibleForContentReview: false,
    blockers: ['Dirty worktree'] });
  await expect(f.sharing.send({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('Cancel and inspect');
  f.setShareRight(false);
  await expect(f.sharing.send({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('not permitted');
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
  await f.sharing.cancel({ ...f.target, transferId: f.manifest.transferId });
  expect(await f.sharing.pending(f.target)).toBeNull();
});

it('neither packs nor sends a result that nobody could pick up, but still finds one that arrived earlier', async () => {
  const f = fixture(), transfer = { ...f.target, transferId: f.manifest.transferId };
  f.setNoPickup(true);
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit })).rejects.toThrow('Nobody can pick up results in this cloud project yet.');
  expect(f.buildBundle).not.toHaveBeenCalled();
  f.setNoPickup(false);
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  f.setNoPickup(true);
  await expect(f.sharing.send(transfer)).rejects.toThrow('Nobody can pick up results in this cloud project yet.');
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
  expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
  f.setReceipt(f.receipt);
  expect(await f.sharing.send(transfer)).toEqual(f.receipt);
});

it('rejects a different saved member, wrong run and corrupt package without uploading', async () => {
  const f = fixture();
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  f.setSavedMember(randomUUID());
  await expect(f.sharing.send({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('unavailable');
  f.setSavedMember(f.manifest.memberId);
  f.setRun({ ...f.run, id: randomUUID() });
  await expect(f.sharing.send({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('not the current confirmed');
  f.setCorrupt(true);
  await expect(f.sharing.send({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('missing or changed');
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
});

it('rejects a receipt with changed metadata and retains the package for inspection', async () => {
  const f = fixture();
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  f.setReceipt({ ...f.receipt, manifest: { ...f.manifest, headCommit: 'c'.repeat(40) } });
  await expect(f.sharing.checkReceipt({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('does not match');
  expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
});

it('does not cancel or reconcile a package while its exact upload is in progress', async () => {
  const f = fixture();
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  let finishUpload: ((receipt: MemberTransferReceipt) => void) | undefined;
  f.uploadMemberResult.mockImplementationOnce(() => new Promise<MemberTransferReceipt>((resolve) => {
    finishUpload = resolve;
  }));
  const sending = f.sharing.send({ ...f.target, transferId: f.manifest.transferId });
  await vi.waitFor(() => expect(f.uploadMemberResult).toHaveBeenCalledTimes(1));
  await expect(f.sharing.cancel({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('current member result upload');
  await expect(f.sharing.checkReceipt({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('current member result upload');
  finishUpload!(f.receipt);
  await expect(sending).resolves.toEqual(f.receipt);
});

it('coalesces simultaneous preparation for one inspected HEAD without creating a second package', async () => {
  const f = fixture();
  let finishBuild: ((value: { manifest: MemberTransferManifest; bundlePath: string }) => void) | undefined;
  f.buildBundle.mockImplementationOnce(() => new Promise((resolve) => { finishBuild = resolve; }));
  const input = { ...f.target, confirmedHeadCommit: f.manifest.headCommit };
  const first = f.sharing.prepare(input);
  await vi.waitFor(() => expect(f.buildBundle).toHaveBeenCalledTimes(1));
  const second = f.sharing.prepare(input);
  await expect(f.sharing.prepare({ ...input, confirmedHeadCommit: 'c'.repeat(40) }))
    .rejects.toThrow('current member package preparation');
  await expect(f.sharing.cancel({ ...f.target, transferId: f.manifest.transferId }))
    .rejects.toThrow('current member package preparation');
  finishBuild!({ manifest: f.manifest, bundlePath: join(tmpdir(), 'synthetic-package', 'result.bundle') });
  await expect(first).resolves.toEqual(f.manifest);
  await expect(second).resolves.toEqual(f.manifest);
  expect(f.buildBundle).toHaveBeenCalledTimes(1);
  expect(f.outbox.enqueue).toHaveBeenCalledTimes(1);
});
