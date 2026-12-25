import { createHash, randomUUID } from 'node:crypto';
import type { ImportTeamPlan, TransferCancellation, TransferConfirmation, TransferContext, TransferredProject, TransferPreview, TransferReceipt, TransferResult,
  TransferSource, TeamPlan, TransferTemplateRef, TransferTemplates } from '../shared/team-plan-transfer';
import type { AgentContext, AgentContextReceipt } from '../shared/team-agent-context';
import type { TeamProjectDirectory } from '../shared/cloud-account';
import { localAgentContext } from './agent-context-transfer';
import type { CloudAccountClient } from './cloud-account-client';
import type { TeamMemberDevice } from './team-member-device';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import { snapshotTeamPlan, type TeamPlanSnapshot } from './team-plan-snapshot';
import { checkedTemplateRefs, projectTemplates } from './team-transfer-templates';
import { checkedTransferIds, type DraftSelection } from './team-plan-selection';
import { transferGitStatus } from './team-agent-checkout';

const validId = (v: unknown) => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const fingerprint = (plan: TeamPlan | AgentContext) => createHash('sha256').update(JSON.stringify(plan)).digest('hex');
const stale = (): never => { throw new Error('PLAN_CHANGED'); };
type Pending = { requestId: string; workspaceId: string; memberId: string; digest: string; remoteId: string | null; selectionJson: string | null };
type Selection = DraftSelection & { templates: TransferTemplateRef[] };
type Snapshot = TeamPlanSnapshot & { templatePreview?: TransferTemplates; changed?: boolean };
type Proposal = { scope: TransferSource; digest: string; prior?: TransferReceipt; expires: number;
  git: string; pendingId?: string; canConfirm: boolean; selection: Selection; levels: boolean; marked: boolean; colored: boolean; context?: string };
type Remote = Pick<CloudAccountClient, 'teamProjectDirectory' | 'importPlan' | 'cancelImport'>;
type Device = Pick<TeamMemberDevice, 'checkout' | 'setCheckout'>;
type ContextRemote = Pick<TeamRemoteClient, 'takesAgentContext' | 'giveAgentContext'>;

function source(input: TransferSource): TransferSource {
  if (!input || ![input.projectId, input.workspaceId, input.expectedMemberId].every(validId)) throw Error('PLAN_INVALID');
  return { projectId: input.projectId, workspaceId: input.workspaceId, expectedMemberId: input.expectedMemberId };
}

function selectionFor(input: TransferSource, previous?: Pending): Selection {
  if (previous && (input.includeIds !== undefined || input.includeWorkflowTemplates !== undefined ||
    input.inspectWorkflowTemplate !== undefined)) return stale();
  try {
    const saved = previous ? JSON.parse(previous.selectionJson ?? '[]') : undefined;
    if (previous && !Array.isArray(saved)) {
      if (saved?.v !== 2 || !saved.workflows?.length) throw Error();
      return { includeIds: checkedTransferIds(saved.includeIds), templates: checkedTemplateRefs(saved.workflows), recovering: true };
    }
    const ids = previous ? saved : input.includeIds === undefined ? [] : input.includeIds;
    return { includeIds: checkedTransferIds(ids), recovering: !!previous,
      templates: checkedTemplateRefs(input.includeWorkflowTemplates === undefined ? [] : input.includeWorkflowTemplates) };
  } catch { throw Error('PLAN_INVALID'); }
}

function journal(selection: Selection) {
  // Keep the original format byte for byte when no workflow was chosen.
  return JSON.stringify(selection.templates.length
    ? { v: 2, includeIds: selection.includeIds, workflows: selection.templates } : selection.includeIds);
}

function checkReceipt(receipt: TransferReceipt, digest: string, count: number) {
  if (!validId(receipt?.id) || receipt.digest !== digest || (receipt.workflowTemplateCount ?? 0) !== count)
    throw Error('CLOUD_UNAVAILABLE');
}

