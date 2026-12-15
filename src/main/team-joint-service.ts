import { jointMessage } from '../shared/team-joint-messages';
import { randomUUID } from 'node:crypto';
import { TeamJointWatch } from './team-joint-watch';
import { JointProjectSnapshot } from './team-joint-project';
import type { JointProjectRequest, JointProjectPreview } from '../shared/team-joint-project';
import type { JointProject, JointWatchRequest, JointCancelWatch, JointBranchConsent, JointBranchCreate,
  JointBranchPreview, JointBranchCreated } from '../shared/team-joint-result';
import type Database from 'better-sqlite3';
import { TEAM_CARD_LIMIT, type TeamCoordinationRef } from '../shared/team-coordination';
import { validManagerId, validManagerCheck } from '../shared/team-manager-check-validation';
import type { JointScope, JointOverview, JointPart, JointTarget, JointSharePreview, JointConfirmShare, JointWithdrawal,
  JointBuild, JointOpen, JointResult } from '../shared/team-joint-result';
import type { TeamMemberRunSummary } from './team-workspace';
import type { TeamRemoteClient } from './team-remote-client';
import { localMemberWorktreePath, type TeamMemberDevice } from './team-member-device';
import { readTeamResultFile } from './team-result-file';
import { readTeamCheckoutHead } from './team-agent-checkout';
import { confirmedJointFolder, createJointBranch, reviewBranch, prepareJointCheckout, type JointReceipt } from './team-joint-checkout';
import { COMMIT, SHA, JOINT_MAX_FILES, disjointPaths, jointDigest, jointFiles, jointHash, jointInfo, jointPath,
  jointScope, type JointContribution } from './team-joint-files';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'checkoutSession' | 'jointResult' | 'memberRunForCard'>;
