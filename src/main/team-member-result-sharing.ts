import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { TeamConnectionStore } from './team-connection-store';
import type { TeamMemberDevice } from './team-member-device';
import { discardPreparedMemberBundle, prepareTeamMemberBundle } from './team-member-bundle';
import type { MemberBundleIdentity, PendingTeamMemberBundle, TeamMemberBundleOutboxStore } from './team-member-bundle-outbox';
import { memberFileReview, previewTeamMemberResult } from './team-member-result-preview';
import { RESULT_CHANGED, saveOpenMemberResult } from './team-member-result-saving';
import type { TeamRemoteClient } from './team-remote-client';
import type { MemberTransferManifest, MemberTransferReceipt } from './team-member-transfer-store';
import type { TeamMemberRunSummary } from './team-workspace';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{40,64}$/i;
const MANIFEST_FIELDS: Array<keyof MemberTransferManifest> = [
  'protocolVersion', 'transferId', 'workspaceId', 'projectId', 'cardId', 'runId',
  'memberId', 'deviceId', 'baseCommit', 'headCommit', 'bundleBytes',
  'bundleSha256', 'changedPaths', 'createdAt',
];

export interface MemberResultTarget {
  workspaceId: string;
  projectId: string;
  cardId: string;
  runId: string;
}

/** What the member looked at: the last commit, and `open.seen` of the preview as long as there are files without one. */
export interface PrepareMemberResult extends MemberResultTarget {
  confirmedHeadCommit: string;
  confirmedOpen?: string;
  confirmedFileSet?: string;
}

export interface MemberResultTransferTarget extends MemberResultTarget {
  transferId: string;
  confirmedFileSet?: string;
  allowOwnerShare?: true;
}

function fileSetKey(token?: string): string {
  if (token !== undefined && (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token))) throw new Error(RESULT_CHANGED);
  return token ?? '';
}

function requireReviewedFiles(correction: boolean, run: TeamMemberRunSummary, paths: string[],
  confirmed?: string, packaged?: string[]): void {
  // Only projects using the reviewed-correction protocol expect an updated file report.
  const review = correction ? memberFileReview(run, paths) : undefined;
  if (review ? review.state !== 'changed' || review.token !== confirmed : confirmed !== undefined) throw new Error(RESULT_CHANGED);
  if (correction && packaged && JSON.stringify(paths) !== JSON.stringify(packaged)) throw new Error(RESULT_CHANGED);
}

export interface TeamMemberResultSharingDependencies {
  connections: Pick<TeamConnectionStore, 'get'> & Partial<Pick<TeamConnectionStore, 'sessionGuard'>>;
  device: Pick<TeamMemberDevice, 'deviceId'>;
  outbox: Pick<TeamMemberBundleOutboxStore, 'list' | 'get' | 'enqueue' | 'acknowledge'>;
  remote: Pick<TeamRemoteClient, 'workspace' | 'memberRunForCard' | 'memberResultReceipt' | 'uploadMemberResult'>;
  worktreeBase: string;
  appDataDirectory: string;
  /** Optional seams for deterministic tests; production uses the Git helpers above. */
  buildBundle?: typeof prepareTeamMemberBundle;
  inspect?: typeof previewTeamMemberResult;
  save?: typeof saveOpenMemberResult;
  discardBundle?: typeof discardPreparedMemberBundle;
  readBundle?: typeof readFile;
}

function checkedTarget(input: MemberResultTarget, transferId?: string): void {
  if (!input || ![input.workspaceId, input.projectId, input.cardId, input.runId,
    ...(transferId === undefined ? [] : [transferId])]
    .every((id) => typeof id === 'string' && UUID.test(id))) {
    throw new Error('Invalid member result sharing target.');
  }
}

function replyManifest(value: MemberTransferReceipt | MemberTransferManifest): MemberTransferManifest {
  return 'manifest' in value ? value.manifest : value;
}

function sameManifest(left: MemberTransferManifest, right: MemberTransferManifest): boolean {
  return MANIFEST_FIELDS.every((field) => JSON.stringify(left[field]) === JSON.stringify(right[field]));
}