/** What this plan holds and the server cannot take over. */
const missing = (plan: TeamPlan, directory: TeamProjectDirectory) =>
  plan.version === 2 && directory.levelImportVersion !== 1 ? 'PLAN_SUBBOARDS'
    : plan.references && directory.referenceImportVersion !== 1 ? 'PLAN_REFERENCES'
      // Without the colors it could still go there, but that is not the plan somebody confirmed.
      : plan.labels && directory.labelImportVersion !== 1 ? 'PLAN_CHANGED' : undefined;

function summarize(plan: TeamPlan) {
  const criteria = plan.cards.reduce((total, c) => total + c.criteria.length, 0);
  return {
    columns: plan.columns.length, cards: plan.cards.length, archived: plan.cards.filter(c => c.archivedAt).length,
    ...(plan.references && { references: plan.references.length }),
    ideas: plan.ideas.length, criteria, nodes: plan.nodes.length,
    ...(plan.version === 2 && { boards: plan.nodes.filter(node => node.subBoard).length }), edges: plan.edges.length, lines: plan.lines.length,
    drafts: [...plan.nodes, ...plan.edges].filter(n => n.planState === 'draft').length,
    dependencies: plan.dependencies.length + plan.edges.filter(e => e.runDependency).length, sections: plan.sections.length,
    review: [
      ...plan.columns.map(c => ({ title: c.name, detail: '' })),
      ...plan.cards.map(c => ({ title: c.title, detail: [c.description, c.planningArea, c.nextStep, ...c.labels,
        ...c.criteria.map(item => item.text)].filter(Boolean).join('\n') })),
      ...plan.ideas.map(i => ({ title: i.title, detail: i.body })),
      ...plan.sections.map(s => ({ title: s.title, detail: '' })),
      ...plan.nodes.map(n => ({ title: n.title, detail: [n.description, ...n.checklistItems.map(i => i.text)].join('\n') })),
      ...[...plan.edges, ...plan.lines].filter(e => e.label).map(e => ({ title: e.label, detail: '' })),
    ],
  };
}

/** A local project becomes a private backup only after an authenticated, verified server receipt.
 * No draft or bearer is kept in the retry journal. A timed-out POST can be recovered after restart.
 */
export class TeamPlanTransfer {
  private proposals = new Map<string, Proposal>();
  private sending = new Set<string>();

