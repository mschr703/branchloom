import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { CardSpecialistPreview, SetCardSpecialists, SpecialistRole, StartCardSpecialists } from '../shared/card-specialists';
import { specialistErrors as errors, specialistFacts, specialistRoles } from '../shared/card-specialists';
import type { AgentPreset } from '../shared/types';
import { deviceManagerErrors as cli } from '../shared/device-manager';
import type { StudioStore } from './store';
import type { CardDisclosureCheckService } from './card-disclosure-check';
import { reviewSkills } from './review-skills';
import { specialistEvidence, type VisualSources } from './card-specialist-evidence';
import { checkedSpecialistOpinion, runCardSpecialists } from './card-specialist-cli';
import { isVisualReviewer } from './visual-review-cli';
import { projectPauseRequested } from './project-pause';

const day = 86_400_000;
const limit = 3;
type Active = StartCardSpecialists & { controller: AbortController };
type Opinion = NonNullable<CardSpecialistPreview['opinion']>;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function stale(): never { throw new Error(errors.stale); }
function rolesOf(input: SpecialistRole[]) {
  if (!Array.isArray(input) || input.length > specialistRoles.length) stale();
  const roles = specialistRoles.filter(role => input.includes(role));
  if (roles.length !== input.length) stale();
  return roles;
}

/** Project opt-in enables only local reads. No standing permission for model requests is stored. */
export class CardSpecialistService {
  private secret = randomBytes(32);
  private active?: Active;
  private closed = false;

