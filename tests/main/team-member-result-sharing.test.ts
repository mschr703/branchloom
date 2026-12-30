import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import type { TeamMemberRunSummary } from '../../src/main/team-workspace';
import { memberFileReview, type TeamMemberResultPreview } from '../../src/main/team-member-result-preview';
import type { MemberTransferManifest, MemberTransferReceipt } from '../../src/main/team-member-transfer-store';
import type { PendingTeamMemberBundle } from '../../src/main/team-member-bundle-outbox';
import { TeamMemberResultSharing, type TeamMemberResultSharingDependencies } from '../../src/main/team-member-result-sharing';

function fixture(offers: { memberCorrections?: true; resultPickup?: true } = {}) {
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
  let canStartAgent = true;
  let noResultPickup = false;
  let savedMemberId = memberId;
  let activeMemberId = memberId;
  let localDevice = deviceId;
  let generation = 0;
  let currentRun = run;
  let remoteReceipt: MemberTransferReceipt | null = null;
  let corrupt = false;
  const buildBundle = vi.fn(async () => ({ manifest, bundlePath }));
  const inspect = vi.fn(() => preview);
  const save = vi.fn(() => manifest.headCommit);
  const readBundle = vi.fn(async () => bundle);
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
    connections: {
      get: async () => ({ workspaceId, memberId: savedMemberId }),
      sessionGuard: () => { const atStart = generation; return () => atStart === generation; },
    },
    device: { deviceId: () => localDevice },
    outbox,
    remote: {
      workspace: async () => ({ ...offers, member: { id: activeMemberId, workspaceId,
        displayName: 'Synthetic member', role: 'developer' as const, revokedAt: null },
      projects: [{ id: projectId, name: 'Synthetic project', canEditDraft: true,
        canManageTask: false, canStartAgent, canShareResult }], ...(noResultPickup && { noResultPickup }) }),
      memberRunForCard: async () => currentRun,
      memberResultReceipt,
      uploadMemberResult,
    },
    worktreeBase: join(tmpdir(), 'synthetic-worktrees'),
    appDataDirectory: join(tmpdir(), 'synthetic-app-data'),
    buildBundle,
    inspect, save,
    discardBundle,
    readBundle,
  } as unknown as TeamMemberResultSharingDependencies;
  const sharing = new TeamMemberResultSharing(dependencies);
  return { target, manifest, receipt, bundle, run, sharing, outbox, buildBundle, inspect, save, preview, readBundle,
    uploadMemberResult, memberResultReceipt, discardBundle,
    pending: () => saved, setReceipt: (value: MemberTransferReceipt | null) => { remoteReceipt = value; },
    setShareRight: (value: boolean) => { canShareResult = value; },
    setStartRight: (value: boolean) => { canStartAgent = value; },
    setNoPickup: (value: boolean) => { noResultPickup = value; },
    changeAccount: (id: string) => { savedMemberId = activeMemberId = id; },
    renewSession: () => { generation++; },
    changeDevice: (id: string) => { localDevice = id; },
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
    manifest: f.manifest, bundle: f.bundle }, expect.any(Function));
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

const uncommitted = { paths: ['src/late.ts'], more: false, seen: 'c'.repeat(40) };

it('requires the exact revised file list before saving and before sending a pending correction', async () => {
  const f = fixture({ resultPickup: true, memberCorrections: true });
  const run = { ...f.run, changedPaths: ['src/removed.ts'] };
  f.setRun(run);
  const review = memberFileReview(run, f.preview.changedPaths);
  expect(review).toMatchObject({ state: 'changed', before: 1, added: ['src/example.ts'], removed: ['src/removed.ts'] });
  if (review?.state !== 'changed') throw Error('Expected a changed file list.');
  const input = { ...f.target, confirmedHeadCommit: f.preview.headCommit, confirmedOpen: uncommitted.seen };
  const open = { ...f.preview, open: { ...uncommitted, paths: f.preview.changedPaths } };
  f.setPreview(open);
  await expect(f.sharing.prepare(input)).rejects.toThrow('changed after inspection');
  const other = memberFileReview({ ...run, deviceId: randomUUID() }, f.preview.changedPaths);
  if (other?.state !== 'changed') throw Error('Expected another file list.');
  await expect(f.sharing.prepare({ ...input, confirmedFileSet: other.token })).rejects.toThrow('changed after inspection');
  expect(f.save).not.toHaveBeenCalled();
  expect(f.buildBundle).not.toHaveBeenCalled();
  f.inspect.mockReturnValue(f.preview).mockReturnValueOnce(open);
  await expect(f.sharing.prepare({ ...input, confirmedFileSet: review.token })).resolves.toEqual(f.manifest);
  const delivery = { ...f.target, transferId: f.manifest.transferId };
  await expect(f.sharing.send(delivery)).rejects.toThrow('changed after inspection');
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
  expect(f.pending()?.manifest).toEqual(f.manifest);
  await expect(f.sharing.send({ ...delivery, confirmedFileSet: review.token })).resolves.toEqual(f.receipt);
  expect(f.uploadMemberResult).toHaveBeenCalledOnce();
});

