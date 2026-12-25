import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { openQuestions, QUESTION_LIMITS, readQuestions, saysLittle, type CardQuestion, type CardQuestions, type DraftQuestion } from '../shared/card-questions';
import type { Card } from '../shared/types';
import { cardCriteria } from './card-acceptance';
import { cardContextReferences } from './card-context';
import { isCardReference } from './card-reference-lock';
import { clip, compact } from './memory-passage';
import { scanModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { whiteboardCardNotes } from './whiteboard-card-context';

/** A look counts for the words it was made for. So a card that stays the same is never asked about twice. */
export function installCardQuestions(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_questions (
    id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    question TEXT NOT NULL, options_json TEXT NOT NULL, card_text TEXT NOT NULL, created_at TEXT NOT NULL, answer TEXT, answered_at TEXT
  );
  CREATE INDEX IF NOT EXISTS card_questions_card ON card_questions(card_id);
  CREATE TABLE IF NOT EXISTS card_question_looks (card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, card_text TEXT NOT NULL, looked_at TEXT NOT NULL)`);
}

type Words = Pick<Card, 'title' | 'description'>;
const textKey = ({ title, description }: Words) => createHash('sha256').update(JSON.stringify([title, description])).digest('hex');

interface Row { id: string; question: string; options: string; text: string; at: string; answer: string | null; answeredAt: string | null }
/** An answer stays for good. A question without one is gone once somebody rewrote the card. */
function rows(db: Database.Database, card: Words & { id: string }): Row[] {
  const key = textKey(card);
  return (db.prepare(`SELECT id, question, options_json AS options, card_text AS text, created_at AS at, answer, answered_at AS answeredAt
    FROM card_questions WHERE card_id = ? ORDER BY rowid`).all(card.id) as Row[]).filter(row => row.answer !== null || row.text === key);
}

export function questionsOfCard(db: Database.Database, card: Words & { id: string }): CardQuestion[] {
  const began = db.prepare('SELECT max(started_at) FROM sessions WHERE card_id = ?').pluck().get(card.id) as string | null;
  return rows(db, card).map(({ id, question, options, at, answer, answeredAt }) => ({ id, text: question, options: JSON.parse(options) as string[],
    ...(answer !== null ? { answer, answeredAt: answeredAt! } : began && began >= at && { passed: true as const }) }));
}

/** Only what costs nothing to find out. Whatever else tells an agent what is meant makes the card clear enough. */
function unsure(store: StudioStore, card: Card, asked: readonly CardQuestion[]): boolean {
  const { db } = store;
  return !card.archivedAt && !asked.length && saysLittle(card.title, card.description, card.nextStep ?? '')
    && db.prepare('SELECT card_text FROM card_question_looks WHERE card_id = ?').pluck().get(card.id) !== textKey(card)
    && !db.prepare(`SELECT 1 WHERE EXISTS (SELECT 1 FROM sessions WHERE card_id = @id) OR EXISTS (SELECT 1 FROM card_attachments WHERE card_id = @id)
      OR EXISTS (SELECT 1 FROM card_wireframes WHERE card_id = @id) OR EXISTS (SELECT 1 FROM card_feedback_pictures WHERE card_id = @id)`).get({ id: card.id })
    && !isCardReference(db, card.id) && !cardCriteria(store, card.id).length && !cardContextReferences(store, card.id).length && !whiteboardCardNotes(store, card.id).total;
}

export function cardQuestions(store: StudioStore, cardId: string): CardQuestions {
  const card = store.card(cardId), questions = questionsOfCard(store.db, card);
  return { cardId, questions, unsure: unsure(store, card, questions) };
}

/** Somebody has looked at the card as it is now, and it was clear enough. What is still open stays open. */
export function cardIsClear(store: StudioStore, cardId: string): void {
  store.db.prepare(`INSERT INTO card_question_looks (card_id, card_text, looked_at) VALUES (?, ?, ?)
    ON CONFLICT(card_id) DO UPDATE SET card_text = excluded.card_text, looked_at = excluded.looked_at`).run(cardId, textKey(store.card(cardId)), new Date().toISOString());
}

/** The result of a look. The caller holds the transaction. Questions without an answer give way to the new ones. */
export function keepQuestions(store: StudioStore, cardId: string, found: readonly DraftQuestion[]): void {
  const { db } = store, key = textKey(store.card(cardId)), at = new Date().toISOString();
  cardIsClear(store, cardId);
  db.prepare('DELETE FROM card_questions WHERE card_id = ? AND answer IS NULL').run(cardId);
  const known = new Set((db.prepare('SELECT question FROM card_questions WHERE card_id = ?').pluck().all(cardId) as string[]).map(compact));
  const add = db.prepare('INSERT INTO card_questions (id, card_id, question, options_json, card_text, created_at, answer, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const { text, options, answer } of readQuestions(found)) {
    if (!known.has(text) && !scanModelContext([{ field: 'Rückfrage', text: [text, ...options, answer ?? ''].join('\n') }]).length)
      add.run(randomUUID(), cardId, text, JSON.stringify(options), key, at, answer ?? null, answer ? at : null);
  }
}

/** What a person wrote or tapped. It goes to an agent, so it holds nothing that must not get there. */
export function checkedAnswer(answer: unknown): string {
  const text = typeof answer === 'string' ? answer.trim() : '';
  if (!text || text.length > QUESTION_LIMITS.answer || text.includes('\0')) throw new Error(`Eine Antwort braucht 1 bis ${QUESTION_LIMITS.answer} Zeichen.`);
  if (scanModelContext([{ field: 'Antwort', text }]).length) throw new Error('Die Antwort sieht nach Zugangsdaten oder einem privaten Pfad aus. Sie geht an den Agenten, deshalb nimm sie bitte heraus.');
  return text;
}

export function answerCardQuestion(store: StudioStore, { cardId, id, answer }: { cardId: string; id: string; answer: string }): void {
  const text = checkedAnswer(answer), { db } = store;
  db.transaction(() => {
    const card = store.card(cardId);
    if (card.archivedAt || !rows(db, card).some(row => row.id === id)) throw new Error('Diese Frage gibt es an der Karte nicht mehr.');
    db.prepare('UPDATE card_questions SET answer = ?, answered_at = ? WHERE id = ?').run(text, new Date().toISOString(), id);
    // What the person says now counts again, even if a decision had taken its place.
    db.prepare('DELETE FROM decision_replacements WHERE old_id = ?').run(id);
  }).immediate();
}

/** How many questions wait for the person on each card of a project. */
export function openQuestionCounts(db: Database.Database, projectId: string): Record<string, number> {
  const cards = db.prepare(`SELECT id, title, description FROM cards WHERE project_id = ? AND archived_at IS NULL AND id IN (SELECT card_id FROM card_questions WHERE answer IS NULL)`)
    .all(projectId) as (Words & { id: string })[];
  return Object.fromEntries(cards.flatMap(card => { const count = openQuestions(questionsOfCard(db, card)).length; return count ? [[card.id, count]] : []; }));
}

/** In the words an agent needs. Whoever starts without an answer still wants one result and not three. */
export function openQuestionsText(questions: readonly CardQuestion[]): string {
  const open = openQuestions(questions);
  return open.length ? ['The user started without answering this:', ...open.map(({ text, options }) => `- ${clip(text, QUESTION_LIMITS.text)} Possible: ${options.join(' / ')}`),
    'Unless the task says otherwise, take the first possibility and build only that one. Say at the end in one sentence which one you took.'].join('\n') : '';
}
