import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { DecideRuleSuggestion, FoundRule, RuleSuggestion } from '../shared/rule-suggestions';
import { AGENT_RULES, checkedAgentRule, type AgentRule, type AgentRules } from '../shared/team-agent-context';
import { newRules, trimSuggestions } from './rule-suggestions';
import type { TeamRemoteClient } from './team-remote-client';

/** Something a person wrote in the team chat. `author` is missing for the owner of this device. */
export interface ChatCorrection { text: string; author?: string }

/** Only the device of the owner knows these drafts. No row of `projects` has to stand behind the project of a team. */
export function installTeamRuleSuggestions(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_rule_suggestions (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL, answer TEXT NOT NULL, author TEXT, body TEXT NOT NULL, words TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','accepted','dismissed')), created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS team_rule_suggestions_scope ON team_rule_suggestions(scope, state)`);
}

interface Row { id: string; answer: string; author: string | null; body: string; words: string; created_at: string }

/** Newest first. */
export function openTeamRules(db: Database.Database, scope: string, projectId: string): RuleSuggestion[] {
  return (db.prepare("SELECT * FROM team_rule_suggestions WHERE scope = ? AND state = 'open' ORDER BY rowid DESC").all(scope) as Row[])
    .map(row => ({ id: row.id, projectId, body: row.body, words: row.words, source: 'manager', cardId: null, cardTitle: null, createdAt: row.created_at, answer: row.answer, ...(row.author !== null && { author: row.author }) }));
}

/** Belongs into the transaction that saves the answer. `known` are all rules of the team, also those switched off. */
export function suggestTeamRules(db: Database.Database, at: { scope: string; answer: string; now: number }, rules: readonly FoundRule[], corrections: readonly ChatCorrection[], known: readonly AgentRule[]): void {
  const earlier = db.prepare('SELECT body, words FROM team_rule_suggestions WHERE scope = ?').all(at.scope) as { body: string; words: string }[];
  const add = db.prepare('INSERT INTO team_rule_suggestions (id, scope, answer, author, body, words, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const { rule, words, proof } of newRules(rules, corrections, known, earlier)) add.run(randomUUID(), at.scope, at.answer, proof.author ?? null, rule, words, new Date(at.now).toISOString());
  trimSuggestions(db, 'team_rule_suggestions', 'scope', at.scope);
}

/** The team server keeps the rules and checks once more that the owner asks. A draft leaves the list only after the server has the rule. */
export async function decideTeamRule(db: Database.Database, remote: Pick<TeamRemoteClient, 'agentRules' | 'setAgentRules'>, scope: string,
  target: { workspaceId: string; projectId: string; expectedMemberId: string }, choice: Omit<DecideRuleSuggestion, 'projectId'> & { body?: string }): Promise<AgentRules | null> {
  if (typeof choice.id !== 'string' || typeof choice.accept !== 'boolean') throw new Error('Ungültige Projektregel.');
  const row = db.prepare("SELECT body FROM team_rule_suggestions WHERE id = ? AND scope = ? AND state = 'open'").get(choice.id, scope) as { body: string } | undefined;
  if (!row) throw new Error('Dieser Vorschlag ist nicht mehr offen.');
  let saved: AgentRules | null = null;
  if (choice.accept) {
    const body = checkedAgentRule(choice.body ?? row.body).trim(), { revision, rules } = await remote.agentRules(target), same = rules.find(rule => rule.body === body);
    if (!same && rules.length >= AGENT_RULES) throw new Error('Maximal 30 Projektregeln. Alte Regeln zuerst entfernen.');
    saved = same?.enabled ? { revision, rules } : await remote.setAgentRules({ ...target, expectedRevision: revision,
      rules: same ? rules.map(rule => rule === same ? { body, enabled: true } : rule) : [{ body, enabled: true }, ...rules] });
  }
  db.prepare('UPDATE team_rule_suggestions SET state = ? WHERE id = ?').run(choice.accept ? 'accepted' : 'dismissed', choice.id);
  return saved;
}
