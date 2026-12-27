import { cardPriority } from '../shared/card-metadata';
import type { PlanningInventory } from '../shared/project-planning';
import { projectPlanningData, PLANNING_CHANGED } from './project-planning-store';
import { projectPauseRequested } from './project-pause';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { createHash, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { CARD_DETAILS_PROTECTED, checkedCardDetails } from '../shared/new-card';
import { MAX_STARTER_CARDS, STARTER_TITLE, type StarterCard, type StarterCards, type StarterCardsCall, type StarterScope } from '../shared/starter-pack';
import { createManualTeamCard, requireManualColumn } from './manual-card-column';
import { setCardRunDependencies } from './parallel-runs';
import type { StudioStore } from './store';
import { withheldCardDescription } from './team-card-brief';
import { linkTeamCards } from './team-card-order';
import { refused } from './team-chat-manager';
import type { TeamRemoteClient } from './team-remote-client';

export interface StarterPackParts {
  store: StudioStore;
  remote: Pick<TeamRemoteClient, 'board' | 'createCard' | 'changeTeamRunOrder'> & Partial<Pick<TeamRemoteClient, 'projectPlanning'>>;
  boardChanged(projectId: string): void;
}
interface Work { approval?: string; columnId: string; ordered: boolean; cards: (StarterCard & { mutationId: string; cardId?: string })[] }
type Team = NonNullable<StarterScope['team']>;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const shown = (cards: Work['cards']): StarterCards['cards'] => cards.map(({ key, title, cardId }) => ({ key, title, cardId: cardId ?? null }));

type Create = Extract<StarterCardsCall, { action: 'create' }>;
const approvalOf = ({ projectId, team, columnId, cards, plan, ordered }: Create) => {
  if (plan === undefined) return;
  if (!plan || plan.confirmed !== true || !UUID.test(plan.id) || !ordered || !plan.digest) throw Error(PLANNING_CHANGED);
  return createHash('sha256').update(JSON.stringify([projectId, team, columnId, cards, plan])).digest('hex');
};

function checkDestination(data: PlanningInventory, columnId: string, digest?: string) {
  if (!data.canApply || !data.canPlan || digest !== undefined && data.digest !== digest ||
      !data.ideaColumns?.some(column => column.id === columnId)) throw Error(PLANNING_CHANGED);
}

/** Anything besides what a fresh repository begins with. */
const holdsWork = (path: string): Promise<boolean> => readdir(path).then(names => names.some(name => !/^\.|^(?:readme|licen[cs]e|desktop\.ini$|thumbs\.db$)/i.test(name)), () => false);

/** The first cards of a project. Only a click of the person gets here, and no agent starts by it. */
export class StarterPack {
  private readonly creating = new Set<string>();

  constructor(private readonly parts: StarterPackParts) {
    // Only cards on their way to a team server need this. On this device all of them are created at once or none.
    parts.store.db.exec(`CREATE TABLE IF NOT EXISTS starter_cards (
      project_id TEXT NOT NULL, workspace_id TEXT NOT NULL, member_id TEXT NOT NULL, work_json TEXT NOT NULL,
      PRIMARY KEY (project_id, workspace_id, member_id)
    );
    CREATE TABLE IF NOT EXISTS task_plan_receipts (approval TEXT PRIMARY KEY, ids_json TEXT NOT NULL)`);
  }

  async cards(call: StarterCardsCall): Promise<StarterCards> {
    const { projectId, team } = call ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    const approval = call.action === 'create' ? approvalOf(call) : undefined;
    if (approval && call.action === 'create') {
      const receipt = this.parts.store.db.prepare('SELECT ids_json FROM task_plan_receipts WHERE approval=?').pluck().get(approval);
      if (typeof receipt === 'string') {
        const ids = JSON.parse(receipt) as string[];
        return { cards: call.cards.map(({ key, title }, i) => ({ key, title, cardId: ids[i]! })) };
      }
    }
    if (!team) {
      const { path } = this.parts.store.project(projectId);
      return call.action === 'create' ? this.createHere(projectId, call, approval) : { cards: [], ...(await holdsWork(path) && { filled: true as const }) };
    }
    const place = [projectId, team.workspaceId, team.expectedMemberId], key = place.join();
    if (this.creating.has(key)) throw new Error('Die Karten werden gerade angelegt.');
    const left = this.work(place);
    if (call.action !== 'create') {
      if (call.action === 'read') return { cards: left ? shown(left.cards) : [] };
      if (call.action !== 'drop') throw Error(PLANNING_CHANGED);
      this.save(place, null);
      return { cards: [] };
    }
    // A retry can only resume the exact confirmed plan. The recovery dialog explicitly resumes with no new cards.
    if (left && (approval || left.approval && call.cards.length) && approval !== left.approval) throw Error(PLANNING_CHANGED);
    const work = left ?? { approval, columnId: call.columnId, ordered: call.ordered === true,
      cards: this.checked(call.cards, true, !!approval).map(card => ({ ...card, mutationId: randomUUID() })) };
    this.creating.add(key);
    try {
      if (work.approval) {
        const data = await this.parts.remote.projectPlanning!({ projectId, ...team }, { action: 'read', source: 'ideas', whole: true });
        checkDestination(data, work.columnId, left ? undefined : call.plan!.digest);
        if (projectPauseRequested(this.parts.store, projectId)) throw Error(PLANNING_CHANGED);
      }
      return await this.createInCloud(projectId, team, place, work);
    } finally { this.creating.delete(key); }
  }

  private receipt(approval: string, cards: { cardId?: string }[]) {
    this.parts.store.db.prepare('INSERT INTO task_plan_receipts (approval, ids_json) VALUES (?, ?)')
      .run(approval, JSON.stringify(cards.map(card => card.cardId)));
  }

  private checked(input: unknown, team: boolean, plan: boolean): StarterCard[] {
    if (!Array.isArray(input) || !input.length || input.length > MAX_STARTER_CARDS) throw new Error('Wähle mindestens eine Karte aus.');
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
      return { key, title, description, after, priority };
    });
  }

  private createHere(projectId: string, { columnId, cards, ordered, plan }: Create, approval?: string): StarterCards {
    const { store, boardChanged } = this.parts, ids = new Map<string, string>();
    const created = store.db.transaction(() => {
      requireManualColumn(store, projectId, columnId);
      if (approval) checkDestination(projectPlanningData(store, projectId, { action: 'read', source: 'ideas', whole: true }), columnId, plan!.digest);
      const result = this.checked(cards, false, !!approval).map(({ key, title, description, after, priority }) => {
        const { id: cardId } = store.createCard({ projectId, columnId, title, description, priority });
        ids.set(key, cardId);
        if (ordered && after.length) setCardRunDependencies(store, { cardId, prerequisiteCardIds: after.map(earlier => ids.get(earlier)!) });
        return { key, title, cardId };
      });
      if (approval) this.receipt(approval, result);
      return result;
    }).immediate();
    boardChanged(projectId);
    return { cards: created };
  }

  /** Every card has its own command that is saved before it is sent. So nothing is created twice when the connection breaks. */
  private async createInCloud(projectId: string, team: Team, place: string[], work: Work): Promise<StarterCards> {
    const { remote } = this.parts, { workspaceId, expectedMemberId } = team;
    this.save(place, work);
    try {
      for (const card of work.cards) {
        if (card.cardId) continue;
        card.cardId = (await createManualTeamCard(remote, { workspaceId, projectId, expectedMemberId, columnId: work.columnId, title: card.title, mutationId: card.mutationId,
          details: { description: card.description, priority: card.priority ?? 'none' } })).cardId;
        this.save(place, work);
      }
    } catch (reason) {
      // The server does not want this card as it is. Then the person can change what is left. After any other failure the same command goes again.
      if (!work.approval && refused(reason)) this.save(place, null);
      return { cards: shown(work.cards), failure: reason instanceof Error ? reason.message : String(reason) };
    }
    const inOrder = !work.ordered || await this.order(projectId, team, work).then(() => true, () => false);
    if (!inOrder && work.approval) return { cards: shown(work.cards), failure: PLANNING_CHANGED, unordered: true };
    this.parts.store.db.transaction(() => {
      if (work.approval) this.receipt(work.approval, work.cards);
      this.save(place, null);
    }).immediate();
    return { cards: shown(work.cards), ...(!inOrder && { unordered: true }) };
  }

  /** The cards are there already. Whoever may not decide about their order keeps them without one. */
  private async order(projectId: string, { workspaceId, expectedMemberId }: Team, { cards }: Work): Promise<void> {
    const ids = new Map(cards.map(({ key, cardId }) => [key, cardId!])), links = cards.flatMap(({ key, after }) => after.map(earlier => [ids.get(key)!, ids.get(earlier)!] as const));
    await linkTeamCards(this.parts.remote, { workspaceId, projectId, expectedMemberId }, links);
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