it.each(['hidden', 'none', 'empty'] as const)('rejects a correction with a %s file list before a local save', async state => {
  const f = fixture({ resultPickup: true, memberCorrections: true });
  const run = state === 'empty' ? f.run : { ...f.run, changedPaths: [], ...(state === 'hidden' && { codeHidden: true as const }) };
  const paths = state === 'empty' ? [] : f.preview.changedPaths;
  expect(memberFileReview(run, paths)).toEqual({ state });
  f.setRun(run);
  f.setPreview({ ...f.preview, changedPaths: paths, open: uncommitted });
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.preview.headCommit, confirmedOpen: uncommitted.seen }))
    .rejects.toThrow('changed after inspection');
  expect(f.save).not.toHaveBeenCalled();
  expect(f.buildBundle).not.toHaveBeenCalled();
});

it('keeps ordinary member pickup independent of the originally reported file names', async () => {
  const f = fixture({ resultPickup: true });
  f.setRun({ ...f.run, changedPaths: [] });
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.preview.headCommit })).resolves.toEqual(f.manifest);
  await expect(f.sharing.send({ ...f.target, transferId: f.manifest.transferId })).resolves.toEqual(f.receipt);
});

it('blocks individual corrections when the start grant is revoked before preparation, before sending or while reading the bundle', async () => {
  const f = fixture({ resultPickup: true, memberCorrections: true });
  const wanted = { ...f.target, confirmedHeadCommit: f.manifest.headCommit }, transfer = { ...f.target, transferId: f.manifest.transferId };
  f.setStartRight(false);
  await expect(f.sharing.prepare(wanted)).rejects.toThrow('not permitted');
  expect(f.buildBundle).not.toHaveBeenCalled();
  f.setStartRight(true);
  await f.sharing.prepare(wanted);
  f.setStartRight(false);
  await expect(f.sharing.send(transfer)).rejects.toThrow('not permitted');
  expect(f.memberResultReceipt).not.toHaveBeenCalled();
  f.setStartRight(true);
  f.readBundle.mockImplementationOnce(async () => { f.setStartRight(false); return f.bundle; });
  await expect(f.sharing.send(transfer)).rejects.toThrow('not permitted');
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
  expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
  await f.sharing.cancel(transfer);
  expect(await f.sharing.pending(f.target)).toBeNull();
});

it.each([{}, { resultPickup: true }, { memberCorrections: true }] as const)('leaves the existing permission to send unchanged without both capabilities (%j)', async offers => {
  const f = fixture(offers);
  f.setStartRight(false);
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  expect(await f.sharing.send({ ...f.target, transferId: f.manifest.transferId })).toEqual(f.receipt);
  expect(f.uploadMemberResult).toHaveBeenCalledOnce();
});

it.each(['account', 'right'] as const)('leaves open files untouched when the %s changes while reading the outbox', async change => {
  const f = fixture({ resultPickup: true, memberCorrections: true });
  f.setPreview({ ...f.preview, open: uncommitted });
  f.outbox.list.mockImplementationOnce(async () => {
    if (change === 'account') f.changeAccount(randomUUID());
    else f.setShareRight(false);
    return [];
  });
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit, confirmedOpen: uncommitted.seen }))
    .rejects.toThrow(change === 'account' ? 'current confirmed run' : 'not permitted');
  expect(f.save).not.toHaveBeenCalled();
  expect(f.buildBundle).not.toHaveBeenCalled();
  expect(f.outbox.enqueue).not.toHaveBeenCalled();
});

it('prevents a concurrent confirmation from erasing the outbox between prepare and retry', async () => {
  const f = fixture();
  const wanted = { ...f.target, confirmedHeadCommit: f.manifest.headCommit };
  const transfer = { ...f.target, transferId: f.manifest.transferId };
  await f.sharing.prepare(wanted);
  f.setReceipt(f.receipt);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  f.outbox.list.mockImplementationOnce(async () => { await wait; return f.pending() ? [f.pending()!] : []; });
  const preparing = f.sharing.prepare(wanted);
  try {
    await expect(f.sharing.checkReceipt(transfer)).rejects.toThrow('current member package preparation');
    await expect(f.sharing.send(transfer)).rejects.toThrow('current member package preparation');
  } finally { release(); }
  await expect(preparing).resolves.toEqual(f.manifest);
  await expect(f.sharing.checkReceipt(transfer)).resolves.toEqual(f.receipt);
  expect(f.buildBundle).toHaveBeenCalledOnce();
  expect(f.outbox.enqueue).toHaveBeenCalledOnce();
  expect(await f.sharing.pending(f.target)).toBeNull();
});

