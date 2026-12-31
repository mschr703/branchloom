import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AddStarterRules, CreateReviewRuleFromComment, ReviewRule, ReviewRuleSource, UpdateReviewRule } from '../shared/review-rules';
import { MAX_STARTER_RULES } from '../shared/starter-pack';
import type { StudioStore } from './store';

const MAX_RULES = 30;
const MAX_BODY = 2_000;
const MAX_PROMPT_RULES = 10;
const MAX_PROMPT_CHARS = 4_000;

type RuleRow = { id: string; project_id: string; body: string; enabled: number; source_kind: ReviewRuleSource; source_id: string; source_label: string; created_at: string; updated_at: string; talk?: number };
type SourceRow = { project_id: string; body: string; source_label: string };
const ruleOf = (row: RuleRow): ReviewRule => ({ id: row.id, projectId: row.project_id, body: row.body, enabled: row.enabled === 1,
  sourceKind: row.source_kind, sourceId: row.source_id, sourceLabel: row.source_label, createdAt: row.created_at, updatedAt: row.updated_at, ...(row.talk && { talkOnly: true }) });

const table = (name: string) => `CREATE TABLE IF NOT EXISTS ${name} (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    body TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    source_kind TEXT NOT NULL CHECK(source_kind IN ('plan','diff','starter','correction')),
    source_id TEXT NOT NULL, source_label TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(source_kind, source_id)
  )`;

export function installReviewRules(db: Database.Database): void {
  const saved = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'review_rules'").pluck().get() as string | undefined;
  // Earlier versions of the table refuse rules of a starter pack or from a correction. SQLite can only change that with a new table.
  if (saved && !(saved.includes("'starter'") && saved.includes("'correction'"))) db.transaction(() => {
    db.exec(`${table('review_rules_next')};
      INSERT INTO review_rules_next (id, project_id, body, enabled, source_kind, source_id, source_label, created_at, updated_at)
        SELECT id, project_id, body, enabled, source_kind, source_id, source_label, created_at, updated_at FROM review_rules ORDER BY rowid;
      DROP TABLE review_rules;
      ALTER TABLE review_rules_next RENAME TO review_rules`);
  }).immediate();
  else db.exec(table('review_rules'));
  db.exec(`CREATE INDEX IF NOT EXISTS idx_review_rules_project ON review_rules(project_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS talk_rules (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, text_hash TEXT NOT NULL, PRIMARY KEY(project_id, text_hash))`);
}

const textHash = (body: string) => createHash('sha256').update(body).digest('hex');
/** Kept by the words and not by the rule. A result that went by them stays free when the rule is edited or removed later. */
export const talkRules = (db: Database.Database, projectId: string) =>
  new Set(db.prepare('SELECT text_hash FROM talk_rules WHERE project_id = ?').pluck().all(projectId) as string[]);
function setTalkOnly(db: Database.Database, projectId: string, body: string, talkOnly: boolean) {
  db.prepare(talkOnly ? 'INSERT OR IGNORE INTO talk_rules VALUES (?, ?)' : 'DELETE FROM talk_rules WHERE project_id = ? AND text_hash = ?').run(projectId, textHash(body));
}
function checkedTalkOnly(value: unknown) {
  if (value !== undefined && typeof value !== 'boolean') throw new Error('Ungültige Projektregel.');
  return value;
}

function sourceFor(store: StudioStore, kind: CreateReviewRuleFromComment['sourceKind'], id: string): SourceRow | undefined {
  if (kind === 'plan') return store.db.prepare(`SELECT p.project_id, c.body,
    'Planzeile ' || c.line || ': ' || substr(c.text, 1, 100) AS source_label
    FROM plan_comments c JOIN reviewed_plans p ON p.id = c.plan_id WHERE c.id = ?`).get(id) as SourceRow | undefined;
  return store.db.prepare(`SELECT c.project_id, r.body,
    'Diff ' || r.file_path || ':' || r.line AS source_label
    FROM review_comments r JOIN cards c ON c.id = r.card_id WHERE r.id = ?`).get(id) as SourceRow | undefined;
}