/**
 * Explicit local sharing only. It never starts an agent, recreates a saved
 * package during retry, imports code, merges or pushes the project.
 */
export class TeamMemberResultSharing {
  // All windows on this device must agree on one action for a given run.
  private readonly active = new Map<string,
    | { kind: 'preparing'; head: string; promise: Promise<MemberTransferManifest> }
    | { kind: 'sending'; transfer: string; promise: Promise<MemberTransferReceipt> }
    | { kind: 'settling' }>();

  constructor(private readonly deps: TeamMemberResultSharingDependencies) {}

  private runKey(input: MemberResultTarget): string {
    return `${input.workspaceId}:${input.projectId}:${input.cardId}:${input.runId}`;
  }

  private requireIdle(key: string) {
    switch (this.active.get(key)?.kind) {
      case 'preparing': throw new Error('Wait for the current member package preparation to finish.');
      case 'sending': throw new Error('Wait for the current member result upload to finish.');
      case 'settling': throw new Error('Wait for the current receipt check or cancellation to finish.');
    }
  }

  private async localIdentity(input: MemberResultTarget): Promise<{ memberId: string; deviceId: string }> {
    checkedTarget(input);
    const connection = await this.deps.connections.get(input.workspaceId);
    const deviceId = this.deps.device.deviceId();
    if (!connection || connection.workspaceId !== input.workspaceId ||
      !UUID.test(connection.memberId) || !UUID.test(deviceId)) {
      throw new Error('This result is unavailable for the saved member and device.');
    }
    return { memberId: connection.memberId, deviceId };
  }

  /** Outbox writes can finish after a sign-out. Check the shared promise before any window
   * sees the reply, outside the write's cleanup path so a saved package remains intact. */
  private async localReply<T extends MemberTransferManifest | MemberTransferReceipt | null>(
    input: MemberResultTarget, work: (check: () => void) => Promise<T>,
  ): Promise<T> {
    const current = this.deps.connections.sessionGuard?.(input.workspaceId);
    const device = this.deps.device.deviceId();
    const unavailable = () => new Error('This result is unavailable for the saved member and device.');
    const check = () => {
      if (current?.() === false || this.deps.device.deviceId() !== device) throw unavailable();
    };
    const value = await work(check).catch((error: unknown) => { check(); throw error; });
    if (value) {
      const manifest = replyManifest(value);
      const local = await this.localIdentity(input);
      if (local.memberId !== manifest.memberId || local.deviceId !== manifest.deviceId) throw unavailable();
    }
    check();
    return value;
  }

  private async currentGrant(input: MemberResultTarget & { allowOwnerShare?: true }, expected?: MemberBundleIdentity): Promise<{ memberId: string; deviceId: string; noPickup: boolean; correction: boolean; owner: boolean }> {
    const local = await this.localIdentity(input);
    if (expected && (local.memberId !== expected.memberId || local.deviceId !== expected.deviceId)) {
      throw new Error('This result is unavailable for the saved member and device.');
    }
    const workspace = await this.deps.remote.workspace(input.workspaceId);
    const project = workspace.projects.find((item) => item.id === input.projectId);
    const correction = workspace.resultPickup === true && !!(project?.memberCorrections || workspace.memberCorrections);
    if (workspace.member.id !== local.memberId || workspace.member.workspaceId !== input.workspaceId ||
      (input.allowOwnerShare !== undefined && (input.allowOwnerShare !== true || !correction ||
        workspace.ownerCorrectionPickup !== true || workspace.member.role === 'owner')) ||
      workspace.member.revokedAt || !project?.canShareResult || (correction && (!project.canStartAgent || project.archived))) {
      throw new Error('Sharing this member result is not permitted for this project.');
    }
    return { ...local, noPickup: workspace.noResultPickup === true, correction, owner: workspace.member.role === 'owner' };
  }

