import { createHash } from 'node:crypto';
import { TASK_BATCH_LIMIT, type AsideStatus, type TaskTransfer, type TaskTransferRequest } from '../shared/idea-task-plan';
import { STARTER_TITLE, type StarterCards, type StarterScope } from '../shared/starter-pack';
import { MANUAL_CARD_UNSUPPORTED, MANUAL_COLUMN_REQUIRED } from './manual-card-column';
import { PLANNING_CHANGED } from './project-planning-store';
import { TeamTaskDrafts } from './team-task-workflow';
import type { StarterPackParts } from './starter-pack';

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export const placeOf = ({ projectId, team }: StarterScope) => [projectId, team?.workspaceId ?? '', team?.expectedMemberId ?? ''];
type Work = { approval?: string; append?: unknown; ordered: boolean; attempted?: string | null;
  cards: { title: string; mutationId: string; cardId?: string }[] };

/** Abandoning the remaining order must never abandon a possibly in-flight card. */
function pendingOrder(work: Work | null, approval: string) {
  if (!work || work.approval !== approval || work.append || !work.ordered || work.attempted != null ||
      !work.cards.length || work.cards.length > TASK_BATCH_LIMIT || work.cards.some(card => !uuid(card.cardId)) ||
      new Set(work.cards.map(card => card.cardId)).size !== work.cards.length) return;
  const deliveryId = work.cards[0]!.mutationId;
  return uuid(deliveryId) ? deliveryId : undefined;
}
type Saved = { planId: string; approval: string; receipt: string | null };

/** One unseen transfer per project and membership. Keep only identifiers for recovery. */
export class TaskPlanRecovery {
  readonly teamDrafts: TeamTaskDrafts;
  constructor(private readonly parts: StarterPackParts, private readonly work: (place: string[]) => Work | null,
    private readonly resume: (scope: StarterScope) => Promise<StarterCards>,
    private readonly setAside: (scope: StarterScope, approval: string) => Promise<AsideStatus | 'accepted'>,
    private readonly stopOrder: (place: string[]) => void) {
    parts.store.db.exec('CREATE TABLE IF NOT EXISTS task_plan_unseen (approval TEXT PRIMARY KEY NOT NULL)');
    this.teamDrafts = new TeamTaskDrafts(parts, scope => this.find(scope), scope => this.requireAccess(scope));
  }

  private find(scope: StarterScope, receiptId?: string) {
    const place = placeOf(scope);
    // An acknowledgement can lose its own reply. Match only that scoped receipt, even if a newer one now waits.
    if (receiptId) return this.parts.store.db.prepare(`SELECT b.plan_id AS planId, b.approval, r.ids_json AS receipt
      FROM task_plan_bindings b JOIN task_plan_receipts r ON r.approval=b.approval
      WHERE b.project_id=? AND b.workspace_id=? AND b.member_id=? AND b.plan_id=?`)
      .get(...place, receiptId) as Saved | undefined;
    // A previous app may have left an unfinished team command before unseen receipts existed.
    const pending = scope.team && this.work(place)?.approval;
    return this.parts.store.db.prepare(`SELECT b.plan_id AS planId, b.approval, r.ids_json AS receipt
      FROM task_plan_bindings b LEFT JOIN task_plan_receipts r ON r.approval=b.approval
      LEFT JOIN task_plan_unseen u ON u.approval=b.approval
      WHERE b.project_id=? AND b.workspace_id=? AND b.member_id=? AND (u.approval IS NOT NULL OR b.approval=?)`)
      .get(...place, pending ?? '') as Saved | undefined;
  }

  /** Called inside the transaction that creates the local cards or saves the first team command. */
  remember(scope: StarterScope, approval: string) {
    const current = this.find(scope);
    if (current && current.approval !== approval) throw Error(PLANNING_CHANGED);
    this.parts.store.db.prepare('INSERT OR IGNORE INTO task_plan_unseen (approval) VALUES (?)').run(approval);
  }

  /** Cancel, a failed save or a restart must leave the same cards available. A repeated save
   * after a lost reply must not create another draft. Only local transfers can be used here. */
  saveDraft(planId: string, draft: Parameters<StarterPackParts['store']['createWorkflow']>[0]) {
    const { store } = this.parts;
    return store.db.transaction(() => {
      const current = this.find({ projectId: draft.projectId });
      if (!current?.receipt || !uuid(planId) || current.planId !== planId) throw Error(PLANNING_CHANGED);
      const ids: unknown = JSON.parse(current.receipt);
      if (!Array.isArray(ids) || ids.length < 2 || !ids.some(id => draft.cardIds.includes(id))) throw Error(PLANNING_CHANGED);
      const saved = store.createWorkflow(draft);
      this.forget(current.approval);
      return saved;
    }).immediate();
  }

  forget(approval: string) {
    this.parts.store.db.prepare('DELETE FROM task_plan_unseen WHERE approval=?').run(approval);
  }

  async requireAccess({ projectId, team }: StarterScope, append = false) {
    if (!team) { this.parts.store.project(projectId); return; }
    // projectPlanning checks the member and session before and after each network request.
    const current = await this.parts.remote.projectPlanning!({ projectId, workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId },
      append ? { action: 'read', sorting: true } : { action: 'read', source: 'ideas' });
    if (!current.canPlan || !current.canApply) throw Error(PLANNING_CHANGED);
  }

