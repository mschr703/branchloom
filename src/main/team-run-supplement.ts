import { createHash, randomUUID } from 'node:crypto';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import { validManagerId } from '../shared/team-manager-check-validation';
import { checkSupplementAction, supplementChanged, supplementDenied, supplementInvalid, supplementScope, validSupplementReply,
  type SupplementAction, type SupplementCommand, type SupplementReport, type SupplementReceipt } from '../shared/team-run-supplement';
import type { StudioStore } from './store';
import { requireTeamProjectCapability, settleReviewedSupplement, teamMemberHasProjectCapability } from './team-workspace';
import { checkedCoordinationText, coordinationForCard } from './team-coordination';
import { hasSupersededInput } from './team-run-handoff';
import { projectPauseRequested } from './project-pause';
import { resolveCardRunBase } from './team-card-base';
import { supplementState, type SupplementRow } from './team-run-supplement-store';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const denied = (): never => { throw Error(supplementDenied); };
const changed = (): never => { throw Error(supplementChanged); };

export function supplementText(text: string, limit = 240) {
  if (checkedCoordinationText(text, limit) !== text || /[\r\n]|(?:[a-z]:[\\/]|\\\\|(?:^|\s)[~\/]\S+|\.\.\/)/i.test(text) ||
    /[a-z]+:\/\/|127\.0\.0\.1|localhost|branchloom_team|team_(?:change_|post|read)|\bmcp\b|\breceipt\b|requestId|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i.test(text.normalize('NFKC')))
    throw Error(supplementInvalid);
  return text;
}

function checkCommand(input: SupplementCommand) {
  supplementScope(input);
  const channel = ['register','read','reply','release','decline'].includes(input.action);
  if (!channel) { checkSupplementAction(input as SupplementAction); return; }
  if (!('proof' in input) || !validManagerId(input.deviceId) || typeof input.proof !== 'string' ||
      !/^[a-zA-Z0-9_-]{43}$/.test(input.proof)) denied();
  if (input.action === 'release' || input.action === 'decline') {
    const { proof, deviceId, ...action } = input as Extract<SupplementCommand, { proof: string; action: 'release' | 'decline' | 'withdraw' }>;
    checkSupplementAction(action);
  } else if (input.action === 'reply') {
    if (Object.keys(input).length !== 12 || !validSupplementReply(input)) throw Error(supplementInvalid);
    supplementText(input.text);
  } else if (Object.keys(input).length !== 8) throw Error(supplementInvalid);
}

/** No disclosure outside the authorizing manager(s) and the originating member.
 * Registration is restricted to dispatch. The secret never goes to the CLI or renderer. */
