import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { position, sharedResponsibility, type TeamConflict } from '../shared/team-conflict';
import { ruleForTopic, topicKey, type DecisionRule } from '../shared/team-decision-topics';
import type { TeamCoordinationGroup, TeamCoordinationMessage } from '../shared/team-coordination';
import { conflictBasis } from './manager-run-decisions';
import { matchesJoin, validManagerCheck, validManagerProof } from './team-manager-check';
import { currentRunBase } from './team-review-base';
import { hostCommit } from './team-agent-base';
import { runSourceLost } from './run-source-access';
import { checkedCoordinationText, planHash } from './team-coordination';
import { teamMemberHasProjectCapability } from './team-workspace';
import { sharedTeamTitle } from './sensitive-content';

const changed = () => Error('Team decision changed.');

/** Reject hidden, superseded or read-only sources before either side can bind a proposal. */
function usableExchange(db: Database.Database, groupId: string, revision: number, message: Pick<TeamCoordinationMessage, 'runId' | 'cardId'>, current: boolean, verifyHead = false) {
  const row = db.prepare(`SELECT b.origin,g.project_id,r.actor_id,r.base_commit,r.base_revision,
      base.base_commit AS published,base.revision AS published_revision,project.path,
      (SELECT recent.run_id FROM team_manager_runs recent WHERE recent.group_id=b.group_id
        AND recent.revision=b.revision AND recent.card_id=b.card_id ORDER BY recent.rowid DESC LIMIT 1) AS active
    FROM team_manager_runs b JOIN team_coordination_groups g ON g.id=b.group_id AND g.revision=b.revision
    LEFT JOIN team_member_runs r ON r.id=b.run_id AND r.project_id=g.project_id AND r.card_id=b.card_id
    JOIN projects project ON project.id=g.project_id
    LEFT JOIN team_project_agent_bases base ON base.project_id=g.project_id
    LEFT JOIN team_members author ON author.id=r.actor_id AND author.workspace_id=g.workspace_id
    LEFT JOIN team_member_start_scopes scope ON scope.run_id=r.id AND scope.group_id=g.id AND scope.group_revision=g.revision
    LEFT JOIN sessions s ON s.id=b.run_id AND s.project_id=g.project_id AND s.card_id=b.card_id
    WHERE b.group_id=? AND b.revision=? AND b.run_id=? AND b.card_id=?
      AND ((b.origin='local' AND s.id IS NOT NULL) OR (b.origin='member' AND r.id IS NOT NULL AND author.role_revision=scope.role_revision))`)
    .get(groupId, revision, message.runId, message.cardId) as
    { origin: string; project_id: string; actor_id: string; active: string; path: string; base_commit: string;
      base_revision: number; published: string | null; published_revision: number | null } | undefined;
  if (!row || (current && row.active !== message.runId) || runSourceLost(db, message.runId, row.origin === 'member')) return false;
  if (row.origin === 'local') return true;
  if (!teamMemberHasProjectCapability(db, row.actor_id, row.project_id, 'start_agent')) return false;
  if (!current) return true;
  if (row.base_revision === 0) return !verifyHead || hostCommit(row.path) === row.base_commit;
  return row.base_revision > 0 && currentRunBase(db, row.project_id, { commit: row.published, revision: row.published_revision ?? 0 },
    { id: message.runId, base_commit: row.base_commit, base_revision: row.base_revision, group_id: groupId, group_revision: revision });
}

/** Only an unresolved exchange depends on the original runs remaining current.
 * After a withdrawal even an earlier excerpt must not be handed to the next agent. */
export function hideLostExchange(db: Database.Database, id: string, revision: number, messages: TeamCoordinationMessage[]) {
  const first = messages.find(item => item.kind === 'question' && position(item.text)?.first);
  if (!first) return false;
  const second = messages.find(item => item.replyTo === first.id);
  const open = !second || (second.text !== 'ACCEPT' && conflictBlocks(db, first.cardId));
  if (usableExchange(db, id, revision, first, open) && (!second || usableExchange(db, id, revision, second, open))) return false;
  first.text = '[Inhalt ausgeblendet]';
  if (second) second.text = first.text;
  return open;
}

/** An ordinary factual question stays on the existing channel. A proposed change gets one exchange.
 * The caller already checked both the active run and the mutation ID. */
