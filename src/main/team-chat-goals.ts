import type Database from 'better-sqlite3';
import type { AnswerLanguage } from '../shared/answer-language';
import { CHAT_GOAL_PARTS, goalQuestions, postedChoice } from '../shared/goal-post';
import { chosenParts, GOAL_LIMITS, joinSigns, type GoalCard, type GoalPart, type GoalProposal, type ProjectGoal } from '../shared/project-goal';
import { finishedColumnName } from '../shared/review-destination';
import type { TeamChatGoal } from '../shared/team-chat-manager';
import { goalContext, readGoal, type GoalView } from './goal-prompt';
import type { BoardContext } from './project-board-context';
import { withheldCardDescription } from './team-card-brief';
import type { ChatTurn } from './team-chat-prompt';
import { pointsHeading, questionHeadings } from './team-chat-goal-words';
import type { CollaborativeTeamBoard } from './team-remote-client';

/** A goal of a team chat with the number of its newest draft. */
export interface ChatGoal { goal: ProjectGoal; draft: number }
interface Row { id: string; goal: string; draft: number }

/** What the people of a shared project want to reach. It stays on the device of the manager, and the chat shows its drafts. */
export class TeamChatGoals {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS team_chat_goals (
      scope TEXT NOT NULL, id TEXT NOT NULL, goal_json TEXT NOT NULL, draft INTEGER NOT NULL, touched_at INTEGER NOT NULL, PRIMARY KEY (scope, id)
    );
    CREATE TABLE IF NOT EXISTS team_chat_agreements (scope TEXT NOT NULL, message_id TEXT NOT NULL, taken_at INTEGER NOT NULL, PRIMARY KEY (scope, message_id))`);
  }

  /** The one people spoke about last comes last. */
  list(scope: string): ChatGoal[] {
    return (this.db.prepare('SELECT id, goal_json AS goal, draft FROM team_chat_goals WHERE scope = ? ORDER BY touched_at, rowid').all(scope) as Row[]).map(row => ({ goal: JSON.parse(row.goal) as ProjectGoal, draft: row.draft }));
  }
  find(scope: string, short: string): ChatGoal | undefined {
    const found = this.list(scope).filter(({ goal }) => goal.id.startsWith(short));
    return found.length === 1 ? found[0] : undefined;
  }
  private save(scope: string, goal: ProjectGoal, draft: number, now: number) {
    this.db.prepare(`INSERT INTO team_chat_goals(scope, id, goal_json, draft, touched_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(scope, id) DO UPDATE SET goal_json = excluded.goal_json, draft = excluded.draft, touched_at = excluded.touched_at`).run(scope, goal.id, JSON.stringify(goal), draft, now);
  }

  /** Replaces the open draft of the goal. Whoever still sees the earlier one cannot create it any more. */
  propose(scope: string, id: string, proposal: GoalProposal, now: number): number {
    const known = this.list(scope).find(({ goal }) => goal.id === id), draft = (known?.draft ?? 0) + 1, { title, text, signs } = proposal;
    const goal: ProjectGoal = known?.goal.cards.length ? { ...known.goal, draft: proposal } : { id, title, text, signs, cards: [], draft: proposal, createdAt: known?.goal.createdAt ?? new Date(now).toISOString() };
    delete goal.reachedAt;
    this.save(scope, goal, draft, now);
    this.trim(scope);
    return draft;
  }
  /** Goals nobody works towards make room first, then the oldest. */
  private trim(scope: string) {
    const all = this.list(scope), rank = ({ goal }: ChatGoal) => goal.reachedAt ? 0 : goal.cards.length ? 2 : 1;
    for (const { goal } of all.slice(0, -1).sort((a, b) => rank(a) - rank(b)).slice(0, Math.max(0, all.length - GOAL_LIMITS.goals))) this.remove(scope, goal.id);
  }
  private remove(scope: string, id: string) { this.db.prepare('DELETE FROM team_chat_goals WHERE scope = ? AND id = ?').run(scope, id); }

  /** What somebody chose below the draft goes into it. The draft stays the same one, because nobody has to read it again. */
  answer(scope: string, { goal, draft }: ChatGoal, number: number, answer: string, now: number): void {
    const asked = goal.draft && goalQuestions(goal.draft)[number - 1]?.question;
    if (!asked) return;
    // The line in the chat shortens a long suggestion.
    asked.answer = asked.options.find(option => postedChoice(option) === answer) ?? answer;
    this.save(scope, goal, draft, now);
  }

  /** The cards stand on the board. Nothing of the draft is left to create. */
  join(scope: string, id: string, cards: readonly GoalCard[], now: number): void {
    const known = this.list(scope).find(({ goal }) => goal.id === id);
    if (!known?.goal.draft) return;
    const { draft, ...goal } = known.goal, signs = goal.cards.length ? joinSigns(goal.signs, draft).signs : draft.signs;
    this.save(scope, { ...goal, title: draft.title, text: draft.text, signs, cards: [...goal.cards, ...cards.filter(card => !goal.cards.some(item => item.cardId === card.cardId))] }, known.draft, now);
  }
  /** A goal without cards was nothing but its draft. */
  drop(scope: string, id: string, now: number): void {
    const known = this.list(scope).find(({ goal }) => goal.id === id);
    if (!known) return;
    const { draft: _, ...goal } = known.goal;
    if (goal.cards.length) this.save(scope, goal, known.draft, now); else this.remove(scope, id);
  }
  reach(scope: string, id: string, now: number): void {
    const known = this.list(scope).find(({ goal }) => goal.id === id);
    if (!known) return;
    const { draft: _, ...goal } = known.goal;
    this.save(scope, { ...goal, reachedAt: new Date(now).toISOString() }, known.draft, now);
  }

  /** Everything that a draft in the chat leaves out, for the person at this device. */
  drafts(scope: string): TeamChatGoal[] {
    return this.list(scope).flatMap(({ goal, draft }) => goal.draft ? [{ id: goal.id.slice(0, 8), draft, parts: goal.draft.parts.map(({ description, points }) => ({ description, points })) }] : []);
  }

  taken(scope: string, messageId: string) { return this.db.prepare('SELECT 1 FROM team_chat_agreements WHERE scope = ? AND message_id = ?').get(scope, messageId) !== undefined; }
  take(scope: string, messageId: string, now: number): boolean {
    this.db.prepare('DELETE FROM team_chat_agreements WHERE taken_at < ?').run(now - 30 * 86_400_000);
    return this.db.prepare('INSERT OR IGNORE INTO team_chat_agreements(scope, message_id, taken_at) VALUES (?, ?, ?)').run(scope, messageId, now).changes === 1;
  }
}

type Board = Pick<CollaborativeTeamBoard, 'cards' | 'columns'>;
/** What the model may know about the goals. The newest draft comes whole, because people mostly speak about that one. */
export function chatGoalView(goals: readonly ChatGoal[], board: Board, context: BoardContext): GoalView {
  const numbers = new Map([...context.hits].flatMap(([number, { cardId }]) => cardId ? [[cardId, number] as const] : []));
  return goalContext(goals.map(({ goal }) => goal), { cards: board.cards.map(card => ({ ...card, archivedAt: null })), columns: board.columns }, numbers, goals.filter(({ goal }) => goal.draft).at(-1)?.goal.id);
}

/** A card of a goal says itself when it is done and what was settled about it, because the agent of a member reads only the card. */
export function partText({ description, points, questions = [] }: Pick<GoalPart, 'description' | 'points' | 'questions'>, language: AnswerLanguage): string {
  const { settled, open } = questionHeadings(language), block = (heading: string, lines: string[]) => lines.length ? [`${heading}\n${lines.map(line => `- ${line}`).join('\n')}`] : [];
  return [description, ...block(settled, questions.flatMap(({ text, answer }) => answer === undefined ? [] : [`${text} ${answer}`])),
    ...block(open, questions.flatMap(({ text, options, answer }) => answer === undefined ? [`${text} ${options.join(' / ')}`] : [])), ...block(pointsHeading(language), points)].filter(Boolean).join('\n\n');
}

/** Cards of the goal are not proposed again. But a new one that waits for them only makes sense beside them. */
function withFirstCards(parts: GoalPart[], cards: readonly { id: string; title: string }[]): GoalPart[] {
  const keys = new Set(parts.map(part => part.key)), first = [...new Set(parts.flatMap(part => part.after))].flatMap(key => keys.has(key) ? [] : cards.filter(card => card.id === key));
  return [...first.slice(0, Math.max(0, CHAT_GOAL_PARTS - parts.length)).map(({ id, title }): GoalPart => ({ key: id, title, description: '', points: [], after: [], signs: [], cardId: id })), ...parts];
}

export interface ChatGoalWish { action: 'propose' | 'create' | 'drop' | 'reached'; goal?: ProjectGoal; proposal?: GoalProposal; without: number[] }
/** `wish` is missing when nothing of it can be used. With a `problem` beside it, a second answer may be better. */
export function readChatGoal({ goal: turn, newCards }: ChatTurn, view: GoalView, context: BoardContext, board: Board, language: AnswerLanguage, decides: (messageId: string) => boolean): { wish?: ChatGoalWish; problem?: string } {
  if (!turn) return {};
  const { action, from, without, fields } = turn, goal = view.ids.get(String(fields.goalId));
  if (newCards.length) return { problem: 'used newCards and goalAction together. Use only one of them' };
  if (action !== 'propose') {
    if (!goal) return { problem: `used goalAction ${action} without the goalId of a known goal` };
    if (!decides(from)) return { problem: `used goalAction ${action} although goalFrom is no new message of a person with mayAddCards` };
    const parts = goal.draft?.parts.length ?? 0;
    if (action !== 'reached' && !parts) return { problem: `used goalAction ${action} for a goal without a draft` };
    if (action === 'create' && (without.some(place => place < 1 || place > parts) || new Set(without).size >= parts)) return { problem: 'gave a goalWithout that does not fit the parts of the draft' };
    return { wish: { action, goal, without: action === 'create' ? without : [] } };
  }
  const cards = board.cards.map(({ id, title }) => ({ id, title, archivedAt: null }));
  const { suggestion, problem } = readGoal({ ...fields }, view, id => { const cardId = context.hits.get(id)?.cardId; return cards.find(card => card.id === cardId); }, cards, []);
  const read = suggestion?.goal?.proposal, proposal = read && { ...read, parts: withFirstCards(read.parts, cards) };
  if (!proposal) return { problem: problem ?? 'gave a goal without usable goalParts' };
  if (proposal.parts.length > CHAT_GOAL_PARTS) return { problem: `gave more than ${CHAT_GOAL_PARTS} goalParts` };
  // The team server would refuse such a card, but only after people have agreed to it.
  if ([proposal.title, ...proposal.signs, ...proposal.parts.flatMap(part => part.cardId ? [] : [part.title, partText(part, language)])].some(withheldCardDescription)) return { problem: 'put something into the goal that looks like a password, a key or a private path' };
  return { wish: { action, ...(goal && { goal }), proposal, without: [] }, ...(problem && { problem }) };
}

/** What a yes to a draft creates: its cards without the ones somebody left out, as far as they still make sense. */
export function agreedParts({ parts }: GoalProposal, without: readonly number[], board: Board): GoalPart[] {
  const here = new Set(board.cards.map(card => card.id));
  return chosenParts({ parts: parts.map((part, index) => without.includes(index + 1) ? { ...part, out: true as const } : part) }).filter(part => !part.cardId || here.has(part.cardId));
}

/** First the card that waits. Finished by a person, a card has no result to hand on, so it holds nothing back. */
export function goalLinks(parts: readonly GoalPart[], created: ReadonlyMap<string, string>, board: Pick<CollaborativeTeamBoard, 'cards' | 'columns' | 'recentMemberRuns'>, ran: (card: CollaborativeTeamBoard['cards'][number]) => boolean): [string, string][] {
  const known = new Map(board.cards.map(card => [card.id, card])), over = new Set(board.columns.filter(column => finishedColumnName(column.name)).map(column => column.id));
  return parts.flatMap(part => {
    const child = !part.cardId && created.get(part.key);
    return child ? [...new Set(part.after)].flatMap((key): [string, string][] => {
      const id = created.get(key) ?? key, card = known.get(id);
      return id === child || !created.has(key) && (!card || (card.completedAt || over.has(card.columnId)) && !ran(card)) ? [] : [[child, id]];
    }) : [];
  });
}