  async handle(input: TaskTransferRequest): Promise<TaskTransfer | null> {
    try {
      const { action, projectId, team } = input;
      if (!uuid(projectId) || team !== undefined && (!uuid(team?.workspaceId) || !uuid(team?.expectedMemberId)) ||
          !['read', 'resume', 'acknowledge', 'setAside', 'keepCards'].includes(action) || action !== 'read' && !uuid(input.planId) ||
          (input.action === 'setAside' || input.action === 'keepCards') && input.confirmed !== true) throw Error(PLANNING_CHANGED);
      const scope = { projectId, team };
      const receiptId = action === 'acknowledge' ? input.planId : undefined;
      const entry = this.find(scope, receiptId);
      if (!entry && action === 'read') return null;
      if (!entry || !uuid(entry.planId) || action !== 'read' && input.planId !== entry.planId) throw Error(PLANNING_CHANGED);
      const { planId, approval } = entry;
      // Reading a previous addition needs current board rights, but no open destination for a new card.
      const addition = !!this.parts.store.db.prepare('SELECT 1 FROM task_plan_appends WHERE approval=?').get(approval);
      await this.requireAccess(scope, addition);
      let current = this.find(scope, receiptId);
      if (current?.approval !== approval) throw Error(PLANNING_CHANGED);
      // The same plan can be confirmed again after a verified stop. A delayed click belongs to its original delivery.
      const place = placeOf(scope);
      if (input.action === 'keepCards') {
        if (!team || addition || current.receipt || !uuid(input.deliveryId)) throw Error(PLANNING_CHANGED);
        // No network writes. Keep the existing bindings and all created cards.
        this.parts.store.db.transaction(() => {
          const latest = this.find(scope);
          if (latest?.approval !== approval || latest.planId !== planId || latest.receipt ||
            pendingOrder(this.work(place), approval) !== input.deliveryId) throw Error(PLANNING_CHANGED);
          this.stopOrder(place);
          this.forget(approval);
        }).immediate();
        return null;
      }
      const deliveryId = addition && !current.receipt ? this.work(place)?.cards[0]?.mutationId : undefined;
      if (!current.receipt && (addition && !uuid(deliveryId) || input.action !== 'read' &&
        (addition ? input.deliveryId !== deliveryId : input.deliveryId !== undefined && input.deliveryId !== pendingOrder(this.work(place), approval))))
        throw Error(PLANNING_CHANGED);
      let failure: string | undefined;
      if (action === 'setAside') {
        if (!team || !addition) throw Error(PLANNING_CHANGED);
        if (!current.receipt) {
          const status = await this.setAside(scope, approval);
          if (status !== 'accepted') return { state: 'aside', planId, appended: true, status };
          current = this.find(scope);
          if (current?.approval !== approval || !current.receipt) throw Error(PLANNING_CHANGED);
        }
      }
      if (action === 'resume' && !current.receipt) {
        if (!team || this.work(placeOf(scope))?.approval !== approval) throw Error(PLANNING_CHANGED);
        // No await between checking the original command and claiming it in StarterPack.
        const result = await this.resume(scope);
        if (result.failure === MANUAL_CARD_UNSUPPORTED || result.failure === MANUAL_COLUMN_REQUIRED) failure = result.failure;
        await this.requireAccess(scope, addition);
        current = this.find(scope);
        if (current?.approval !== approval) throw Error(PLANNING_CHANGED);
      }
      const appended = addition ? { appended: true as const } : {};
      if (current.receipt) {
        const cardIds: unknown = JSON.parse(current.receipt);
        if (!Array.isArray(cardIds) || !cardIds.length || cardIds.length > TASK_BATCH_LIMIT ||
            !cardIds.every(uuid) || new Set(cardIds).size !== cardIds.length) throw Error(PLANNING_CHANGED);
        if (action === 'acknowledge') { this.forget(approval); return null; }
        const teamDraft = team && !addition ? this.teamDrafts.read(approval) : undefined;
        const db = this.parts.store.db;
        // The receipt may be reopened from another selection. Offer a shortcut
        // only for a single saved continuation. Read its content on request.
        const deferred = !addition && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='idea_task_sections'").get()
          ? db.prepare('SELECT count FROM idea_task_sections WHERE owner=? AND transfer_id=? AND count>? LIMIT 2').pluck()
            .all(createHash('sha256').update(JSON.stringify(place)).digest('hex'), planId, cardIds.length) as number[] : [];
        return { state: 'complete', planId, cardIds, ...appended, ...(teamDraft && { teamDraft }),
          ...(deferred.length === 1 && { deferredCount: deferred[0]! - cardIds.length }) };
      }
      const left = this.work(placeOf(scope));
      if (action === 'acknowledge' || !team || left?.approval !== approval || !left.cards.length ||
          left.cards.length > TASK_BATCH_LIMIT || left.cards.some(card => typeof card.title !== 'string' || card.title.length > STARTER_TITLE))
        throw Error(PLANNING_CHANGED);
      const order = !addition && pendingOrder(left, approval);
      return { state: 'pending', planId, titles: left.cards.map(card => card.title), ...appended, ...(deliveryId && { deliveryId }),
        ...(order && { deliveryId: order, orderPending: true as const }), ...(failure && { failure }) };
    } catch { throw Error(PLANNING_CHANGED); }
  }
}