export function pairExchange(db: Database.Database, group: TeamCoordinationGroup, message: TeamCoordinationMessage) {
  const opening = group.messages.find(item => item.kind === 'question' && position(item.text)?.first);
  const proposed = position(message.text);
  const reserved = /^(CHOICE|COUNTER)\b/.test(message.text);
  if (!opening && !reserved) return;
  if (group.cards.length !== 2 || reserved && !proposed) throw changed();
  if ((reserved || message.replyTo === opening?.id && message.kind === 'answer') &&
      !usableExchange(db, group.id, group.revision, message, true, true)) throw changed();
  if (message.kind === 'question' && proposed?.first && !opening) return;
  if (message.kind === 'note' && !reserved) return;
  if (!opening || message.kind !== 'answer' || !usableExchange(db, group.id, group.revision, opening, true, true)) throw changed();
  if (message.replyTo !== opening.id) {
    if (reserved) throw changed();
    return;
  }
  if (message.text === 'ACCEPT' && position(opening.text)?.scope === 'keep') return;
  if (!proposed || proposed.first || topicKey(proposed.proposal) === topicKey(position(opening.text)!.proposal)) throw changed();
  db.prepare('INSERT INTO team_conflicts(group_id,revision,first_id,second_id) VALUES (?,?,?,?)')
    .run(group.id, group.revision, opening.id, message.id);
}

