import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { StudioStore } from './store';
import { assertCardPlanningIdle, requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { scanModelContext } from './sensitive-content';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../shared/team-whiteboard-ai';
import { validCalendarDate } from '../shared/card-schedule';
import { mayOpenDescriptions, visibleReply } from './team-manager-descriptions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export interface TeamCardPlanningRequest {
  id: string; projectId: string; cardId: string; authorId: string; authorName: string;
  planningArea: string | null; nextStep: string | null; plannedDueDate: string | null;
  updatesPlannedDueDate: boolean; rationale: string; baseRevision: number;
  sourceMessageId: string | null; sourceManagerReplyId: string | null;
  status: 'pending' | 'accepted' | 'rejected'; createdAt: string;
  decidedAt: string | null; decidedBy: string | null; decisionReason: string | null;
  committedRevision: number | null;
}
export interface TeamCardPlanningSource {
  requestId: string;
  sourceMessageId: string | null;
  sourceManagerReplyId: string | null;
  available: boolean;
  message: { id: string; authorName: string; body: string; createdAt: string;
    topicCardId: string | null } | null;
  managerReply: { id: string; agentName: string; question: string; body: string;
    createdAt: string; restricted?: true } | null;
}
export interface TeamCardPlanningDecision {
  requestId: string; cardId: string; cardTitle: string; authorName: string;
  createdAt: string; hasSource: boolean;
}
export interface TeamCardPlanningDecisionList {
  items: TeamCardPlanningDecision[]; truncated: boolean;
}
type Row = { id: string; project_id: string; card_id: string; author_id: string; author_name: string;
  planning_area: string | null; next_step: string | null; planned_due_date: string | null;
  updates_planned_due_date: number; rationale: string; base_revision: number;
  source_message_id: string | null; source_manager_reply_id: string | null;
  status: TeamCardPlanningRequest['status']; created_at: string; decided_at: string | null;
  decided_by: string | null; decision_reason: string | null; committed_revision: number | null;
  workspace_id: string; submit_mutation_id: string; decision_mutation_id: string | null };
const select = `SELECT request.*, member.display_name AS author_name FROM team_card_planning_requests AS request
  JOIN team_members AS member ON member.id = request.author_id`;
const map = (row: Row): TeamCardPlanningRequest => ({ id: row.id, projectId: row.project_id,
  cardId: row.card_id, authorId: row.author_id, authorName: row.author_name,
  planningArea: row.planning_area, nextStep: row.next_step,
  plannedDueDate: row.planned_due_date, updatesPlannedDueDate: Boolean(row.updates_planned_due_date),
  rationale: row.rationale,
  sourceMessageId: row.source_message_id, sourceManagerReplyId: row.source_manager_reply_id,
  baseRevision: row.base_revision, status: row.status, createdAt: row.created_at,
  decidedAt: row.decided_at, decidedBy: row.decided_by, decisionReason: row.decision_reason,
  committedRevision: row.committed_revision });
const text = (value: unknown, max: number, required = false): string | null => {
  if (value !== null && typeof value !== 'string') throw new Error('Invalid planning request text.');
  const clean = value?.trim() || null;
  if ((required && !clean) || (clean && (clean.length > max || /[\x00-\x1f\x7f]/.test(clean))))
    throw new Error('Invalid planning request text.');
  return clean;
};
const safe = (fields: Record<string, string | null>) => {
  if (scanModelContext(Object.entries(fields).map(([field, value]) => ({ field, text: value ?? '' }))).length)
    throw new Error('Planning request contains sensitive content. Remove it before sharing.');
};
const currentCard = (store: StudioStore, projectId: string, cardId: string) => {
  const card = store.card(cardId);
  if (card.projectId !== projectId || card.archivedAt) throw new Error('Team card is unavailable.');
  const revision = store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
    .get(cardId) as { revision: number };
  return { card, revision: revision.revision };
};

export function listTeamCardPlanningRequests(db: Database.Database, input: { credential: string; projectId: string; cardId: string }): TeamCardPlanningRequest[] {
  const actor = requireTeamProjectCapability(db, input.credential, input.projectId, 'read');
  if (!db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL')
    .get(input.cardId, input.projectId)) throw new Error('Team card is unavailable.');
  return (db.prepare(`${select} WHERE request.workspace_id = ? AND request.project_id = ? AND request.card_id = ?
    ORDER BY CASE request.status WHEN 'pending' THEN 0 ELSE 1 END,
      request.created_at DESC, request.id DESC LIMIT 100`).all(actor.workspaceId, input.projectId, input.cardId) as Row[]).map(map);
}

