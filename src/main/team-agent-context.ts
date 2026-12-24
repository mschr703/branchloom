import type Database from 'better-sqlite3';
import { AGENT_CONTEXT_WITHHELD, AGENT_RULES, AGENT_RULES_CHANGED, CARD_PATHS_BUSY, CARD_PATHS_REUSED, checkedAgentContext, checkedPathsChange, checkedRulesInput,
  type AgentContextReceipt, type AgentRule, type AgentRules, type CardPathsReceipt } from '../shared/team-agent-context';
import type { StudioStore } from './store';
import { runCardCommand } from './team-card-command';
import { sensitivePath } from './team-member-content-scan';
import { keepMovedRun } from './team-moved-runs';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { safeNotes } from './team-run-notes';
import { requireTeamProjectCapability } from './team-workspace';

/** Only a hosted team server fills these. On the device of the owner the same facts lie next to the project. */
export function installTeamAgentContext(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_agent_rules (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, rules_json TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_card_paths (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, paths_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_agent_context_receipts (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, receipt_json TEXT NOT NULL
  );`);
}

function savedRules(db: Database.Database, projectId: string): AgentRules {
  const row = db.prepare('SELECT revision, rules_json AS rules FROM team_agent_rules WHERE project_id = ?').get(projectId) as { revision: number; rules: string } | undefined;
  return row ? { revision: row.revision, rules: JSON.parse(row.rules) as AgentRule[] } : { revision: 0, rules: [] };
}

const saveRules = (db: Database.Database, projectId: string, rules: AgentRule[], at: string) => db.prepare(`INSERT INTO team_agent_rules (project_id, revision, rules_json, updated_at) VALUES (?, 1, ?, ?)
  ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1, rules_json = excluded.rules_json, updated_at = excluded.updated_at`).run(projectId, JSON.stringify(rules), at);

export const hostedRules = (db: Database.Database, projectId: string): string[] => savedRules(db, projectId).rules.filter(({ enabled }) => enabled).map(({ body }) => body);

export const hostedPaths = (db: Database.Database, cardId: string): string[] =>
  JSON.parse(db.prepare('SELECT paths_json FROM team_card_paths WHERE card_id = ?').pluck().get(cardId) as string | undefined ?? '[]') as string[];

export function requireContextOwner(db: Database.Database, credential: string, projectId: string): void {
  if (requireTeamProjectCapability(db, credential, projectId, 'read').role !== 'owner') throw Error('Team action is not permitted.');
}

/** The rules of a hosted project. Whoever may start agents there sees what those agents get. */
export function readAgentRules(db: Database.Database, credential: string, projectId: string): AgentRules {
  requireTeamProjectCapability(db, credential, projectId, 'start_agent');
  return savedRules(db, projectId);
}

export function saveAgentRules({ db }: StudioStore, credential: string, projectId: string, input: unknown): AgentRules {
  const { expectedRevision, rules } = checkedRulesInput(input);
  return db.transaction(() => {
    requireContextOwner(db, credential, projectId);
    if (savedRules(db, projectId).revision !== expectedRevision) throw Error(AGENT_RULES_CHANGED);
    if (rules.some(({ body }) => suspiciousTeamPlanText(body))) throw Error(AGENT_CONTEXT_WITHHELD);
    saveRules(db, projectId, rules, new Date().toISOString());
    return savedRules(db, projectId);
  }).immediate();
}

/** Replaces the files and folders a card names. Only a device with the project can tell whether they exist. */
export function setCardPaths(store: StudioStore, credential: string, input: unknown): CardPathsReceipt {
  const { paths, ...change } = checkedPathsChange(input), { db } = store;
  const saved = runCardCommand(store, credential, change, { command: 'set_paths', payload: JSON.stringify({ paths }), reused: CARD_PATHS_REUSED, busy: CARD_PATHS_BUSY }, () => {
    // Nobody replaces a list they may not see.
    requireTeamProjectCapability(db, credential, change.projectId, 'start_agent');
    if (paths.some((path) => sensitivePath(path) || suspiciousTeamPlanText(path))) throw Error(AGENT_CONTEXT_WITHHELD);
    if (paths.length) db.prepare('INSERT INTO team_card_paths (card_id, paths_json) VALUES (?, ?) ON CONFLICT(card_id) DO UPDATE SET paths_json = excluded.paths_json').run(change.cardId, JSON.stringify(paths));
    else db.prepare('DELETE FROM team_card_paths WHERE card_id = ?').run(change.cardId);
  });
  return { cardId: change.cardId, paths, ...saved };
}

/** What the owner's device knew when the project moved. Taken once: a repeated request gets the same receipt and brings nothing back that was removed since. */
export function takeAgentContext(store: StudioStore, credential: string, projectId: string, input: unknown): AgentContextReceipt {
  const { rules, paths, runs } = checkedAgentContext(input);
  const { db } = store;
  return db.transaction(() => {
    requireContextOwner(db, credential, projectId);
    const before = db.prepare('SELECT receipt_json FROM team_agent_context_receipts WHERE project_id = ?').pluck().get(projectId) as string | undefined;
    if (before) return { ...JSON.parse(before) as AgentContextReceipt, repeated: true };
    const at = new Date().toISOString(), receipt: AgentContextReceipt = { rules: 0, paths: 0, runs: 0, skipped: 0, at, repeated: false };
    const card = db.prepare('SELECT title, description FROM cards WHERE id = ? AND project_id = ?');
    // What the team wrote here meanwhile comes first.
    const known = savedRules(db, projectId).rules, left = rules.filter((body) => !suspiciousTeamPlanText(body) && !known.some((rule) => rule.body === body)).slice(0, AGENT_RULES - known.length);
    if (left.length) saveRules(db, projectId, [...known, ...left.map((body) => ({ body, enabled: true }))], at);
    receipt.rules = left.length;
    receipt.skipped += rules.length - left.length;
    for (const { cardId, entries } of paths) {
      const safe = card.get(cardId, projectId) ? entries.filter((entry) => !sensitivePath(entry) && !suspiciousTeamPlanText(entry)) : [];
      const added = safe.length ? db.prepare('INSERT INTO team_card_paths (card_id, paths_json) VALUES (?, ?) ON CONFLICT(card_id) DO NOTHING').run(cardId, JSON.stringify(safe)).changes * safe.length : 0;
      receipt.paths += added;
      receipt.skipped += entries.length - added;
    }
    for (const run of runs) {
      const task = card.get(run.cardId, projectId) as { title: string; description: string } | undefined;
      const files = run.git?.files.filter((file) => !sensitivePath(file)) ?? [];
      const safe = { ...run, notes: safeNotes(run.notes), git: run.git && { ...run.git, files, fileCount: run.git.fileCount - run.git.files.length + files.length } };
      if (task && keepMovedRun(db, safe, task)) receipt.runs += 1; else receipt.skipped += 1;
    }
    db.prepare('INSERT INTO team_agent_context_receipts (project_id, receipt_json) VALUES (?, ?)').run(projectId, JSON.stringify(receipt));
    return receipt;
  }).immediate();
}