/** A decision to change the plan still needs a new, explicitly approved agreement. */
export function conflictBlocks(db: Database.Database, cardId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM team_coordination_cards link JOIN team_conflicts f ON f.group_id=link.group_id
    LEFT JOIN team_decision_questions q ON q.id=f.question_id
    WHERE link.card_id=? AND (q.decision IS NULL OR q.superseded=1 OR f.revise=1)`).get(cardId);
}

interface Link {
  group_id: string; revision: number; question_id: string | null; stamp: string | null; other_topic: string | null;
  other_rule: string | null; topic: string | null; rule: string | null; decision: string | null; revise: number;
}
interface Side {
  text: string; id: string; title: string; area: string | null; member: number; run: string; author: string | null;
  plan_hash: string; description: string; planning_area: string | null; next_step: string | null;
  base: string | null; code: number | null;
  revision: number; active: string | null; proof: string | null; state: string | null; head: string | null;
}

function measurements(db: Database.Database, link: Link & { check_json: string | null }, rows: Side[]): TeamConflict['measurements'] {
  const check: unknown = link.check_json && JSON.parse(link.check_json);
  if (!validManagerCheck(check, rows.map(row => row.id)) || check.kind !== 'join-point' ||
      !rows[0]?.base || rows[0].base !== rows[1]?.base) return 'missing';
  let match = true;
  for (const side of rows) {
    // Reopening the question binds a fresh stamp but cannot update an old measurement.
    const revision = db.prepare(side.member
      ? 'SELECT card_revision FROM team_member_runs WHERE id=? AND card_id=?'
      : 'SELECT content_revision FROM session_card_revisions WHERE session_id=? AND card_id=?').pluck().get(side.run, side.id);
    if (revision !== side.revision) return 'missing';
    const proof: unknown = side.proof && JSON.parse(side.proof);
    if (!validManagerProof(proof) || proof.issue || proof.role !== (side.id === check.mappingCardId ? 'mapping' : 'records') ||
        !['exited', 'succeeded'].includes(side.state ?? '') || side.code !== 0 || side.active !== side.run) return 'missing';
    if (!matchesJoin({ check, groupId: link.group_id, revision: link.revision }, proof)) match = false;
  }
  return match ? 'match' : 'differ';
}

/** Never carry across projects, old agreements, superseded runs or withdrawn reports.
 * The stamp binds the exact restrictions and available evidence without publishing file names. */
export function readConflict(db: Database.Database, projectId: string, groupId: string, rules: DecisionRule[]) {
  const link = db.prepare(`SELECT f.*,q.topic,q.rule,q.decision,g.agreement,k.check_json
    FROM team_conflicts f JOIN team_coordination_groups g ON g.id=f.group_id AND g.revision=f.revision
    LEFT JOIN team_manager_checks k ON k.group_id=g.id AND k.revision=g.revision
    LEFT JOIN team_decision_questions q ON q.id=f.question_id AND q.project_id=g.project_id AND q.superseded=0
    WHERE g.project_id=? AND g.id=?`).get(projectId, groupId) as (Link & { agreement: string; check_json: string | null }) | undefined;
  if (!link) return null;
  const rows = db.prepare(`SELECT m.id AS message,m.text,c.id,c.title,c.planning_area AS area,c.content_revision AS revision,
      c.description,c.planning_area,c.next_step,link.plan_hash,
      m.origin='member' AS member,m.run_id AS run,r.actor_id AS author,coalesce(r.state,s.state) AS state,
      b.proof_json AS proof,coalesce(s.exit_code,r.exit_code) AS code,coalesce(e.git_head,r.base_commit) AS base,
      r.base_revision AS start_base,base.revision AS current_base,base.base_commit AS published,author.role_revision AS actor_revision,
      git.git_head AS head,b.path_hashes AS files,c.planned_due_date AS due,
      (SELECT digest FROM team_joint_contributions WHERE run_id=m.run_id) AS contribution,
      (SELECT recent.run_id FROM team_manager_runs recent WHERE recent.group_id=f.group_id AND recent.revision=f.revision
        AND recent.card_id=c.id ORDER BY recent.rowid DESC LIMIT 1) AS active
    FROM team_conflicts f JOIN team_coordination_messages m ON m.group_id=f.group_id AND m.revision=f.revision AND m.id IN (f.first_id,f.second_id)
    JOIN team_coordination_cards link ON link.group_id=f.group_id AND link.card_id=m.card_id
    JOIN cards c ON c.id=m.card_id AND c.archived_at IS NULL AND c.project_id=?
    LEFT JOIN team_manager_runs b ON b.run_id=m.run_id AND b.card_id=c.id AND b.group_id=f.group_id AND b.revision=f.revision
    LEFT JOIN team_member_runs r ON m.origin='member' AND r.id=m.run_id AND r.card_id=c.id
    LEFT JOIN team_project_agent_bases base ON base.project_id=c.project_id
    LEFT JOIN team_members author ON author.id=r.actor_id
    LEFT JOIN sessions s ON m.origin='local' AND s.id=m.run_id AND s.card_id=c.id
    LEFT JOIN session_run_git_result git ON git.session_id=s.id
    LEFT JOIN session_run_evidence e ON e.session_id=s.id
    WHERE f.group_id=? ORDER BY m.id=f.first_id DESC`).all(projectId, groupId) as Side[];
  const [a,b] = rows;
  if (!a || !b || a.id === b.id || !position(a.text)?.first || position(b.text)?.first !== false ||
      rows.some(side => !side.state || planHash(side) !== side.plan_hash ||
        !usableExchange(db, groupId, link.revision, { runId: side.run, cardId: side.id }, !link.decision, true))) return null;
  const basis = rows.map(side => conflictBasis(db, projectId, side.id, side.run, !!side.member));
  const stamp = createHash('sha256').update(JSON.stringify([groupId, link.revision, link.agreement, link.check_json, rows,
    basis.map(item => item.version)])).digest('hex');
  const fixed = (side: Side) => rules.find(rule => rule.topic && side.area && topicKey(rule.topic) === topicKey(side.area))?.topic;
  const topics: TeamConflict['topics'] = [fixed(a) || link.topic || '', fixed(b) || link.other_topic || ''];
  const current = ruleForTopic(rules, topics[0]), other = ruleForTopic(rules, topics[1]);
  const valid = link.stamp === stamp && current?.id === link.rule && other?.id === link.other_rule &&
    topicKey(topics[0]) === topicKey(link.topic ?? '') && topicKey(topics[1]) === topicKey(link.other_topic ?? '') &&
    sharedResponsibility(current, other);
  const conflict: TeamConflict = { stamp, state: link.decision ? link.revise ? 'revise' : 'decided'
      : !link.question_id ? 'compare' : valid ? 'open' : 'review',
    first: checkedCoordinationText(a.text, 480), second: checkedCoordinationText(b.text, 480),
    measurements: basis.every(item => item.confirmed) ? measurements(db, link, rows) : 'missing',
    questionId: link.question_id, cards: [a.id,b.id], topics };
  return { conflict, link, cards: rows.map(row => ({ id: row.id, title: sharedTeamTitle(row.title) })) };
}

export function pairedGroup(db: Database.Database, questionId: string): string | undefined {
  return db.prepare('SELECT group_id FROM team_conflicts WHERE question_id=?').pluck().get(questionId) as string | undefined;
}