  private async currentRun(input: MemberResultTarget): Promise<{ run: TeamMemberRunSummary; correction: boolean }> {
    const local = await this.currentGrant(input);
    // A package that nobody can collect would only look delivered.
    if (local.noPickup) throw new Error('Nobody can pick up results in this cloud project yet. Your result stays on this device.');
    const run = await this.deps.remote.memberRunForCard(input);
    if (!run || run.id !== input.runId || run.workspaceId !== input.workspaceId ||
      run.projectId !== input.projectId || run.cardId !== input.cardId ||
      run.actorId !== local.memberId || run.deviceId !== local.deviceId ||
      run.state !== 'succeeded' || run.exitCode !== 0 ||
      typeof run.baseCommit !== 'string' || !HASH.test(run.baseCommit)) {
      throw new Error('This member result is not the current confirmed run on this device.');
    }
    if (local.correction && (run.earlierCorrection || (local.owner && run.ownerCorrection !== 'ready'))) throw new Error(RESULT_CHANGED);
    return { run, correction: local.correction };
  }

  private async saved(input: MemberResultTarget, local?: { memberId: string; deviceId: string }): Promise<PendingTeamMemberBundle | null> {
    local ??= await this.localIdentity(input);
    const items = await this.deps.outbox.list({ workspaceId: input.workspaceId,
      projectId: input.projectId, memberId: local.memberId, deviceId: local.deviceId });
    return items.find((item) => item.manifest.cardId === input.cardId &&
      item.manifest.runId === input.runId) ?? null;
  }

  private identity(input: MemberResultTransferTarget, memberId: string, deviceId: string): MemberBundleIdentity {
    return { transferId: input.transferId, workspaceId: input.workspaceId,
      projectId: input.projectId, cardId: input.cardId, runId: input.runId, memberId, deviceId };
  }

  /** Read only local protected metadata. A corrupt/missing bundle remains visible for cancellation. */
  async pending(input: MemberResultTarget): Promise<MemberTransferManifest | null> {
    checkedTarget(input);
    return this.localReply(input, async () => (await this.saved(input))?.manifest ?? null);
  }

  /** The first deliberate click packages exactly what was inspected and saves it before any upload. Open files become a commit first. */
  async prepare(input: PrepareMemberResult): Promise<MemberTransferManifest> {
    checkedTarget(input);
    if (typeof input.confirmedHeadCommit !== 'string' || !HASH.test(input.confirmedHeadCommit) ||
      (input.confirmedOpen !== undefined && (typeof input.confirmedOpen !== 'string' || !HASH.test(input.confirmedOpen)))) {
      throw new Error('Invalid inspected member result HEAD.');
    }
    const key = this.runKey(input), head = `${input.confirmedHeadCommit}:${input.confirmedOpen ?? ''}:${fileSetKey(input.confirmedFileSet)}`;
    const active = this.active.get(key);
    if (active?.kind === 'preparing' && active.head === head) return active.promise;
    this.requireIdle(key);
    const task = this.localReply(input, (check) => this.prepareOnce(input, check)).finally(() => { this.active.delete(key); });
    this.active.set(key, { kind: 'preparing', head, promise: task });
    return task;
  }