  constructor(private store: StudioStore, private cloud: Remote, private device: Device,
    private observeGit = transferGitStatus, private remote?: ContextRemote) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS project_team_transfers (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL, member_id TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE,
      digest TEXT NOT NULL, remote_id TEXT, transferred_at TEXT,
      UNIQUE(workspace_id, remote_id), CHECK((remote_id IS NULL) = (transferred_at IS NULL))
    );
    CREATE TABLE IF NOT EXISTS project_team_transfer_choices (
      request_id TEXT PRIMARY KEY REFERENCES project_team_transfers(request_id) ON DELETE CASCADE,
      selection_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS project_team_context (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, receipt_json TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS prevent_double_host BEFORE INSERT ON team_projects
    WHEN EXISTS(SELECT 1 FROM project_team_transfers WHERE project_id=NEW.project_id)
    BEGIN SELECT RAISE(ABORT, 'PLAN_TRANSFER_PENDING'); END;`);
  }

  pending(): TransferSource[] {
    return this.store.db.prepare(`SELECT project_id AS projectId, workspace_id AS workspaceId,
      member_id AS expectedMemberId FROM project_team_transfers WHERE remote_id IS NULL`).all() as TransferSource[];
  }

  backups(): TransferredProject[] {
    return (this.store.db.prepare(`SELECT t.project_id AS projectId, workspace_id AS workspaceId,
      member_id AS expectedMemberId, remote_id AS remoteId, transferred_at AS transferredAt, p.name, p.path, c.receipt_json AS given
      FROM project_team_transfers t JOIN projects p ON t.project_id=p.id LEFT JOIN project_team_context c ON c.project_id=p.id
      WHERE remote_id IS NOT NULL ORDER BY transferred_at DESC`).all() as Array<Omit<TransferredProject, 'contextGiven'> & { given: string | null }>)
      .map(({ given, ...project }) => ({ ...project, contextGiven: given === null ? null : JSON.parse(given) as AgentContextReceipt }));
  }

  /** Undefined if there is nothing to hand over. A team server that does not answer takes nothing right now. */
  private async context(projectId: string, scope: { workspaceId: string; expectedMemberId: string }): Promise<TransferContext | undefined> {
    if (!this.remote) return undefined;
    const { context, held, cut } = localAgentContext(this.store, projectId);
    if (!context.rules.length && !context.paths.length && !context.runs.length && !held.length) return undefined;
    const supported = await this.remote.takesAgentContext(scope).catch(() => false);
    const ids = new Set([...context.paths, ...context.runs].map(({ cardId }) => cardId));
    return { supported, context, held, cut, digest: fingerprint(context), titles: Object.fromEntries([...ids].map(id => [id, this.store.card(id).title])) };
  }

  private async give(projectId: string, target: { workspaceId: string; projectId: string; expectedMemberId: string }, context: AgentContext): Promise<AgentContextReceipt> {
    const receipt = await this.remote!.giveAgentContext(target, context);
    this.store.db.prepare('INSERT INTO project_team_context (project_id, receipt_json) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET receipt_json = excluded.receipt_json').run(projectId, JSON.stringify(receipt));
    return receipt;
  }

  private moved(projectId: string): TransferredProject {
    const found = this.backups().find(item => item.projectId === projectId);
    if (!found) throw Error('PLAN_INVALID');
    return found;
  }

  /** For a project that moved before its rules, paths and reports could go with it. */
  previewContext = async (projectId: string): Promise<TransferContext | undefined> => this.context(projectId, this.moved(projectId));

  async giveContext({ projectId, digest }: { projectId: string; digest: string }): Promise<AgentContextReceipt> {
    const { workspaceId, expectedMemberId, remoteId } = this.moved(projectId);
    const { context } = localAgentContext(this.store, projectId);
    if (!this.remote || fingerprint(context) !== digest) return stale();
    return this.give(projectId, { workspaceId, projectId: remoteId, expectedMemberId }, context);
  }

  localProjects() {
    const linked = new Set(this.backups().map(t => t.projectId));
    return this.store.projects().filter(p => !linked.has(p.id));
  }

  private existing(scope: TransferSource) {
    const { projectId, workspaceId, expectedMemberId } = scope;
    if (this.store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId)) throw Error('PLAN_LINKED');
    const saved = this.store.db.prepare(`SELECT request_id AS requestId, workspace_id AS workspaceId,
      member_id AS memberId, digest, remote_id AS remoteId, selection_json AS selectionJson
      FROM project_team_transfers LEFT JOIN project_team_transfer_choices USING(request_id) WHERE project_id=?`)
      .get(projectId) as Pending | undefined;
    if (saved?.remoteId) throw Error('PLAN_LINKED');
    if (saved && (saved.workspaceId !== workspaceId || saved.memberId !== expectedMemberId)) throw Error('PLAN_PENDING');
    return saved;
  }

  private async directory(scope: TransferSource) {
    const result = await this.cloud.teamProjectDirectory(scope);
    if (result.workspaceId !== scope.workspaceId || result.memberId !== scope.expectedMemberId) return stale();
    if (result.importVersion !== 1) throw Error('CLOUD_UPDATE');
    return result;
  }

  private snapshot(projectId: string, selection: Selection, levels: boolean, marked: boolean, colored: boolean, preview?: { inspect?: TransferTemplateRef }): Snapshot {
    return this.store.db.transaction(() => {
      const base = snapshotTeamPlan(this.store, projectId, selection, levels, marked, colored);
      if (base.blocked || (!selection.templates.length && (!preview || !base.workflow?.templates))) return base;
      return { ...base, ...projectTemplates(this.store.db, projectId, base.plan, selection.templates, !!selection.recovering, preview) };
    }).deferred();
  }

  private async recover(scope: TransferSource, previous: Pending, count: number) {
    try {
      const receipt = await this.cloud.importPlan(scope, { digest: previous.digest, requestId: previous.requestId });
      checkReceipt(receipt, previous.digest, count);
      return receipt;
    } catch (e) {
      // Only a missing receipt on a server that explicitly supports imports permits retry.
      if ((e as Error).message !== 'CLOUD_UPDATE') throw e;
      return undefined;
    }
  }

  async preview(input: TransferSource): Promise<TransferPreview> {
    const scope = source(input);
    const { projectId } = scope;
    if (this.sending.has(projectId)) return stale();
    const previous = this.existing(scope);
    const selection = selectionFor(input, previous);
    const inspect = input.inspectWorkflowTemplate === undefined ? undefined : checkedTemplateRefs([input.inspectWorkflowTemplate])[0];
    const count = selection.templates.length;
    if (inspect && selection.templates.some(item => item.id === inspect.id)) return stale();
    const project = this.store.project(projectId);
    const [directory, git] = await Promise.all([this.directory(scope), this.observeGit(project.path)]);
    const supported = directory.workflowImportVersion === 1;
    if (!previous && !supported && (count || inspect)) throw Error('PLAN_TEMPLATES');
    const prior = previous ? await this.recover(scope, previous, count) : undefined;
    if (this.sending.has(projectId) || this.existing(scope)?.requestId !== previous?.requestId) return stale();
    // An interrupted transfer is compared in full, so it can be released even if the server no longer takes all of it.
    const levels = directory.levelImportVersion === 1 || !!previous, marked = directory.referenceImportVersion === 1 || !!previous;
    const take = (colored: boolean) => this.snapshot(projectId, selection, levels, marked, colored, supported && !prior ? { inspect } : undefined);
    let colored = directory.labelImportVersion === 1 || !!previous, snapshot = take(colored);
    // The open request may have gone out without colors. Then it goes on just as it was.
    if (previous && snapshot.plan.labels && fingerprint(snapshot.plan) !== previous.digest) {
      const plain = take(false);
      if (fingerprint(plain.plan) === previous.digest) { colored = false; snapshot = plain; }
    }
    const context = snapshot.blocked ? undefined : await this.context(projectId, scope);
    if (this.sending.has(projectId)) return stale();
    const unsupported = missing(snapshot.plan, directory);
    const digest = fingerprint(snapshot.plan);
    const used = directory.projects.filter(p => !p.archived).length;
    if (prior && !directory.projects.some(p => p.id === prior.id && !p.archived)) throw Error('PLAN_PENDING');
    const previewId = randomUUID();
    for (const [key, p] of this.proposals) {
      if (p.expires <= Date.now() || p.scope.projectId === projectId) this.proposals.delete(key);
    }
    const canCancel = !!previous && !prior;
    // Do not change the digest under an outstanding id. The original POST may still be in flight.
    const pendingChanges = canCancel && (previous?.digest !== digest || !!snapshot.changed || !!unsupported || (!!count && !supported));
    const canConfirm = !snapshot.blocked && !pendingChanges && (!!prior || used < directory.limit);
    if (canConfirm || canCancel) {
      this.proposals.set(previewId, { scope, digest, prior, expires: Date.now() + 300000, git: JSON.stringify(git),
        pendingId: previous?.requestId, canConfirm, selection, levels, marked, colored, ...(context?.supported && { context: context.digest }) });
    }
    return { ...scope, previewId, name: prior?.name ?? snapshot.plan.name, used, limit: directory.limit, git,
      ...(canCancel ? { canCancel, pendingChanges } : {}),
      previouslyImported: !!prior, localChanged: !!prior && (prior.digest !== digest || !!snapshot.changed),
      ...(count && { workflowTemplateCount: count }),
      ...(!prior && !supported && (count || snapshot.workflow?.templates) ? { templateSupportMissing: true as const } : {}),
      ...(snapshot.templatePreview && { templatePreview: snapshot.templatePreview }),
      ...summarize(snapshot.plan), ...(!prior && snapshot.choices?.length ? { choices: snapshot.choices } : {}),
      ...(snapshot.workflow && { workflow: snapshot.workflow }),
      ...(snapshot.blocked ? { review: [] } : {}), blocked: snapshot.blocked, ...(context && { context }),
      excluded: !context?.supported ? snapshot.excluded : { ...snapshot.excluded,
        references: snapshot.excluded.references - context.context.paths.reduce((sum, { entries }) => sum + entries.length, 0) },
      ...(snapshot.blockedAt ? { blockedAt: snapshot.blockedAt } : {}) };
  }

  async cancel(input: TransferCancellation): Promise<void> {
    const scope = source(input);
    const { projectId } = scope;
    const proposal = this.proposals.get(input.previewId);
    if (!proposal?.pendingId || proposal.prior || input.confirmed !== true || proposal.expires <= Date.now() ||
        this.sending.has(projectId) || JSON.stringify(scope) !== JSON.stringify(proposal.scope)) return stale();
    this.proposals.delete(input.previewId);
    this.sending.add(projectId);
    try {
      const row = this.existing(scope);
      if (!row || row.requestId !== proposal.pendingId) return stale();
      // A 404 alone cannot release the project. The server must first prevent
      // any delayed POST for this exact id from consuming a slot.
      await this.cloud.cancelImport(scope, { requestId: row.requestId, digest: row.digest });
      const result = this.store.db.prepare(`DELETE FROM project_team_transfers WHERE project_id=? AND workspace_id=?
        AND member_id=? AND request_id=? AND digest=? AND remote_id IS NULL`)
        .run(projectId, scope.workspaceId, scope.expectedMemberId, row.requestId, row.digest);
      if (result.changes !== 1) return stale();
    } finally { this.sending.delete(projectId); }
  }

  async confirm(input: TransferConfirmation): Promise<TransferResult> {
    const scope = source(input);
    const { projectId, workspaceId, expectedMemberId } = scope;
    const proposal = this.proposals.get(input.previewId);
    if (!proposal?.canConfirm || input.includeIds !== undefined || input.includeWorkflowTemplates !== undefined ||
        input.inspectWorkflowTemplate !== undefined || input.confirmed !== true || proposal.expires <= Date.now() ||
        this.sending.has(projectId) || JSON.stringify(scope) !== JSON.stringify(proposal.scope)) return stale();
    // What was shown is what leaves this device.
    const context = input.shareContext === true ? localAgentContext(this.store, projectId).context : undefined;
    if (context && fingerprint(context) !== proposal.context) return stale();
    this.proposals.delete(input.previewId);
    this.sending.add(projectId);
    try {
      const previous = this.existing(scope);
      if (proposal.pendingId !== previous?.requestId) return stale();
      const project = this.store.project(projectId);
      const [directory, git] = await Promise.all([this.directory(scope), this.observeGit(project.path)]);
      if (proposal.git !== JSON.stringify(git)) return stale();
      const count = proposal.selection.templates.length;
      const prior = previous ? await this.recover(scope, previous, count) : undefined;
      if (!prior && count && directory.workflowImportVersion !== 1) throw Error('PLAN_TEMPLATES');
      if (!prior && previous && previous.digest !== proposal.digest) return stale();
      if (prior?.id !== proposal.prior?.id || prior?.digest !== proposal.prior?.digest) return stale();
      if (prior && prior.digest !== proposal.digest && input.retainLocalChanges !== true) return stale();
      if (!prior && directory.projects.filter(p => !p.archived).length >= directory.limit) throw Error('CLOUD_FULL');
      const body = this.store.db.transaction((): ImportTeamPlan => {
        if (this.existing(scope)?.requestId !== previous?.requestId || proposal.expires <= Date.now()) return stale();
        const { plan, blocked, changed } = this.snapshot(projectId, proposal.selection, proposal.levels, proposal.marked, proposal.colored);
        if (blocked || fingerprint(plan) !== proposal.digest || (changed && (!prior || input.retainLocalChanges !== true))) return stale();
        const unsupported = !prior && missing(plan, directory);
        if (unsupported) throw Error(unsupported);
        const requestId = previous?.requestId ?? randomUUID();
        const digest = prior?.digest ?? proposal.digest;
        const payload = { requestId, digest, plan };
        if (Buffer.byteLength(JSON.stringify(payload)) > 2 * 1024 * 1024) throw Error('PLAN_INVALID');
        this.store.db.prepare(`INSERT INTO project_team_transfers(project_id,workspace_id,member_id,request_id,digest)
          VALUES(?,?,?,?,?) ON CONFLICT(project_id) DO NOTHING`)
          .run(projectId, workspaceId, expectedMemberId, requestId, digest);
        if (!previous) this.store.db.prepare('INSERT INTO project_team_transfer_choices(request_id,selection_json) VALUES(?,?)')
          .run(requestId, journal(proposal.selection));
        return payload;
      }).immediate();
      let receipt: TransferReceipt;
      try { receipt = prior ?? await this.cloud.importPlan(scope, body); }
      catch (e) {
        // Keep ambiguous writes recoverable with the original request id.
        if (!previous && ['CLOUD_INVALID','CLOUD_LOCKED','CLOUD_LIMIT','CLOUD_UPDATE','CLOUD_FULL','CLOUD_CONFLICT'].includes((e as Error).message))
          this.store.db.prepare('DELETE FROM project_team_transfers WHERE request_id=? AND remote_id IS NULL').run(body.requestId);
        throw e;
      }
      checkReceipt(receipt, body.digest, count);
      if (!prior && receipt.name !== body.plan.name) return stale();
      const verified = await this.directory(scope);
      const created = verified.projects.find(p => p.id === receipt.id && !p.archived && !p.primary);
      if (!created || created.name !== receipt.name) return stale();
      this.store.db.transaction(() => {
        const { plan, blocked, changed: edited } = this.snapshot(projectId, proposal.selection, proposal.levels, proposal.marked, proposal.colored);
        if (blocked || fingerprint(plan) !== proposal.digest || this.existing(scope)?.requestId !== body.requestId ||
          (edited && (!prior || input.retainLocalChanges !== true))) return stale();
        const changed = this.store.db.prepare(`UPDATE project_team_transfers SET remote_id=?, transferred_at=?
          WHERE request_id=? AND digest=? AND remote_id IS NULL`).run(receipt.id, new Date().toISOString(), body.requestId, body.digest);
        if (changed.changes !== 1) return stale();
        this.store.db.prepare('DELETE FROM project_team_transfer_choices WHERE request_id=?').run(body.requestId);
        // Keep the original working copy on this device. Publishing a base and starting agents are separate actions.
        if (git.head && !this.device.checkout(workspaceId, receipt.id, expectedMemberId))
          this.device.setCheckout(workspaceId, receipt.id, expectedMemberId, project.path);
      }).immediate();
      if (!context) return receipt;
      // The project has moved. Whatever happens now, it stays with the team, and the backup still holds the rest.
      return { ...receipt, context: await this.give(projectId, { ...scope, projectId: receipt.id }, context).then(() => 'given' as const, () => 'open' as const) };
    } finally { this.sending.delete(projectId); }
  }
}