function checkedBody(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_BODY || value.includes('\0')) throw new Error('Projektregel muss 1 bis 2000 Zeichen enthalten.');
  return value.trim();
}

export function listReviewRules(store: StudioStore, projectId: string): ReviewRule[] {
  store.project(projectId);
  return projectRules(store.db, projectId);
}

export function projectRules(db: Database.Database, projectId: string): ReviewRule[] {
  const talk = talkRules(db, projectId);
  return (db.prepare('SELECT * FROM review_rules WHERE project_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT ?').all(projectId, MAX_RULES + 1) as RuleRow[])
    .map(row => ruleOf({ ...row, talk: Number(talk.has(textHash(row.body))) }));
}

/** `talkOnly` is what the person chose on screen. Without it the rule stays what it is. */
function savedRule(db: Database.Database, id: string, talkOnly?: boolean): ReviewRule {
  const row = db.prepare('SELECT * FROM review_rules WHERE id = ?').get(id) as RuleRow;
  if (talkOnly !== undefined) setTalkOnly(db, row.project_id, row.body, talkOnly);
  return ruleOf({ ...row, talk: Number(talkRules(db, row.project_id).has(textHash(row.body))) });
}

export function createReviewRuleFromComment(store: StudioStore, input: CreateReviewRuleFromComment): ReviewRule {
  if (!input || typeof input.projectId !== 'string' || (input.sourceKind !== 'plan' && input.sourceKind !== 'diff')
    || typeof input.sourceId !== 'string') throw new Error('Ungültige Review-Quelle.');
  const talkOnly = checkedTalkOnly(input.talkOnly);
  return store.db.transaction(() => {
    store.project(input.projectId);
    const source = sourceFor(store, input.sourceKind, input.sourceId);
    if (!source || source.project_id !== input.projectId) throw new Error('Review-Kommentar gehört nicht zu diesem Projekt.');
    const existing = store.db.prepare('SELECT id FROM review_rules WHERE source_kind = ? AND source_id = ?').pluck().get(input.sourceKind, input.sourceId) as string | undefined;
    if (existing) return savedRule(store.db, existing, talkOnly);
    const body = checkedBody(source.body);
    const count = store.db.prepare('SELECT COUNT(*) AS count FROM review_rules WHERE project_id = ?').get(input.projectId) as { count: number };
    if (count.count >= MAX_RULES) throw new Error('Maximal 30 Projektregeln. Alte Regeln zuerst entfernen.');
    const id = randomUUID();
    const at = new Date().toISOString();
    store.db.prepare('INSERT INTO review_rules VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)')
      .run(id, input.projectId, body, input.sourceKind, input.sourceId, source.source_label, at, at);
    return savedRule(store.db, id, talkOnly ?? false);
  })();
}

/** The newest rule stands first and reaches agents first, so the most important one is written last. */
export function addStarterRules(store: StudioStore, input: AddStarterRules): ReviewRule[] {
  if (!input || typeof input.projectId !== 'string' || !Array.isArray(input.rules) || input.rules.length > MAX_STARTER_RULES) throw new Error('Ungültige Projektregel.');
  return store.db.transaction(() => {
    const existing = listReviewRules(store, input.projectId), known = new Set(existing.map(({ body }) => body));
    const rules = [...new Set(input.rules.map(checkedBody))].filter(body => !known.has(body));
    if (existing.length + rules.length > MAX_RULES) throw new Error('Maximal 30 Projektregeln. Alte Regeln zuerst entfernen.');
    const at = new Date().toISOString(), add = store.db.prepare("INSERT INTO review_rules VALUES (?, ?, ?, 1, 'starter', ?, '', ?, ?)");
    for (const body of rules.reverse()) { const id = randomUUID(); add.run(id, input.projectId, body, id, at, at); setTalkOnly(store.db, input.projectId, body, false); }
    return listReviewRules(store, input.projectId);
  })();
}

