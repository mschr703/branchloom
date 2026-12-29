import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { decisionPost } from '../shared/team-decision';
import { topicDecisionText, topicKey, MAX_OPEN_QUESTIONS, type DecisionQuestion, type DecisionRule } from '../shared/team-decision-topics';
import { DELIVERY_WINDOW, testedDetail, type Delegation, type Deadline, type DetailCommand } from '../shared/topic-delegation';
import { teamManagerCoordination } from './team-manager-coordination';
import { conflictVersion } from './manager-run-decisions';
import { projectPauseRequested } from './project-pause';
import { insertProjectMessage } from './team-project-discussion';
import { sharedTeamTitle } from './sensitive-content';
import { teamMemberHasProjectCapability, type TeamMember } from './team-workspace';
import type { StudioStore } from './store';

export type TopicScope = { credential: string; projectId: string; store?: StudioStore; hosted?: boolean; now?: () => number };
const changed = () => Error('Team decision changed.');
const denied = () => Error('Team member is not permitted for this project action.');
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const now = (scope: TopicScope) => scope.now?.() ?? Date.now();
// A suspended or closed manager cannot answer on its next startup outside the short delivery window.
const late = (at: number, due: number) => at > due + DELIVERY_WINDOW;

export function mayDelegate(db: Database.Database, actor: TeamMember, projectId: string) {
  return actor.role === 'owner' && teamMemberHasProjectCapability(db, actor.id, projectId, 'accept_plan')
    && teamMemberHasProjectCapability(db, actor.id, projectId, 'read_code');
}

export function assignDelegation(db: Database.Database, projectId: string, actor: TeamMember, id: string, policy?: Delegation) {
  // A changed assignment never inherits the previous permission, including on an older client.
  db.prepare('DELETE FROM team_topic_delegations WHERE rule_id=?').run(id);
  if (!policy) return;
  if (!mayDelegate(db, actor, projectId)) throw denied();
  db.prepare(`INSERT INTO team_topic_delegations SELECT ?,id,role_revision,?,? FROM team_members WHERE id=?`)
    .run(id, Number(policy.now), policy.minutes, actor.id);
}

export function delegation(db: Database.Database, id: string, actor: TeamMember): Delegation | undefined {
  const grant = db.prepare(`SELECT immediately,minutes FROM team_topic_delegations grant_ JOIN team_members author
    ON author.id=grant_.owner_id AND author.role_revision=grant_.owner_revision
    JOIN team_decision_rules rule ON rule.id=grant_.rule_id
    WHERE NOT EXISTS (SELECT 1 FROM json_each(rule.members_json) assigned
      LEFT JOIN team_members m ON m.id=json_extract(assigned.value,'$.id')
      WHERE m.revoked_at IS NOT NULL OR m.role_revision IS NOT json_extract(assigned.value,'$.roleRevision'))
    AND grant_.rule_id=? AND author.id=? AND author.revoked_at IS NULL AND author.role='owner'`)
    .get(id, actor.id) as { immediately: number; minutes: number | null } | undefined;
  return grant && { now: !!grant.immediately, minutes: grant.minutes };
}

interface Item extends Omit<Deadline, 'remaining'> { evidence: string; members: string; opened: number }
export const technical = (db: Database.Database, id: string) => db.prepare(`SELECT group_id AS groupId,
  evidence,members,opened,due,state FROM team_technical_decisions WHERE question_id=?`).get(id) as Item | undefined;

export function deadline(db: Database.Database, id: string, at: number): Deadline | undefined {
  const item = technical(db, id);
  if (!item) return;
  const { groupId, due, state } = item;
  // A freshly opened view must never re-arm a timer that expired before it could observe the question.
  const remaining = state === 'pending' && due && at >= item.opened && at < due ? due - at : 0;
  if (state !== 'pending' || remaining) return { groupId, due, remaining, state };
  if (due && at >= due && !late(at, due)) return { groupId, due, remaining, state: 'delivery' };
  // Once the coordinator has observed expiry, winding its clock back must not restore the grant.
  if (!db.readonly) db.prepare("UPDATE team_technical_decisions SET state='expired' WHERE question_id=? AND state='pending' AND due IS ?").run(id, due);
  return { groupId, due, remaining, state: 'expired' };
}

function reviewed(db: Database.Database, scope: TopicScope, id: string, rule: DecisionRule) {
  const { store, credential, hosted, projectId } = scope;
  if (!store || store.db !== db || projectPauseRequested(store, projectId) || !rule.topic || !rule.members.length) throw changed();
  const group = teamManagerCoordination(store, credential, projectId, false, hosted, true, now(scope)).groups
    .find(item => item.groupId === id);
  const proof = group && testedDetail(group);
  if (!group || !proof) throw changed();
  const rows = group.cardIds.map((cardId, i) => {
    const card = store.card(cardId);
    if (card.planningArea && topicKey(card.planningArea) !== topicKey(rule.topic)) throw changed();
    return { id: cardId, title: sharedTeamTitle(card.title), version: conflictVersion(db, projectId, cardId, proof.runs[i]!) };
  });
  const evidence = digest([proof, group.expectedCards, group.check, group.runs, group.combinedTest, group.sharedChecks, rows]);
  return { proof, evidence, cards: rows.map(({ id, title }) => ({ id, title })) };
}

const options: [string, string] = ['Im Entwurf beibehalten', 'Anschluss erneut prüfen'];
const message = (id: string, revision: number) => 'Geprüfter Anschluss im Entwurf · #' + id.slice(0, 8) + ' · V' + revision;