/** A bounded project-wide index. The card's review UI remains the only decision path. */
export function listPendingTeamCardPlanningDecisions(db: Database.Database, input: {
  credential: string; projectId: string }): TeamCardPlanningDecisionList {
  const actor = requireTeamProjectCapability(db, input.credential, input.projectId, 'accept_plan');
  requireTeamProjectCapability(db, input.credential, input.projectId, 'manage_task');
  if (actor.role !== 'owner' && actor.role !== 'admin')
    throw new Error('Only an owner or admin may review planning.');
  const rows = db.prepare(`SELECT request.id AS requestId, request.card_id AS cardId,
    card.title AS cardTitle, member.display_name AS authorName,
    request.created_at AS createdAt, request.source_message_id AS sourceMessageId
    FROM team_card_planning_requests AS request
    JOIN cards AS card ON card.id = request.card_id AND card.project_id = request.project_id
      AND card.archived_at IS NULL
    JOIN team_members AS member ON member.id = request.author_id
    WHERE request.workspace_id = ? AND request.project_id = ? AND request.status = 'pending'
    ORDER BY request.created_at ASC, request.id ASC LIMIT 101`)
    .all(actor.workspaceId, input.projectId) as Array<Omit<TeamCardPlanningDecision, 'hasSource'> & { sourceMessageId: string | null }>;
  return { items: rows.slice(0, 100).map(({ sourceMessageId, ...row }) => ({ ...row,
    hasSource: Boolean(sourceMessageId) })), truncated: rows.length > 100 };
}

/** Read a proposal's exact saved sources, including messages older than the chat window. */
export function teamCardPlanningSource(db: Database.Database, input: { credential: string;
  projectId: string; cardId: string; requestId: string }): TeamCardPlanningSource {
  if (!input || ![input.projectId, input.cardId, input.requestId].every((id) => typeof id === 'string' && UUID.test(id)))
    throw new Error('Invalid planning source request.');
  const actor = requireTeamProjectCapability(db, input.credential, input.projectId, 'read');
  if (!db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL')
    .get(input.cardId, input.projectId)) throw new Error('Team card is unavailable.');
  const request = db.prepare(`SELECT source_message_id AS sourceMessageId,
    source_manager_reply_id AS sourceManagerReplyId FROM team_card_planning_requests
    WHERE id = ? AND workspace_id = ? AND project_id = ? AND card_id = ?`)
    .get(input.requestId, actor.workspaceId, input.projectId, input.cardId) as {
      sourceMessageId: string | null; sourceManagerReplyId: string | null } | undefined;
  if (!request) throw new Error('Planning request is unavailable.');
  const savedMessage = request.sourceMessageId ? db.prepare(`SELECT id, author_name AS authorName,
    body, created_at AS createdAt, topic_card_id AS topicCardId FROM team_project_messages
    WHERE id = ? AND workspace_id = ? AND project_id = ?`).get(request.sourceMessageId,
      actor.workspaceId, input.projectId) as TeamCardPlanningSource['message'] : null;
  const message = savedMessage && !savedMessage.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) &&
    (savedMessage.topicCardId === null || savedMessage.topicCardId === input.cardId) ? savedMessage : null;
  const reply = message && request.sourceManagerReplyId ? db.prepare(`SELECT id, agent_name, question, body, created_at,
    cited_cards_json, protected_json FROM team_manager_replies
    WHERE id = ? AND workspace_id = ? AND project_id = ? AND source_message_id = ?
    AND (topic_card_id IS NULL OR topic_card_id = ?)`)
    .get(request.sourceManagerReplyId, actor.workspaceId, input.projectId,
      message.id, input.cardId) as { id: string; agent_name: string; question: string; body: string; created_at: string;
        cited_cards_json: string; protected_json: string | null } | undefined : undefined;
  const shown = reply && visibleReply(reply, mayOpenDescriptions(db, actor.id, input.projectId));
  const savedReply = reply && shown ? { id: reply.id, agentName: reply.agent_name, question: reply.question, body: shown.body,
    createdAt: reply.created_at, ...(shown.restricted && { restricted: true as const }) } : null;
  return { requestId: input.requestId, sourceMessageId: request.sourceMessageId,
    sourceManagerReplyId: request.sourceManagerReplyId, message,
    managerReply: savedReply,
    available: Boolean(message && (!request.sourceManagerReplyId || savedReply)) };
}

