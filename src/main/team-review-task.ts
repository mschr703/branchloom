import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { checkedReviewCommand, checkedReviewSource, reviewRecipient, type ReviewSource, type ReviewTaskCommand,
  type ReviewTaskCreate, type ReviewTaskReceipt } from '../shared/manager-review-task';
import { followupMinutes } from '../shared/manager-followup';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { projectPauseRequested } from './project-pause';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { coordinationForCard } from './team-coordination';
import { readTeamDeputy } from './team-manager-deputy';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { currentMemberEvidence } from './team-run-gate';
import { assignTeamCard, createTeamCard, listTeamCardRunEvents, listTeamProjectMembers,
  requireTeamProjectCapability } from './team-workspace';

const changed = (): never => { throw Error(TEAM_ORDER_CHANGED); };

export function safeTaskText(title: string, nextStep: string) {
  try {
    assertSafeModelContext([{ field: 'Team task title', text: title }, { field: 'Team task', text: nextStep }]);
    if (title === '[Sensitive title hidden]' || nextStep === '[Sensitive planning text hidden]' ||
      suspiciousTeamPlanText(title) || suspiciousTeamPlanText(nextStep)) throw Error();
  } catch { throw Error(TEAM_ORDER_INVALID); }
}

function authorize(db: Database.Database, credential: string, command: ReviewTaskCommand, now: number) {
  const { projectId, workspaceId, expectedMemberId, assignmentId, assignmentRevision } = command;
  try {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'accept_plan');
    requireTeamProjectCapability(db, credential, projectId, 'manage_task');
    requireTeamProjectCapability(db, credential, projectId, 'start_agent');
    if (actor.id !== expectedMemberId || actor.workspaceId !== workspaceId) throw Error();
    if (actor.role === 'owner' && assignmentId === null) return;
    if (actor.role === 'admin' && assignmentId) {
      const current = readTeamDeputy(db, credential, projectId, now);
      const grant = current.assignment;
      if (grant?.active && grant.id === assignmentId && current.revision === assignmentRevision &&
        grant.deputyId === actor.id && grant.expiresAt > now) return;
    }
  } catch { /* No distinction between unavailable identities, delegated rights and projects. */ }
  throw Error(TEAM_ORDER_DENIED);
}

function checkSource(store: StudioStore, credential: string, command: ReviewTaskCreate, hosted: boolean, now: number) {
  const { projectId, source } = command;
  const group = coordinationForCard(store, source.cardId);
  if (!!group !== source.grouped || group && (group.stale || group.cards.length !== 2 || !group.check)) changed();
  const ids = group?.cards.map(c => c.id) ?? [source.cardId];
  const runs: Array<{ id: string; cardId: string }> = [];
  let movedAt: string | undefined;
  for (const cardId of ids) {
    const card = store.card(cardId);
    const column = store.column(card.columnId);
    const events = listTeamCardRunEvents(store.db, credential, projectId, cardId).events;
    const event = events.at(-1);
    const move = event?.reviewMove;
    if (!event || !move || !!card.completedAt || card.archivedAt || column.autoStart || column.name.trim().toLowerCase() !== 'review' ||
      move.afterGroupCheck !== !!group || event.cardTitle !== card.title || event.cardTitle === '[Sensitive title hidden]' ||
      card.assigneeMemberId && event.actorId !== card.assigneeMemberId || movedAt && move.movedAt !== movedAt)
      throw Error(TEAM_ORDER_CHANGED);
    const when = Date.parse(event.occurredAt);
    const moved = Date.parse(move.movedAt);
    const chain = events.filter(row => row.runId === event.runId);
    if (!Number.isFinite(when) || !Number.isFinite(moved) || moved < when || moved > now || now - when > followupMinutes * 60_000 ||
      chain.map(row => row.kind).join() !== 'reserved,dispatching,running,succeeded' || chain.some(row => row.actorId !== event.actorId) ||
      cardId === source.cardId && (event.runId !== source.runId || event.sequence !== source.sequence ||
        event.occurredAt !== source.occurredAt || move.committedRevision !== source.revision)) changed();
    movedAt = move.movedAt;
    runs.push({ id: event.runId, cardId });
  }
  if (!runs.some(run => run.id === source.runId && run.cardId === source.cardId) ||
    !currentMemberEvidence(store, projectId, runs, hosted)) changed();
}