it('discards a new package if uncommitted files appear while building it, even at the same HEAD', async () => {
  const f = fixture();
  f.inspect.mockReturnValueOnce(f.preview).mockReturnValueOnce({ ...f.preview, open: uncommitted });
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit }))
    .rejects.toThrow('changed');
  expect(f.discardBundle).toHaveBeenCalledOnce();
  expect(f.outbox.enqueue).not.toHaveBeenCalled();
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
});

it.each(['before', 'during'])('holds back a saved package for edits %s the local file read and never rebuilds it', async when => {
  const f = fixture(), transfer = { ...f.target, transferId: f.manifest.transferId };
  const input = { ...f.target, confirmedHeadCommit: f.manifest.headCommit };
  await f.sharing.prepare(input);
  const edit = () => f.setPreview({ ...f.preview, open: uncommitted });
  if (when === 'before') edit();
  else f.readBundle.mockImplementationOnce(async () => { edit(); return f.bundle; });
  await expect(f.sharing.send(transfer)).rejects.toThrow('Cancel and inspect');
  expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
  await expect(f.sharing.prepare({ ...input, confirmedOpen: uncommitted.seen })).rejects.toThrow('pending');
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
  expect(f.buildBundle).toHaveBeenCalledOnce();
});

it('acknowledges a delivered version even if local files have changed since then', async () => {
  const f = fixture(), transfer = { ...f.target, transferId: f.manifest.transferId };
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  f.setPreview({ ...f.preview, open: uncommitted });
  f.setReceipt(f.receipt);
  await expect(f.sharing.send(transfer)).resolves.toEqual(f.receipt);
  expect(await f.sharing.pending(f.target)).toBeNull();
  expect(f.readBundle).not.toHaveBeenCalled();
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
  expect(f.buildBundle).toHaveBeenCalledOnce();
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

it.each(['check', 'prior', 'sent'] as const)('leaves the right outbox intact when the signed-in member changes during %s', async (step) => {
  const f = fixture({ resultPickup: true, memberCorrections: true });
  const transfer = { ...f.target, transferId: f.manifest.transferId };
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  const changeAccount = async () => { f.changeAccount(randomUUID()); return f.receipt; };
  if (step === 'sent') f.uploadMemberResult.mockImplementationOnce(changeAccount);
  else f.memberResultReceipt.mockImplementationOnce(changeAccount);
  await expect(step === 'check' ? f.sharing.checkReceipt(transfer) : f.sharing.send(transfer))
    .rejects.toThrow('member and device');
  expect(f.outbox.acknowledge).not.toHaveBeenCalled();
  expect(f.uploadMemberResult).toHaveBeenCalledTimes(step === 'sent' ? 1 : 0);
  f.changeAccount(f.manifest.memberId);
  f.setReceipt(f.receipt);
  expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
  await expect(f.sharing.checkReceipt(transfer)).resolves.toEqual(f.receipt);
  expect(f.outbox.acknowledge).toHaveBeenCalledOnce();
});

it.each(['read', 'prior', 'sent', 'check'] as const)(
  'keeps the package if the same member signs in again during %s and reconciles by receipt only', async step => {
    const f = fixture({ resultPickup: true, memberCorrections: true });
    const transfer = { ...f.target, transferId: f.manifest.transferId };
    await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
    const renewAtReceipt = async () => { f.renewSession(); return f.receipt; };
    if (step === 'read') f.readBundle.mockImplementationOnce(async () => { f.renewSession(); return f.bundle; });
    else if (step === 'sent') f.uploadMemberResult.mockImplementationOnce(renewAtReceipt);
    else f.memberResultReceipt.mockImplementationOnce(renewAtReceipt);
    await expect(step === 'check' ? f.sharing.checkReceipt(transfer) : f.sharing.send(transfer))
      .rejects.toThrow('member and device');
    expect(f.outbox.acknowledge).not.toHaveBeenCalled();
    expect(f.discardBundle).not.toHaveBeenCalled();
    expect(f.uploadMemberResult).toHaveBeenCalledTimes(step === 'sent' ? 1 : 0);
    expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
    if (step === 'read') return;
    f.setReceipt(f.receipt);
    await expect(f.sharing.checkReceipt(transfer)).resolves.toEqual(f.receipt);
    expect(f.outbox.acknowledge).toHaveBeenCalledOnce();
    expect(f.readBundle).toHaveBeenCalledTimes(step === 'sent' ? 1 : 0);
    expect(f.uploadMemberResult).toHaveBeenCalledTimes(step === 'sent' ? 1 : 0);
  });

it('does not send after the local device changes during package reading', async () => {
  const f = fixture({ resultPickup: true, memberCorrections: true });
  const transfer = { ...f.target, transferId: f.manifest.transferId };
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  f.readBundle.mockImplementationOnce(async () => { f.changeDevice(randomUUID()); return f.bundle; });
  await expect(f.sharing.send(transfer)).rejects.toThrow('member and device');
  expect(f.outbox.acknowledge).not.toHaveBeenCalled();
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
});

it('serializes a receipt check against local cancellation and an attempted repeat upload', async () => {
  const f = fixture();
  const transfer = { ...f.target, transferId: f.manifest.transferId };
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  let finish!: (value: MemberTransferReceipt | null) => void;
  f.memberResultReceipt.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const checking = f.sharing.checkReceipt(transfer);
  await vi.waitFor(() => expect(f.memberResultReceipt).toHaveBeenCalledOnce());
  try {
    await expect(f.sharing.cancel(transfer)).rejects.toThrow('current receipt');
    await expect(f.sharing.send(transfer)).rejects.toThrow('current receipt');
    expect(f.outbox.acknowledge).not.toHaveBeenCalled();
    expect(f.uploadMemberResult).not.toHaveBeenCalled();
  } finally { finish(null); }
  expect(await checking).toBeNull();
  await f.sharing.cancel(transfer);
  expect(f.outbox.acknowledge).toHaveBeenCalledOnce();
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
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit }))
    .rejects.toThrow('current member result upload');
  const same = f.sharing.send({ ...f.target, transferId: f.manifest.transferId });
  finishUpload!(f.receipt);
  await expect(sending).resolves.toEqual(f.receipt);
  await expect(same).resolves.toEqual(f.receipt);
  expect(f.uploadMemberResult).toHaveBeenCalledOnce();
});

