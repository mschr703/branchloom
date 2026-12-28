import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { changedDescription, openPlan } from '../shared/card-change';
import type { ReferencePreview } from '../shared/card-reference';
import { validTaskTarget } from '../shared/starter-pack';
import { ARCHIVE_CHANGED, type ArchiveScope } from '../shared/team-card-archive';
import { TEAM_CHANGE_AUTHOR, TEAM_CHANGE_DECIDED, TEAM_CHANGE_GONE, TEAM_CHANGE_INVALID, TEAM_CHANGE_LIMIT, TEAM_CHANGE_LIST, TEAM_CHANGE_SENSITIVE,
  type TeamCardChange, type TeamCardChangeCommand, type TeamCardChangeRequest, type TeamCardChangeResult,
  type TeamCardChanges, type StopTaskAppend, type TaskAppendOutcome } from '../shared/team-card-change';
import { DESCRIPTION_MAX } from '../shared/team-card-description';
import type { Card } from '../shared/types';
import { isCardReference } from './card-reference-lock';
import { taskAddition } from './idea-task-target';
import type { StudioStore } from './store';
import { safeArchiveTitle } from './team-archive-requests';
import { requireArchiveManager } from './team-card-archive';
import { withheldCardDescription } from './team-card-brief';
import { teamCardReferences } from './team-card-references';
import { mayOpenDescriptions, visibleReply } from './team-manager-descriptions';
import { assertCardPlanningIdle, moveTeamCard, requireTeamProjectCapability, setTeamCardPlanning, setTeamCardPriority, setTeamCardTitle,
  teamAgentLaunch, teamMemberHasProjectCapability, type TeamMember } from './team-workspace';

const PENDING = 30;
const DENIED = 'Team member is not permitted for this project action.';

type Submitted = Extract<TeamCardChangeCommand, { action: 'submit' | 'apply' }>;
type Decided = Extract<TeamCardChangeCommand, { action: 'accept' | 'reject' }>;
interface Row { id: string; project_id: string; card_id: string; card_title: string; author_id: string; author_name: string; reply_id: string | null;
  change_json: string; protected: number; reason: string; status: TeamCardChangeRequest['status']; created_at: string; submit_json: string;
  decided_at: string | null; decided_by: string | null; decided_by_name: string | null; decision_reason: string | null; decision_json: string | null;
  decision_mutation_id: string | null; committed_revision: number | null }