  private async prepareOnce(input: PrepareMemberResult, check: () => void): Promise<MemberTransferManifest> {
    const original = await this.localIdentity(input);
    const existing = await this.saved(input, original);
    const { run, correction } = await this.currentRun(input);
    const current = await this.localIdentity(input);
    if (run.actorId !== original.memberId || run.deviceId !== original.deviceId ||
      current.memberId !== original.memberId || current.deviceId !== original.deviceId) {
      throw new Error('This result is unavailable for the saved member and device.');
    }
    let head = input.confirmedHeadCommit;
    const inspect = this.deps.inspect ?? previewTeamMemberResult;
    let preview = inspect({ run, worktreeBase: this.deps.worktreeBase });
    if (!preview.eligibleForContentReview || preview.headCommit !== head || preview.open?.seen !== input.confirmedOpen) {
      throw new Error(RESULT_CHANGED);
    }
    requireReviewedFiles(correction, run, preview.changedPaths, input.confirmedFileSet);
    check();
    // A pending package holds an older state then, and only the member may give it up.
    if (preview.open && !existing) {
      head = (this.deps.save ?? saveOpenMemberResult)({ run, worktreeBase: this.deps.worktreeBase, headCommit: head, seen: preview.open.seen });
      preview = inspect({ run, worktreeBase: this.deps.worktreeBase });
      if (!preview.eligibleForContentReview || preview.headCommit !== head || preview.open) throw new Error(RESULT_CHANGED);
    }
    if (existing) {
      if (preview.open || existing.manifest.headCommit !== head ||
        existing.manifest.baseCommit !== run.baseCommit) {
        throw new Error('Another package for this run is pending. Cancel it before preparing a changed result.');
      }
      const checked = await this.deps.outbox.get(this.identity({ ...input,
        transferId: existing.manifest.transferId }, original.memberId, original.deviceId));
      if (!checked) throw new Error('The pending member package is unavailable.');
      return checked.manifest;
    }
    const build = this.deps.buildBundle ?? prepareTeamMemberBundle;
    const prepared = await build({ run, worktreeBase: this.deps.worktreeBase,
      appDataDirectory: this.deps.appDataDirectory, confirmedHeadCommit: head });
    try {
      const { run: current, correction: stillCorrection } = await this.currentRun(input);
      if (correction !== stillCorrection) throw new Error(RESULT_CHANGED);
      const after = inspect({ run: current, worktreeBase: this.deps.worktreeBase });
      requireReviewedFiles(correction, current, after.changedPaths, input.confirmedFileSet, prepared.manifest.changedPaths);
      check();
      // Saving the approved files must leave exactly that commit, with nothing newer beside it.
      if (after.open || after.headCommit !== head) throw new Error(RESULT_CHANGED);
      if (current.baseCommit !== prepared.manifest.baseCommit ||
        after.headCommit !== prepared.manifest.headCommit || !after.eligibleForContentReview ||
        prepared.manifest.workspaceId !== input.workspaceId ||
        prepared.manifest.projectId !== input.projectId ||
        prepared.manifest.cardId !== input.cardId ||
        prepared.manifest.runId !== input.runId ||
        prepared.manifest.memberId !== current.actorId ||
        prepared.manifest.deviceId !== current.deviceId) {
        throw new Error('The member result changed while preparing the package.');
      }
      await this.deps.outbox.enqueue(prepared);
      return prepared.manifest;
    } catch (error) {
      try { (this.deps.discardBundle ?? discardPreparedMemberBundle)({
        appDataDirectory: this.deps.appDataDirectory, bundlePath: prepared.bundlePath }); }
      catch { /* The package remains inside this local app profile; do not hide the original failure. */ }
      throw error;
    }
  }

  private async checkedPending(input: MemberResultTransferTarget, metadataOnly = false): Promise<{
    item: PendingTeamMemberBundle; identity: MemberBundleIdentity;
  }> {
    checkedTarget(input, input.transferId);
    const local = await this.localIdentity(input);
    const identity = this.identity(input, local.memberId, local.deviceId);
    // Once acknowledged, the file can be gone before the outbox entry is cleared.
    const item = metadataOnly ? await this.saved(input, local) : await this.deps.outbox.get(identity);
    if (!item || (Object.keys(identity) as (keyof MemberBundleIdentity)[])
      .some((key) => identity[key] !== item.manifest[key])) {
      throw new Error('The pending member package is unavailable on this device.');
    }
    return { item, identity };
  }

  private async confirmedReceipt(input: MemberResultTransferTarget,
    item: PendingTeamMemberBundle): Promise<MemberTransferReceipt | null> {
    const receipt = await this.deps.remote.memberResultReceipt({ workspaceId: input.workspaceId,
      projectId: input.projectId, transferId: input.transferId });
    if (receipt && !sameManifest(receipt.manifest, item.manifest)) {
      throw new Error('The coordinator receipt does not match this saved package.');
    }
    return receipt;
  }

  private async finalize(item: PendingTeamMemberBundle, identity: MemberBundleIdentity, check: () => void): Promise<void> {
    // The active account can change while a receipt or permission check is in flight.
    const current = await this.localIdentity(identity);
    if (current.memberId !== identity.memberId || current.deviceId !== identity.deviceId) {
      throw new Error('This result is unavailable for the saved member and device.');
    }
    check();
    if (existsSync(item.bundlePath)) {
      (this.deps.discardBundle ?? discardPreparedMemberBundle)({
        appDataDirectory: this.deps.appDataDirectory, bundlePath: item.bundlePath });
    }
    await this.deps.outbox.acknowledge(identity);
  }