/** The person accepted a suggestion. A rule that already says the same stays the only one. */
export function acceptCorrectionRule(store: StudioStore, input: { projectId: string; id: string; body: string; words: string; talkOnly?: boolean }): ReviewRule {
  const body = checkedBody(input.body), talkOnly = checkedTalkOnly(input.talkOnly), rules = listReviewRules(store, input.projectId), same = rules.find(rule => rule.body === body);
  if (same) return same.enabled ? savedRule(store.db, same.id, talkOnly) : updateReviewRule(store, { projectId: input.projectId, id: same.id, enabled: true, talkOnly });
  if (rules.length >= MAX_RULES) throw new Error('Maximal 30 Projektregeln. Alte Regeln zuerst entfernen.');
  const id = randomUUID(), at = new Date().toISOString();
  store.db.prepare("INSERT INTO review_rules VALUES (?, ?, ?, 1, 'correction', ?, ?, ?, ?)").run(id, input.projectId, body, input.id, input.words, at, at);
  return savedRule(store.db, id, talkOnly ?? false);
}

export function updateReviewRule(store: StudioStore, input: UpdateReviewRule): ReviewRule {
  if (!input || typeof input.projectId !== 'string' || typeof input.id !== 'string') throw new Error('Ungültige Projektregel.');
  return store.db.transaction(() => {
    const before = store.db.prepare('SELECT * FROM review_rules WHERE id = ? AND project_id = ?').get(input.id, input.projectId) as RuleRow | undefined;
    if (!before) throw new Error('Projektregel nicht gefunden.');
    if (input.body === undefined && input.enabled === undefined && input.talkOnly === undefined) throw new Error('Keine Regeländerung angegeben.');
    if (input.enabled !== undefined && typeof input.enabled !== 'boolean') throw new Error('Ungültiger Regelstatus.');
    const body = input.body === undefined ? before.body : checkedBody(input.body), enabled = input.enabled === undefined ? before.enabled : Number(input.enabled);
    const was = talkRules(store.db, input.projectId).has(textHash(before.body)), talkOnly = checkedTalkOnly(input.talkOnly) ?? was;
    // The newest rule stands first. What a rule is for changes neither its words nor its place.
    if (body !== before.body || enabled !== before.enabled) store.db.prepare('UPDATE review_rules SET body = ?, enabled = ?, updated_at = ? WHERE id = ? AND project_id = ?')
      .run(body, enabled, new Date().toISOString(), input.id, input.projectId);
    // Said in the same step as new words, it holds for the words a finished result went by as well.
    if (talkOnly !== was) setTalkOnly(store.db, input.projectId, before.body, talkOnly);
    return savedRule(store.db, input.id, talkOnly);
  })();
}

export function deleteReviewRule(store: StudioStore, input: { projectId: string; id: string }): void {
  if (!input || typeof input.projectId !== 'string' || typeof input.id !== 'string') throw new Error('Ungültige Projektregel.');
  const result = store.db.prepare('DELETE FROM review_rules WHERE id = ? AND project_id = ?').run(input.id, input.projectId);
  if (!result.changes) throw new Error('Projektregel nicht gefunden.');
}

/** Only explicitly approved, enabled rules enter the read-only planner prompt. */
export function reviewRulePromptContext(store: StudioStore, projectId: string): { text: string; included: number; total: number } {
  const enabled = listReviewRules(store, projectId).filter((rule) => rule.enabled);
  const chosen: Array<{ source: string; rule: string }> = [];
  let text = '';
  for (const rule of enabled) {
    if (chosen.length >= MAX_PROMPT_RULES) break;
    const candidate = [...chosen, { source: `${rule.sourceKind}:${rule.sourceId}`, rule: rule.body }];
    const serialized = JSON.stringify(candidate);
    if (serialized.length > MAX_PROMPT_CHARS) continue;
    chosen.push({ source: `${rule.sourceKind}:${rule.sourceId}`, rule: rule.body }); text = serialized;
  }
  return { text, included: chosen.length, total: enabled.length };
}