/** Members propose changes to shared cards here. The shared draft stays out of it, because everyone in the project reads that. */
export function installTeamCardChanges(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_card_change_requests (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES team_members(id),
    reply_id TEXT,
    change_json TEXT NOT NULL,
    protected INTEGER NOT NULL CHECK (protected IN (0, 1)),
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected')),
    created_at TEXT NOT NULL,
    submit_mutation_id TEXT NOT NULL,
    submit_json TEXT NOT NULL,
    decided_at TEXT,
    decided_by TEXT REFERENCES team_members(id),
    decision_reason TEXT,
    decision_mutation_id TEXT,
    decision_json TEXT,
    committed_revision INTEGER,
    UNIQUE(workspace_id, submit_mutation_id),
    UNIQUE(workspace_id, decision_mutation_id));
    CREATE INDEX IF NOT EXISTS team_card_change_requests_by_card
      ON team_card_change_requests(project_id, card_id, status, created_at);
    CREATE TABLE IF NOT EXISTS team_task_append_outcomes (
      workspace_id TEXT NOT NULL, mutation_id TEXT NOT NULL, project_id TEXT NOT NULL,
      author_id TEXT NOT NULL, card_id TEXT NOT NULL, expected_revision INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('accepted','stopped')), PRIMARY KEY(workspace_id, mutation_id));`);
}

const select = `SELECT request.*, card.title AS card_title, author.display_name AS author_name, decider.display_name AS decided_by_name
  FROM team_card_change_requests AS request
  JOIN cards AS card ON card.id=request.card_id AND card.project_id=request.project_id AND card.archived_at IS NULL
  JOIN team_members AS author ON author.id=request.author_id
  LEFT JOIN team_members AS decider ON decider.id=request.decided_by`;

const shown = (row: Row, mayRead: boolean): TeamCardChangeRequest => ({ id: row.id, cardId: row.card_id, cardTitle: safeArchiveTitle(row.card_title),
  authorId: row.author_id, authorName: row.author_name, replyId: row.reply_id,
  change: row.protected && !mayRead ? null : JSON.parse(row.change_json) as TeamCardChange, reason: row.reason, status: row.status,
  createdAt: row.created_at, decidedAt: row.decided_at, decidedByName: row.decided_by_name, decisionReason: row.decision_reason });

function sameAccount(actor: TeamMember, { workspaceId, expectedMemberId }: ArchiveScope): TeamMember {
  if (actor.workspaceId !== workspaceId || actor.id !== expectedMemberId) throw Error(DENIED);
  return actor;
}

const mayDecide = (db: Database.Database, { id, role }: TeamMember, projectId: string) => (role === 'owner' || role === 'admin') &&
  (['manage_task', 'accept_plan'] as const).every(right => teamMemberHasProjectCapability(db, id, projectId, right));

function openCard(store: StudioStore, projectId: string, cardId: string): { card: Card; revision: number } {
  const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id=? AND project_id=? AND archived_at IS NULL')
    .pluck().get(cardId, projectId) as number | undefined;
  if (revision === undefined) throw Error(TEAM_CHANGE_GONE);
  return { card: store.card(cardId), revision };
}

/** What the change still does to the card as it is now. A passage that is gone, or nothing left to do, means that people look again. */
function remaining({ db }: StudioStore, card: Card, { text, old, title, mark, plan }: TeamCardChange) {
  if (plan?.columnId && !db.prepare('SELECT 1 FROM columns WHERE id=? AND project_id=?').get(plan.columnId, card.projectId)) throw Error(ARCHIVE_CHANGED);
  const description = text === undefined ? undefined : changedDescription(card.description, old, text);
  if (text !== undefined && (description === undefined || description === card.description)) throw Error(ARCHIVE_CHANGED);
  const open = { description, title: title === undefined || title.trim() === card.title.trim() ? undefined : title.trim(),
    mark: mark && isCardReference(db, card.id) !== (mark === 'info') ? mark : undefined, plan: plan && openPlan(card, plan) };
  if (Object.values(open).every(part => part === undefined)) throw Error(ARCHIVE_CHANGED);
  return open;
}

function list({ db }: StudioStore, credential: string, input: ArchiveScope): TeamCardChanges {
  const { workspaceId, projectId, expectedMemberId } = input;
  const actor = sameAccount(requireTeamProjectCapability(db, credential, projectId, 'read'), input);
  const mayRead = mayOpenDescriptions(db, actor.id, projectId);
  const rows = db.prepare(`${select} WHERE request.workspace_id=? AND request.project_id=?
    ORDER BY request.status='pending' DESC, request.created_at DESC, request.id DESC LIMIT ?`).all(workspaceId, projectId, TEAM_CHANGE_LIST + 1) as Row[];
  return { workspaceId, projectId, expectedMemberId, items: rows.slice(0, TEAM_CHANGE_LIST).map(row => shown(row, mayRead)),
    truncated: rows.length > TEAM_CHANGE_LIST, mayPropose: teamMemberHasProjectCapability(db, actor.id, projectId, 'propose_plan'),
    mayDecide: mayDecide(db, actor, projectId), mayRead };
}

const saved = (db: Database.Database, workspaceId: string, column: 'id' | 'submit_mutation_id' | 'decision_mutation_id', value: string) =>
  db.prepare(`${select} WHERE request.workspace_id=? AND request.${column}=?`).get(workspaceId, value) as Row | undefined;

function result(db: Database.Database, actor: TeamMember, row: Row, repeated: boolean): TeamCardChangeResult {
  return { item: shown(row, mayOpenDescriptions(db, actor.id, row.project_id)), revision: row.committed_revision, repeated,
    agentLaunch: row.status === 'accepted' && row.decided_by === actor.id ? teamAgentLaunch(db, actor.workspaceId, row.decision_mutation_id!) : null };
}

/** Whether the answer above this change was made from descriptions. It has to propose something for this card. */
function replyProtected(db: Database.Database, actor: TeamMember, projectId: string, replyId: string, cardId: string): boolean {
  const reply = db.prepare('SELECT body,cited_cards_json,protected_json,finding_json FROM team_manager_replies WHERE id=? AND workspace_id=? AND project_id=?')
    .get(replyId, actor.workspaceId, projectId) as Parameters<typeof visibleReply>[0] | undefined;
  if (reply?.protected_json && !mayOpenDescriptions(db, actor.id, projectId)) throw Error(DENIED);
  if (!reply || !visibleReply(reply, true).change?.cardIds.includes(cardId)) throw Error(TEAM_CHANGE_GONE);
  return reply.protected_json !== null;
}

type Delivery = Pick<StopTaskAppend, 'workspaceId' | 'projectId' | 'expectedMemberId' | 'cardId' | 'expectedRevision' | 'mutationId'>;
function appendOutcome(db: Database.Database, delivery: Delivery): TaskAppendOutcome | undefined {
  const { workspaceId, mutationId, expectedMemberId, projectId, cardId, expectedRevision } = delivery;
  const prior = db.prepare(`SELECT project_id, author_id, card_id, expected_revision, state FROM team_task_append_outcomes
    WHERE workspace_id=? AND mutation_id=?`).get(workspaceId, mutationId) as
    { project_id: string; author_id: string; card_id: string; expected_revision: number; state: TaskAppendOutcome } | undefined;
  if (prior && (prior.project_id !== projectId || prior.author_id !== expectedMemberId ||
    prior.card_id !== cardId || prior.expected_revision !== expectedRevision)) throw Error(ARCHIVE_CHANGED);
  return prior?.state;
}

function sealAppend(db: Database.Database, delivery: Delivery, state: TaskAppendOutcome) {
  const { workspaceId, mutationId, projectId, expectedMemberId, cardId, expectedRevision } = delivery;
  db.prepare(`INSERT INTO team_task_append_outcomes
    (workspace_id,mutation_id,project_id,author_id,card_id,expected_revision,state) VALUES (?,?,?,?,?,?,?)`)
    .run(workspaceId, mutationId, projectId, expectedMemberId, cardId, expectedRevision, state);
  return state;
}

/** Takes the same write lock as submit. A late retry can never overtake a confirmed stop. */
export function stopTaskAppend({ db }: StudioStore, credential: string, input: StopTaskAppend) {
  return db.transaction(() => {
    const { workspaceId, projectId, mutationId, cardId, expectedRevision } = input;
    const actor = sameAccount(requireArchiveManager(db, credential, projectId), input);
    if (!mayOpenDescriptions(db, actor.id, projectId)) throw Error(DENIED);
    const known = appendOutcome(db, input);
    if (known) return known;
    // Earlier accepted commands can exist without an outcome. An archived card still counts.
    const prior = db.prepare(`SELECT project_id, author_id, card_id, status, submit_json FROM team_card_change_requests
      WHERE workspace_id=? AND submit_mutation_id=?`).get(workspaceId, mutationId) as Row | undefined;
    if (prior) {
      const saved = JSON.parse(prior.submit_json) as unknown[];
      const task = saved[7];
      if (prior.project_id !== projectId || prior.author_id !== actor.id || prior.card_id !== cardId ||
        prior.status !== 'accepted' || saved[0] !== 'apply' || !validTaskTarget(task) ||
        task.id !== cardId || task.revision !== expectedRevision) throw Error(ARCHIVE_CHANGED);
      return sealAppend(db, input, 'accepted');
    }
    if (!db.prepare('SELECT 1 FROM cards WHERE id=? AND project_id=?').get(cardId, projectId)) throw Error(ARCHIVE_CHANGED);
    return sealAppend(db, input, 'stopped');
  }).immediate();
}

function submit(store: StudioStore, credential: string, input: Submitted, agentStarterAvailable: boolean): TeamCardChangeResult {
  const { db } = store;
  const { workspaceId, projectId, replyId, change, reason, expectedRevision, mutationId } = input, { cardId } = change;
  const actor = sameAccount(input.action === 'apply' ? requireArchiveManager(db, credential, projectId)
    : requireTeamProjectCapability(db, credential, projectId, 'propose_plan'), input);
  const task = input.action === 'apply' ? input.taskTarget : undefined;
  const command = JSON.stringify([input.action, projectId, replyId, change, reason, expectedRevision,
    input.action === 'apply' && input.expectedAutoStart, ...(task ? [task] : [])]);
  const prior = saved(db, workspaceId, 'submit_mutation_id', mutationId);
  const delivery = { workspaceId, mutationId, expectedMemberId: actor.id, projectId, cardId, expectedRevision };
  const outcome = appendOutcome(db, delivery);
  if (outcome && (outcome !== 'accepted' || !task || !prior)) throw Error(ARCHIVE_CHANGED);
  if (prior) {
    if (prior.author_id !== actor.id || prior.submit_json !== command) throw Error(ARCHIVE_CHANGED);
    return result(db, actor, prior, true);
  }
  let appended: string | undefined;
  if (task) {
    if (task.id !== cardId || task.revision !== expectedRevision || !change.text || Object.keys(change).length !== 2 ||
        input.action !== 'apply' || input.expectedAutoStart || replyId !== null) throw Error(TEAM_CHANGE_INVALID);
    appended = taskAddition(store, projectId, task, change.text, credential);
  }
  const guarded = !!task || replyId !== null && replyProtected(db, actor, projectId, replyId, cardId) || change.old !== undefined;
  if (guarded && !mayOpenDescriptions(db, actor.id, projectId)) throw Error(DENIED);
  const { card, revision } = openCard(store, projectId, cardId);
  if (revision !== expectedRevision) throw Error(ARCHIVE_CHANGED);
  remaining(store, card, change);
  if ([change.text, change.old, change.title, reason].some(written => written && withheldCardDescription(written))) throw Error(TEAM_CHANGE_SENSITIVE);
  if (db.prepare("SELECT count(*) FROM team_card_change_requests WHERE card_id=? AND status='pending'").pluck().get(cardId) as number >= PENDING)
    throw Error(TEAM_CHANGE_LIMIT);
  const id = randomUUID();
  db.prepare(`INSERT INTO team_card_change_requests (id,workspace_id,project_id,card_id,author_id,reply_id,change_json,protected,reason,status,
    created_at,submit_mutation_id,submit_json) VALUES (?,?,?,?,?,?,?,?,?,'pending',?,?,?)`).run(id, workspaceId, projectId, cardId, actor.id, replyId,
    JSON.stringify(change), Number(guarded), reason, new Date().toISOString(), mutationId, command);
  if (input.action === 'apply') accept(store, credential, actor, saved(db, workspaceId, 'id', id)!, input, command, agentStarterAvailable, appended);
  if (task) sealAppend(db, delivery, 'accepted');
  return result(db, actor, saved(db, workspaceId, 'id', id)!, false);
}

function close(db: Database.Database, actor: TeamMember, id: string, status: 'accepted' | 'rejected', reason: string | null, revision: number | null,
  mutationId: string, command: string) {
  db.prepare(`UPDATE team_card_change_requests SET status=?, decided_at=?, decided_by=?, decision_reason=?, decision_mutation_id=?, decision_json=?,
    committed_revision=? WHERE id=?`).run(status, new Date().toISOString(), actor.id, reason, mutationId, command, revision, id);
}

/** Every part goes through the same command that people use for it. The caller holds the transaction, so all of it counts or nothing. */
function accept(store: StudioStore, credential: string, actor: TeamMember, row: Row,
  { expectedRevision, expectedAutoStart, mutationId }: Extract<TeamCardChangeCommand, { action: 'apply' | 'accept' }>, command: string,
  agentStarterAvailable: boolean, appended?: string) {
  const { db } = store, change = JSON.parse(row.change_json) as TeamCardChange;
  const { workspaceId } = actor, { project_id: projectId, card_id: cardId } = row;
  // Nobody approves wording for a description that they may not read.
  if ((row.protected || change.text !== undefined) && !mayOpenDescriptions(db, actor.id, projectId)) throw Error(DENIED);
  if (!teamMemberHasProjectCapability(db, row.author_id, projectId, 'propose_plan')) throw Error(TEAM_CHANGE_AUTHOR);
  const { card, revision } = openCard(store, projectId, cardId);
  if (revision !== expectedRevision) throw Error(ARCHIVE_CHANGED);
  const { description, title, mark, plan } = remaining(store, card, change);
  if (expectedAutoStart && !plan?.columnId) throw Error(ARCHIVE_CHANGED);
  let at = revision;
  const next = () => ({ credential, projectId, cardId, expectedRevision: at, mutationId: randomUUID() });
  if (title !== undefined) at = setTeamCardTitle(store, { ...next(), title }).revision;
  if (description !== undefined) at = describe(store, actor, card, appended ?? description, at);
  if (mark) {
    const [preview] = teamCardReferences(store, credential, { action: 'preview', projectId, cardIds: [cardId] }).preview as [ReferencePreview];
    const stamp = mark === 'info' ? preview.stamp : db.prepare('SELECT stamp FROM card_references WHERE id=?').pluck().get(cardId) as string;
    teamCardReferences(store, credential, { action: mark === 'info' ? 'convert' : 'restore', projectId, cards: [{ id: cardId, stamp }], confirmed: true });
  }
  if (plan?.due !== undefined) at = setTeamCardPlanning(store, { ...next(), workspaceId, expectedMemberId: actor.id, plannedDueDate: plan.due,
    expectedPlannedDueDate: card.plannedDueDate ?? null, planningArea: card.planningArea ?? null, nextStep: card.nextStep ?? null }).revision;
  if (plan?.priority) at = setTeamCardPriority(store, { ...next(), workspaceId, expectedMemberId: actor.id, priority: plan.priority }).revision;
  // Last, because an agent may start there. Its launch is found again under the ID of this decision.
  if (plan?.columnId) at = moveTeamCard(store, { ...next(), columnId: plan.columnId, mutationId, expectedAutoStart, agentStarterAvailable }).revision;
  close(db, actor, row.id, 'accepted', null, at, mutationId, command);
}

/** The earlier wording joins the versions of the card, like after an approved shared draft. */
function describe(store: StudioStore, actor: TeamMember, card: Card, description: string, before: number): number {
  const { db } = store, { workspaceId } = actor;
  if (withheldCardDescription(card.description) || withheldCardDescription(description)) throw Error(TEAM_CHANGE_SENSITIVE);
  if (description.length > DESCRIPTION_MAX) throw Error(TEAM_CHANGE_INVALID);
  assertCardPlanningIdle(db, card.id);
  store.updateCard({ id: card.id, description });
  const revision = db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(card.id) as number;
  const mutationId = randomUUID(), now = new Date().toISOString();
  // The shared draft keeps its own authors: nothing of it was approved here.
  db.prepare(`INSERT INTO team_card_descriptions (workspace_id,mutation_id,project_id,card_id,actor_id,previous,draft_revision,committed_revision,created_at)
    SELECT ?,?,?,?,?,?,COALESCE(MAX(draft_revision),0),?,? FROM team_card_descriptions WHERE card_id=?`)
    .run(workspaceId, mutationId, card.projectId, card.id, actor.id, card.description, revision, now, card.id);
  db.prepare(`INSERT INTO team_card_commands (workspace_id,mutation_id,actor_id,project_id,card_id,command,payload_json,base_revision,committed_revision,created_at)
    VALUES (?,?,?,?,?,'card_description','{}',?,?,?)`).run(workspaceId, mutationId, actor.id, card.projectId, card.id, before, revision, now);
  return revision;
}

function decide(store: StudioStore, credential: string, input: Decided, agentStarterAvailable: boolean): TeamCardChangeResult {
  const { db } = store, { workspaceId, projectId, requestId, mutationId } = input;
  const actor = sameAccount(requireArchiveManager(db, credential, projectId), input);
  const command = JSON.stringify(input.action === 'accept' ? [input.action, input.expectedRevision, input.expectedAutoStart] : [input.action, input.reason]);
  const row = saved(db, workspaceId, 'id', requestId);
  if (!row || row.project_id !== projectId) throw Error(TEAM_CHANGE_GONE);
  if (row.decision_mutation_id === mutationId) {
    if (row.decided_by !== actor.id || row.decision_json !== command) throw Error(ARCHIVE_CHANGED);
    return result(db, actor, row, true);
  }
  if (row.status !== 'pending') throw Error(TEAM_CHANGE_DECIDED);
  if (input.action === 'accept') accept(store, credential, actor, row, input, command, agentStarterAvailable);
  else {
    if (row.protected && !mayOpenDescriptions(db, actor.id, projectId)) throw Error(DENIED);
    if (withheldCardDescription(input.reason)) throw Error(TEAM_CHANGE_SENSITIVE);
    close(db, actor, row.id, 'rejected', input.reason, null, mutationId, command);
  }
  return result(db, actor, saved(db, workspaceId, 'id', requestId)!, false);
}

export function handleTeamCardChange(store: StudioStore, credential: string, input: TeamCardChangeCommand, agentStarterAvailable: boolean): TeamCardChanges | TeamCardChangeResult {
  if (input.action === 'list') return store.db.transaction(() => list(store, credential, input))();
  return store.db.transaction(() => input.action === 'submit' || input.action === 'apply' ? submit(store, credential, input, agentStarterAvailable)
    : decide(store, credential, input, agentStarterAvailable)).immediate();
}