export function openTechnical(db: Database.Database, scope: TopicScope, actor: TeamMember, rules: DecisionRule[],
  request: Extract<DetailCommand, { kind: 'detail' }>) {
  const { projectId } = scope;
  if (!mayDelegate(db, actor, projectId)) throw denied();
  const rule = rules.find(item => item.id === request.rule);
  if (!rule) throw changed();
  const listed = Number(db.prepare('SELECT json_array_length(members_json) FROM team_decision_rules WHERE id=?').pluck().get(rule.id));
  if (rule.members.length !== listed || rule.members.some(id => !teamMemberHasProjectCapability(db, id, projectId, 'read_code')))
    throw denied();
  const grant = delegation(db, rule.id, actor);
  const { timing, detail } = request;
  if (timing === 'now' && !grant?.now || timing === 'later' && !grant?.minutes) throw denied();
  const { proof, evidence } = reviewed(db, scope, detail.groupId, rule);
  if (proof.revision !== detail.revision || proof.commit !== detail.commit || proof.checkedAt !== detail.checkedAt ||
    proof.checkRevision !== detail.checkRevision || proof.runs.some((run, i) => run !== detail.runs[i])) throw changed();
  // A retired question keeps its stand reserved. It can only come back as a new manual question,
  // even when an owner has just approved a fresh assignment with immediate answers enabled.
  const held = db.prepare(`SELECT t.question_id,q.superseded,q.decision FROM team_technical_decisions t
    JOIN team_decision_questions q ON q.id=t.question_id WHERE t.group_id=? AND t.evidence=?`)
    .get(proof.groupId, evidence) as { question_id: string; superseded: number; decision: string | null } | undefined;
  if (held && (timing !== 'ask' || !held.superseded || held.decision)) throw changed();
  const question = message(proof.groupId, proof.revision);
  const key = topicKey(question);
  const previous = db.prepare(`SELECT q.id,q.rule,q.decision,t.evidence FROM team_decision_questions q
    LEFT JOIN team_technical_decisions t ON t.question_id=q.id AND t.group_id=?
    WHERE q.project_id=? AND q.question_key=? AND q.superseded=0`).get(detail.groupId, projectId, key) as
    { id: string; rule: string; decision: string | null; evidence: string | null } | undefined;
  if (previous) {
    if (!previous.evidence || previous.decision || previous.evidence === evidence) throw changed();
    db.prepare('UPDATE team_decision_questions SET superseded=1 WHERE id=?').run(previous.id);
  }
  if (Number(db.prepare(`SELECT count(*) FROM team_decision_questions WHERE project_id=? AND superseded=0
    AND decision IS NULL`).pluck().get(projectId)) >= MAX_OPEN_QUESTIONS) throw changed();
  const id = randomUUID(), at = now(scope), due = timing === 'ask' ? null : at + (timing === 'later' ? grant!.minutes! * 60_000 : 0);
  db.prepare(`INSERT INTO team_decision_questions(project_id,id,topic,rule,question,question_key,options_json)
    VALUES(?,?,?,?,?,?,?)`).run(projectId, id, rule.topic, rule.id, question, key, JSON.stringify(options));
  if (held) db.prepare(`UPDATE team_technical_decisions SET question_id=?,members=?,opened=?,due=NULL,state='ask'
    WHERE question_id=?`).run(id, JSON.stringify(rule.members), at, held.question_id);
  else db.prepare('INSERT INTO team_technical_decisions VALUES (?,?,?,?,?,?,?)')
    .run(id, detail.groupId, evidence, JSON.stringify(rule.members), at, due, due === null ? 'ask' : 'pending');
  return id;
}

/** No background command, checkout or plan change. The manager may record only the exact tested draft. */
export function resolveTechnical(db: Database.Database, scope: TopicScope, actor: TeamMember, rule: DecisionRule,
  question: DecisionQuestion, item: Item, answer?: 0 | 1) {
  const { projectId } = scope, automatic = answer === undefined, at = now(scope);
  if (automatic) {
    if (!mayDelegate(db, actor, projectId)) throw denied();
    if (question.decision || item.state !== 'pending') return;
    const grant = delegation(db, rule.id, actor);
    if (rule.members.some(id => !teamMemberHasProjectCapability(db, id, projectId, 'read_code'))) throw denied();
    if (!item.due || at < item.due || late(at, item.due) || item.members !== JSON.stringify(rule.members)
      || (item.due === item.opened ? !grant?.now : !grant?.minutes || item.due !== item.opened + grant.minutes * 60_000)) throw changed();
  }
  const { proof, cards, evidence } = reviewed(db, scope, item.groupId, rule);
  if (item.evidence !== evidence || question.question !== message(item.groupId, proof.revision)
    || question.options.some((text, i) => text !== options[i])) throw changed();
  const why = (automatic ? 'Manager · ausdrücklich delegiert. ' : '') +
    'Anschluss und gemeinsame Prüfung am Stand ' + proof.commit.slice(0, 12) + ' bestanden. Nur für den Entwurf.';
  const body = decisionPost({ what: topicDecisionText(question, answer ?? 0), why, cards, replaces: [] });
  const winner = insertProjectMessage(db, actor, projectId, randomUUID(), body, null, null, true);
  if (!db.prepare('UPDATE team_decision_questions SET decision=? WHERE id=? AND decision IS NULL AND superseded=0')
    .run(winner.id, question.id).changes) throw changed();
  db.prepare('UPDATE team_technical_decisions SET state=? WHERE question_id=?').run(automatic ? 'managed' : 'answered', question.id);
  return winner;
}
