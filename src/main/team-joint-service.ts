import { jointMessage } from '../shared/team-joint-messages';
import { reviewBaseMessages } from '../shared/team-review-base';
import type { ReviewBasePreview, ReviewBasePromote, ReviewBaseSharing, ReviewBaseStage,
  ReviewBaseStaged, ReviewBaseConsent } from '../shared/team-review-base';
import type { TeamAgentSetup } from '../shared/team-agent-setup';
import { installLocalReviewBase, rememberStage, reviewPacket, stageKey } from './team-review-base-local';
import { randomUUID } from 'node:crypto';
import { TeamJointWatch } from './team-joint-watch';
import { JointProjectSnapshot } from './team-joint-project';
import { validJointCheckStatus, validJointCheckSummary, type JointCheckSummary, type SetJointCheckStatus } from '../shared/team-joint-check-status';
import { inspectJointCheck, jointCheckHistory, localCheckSelection } from './team-joint-checks';
import type { JointCheckRequest, JointChecks } from '../shared/team-joint-checks';
import { hasJointTextChange, type JointNote, type JointNoteResult, type JointProjectRequest,
  type JointProjectPreview } from '../shared/team-joint-project';
import { answerLanguage } from '../shared/answer-language';
import { mentionsJointFile, safeJointNote } from './team-joint-note';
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
import { assertReviewBranch, confirmedJointFolder, createJointBranch, discardReviewCandidate, makeReviewCheckout, reviewBranch,
  reviewCheckoutPath, prepareJointCheckout, type JointReceipt, type ReviewCheckout } from './team-joint-checkout';
import { COMMIT, SHA, JOINT_MAX_FILES, disjointPaths, jointDigest, jointFiles, jointHash, jointInfo, jointPath,
  jointScope, type JointContribution } from './team-joint-files';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'checkoutSession' | 'jointResult' | 'memberRunForCard' | 'teamAgentBase'>;
