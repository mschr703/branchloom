import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { TEAM_RUN_READY, type TeamRunDependency, type TeamRunGate } from '../shared/team-run-gate';
import type { TeamCardRelease, TeamCardReleaseResult } from '../shared/team-card-releases';
import { TEAM_RELEASE_CHANGED, TEAM_RELEASE_DENIED } from '../shared/team-card-releases';
import { TeamAdoptions } from './team-adoption-chain';
import { inputOrigin, workflowInput } from './team-input-workflow';
import { requireMemberResultReviews, signedCurrentQA } from './board-reviews';
import { resolveTeamAgentBase } from './team-agent-base';
import { teamMemberHasProjectCapability } from './team-workspace';
import type { StudioStore } from './store';

/** Only the new QA and the owner's decision travel forward. The original delivery,
 * its authorisation and every run that used it stay untouched. */
export function installInputReviews(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_input_qa (
    review_id TEXT PRIMARY KEY, proof TEXT NOT NULL, project_id TEXT NOT NULL, card_id TEXT NOT NULL,
    run_id TEXT NOT NULL, author TEXT NOT NULL, reviewer TEXT NOT NULL, commit_id TEXT NOT NULL, revision INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS team_input_renewals (
    id TEXT NOT NULL UNIQUE, review_id TEXT NOT NULL REFERENCES team_input_qa(review_id) ON DELETE CASCADE,
    owner TEXT NOT NULL, parent TEXT NOT NULL, child TEXT NOT NULL, token TEXT NOT NULL, confirmed_at TEXT NOT NULL,
    generation TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (child,parent));
  CREATE TABLE IF NOT EXISTS team_renewed_inputs (
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE, card_id TEXT NOT NULL,
    receipt TEXT NOT NULL, PRIMARY KEY(run_id,card_id));`);
}

/** Installed only for services supporting corrections. A new signature is needed
 * after any removal, even when the member gets exactly the same access back. */
export function installInputReviewEvents(db: Database.Database): void {
  installInputReviews(db);
  const expire = (where: string) => `
    UPDATE board_reviews SET content_token=hex(randomblob(16)) WHERE id IN
      (SELECT review_id FROM team_input_qa WHERE ${where});
    DELETE FROM team_input_qa WHERE ${where};`;
  const invalidate = (member: string, project = '') => expire(`(author=${member} OR reviewer=${member} OR review_id IN
      (SELECT review_id FROM team_input_renewals WHERE owner=${member})) ${project}`);
  // An admin who confirmed the producing step can be different from both the
  // reviewer and the owner. Restoring project access must not revive the QA.
  const confirmedBy = (actor: string) => `EXISTS (SELECT 1 FROM team_workflow_progress s
    JOIN team_workflow_step_events e ON e.plan_id=s.plan_id AND e.card_id=s.card_id AND e.mutation_id=s.confirmation
    WHERE s.card_id=team_input_qa.card_id AND s.member_id=team_input_qa.run_id AND e.actor_id=${actor})`;
  // A human confirmation has no member run. Keep its exact receipt until
  // withdrawal, so reapproval cannot silently confirm the same step again.
  db.exec(`CREATE TABLE IF NOT EXISTS team_input_human_steps (
    receipt TEXT PRIMARY KEY, confirmation TEXT NOT NULL);`);
  // The person confirming a human step may have no part in the producer's
  // QA. Retire only that exact confirmation when it loses its authority,
  // before restored access can make it visible in the view again.
  const retireHuman = (who: string) => `
    UPDATE team_workflow_progress SET state='selected',revision=revision+1,confirmation=NULL
      WHERE state='confirmed' AND (card_id,plan_id,confirmation) IN (
        SELECT s.card_id,p.id,s.confirmation FROM team_workflow_progress s
        JOIN team_workflow_bindings b ON b.card_id=s.card_id AND b.plan_id=s.plan_id AND b.after_json<>'[]'
        JOIN team_workflow_plans p ON p.id=s.plan_id
        JOIN team_workflow_step_events e ON e.plan_id=p.id AND e.card_id=s.card_id
          AND e.action='confirm' AND e.mutation_id=s.confirmation AND e.step_revision=s.revision
        JOIN json_each(p.cards_json) item ON json_extract(item.value,'$.cardId')=s.card_id
        WHERE s.state='confirmed' AND ${who}
          AND json_type(p.plan_json,'$.tasks['||item.key||'].steps['||(s.step-1)||'].role')='null'
      ) AND NOT EXISTS (SELECT 1 FROM team_workflow_confirmations live WHERE live.card_id=team_workflow_progress.card_id);`;
  db.exec(`CREATE TRIGGER IF NOT EXISTS input_human_step_account AFTER UPDATE OF disabled_at ON hosted_accounts
      WHEN NEW.disabled_at IS NOT NULL BEGIN
      ${retireHuman('e.actor_id IN (SELECT id FROM team_members WHERE hosted_account_id=NEW.id)')}
    END;`);
  const reopenHuman = `
    UPDATE team_workflow_progress SET state='selected',revision=revision+1,confirmation=NULL
      WHERE card_id=OLD.child AND state='confirmed' AND confirmation=(
        SELECT confirmation FROM team_input_human_steps WHERE receipt=OLD.id
      );
    DELETE FROM team_input_human_steps WHERE receipt=OLD.id;`;
  db.exec(`CREATE TRIGGER IF NOT EXISTS input_human_removed AFTER DELETE ON team_input_renewals BEGIN
      ${reopenHuman}
    END;
    CREATE TRIGGER IF NOT EXISTS input_human_replaced AFTER UPDATE OF id ON team_input_renewals
      WHEN NEW.id IS NOT OLD.id BEGIN
      ${reopenHuman}
    END;`);
  // A new decision may authorise another attempt, never the work done under
  // the old one. Require a fresh run of the step that used the withdrawn input.
  // Advancing or restarting already selected a different step revision.
  const reopen = `
    UPDATE team_workflow_progress SET state='selected',revision=revision+1,confirmation=NULL
      WHERE card_id=OLD.child AND state IN ('selected','confirmed') AND EXISTS (
        SELECT 1 FROM team_renewed_inputs i JOIN team_workflow_worker_steps w ON w.run_id=i.run_id
        WHERE i.receipt=OLD.id AND i.card_id=OLD.parent AND i.run_id=(
          SELECT r.id FROM team_member_runs r WHERE r.card_id=OLD.child ORDER BY r.created_at DESC,r.rowid DESC LIMIT 1
        )
          AND w.plan_id=team_workflow_progress.plan_id AND w.step=team_workflow_progress.step
          AND ((team_workflow_progress.state='selected' AND w.step_revision=team_workflow_progress.revision)
            OR (team_workflow_progress.state='confirmed' AND i.run_id=team_workflow_progress.member_id
              AND w.step_revision+1=team_workflow_progress.revision))
      );`;
  db.exec(`CREATE TRIGGER IF NOT EXISTS input_reopen_removed AFTER DELETE ON team_input_renewals BEGIN
      ${reopen}
    END;
    CREATE TRIGGER IF NOT EXISTS input_reopen_replaced AFTER UPDATE OF id ON team_input_renewals
      WHEN NEW.id IS NOT OLD.id BEGIN
      ${reopen}
    END;`);
  // The original shared result has no renewal receipt yet. Its first
  // withdrawal retires the dependent step's confirmation or pending run,
  // while keeping the producer available for a fresh review.
  db.exec(`CREATE TRIGGER IF NOT EXISTS input_reopen_original AFTER DELETE ON team_correction_grants BEGIN
    UPDATE team_workflow_progress SET state='selected',revision=revision+1,confirmation=NULL
      WHERE state IN ('selected','confirmed') AND card_id IN (
        SELECT b.card_id FROM team_member_corrections a
        JOIN team_member_runs r ON r.id=a.run_id AND r.project_id=OLD.project_id
        JOIN team_workflow_progress s ON s.card_id=r.card_id AND s.member_id=r.id
          AND s.state='confirmed' AND s.step=s.total
        JOIN team_workflow_bindings b ON b.plan_id=s.plan_id
        JOIN json_each(b.after_json) edge ON edge.value=s.card_id
        WHERE a.transfer_id=OLD.transfer_id AND a.project_id=OLD.project_id
      );
  END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS input_review_removed AFTER DELETE ON board_reviews BEGIN
      DELETE FROM team_input_qa WHERE review_id=OLD.id;
    END;
    -- Bind the reviewed files to the last file-producing run. A later report
    -- with no files still needs its own current QA and the checks in candidate.
    CREATE TRIGGER IF NOT EXISTS input_review_changed AFTER UPDATE ON board_reviews BEGIN
      DELETE FROM team_input_qa WHERE review_id=OLD.id;
      INSERT INTO team_input_qa(review_id,proof,project_id,card_id,run_id,author,reviewer,commit_id,revision)
        SELECT NEW.id,hex(randomblob(16)),NEW.project_id,NEW.card_id,r.id,r.actor_id,NEW.signed_by,b.base_commit,b.revision
        FROM team_member_runs r JOIN team_member_corrections a ON a.run_id=r.id AND a.project_id=r.project_id
        JOIN team_project_agent_bases b ON b.project_id=r.project_id AND b.kind='commit'
        WHERE NEW.approved IS NOT NULL AND NEW.signed_at IS NOT NULL AND NEW.role='qa'
          AND NEW.content_token IS OLD.content_token AND NEW.approved IS NOT OLD.approved AND NEW.signed_by<>r.actor_id
          AND NEW.card_id=r.card_id AND NEW.project_id=r.project_id
          AND NOT EXISTS (SELECT 1 FROM team_correction_grants g WHERE g.transfer_id=a.transfer_id)
          AND r.id=(SELECT id FROM team_member_runs WHERE card_id=NEW.card_id AND changed_paths_json IS NOT '[]'
            ORDER BY created_at DESC,rowid DESC LIMIT 1);
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_expired AFTER DELETE ON team_correction_grants BEGIN
      UPDATE board_reviews SET content_token=hex(randomblob(16)) WHERE project_id=OLD.project_id AND role='qa' AND approved IS NOT NULL
        AND card_id IN (SELECT r.card_id FROM team_member_corrections a JOIN team_member_runs r ON r.id=a.run_id
          WHERE a.transfer_id=OLD.transfer_id AND r.id=(SELECT id FROM team_member_runs WHERE card_id=r.card_id
            ORDER BY created_at DESC,rowid DESC LIMIT 1));
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_basis AFTER UPDATE OF revision,base_commit ON team_project_agent_bases
      WHEN NEW.revision IS NOT OLD.revision OR NEW.base_commit IS NOT OLD.base_commit BEGIN
      ${expire(`project_id=NEW.project_id AND NOT EXISTS (SELECT 1 FROM team_input_renewals a
        WHERE a.review_id=team_input_qa.review_id AND a.token<>'')`)}
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_role AFTER UPDATE OF role,role_revision,revoked_at,hosted_account_id ON team_members
      WHEN NEW.role IS NOT OLD.role OR NEW.role_revision IS NOT OLD.role_revision OR
        NEW.revoked_at IS NOT OLD.revoked_at OR NEW.hosted_account_id IS NOT OLD.hosted_account_id BEGIN
        ${invalidate('OLD.id')}
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_grant AFTER DELETE ON team_project_capability_grants BEGIN
      ${invalidate('OLD.member_id', 'AND project_id=OLD.project_id')}
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_regrant AFTER INSERT ON team_project_capability_grants BEGIN
      ${invalidate('NEW.member_id', 'AND project_id=NEW.project_id')}
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_code AFTER INSERT ON team_member_code_access BEGIN
      ${invalidate('NEW.member_id')}
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_account AFTER UPDATE OF disabled_at ON hosted_accounts
      WHEN NEW.disabled_at IS NOT NULL BEGIN
      ${expire(`EXISTS (SELECT 1 FROM team_members m WHERE m.hosted_account_id=NEW.id
        AND (m.id=author OR m.id=reviewer OR m.id IN (SELECT owner FROM team_input_renewals a WHERE a.review_id=team_input_qa.review_id)))`)}
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_unlink AFTER DELETE ON card_run_dependencies BEGIN
      DELETE FROM team_input_renewals WHERE child=OLD.child_card_id AND parent=OLD.prerequisite_card_id;
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_split AFTER DELETE ON card_splits BEGIN
      DELETE FROM team_input_renewals WHERE child=OLD.child_card_id AND parent=OLD.depends_on_card_id;
    END;
    CREATE TRIGGER IF NOT EXISTS input_review_line AFTER DELETE ON whiteboard_edge_dependencies BEGIN
      DELETE FROM team_input_renewals WHERE child=OLD.child_card_id AND parent=OLD.prerequisite_card_id;
    END;
    CREATE TRIGGER IF NOT EXISTS input_workflow_account AFTER UPDATE OF disabled_at ON hosted_accounts
      WHEN NEW.disabled_at IS NOT NULL BEGIN
      ${expire(`EXISTS (SELECT 1 FROM team_members m WHERE m.hosted_account_id=NEW.id AND ${confirmedBy('m.id')})`)}
    END;`);
  for (const change of ['INSERT','UPDATE','DELETE']) {
    const row = change === 'DELETE' ? 'OLD' : 'NEW';
    db.exec(`CREATE TRIGGER IF NOT EXISTS input_human_step_access_${change} AFTER ${change} ON team_project_permissions
        ${change === 'UPDATE' ? 'WHEN NEW.access IS NOT OLD.access' : ''} BEGIN
        ${retireHuman(`p.project_id=${row}.project_id AND e.actor_id=${row}.member_id`)}
      END;
      CREATE TRIGGER IF NOT EXISTS input_review_access_${change} AFTER ${change} ON team_project_permissions
        ${change === 'UPDATE' ? 'WHEN NEW.access IS NOT OLD.access' : ''} BEGIN
        ${invalidate(row + '.member_id', 'AND project_id=' + row + '.project_id')}
      END;
      CREATE TRIGGER IF NOT EXISTS input_workflow_access_${change} AFTER ${change} ON team_project_permissions
        ${change === 'UPDATE' ? 'WHEN NEW.access IS NOT OLD.access' : ''} BEGIN
        ${expire(`project_id=${row}.project_id AND ${confirmedBy(row + '.member_id')}`)}
      END;
      CREATE TRIGGER IF NOT EXISTS input_human_step_defaults_${change} AFTER ${change} ON team_project_defaults
        ${change === 'UPDATE' ? 'WHEN NEW.access IS NOT OLD.access' : ''} BEGIN
        ${retireHuman(`p.project_id=${row}.project_id`)}
      END;
      CREATE TRIGGER IF NOT EXISTS input_review_defaults_${change} AFTER ${change} ON team_project_defaults
        ${change === 'UPDATE' ? 'WHEN NEW.access IS NOT OLD.access' : ''} BEGIN
        ${expire('project_id=' + row + '.project_id')}
      END;`);
  }
}

type Current = { review_id: string; proof: string; author: string; reviewer: string; parentRevision: number;
  childRevision: number; edge: string; id: string; base_commit: string; base_revision: number; signed: string; transfer: string; latest: string };
type Accepted = { id: string; owner: string; token: string; confirmed_at: string };
export type RenewedInput = { id: string; commit: string; revision: number; paths: string[]; at: string };

// The object never goes into a board message. Attach it only to the dependency
// created for this invocation. Another call has to validate the evidence again.
const checked = new WeakMap<TeamRunDependency, RenewedInput>();
export const renewedInput = (edge: TeamRunDependency) => checked.get(edge);
const waiting = new WeakMap<TeamRunDependency, number>();
const human = new WeakSet<TeamRunDependency>();
export const needsInputSelection = (gate: TeamRunGate) => gate.dependencies.some(edge => waiting.has(edge) || human.has(edge));

export function recordHumanInputs(db: Database.Database, gate: TeamRunGate, confirmation: string) {
  for (const edge of gate.dependencies) {
    if (!human.has(edge)) continue;
    // Another input on the same step may have been withdrawn and reviewed again.
    db.prepare(`INSERT INTO team_input_human_steps(receipt,confirmation) VALUES (?,?)
      ON CONFLICT(receipt) DO UPDATE SET confirmation=excluded.confirmation`)
      .run(checked.get(edge)!.id, confirmation);
  }
}

function candidate(store: StudioStore, project: string, parent: string, child: string, owner: string) {
  const { db } = store, { commit, revision } = resolveTeamAgentBase(store, project, true);
  if (!commit || revision < 2) return;
  const edge = inputOrigin(db, project, parent, child);
  if (!edge) return;
  const row = db.prepare(`SELECT q.review_id,q.proof,q.author,q.reviewer,p.content_revision AS parentRevision,
      p.planned_due_date AS parentDue,c.planned_due_date AS childDue,
      c.content_revision AS childRevision,@edge AS edge,r.id,r.base_commit,r.base_revision,b.approved AS signed,
      a.transfer_id AS transfer,latest.id AS latest
    FROM team_input_qa q JOIN board_reviews b ON b.id=q.review_id AND b.project_id=q.project_id
      AND b.card_id=q.card_id AND b.signed_by=q.reviewer AND b.role='qa' AND b.approved IS NOT NULL
    JOIN cards p ON p.id=q.card_id AND p.project_id=q.project_id AND p.archived_at IS NULL
    JOIN cards c ON c.id=@child AND c.project_id=p.project_id AND c.archived_at IS NULL
    JOIN team_member_runs r ON r.id=q.run_id AND r.actor_id=q.author AND r.card_id=p.id AND r.project_id=p.project_id
    JOIN team_member_corrections a ON a.run_id=r.id AND a.project_id=q.project_id
    JOIN team_member_runs latest ON latest.id=(SELECT id FROM team_member_runs
      WHERE card_id=p.id ORDER BY created_at DESC,rowid DESC LIMIT 1)
    JOIN team_members m ON m.id=@owner AND m.workspace_id=r.workspace_id AND m.role='owner'
    WHERE q.project_id=@project AND q.card_id=@parent AND q.commit_id=@commit AND q.revision=@revision
      AND q.reviewer<>q.author
      AND (latest.id=r.id OR (
        latest.actor_id<>q.reviewer AND latest.project_id=p.project_id AND latest.workspace_id=r.workspace_id
        AND EXISTS (SELECT 1 FROM team_member_start_scopes scope JOIN team_members author
          ON author.id=latest.actor_id AND author.workspace_id=latest.workspace_id
          WHERE scope.run_id=latest.id AND scope.role_revision=author.role_revision AND author.revoked_at IS NULL)
        AND latest.card_revision=p.content_revision AND latest.card_title=p.title AND latest.card_brief=p.description
        AND NOT EXISTS (SELECT 1 FROM team_workflow_bindings WHERE card_id IN (p.id,c.id))
        AND NOT EXISTS (SELECT 1 FROM team_member_runs x WHERE x.card_id=p.id
          AND (x.created_at,x.rowid)>(r.created_at,r.rowid)
          AND (x.state<>'succeeded' OR x.exit_code IS NOT 0 OR x.stop_requested_at IS NOT NULL
            OR x.changed_paths_json IS NOT '[]' OR x.base_commit IS NOT @commit OR x.base_revision IS NOT @revision
            OR x.base_branch IS NOT NULL OR x.read_only<>0
            OR EXISTS (SELECT 1 FROM team_member_run_resolutions WHERE run_id=x.id)
            OR EXISTS (SELECT 1 FROM team_member_start_scopes WHERE run_id=x.id AND group_id IS NOT NULL)
            OR EXISTS (SELECT 1 FROM team_workflow_worker_steps WHERE run_id=x.id)
            OR EXISTS (SELECT 1 FROM run_reference_access WHERE run_id=x.id AND member=1 AND withdrawn=1)))
      ))
      AND NOT EXISTS (SELECT 1 FROM team_card_bases WHERE card_id IN (p.id,c.id))
      AND NOT EXISTS (SELECT 1 FROM team_coordination_cards WHERE card_id IN (p.id,c.id))
      AND NOT EXISTS (SELECT 1 FROM team_correction_grants g WHERE g.transfer_id=a.transfer_id)
      AND NOT EXISTS (SELECT 1 FROM run_reference_access WHERE run_id=r.id AND member=1 AND withdrawn=1)`)
    .get({ project, parent, child, owner, commit, revision, edge }) as Current | undefined;
  // The reviewer and owner vouch for files already in the current team
  // version. The original author grants nothing here, even after leaving.
  if (!row || !teamMemberHasProjectCapability(db, owner, project, 'read_code') ||
    !teamMemberHasProjectCapability(db, owner, project, 'accept_plan') ||
    !teamMemberHasProjectCapability(db, row.reviewer, project, 'read_code') ||
    !teamMemberHasProjectCapability(db, row.reviewer, project, 'manage_task')) return;
  try {
    if (!signedCurrentQA(db, project, parent, row.review_id)) return;
    // Never use the intervening report as a file receipt. QA must describe
    // today's card and run, while the verified paths come from the adoption.
    requireMemberResultReviews(db, project, parent, row.latest, row.latest === row.id ? row.transfer : undefined);
    const paths = new TeamAdoptions(db).reviewPaths(project, { commit, revision }, row, parent);
    if (!paths) return;
    const generation = db.prepare('SELECT generation FROM team_input_renewals WHERE child=? AND parent=?').pluck().get(child, parent) ?? '';
    const step = workflowInput(db, project, parent, child, row.id);
    if (step === undefined) return;
    const sign = (cursor = step?.cursor, childRevision = row.childRevision) => createHash('sha256').update(JSON.stringify([
      project, parent, child, owner, commit, revision, { ...row, childRevision }, paths, generation,
      ...(step ? [{ ...step, cursor }] : []),
    ])).digest('hex');
    return { review: row.review_id, renewal: { token: sign(), commit, revision, paths }, step, sign, childRevision: row.childRevision };
  } catch { return; }
}

export function inspectOrApprove(store: StudioStore, input: TeamCardRelease, owner: string): TeamCardReleaseResult {
  const { projectId, cardId, cardIds, renewal } = input, child = cardIds[0]!;
  if (!renewal || !store.db.prepare("SELECT 1 FROM team_members WHERE id=? AND role='owner'").get(owner))
    throw Error(TEAM_RELEASE_DENIED);
  const proof = candidate(store, projectId, cardId, child, owner);
  if (!proof) throw Error(TEAM_RELEASE_CHANGED);
  const answer = { cardId, cardIds, released: true, free: [] };
  if (renewal.action === 'inspect') return { ...answer, renewal: proof.renewal };
  if (renewal.token !== proof.renewal.token) throw Error(TEAM_RELEASE_CHANGED);
  if (store.db.prepare('SELECT 1 FROM team_input_renewals WHERE child=? AND parent=? AND owner=? AND token=?')
    .get(child, cardId, owner, renewal.token)) return answer;
  store.db.prepare(`INSERT INTO team_input_renewals(id,review_id,owner,parent,child,token,confirmed_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(child,parent) DO UPDATE SET id=excluded.id, review_id=excluded.review_id, owner=excluded.owner,
      token=excluded.token, confirmed_at=excluded.confirmed_at`)
    .run(randomUUID(), proof.review, owner, cardId, child, renewal.token, new Date().toISOString());
  return answer;
}

export function approvedInput(store: StudioStore, project: string, child: string, edge: TeamRunDependency, run: string): TeamRunDependency {
  const parent = edge.prerequisiteCardId;
  const accepted = store.db.prepare('SELECT id,owner,token,confirmed_at FROM team_input_renewals WHERE child=? AND parent=?')
    .get(child, parent) as Accepted | undefined;
  const record = accepted && candidate(store, project, parent, child, accepted.owner);
  const step = record ? record.step : workflowInput(store.db, project, parent, child, run);
  if (step === undefined || !!step !== (edge.source === 'plan') || (!record && !inputOrigin(store.db, project, parent, child))) {
    delete edge.withdrawn;
    return edge;
  }
  if (!accepted || !record || record.renewal.token !== accepted.token) return edge;
  const { commit, revision, paths } = record.renewal;
  const result: TeamRunDependency = { prerequisiteCardId: parent, source: edge.source, status: 'approved', detail: TEAM_RUN_READY.approved, runId: null };
  if (typeof step?.cursor === 'number') waiting.set(result, step.cursor);
  if (step && JSON.parse(step.definition).role === null) human.add(result);
  checked.set(result, { id: accepted.id, at: accepted.confirmed_at, commit, revision, paths });
  return result;
}

/** Within the first advance transaction only, bind a waiting decision to the
 * exact selection. Prove the old token again, allowing just this cursor and
 * the single card revision of an optional move. Never sign a new input here. */
export function bindInputSelection(store: StudioStore, project: string, gate: TeamRunGate, selection: string, moved: boolean) {
  for (const edge of gate.dependencies) {
    const cursor = waiting.get(edge);
    if (cursor === undefined) continue;
    const id = checked.get(edge)!.id;
    const owner = store.db.prepare('SELECT owner FROM team_input_renewals WHERE id=?').pluck().get(id);
    if (typeof owner !== 'string') throw Error(TEAM_RELEASE_CHANGED);
    const proof = candidate(store, project, edge.prerequisiteCardId, gate.cardId, owner);
    if (proof?.step?.step !== 1 || proof.step.cursor !== selection ||
        !store.db.prepare('UPDATE team_input_renewals SET token=? WHERE id=? AND token=?')
          .run(proof.renewal.token, id, proof.sign(cursor, proof.childRevision - Number(moved))).changes)
      throw Error(TEAM_RELEASE_CHANGED);
  }
}
