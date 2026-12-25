import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { CARD_DETAILS_PROTECTED, checkedCardDetails } from '../shared/new-card';
import { MAX_STARTER_CARDS, STARTER_TITLE, type StarterCard, type StarterCards, type StarterCardsCall, type StarterScope } from '../shared/starter-pack';
import { setCardRunDependencies } from './parallel-runs';
import type { StudioStore } from './store';
import { withheldCardDescription } from './team-card-brief';
import { refused } from './team-chat-manager';
import type { TeamRemoteClient } from './team-remote-client';

export interface StarterPackParts {
  store: StudioStore;
  remote: Pick<TeamRemoteClient, 'board' | 'createCard' | 'changeTeamRunOrder'>;
  boardChanged(projectId: string): void;
}
interface Work { columnId: string; ordered: boolean; cards: (StarterCard & { mutationId: string; cardId?: string })[] }
type Team = NonNullable<StarterScope['team']>;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const shown = (cards: Work['cards']): StarterCards['cards'] => cards.map(({ key, title, cardId }) => ({ key, title, cardId: cardId ?? null }));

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
    )`);
  }

  async cards(call: StarterCardsCall): Promise<StarterCards> {
    const { projectId, team } = call ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    if (!team) {
      const { path } = this.parts.store.project(projectId);
      return call.action === 'create' ? this.createHere(projectId, call) : { cards: [], ...(await holdsWork(path) && { filled: true as const }) };
    }
    const place = [projectId, team.workspaceId, team.expectedMemberId], key = place.join();
    if (this.creating.has(key)) throw new Error('Die Karten werden gerade angelegt.');
    const left = this.work(place);
    if (call.action !== 'create') {
      if (call.action === 'read') return { cards: left ? shown(left.cards) : [] };
      this.save(place, null);
      return { cards: [] };
    }
    const work = left ?? { columnId: call.columnId, ordered: call.ordered === true, cards: this.checked(call.cards, true).map(card => ({ ...card, mutationId: randomUUID() })) };
    this.creating.add(key);
    try { return await this.createInCloud(projectId, team, place, work); } finally { this.creating.delete(key); }
  }

  private checked(input: unknown, team: boolean): StarterCard[] {
    if (!Array.isArray(input) || !input.length || input.length > MAX_STARTER_CARDS) throw new Error('Wähle mindestens eine Karte aus.');
    const earlier = new Set<string>();
    return (input as StarterCard[]).map(card => {
      const key = String(card?.key), title = typeof card?.title === 'string' ? card.title.trim() : '', description = typeof card?.description === 'string' ? card.description.trim() : '';
      if (!title || title.length > STARTER_TITLE || /[\x00-\x1f\x7f]/.test(title)) throw new Error('Jede Karte braucht einen kurzen Titel.');
      // The team server refuses it anyway, but only after the first cards are there.
      if (team) { checkedCardDetails({ description, priority: 'none' }); if (withheldCardDescription(description)) throw new Error(CARD_DETAILS_PROTECTED); }
      // Only cards further up count, so no two of them can wait for each other.
      const after = Array.isArray(card.after) ? [...new Set(card.after)].filter(known => earlier.has(known)) : [];
      if (earlier.has(key)) throw new Error('Wähle mindestens eine Karte aus.');
      earlier.add(key);
      return { key, title, description, after };
    });
  }

  private createHere(projectId: string, { columnId, cards, ordered }: Extract<StarterCardsCall, { action: 'create' }>): StarterCards {
    const { store, boardChanged } = this.parts, ids = new Map<string, string>();
    const created = store.db.transaction(() => this.checked(cards, false).map(({ key, title, description, after }) => {
      const { id: cardId } = store.createCard({ projectId, columnId, title, description });
      ids.set(key, cardId);
      if (ordered && after.length) setCardRunDependencies(store, { cardId, prerequisiteCardIds: after.map(earlier => ids.get(earlier)!) });
      return { key, title, cardId };
    }))();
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
        card.cardId = (await remote.createCard({ workspaceId, projectId, expectedMemberId, columnId: work.columnId, title: card.title, mutationId: card.mutationId,
          details: { description: card.description, priority: 'none' } }, false)).cardId;
        this.save(place, work);
      }
    } catch (reason) {
      // The server does not want this card as it is. Then the person can change what is left. After any other failure the same command goes again.
      if (refused(reason)) this.save(place, null);
      return { cards: shown(work.cards), failure: reason instanceof Error ? reason.message : String(reason) };
    }
    const inOrder = !work.ordered || await this.order(projectId, team, work).then(() => true, () => false);
    this.save(place, null);
    return { cards: shown(work.cards), ...(!inOrder && { unordered: true }) };
  }

  /** The cards are there already. Whoever may not decide about their order keeps them without one. */
  private async order(projectId: string, { workspaceId, expectedMemberId }: Team, { cards }: Work): Promise<void> {
    const ids = new Map(cards.map(({ key, cardId }) => [key, cardId!])), links = cards.flatMap(({ key, after }) => after.map(earlier => [ids.get(key)!, ids.get(earlier)!] as const));
    if (!links.length) return;
    const { remote } = this.parts, board = await remote.board({ workspaceId, projectId, cards: 'all' });
    const revisions = new Map(board.cards.map(({ id, revision }) => [id, revision]));
    for (const [childCardId, prerequisiteCardId] of links) {
      const { revision } = await remote.changeTeamRunOrder({ workspaceId, projectId, expectedMemberId, childCardId, prerequisiteCardId, action: 'add', confirmed: true, mutationId: randomUUID(),
        expectedChildRevision: revisions.get(childCardId) ?? 0, expectedPrerequisiteRevision: revisions.get(prerequisiteCardId) ?? 0 });
      revisions.set(childCardId, revision);
    }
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
