import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ReviewRule } from '../shared/review-rules';
import { RULE_TEXT, RULE_WORDS, RULES_FOUND, type CorrectionSource, type DecideRuleSuggestion, type FoundRule, type RuleSuggestion } from '../shared/rule-suggestions';
import { safeReportText } from './local-session-report';
import { clip, compact } from './memory-passage';
import { acceptCorrectionRule, listReviewRules } from './review-rules';
import type { StudioStore } from './store';
import { ASKED_IN_CONVERSATION } from './task-revisions';
import { containsKnownCredential } from './team-member-content-scan';

/** One text that the person wrote about work that was already there. */
export interface Correction { source: CorrectionSource; text: string }

/** More would be a second list to work off. */
const MOST_OPEN = 10;
/** Decided ones are only kept so that nothing comes twice. */
const MOST_DECIDED = 200;

export function installRuleSuggestions(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS rule_suggestions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL, session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    source TEXT NOT NULL, body TEXT NOT NULL, words TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','accepted','dismissed')), created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS rule_suggestions_project ON rule_suggestions(project_id, state)`);
}

const REQUEST = `The user's words may hold more than a wish for this card. If they correct how something was done, this should hold for every later task in this project and no project rule says it yet,`;
const LIMITS = `At most ${RULES_FOUND}. The user decides about it. Leave it out for anything that only concerns this card.`;
/** Part of a run that takes place anyway, so a suggestion never costs a call of its own. */
export const ruleRequests = {
  message: `${REQUEST} add one line to your final message, above the handoff:\nRule: one short sentence in the user's language | the user's own words it rests on, copied exactly\n${LIMITS}`,
  tool: `${REQUEST} add it to one POST to the question tool, without requestId and question: {"rules":[{"rule":"one short sentence in the user's language","words":"the user's own words it rests on, copied exactly"}]}. ${LIMITS}`,
} as const;

