import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { answerLanguage } from '../shared/answer-language';
import { DECISION_REASON, DECISION_TEXT, DECISIONS_FOUND, decisionLabel, isDecision, isReplaced, otherTags, replacedTags, restoredTags, telling,
  type DecideDecisionDraft, type DecisionCard, type DecisionDraft, type FoundDecision, type KeepDecision, type ProjectDecision, type ProjectDecisions } from '../shared/decisions';
import { noteTitleKey } from '../shared/memory-links';
import { mentions, plain } from '../shared/telling-words';
import { RULE_WORDS } from '../shared/rule-suggestions';
import type { Card } from '../shared/types';
import { clip, compact, memoryTopics, unsafe } from './memory-passage';
import { bare, provenCorrection, safe, trimSuggestions } from './rule-suggestions';
import type { StudioStore } from './store';

type Db = Pick<StudioStore, 'db'>;

/** The note itself says what is decided and whether it still holds. Here is only what a note has no place for. */
export function installDecisions(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS decision_details (
    note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE, words TEXT, cards_json TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS decision_replacements (
    old_id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    new_id TEXT REFERENCES notes(id) ON DELETE SET NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS decision_drafts (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    body TEXT NOT NULL, reason TEXT NOT NULL, words TEXT NOT NULL, replaces_json TEXT NOT NULL, cards_json TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','kept','dismissed')), created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS decision_drafts_project ON decision_drafts(project_id, state)`);
}

const list = (value: string | null | undefined): string[] => value ? JSON.parse(value) as string[] : [];

/** Titles as they are now. A deleted card is no longer named. */
function cardNames({ db }: Db, projectId: string) {
  const rows = db.prepare('SELECT id, title FROM cards WHERE project_id = ? AND id NOT IN (SELECT card_id FROM local_card_trash)').all(projectId) as DecisionCard[];
  const names = new Map(rows.map(row => [row.id, row]));
  return (ids: readonly string[]): DecisionCard[] => [...new Set(ids)].flatMap(id => names.get(id) ?? []);
}

interface Kept extends ProjectDecision { tags: string[]; /** The questions behind an answer. Memory knows it by them. */ asked: string[] }
interface NoteRow { id: string; title: string; body: string; tags: string; at: string; words: string | null; cards: string | null }
interface AnswerRow { id: string; questionId: string; answer: string; at: string; question: string; cardId: string }

/** Everything decided on this device for a project: notes with the label, and answers of the person to agents. */
function saved(store: Db, projectId: string, forCard?: string): Kept[] {
  const { db } = store, cards = cardNames(store, projectId);
  const replacements = new Map((db.prepare(`SELECT r.old_id AS old, r.created_at AS at, n.id, n.title AS what FROM decision_replacements r LEFT JOIN notes n ON n.id = r.new_id
    WHERE r.project_id = ?`).all(projectId) as { old: string; at: string; id: string | null; what: string }[]).map(row => [row.old, { at: row.at, by: row.id === null ? null : { id: row.id, what: row.what } }]));
  const notes = db.prepare(`SELECT n.id, n.title, n.body, n.tags_json AS tags, n.created_at AS at, d.words, d.cards_json AS cards
    FROM notes n LEFT JOIN decision_details d ON d.note_id = n.id WHERE n.project_id = ? AND n.tags_json <> '[]' ORDER BY n.rowid DESC`).all(projectId) as NoteRow[];
  const answers = new Map<string, Kept>();
  // A shared reply can later differ per card. Never reintroduce a sibling's version as
  // a related decision, even while the recipient's own delivery remains unconfirmed.
  for (const row of db.prepare(`SELECT a.id, a.answer, a.created_at AS at, q.id AS questionId, CASE WHEN a.standalone THEN '' ELSE q.question END AS question, q.card_id AS cardId FROM agent_question_answers a
    JOIN agent_questions q ON q.answer_id = a.id WHERE a.project_id = ? AND a.source = 'user' AND q.delivery_block IS NOT 'unverified'
      AND COALESCE(a.original_id, a.id) NOT IN (
        SELECT COALESCE(own.original_id, own.id) FROM agent_questions mine
        JOIN agent_question_answers own ON own.id = mine.answer_id WHERE mine.card_id = ?)
    ORDER BY q.asked_at, q.id`).all(projectId, forCard ?? null) as AnswerRow[]) {
    const known = answers.get(row.id), replaced = replacements.get(row.id), named = cards([row.cardId]);
    if (known) { known.cards.push(...named); known.asked.push(row.questionId); }
    // Without its card nobody can tell what the answer was about.
    else if (named.length) answers.set(row.id, { id: row.id, kind: 'answer', what: compact(row.answer), why: '', question: compact(row.question), at: row.at, cards: named, tags: [], asked: [row.questionId], ...(replaced && { replaced }) });
  }
  // The manager asked these before an agent began.
  for (const row of db.prepare(`SELECT q.id, q.answer, q.answered_at AS at, q.question, q.card_id AS cardId FROM card_questions q JOIN cards c ON c.id = q.card_id
    WHERE c.project_id = ? AND q.answer IS NOT NULL ORDER BY q.rowid`).all(projectId) as Omit<AnswerRow, 'questionId'>[]) {
    const replaced = replacements.get(row.id), named = cards([row.cardId]);
    if (named.length) answers.set(row.id, { id: row.id, kind: 'answer', what: compact(row.answer), why: '', question: compact(row.question), at: row.at, cards: named, tags: [], asked: [], ...(replaced && { replaced }) });
  }
  return [...notes.flatMap((row): Kept[] => {
    const tags = list(row.tags), old = isReplaced(tags);
    return old || isDecision(tags) ? [{ id: row.id, kind: 'note', what: compact(row.title), why: row.body.trim(), ...(row.words !== null && { words: row.words }), at: row.at, cards: cards(list(row.cards)), tags: otherTags(tags), asked: [],
      ...(old && { replaced: replacements.get(row.id) ?? { at: null, by: null } }) }] : [];
  }), ...answers.values()].sort((a, b) => b.at.localeCompare(a.at));
}
const shown = ({ tags: _tags, asked: _asked, ...decision }: Kept): ProjectDecision => decision;

interface DraftRow { id: string; project_id: string; body: string; reason: string; words: string; replaces_json: string; cards_json: string; created_at: string }
function openDrafts(store: Db, projectId: string, current: readonly ProjectDecision[]): DecisionDraft[] {
  const cards = cardNames(store, projectId);
  return (store.db.prepare("SELECT * FROM decision_drafts WHERE project_id = ? AND state = 'open' ORDER BY rowid DESC").all(projectId) as DraftRow[]).map(row => ({
    id: row.id, projectId, what: row.body, why: row.reason, words: row.words, at: row.created_at, cards: cards(list(row.cards_json)),
    replaces: list(row.replaces_json).flatMap(id => { const old = current.find(item => item.id === id); return old ? [{ id, what: old.what }] : []; }) }));
}

export function projectDecisions(store: StudioStore, projectId: string): ProjectDecisions {
  store.project(projectId);
  const all = saved(store, projectId).map(shown), current = all.filter(item => !item.replaced);
  return { current, replaced: all.filter(item => item.replaced), drafts: openDrafts(store, projectId, current) };
}

/** The caller holds the transaction. */
function write(store: StudioStore, input: KeepDecision, origin?: { words: string; cards: string[] }): ProjectDecision {
  if (!input || typeof input.projectId !== 'string' || typeof input.what !== 'string' || typeof input.why !== 'string' || !Array.isArray(input.replaces)) throw new Error('Ungültige Entscheidung.');
  const what = compact(input.what), why = input.why.trim();
  if (!what || what.length > DECISION_TEXT || why.length > DECISION_REASON) throw new Error(`Eine Entscheidung braucht 1 bis ${DECISION_TEXT} Zeichen, ihr Grund höchstens ${DECISION_REASON}.`);
  const { projectId } = input, all = saved(store, projectId);
  const old = [...new Set(input.replaces)].map(id => {
    const found = all.find(item => item.id === id && !item.replaced);
    if (!found) throw new Error('Diese Entscheidung gilt nicht mehr. Sieh dir die aktuellen noch einmal an.');
    return found;
  });
  // The link shows both in the net of Memory.
  const note = store.saveNote({ projectId, title: what, body: why, tags: [decisionLabel(answerLanguage(input.language))], links: old.flatMap(item => item.kind === 'note' ? [item.id] : []) });
  // It takes the place of the old one, so it also belongs to the cards that one was made for.
  const cards = [...new Set([...origin?.cards ?? [], ...old.flatMap(item => item.cards.map(card => card.id))])];
  if (origin || cards.length) store.db.prepare('INSERT INTO decision_details (note_id, words, cards_json) VALUES (?, ?, ?)').run(note.id, origin?.words ?? null, JSON.stringify(cards));
  for (const { id, kind } of old) {
    if (kind === 'note') { const before = store.note(id); store.saveNote({ ...before, tags: replacedTags(before.tags) }); }
    store.db.prepare('INSERT OR REPLACE INTO decision_replacements (old_id, project_id, new_id, created_at) VALUES (?, ?, ?, ?)').run(id, projectId, note.id, note.createdAt);
  }
  return shown(saved(store, projectId).find(item => item.id === note.id)!);
}

export function keepDecision(store: StudioStore, input: KeepDecision): ProjectDecision {
  return store.db.transaction(() => write(store, input)).immediate();
}

/** The newer one stays as well. Two that contradict each other are for the person to see. */
export function restoreDecision(store: StudioStore, input: { projectId: string; id: string }): void {
  store.db.transaction(() => {
    const old = saved(store, input.projectId).find(item => item.id === input.id);
    if (!old) throw new Error('Diese Entscheidung gibt es nicht mehr.');
    if (!old.replaced) throw new Error('Diese Entscheidung gilt schon.');
    if (old.kind === 'note') { const note = store.note(old.id); store.saveNote({ ...note, tags: restoredTags(note.tags) }); }
    store.db.prepare('DELETE FROM decision_replacements WHERE old_id = ?').run(old.id);
  }).immediate();
}

/** Keeps what rests on words of the person in this message and is not known yet. */
export function suggestDecisions(store: StudioStore, projectId: string, found: readonly FoundDecision[], message: string): DecisionDraft[] {
  if (!found.length) return [];
  return store.db.transaction(() => {
    const current = saved(store, projectId).filter(item => !item.replaced), cards = cardNames(store, projectId), added: string[] = [];
    const earlier = store.db.prepare("SELECT body, words, state FROM decision_drafts WHERE project_id = ? AND state <> 'kept'").all(projectId) as { body: string; words: string; state: string }[];
    for (const { decision, reason, words, ...item } of found.slice(0, DECISIONS_FOUND)) {
      const what = compact(decision), body = bare(what), quote = clip(words, RULE_WORDS);
      // A plain yes answers a question of the manager. It only shows something when nothing else was said.
      const proven = provenCorrection(words, [{ text: message }]) || bare(words) && bare(words) === bare(message);
      if (!proven || !body || what.length > DECISION_TEXT || !safe(what) || !safe(words) || current.some(known => bare(known.what) === body)
        || earlier.some(before => bare(before.body) === body && (before.state === 'open' || before.words === quote))) continue;
      const id = randomUUID(), why = reason.trim();
      store.db.prepare('INSERT INTO decision_drafts (id, project_id, body, reason, words, replaces_json, cards_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, projectId, what,
        why.length <= DECISION_REASON && safe(why) ? why : '', quote, JSON.stringify(item.replaces.filter(old => current.some(known => known.id === old))), JSON.stringify(cards(item.cards).map(card => card.id)), new Date().toISOString());
      earlier.push({ body: what, words: quote, state: 'open' });
      added.push(id);
    }
    trimSuggestions(store.db, 'decision_drafts', 'project_id', projectId);
    return openDrafts(store, projectId, current).filter(({ id }) => added.includes(id));
  }).immediate();
}

/** Only this makes a decision of it. */
export function decideDecisionDraft(store: StudioStore, input: DecideDecisionDraft): ProjectDecision | null {
  if (!input || typeof input.projectId !== 'string' || typeof input.id !== 'string' || typeof input.keep !== 'boolean') throw new Error('Ungültige Entscheidung.');
  return store.db.transaction(() => {
    const { projectId, id } = input, draft = projectDecisions(store, projectId).drafts.find(item => item.id === id);
    if (!draft) throw new Error('Dieser Vorschlag ist nicht mehr offen.');
    const kept = input.keep ? write(store, { projectId, what: input.what ?? draft.what, why: draft.why, replaces: draft.replaces.map(old => old.id), language: input.language },
      { words: draft.words, cards: draft.cards.map(card => card.id) }) : null;
    store.db.prepare('UPDATE decision_drafts SET state = ? WHERE id = ?').run(input.keep ? 'kept' : 'dismissed', id);
    return kept;
  }).immediate();
}

/** An answer that a newer decision replaced. The later runs of its card must not follow it. */
export const isReplacedAnswer = ({ db }: Db, answerId: string) => db.prepare('SELECT 1 FROM decision_replacements WHERE old_id = ?').get(answerId) !== undefined;

/** What a decision has to say about itself to be matched with a card. A card may be named by the beginning of its number. */
type Matchable = Pick<ProjectDecision, 'what' | 'why' | 'question'> & { cards: readonly DecisionCard[]; tags?: readonly string[]; /** An answer to one agent. */ kind?: ProjectDecision['kind'] };
export type MatchedCard = Pick<Card, 'id' | 'title' | 'description' | 'labels'> & Partial<Pick<Card, 'planningArea' | 'nextStep'>>;

/** `words` is what both name when no card, link or label connects them. `near` is a single one of them, which proves no connection. */
export interface DecisionMatch<T> { item: T; score: number; near: boolean; words: string[] }

const han = (term: string) => /\p{Script=Han}/u.test(term);
/** Only these endings make another form of a word. With any other it may be a different one, such as Daten and Datei. */
const ending = /^(?:e[mnrs]?|[ns]|[аеиоуыэюя])?$/;
function sameWord(one: string, other: string): boolean {
  let at = 0;
  while (at < one.length && one[at] === other[at]) at++;
  return at > 2 && ending.test(one.slice(at)) && ending.test(other.slice(at));
}
/** Two forms of one word are one thing in common, and so are the overlapping pairs of a Chinese one. In the spelling of the decision. */
function sharedWords(terms: readonly string[], source: string): string[] {
  const words: string[] = [], text = plain(source);
  for (const term of terms) {
    const last = words.at(-1) ?? '', longer = last + term.slice(1);
    if (han(term) && last.endsWith(term[0]!) && text.includes(longer)) words[words.length - 1] = longer;
    else if (han(term) || !words.some(word => sameWord(word, term))) words.push(term);
  }
  const spelling = new Map((source.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).reverse().map(word => [plain(word).trim(), word]));
  return words.map(word => spelling.get(word) ?? word);
}

/** The decisions about the subject of this card, the best match first. Only words, links and labels decide, no model. `board` is the text of its cards. */
export function matchDecisions<T extends Matchable>(open: readonly T[], card: MatchedCard, ownTask: string, board: readonly string[]): DecisionMatch<T>[] {
  if (!open.length) return [];
  const { references, labels } = memoryTopics(card, ownTask);
  const title = plain(card.title), text = plain([card.title, card.description, card.planningArea, card.nextStep, card.labels.join(' '), ownTask].join('\n'));
  const others = board.map(plain), spread = new Map<string, boolean>();
  /** A word that a quarter of the board uses tells nothing about one card. */
  const common = (term: string) => {
    if (!spread.has(term)) spread.set(term, others.filter(other => mentions(other, term)).length > Math.max(3, others.length / 4));
    return spread.get(term)!;
  };
  const hits = (terms: readonly string[], where: string) => terms.filter(term => mentions(where, term)), rare = (terms: readonly string[]) => terms.filter(term => !common(term)).length;
  return open.flatMap(item => {
    if (unsafe([item.what, item.why, item.question ?? ''])) return [];
    const head = telling(item.question ? `${item.question} ${item.what}` : item.what), rest = telling(item.why).filter(term => !head.includes(term));
    const linked = item.cards.some(({ id }) => card.id.startsWith(id)) || references.has(noteTitleKey(item.what)) ? 100 : item.tags?.some(tag => labels.has(noteTitleKey(tag))) ? 50 : 0;
    if (linked) return [{ item, score: linked, near: false, words: [] }];
    const named = hits(head, text), all = [...named, ...hits(rest, text)];
    // An answer was given for one card, so it has to be about more than the same word.
    if (!(item.kind !== 'answer' && rare(hits(head, title)) || rare(named) && rare(all) > 1)) return [];
    // A common word tells too little to find a decision with. Next to another one it still counts.
    const words = sharedWords(all, [item.question, item.what, item.why].filter(Boolean).join('\n'));
    return [{ item, score: rare(all), near: words.length === 1 && !(han(words[0]!) && words[0]!.length > 3), words }];
  }).sort((a, b) => b.score - a.score);
}
export const matchingDecisions = <T extends Matchable>(...input: Parameters<typeof matchDecisions<T>>): (T & { near?: true })[] =>
  matchDecisions(...input).map(({ item, near }) => near ? { ...item, near } : item);

/** What the person already decided on this device about the subject of this card. */
export function cardDecisions(store: StudioStore, cardId: string, ownTask = '', without: readonly string[] = []): (ProjectDecision & { near?: true })[] {
  const card = store.card(cardId);
  // Its own answers go along with every run of the card anyway.
  const open = saved(store, card.projectId, cardId).filter(item => !item.replaced && ![item.id, ...item.asked].some(id => without.includes(id)) && !(item.kind === 'answer' && item.cards.some(({ id }) => id === cardId)));
  return matchingDecisions(open, card, ownTask, open.length ? boardTexts(store, card.projectId) : []).map(shown);
}
export const boardTexts = ({ db }: Db, projectId: string) => (db.prepare('SELECT title, description FROM cards WHERE project_id = ? AND archived_at IS NULL').all(projectId) as { title: string; description: string }[]).map(other => `${other.title}\n${other.description}`);
