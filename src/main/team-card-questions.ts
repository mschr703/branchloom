import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { readQuestions, saysLittle, type CardQuestion, type CardQuestions, type DraftQuestion } from '../shared/card-questions';
import type { TeamCardTask } from '../shared/team-card-task';
import { checkedAnswer } from './card-questions';
import { compact } from './memory-passage';
import { scanModelContext } from './sensitive-content';

/** One member on this device. What the manager asks before a start and what the person answers never leaves it. */
export interface QuestionOwner { workspaceId: string; projectId: string; memberId: string }
export interface TeamCardWords { title: string; description: string; task?: Partial<TeamCardTask> | null }
interface Kept { id: string; text: string; options: string[]; /** The words of the card back then. */ about: string; at: string; answer?: string; answeredAt?: string }
interface Row { looked: string | null; began: string | null; questions: Kept[] }

/** Cards leave a shared project without a word to this device. Older ones make room. */
const KEPT = 400;
const ownerKey = ({ workspaceId, projectId, memberId }: QuestionOwner) => JSON.stringify([workspaceId, projectId, memberId]);
/** Without a description a team server may repeat the title. */
const textKey = ({ title, description }: TeamCardWords) => createHash('sha256').update(JSON.stringify([compact(title), compact(description) === compact(title) ? '' : description.trim()])).digest('hex');

export class TeamCardQuestions {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS team_card_questions (
      owner TEXT NOT NULL, card_id TEXT NOT NULL, looked TEXT, began TEXT, questions_json TEXT NOT NULL, PRIMARY KEY (owner, card_id)
    )`);
  }

  private row(owner: QuestionOwner, cardId: string): Row {
    const row = this.db.prepare('SELECT looked, began, questions_json AS questions FROM team_card_questions WHERE owner = ? AND card_id = ?').get(ownerKey(owner), cardId) as { looked: string | null; began: string | null; questions: string } | undefined;
    return row ? { ...row, questions: JSON.parse(row.questions) as Kept[] } : { looked: null, began: null, questions: [] };
  }
  private save(owner: QuestionOwner, cardId: string, { looked, began, questions }: Row): void {
    const key = ownerKey(owner);
    this.db.prepare('INSERT OR REPLACE INTO team_card_questions (owner, card_id, looked, began, questions_json) VALUES (?, ?, ?, ?, ?)').run(key, cardId, looked, began, JSON.stringify(questions));
    this.db.prepare('DELETE FROM team_card_questions WHERE owner = ? AND rowid NOT IN (SELECT rowid FROM team_card_questions WHERE owner = ? ORDER BY rowid DESC LIMIT ?)').run(key, key, KEPT);
  }

  /** An answer stays for good. A question without one is gone once somebody rewrote the card. */
  questions(owner: QuestionOwner, cardId: string, words: TeamCardWords): CardQuestion[] {
    const { began, questions } = this.row(owner, cardId), about = textKey(words);
    return questions.filter(item => item.answer !== undefined || item.about === about).map(({ id, text, options, at, answer, answeredAt }) => ({ id, text, options,
      ...(answer !== undefined ? { answer, answeredAt } : began !== null && began >= at && { passed: true as const }) }));
  }

  /** The same measure as for cards of this device, by what the team server tells about the card. */
  read(owner: QuestionOwner, cardId: string, words: TeamCardWords): CardQuestions {
    const questions = this.questions(owner, cardId, words), { task } = words, { looked, began } = this.row(owner, cardId);
    // Whoever cannot tell what else the card says does not know whether something is missing.
    const unsure = !!task && !questions.length && began === null && looked !== textKey(words) && saysLittle(words.title, words.description, task.nextStep ?? '')
      && !task.criteria?.length && !task.references?.total && !task.previous;
    return { cardId, questions, unsure };
  }

  keep(owner: QuestionOwner, cardId: string, words: TeamCardWords, found: readonly DraftQuestion[]): void {
    const row = this.row(owner, cardId), about = textKey(words), at = new Date().toISOString(), answered = row.questions.filter(item => item.answer !== undefined), known = new Set(answered.map(item => compact(item.text)));
    // The agent began without waiting. A question that comes after it would only look as if somebody still had to answer.
    const fresh = row.began !== null ? [] : readQuestions(found).filter(({ text, options }) => !known.has(text) && !scanModelContext([{ field: 'Rückfrage', text: [text, ...options].join('\n') }]).length);
    this.save(owner, cardId, { ...row, looked: about, questions: [...answered, ...fresh.map(({ text, options }) => ({ id: randomUUID(), text, options, about, at }))] });
  }

  answer(owner: QuestionOwner, cardId: string, words: TeamCardWords, id: string, answer: string): void {
    const text = checkedAnswer(answer);
    this.db.transaction(() => {
      if (!this.questions(owner, cardId, words).some(item => item.id === id)) throw new Error('Diese Frage gibt es an der Karte nicht mehr.');
      const row = this.row(owner, cardId);
      this.save(owner, cardId, { ...row, questions: row.questions.map(item => item.id === id ? { ...item, answer: text, answeredAt: new Date().toISOString() } : item) });
    }).immediate();
  }

  /** An agent of this member has started on the card. */
  began(owner: QuestionOwner, cardId: string): void {
    this.save(owner, cardId, { ...this.row(owner, cardId), began: new Date().toISOString() });
  }
}