export function proposeTeamCardPlanning(store: StudioStore, input: { credential: string; projectId: string; cardId: string;
  planningArea: string | null; nextStep: string | null; plannedDueDate?: string | null; rationale: string;
  baseRevision: number; mutationId: string; sourceMessageId?: string | null;
  sourceManagerReplyId?: string | null }): { request: TeamCardPlanningRequest; repeated: boolean } {
  if (!input || ![input.projectId, input.cardId, input.mutationId].every((v) => typeof v === 'string' && UUID.test(v)) ||
    !Number.isSafeInteger(input.baseRevision) || input.baseRevision < 0) throw new Error('Invalid planning request.');
  const planningArea = text(input.planningArea, 80);
  const nextStep = text(input.nextStep, 240);
  const updatesPlannedDueDate = input.plannedDueDate !== undefined;
  const plannedDueDate = input.plannedDueDate ?? null;
  if (updatesPlannedDueDate && plannedDueDate !== null &&
    (typeof plannedDueDate !== 'string' || !validCalendarDate(plannedDueDate)))
    throw new Error('Invalid planned date in planning request.');
  const rationale = text(input.rationale, 500, true)!;
  const sourceMessageId = input.sourceMessageId ?? null;
  const sourceManagerReplyId = input.sourceManagerReplyId ?? null;
  if ((sourceMessageId !== null && (typeof sourceMessageId !== 'string' || !UUID.test(sourceMessageId))) ||
    (sourceManagerReplyId !== null && (typeof sourceManagerReplyId !== 'string' || !UUID.test(sourceManagerReplyId))) ||
    (sourceManagerReplyId !== null && sourceMessageId === null)) throw new Error('Invalid planning source.');
  safe({ planningArea, nextStep, rationale });
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'propose_plan');
    const previous = store.db.prepare(`${select} WHERE request.workspace_id = ? AND request.submit_mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as Row | undefined;
    if (previous) {
      if (previous.author_id !== actor.id || previous.project_id !== input.projectId || previous.card_id !== input.cardId ||
        previous.planning_area !== planningArea || previous.next_step !== nextStep ||
        previous.updates_planned_due_date !== Number(updatesPlannedDueDate) ||
        previous.planned_due_date !== plannedDueDate ||
        previous.rationale !== rationale || previous.base_revision !== input.baseRevision ||
        previous.source_message_id !== sourceMessageId || previous.source_manager_reply_id !== sourceManagerReplyId)
        throw new Error('Mutation ID was already used for a different request.');
      return { request: map(previous), repeated: true };
    }
    const { revision } = currentCard(store, input.projectId, input.cardId);
    if (revision !== input.baseRevision) throw new Error('Card changed. Reload before proposing planning.');
    if (sourceMessageId) {
      const source = store.db.prepare(`SELECT body, topic_card_id AS topicCardId FROM team_project_messages
        WHERE id = ? AND workspace_id = ? AND project_id = ?`).get(sourceMessageId, actor.workspaceId,
        input.projectId) as { body: string; topicCardId: string | null } | undefined;
      if (!source || source.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) ||
        (source.topicCardId !== null && source.topicCardId !== input.cardId))
        throw new Error('Planning source message is unavailable for this card.');
      if (sourceManagerReplyId) {
        const reply = store.db.prepare(`SELECT protected_json FROM team_manager_replies
          WHERE id = ? AND workspace_id = ? AND project_id = ? AND source_message_id = ?
          AND (topic_card_id IS NULL OR topic_card_id = ?)`).get(sourceManagerReplyId,
            actor.workspaceId, input.projectId, sourceMessageId, input.cardId) as { protected_json: string | null } | undefined;
        if (!reply || (reply.protected_json !== null && !mayOpenDescriptions(store.db, actor.id, input.projectId)))
          throw new Error('Planning source reply is unavailable for this card.');
      }
    }
    const count = store.db.prepare(`SELECT COUNT(*) AS count FROM team_card_planning_requests
      WHERE project_id = ? AND card_id = ? AND status = 'pending'`).get(input.projectId, input.cardId) as { count: number };
    if (count.count >= 30) throw new Error('Too many pending planning requests for this card.');
    const id = randomUUID(); const createdAt = new Date().toISOString();
    store.db.prepare(`INSERT INTO team_card_planning_requests (id, workspace_id, project_id, card_id,
      author_id, planning_area, next_step, planned_due_date, updates_planned_due_date,
      rationale, source_message_id, source_manager_reply_id,
      base_revision, status, created_at, submit_mutation_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`).run(id, actor.workspaceId, input.projectId,
      input.cardId, actor.id, planningArea, nextStep, plannedDueDate, Number(updatesPlannedDueDate),
      rationale, sourceMessageId, sourceManagerReplyId,
      revision, createdAt, input.mutationId);
    const saved = store.db.prepare(`${select} WHERE request.id = ?`).get(id) as Row;
    return { request: map(saved), repeated: false };
  }).immediate();
}

export function decideTeamCardPlanning(store: StudioStore, input: { credential: string; projectId: string;
  cardId: string; requestId: string; decision: 'accept' | 'reject'; reason: string;
  expectedRevision: number; mutationId: string }): { request: TeamCardPlanningRequest; repeated: boolean } {
  if (!input || ![input.projectId, input.cardId, input.requestId, input.mutationId].every((v) => typeof v === 'string' && UUID.test(v)) ||
    !['accept', 'reject'].includes(input.decision) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
    throw new Error('Invalid planning decision.');
  const reason = text(input.reason, 500, input.decision === 'reject') ?? '';
  safe({ reason });
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'accept_plan');
    requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    if (actor.role !== 'owner' && actor.role !== 'admin') throw new Error('Only an owner or admin may decide planning.');
    const priorMutation = store.db.prepare(`${select} WHERE request.workspace_id = ? AND request.decision_mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as Row | undefined;
    if (priorMutation) {
      if (priorMutation.id !== input.requestId || priorMutation.card_id !== input.cardId ||
        priorMutation.project_id !== input.projectId || priorMutation.decided_by !== actor.id ||
        priorMutation.status !== (input.decision === 'accept' ? 'accepted' : 'rejected') ||
        priorMutation.decision_reason !== reason || priorMutation.base_revision !== input.expectedRevision)
        throw new Error('Mutation ID was already used for a different decision.');
      return { request: map(priorMutation), repeated: true };
    }
    const row = store.db.prepare(`${select} WHERE request.id = ? AND request.workspace_id = ?
      AND request.project_id = ? AND request.card_id = ?`).get(input.requestId, actor.workspaceId,
      input.projectId, input.cardId) as Row | undefined;
    if (!row) throw new Error('Planning request is unavailable.');
    if (row.status !== 'pending') throw new Error('Planning request was already decided.');
    const { revision } = currentCard(store, input.projectId, input.cardId);
    if (row.base_revision !== input.expectedRevision ||
      (input.decision === 'accept' && revision !== input.expectedRevision))
      throw new Error('Card changed. Review the current card before deciding.');
    let committedRevision: number | null = null;
    if (input.decision === 'accept') {
      if (row.source_message_id && !teamCardPlanningSource(store.db, { credential: input.credential,
        projectId: input.projectId, cardId: input.cardId, requestId: row.id }).available)
        throw new Error('Planning source is unavailable. Review or reject this proposal.');
      if (!teamMemberHasProjectCapability(store.db, row.author_id, input.projectId, 'propose_plan'))
        throw new Error('The proposing member no longer has planning rights.');
      assertCardPlanningIdle(store.db, input.cardId);
      store.updateCard({ id: input.cardId, planningArea: row.planning_area, nextStep: row.next_step,
        ...(row.updates_planned_due_date ? { plannedDueDate: row.planned_due_date } : {}) });
      committedRevision = (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
        .get(input.cardId) as { revision: number }).revision;
    }
    store.db.prepare(`UPDATE team_card_planning_requests SET status = ?, decided_at = ?, decided_by = ?,
      decision_reason = ?, decision_mutation_id = ?, committed_revision = ? WHERE id = ? AND status = 'pending'`)
      .run(input.decision === 'accept' ? 'accepted' : 'rejected', new Date().toISOString(), actor.id,
        reason, input.mutationId, committedRevision, row.id);
    const saved = store.db.prepare(`${select} WHERE request.id = ?`).get(row.id) as Row;
    return { request: map(saved), repeated: false };
  }).immediate();
}