const line = /^[\s>*_-]*rule[\s*_]*:[\s*_]*([^|]+)\|(.+)$/i;
const quotes = /^["'“”„‟«»‹›‘’`]+|["'“”„‟«»‹›‘’`]+$/gu;
const plain = (text: string) => compact(text.replace(/\*\*|__/g, '')).replace(/\|$/, '').trim();
const found = (rule: unknown, words: unknown): FoundRule | undefined => {
  if (typeof rule !== 'string' || typeof words !== 'string') return;
  const read = { rule: plain(rule), words: plain(words).replace(quotes, '').trim() };
  return read.rule && read.words ? read : undefined;
};

/** Takes the lines about rules out of the last message. They are shown on their own, with what they rest on. */
export function readRules(message: string | null | undefined): { found: FoundRule[]; rest: string } {
  const rules: FoundRule[] = [], rest: string[] = [];
  for (const text of (message ?? '').split(/\r\n?|\n/)) {
    const match = line.exec(text), rule = match && found(match[1], match[2]);
    if (!rule) rest.push(text);
    else rules.push(rule);
  }
  return { found: rules.slice(0, RULES_FOUND), rest: rules.length ? rest.join('\n').replace(/\n{3,}/g, '\n\n').trim() : message ?? '' };
}

/** The same from the local tool. There the agent learns what was wrong and can send it again. */
export function toldRules(value: unknown): FoundRule[] {
  if (!Array.isArray(value) || !value.length || value.length > RULES_FOUND) throw new Error(`Send "rules" as a list with one to ${RULES_FOUND} entries.`);
  return value.map(item => {
    const rule = item && typeof item === 'object' ? found((item as FoundRule).rule, (item as FoundRule).words) : undefined;
    if (!rule) throw new Error('Every rule needs a short sentence ("rule") and the words of the user it rests on ("words").');
    return rule;
  });
}

/** Two texts that differ only in case, spaces, kinds of quotes or dashes are the same words. */
const alike = (text: string) => compact(text.normalize('NFKC').replace(/["“”„‟«»‹›]/gu, '"').replace(/['‘’‚`´]/gu, "'").replace(/[‐-―]/gu, '-').replace(/…/gu, '...')).toLocaleLowerCase();
/** The words alone, without signs around them. */
export const bare = (text: string) => alike(text).replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
/** A single "no" stands in many texts and shows nothing. */
const tells = (words: string) => words.length >= (/\p{Script=Han}/u.test(words) ? 3 : 6);

/** The text of the person that holds these words. Nobody has to believe a model here. */
export function provenCorrection<T extends { text: string }>(words: string, corrections: readonly T[]): T | undefined {
  const looked = bare(words);
  return tells(looked) ? corrections.find(({ text }) => alike(text).includes(looked)) : undefined;
}

/** Nothing in it looks like credentials or a private path. */
export const safe = (text: string) => safeReportText(text) === text && !containsKnownCredential(text);

/** Which of these rules rest on words of a person and are not known yet. Whoever dismissed one does not see it again. `earlier` with other words may say the same thing, so it counts on the same card or in the same chat. */
export function newRules<T extends { text: string }>(rules: readonly FoundRule[], corrections: readonly T[], known: readonly { body: string }[], earlier: readonly { body: string; words: string; elsewhere?: boolean }[]): (FoundRule & { proof: T })[] {
  const said = [...earlier], bodies = new Set(known.map(({ body }) => bare(body)));
  return rules.slice(0, RULES_FOUND).flatMap(({ rule, words }) => {
    const proof = provenCorrection(words, corrections), quote = bare(words), body = bare(rule);
    if (!proof || !body || rule.length > RULE_TEXT || !safe(rule) || !safe(words) || bodies.has(body)) return [];
    if (said.some(item => bare(item.body) === body || !item.elsewhere && (bare(item.words).includes(quote) || quote.includes(bare(item.words))))) return [];
    const kept = { rule, words: clip(words, RULE_WORDS), proof };
    said.push({ body: rule, words: kept.words });
    return [kept];
  });
}

/** The newest open ones stay, and enough decided ones to know them again. */
export function trimSuggestions(db: Database.Database, table: 'rule_suggestions' | 'team_rule_suggestions' | 'decision_drafts' | 'team_decision_drafts', column: 'project_id' | 'scope', value: string): void {
  const trim = db.prepare(`DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE ${column} = ? AND (state = 'open') = ? ORDER BY rowid DESC LIMIT -1 OFFSET ?)`);
  trim.run(value, 1, MOST_OPEN);
  trim.run(value, 0, MOST_DECIDED);
}

/** What the person wrote to the agents on this card, about their changes and as the reason for changing it. `own` is the text of one start, which nobody else saves. */
export function cardCorrections({ db }: Pick<StudioStore, 'db'>, cardId: string, own = ''): Correction[] {
  const { title, description } = db.prepare('SELECT title, description FROM cards WHERE id = ?').get(cardId) as { title: string; description: string };
  const task = [title, description].map(compact), texts = (sql: string, source: CorrectionSource) => (db.prepare(sql).pluck().all(cardId) as string[]).map(text => ({ source, text }));
  return [{ source: 'message' as const, text: description.trim() ? own.replaceAll(description.trim(), '\n') : own },
    ...texts("SELECT body FROM card_conversation_turns WHERE card_id = ? AND delivery <> 'uncertain' ORDER BY rowid DESC", 'message'),
    ...texts('SELECT body FROM review_comments WHERE card_id = ? ORDER BY rowid DESC', 'comment'),
    ...texts('SELECT reason FROM task_revisions WHERE card_id = ? ORDER BY rowid DESC', 'change'),
  ].filter(({ text }) => text.trim() && text !== ASKED_IN_CONVERSATION && !task.includes(compact(text)));
}

/** An agent has worked here before, and the person says something about it that this start hands over. */
export function startCorrects({ db }: Pick<StudioStore, 'db'>, cardId: string, { own, parts }: { own: boolean; parts: readonly { id: string }[] }): boolean {
  const worked = db.prepare(`SELECT max(s.started_at) FROM sessions s JOIN session_run_evidence e ON e.session_id = s.id
    WHERE s.card_id = ? AND s.id NOT IN (SELECT session_id FROM queue_review_launches)`).pluck().get(cardId) as string | null;
  const has = (id: string) => parts.some(part => part.id === id);
  return worked !== null && (own || has('change') || has('findings') && !!db.prepare('SELECT 1 FROM review_comments WHERE card_id = ? AND created_at > ? LIMIT 1').get(cardId, worked));
}

interface Row { id: string; project_id: string; card_id: string | null; card_title: string | null; source: CorrectionSource; body: string; words: string; created_at: string }
const suggestionOf = (row: Row): RuleSuggestion => ({ id: row.id, projectId: row.project_id, body: row.body, words: row.words, source: row.source, cardId: row.card_id, cardTitle: row.card_title, createdAt: row.created_at });
const select = `SELECT r.*, c.title AS card_title FROM rule_suggestions r LEFT JOIN cards c ON c.id = r.card_id`;

/** Newest first. */
export function openRuleSuggestions(store: StudioStore, projectId: string): RuleSuggestion[] {
  store.project(projectId);
  return (store.db.prepare(`${select} WHERE r.project_id = ? AND r.state = 'open' ORDER BY r.rowid DESC`).all(projectId) as Row[]).map(suggestionOf);
}

/** Keeps what rests on words of the person and is not known yet. */
export function suggestRules(store: StudioStore, at: { projectId: string; cardId: string | null; sessionId: string | null }, rules: readonly FoundRule[], corrections: readonly Correction[]): RuleSuggestion[] {
  if (!rules.length || !corrections.length) return [];
  return store.db.transaction(() => {
    const earlier = store.db.prepare('SELECT card_id, body, words FROM rule_suggestions WHERE project_id = ?').all(at.projectId) as Pick<Row, 'card_id' | 'body' | 'words'>[];
    const added: string[] = newRules(rules, corrections, listReviewRules(store, at.projectId), earlier.map(({ card_id, ...item }) => ({ ...item, elsewhere: card_id !== at.cardId }))).map(({ rule, words, proof }) => {
      const id = randomUUID();
      store.db.prepare('INSERT INTO rule_suggestions (id, project_id, card_id, session_id, source, body, words, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, at.projectId, at.cardId, at.sessionId, proof.source, rule, words, new Date().toISOString());
      return id;
    });
    trimSuggestions(store.db, 'rule_suggestions', 'project_id', at.projectId);
    return openRuleSuggestions(store, at.projectId).filter(({ id }) => added.includes(id));
  }).immediate();
}

/** Only this makes a rule of it. The rule keeps the words it rests on. */
export function decideRuleSuggestion(store: StudioStore, input: DecideRuleSuggestion): ReviewRule | null {
  if (!input || typeof input.projectId !== 'string' || typeof input.id !== 'string' || typeof input.accept !== 'boolean') throw new Error('Ungültige Projektregel.');
  return store.db.transaction(() => {
    const row = store.db.prepare(`${select} WHERE r.id = ? AND r.project_id = ? AND r.state = 'open'`).get(input.id, input.projectId) as Row | undefined;
    if (!row) throw new Error('Dieser Vorschlag ist nicht mehr offen.');
    const rule = input.accept ? acceptCorrectionRule(store, { projectId: input.projectId, id: row.id, body: input.body ?? row.body, words: row.words, talkOnly: input.talkOnly }) : null;
    store.db.prepare('UPDATE rule_suggestions SET state = ? WHERE id = ?').run(input.accept ? 'accepted' : 'dismissed', row.id);
    return rule;
  }).immediate();
}