  constructor(private readonly store: StudioStore, private readonly visual: VisualSources,
    private readonly disclosures: Pick<CardDisclosureCheckService, 'latest'>,
    private readonly run = runCardSpecialists, private readonly now = Date.now) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS specialist_settings (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      roles TEXT NOT NULL, revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS specialist_attempts (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, started_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS specialist_budget ON specialist_attempts(project_id, started_at);
    CREATE TABLE IF NOT EXISTS specialist_opinions (
      card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES specialist_settings(project_id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL, opinion TEXT NOT NULL, reviewer_name TEXT NOT NULL, model TEXT, finished_at TEXT NOT NULL
    );`);
  }

  private scope(cardId: string) {
    if (this.closed || !this.store.db.open || typeof cardId !== 'string' || !cardId || cardId.length > 128) stale();
    const card = this.store.db.prepare(`SELECT project_id projectId, content_revision contentRevision
      FROM cards WHERE id = ? AND archived_at IS NULL`).get(cardId) as { projectId: string; contentRevision: number } | undefined;
    if (!card) stale();
    const settings = this.store.db.prepare('SELECT roles, revision FROM specialist_settings WHERE project_id = ?')
      .get(card.projectId) as { roles: string; revision: number } | undefined;
    return { ...card, cardId, roles: settings ? rolesOf(JSON.parse(settings.roles)) : [], revision: settings?.revision ?? 0,
      paused: projectPauseRequested(this.store, card.projectId) };
  }

  async setRoles(input: SetCardSpecialists) {
    const roles = rolesOf(input?.roles);
    this.store.db.transaction(() => {
      const current = this.scope(input.cardId);
      if (current.projectId !== input.projectId || input.expectedRevision !== current.revision) stale();
      if (JSON.stringify(current.roles) === JSON.stringify(roles)) return;
      this.store.db.prepare(`INSERT INTO specialist_settings(project_id, roles, revision) VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET roles = excluded.roles, revision = excluded.revision`)
        .run(current.projectId, JSON.stringify(roles), current.revision + 1);
      this.cancelProject(current.projectId);
    }).immediate();
    return this.preview(input.cardId);
  }

  private attempts(projectId: string) {
    return this.store.db.prepare('SELECT count(*) FROM specialist_attempts WHERE project_id = ? AND started_at > ?')
      .pluck().get(projectId, this.now() - day) as number;
  }

  /** A failed, cancelled or successful attempt consumes the displayed approval. */
  private approval(projectId: string, fingerprint: string, revision: number, agent: AgentPreset) {
    const last = this.store.db.prepare('SELECT id FROM specialist_attempts WHERE project_id = ? ORDER BY rowid DESC LIMIT 1')
      .pluck().get(projectId);
    return createHmac('sha256', this.secret).update(JSON.stringify([fingerprint, revision, agent, last])).digest('hex');
  }

  preview(cardId: string): Promise<CardSpecialistPreview> {
    return this.inspect(cardId, preview => preview);
  }

  /** Git is asynchronous. Once it returns, eligibility and reservation or storage must share one SQLite snapshot. */
  private async inspect<T>(cardId: string, visit: (preview: CardSpecialistPreview) => T, write = false): Promise<T> {
    const scope = this.scope(cardId);
    const monitor = scope.roles.includes('disclosure') && !scope.paused
      ? await this.disclosures.latest(cardId).catch(() => undefined) : undefined;
    const snapshot = this.store.db.transaction(() => {
      if (hash(scope) !== hash(this.scope(cardId))) stale();
      const { projectId, roles, revision, paused } = scope;
      const evidence = paused ? [] : specialistEvidence(this.store, this.visual, cardId, projectId, roles, monitor);
      const findings = evidence.map(({ key, ...finding }) => finding);
      const facts = specialistFacts(findings);
      const skills = reviewSkills(this.store, { projectId });
      const criteria = skills.active.filter(skill => facts.some(finding => finding.role === skill.role))
        .map(({ role, criteria }) => ({ role, criteria }));
      // Preserve older opinions if the review has no extra criteria. Changing skills invalidates pending approvals.
      const fingerprint = hash([projectId, cardId, scope.contentRevision, roles, evidence, ...(criteria.length ? [criteria] : [])]);
      const attempts = this.attempts(projectId);
      const prior = facts.length ? this.store.db.prepare(`SELECT opinion, reviewer_name reviewerName, model, finished_at finishedAt
        FROM specialist_opinions WHERE card_id = ? AND project_id = ? AND fingerprint = ?`)
        .get(cardId, projectId, fingerprint) as (Pick<Opinion, 'reviewerName' | 'model' | 'finishedAt'> & { opinion: string }) | undefined
        : undefined;
      const opinion = prior ? { ...checkedSpecialistOpinion(JSON.parse(prior.opinion), facts),
        reviewerName: prior.reviewerName, model: prior.model, finishedAt: prior.finishedAt } : null;
      const reviewers = facts.length && attempts < limit && !opinion ? this.store.agents().filter(isVisualReviewer)
        .map(agent => ({ id: agent.id, name: agent.name, model: agent.model, approval: this.approval(projectId, fingerprint, revision, agent) })) : [];
      return visit({ projectId, cardId, roles, revision, paused, findings, fingerprint, attempts, limit, reviewers, opinion,
        ...(criteria.length ? { criteria } : {}) });
    });
    return write ? snapshot.immediate() : snapshot();
  }

  private reserve(request: Active) {
    const { projectId, reviewerId, approval, cardId } = request;
    return this.inspect(cardId, preview => {
      if (request.controller.signal.aborted || preview.paused || preview.projectId !== projectId) stale();
      if (preview.attempts >= limit) throw new Error(errors.limit);
      const agent = this.store.agents().find(item => item.id === reviewerId);
      if (!agent || !preview.reviewers.some(item => item.id === reviewerId && item.approval === approval)) stale();
      this.store.db.prepare('DELETE FROM specialist_attempts WHERE started_at <= ?').run(this.now() - day);
      this.store.db.prepare('INSERT INTO specialist_attempts VALUES (?, ?, ?)').run(randomUUID(), projectId, this.now());
      return { agent, preview };
    }, true);
  }

  async start(input: StartCardSpecialists): Promise<CardSpecialistPreview> {
    if (this.active) throw new Error(errors.busy);
    if (input?.confirmed !== true || input.projectId !== this.scope(input.cardId).projectId) stale();
    const request = this.active = { ...input, controller: new AbortController() };
    const { cardId, projectId, controller } = request;
    try {
      const { agent, preview } = await this.reserve(request);
      if (controller.signal.aborted) throw new Error(errors.cancelled);
      const facts = specialistFacts(preview.findings);
      const answer = preview.criteria ? await this.run(agent, controller.signal, facts, preview.criteria)
        : await this.run(agent, controller.signal, facts);
      if (controller.signal.aborted) throw new Error(errors.cancelled);
      return await this.inspect(cardId, fresh => {
        if (controller.signal.aborted || fresh.paused || fresh.opinion || fresh.revision !== preview.revision ||
          fresh.fingerprint !== preview.fingerprint || hash(this.store.agents().find(item => item.id === agent.id) ?? null) !== hash(agent)) stale();
        const opinion = checkedSpecialistOpinion(answer, specialistFacts(fresh.findings));
        const finishedAt = new Date(this.now()).toISOString();
        this.store.db.prepare(`INSERT INTO specialist_opinions
          (card_id, project_id, fingerprint, opinion, reviewer_name, model, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(card_id) DO UPDATE SET fingerprint = excluded.fingerprint, opinion = excluded.opinion,
            reviewer_name = excluded.reviewer_name, model = excluded.model, finished_at = excluded.finished_at`)
          .run(cardId, projectId, preview.fingerprint, JSON.stringify(opinion), agent.name, agent.model, finishedAt);
        return { ...fresh, reviewers: [], opinion: { ...opinion, reviewerName: agent.name, model: agent.model, finishedAt } };
      }, true);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '';
      if (message === cli.stop) throw new Error(errors.stop);
      if (message === cli.cleanup) throw new Error(errors.cleanup);
      if (message === cli.timeout) throw new Error(errors.timeout);
      if (controller.signal.aborted) throw new Error(errors.cancelled);
      throw new Error(Object.values(errors).find(error => message === error) ?? errors.failed);
    } finally { this.active = undefined; }
  }

  stop(cardId: string) { if (this.active && this.active.cardId === cardId) this.active.controller.abort(); }
  cancelReviewer(id: string) {
    this.secret = randomBytes(32);
    if (this.active && this.active.reviewerId === id) this.active.controller.abort();
  }
  cancelProject(projectId: string) {
    this.secret = randomBytes(32);
    if (this.active && this.active.projectId === projectId) this.active.controller.abort();
  }
  cancel() { this.secret = randomBytes(32); this.active?.controller.abort(); }
  dispose() { this.closed = true; this.cancel(); }
}