export function handleRunSupplement(store: StudioStore, credential: string, input: SupplementCommand, hosted: boolean,
  now = Date.now()): SupplementReport | SupplementReceipt {
  checkCommand(input);
  const { action, workspaceId, projectId, cardId, runId, expectedMemberId } = input;
  const db = store.db;
  const timestamp = new Date(now).toISOString();
  return db.transaction((): SupplementReport | SupplementReceipt => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (actor.id !== expectedMemberId || actor.workspaceId !== workspaceId) denied();
    const manager = (actor.role === 'owner' || actor.role === 'admin') &&
      teamMemberHasProjectCapability(db, actor.id, projectId, 'manage_task') &&
      teamMemberHasProjectCapability(db, actor.id, projectId, 'accept_plan');
    const read = () => db.prepare(`SELECT s.*,r.id AS run_id,r.actor_id,r.card_id,r.device_id,r.card_revision,
        r.card_plan_context,r.base_commit,r.base_revision,r.state,r.updated_at,r.exit_code,r.stop_requested_at,r.changed_paths_json
      FROM team_member_runs r LEFT JOIN team_run_supplements s ON s.run_id=r.id
      WHERE r.workspace_id=? AND r.project_id=? AND r.card_id=? AND r.id=?`)
      .get(workspaceId, projectId, cardId, runId) as SupplementRow | undefined;
    const run = read() ?? denied();
    const mine = run.actor_id === actor.id;
    if (!mine && !manager) denied();
    if ('proof' in input && (!mine || run.device_id !== input.deviceId || run.channel_hash !== hash(input.proof))) denied();
    if (action !== 'register' && !run.channel_hash && !run.request_id) changed();

    function authorized(sender: string, assignmentId?: string | null, revision?: number | null) {
      if (!teamMemberHasProjectCapability(db, sender, projectId, 'accept_plan') ||
        !teamMemberHasProjectCapability(db, sender, projectId, 'manage_task')) return false;
      if (!assignmentId) return !!db.prepare("SELECT 1 FROM team_members WHERE id=? AND role='owner'").get(sender);
      return !!db.prepare(`SELECT 1 FROM team_manager_deputies WHERE project_id=? AND deputy_id=? AND
        assignment_id=? AND revision=? AND state='active' AND expires_at>?`).get(projectId, sender, assignmentId, revision, now);
    }

    function validRun() {
      if (projectPauseRequested(store, projectId) || store.projectQueue(projectId).state === 'running' ||
        run.stop_requested_at || !teamMemberHasProjectCapability(db, run.actor_id, projectId, 'start_agent') ||
        hasSupersededInput(db, runId)) return false;
      const card = store.card(cardId);
      if (card.archivedAt || card.completedAt || card.projectId !== projectId ||
        (card.assigneeMemberId && card.assigneeMemberId !== run.actor_id) ||
        savedCardPlanningContext(card) !== run.card_plan_context) return false;
      const binding = db.prepare(`SELECT p.group_id,p.group_revision FROM team_member_start_scopes p
        JOIN team_members m ON m.id=? AND p.role_revision=m.role_revision
        JOIN cards c ON c.id=? AND c.content_revision=?
        WHERE p.run_id=? AND p.latest_session_id IS ? AND
        (SELECT id FROM team_member_runs WHERE card_id=c.id ORDER BY created_at DESC,rowid DESC LIMIT 1)=p.run_id
        AND NOT EXISTS (SELECT 1 FROM team_follow_starts WHERE run_id=p.run_id)
        AND NOT EXISTS (SELECT 1 FROM team_manager_repairs WHERE run_id=p.run_id)`)
        .get(run.actor_id, cardId, run.card_revision, runId, store.latestSession(cardId)?.id ?? null) as
        { group_id: string | null; group_revision: number | null } | undefined;
      if (!binding) return false;
      const group = coordinationForCard(store, cardId);
      if (group?.stale || (group?.id ?? null) !== binding.group_id || (group?.revision ?? null) !== binding.group_revision)
        return false;
      const base = resolveCardRunBase(store, projectId, cardId, hosted);
      return base.commit === run.base_commit && base.revision === run.base_revision;
    }

    if (input.action === 'register') {
      if (run.state !== 'dispatching' || !validRun()) changed();
      return { confirmed: true };
    }

    const state = supplementState(run, now);
    const live = run.state === 'running' && state !== 'expired' && !run.closed_at && !!run.channel_hash;
    const current = (live || state === 'review') && validRun();
    const allowed = live && current && (!run.sender_id || authorized(run.sender_id, run.assignment_id, run.assignment_revision));
    const evidence = current && manager && state === 'review' && run.outcome === 'considered' && run.exit_code === 0 &&
      run.changed_paths_json !== '[]' ? hash(JSON.stringify([runId,run.request_id,run.answered_at,run.updated_at,
        run.base_commit,run.base_revision,run.card_revision,run.changed_paths_json])) : undefined;

    if (input.action === 'offer') {
      if (!manager || !authorized(actor.id, input.assignmentId, input.assignmentRevision)) denied();
      const text = supplementText(input.text);
      if (input.actorId !== run.actor_id || input.revision !== run.card_revision) changed();
      if (run.request_id) {
        if (input.requestId !== run.request_id || run.sender_id !== actor.id || run.text !== text ||
          run.assignment_id !== (input.assignmentId ?? null) || run.assignment_revision !== (input.assignmentRevision ?? null)) changed();
      } else {
        if (!allowed || state !== 'available' ||
          db.prepare('SELECT 1 FROM team_run_supplements WHERE request_id=?').get(input.requestId)) changed();
        db.prepare(`UPDATE team_run_supplements SET request_id=?,sender_id=?,assignment_id=?,assignment_revision=?,text=?,created_at=?
          WHERE run_id=?`).run(input.requestId, actor.id, input.assignmentId ?? null, input.assignmentRevision ?? null, text, timestamp, runId);
      }
    } else if (input.action === 'read') {
      if (!allowed) changed();
      if (!run.request_id || !run.released_at || run.answered_at) return { request: null };
      const receipt = run.receipt ?? randomUUID();
      const text = supplementText(run.text!);
      if (!run.fetched_at) db.prepare('UPDATE team_run_supplements SET fetched_at=?,receipt=? WHERE run_id=?')
        .run(timestamp, receipt, runId);
      return { request: { requestId: run.request_id, receipt, text } };
    } else {
      if (!run.request_id || (input.action !== 'status' && input.requestId !== run.request_id)) changed();
      if (input.action === 'reply') {
        if (!allowed || !run.fetched_at || input.receipt !== run.receipt) denied();
        if (run.answered_at && (run.outcome !== input.outcome || run.reply !== input.text)) changed();
        if (!run.answered_at) db.prepare('UPDATE team_run_supplements SET outcome=?,reply=?,answered_at=? WHERE run_id=?')
          .run(input.outcome, input.text, timestamp, runId);
        return { confirmed: true };
      }
      if (input.action === 'release') {
        if (!allowed || run.closed_at) changed();
        if (!run.released_at) db.prepare('UPDATE team_run_supplements SET released_at=? WHERE run_id=?').run(timestamp, runId);
      } else if (input.action === 'withdraw' || input.action === 'decline') {
        if (input.action === 'withdraw' && !manager) denied();
        const closure = input.action === 'decline' ? 'declined' : 'withdrawn';
        if (run.fetched_at || (run.closure && run.closure !== closure)) changed();
        if (!run.closed_at) db.prepare('UPDATE team_run_supplements SET closed_at=?,closure=? WHERE run_id=?')
          .run(timestamp, closure, runId);
      } else if (input.action === 'review') {
        if (!manager) denied();
        const note = supplementText(input.note);
        if (run.reviewed_at) {
          if (run.reviewed_by !== actor.id || run.review_note !== note || !!run.accepted !== input.accepted ||
            run.evidence !== input.evidence) changed();
        } else {
          if (!evidence || evidence !== input.evidence) changed();
          db.prepare(`UPDATE team_run_supplements SET accepted=?,review_note=?,reviewed_by=?,reviewed_at=?,evidence=?
            WHERE run_id=?`).run(Number(input.accepted), note, actor.id, timestamp, evidence, runId);
          if (input.accepted) settleReviewedSupplement(store, projectId, runId, timestamp);
        }
      }
    }

    const row = read()!;
    const stage = supplementState(row, now);
    return { ...supplementScope(input), state: !allowed && live && !row.closed_at ? 'expired' : stage,
      requestId: row.request_id!, senderId: row.sender_id!, actorId: row.actor_id, revision: row.card_revision,
      text: row.text!, createdAt: row.created_at!, releasedAt: row.released_at, fetchedAt: row.fetched_at, closedAt: row.closed_at,
      reply: row.answered_at ? { at: row.answered_at, outcome: row.outcome!, text: row.reply! } : null,
      review: row.reviewed_at ? { at: row.reviewed_at, reviewerId: row.reviewed_by!, accepted: !!row.accepted, note: row.review_note! } : null,
      ...(evidence && !row.reviewed_at && { evidence }),
      canRelease: mine && allowed && stage === 'offered', canWithdraw: manager && !row.fetched_at && !row.closed_at };
  }).immediate();
}