  /** Resolve an uncertain reply by GET only. Never sends bytes or builds a new package. */
  async checkReceipt(input: MemberResultTransferTarget): Promise<MemberTransferReceipt | null> {
    checkedTarget(input, input.transferId);
    const key = this.runKey(input);
    this.requireIdle(key);
    this.active.set(key, { kind: 'settling' });
    try {
      return await this.localReply(input, async (check) => {
        const { item, identity } = await this.checkedPending(input, true);
        await this.currentGrant(input, identity);
        const receipt = await this.confirmedReceipt(input, item);
        if (!receipt) return null;
        await this.currentGrant(input, identity);
        await this.finalize(item, identity, check);
        return receipt;
      });
    } finally { this.active.delete(key); }
  }

  /** The second deliberate click sends only the exact saved package and transfer ID. */
  async send(input: MemberResultTransferTarget): Promise<MemberTransferReceipt> {
    checkedTarget(input, input.transferId);
    const key = this.runKey(input), transfer = `${input.transferId}:${fileSetKey(input.confirmedFileSet)}:${input.allowOwnerShare === true}`;
    const active = this.active.get(key);
    if (active?.kind === 'sending' && active.transfer === transfer) return active.promise;
    this.requireIdle(key);
    const task = this.localReply(input, (check) => this.sendOnce(input, check)).finally(() => { this.active.delete(key); });
    this.active.set(key, { kind: 'sending', transfer, promise: task });
    return task;
  }

  private async sendOnce(input: MemberResultTransferTarget, check: () => void): Promise<MemberTransferReceipt> {
    const { item, identity } = await this.checkedPending(input);
    const grant = await this.currentGrant(input, identity);
    const prior = await this.confirmedReceipt(input, item);
    if (prior) {
      await this.currentGrant(input, identity);
      await this.finalize(item, identity, check);
      return prior;
    }
    const { run, correction } = await this.currentRun(input);
    if (correction !== grant.correction) throw new Error(RESULT_CHANGED);
    requireReviewedFiles(correction, run, item.manifest.changedPaths, input.confirmedFileSet);
    // Check the worktree after the asynchronous read. An edit need not move HEAD.
    const bytes = await (this.deps.readBundle ?? readFile)(item.bundlePath);
    check();
    const current = await this.currentGrant(input, identity);
    if (current.noPickup || grant.correction !== current.correction ||
      run.actorId !== identity.memberId || run.deviceId !== identity.deviceId) {
      throw new Error('Sharing this member result is not permitted for this project.');
    }
    const preview = (this.deps.inspect ?? previewTeamMemberResult)({ run, worktreeBase: this.deps.worktreeBase });
    if (preview.open || !preview.eligibleForContentReview || preview.headCommit !== item.manifest.headCommit ||
      preview.baseCommit !== item.manifest.baseCommit) {
      throw new Error('The local result changed after packaging. Cancel and inspect it again.');
    }
    requireReviewedFiles(correction, run, preview.changedPaths, input.confirmedFileSet, item.manifest.changedPaths);
    // The client rehashes bytes, while the coordinator rechecks the live grant and run.
    check();
    const receipt = await this.deps.remote.uploadMemberResult({ workspaceId: input.workspaceId,
      manifest: item.manifest, bundle: bytes, ...input.allowOwnerShare && { allowOwnerShare: true as const } }, check);
    if (!sameManifest(receipt.manifest, item.manifest)) {
      throw new Error('The coordinator receipt does not match this saved package.');
    }
    await this.currentGrant(input, identity);
    await this.finalize(item, identity, check);
    return receipt;
  }

  /** Local cancellation remains possible after server-side share rights are revoked. */
  async cancel(input: MemberResultTransferTarget): Promise<void> {
    checkedTarget(input, input.transferId);
    const key = this.runKey(input);
    this.requireIdle(key);
    this.active.set(key, { kind: 'settling' });
    try {
      await this.localReply(input, async (check) => {
        const { item, identity } = await this.checkedPending(input, true);
        await this.finalize(item, identity, check);
        return null;
      });
    } finally { this.active.delete(key); }
  }
}
