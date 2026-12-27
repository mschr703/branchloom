import { randomUUID } from 'node:crypto';
import { chosenParts, GOAL_LIMITS, joinSigns, readProposal, type GoalAnswer, type GoalCall, type GoalCard, type GoalProposal, type ProjectGoal } from '../shared/project-goal';
import { isTodoColumn } from '../shared/queue-route';
import { finishedColumnName } from '../shared/review-destination';
import type { Card } from '../shared/types';
import { createCardCriterion } from './card-acceptance';
import { keepQuestions } from './card-questions';
import { isCardReference } from './card-reference-lock';
import { isHeldCard, releaseManagerCard, saveManagerCard } from './manager-action-store';
import { cardRunDependencies, setCardRunDependencies } from './parallel-runs';
import { addGoalCards, projectGoals, saveGoalDraft } from './project-goal-store';
import type { StudioStore } from './store';
import { localProject } from './worktree-basis';

export const GOAL_GONE = 'Dieses Ziel gibt es nicht mehr.';

/** Goals of a project that belongs to this device alone. Every step follows a click of the person, and none of them starts an agent. */
export class ProjectGoals {
  constructor(private readonly store: StudioStore, private readonly boardChanged: (projectId: string) => void) {}

  handle(call: GoalCall): GoalAnswer {
    const { db } = this.store, projectId = call?.projectId;
    if (typeof projectId !== 'string' || !localProject(this.store, projectId)) throw new Error('Ziele gibt es nur in Projekten, die du nicht teilst.');
    this.store.project(projectId);
    const goals = projectGoals(db, projectId), goal = goals.find(item => item.id === call.goalId), at = new Date().toISOString();
    if (!goal && (call.action !== 'propose' || call.goalId !== undefined)) throw new Error(GOAL_GONE);
    const answer = (more: Partial<GoalAnswer> = {}): GoalAnswer => ({ goals: projectGoals(db, projectId), ...more });
    switch (call.action) {
      case 'propose': {
        if (!goal && goals.filter(item => !item.reachedAt).length >= GOAL_LIMITS.goals) throw new Error('Es gibt schon viele offene Ziele. Schließe zuerst eines ab.');
        const id = goal?.id ?? randomUUID(), draft = this.readable(call.proposal);
        saveGoalDraft(db, { id, projectId }, draft, at);
        return answer({ goalId: id });
      }
      case 'create': {
        const createdCardIds = db.transaction(() => this.create(projectId, goal!, call.proposal, call.hold === true, at)).immediate();
        this.boardChanged(projectId);
        return answer({ goalId: goal!.id, created: createdCardIds.length, createdCardIds });
      }
      case 'discard':
        // A goal that never had a card was nothing but this draft.
        if (goal!.cards.length) { saveGoalDraft(db, { id: goal!.id, projectId }, null, at); return answer({ goalId: goal!.id }); }
        db.prepare('DELETE FROM project_goals WHERE id = ?').run(goal!.id);
        return answer();
      case 'remove':
        db.prepare('DELETE FROM project_goals WHERE id = ?').run(goal!.id);
        return answer();
      case 'reach': case 'reopen':
        db.prepare('UPDATE project_goals SET reached_at = ? WHERE id = ?').run(call.action === 'reach' ? at : null, goal!.id);
        return answer({ goalId: goal!.id });
      case 'release':
        for (const { cardId } of goal!.cards) if (isHeldCard(db, cardId)) releaseManagerCard(db, cardId, at);
        this.boardChanged(projectId);
        return answer({ goalId: goal!.id });
      case 'leave':
        db.prepare('DELETE FROM project_goal_cards WHERE goal_id = ? AND card_id = ?').run(goal!.id, call.cardId);
        return answer({ goalId: goal!.id });
      default: throw new Error(GOAL_GONE);
    }
  }

  private readable(value: unknown): GoalProposal {
    const proposal = readProposal(value);
    if (!proposal.title || !proposal.parts.length) throw new Error('Der Vorschlag für das Ziel ist unvollständig.');
    return proposal;
  }

  /** All cards or none. What is on the board already stays as it is and only joins the goal. */
  private create(projectId: string, goal: ProjectGoal, value: unknown, hold: boolean, at: string): string[] {
    const { store } = this, proposal = joinSigns(goal.cards.length ? goal.signs : [], this.readable(value)), known = new Set(goal.cards.map(card => card.cardId));
    const parts = chosenParts(proposal).filter(part => !part.cardId || !known.has(part.cardId));
    if (!parts.length) throw new Error('Wähle mindestens eine Karte aus.');
    if (parts.some(part => !part.cardId && !part.title)) throw new Error('Jede Karte braucht einen Titel.');
    const { columns } = store.snapshot(projectId), column = columns.find(isTodoColumn) ?? columns.find(item => !item.autoStart) ?? columns[0]!;
    const ids = new Map<string, string>(), cards: GoalCard[] = [];
    const created: string[] = [];
    for (const part of parts) {
      let id = part.cardId;
      if (id) {
        if (!this.active(projectId, id)) throw new Error(`„${part.title}“ liegt nicht mehr am Board. Nimm die Karte aus dem Vorschlag.`);
      } else {
        id = store.createCard({ projectId, columnId: column.id, title: part.title, description: part.description }).id;
        for (const text of part.points) createCardCriterion(store, { cardId: id, text });
        keepQuestions(store, id, part.questions ?? []);
        // A card that is gone or only informs holds nothing back.
        const first = [...new Set(part.after.map(key => ids.get(key) ?? key))].filter(cardId => this.active(projectId, cardId) && !isCardReference(store.db, cardId));
        if (first.length) this.wait(id, first);
        if (hold) saveManagerCard(store.db, { cardId: id, because: null, at });
        created.push(id);
      }
      ids.set(part.key, id);
      cards.push({ cardId: id, signs: part.signs });
    }
    addGoalCards(store.db, goal.id, proposal, cards);
    return created;
  }

  /** A finished card hands its result on. Finished by hand it has none, and then it does not hold the next one up either. */
  private wait(cardId: string, first: string[]): void {
    const { store } = this;
    setCardRunDependencies(store, { cardId, prerequisiteCardIds: first });
    const held = new Set(cardRunDependencies(store, cardId).items.filter(item => item.status === 'blocked').map(item => item.prerequisiteCardId));
    const free = first.filter(id => { const card = store.card(id); return !held.has(id) || !card.completedAt && !finishedColumnName(store.column(card.columnId).name); });
    if (free.length < first.length) setCardRunDependencies(store, { cardId, prerequisiteCardIds: free });
  }

  private active(projectId: string, cardId: string): Card | undefined {
    try {
      const card = this.store.card(cardId);
      return card.projectId === projectId && !card.archivedAt ? card : undefined;
    } catch { return undefined; }
  }
}
