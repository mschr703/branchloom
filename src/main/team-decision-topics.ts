import { assignDelegation, deadline, delegation, mayDelegate, openTechnical, resolveTechnical, technical, type TopicScope } from './topic-delegation';
import { position, sharedResponsibility } from '../shared/team-conflict';
import { pairedGroup, readConflict } from './team-conflict';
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

type Scope = TopicScope;
type Assignment = { id: string; roleRevision: number };
const changed = () => Error('Team decision changed.');
const denied = () => Error('Team member is not permitted for this project action.');

// A role change, including a change back to the original role, requires explicit reassignment.
// A remaining eligible person can still answer without waiting for the other person.
function eligible(db: Database.Database, projectId: string, member: Assignment): boolean {
  return !!db.prepare("SELECT 1 FROM team_members WHERE id = ? AND role_revision = ? AND role <> 'viewer'")
    .get(member.id, member.roleRevision) && teamMemberHasProjectCapability(db, member.id, projectId, 'edit_draft');
}

export function rulesFor(db: Database.Database, projectId: string): DecisionRule[] {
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
export function decisionTopics(db: Database.Database, { credential, projectId }: Scope, decisions: TeamProjectMessage[], includePairs = false, details = false, at = Date.now()): DecisionTopics {
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
  // Only open questions have a separate limit. Every visible decision can be reopened.
  const ids = decisions.map(item => item.id);
  const bound = new Set(db.prepare(`SELECT decision FROM team_decision_questions WHERE project_id = ? AND
    decision IN (${ids.map(() => '?')})`).pluck().all(projectId, ...ids));
  const rows = db.prepare(current + ` AND (decision IS NULL OR decision IN (${ids.map(() => '?')}))
    ORDER BY decision IS NOT NULL, rowid DESC`).all(projectId, ...ids) as Row[];
  const rules = rulesFor(db, projectId), questions = rows.map(decode);
  if (includePairs) {
    const linked = db.prepare(`SELECT f.question_id, f.group_id FROM team_conflicts f
      JOIN team_coordination_groups g ON g.id=f.group_id WHERE g.project_id=? AND f.question_id IS NOT NULL`)
      .all(projectId) as { question_id: string; group_id: string }[];
    const groups = new Map(linked.map(row => [row.question_id, row.group_id]));
    for (const question of questions) {
      const group = groups.get(question.id);
      if (!group) continue;
      if (question.decision) { question.pair = 'decided'; continue; }
      const current = readConflict(db, projectId, group, rules)?.conflict;
      question.pair = current?.state === 'open' ? {
        impacts: [position(current.first)!.impact, position(current.second)!.impact],
        // This projection lacks the joint test outcome. Older clients display any preference as a recommendation.
        preferred: null,
      } : 'review';
    }
  }
  const canDelegate = details && mayDelegate(db, actor, projectId);
  if (canDelegate) for (const rule of rules) {
    const policy = delegation(db, rule.id, actor);
    if (policy) rule.delegation = policy;
  }
  if (details) for (const item of questions) {
    const status = deadline(db, item.id, at);
    if (status) item.deadline = status;
  }
  return { rules, questions, ...(canDelegate && { canDelegate: true as const }), bound: ids.filter(id => bound.has(id)) };
}

function checkText(fields: string[]) {
  if (unsafe(fields) || !fields.every(safe)) throw Error('Invalid team project message.');
}

/** No plan, member grant or agent command is part of an answer. One immutable question ID
 * binds the options and the exact assignment. A revision needs the ID of the decision seen. */
export function changeDecisionTopic(db: Database.Database, scope: Scope, change: unknown) {
  const { credential, projectId } = scope;
  if (!validTopicChange(change)) throw Error('Invalid team project message.');
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'edit_draft');
    if (change.kind !== 'answer' && change.kind !== 'wait' && actor.role !== 'owner' && actor.role !== 'admin') throw denied();
    const rules = rulesFor(db, projectId);
    if (change.kind === 'detail') {
      const id = openTechnical(db, scope, actor, rules, change);
      if (change.timing === 'now') {
        const rule = rules.find(r => r.id === change.rule)!;
        resolveTechnical(db, scope, actor, rule, currentQuestion(db, projectId, id), technical(db, id)!);
      }
      return { projectId, id };
    }
    if (change.kind === 'assign') {
      if (change.topic) checkText([change.topic]);
      const key = topicKey(change.topic), prior = rules.find(rule => topicKey(rule.topic) === key);
      if ((prior?.id ?? null) !== change.previous || !prior && rules.length >= MAX_RULES) throw changed();
      if (!change.members.every(member => eligible(db, projectId, member))) throw denied();
      const id = randomUUID();
      db.prepare(`INSERT INTO team_decision_rules (project_id, topic_key, topic, id, members_json) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(project_id, topic_key) DO UPDATE SET id = excluded.id, members_json = excluded.members_json`)
        .run(projectId, key, prior?.topic ?? change.topic, id, JSON.stringify(change.members));
      assignDelegation(db, projectId, actor, id, change.delegation);
      return { projectId, id };
    }
    if (change.kind === 'ask') {
      checkText([change.topic, change.question, ...change.options]);
      const rule = ruleForTopic(rules, change.topic), key = topicKey(change.question);
      if (!rule?.members.length || rule.id !== change.rule) throw changed();
      const prior = change.previous ? currentQuestion(db, projectId, change.previous.id) : undefined;
      const pair = change.conflict;
      if (prior && (technical(db, prior.id) || pairedGroup(db, prior.id) !== pair?.groupId)) throw changed();
      if (pair) {
        requireTeamProjectCapability(db, credential, projectId, 'accept_plan');
        requireTeamProjectCapability(db, credential, projectId, 'read_code');
        checkText([pair.otherTopic]);
        const second = ruleForTopic(rules, pair.otherTopic);
        const live = readConflict(db, projectId, pair.groupId, rules)?.conflict;
        if (!live || !['compare', 'review'].includes(live.state) || (prior?.id ?? null) !== live.questionId ||
          live.stamp !== pair.stamp || !sharedResponsibility(rule, second) || second?.id !== pair.otherRule ||
          (live.topics[0] && topicKey(live.topics[0]) !== topicKey(change.topic)) ||
          (live.topics[1] && topicKey(live.topics[1]) !== topicKey(pair.otherTopic)) ||
          position(live.first)?.proposal !== change.options[0] || position(live.second)?.proposal !== change.options[1]) throw changed();
        for (const side of [live.first, live.second]) {
          const { constraint, impact } = position(side)!;
          checkText([constraint, impact, constraint + ' · ' + impact]);
        }
      }
      if (prior && (prior.decision !== change.previous?.decision || (!pair && topicKey(prior.topic) !== topicKey(change.topic)))) throw changed();
      if ((!prior || prior.decision) && (db.prepare(`SELECT count(*) FROM team_decision_questions
        WHERE project_id = ? AND superseded = 0 AND decision IS NULL`).pluck().get(projectId) as number) >= MAX_OPEN_QUESTIONS) throw changed();
      if (db.prepare(`SELECT 1 FROM team_decision_questions WHERE project_id = ? AND question_key = ? AND superseded = 0 AND id <> ?`)
        .get(projectId, key, prior?.id ?? '')) throw changed();
      if (prior) db.prepare('UPDATE team_decision_questions SET superseded = 1 WHERE project_id = ? AND id = ?').run(projectId, prior.id);
      const id = randomUUID();
      db.prepare(`INSERT INTO team_decision_questions (project_id, id, topic, rule, question, question_key, options_json, replaces)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(projectId, id, change.topic, rule.id, change.question, key,
        JSON.stringify(change.options), prior?.decision ?? prior?.replaces ?? null);
      if (pair && !db.prepare(`UPDATE team_conflicts SET question_id=?,stamp=?,other_topic=?,other_rule=?
          WHERE group_id=? AND question_id IS ?`).run(id, pair.stamp, pair.otherTopic, pair.otherRule, pair.groupId, prior?.id ?? null).changes)
        throw changed();
      return { projectId, id };
    }
    const question = currentQuestion(db, projectId, change.id);
    if (change.kind === 'retire') {
      if (!mayDelegate(db, actor, projectId) || !technical(db, question.id) || question.decision) throw denied();
      db.prepare('UPDATE team_decision_questions SET superseded=1 WHERE project_id=? AND id=?').run(projectId, question.id);
      return { projectId, id: question.id };
    }
    const rule = ruleForTopic(rules, question.topic);
    if (rule?.id !== question.rule) throw changed();
    const detail = technical(db, question.id);
    if (change.kind === 'wait') {
      if (!detail || (!rule.members.includes(actor.id) && !mayDelegate(db, actor, projectId))) throw denied();
      if (!question.decision) db.prepare("UPDATE team_technical_decisions SET state=? WHERE question_id=? AND state='pending'")
        .run(change.reason, question.id);
      return { projectId, id: question.id };
    }
    if (change.kind === 'settle') {
      if (!detail) throw changed();
      resolveTechnical(db, scope, actor, rule, question, detail);
      return { projectId, id: question.id };
    }
    if (!rule.members.includes(actor.id)) throw denied();
    const message = (id: string) => projectMessage(db.prepare('SELECT * FROM team_project_messages WHERE project_id = ? AND id = ?')
      .get(projectId, id) as MessageRow, false);
    if (question.decision) return { projectId, id: question.id, winner: message(question.decision) };
    if (detail) return { projectId, id: question.id, winner: resolveTechnical(db, scope, actor, rule, question, detail, change.option)! };
    const replaces = [];
    if (question.replaces) {
      const old = readDecisionPost(message(question.replaces).body);
      if (old?.kind !== 'decided') throw changed();
      replaces.push({ id: question.replaces, what: old.what });
    }
    const what = topicDecisionText(question, change.option);
    const groupId = pairedGroup(db, question.id);
    const pair = groupId ? readConflict(db, projectId, groupId, rules) : null;
    if (groupId && (!pair || pair.conflict.state !== 'open')) throw changed();
    let why = '';
    if (pair) {
      const proposed = position(change.option ? pair.conflict.second : pair.conflict.first)!;
      if (question.options[change.option] !== proposed.proposal) throw changed();
      why = [proposed.constraint, proposed.impact].join(' · ');
      checkText([why]);
      // Choosing a direction records a decision. A new plan still needs a lead to approve a new agreement.
      if (proposed.scope !== 'keep') db.prepare('UPDATE team_conflicts SET revise=1 WHERE question_id=?').run(question.id);
    }
    const body = decisionPost({ what, why, cards: pair?.cards ?? [], replaces });
    const winner = insertProjectMessage(db, actor, projectId, randomUUID(), body, null, null, true);
    if (!db.prepare('UPDATE team_decision_questions SET decision = ? WHERE project_id = ? AND id = ? AND decision IS NULL AND superseded = 0')
      .run(winner.id, projectId, question.id).changes) throw changed();
    return { projectId, id: question.id, winner };
  }).immediate();
}
