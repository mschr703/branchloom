import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { decisionPost, readDecisionPost } from '../shared/team-decision';
import { MAX_OPEN_QUESTIONS, MAX_RULES, ruleForTopic, topicDecisionText, topicKey, validTopicChange,
  type DecisionQuestion, type DecisionRule, type DecisionTopics } from '../shared/team-decision-topics';
import type { TeamProjectMessage } from '../shared/team-project-discussion';
import { unsafe } from './memory-passage';
import { safe } from './rule-suggestions';
import { insertProjectMessage, projectMessage, type MessageRow } from './team-project-discussion';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

type Scope = { credential: string; projectId: string };
type Assignment = { id: string; roleRevision: number };
const changed = () => Error('Team decision changed.');
const denied = () => Error('Team member is not permitted for this project action.');

// A role change, including a change back to the original role, requires explicit reassignment.
// A remaining eligible person can still answer without waiting for the other person.
function eligible(db: Database.Database, projectId: string, member: Assignment): boolean {
  return !!db.prepare("SELECT 1 FROM team_members WHERE id = ? AND role_revision = ? AND role <> 'viewer'")
    .get(member.id, member.roleRevision) && teamMemberHasProjectCapability(db, member.id, projectId, 'edit_draft');
}

function rulesFor(db: Database.Database, projectId: string): DecisionRule[] {
  const rules = db.prepare('SELECT id, topic, members_json FROM team_decision_rules WHERE project_id = ? ORDER BY topic_key')
    .all(projectId) as { id: string; topic: string; members_json: string }[];
  return rules.map(({ id, topic, members_json }) => ({ id, topic, members: (JSON.parse(members_json) as Assignment[])
    .filter(member => eligible(db, projectId, member)).map(member => member.id) }));
}

const current = `SELECT id, topic, rule, question, options_json AS options, decision, replaces FROM team_decision_questions
  WHERE project_id = ? AND superseded = 0`;
type Row = Omit<DecisionQuestion, 'options'> & { options: string };
const decode = (row: Row): DecisionQuestion => ({ ...row, options: JSON.parse(row.options) as [string, string] });
function currentQuestion(db: Database.Database, projectId: string, id: string) {
  const row = db.prepare(current + ' AND id = ?').get(projectId, id) as Row | undefined;
  if (!row) throw changed();
  return decode(row);
}

/** Questions point to the same chat messages used by the manager and the card agents. */
export function decisionTopics(db: Database.Database, { credential, projectId }: Scope, decisions: TeamProjectMessage[]): DecisionTopics {
  requireTeamProjectCapability(db, credential, projectId, 'read');
  // Only open questions have a separate limit. Every visible decision can be reopened.
  const ids = decisions.map(item => item.id);
  const bound = new Set(db.prepare(`SELECT decision FROM team_decision_questions WHERE project_id = ? AND
    decision IN (${ids.map(() => '?')})`).pluck().all(projectId, ...ids));
  const rows = db.prepare(current + ` AND (decision IS NULL OR decision IN (${ids.map(() => '?')}))
    ORDER BY decision IS NOT NULL, rowid DESC`).all(projectId, ...ids) as Row[];
  return { rules: rulesFor(db, projectId), questions: rows.map(decode), bound: ids.filter(id => bound.has(id)) };
}

function checkText(fields: string[]) {
  if (unsafe(fields) || !fields.every(safe)) throw Error('Invalid team project message.');
}

/** No plan, member grant or agent command is part of an answer. One immutable question ID
 * binds the options and the exact assignment. A revision needs the ID of the decision seen. */
export function changeDecisionTopic(db: Database.Database, { credential, projectId }: Scope, change: unknown) {
  if (!validTopicChange(change)) throw Error('Invalid team project message.');
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'edit_draft');
    if (change.kind !== 'answer' && actor.role !== 'owner' && actor.role !== 'admin') throw denied();
    const rules = rulesFor(db, projectId);
    if (change.kind === 'assign') {
      if (change.topic) checkText([change.topic]);
      const key = topicKey(change.topic), prior = rules.find(rule => topicKey(rule.topic) === key);
      if ((prior?.id ?? null) !== change.previous || !prior && rules.length >= MAX_RULES) throw changed();
      if (!change.members.every(member => eligible(db, projectId, member))) throw denied();
      const id = randomUUID();
      db.prepare(`INSERT INTO team_decision_rules (project_id, topic_key, topic, id, members_json) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(project_id, topic_key) DO UPDATE SET id = excluded.id, members_json = excluded.members_json`)
        .run(projectId, key, prior?.topic ?? change.topic, id, JSON.stringify(change.members));
      return { projectId, id };
    }
    if (change.kind === 'ask') {
      checkText([change.topic, change.question, ...change.options]);
      const rule = ruleForTopic(rules, change.topic), key = topicKey(change.question);
      if (!rule?.members.length || rule.id !== change.rule) throw changed();
      const prior = change.previous ? currentQuestion(db, projectId, change.previous.id) : undefined;
      if (prior && (prior.decision !== change.previous?.decision || topicKey(prior.topic) !== topicKey(change.topic))) throw changed();
      if ((!prior || prior.decision) && (db.prepare(`SELECT count(*) FROM team_decision_questions
        WHERE project_id = ? AND superseded = 0 AND decision IS NULL`).pluck().get(projectId) as number) >= MAX_OPEN_QUESTIONS) throw changed();
      if (db.prepare(`SELECT 1 FROM team_decision_questions WHERE project_id = ? AND question_key = ? AND superseded = 0 AND id <> ?`)
        .get(projectId, key, prior?.id ?? '')) throw changed();
      if (prior) db.prepare('UPDATE team_decision_questions SET superseded = 1 WHERE project_id = ? AND id = ?').run(projectId, prior.id);
      const id = randomUUID();
      db.prepare(`INSERT INTO team_decision_questions (project_id, id, topic, rule, question, question_key, options_json, replaces)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(projectId, id, change.topic, rule.id, change.question, key,
        JSON.stringify(change.options), prior?.decision ?? prior?.replaces ?? null);
      return { projectId, id };
    }
    const question = currentQuestion(db, projectId, change.id);
    const rule = ruleForTopic(rules, question.topic);
    if (rule?.id !== question.rule) throw changed();
    if (!rule.members.includes(actor.id)) throw denied();
    const message = (id: string) => projectMessage(db.prepare('SELECT * FROM team_project_messages WHERE project_id = ? AND id = ?')
      .get(projectId, id) as MessageRow, false);
    if (question.decision) return { projectId, id: question.id, winner: message(question.decision) };
    const replaces = [];
    if (question.replaces) {
      const old = readDecisionPost(message(question.replaces).body);
      if (old?.kind !== 'decided') throw changed();
      replaces.push({ id: question.replaces, what: old.what });
    }
    const what = topicDecisionText(question, change.option);
    const body = decisionPost({ what, why: '', cards: [], replaces });
    const winner = insertProjectMessage(db, actor, projectId, randomUUID(), body, null, null, true);
    if (!db.prepare('UPDATE team_decision_questions SET decision = ? WHERE project_id = ? AND id = ? AND decision IS NULL AND superseded = 0')
      .run(winner.id, projectId, question.id).changes) throw changed();
    return { projectId, id: question.id, winner };
  }).immediate();
}