type Actor = Awaited<ReturnType<Remote['checkoutSession']>>;
type Device = Pick<TeamMemberDevice, 'deviceId' | 'checkout'>;
const INVALID = jointMessage.server;
const CHANGED = jointMessage.changed;
const INELIGIBLE = jointMessage.limits;
const MISSING = jointMessage.device;
const NOT_READY = jointMessage.setup;
const validHash = (value: unknown): value is string => typeof value === 'string' && SHA.test(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export function checkedJointOverview(raw: unknown, scope: JointScope): JointOverview {
  if (!object(raw) || Object.entries(scope).some(([k, v]) => raw[k] !== v) ||
    !validHash(raw.selection) || typeof raw.owner !== 'boolean' || typeof raw.baseCommit !== 'string' ||
    !COMMIT.test(raw.baseCommit) || !Array.isArray(raw.parts) || raw.parts.length < 2 || raw.parts.length > TEAM_CARD_LIMIT)
    throw Error(INVALID);
  const runs = new Set<string>(), cards = new Set<string>();
  const parts: JointPart[] = raw.parts.map(p => {
    if (!object(p) || !validManagerId(p.cardId) || !validManagerId(p.actorId) || !validManagerId(p.runId) ||
      typeof p.generation !== 'number' || !Number.isSafeInteger(p.generation) || p.generation < 0 ||
      runs.has(p.runId) || cards.has(p.cardId) || typeof p.canShare !== 'boolean' ||
      typeof p.fileCount !== 'number' || !Number.isSafeInteger(p.fileCount) || p.fileCount < 1 || p.fileCount > JOINT_MAX_FILES ||
      !(p.digest === null && p.sharedAt === null || p.canShare && validHash(p.digest) &&
        typeof p.sharedAt === 'string' && p.sharedAt.length <= 30 && Number.isFinite(Date.parse(p.sharedAt)))) throw Error(INVALID);
    const consent = p.branchConsent;
    if (consent !== undefined && (!object(consent) || typeof consent.granted !== 'boolean' || !p.digest ||
      typeof consent.revision !== 'number' || !Number.isSafeInteger(consent.revision) || consent.revision < 0 ||
      (consent.granted && !consent.revision))) throw Error(INVALID);
    cards.add(p.cardId); runs.add(p.runId);
    return { cardId: p.cardId, actorId: p.actorId, runId: p.runId, fileCount: p.fileCount, generation: p.generation, canShare: p.canShare,
      ...(consent ? { branchConsent: { granted: consent.granted as boolean, revision: consent.revision as number } } : {}),
      digest: p.digest, sharedAt: p.sharedAt };
  });
  const fingerprint = parts.every(p => p.digest) ? jointHash([raw.selection, parts.map(p => [p.generation, p.digest])]) : null;
  if (raw.fingerprint !== fingerprint || (raw.check !== undefined && (parts.length !== 2 ||
    !validManagerCheck(raw.check, [...cards])))) throw Error(INVALID);
  const view: JointOverview = { ...scope, selection: raw.selection, baseCommit: raw.baseCommit, parts, owner: raw.owner,
    fingerprint, ...(raw.check ? { check: raw.check } : {}) };
  if (raw.report !== undefined) {
    const report = raw.report;
    if (!object(report) || !fingerprint || typeof report.commit !== 'string' || !COMMIT.test(report.commit) ||
      report.commit.length !== view.baseCommit.length || report.commit === view.baseCommit ||
      typeof report.sharedAt !== 'string' || typeof report.checkedAt !== 'string' ||
      ![report.sharedAt, report.checkedAt].every(time => time.length <= 30 && Number.isFinite(Date.parse(time))) ||
      (view.check ? report.outcome !== 'fields-passed' && report.outcome !== 'fields-failed' : report.outcome !== 'assembled'))
      throw Error(INVALID);
    view.report = { checkedAt: report.checkedAt, sharedAt: report.sharedAt, commit: report.commit,
      outcome: report.outcome as NonNullable<JointOverview['report']>['outcome'] };
  }
  if (parts.some(p => p.branchConsent) && (!view.report || view.report.outcome === 'fields-failed'
    || parts.some(p => !p.branchConsent))) throw Error(INVALID);
  return view;
}

function checkedContributions(raw: unknown, overview: JointOverview): JointContribution[] {
  if (!Array.isArray(raw) || raw.length !== overview.parts.length) throw Error(INVALID);
  const data = raw.map((entry, index) => {
    const part = overview.parts[index]!;
    if (!object(entry) || entry.runId !== part.runId) throw Error(INVALID);
    const files = jointFiles(entry.files);
    if (files.length !== part.fileCount || jointDigest(overview, overview.baseCommit, part.cardId,
      part.runId, part.actorId, files) !== part.digest) throw Error(INVALID);
    return { runId: part.runId, files };
  });
  if (!disjointPaths(data.flatMap(row => row.files.map(f => f.path)))) throw Error(INVALID);
  return data;
}

function readLocal(root: string, names: string[]) {
  if (!names.length || names.length > JOINT_MAX_FILES || !names.every(jointPath) || !disjointPaths(names)) throw Error(INELIGIBLE);
  try {
    const content = names.map(path => {
      try {
        const bytes = readTeamResultFile(root, path);
        if (!Buffer.isBuffer(bytes)) throw Error(INELIGIBLE);
        return { path, data: bytes.toString('base64') };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { path, data: null };
        throw error;
      }
    });
    return jointFiles(content);
  } catch { throw Error(INELIGIBLE); }
}

type LocalStamp = { digest: string; scope: string };
const stamp = (scope: JointScope, run: TeamMemberRunSummary) => jointHash([
  scope.workspaceId, scope.projectId, scope.groupId, scope.revision, scope.memberId,
  run.cardId, run.id, run.deviceId, run.baseCommit,
]);

export class TeamJointService {
  readonly watch = new TeamJointWatch({
    inspect: async (scope, actor) => (await this.ownerAccess(scope, actor)).overview,
    build: async (scope, actor, overview, signal) => {
      if (!overview.fingerprint) throw Error(NOT_READY);
      await this.assemble({ ...scope, confirmed: true, fingerprint: overview.fingerprint }, actor, signal);
    },
  });
  private readonly approvals = new Map<string, { key: string; expires: number }>();
  private readonly active = new Set<string>();
  private readonly branchApprovals = new Map<string, { key: string; expires: number }>();
  private rendering = false;

  constructor(private readonly db: Database.Database, private readonly remote: Remote,
    private readonly device: Device, private readonly worktreeBase: string, private readonly appData: string,
    private readonly openFolder: (directory: string) => Promise<string>) {
    db.exec(`CREATE TABLE IF NOT EXISTS local_joint_results (
      run_id TEXT PRIMARY KEY, scope TEXT NOT NULL, digest TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_joint_previews (
      id TEXT PRIMARY KEY, receipt TEXT NOT NULL
    );`);
  }

  /** Local run boundary. Keep only a digest. A later change must never silently become part of this run. */
  record(run: TeamMemberRunSummary, group: TeamCoordinationRef, names: string[]) {
    const scope = jointScope({ workspaceId: run.workspaceId, projectId: run.projectId, memberId: run.actorId,
      groupId: group.id, revision: group.revision });
    if (run.deviceId !== this.device.deviceId() || !names.length) return;
    const root = localMemberWorktreePath(this.worktreeBase, run.projectId, run.id);
    if (!root) return;
    const digest = jointDigest(scope, run.baseCommit, run.cardId, run.id, run.actorId, readLocal(root, names));
    this.db.prepare('INSERT OR IGNORE INTO local_joint_results (run_id, scope, digest) VALUES (?, ?, ?)')
      .run(run.id, stamp(scope, run), digest);
  }

  private async actor(scope: JointScope): Promise<Actor> {
    const actor = await this.remote.checkoutSession(scope.workspaceId);
    if (actor.memberId !== scope.memberId) throw Error(CHANGED);
    return actor;
  }

  private async status(scope: JointScope, actor: Actor) {
    return checkedJointOverview(await this.remote.jointResult(scope, { action: 'status' }, actor), scope);
  }

  async overview(input: JointScope) {
    const scope = jointScope(input);
    return this.status(scope, await this.actor(scope));
  }

  private async local(input: JointTarget, actor: Actor, scope: JointScope) {
    if (!validManagerId(input.cardId) || !validManagerId(input.runId)) throw Error(INVALID);
    const [overview, run, workspace] = await Promise.all([this.status(scope, actor),
      this.remote.memberRunForCard({ ...scope, cardId: input.cardId }), this.remote.workspace(scope.workspaceId)]);
    await this.remote.checkoutSession(scope.workspaceId, actor);
    const part = overview.parts.find(p => p.cardId === input.cardId && p.runId === input.runId);
    if (part?.actorId !== scope.memberId || !part.canShare || workspace.member.id !== actor.memberId ||
      !workspace.projects.some(project => project.id === scope.projectId && project.canShareResult))
      throw Error(jointMessage.grant);
    if (!run || run.id !== part.runId || run.workspaceId !== scope.workspaceId || run.projectId !== scope.projectId ||
      run.cardId !== part.cardId || run.actorId !== actor.memberId || run.deviceId !== this.device.deviceId() ||
      run.baseCommit !== overview.baseCommit || run.state !== 'succeeded' || run.exitCode !== 0 ||
      run.stopRequestedAt || run.changedPaths.length !== part.fileCount) throw Error(MISSING);
    const saved = this.db.prepare('SELECT digest, scope FROM local_joint_results WHERE run_id = ?')
      .get(run.id) as LocalStamp | undefined;
    const root = localMemberWorktreePath(this.worktreeBase, run.projectId, run.id);
    if (!root) throw Error(MISSING);
    const files = readLocal(root, run.changedPaths);
    if (!saved || saved.scope !== stamp(scope, run)) throw Error(MISSING);
    const digest = jointDigest(scope, run.baseCommit, run.cardId, run.id, run.actorId, files);
    if (digest !== saved.digest) throw Error(jointMessage.diverged);
    const { selection } = overview;
    const key = jointHash([actor.fingerprint, selection, part.generation, digest]);
    return { files, digest, selection, key, run, generation: part.generation };
  }

  async preview(input: JointTarget): Promise<JointSharePreview> {
    const scope = jointScope(input);
    const { files, digest, selection, key, run, generation } = await this.local(input, await this.actor(scope), scope);
    const approval = randomUUID();
    for (const [id, value] of this.approvals) {
      if (value.expires <= Date.now() || value.key === key || this.approvals.size >= 24) this.approvals.delete(id);
    }
    this.approvals.set(approval, { key, expires: Date.now() + 300_000 });
    return { ...scope, cardId: run.cardId, runId: run.id, selection, digest, approval, generation,
      files: files.map(f => ({ ...jointInfo(f), text: f.data ? Buffer.from(f.data, 'base64').toString('utf8') : '' })) };
  }

  async confirm(input: JointConfirmShare) {
    const scope = jointScope(input);
    const approval = this.approvals.get(input.approval);
    this.approvals.delete(input.approval);
    if (!approval || input.confirmed !== true) throw Error(CHANGED);
    const actor = await this.actor(scope);
    const { files, digest, selection, key, run, generation } = await this.local(input, actor, scope);
    if (approval.key !== key || approval.expires <= Date.now() || digest !== input.digest || selection !== input.selection)
      throw Error(CHANGED);
    const next = checkedJointOverview(await this.remote.jointResult(scope, {
      action: 'share', cardId: run.cardId, runId: run.id, deviceId: run.deviceId, files, digest, selection, generation, confirmed: true,
    }, actor), scope);
    if (next.selection !== selection || !next.parts.some(p => p.runId === run.id && p.digest === digest))
      throw Error(INVALID);
    return next;
  }

  async branchConsent(input: JointBranchConsent) {
    const scope = jointScope(input);
    if (input.confirmed !== true || !validManagerId(input.cardId) || !validManagerId(input.runId)
      || typeof input.grant !== 'boolean' || !validHash(input.fingerprint) || !validHash(input.selection)
      || typeof input.commit !== 'string' || !COMMIT.test(input.commit)
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw Error(CHANGED);
    const actor = await this.actor(scope);
    const response = await this.remote.jointResult(scope, { action: 'branch-consent', runId: input.runId,
      cardId: input.cardId, deviceId: this.device.deviceId(), expectedRevision: input.expectedRevision, grant: input.grant,
      confirmed: true, fingerprint: input.fingerprint, commit: input.commit, selection: input.selection }, actor);
    const next = checkedJointOverview(response, scope);
    const part = next.parts.find(p => p.runId === input.runId && p.cardId === input.cardId && p.actorId === actor.memberId);
    if (next.selection !== input.selection || next.fingerprint !== input.fingerprint || next.report?.commit !== input.commit ||
      part?.branchConsent?.granted !== input.grant || part.branchConsent.revision !== input.expectedRevision + 1)
      throw Error(CHANGED);
    return next;
  }

  async withdraw(input: JointWithdrawal) {
    const scope = jointScope(input);
    if (input.confirmed !== true || !validManagerId(input.runId) || !validManagerId(input.cardId)
      || !validHash(input.digest) || !validHash(input.selection)) throw Error(CHANGED);
    const actor = await this.actor(scope);
    const next = checkedJointOverview(await this.remote.jointResult(scope, {
      action: 'withdraw', cardId: input.cardId, runId: input.runId, deviceId: this.device.deviceId(),
      digest: input.digest, selection: input.selection, generation: input.generation, confirmed: true,
    }, actor), scope);
    if (next.selection !== input.selection || !next.parts.some(p => p.runId === input.runId && p.digest === null))
      throw Error(INVALID);
    return next;
  }

  async watchState(input: JointProject) {
    if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) throw Error(INVALID);
    return this.watch.status(input, await this.remote.checkoutSession(input.workspaceId));
  }

  async schedule(input: JointWatchRequest) {
    return this.watch.start(input, await this.actor(jointScope(input)));
  }

  async cancel(input: JointCancelWatch) {
    if (!input || ![input.workspaceId, input.projectId, input.memberId, input.id].every(validManagerId)) throw Error(INVALID);
    this.watch.cancel(input, await this.remote.checkoutSession(input.workspaceId));
  }

  private async ownerAccess(scope: JointScope, actor: Actor) {
    const [response, workspace] = await Promise.all([
      this.remote.jointResult(scope, { action: 'verify' }, actor), this.remote.workspace(scope.workspaceId)]);
    const overview = checkedJointOverview(response, scope);
    if (!overview.owner || workspace.member.role !== 'owner' || workspace.member.id !== actor.memberId ||
      !workspace.projects.some(project => project.id === scope.projectId))
      throw Error(NOT_READY);
    const checkout = this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId);
    if (!checkout || await readTeamCheckoutHead(checkout) !== overview.baseCommit) throw Error(NOT_READY);
    await this.remote.checkoutSession(scope.workspaceId, actor);
    return { checkout, overview, id: jointHash([scope, overview.fingerprint]) };
  }

  private async ownerView(scope: JointScope, actor: Actor, input: JointBuild) {
    if (input.confirmed !== true || !validHash(input.fingerprint)) throw Error(NOT_READY);
    const current = await this.ownerAccess(scope, actor);
    if (current.overview.fingerprint !== input.fingerprint) throw Error(NOT_READY);
    return current;
  }

  private saved(id: string): JointReceipt | undefined {
    const row = this.db.prepare('SELECT receipt FROM local_joint_previews WHERE id = ?')
      .get(id) as { receipt: string } | undefined;
    if (row) return JSON.parse(row.receipt) as JointReceipt;
  }

  async build(input: JointBuild): Promise<JointResult> {
    return this.assemble(input, await this.actor(jointScope(input)));
  }

  private async assemble(input: JointBuild, actor: Actor, signal?: AbortSignal): Promise<JointResult> {
    const scope = jointScope(input);
    const { checkout, overview, id } = await this.ownerView(scope, actor, input);
    signal?.throwIfAborted();
    if (this.active.size) throw Error(jointMessage.busy);
    this.active.add(id);
    try {
      const previous = this.saved(id);
      let data: JointContribution[] | undefined;
      if (previous?.paths && previous.fingerprint === input.fingerprint && previous.baseCommit === overview.baseCommit) {
        try {
          const folder = await confirmedJointFolder(this.appData, previous);
          data = checkedContributions(overview.parts.map((part, i) => ({
            runId: part.runId, files: readLocal(folder, previous.paths![i] ?? []),
          })), overview);
        } catch { /* A missing or changed copy may only be replaced by an explicit new build. */ }
      }
      const localOnly = !!data || input.localOnly === true;
      if (!data) {
        if (localOnly) throw Error(jointMessage.local);
        signal?.throwIfAborted();
        const packet = await this.remote.jointResult(scope, { action: 'collect', selection: overview.selection,
          fingerprint: input.fingerprint, confirmed: true }, actor);
        if (!object(packet) || JSON.stringify(checkedJointOverview(packet.overview, scope)) !== JSON.stringify(overview))
          throw Error(CHANGED);
        data = checkedContributions(packet.contributions, overview);
      }
      signal?.throwIfAborted();
      const { result, receipt } = await prepareJointCheckout({ appData: this.appData, checkout, data, signal,
        overview, previous, localOnly, revalidate: async () => {
          signal?.throwIfAborted();
          const next = await this.ownerView(scope, actor, input);
          if (next.checkout !== checkout || JSON.stringify(next.overview) !== JSON.stringify(overview)) throw Error(CHANGED);
        } });
      signal?.throwIfAborted();
      this.db.prepare('INSERT OR REPLACE INTO local_joint_previews (id, receipt) VALUES (?, ?)').run(id, JSON.stringify(receipt));
      return result;
    } finally { this.active.delete(id); }
  }

  private async verified(input: JointProjectRequest, render = false) {
    const scope = jointScope(input);
    const actor = await this.actor(scope);
    const { id, overview, checkout } = await this.ownerView(scope, actor, input);
    const receipt = this.saved(id);
    if (!receipt || receipt.commit !== input.commit || receipt.fingerprint !== input.fingerprint ||
      receipt.baseCommit !== overview.baseCommit) throw Error(NOT_READY);
    const snapshot = render ? new JointProjectSnapshot(receipt) : undefined;
    const folder = await confirmedJointFolder(this.appData, receipt, snapshot?.collect);
    let preview: JointProjectPreview | undefined;
    if (snapshot) {
      checkedContributions(snapshot.contributions(), overview);
      if (receipt.contributions.some((part, i) => part.cardId !== overview.parts[i]?.cardId)) throw Error(CHANGED);
      preview = await snapshot.preview(folder, input);
    }
    const next = await this.ownerView(scope, actor, input);
    if (next.checkout !== checkout || JSON.stringify(next.overview) !== JSON.stringify(overview)) throw Error(CHANGED);
    if (await confirmedJointFolder(this.appData, receipt) !== folder) throw Error(NOT_READY);
    await this.remote.checkoutSession(scope.workspaceId, actor);
    if (snapshot) {
      const current = this.saved(id);
      if (current?.commit !== receipt.commit || current.directory !== receipt.directory ||
        current.checkoutHash !== receipt.checkoutHash) throw Error(CHANGED);
    }
    return { folder, receipt, scope, actor, overview, preview, checkout };
  }

  async projectPreview(input: JointProjectRequest): Promise<JointProjectPreview> {
    if (!input || input.confirmed !== true || (input.viewport !== undefined &&
      input.viewport !== 'desktop' && input.viewport !== 'mobile') ||
      (input.page !== undefined && (typeof input.page !== 'string' || !jointPath(input.page)))) throw Error(INVALID);
    // A read-only capture must not consume or interrupt a scheduled check for another group.
    if (this.rendering) throw Error(jointMessage.busy);
    this.rendering = true;
    try {
      const { preview } = await this.verified(input, true);
      if (!preview) throw Error(NOT_READY);
      return preview;
    } finally { this.rendering = false; }
  }

  async publish(input: JointOpen) {
    const { receipt, scope, actor, overview } = await this.verified(input);
    if (!receipt.outcome) throw Error(NOT_READY);
    const value = await this.remote.jointResult(scope, { action: 'publish', selection: overview.selection,
      fingerprint: receipt.fingerprint, commit: receipt.commit, checkedAt: receipt.builtAt, outcome: receipt.outcome,
      ...(receipt.commitDate ? { reproducible: true } : {}),
      confirmed: true }, actor);
    const next = checkedJointOverview(value, scope);
    if (next.fingerprint !== receipt.fingerprint || next.report?.commit !== receipt.commit ||
      next.report.checkedAt !== receipt.builtAt || next.report.outcome !== receipt.outcome) throw Error(INVALID);
    return next;
  }

  private async approvedBranch(input: JointOpen) {
    const { folder, receipt, scope, actor, overview, checkout } = await this.verified(input);
    if (!receipt.commitDate || !receipt.paths) throw Error(jointMessage.renew);
    if (!overview.report || overview.report.commit !== receipt.commit || overview.report.outcome === 'fields-failed'
      || receipt.builtAt !== overview.report.checkedAt || receipt.outcome !== overview.report.outcome ||
      overview.parts.some(p => !p.branchConsent?.granted)) throw Error(jointMessage.withdrawn);
    const data = checkedContributions(overview.parts.map((part, i) => ({
      runId: part.runId, files: readLocal(folder, receipt.paths![i] ?? []),
    })), overview);
    const key = jointHash([scope, actor.fingerprint, overview, receipt.checkoutHash, checkout]);
    return { key, checkout, receipt, overview, data };
  }

  async prepareBranch(input: JointOpen): Promise<JointBranchPreview> {
    const { key, checkout, receipt, data } = await this.approvedBranch(input);
    for (const [id, row] of this.branchApprovals) {
      if (row.key === key || row.expires <= Date.now() || this.branchApprovals.size >= 8) this.branchApprovals.delete(id);
    }
    const approval = randomUUID(), expires = Date.now() + 120_000;
    this.branchApprovals.set(approval, { key, expires });
    return { approval, branch: reviewBranch(receipt.commit), directory: checkout, commit: receipt.commit,
      baseCommit: receipt.baseCommit, files: data.flatMap(c => c.files.map(f => f.path)), expiresAt: new Date(expires).toISOString() };
  }

  async createBranch(input: JointBranchCreate): Promise<JointBranchCreated> {
    const approval = this.branchApprovals.get(input.approval);
    this.branchApprovals.delete(input.approval);
    if (!approval || input.confirmed !== true || approval.expires <= Date.now()) throw Error(CHANGED);
    if (this.active.size) throw Error(jointMessage.busy);
    this.active.add(input.approval);
    try {
      const current = async () => {
        const next = await this.approvedBranch(input);
        if (next.key !== approval.key || approval.expires <= Date.now()) throw Error(CHANGED);
        return next;
      };
      return await createJointBranch({ ...await current(), appData: this.appData,
        revalidate: async () => { await current(); } });
    } finally { this.active.delete(input.approval); }
  }

  async open(input: JointOpen): Promise<boolean> {
    const { folder } = await this.verified(input);
    if (await this.openFolder(folder)) throw Error(jointMessage.folder);
    return true;
  }
}