/** One command joins the public source to a new, independent card. No edge or change to the original. */
export function createReviewTask(store: StudioStore, credential: string, input: unknown, hosted: boolean,
  now = Date.now()): ReviewTaskReceipt | null {
  const command = checkedReviewCommand(input);
  const { workspaceId, expectedMemberId, mutationId, projectId } = command;
  const { db } = store;
  return db.transaction((): ReviewTaskReceipt | null => {
    authorize(db, credential, command, now);
    const saved = db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, committed_revision
      FROM team_card_commands WHERE workspace_id=? AND mutation_id=?`).get(workspaceId, mutationId) as
      { actor_id: string; project_id: string; card_id: string; command: string; payload_json: string; committed_revision: number } | undefined;
    const digest = createHash('sha256').update(JSON.stringify(command)).digest('hex');
    if (saved) {
      if (saved.actor_id !== expectedMemberId || saved.project_id !== projectId || saved.command !== 'manager_review_task') changed();
      const payload = JSON.parse(saved.payload_json);
      if (command.action === 'create' && digest !== payload.digest) changed();
      return { action: 'created', projectId, cardId: saved.card_id, revision: saved.committed_revision, repeated: true,
        mutationId, source: checkedReviewSource(payload.source), digest: payload.digest };
    }
    if (command.action === 'status') return null;
    const { fields, source } = command;
    if (projectPauseRequested(store, projectId) || store.projectQueue(projectId).state === 'running') throw Error(TEAM_ORDER_LOCKED);
    if (!db.prepare('SELECT 1 FROM cards WHERE id=? AND project_id=? AND archived_at IS NULL AND completed_at IS NULL')
      .get(source.cardId, projectId)) changed();
    if (db.prepare(`SELECT 1 FROM team_card_commands WHERE project_id=? AND command='manager_review_task'
      AND json_extract(payload_json, '$.source.runId')=? LIMIT 1`).get(projectId, source.runId)) changed();
    safeTaskText(fields.title, fields.nextStep);
    const member = listTeamProjectMembers(db, credential, projectId).find(m => m.id === fields.assigneeMemberId);
    if (!member || !reviewRecipient(member) || member.roleRevision !== fields.roleRevision ||
      (member.profileRevision ?? 0) !== fields.profileRevision || member.displayName !== fields.assigneeName) changed();
    const column = store.column(fields.columnId);
    if (column.projectId !== projectId || column.autoStart || column.name !== fields.columnName ||
      column.position >= store.column(store.card(source.cardId).columnId).position) changed();
    checkSource(store, credential, command, hosted, now);
    const { cardId, repeated } = createTeamCard(store, { credential, projectId, columnId: fields.columnId, title: fields.title, mutationId });
    if (repeated) changed();
    store.updateCard({ id: cardId, priority: fields.priority, nextStep: fields.nextStep, plannedDueDate: fields.plannedDueDate });
    const base = db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
    const { revision } = assignTeamCard(store, { projectId, credential, cardId, assigneeMemberId: fields.assigneeMemberId,
      expectedRevision: base, mutationId: randomUUID() });
    db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, 'manager_review_task', ?, ?, ?, ?)`)
      .run(workspaceId, mutationId, expectedMemberId, projectId, cardId, JSON.stringify({ source, digest }), base, revision, new Date(now).toISOString());
    return { action: 'created', projectId, mutationId, cardId, revision, repeated: false, source, digest };
  }).immediate();
}

export function reviewTaskSources(db: Database.Database, projectId: string, ids: string[]) {
  const sources = new Map<string, ReviewSource>();
  if (!ids.length) return sources;
  const entries = db.prepare(`SELECT card_id, payload_json FROM team_card_commands WHERE project_id=?
    AND command='manager_review_task' AND card_id IN (SELECT value FROM json_each(?))`)
    .all(projectId, JSON.stringify(ids)) as Array<{ card_id: string; payload_json: string }>;
  for (const row of entries) sources.set(row.card_id, checkedReviewSource(JSON.parse(row.payload_json).source));
  return sources;
}