type Actor = Awaited<ReturnType<Remote['checkoutSession']>>;
type Device = Pick<TeamMemberDevice, 'deviceId' | 'checkout'> & Partial<Pick<TeamMemberDevice, 'setCheckout'>>;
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
    ...(raw.owner && raw.noteVersion === 1 ? { noteVersion: 1 as const } : {}),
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
  if (raw.checkStatus !== undefined) {
    if (!view.report || !validJointCheckStatus(raw.checkStatus)) throw Error(INVALID);
    view.checkStatus = raw.checkStatus;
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
  private readonly baseApprovals = new Map<string, { key: string; expires: number }>();
  private rendering = false;
  private readonly noteSession = randomUUID();

  constructor(private readonly db: Database.Database, private readonly remote: Remote,
    private readonly device: Device, private readonly worktreeBase: string, private readonly appData: string,
    private readonly openFolder: (directory: string) => Promise<string>) {
    installLocalReviewBase(db);
    db.exec(`CREATE TABLE IF NOT EXISTS local_joint_results (
      run_id TEXT PRIMARY KEY, scope TEXT NOT NULL, digest TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_joint_checks (
      id INTEGER PRIMARY KEY, scope TEXT NOT NULL, attempt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS local_joint_checks_scope ON local_joint_checks(scope, id);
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
      workspace.member.revokedAt != null || !workspace.projects.some(project => project.id === scope.projectId && !project.archived))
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
      const localChecks = localCheckSelection(this.db, scope, receipt);
      return localChecks ? { ...result, localChecks } : result;
    } finally { this.active.delete(id); }
  }

  private async verified(input: JointProjectRequest, render = false, check?: JointCheckRequest) {
    const scope = jointScope(input);
    const actor = await this.actor(scope);
    const { id, overview, checkout } = await this.ownerView(scope, actor, input);
    const receipt = this.saved(id);
    if (!receipt || receipt.commit !== input.commit || receipt.fingerprint !== input.fingerprint ||
      receipt.baseCommit !== overview.baseCommit) throw Error(NOT_READY);
    const snapshot = render || check ? new JointProjectSnapshot(receipt) : undefined;
    let pages: string[] | undefined;
    let evidence: Awaited<ReturnType<typeof inspectJointCheck>> = null;
    const folder = await confirmedJointFolder(this.appData, receipt, snapshot?.collect);
    let preview: JointProjectPreview | undefined;
    if (snapshot) {
      checkedContributions(snapshot.contributions(), overview);
      if (receipt.contributions.some((part, i) => part.cardId !== overview.parts[i]?.cardId)) throw Error(CHANGED);
      if (check) {
        pages = snapshot.checkPages();
        evidence = await inspectJointCheck(check, pages, snapshot.checkFrame);
      } else preview = await snapshot.preview(folder, input);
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
    return { folder, receipt, scope, actor, overview, preview, checkout, evidence, pages };
  }

  async check(input: JointCheckRequest): Promise<JointChecks> {
    if (!input || input.confirmed !== true || !['list', 'route', 'manual'].includes(input.action)) throw Error(INVALID);
    if (this.rendering) throw Error(jointMessage.busy);
    this.rendering = true;
    try {
      const { receipt, evidence, pages } = await this.verified(input, false, input);
      if (!pages) throw Error(NOT_READY);
      return jointCheckHistory(this.db, input, receipt, pages, evidence);
    } finally { this.rendering = false; }
  }

  /** Recheck a displayed joint snapshot and all existing grants without rendering it again. */
  async validatePresentedProject(input: JointProjectRequest): Promise<void> {
    await this.verified(input);
  }

  async projectPreview(input: JointProjectRequest): Promise<JointProjectPreview> {
    if (!input || input.confirmed !== true || (input.viewport !== undefined &&
      input.viewport !== 'desktop' && input.viewport !== 'mobile') ||
      (input.page !== undefined && (typeof input.page !== 'string' || !jointPath(input.page)))) throw Error(INVALID);
    // A read-only capture must not consume or interrupt a scheduled check for another group.
    if (this.rendering) throw Error(jointMessage.busy);
    this.rendering = true;
    try {
      const { preview, scope, actor, receipt, overview } = await this.verified(input, true);
      if (!preview) throw Error(NOT_READY);
      if (overview.noteVersion === 1) {
        if (preview.page && preview.current.kind === 'image') preview.noteViewId = this.noteView(scope, actor, receipt);
        for (const file of preview.changes) {
          if (hasJointTextChange(file)) file.noteViewId = this.noteView(scope, actor, receipt, file.cardId);
        }
      }
      return preview;
    } finally { this.rendering = false; }
  }

  private noteView(scope: JointScope, actor: Actor, receipt: JointReceipt, diffCardId?: string) {
    return jointHash([this.noteSession, scope, actor.fingerprint, receipt.fingerprint, receipt.commit,
      receipt.checkoutHash, diffCardId ? [diffCardId, receipt.comparison?.before] : null]);
  }

  async sendNote(request: JointNote): Promise<JointNoteResult> {
    const input = { ...request };
    if (input.confirmed !== true || input.localOnly !== undefined || !validHash(input.viewId) ||
      !validManagerId(input.cardId) || !validManagerId(input.runId) || !validManagerId(input.mutationId) ||
      answerLanguage(input.language) !== input.language) return 'changed';
    if (!safeJointNote(input.text)) return 'unsafe';
    const { cardId, runId, mutationId, commit, text, language } = input;
    let current: { scope: JointScope; actor: Actor; overview: JointOverview };
    try {
      const check = { ...jointScope(input), commit, fingerprint: input.fingerprint,
        confirmed: true as const, action: 'list' as const };
      const { receipt, scope, actor, overview } = await this.verified(check, false, check);
      // An image represents the entire checkout. A text comparison only attests the contributing card.
      if (overview.noteVersion !== 1 ||
          (input.viewId !== this.noteView(scope, actor, receipt) && input.viewId !== this.noteView(scope, actor, receipt, cardId)) ||
          !receipt.contributions.some(part => part.cardId === cardId && part.runId === runId))
        return 'changed';
      if (mentionsJointFile(text, receipt.paths?.flat() ?? [])) return 'unsafe';
      current = { scope, actor, overview };
    } catch { return 'changed'; }
    try {
      // No outbox or general chat fallback. Retry this mutation explicitly after reverifying the copy.
      const { scope, actor, overview } = current;
      const ack = await this.remote.jointResult(scope, { action: 'card-note', selection: overview.selection,
        fingerprint: overview.fingerprint, cardId, runId, commit, language, text, mutationId, confirmed: true }, actor);
      return object(ack) && ack.projectId === scope.projectId && ack.authorId === actor.memberId &&
        ack.cardId === cardId && ack.runId === runId && ack.mutationId === mutationId && ack.commit === commit &&
        ack.protected === true && ack.fingerprint === overview.fingerprint ? 'sent' : 'uncertain';
    } catch { return 'uncertain'; }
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

  async setCheckStatus(input: SetJointCheckStatus): Promise<JointOverview> {
    const scope = jointScope(input);
    if (input.confirmed !== true || input.localOnly !== undefined || !validHash(input.fingerprint)
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
      || (input.action !== 'share-checks' && input.action !== 'withdraw-checks')) throw Error(INVALID);
    const actor = await this.actor(scope);
    let overview: JointOverview;
    let summary: JointCheckSummary | null = null;
    if (input.action === 'share-checks') {
      const current = await this.verified(input);
      if (actor.fingerprint !== current.actor.fingerprint || current.overview.report?.checkedAt !== current.receipt.builtAt
        || current.overview.report?.outcome !== current.receipt.outcome) throw Error(CHANGED);
      overview = current.overview;
      const local = localCheckSelection(this.db, scope, current.receipt);
      if (!local || JSON.stringify(local) !== JSON.stringify(input.reviewed)
        || !validJointCheckSummary(local.summary, Date.now())) throw Error(CHANGED);
      summary = local.summary;
    } else {
      // Revocation must also work during a pause and after the local checkout was removed.
      overview = await this.status(scope, actor);
    }
    const { expectedRevision, action, fingerprint, commit } = input;
    if (!overview.owner || !overview.checkStatus || overview.report?.commit !== commit ||
      overview.fingerprint !== fingerprint || (overview.checkStatus.revision !== expectedRevision &&
        (overview.checkStatus.revision !== expectedRevision + 1 ||
          JSON.stringify(overview.checkStatus.summary) !== JSON.stringify(summary)))) throw Error(CHANGED);
    // Construct a new request. Never pass the renderer payload, local attempt IDs, file paths or text.
    const raw = await this.remote.jointResult(scope, { action, confirmed: true, fingerprint, commit,
      selection: overview.selection, expectedRevision, ...(summary && { summary }) }, actor);
    const next = checkedJointOverview(raw, scope);
    if (!next.owner || next.fingerprint !== fingerprint || next.report?.commit !== commit ||
      next.checkStatus?.revision !== expectedRevision + 1 ||
      JSON.stringify(next.checkStatus.summary) !== JSON.stringify(summary)) throw Error(CHANGED);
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
    return { key, checkout, receipt, overview, data, scope, actor };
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

  private async reviewCommand(view: JointOverview, actor: Actor, action: string,
    fields: Record<string, unknown> = {}) {
    if (!view.fingerprint || !view.report || view.report.outcome === 'fields-failed'
      || view.parts.some(p => !p.branchConsent?.granted)) throw Error(jointMessage.withdrawn);
    return this.remote.jointResult(jointScope(view), { action, confirmed: true, deviceId: this.device.deviceId(),
      commit: view.report.commit, selection: view.selection, fingerprint: view.fingerprint, ...fields }, actor);
  }

  private async reviewAccess(input: JointOpen) {
    const scope = jointScope(input);
    if (input.confirmed !== true || input.localOnly || !validHash(input.fingerprint)
      || typeof input.commit !== 'string' || !COMMIT.test(input.commit)) throw Error(CHANGED);
    const actor = await this.actor(scope);
    const overview = await this.status(scope, actor);
    if (overview.fingerprint !== input.fingerprint || overview.report?.commit !== input.commit) throw Error(CHANGED);
    return { scope, actor, overview };
  }

  async reviewBaseSharing(input: JointOpen): Promise<ReviewBaseSharing | null> {
    const { actor, overview } = await this.reviewAccess(input);
    const raw = await this.reviewCommand(overview, actor, 'review-base');
    return reviewPacket(raw, overview).sharing;
  }

  async setReviewBaseSharing(input: ReviewBaseConsent): Promise<ReviewBaseSharing> {
    if (typeof input?.grant !== 'boolean' || !Number.isSafeInteger(input.expectedRevision)
      || input.expectedRevision < 0 || !validHash(input.seal)) throw Error(CHANGED);
    const { actor, overview } = await this.reviewAccess(input);
    if (overview.owner && input.grant) {
      const current = await this.approvedBranch(input);
      if (current.actor.fingerprint !== actor.fingerprint || JSON.stringify(current.overview) !== JSON.stringify(overview))
        throw Error(CHANGED);
      await assertReviewBranch(current.checkout, current.receipt);
    }
    const raw = await this.reviewCommand(overview, actor, 'review-base-consent',
      { grant: input.grant, expectedRevision: input.expectedRevision, seal: input.seal });
    const { sharing } = reviewPacket(raw, overview);
    if (!sharing || sharing.mine !== input.grant || sharing.revision !== input.expectedRevision + 1
      || sharing.seal === input.seal || sharing.staged) throw Error(CHANGED);
    return sharing;
  }

  /** Only the original second author can request this transfer. Never link the candidate before
   * the owner actually changes the base and the recipient confirms on the same device. */
  async stageReviewBase(input: ReviewBaseStage): Promise<ReviewBaseStaged> {
    if (!validHash(input?.seal) || this.active.size) throw Error(CHANGED);
    const lock = randomUUID();
    this.active.add(lock);
    let pending: ReviewCheckout | undefined;
    try {
      const { actor, scope, overview } = await this.reviewAccess(input);
      if (overview.owner) throw Error(CHANGED);
      const { workspaceId, projectId, memberId } = scope;
      const device = this.device.deviceId();
      const original = this.device.checkout(workspaceId, projectId, memberId);
      const unchanged = async () => {
        if (!original || await readTeamCheckoutHead(original) !== overview.baseCommit) throw Error(jointMessage.base);
        await this.remote.checkoutSession(workspaceId, actor);
        if (device !== this.device.deviceId() || this.device.checkout(workspaceId, projectId, memberId) !== original)
          throw Error(CHANGED);
        return original;
      };
      const path = await unchanged();
      const raw = await this.reviewCommand(overview, actor, 'stage-review-base', { seal: input.seal });
      const { sharing, baseRevision } = reviewPacket(raw, overview);
      if (!object(raw) || !validManagerId(raw.stageId) || !sharing?.mine || !sharing.peer || sharing.staged || sharing.seal !== input.seal
        || JSON.stringify(checkedJointOverview(raw.overview, scope)) !== JSON.stringify(overview)) throw Error(CHANGED);
      const data = checkedContributions(raw.contributions, overview);
      await unchanged();
      const checkout = await makeReviewCheckout(this.appData, path, input.commit, { overview, data });
      pending = checkout;
      const { stageId } = raw;
      const expectedRevision = baseRevision + 1;
      await reviewCheckoutPath(this.appData, checkout);
      await unchanged();
      // Persist before the acknowledgement. A lost response must not strand the other author
      // with a server-confirmed stage that this device cannot subsequently identify.
      rememberStage(this.db, stageKey(scope, device, actor.fingerprint, input.commit, expectedRevision),
        { scope, stageId, seal: input.seal, checkout, original: jointHash([path, overview.baseCommit]) });
      pending = undefined;
      const ack = await this.reviewCommand(overview, actor, 'review-base-ready', { stageId, seal: input.seal });
      const next = reviewPacket(ack, overview);
      if (!object(ack) || ack.stageId !== stageId || !next.sharing?.staged
        || next.sharing.seal !== input.seal || next.baseRevision !== baseRevision) throw Error(CHANGED);
      await unchanged();
      return { commit: input.commit, expectedRevision, fileCount: data.reduce((n, item) => n + item.files.length, 0) };
    } finally {
      if (pending) await discardReviewCandidate(this.appData, pending);
      this.active.delete(lock);
    }
  }

  private async reviewCandidate(input: JointOpen) {
    if (!this.device.setCheckout || input.localOnly) throw Error(NOT_READY);
    const current = await this.approvedBranch(input);
    const { overview, actor, checkout, receipt, scope } = current;
    const packet = reviewPacket(await this.reviewCommand(overview, actor, 'review-base'), overview);
    if (packet.sharing && (packet.sharing.mine || packet.sharing.peer) && !packet.sharing.staged)
      throw Error(reviewBaseMessages.pending);
    await assertReviewBranch(checkout, receipt);
    await this.remote.checkoutSession(scope.workspaceId, actor);
    if (this.device.checkout(scope.workspaceId, scope.projectId, scope.memberId) !== checkout) throw Error(CHANGED);
    return { ...current, packet, key: jointHash([current.key, this.device.deviceId(), packet]) };
  }

  async prepareReviewBase(input: JointOpen): Promise<ReviewBasePreview> {
    const { key, packet, data, receipt } = await this.reviewCandidate(input);
    for (const [id, row] of this.baseApprovals) {
      if (row.key === key || row.expires <= Date.now() || this.baseApprovals.size >= 8) this.baseApprovals.delete(id);
    }
    const approval = randomUUID(), expires = Date.now() + 120_000;
    this.baseApprovals.set(approval, { key, expires });
    return { approval, branch: reviewBranch(receipt.commit), commit: receipt.commit, baseCommit: receipt.baseCommit,
      expectedRevision: packet.baseRevision, expiresAt: new Date(expires).toISOString(),
      fileCount: data.reduce((n, entry) => n + entry.files.length, 0) };
  }

  async promoteReviewBase(input: ReviewBasePromote): Promise<TeamAgentSetup> {
    const approval = this.baseApprovals.get(input?.approval);
    this.baseApprovals.delete(input?.approval);
    if (!approval || input.confirmed !== true || approval.expires <= Date.now()) throw Error(CHANGED);
    if (this.active.size) throw Error(jointMessage.busy);
    this.active.add(input.approval);
    let pending: ReviewCheckout | undefined;
    try {
      const current = await this.reviewCandidate(input);
      if (current.key !== approval.key || approval.expires <= Date.now()) throw Error(CHANGED);
      const { scope, actor, overview, checkout, receipt, packet } = current;
      const { workspaceId, projectId, memberId } = scope;
      const device = this.device.deviceId();
      const copy = await makeReviewCheckout(this.appData, checkout, receipt.commit, current);
      pending = copy;
      const next = await this.reviewCandidate(input);
      if (next.key !== approval.key || approval.expires <= Date.now()) throw Error(CHANGED);
      const path = await reviewCheckoutPath(this.appData, copy);
      await assertReviewBranch(checkout, receipt);
      if (device !== this.device.deviceId() || approval.expires <= Date.now()
        || this.device.checkout(workspaceId, projectId, memberId) !== checkout) throw Error(CHANGED);
      const raw = await this.reviewCommand(overview, actor, 'promote-base',
        { proof: packet.proof, expectedRevision: packet.baseRevision });
      if (!object(raw) || raw.workspaceId !== workspaceId || raw.projectId !== projectId || raw.memberId !== memberId
        || raw.kind !== 'commit' || raw.commit !== receipt.commit || raw.revision !== packet.baseRevision + 1
        || raw.canManage !== true || raw.proof !== packet.proof) throw Error(reviewBaseMessages.unconfirmed);
      // A lost or ambiguous response is never retried. Re-read the active revision before switching
      // the local pointer, preserving all existing files even when the network or account changed.
      if (path !== await reviewCheckoutPath(this.appData, copy)) throw Error(CHANGED);
      const base = await this.remote.teamAgentBase({ workspaceId, projectId }, memberId);
      await this.remote.checkoutSession(workspaceId, actor);
      if (base.kind !== 'commit' || !base.canManage || base.revision !== raw.revision || base.commit !== receipt.commit
        || this.device.deviceId() !== device || this.device.checkout(workspaceId, projectId, memberId) !== checkout)
        throw Error(CHANGED);
      this.device.setCheckout!(workspaceId, projectId, memberId, path);
      pending = undefined;
      return { ...base, checkoutPath: path, localCommit: base.commit, ready: true };
    } finally {
      if (pending) await discardReviewCandidate(this.appData, pending);
      this.active.delete(input.approval);
    }
  }

  async open(input: JointOpen): Promise<boolean> {
    const { folder } = await this.verified(input);
    if (await this.openFolder(folder)) throw Error(jointMessage.folder);
    return true;
  }
}
