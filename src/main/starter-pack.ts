import { cardPriority } from '../shared/card-metadata';
import type { PlanningInventory } from '../shared/project-planning';
import { projectPlanningData, PLANNING_CHANGED } from './project-planning-store';
import { projectPauseRequested } from './project-pause';
import { taskAddition, taskTargets } from './idea-task-target';
import { ARCHIVE_CHANGED } from '../shared/team-card-archive';
import { TEAM_CHANGE_REFUSED } from '../shared/team-card-change';
import { transferItem, transferOrigin, transferSelection, transferDelivery } from './idea-task-sections';
import { placeOf, TaskPlanRecovery } from './idea-task-plan-recovery';
import { TASK_BATCH_LIMIT, TASK_TEST_LIMIT, type AsideStatus, type TaskTransferRequest } from '../shared/idea-task-plan';
import { createCardCriterion } from './card-acceptance';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { createHash, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { CARD_DETAILS_PROTECTED, checkedCardDetails } from '../shared/new-card';
import { MAX_STARTER_CARDS, STARTER_TITLE, validTaskTarget, type TaskTarget, type StarterCard, type StarterCards, type StarterCardsCall, type StarterScope } from '../shared/starter-pack';
import { createManualTeamCard, requireManualColumn } from './manual-card-column';
import { setCardRunDependencies } from './parallel-runs';
import type { StudioAPI } from '../shared/types';
import type { StudioStore } from './store';
import { withheldCardDescription } from './team-card-brief';
import { linkPlannedTeamCards, linkTeamCards, requireExistingTeamCards, type PlannedTeamOrder } from './team-card-order';
import { refused } from './team-chat-manager';
import type { TeamRemoteClient } from './team-remote-client';

export interface StarterPackParts {
  store: StudioStore;
  remote: Pick<TeamRemoteClient, 'board' | 'createCard' | 'changeTeamRunOrder'> &
    Partial<Pick<TeamRemoteClient, 'projectPlanning' | 'cardDescription' | 'cardChange' | 'stopTaskAppend' | 'teamWorkflowPlans' | 'cardReferences'>>;
  boardChanged(projectId: string): void;
}
interface Work { order?: PlannedTeamOrder; attempted?: string | null; approval?: string; append?: TaskTarget; columnId: string; ordered: boolean; cards: (StarterCard & { mutationId: string; cardId?: string })[] }
type Team = NonNullable<StarterScope['team']>;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const shown = (cards: Work['cards']): StarterCards['cards'] => cards.map(({ key, title, cardId }) => ({ key, title, cardId: cardId ?? null }));

type Create = Extract<StarterCardsCall, { action: 'create' }>;
const approvalOf = ({ projectId, team, columnId, cards, plan, ordered }: Create) => {
  if (plan === undefined) return;
  if (!plan || plan.confirmed !== true || typeof plan.id !== 'string' || !UUID.test(plan.id) ||
      ordered !== true || typeof plan.digest !== 'string' || !plan.digest) throw Error(PLANNING_CHANGED);
  if (plan.sourceIds !== undefined && (!Array.isArray(plan.sourceIds) || plan.sourceIds.length > 80 ||
      !plan.sourceIds.every(id => typeof id === 'string' && UUID.test(id)) || new Set(plan.sourceIds).size !== plan.sourceIds.length))
    throw Error(PLANNING_CHANGED);
  if (plan.confirmationId !== undefined && (!plan.append || typeof plan.confirmationId !== 'string' || !UUID.test(plan.confirmationId)))
    throw Error(PLANNING_CHANGED);
  if (plan.append !== undefined && (!validTaskTarget(plan.append) || plan.append.columnId !== columnId ||
      plan.append.source !== plan.digest || cards.length !== 1 || cards[0]?.after?.length !== 0)) throw Error(PLANNING_CHANGED);
  return createHash('sha256').update(JSON.stringify([projectId, team, columnId, cards, plan])).digest('hex');
};

/** Only a confirmed group of new cards can name existing prerequisites. A shared
 * predecessor must refer to the same reviewed revision throughout the group. */
function existingPrerequisites(cards: readonly StarterCard[], allowed: boolean) {
  const prior = new Map<string, number>();
  for (const { existing, after } of cards) {
    if (existing === undefined) continue;
    if (!allowed || !Array.isArray(existing) || !Array.isArray(after) || existing.length + after.length > 8)
      throw Error(PLANNING_CHANGED);
    const seen = new Set<string>();
    for (const item of existing) {
      if (!item || Object.keys(item).length !== 2 || !Object.hasOwn(item, 'cardId') || !Object.hasOwn(item, 'revision') ||
          typeof item.cardId !== 'string' || !UUID.test(item.cardId) || !Number.isSafeInteger(item.revision) || item.revision < 0 ||
          seen.has(item.cardId.toLowerCase()) || prior.has(item.cardId) && prior.get(item.cardId) !== item.revision)
        throw Error(PLANNING_CHANGED);
      seen.add(item.cardId.toLowerCase());
      prior.set(item.cardId, item.revision);
    }
  }
  return prior;
}

function checkDestination(data: PlanningInventory, columnId: string, digest?: string) {
  if (!data.canApply || !data.canPlan || digest !== undefined && data.digest !== digest ||
      !data.ideaColumns?.some(column => column.id === columnId)) throw Error(PLANNING_CHANGED);
}

/** Anything besides what a fresh repository begins with. */
const holdsWork = (path: string): Promise<boolean> => readdir(path).then(names => names.some(name => !/^\.|^(?:readme|licen[cs]e|desktop\.ini$|thumbs\.db$)/i.test(name)), () => false);

/** The first cards of a project. Only a click of the person gets here, and no agent starts by it. */
export class StarterPack {
  private readonly creating = new Set<string>();
  private readonly transfers: TaskPlanRecovery;

  constructor(private readonly parts: StarterPackParts) {
    // Only cards on their way to a team server need this. On this device all of them are created at once or none.
    parts.store.db.exec(`CREATE TABLE IF NOT EXISTS starter_cards (
      project_id TEXT NOT NULL, workspace_id TEXT NOT NULL, member_id TEXT NOT NULL, work_json TEXT NOT NULL,
      PRIMARY KEY (project_id, workspace_id, member_id)
    );
    CREATE TABLE IF NOT EXISTS task_plan_receipts (approval TEXT PRIMARY KEY, ids_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_plan_appends (approval TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS task_plan_stopped (approval TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS task_plan_proofs (
      approval TEXT PRIMARY KEY, selected TEXT NOT NULL, delivered TEXT
    );
    CREATE TABLE IF NOT EXISTS task_plan_items (
      identity TEXT NOT NULL, origin TEXT NOT NULL, approval TEXT NOT NULL, position INTEGER NOT NULL,
      PRIMARY KEY(identity, origin), UNIQUE(approval, position)
    );
    CREATE TABLE IF NOT EXISTS task_plan_bindings (
      project_id TEXT NOT NULL, workspace_id TEXT NOT NULL, member_id TEXT NOT NULL, plan_id TEXT NOT NULL, approval TEXT NOT NULL,
      PRIMARY KEY (project_id, workspace_id, member_id, plan_id)
    )`);
    this.transfers = new TaskPlanRecovery(parts, place => this.work(place),
      scope => this.cards({ ...scope, action: 'create', columnId: '', cards: [], ordered: true }, true),
      (scope, approval) => this.setAside(scope, approval), place => {
        if (this.creating.has(place.join())) throw Error(PLANNING_CHANGED);
        this.save(place, null);
      });
  }

  createWorkflow(input: Parameters<StudioAPI['createWorkflow']>[0]) {
    const { taskPlanId, ...draft } = input;
    if (taskPlanId === undefined) return this.parts.store.createWorkflow(draft);
    return this.transfers.saveDraft(taskPlanId, draft);
  }

  teamWorkflowPlans(input: Parameters<StudioAPI['teamWorkflowPlans']>[0]) {
    return this.transfers.teamDrafts.send(input);
  }

  taskTransfer(input: TaskTransferRequest) {
    return this.transfers.handle(input);
  }

  /** Resolve one pending change. Never create or resend a card while setting a task aside. */
  private async setAside(scope: StarterScope, approval: string): Promise<AsideStatus | 'accepted'> {
    const { remote, store } = this.parts, place = placeOf(scope), key = place.join();
    const { projectId, team } = scope;
    const work = this.work(place), card = work?.cards[0];
    if (!team || !work?.append || work.approval !== approval || work.cards.length !== 1 || !card ||
        this.creating.has(key) || this.receiptIds(approval)) throw Error(PLANNING_CHANGED);
    this.creating.add(key);
    try {
      const { id: cardId, revision: expectedRevision } = work.append;
      let state: AsideStatus | 'accepted' = 'uncertain';
      try {
        state = await remote.stopTaskAppend?.({ ...team, projectId, cardId, expectedRevision,
          action: 'stopAppend', confirmed: true, mutationId: card.mutationId }) ?? 'unsupported';
      } catch { /* No matching response. The item must stay reserved. */ }
      await this.transfers.requireAccess(scope, true);
      store.db.transaction(() => {
        const current = this.work(place);
        if (current?.approval !== approval || current.cards[0]?.mutationId !== card.mutationId ||
            this.receiptIds(approval)) throw Error(PLANNING_CHANGED);
        if (state === 'accepted') this.receipt(approval, [{ cardId }]);
        else {
          this.transfers.forget(approval);
          // An ambiguous outcome only frees the project. Reusing the task would risk duplication.
          if (state === 'stopped') {
            store.db.prepare('INSERT INTO task_plan_stopped VALUES (?)').run(approval);
            for (const table of ['task_plan_items', 'task_plan_appends', 'task_plan_bindings'])
              store.db.prepare('DELETE FROM ' + table + ' WHERE approval=?').run(approval);
          }
        }
        this.save(place, null);
      }).immediate();
      return state;
    } finally { this.creating.delete(key); }
  }

  /** Only a known rejection before any effect lets the dialog edit a new approval. */
  async submit(call: StarterCardsCall): Promise<StarterCards> {
    try { return await this.cards(call); }
    catch (reason) {
      if (call?.action !== 'create' || call.plan?.confirmed !== true) throw reason;
      try {
        const place = placeOf(call), approval = approvalOf(call)!;
        if (!this.creating.has(place.join()) && !this.binding(call) && !this.receiptIds(approval) && (!call.team || !this.work(place)))
          return { cards: [], notApplied: true };
      } catch { /* An unreadable record is not proof that nothing happened. */ }
      throw Error(PLANNING_CHANGED);
    }
  }

  private binding(call: Create) {
    return this.parts.store.db.prepare(`SELECT approval FROM task_plan_bindings
      WHERE project_id=? AND workspace_id=? AND member_id=? AND plan_id=?`).pluck().get(...placeOf(call), call.plan!.id.toLowerCase());
  }

  /** A dropped team transfer must not start again under new mutation IDs. */
  private bind(call: Create, approval: string, resume = false) {
    if (this.parts.store.db.prepare('SELECT 1 FROM task_plan_stopped WHERE approval=?').get(approval)) throw Error(PLANNING_CHANGED);
    const saved = this.parts.store.db.prepare(`INSERT INTO task_plan_bindings (project_id, workspace_id, member_id, plan_id, approval)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`).run(...placeOf(call), call.plan!.id.toLowerCase(), approval);
    if (!saved.changes && (!resume || this.binding(call) !== approval)) throw Error(PLANNING_CHANGED);
    // Older receipts can be bound on replay. Never re-create reservations outside a new write transaction.
    if (!saved.changes || resume) return;
    if (call.plan!.append) this.parts.store.db.prepare('INSERT INTO task_plan_appends VALUES (?)').run(approval);
    // The first binding and all item reservations share the creation transaction.
    const origin = transferOrigin(call.plan!.sourceIds);
    const add = this.parts.store.db.prepare(`INSERT INTO task_plan_items (identity,origin,approval,position)
      SELECT @identity,@origin,@approval,@position WHERE NOT EXISTS (
        SELECT 1 FROM task_plan_items WHERE identity=@identity AND (origin=@origin OR origin='' OR @origin=''))`);
    for (const [position, card] of call.cards.entries()) {
      if (!add.run({ identity: transferItem(placeOf(call), card), origin, approval, position }).changes) throw Error(PLANNING_CHANGED);
    }
    // Only the original confirmation knows the exact keys in order. Never infer them on replay.
    if (!call.plan!.append && origin) this.parts.store.db.prepare('INSERT INTO task_plan_proofs (approval, selected) VALUES (?, ?)')
      .run(approval, transferSelection(placeOf(call), call.plan!.id.toLowerCase(), origin, approval, call.cards));
  }

  private receiptIds(approval: string) {
    return this.parts.store.db.prepare('SELECT ids_json FROM task_plan_receipts WHERE approval=?').pluck().get(approval);
  }

  async cards(call: StarterCardsCall, taskRecovery = false): Promise<StarterCards> {
    const { projectId, team } = call ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    if (call.action === 'targets') return taskTargets(this.parts, call);
    const approval = call.action === 'create' ? approvalOf(call) : undefined;
    if (approval && call.action === 'create') {
      const receipt = this.receiptIds(approval);
      if (typeof receipt === 'string') {
        await this.transfers.requireAccess(call, !!call.plan?.append);
        const ids = JSON.parse(receipt) as string[];
        // Earlier receipts only know the hash. An exact replay supplies their original identity.
        this.bind(call, approval, true);
        return { cards: call.cards.map(({ key, title }, i) => ({ key, title, cardId: ids[i]! })) };
      }
    }
    if (!team) {
      const { path } = this.parts.store.project(projectId);
      return call.action === 'create' ? this.createHere(projectId, call, approval) : { cards: [], ...(await holdsWork(path) && { filled: true as const }) };
    }
    const place = placeOf(call), key = place.join();
    if (this.creating.has(key)) throw new Error('Die Karten werden gerade angelegt.');
    const left = this.work(place);
    if (call.action !== 'create') {
      if (left?.approval) {
        await this.transfers.requireAccess(call, !!left.append);
        if (this.creating.has(key) || this.work(place)?.approval !== left.approval) throw Error(PLANNING_CHANGED);
      }
      if (left?.append) {
        if (call.action === 'read') return { cards: [], pendingAppend: true };
        throw Error(PLANNING_CHANGED);
      }
      if (call.action === 'read') return { cards: left ? shown(left.cards) : [] };
      if (call.action !== 'drop') throw Error(PLANNING_CHANGED);
      this.parts.store.db.transaction(() => {
        if (left?.approval) {
          this.transfers.forget(left.approval);
          // Keep the command with a lost reply. A failed preflight has not sent the next command.
          // Older recordings predate the attempt marker, so keep the first unknown in those.
          const firstMissing = left.cards.findIndex(card => !card.cardId);
          if (firstMissing >= 0) {
            const uncertain = left.attempted === undefined || left.attempted === left.cards[firstMissing]!.mutationId;
            this.parts.store.db.prepare('DELETE FROM task_plan_items WHERE approval=? AND position>=?')
              .run(left.approval, firstMissing + (uncertain ? 1 : 0));
          }
        }
        this.save(place, null);
      }).immediate();
      return { cards: [] };
    }
    // A retry can only resume the exact confirmed plan. The recovery dialog explicitly resumes with no new cards.
    if (left?.append && !approval && !taskRecovery) throw Error(PLANNING_CHANGED);
    if (left && (approval || left.approval && call.cards.length) && approval !== left.approval) throw Error(PLANNING_CHANGED);
    const work: Work = left ?? { approval, attempted: null, columnId: call.columnId, ordered: call.ordered === true, append: call.plan?.append,
      // Only a new plan can prove that no order command has been sent yet.
      ...(approval && !call.plan?.append && { order: [] }),
      cards: this.checked(call.cards, true, !!approval).map(card => ({ ...card, mutationId: randomUUID() })) };
    const prior = existingPrerequisites(work.cards, !!work.approval && work.ordered && !work.append && Array.isArray(work.order));
    this.creating.add(key);
    try {
      if (work.approval) {
        const data = await this.parts.remote.projectPlanning!({ projectId, ...team }, { action: 'read', source: 'ideas', whole: true });
        if (work.append && !data.taskAppend) throw Error(PLANNING_CHANGED);
        // A lost response can outlive the column. The coordinator looks up this exact mutation first.
        // Without a receipt it still checks the original board, manual column and revision in the write transaction.
        if (left?.append && (left.attempted || left.cards[0]?.cardId)) {
          if (!data.canPlan || !data.canApply) await this.transfers.requireAccess(call, true);
        } else checkDestination(data, work.columnId, left ? undefined : call.plan!.digest);
        if (work.append && !left) {
          if (!this.parts.remote.cardChange) throw Error(PLANNING_CHANGED);
          const board = await this.parts.remote.projectPlanning!({ projectId, ...team }, { action: 'read', whole: true, sorting: true });
          if (!board.canPlan || !board.canApply || board.digest !== work.append.board) throw Error(PLANNING_CHANGED);
        }
        if (prior.size && work.cards.some(card => !card.cardId))
          await requireExistingTeamCards(this.parts.remote, { projectId, ...team }, prior);
        if (projectPauseRequested(this.parts.store, projectId)) throw Error(PLANNING_CHANGED);
      }
      this.parts.store.db.transaction(() => {
        if (left?.append && this.work(place)?.approval !== work.approval) throw Error(PLANNING_CHANGED);
        if (approval) this.bind(call, approval, !!left);
        if (work.approval) this.transfers.remember(call, work.approval);
        this.save(place, work);
      }).immediate();
      return await this.createInCloud(projectId, team, place, work, prior);
    } finally { this.creating.delete(key); }
  }

  private receipt(approval: string, cards: { key?: string; cardId?: string }[]) {
    this.parts.store.db.prepare('INSERT INTO task_plan_receipts (approval, ids_json) VALUES (?, ?)')
      .run(approval, JSON.stringify(cards.map(card => card.cardId)));
    this.parts.store.db.prepare('UPDATE task_plan_proofs SET delivered=? WHERE approval=?')
      .run(transferDelivery(approval, cards), approval);
  }

  private checked(input: unknown, team: boolean, plan: boolean): StarterCard[] {
    if (!Array.isArray(input) || !input.length || input.length > (plan ? TASK_BATCH_LIMIT : MAX_STARTER_CARDS)) throw new Error('Wähle mindestens eine Karte aus.');
    const earlier = new Set<string>(), titles = new Set<string>();
    return (input as StarterCard[]).map(card => {
      const key = String(card?.key), title = typeof card?.title === 'string' ? card.title.trim() : '', description = typeof card?.description === 'string' ? card.description.trim() : '';
      if (!title || title.length > STARTER_TITLE || /[\x00-\x1f\x7f]/.test(title)) throw new Error('Jede Karte braucht einen kurzen Titel.');
      // The team server refuses it anyway, but only after the first cards are there.
      const priority = cardPriority(card.priority ?? 'none');
      if (team) { checkedCardDetails({ description, priority }); if (withheldCardDescription(description) || plan && suspiciousTeamPlanText(title)) throw new Error(CARD_DETAILS_PROTECTED); }
      // Only cards further up count, so no two of them can wait for each other.
      const after = Array.isArray(card.after) ? [...new Set(card.after)].filter(known => earlier.has(known)) : [];
      if (earlier.has(key)) throw new Error('Wähle mindestens eine Karte aus.');
      const folded = title.normalize('NFKC').toLowerCase();
      if (plan && (!description || titles.has(folded) || !Array.isArray(card.after) || after.length !== card.after.length ||
          after.length > 8 || !/^[a-zA-Z0-9_-]{1,40}$/.test(key))) throw Error(PLANNING_CHANGED);
      earlier.add(key);
      titles.add(folded);
      const { criterion } = card;
      if (criterion !== undefined && (!plan || team || typeof criterion !== 'string' || !criterion.trim() ||
          criterion.length > TASK_TEST_LIMIT || /[\x00-\x1f\x7f]/.test(criterion))) throw Error(PLANNING_CHANGED);
      const { existing } = card;
      if (existing !== undefined && (!Array.isArray(existing) || existing.length > 8)) throw Error(PLANNING_CHANGED);
      return { key, title, description, after, priority, ...(criterion !== undefined && { criterion: criterion.trim() }),
        ...(existing !== undefined && { existing: existing.map(item => ({ ...item })) }) };
    });
  }

  private createHere(projectId: string, call: Create, approval?: string): StarterCards {
    const { columnId, cards, ordered, plan } = call;
    const { store, boardChanged } = this.parts, ids = new Map<string, string>();
    const created = store.db.transaction(() => {
      requireManualColumn(store, projectId, columnId);
      if (approval && !plan?.append) checkDestination(projectPlanningData(store, projectId, { action: 'read', source: 'ideas', whole: true }), columnId, plan!.digest);
      const checked = this.checked(cards, false, !!approval);
      const prior = existingPrerequisites(checked, !!approval && !plan?.append);
      if (prior.size) {
        const active = store.db.prepare(`SELECT 1 FROM cards WHERE project_id=? AND id=? AND content_revision=? AND archived_at IS NULL
          AND id NOT IN (SELECT card_id FROM local_card_trash) AND id NOT IN (SELECT id FROM card_references)`);
        for (const [id, revision] of prior) if (!active.get(projectId, id, revision)) throw Error(PLANNING_CHANGED);
      }
      if (approval) {
        this.bind(call, approval);
        this.transfers.remember(call, approval);
      }
      const result = checked.map(({ key, title, description, after, existing = [], priority, criterion }) => {
        if (plan?.append) {
          if (criterion !== undefined) throw Error(PLANNING_CHANGED);
          const cardId = plan.append.id;
          store.updateCard({ id: cardId, description: taskAddition(store, projectId, plan.append, description) });
          return { key, title, cardId };
        }
        const { id: cardId } = store.createCard({ projectId, columnId, title, description, priority });
        if (criterion !== undefined) createCardCriterion(store, { cardId, text: criterion });
        ids.set(key, cardId);
        if (ordered && (after.length || existing.length)) setCardRunDependencies(store, { cardId,
          prerequisiteCardIds: [...existing.map(item => item.cardId), ...after.map(earlier => ids.get(earlier)!)] });
        return { key, title, cardId };
      });
      if (approval) this.receipt(approval, result);
      return result;
    }).immediate();
    boardChanged(projectId);
    return { cards: created };
  }

  /** Every card has its own command that is saved before it is sent. So nothing is created twice when the connection breaks. */
  private async createInCloud(projectId: string, team: Team, place: string[], work: Work, prior: ReadonlyMap<string, number>): Promise<StarterCards> {
    const { remote } = this.parts, { workspaceId, expectedMemberId } = team;
    const firstAttempt = work.attempted === null;
    try {
      let sent = false;
      for (const card of work.cards) {
        if (card.cardId) continue;
        if (sent && work.approval) {
          const data = await remote.projectPlanning!({ projectId, ...team }, { action: 'read', source: 'ideas', whole: true });
          checkDestination(data, work.columnId);
          if (card.existing?.length) await requireExistingTeamCards(remote, { projectId, ...team }, existingPrerequisites([card], true));
          if (projectPauseRequested(this.parts.store, projectId)) throw Error(PLANNING_CHANGED);
        }
        sent = true;
        if (work.append) {
          if (projectPauseRequested(this.parts.store, projectId)) throw Error(PLANNING_CHANGED);
          work.attempted = card.mutationId;
          this.save(place, work);
          const target = work.append;
          const result = await remote.cardChange!({ projectId, workspaceId, expectedMemberId, action: 'apply', replyId: null,
            change: { cardId: target.id, text: card.description }, reason: 'Task plan', expectedAutoStart: false,
            expectedRevision: target.revision, mutationId: card.mutationId, taskTarget: target });
          if (this.work(place)?.approval !== work.approval || result.agentLaunch || result.item.status !== 'accepted' || result.item.cardId !== target.id ||
            result.item.change?.text !== card.description || result.revision !== target.revision + 1) throw Error(PLANNING_CHANGED);
          card.cardId = target.id;
          work.attempted = null;
          this.save(place, work);
          continue;
        }
        card.cardId = (await createManualTeamCard(remote, { workspaceId, projectId, expectedMemberId, columnId: work.columnId, title: card.title, mutationId: card.mutationId,
          details: { description: card.description, priority: card.priority ?? 'none' } }, () => {
          if (!work.approval) return;
          if (projectPauseRequested(this.parts.store, projectId)) throw Error(PLANNING_CHANGED);
          work.attempted = card.mutationId;
          this.save(place, work);
        })).cardId;
        work.attempted = null;
        this.save(place, work);
      }
    } catch (reason) {
      // The server does not want this card as it is. Then the person can change what is left. After any other failure the same command goes again.
      if (work.append && firstAttempt && work.approval && reason instanceof Error &&
          (reason.message === ARCHIVE_CHANGED || TEAM_CHANGE_REFUSED.includes(reason.message))) {
        // A definite refusal of the first command left no board change. An unknown
        // outcome keeps the original mutation ID for an explicit retry.
        const approval = work.approval;
        this.parts.store.db.transaction(() => {
          if (this.work(place)?.approval !== approval) throw Error(PLANNING_CHANGED);
          this.transfers.forget(approval);
          for (const table of ['task_plan_items', 'task_plan_appends', 'task_plan_bindings'])
            this.parts.store.db.prepare('DELETE FROM ' + table + ' WHERE approval=?').run(approval);
          this.save(place, null);
        }).immediate();
        return { cards: [], notApplied: true };
      }
      if (!work.approval && refused(reason)) this.save(place, null);
      return { cards: shown(work.cards), failure: reason instanceof Error ? reason.message : String(reason),
        ...(work.append && { pendingDeliveryId: work.cards[0]!.mutationId }) };
    }
    const inOrder = !!work.append || !work.ordered || await this.order(projectId, team, work, prior).then(() => true, () => false);
    if (!inOrder && work.approval) return { cards: shown(work.cards), failure: PLANNING_CHANGED, unordered: true };
    this.parts.store.db.transaction(() => {
      if (work.approval) this.receipt(work.approval, work.cards);
      this.save(place, null);
    }).immediate();
    return { cards: shown(work.cards), ...(!inOrder && { unordered: true }) };
  }

  /** Template cards can stand alone. An approved plan stays pending until the
   * same prerequisite links are visible on the newly created team cards. */
  private async order(projectId: string, team: Team, work: Work, prior: ReadonlyMap<string, number>): Promise<void> {
    const { workspaceId, expectedMemberId } = team, { cards } = work;
    const ids = new Map(cards.map(({ key, cardId }) => [key, cardId!]));
    const links = cards.flatMap(({ key, after, existing = [] }) =>
      [...existing.map(item => item.cardId), ...after.map(earlier => ids.get(earlier)!)].map(parent => [ids.get(key)!, parent] as const));
    const scope = { workspaceId, projectId, expectedMemberId };
    if (!work.approval) return linkTeamCards(this.parts.remote, scope, links);
    const place = placeOf({ projectId, team });
    const check = () => {
      if (projectPauseRequested(this.parts.store, projectId) || this.work(place)?.approval !== work.approval)
        throw Error(PLANNING_CHANGED);
    };
    const target = { ...scope, newCardIds: cards.map(card => card.cardId!), existing: prior };
    if (prior.size) await this.transfers.requireAccess({ projectId, team });
    await linkPlannedTeamCards(this.parts.remote, target, links, work.order, commands => {
      check();
      work.order = commands;
      this.save(place, work);
    }, check);
    if (prior.size) await this.transfers.requireAccess({ projectId, team });
    check();
  }

  private work(place: string[]): Work | null {
    const text = this.parts.store.db.prepare('SELECT work_json FROM starter_cards WHERE project_id = ? AND workspace_id = ? AND member_id = ?').pluck().get(...place) as string | undefined;
    return text ? JSON.parse(text) as Work : null;
  }
  private save(place: string[], work: Work | null): void {
    const { db } = this.parts.store;
    if (work) db.prepare('INSERT OR REPLACE INTO starter_cards (project_id, workspace_id, member_id, work_json) VALUES (?, ?, ?, ?)').run(...place, JSON.stringify(work));
    else db.prepare('DELETE FROM starter_cards WHERE project_id = ? AND workspace_id = ? AND member_id = ?').run(...place);
  }
}