it.each(['account', 'session', 'device'] as const)('keeps the saved bundle private across a late %s change during enqueue', async change => {
  const f = fixture({ resultPickup: true, memberCorrections: true });
  const input = { ...f.target, confirmedHeadCommit: f.manifest.headCommit };
  const save = f.outbox.enqueue.getMockImplementation()!;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  f.outbox.enqueue.mockImplementationOnce(async item => { await save(item); await wait; });
  const first = f.sharing.prepare(input);
  await vi.waitFor(() => expect(f.pending()?.manifest).toEqual(f.manifest));
  if (change === 'account') f.changeAccount(randomUUID());
  else if (change === 'device') f.changeDevice(randomUUID());
  else f.renewSession();
  const second = f.sharing.prepare(input);
  release();
  await Promise.all([first, second].map(reply => expect(reply).rejects.toThrow('member and device')));
  expect(f.outbox.enqueue).toHaveBeenCalledOnce();
  expect(f.discardBundle).not.toHaveBeenCalled();
  expect(f.outbox.acknowledge).not.toHaveBeenCalled();
  expect(f.uploadMemberResult).not.toHaveBeenCalled();
  f.changeAccount(f.manifest.memberId);
  f.changeDevice(f.manifest.deviceId);
  expect(await f.sharing.pending(f.target)).toEqual(f.manifest);
});

it.each(['send', 'check'] as const)('does not expose a receipt or repeat work after a late account change in %s', async action => {
  const f = fixture({ resultPickup: true, memberCorrections: true });
  const transfer = { ...f.target, transferId: f.manifest.transferId };
  await f.sharing.prepare({ ...f.target, confirmedHeadCommit: f.manifest.headCommit });
  if (action === 'check') f.setReceipt(f.receipt);
  const acknowledge = f.outbox.acknowledge.getMockImplementation()!;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  f.outbox.acknowledge.mockImplementationOnce(async () => { await acknowledge(); await wait; });
  const first = action === 'send' ? f.sharing.send(transfer) : f.sharing.checkReceipt(transfer);
  await vi.waitFor(() => expect(f.outbox.acknowledge).toHaveBeenCalledOnce());
  f.changeAccount(randomUUID());
  const second = action === 'send' ? f.sharing.send(transfer) : null;
  release();
  await Promise.all([expect(first).rejects.toThrow('member and device'),
    ...(second ? [expect(second).rejects.toThrow('member and device')] : [])]);
  expect(f.outbox.acknowledge).toHaveBeenCalledOnce();
  expect(f.buildBundle).toHaveBeenCalledOnce();
  expect(f.uploadMemberResult).toHaveBeenCalledTimes(action === 'send' ? 1 : 0);
  expect(f.pending()).toBeNull();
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
