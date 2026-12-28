import { MAX_CHANGE_CARDS, type CardChange, type CardPlan } from './card-change';
import { validTaskTarget, type TaskTarget } from './starter-pack';
import { CARD_PRIORITIES } from './card-metadata';
import { validCalendarDate } from './card-schedule';
import { revision, scopeKeys, time, type ArchiveScope } from './team-card-archive';
import { TEAM_AGENT_UNRELEASED } from './team-card-agent';
import { validManagerId } from './team-manager-check-validation';
import { TEAM_PHASE_APPROVAL } from './team-phase-rules';
import type { CardPriority } from './types';

export const TEAM_CHANGE_INVALID = 'Invalid team card change.';
export const TEAM_CHANGE_GONE = 'Team card change is unavailable.';
export const TEAM_CHANGE_DECIDED = 'Team card change was already decided.';
export const TEAM_CHANGE_LIMIT = 'Too many pending team card changes.';
export const TEAM_CHANGE_SENSITIVE = 'Team card change contains sensitive content.';
export const TEAM_CHANGE_AUTHOR = 'The proposing member no longer has planning rights.';
/** The reasons that a team server names. Anything else means that the card is not like this any more. */
export const TEAM_CHANGE_REFUSED = [TEAM_CHANGE_GONE, TEAM_CHANGE_DECIDED, TEAM_CHANGE_LIMIT, TEAM_CHANGE_SENSITIVE, TEAM_CHANGE_AUTHOR,
  TEAM_AGENT_UNRELEASED, TEAM_PHASE_APPROVAL];
export const TEAM_CHANGE_TEXT = 8_000, TEAM_CHANGE_REASON = 500, TEAM_CHANGE_LIST = 200;
const TITLE = 160;

/** One change to one shared card. Wording and title go together, a mark and a plan each stand alone. */
export interface TeamCardChange {
  cardId: string;
  /** Joins the end of the description, or takes the place of `old`. Empty only to remove that passage. */
  text?: string;
  old?: string;
  title?: string;
  mark?: 'info' | 'task';
  plan?: CardPlan;
}
export interface TeamCardChangeProposal extends ArchiveScope {
  /** The manager answer below which this change stands. */ replyId: string | null;
  change: TeamCardChange; reason: string; expectedRevision: number; mutationId: string;
}
export type TeamCardChangeCommand = ({ action: 'list' } & ArchiveScope) | ({ action: 'submit' } & TeamCardChangeProposal)
  /** `expectedAutoStart` is what the person saw about the column that would receive the card. */
  | ({ action: 'apply'; expectedAutoStart: boolean; taskTarget?: TaskTarget } & TeamCardChangeProposal)
  | ({ action: 'accept'; requestId: string; expectedRevision: number; expectedAutoStart: boolean; mutationId: string } & ArchiveScope)
  | ({ action: 'reject'; requestId: string; reason: string; mutationId: string } & ArchiveScope);
/** What the manager proposes below its answer. `body` is the new wording. */
export type ManagerCardChange = CardChange & { body: string };

/** Everything that writes. */
export type TeamCardChangeDecision = Exclude<TeamCardChangeCommand, { action: 'list' }>;

export interface TeamCardChangeRequest {
  id: string; cardId: string; cardTitle: string; authorId: string; authorName: string; replyId: string | null;
  /** Null for a member who may not read the description that this change was made from. */
  change: TeamCardChange | null;
  reason: string; status: 'pending' | 'accepted' | 'rejected'; createdAt: string;
  decidedAt: string | null; decidedByName: string | null; decisionReason: string | null;
}
export interface TeamCardChanges extends ArchiveScope {
  items: TeamCardChangeRequest[]; truncated: boolean;
  /** What this member may do at the moment. Comparing wording needs the right to read descriptions. */
  mayPropose: boolean; mayDecide: boolean; mayRead: boolean;
}
export interface TeamCardChangeResult {
  item: TeamCardChangeRequest;
  /** The card after an accepted change. */ revision: number | null;
  repeated: boolean;
  agentLaunch: { state: 'pending' | 'dispatching' | 'started' | 'failed'; agentId: string; sessionId: string | null } | null;
}

/** Reconcile the original delivery without sending any part of the task a second time. */
export type StopTaskAppend = ArchiveScope & { action: 'stopAppend'; confirmed: true; cardId: string; expectedRevision: number; mutationId: string };
export type TaskAppendOutcome = 'accepted' | 'stopped';

const refuse = (): never => { throw Error(TEAM_CHANGE_INVALID); };
function fields(value: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || keys.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !keys.includes(key) && !optional.includes(key))) return refuse();
  return value as Record<string, unknown>;
}
const id = (value: unknown): string => validManagerId(value) ? value : refuse();
const flag = (value: unknown): boolean => typeof value === 'boolean' ? value : refuse();
const number = (value: unknown): number => revision(value) ? value : refuse();
const maybe = <T>(value: unknown, read: (value: unknown) => T): T | null => value === null ? null : read(value);
const line = (max: number) => (value: unknown): string =>
  typeof value === 'string' && value.trim() && value.length <= max && !/[\x00-\x1f\x7f]/.test(value) ? value : refuse();
/** A reason is written in a field of several lines. */
const words = (max: number) => (value: unknown): string => typeof value === 'string' && value.trim() ? body(max)(value) : refuse();
const body = (max: number) => (value: unknown): string =>
  typeof value === 'string' && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) ? value : refuse();
const stamp = (value: unknown): string => time(value) ? value : refuse();
const scope = ({ workspaceId, projectId, expectedMemberId }: Record<string, unknown>): ArchiveScope =>
  ({ workspaceId: id(workspaceId), projectId: id(projectId), expectedMemberId: id(expectedMemberId) });

export function checkedStopTaskAppend(value: unknown): StopTaskAppend {
  const row = fields(value, [...scopeKeys, 'action', 'confirmed', 'cardId', 'expectedRevision', 'mutationId']);
  if (row.action !== 'stopAppend' || row.confirmed !== true) return refuse();
  return { ...scope(row), action: 'stopAppend', confirmed: true, cardId: id(row.cardId),
    expectedRevision: number(row.expectedRevision), mutationId: id(row.mutationId) };
}

export function checkedAppendOutcome(value: unknown, command: StopTaskAppend): TaskAppendOutcome {
  const row = fields(value, [...Object.keys(command), 'state']);
  if (Object.entries(command).some(([key, item]) => row[key] !== item) ||
      row.state !== 'accepted' && row.state !== 'stopped') return refuse();
  return row.state;
}

function plan(value: unknown): CardPlan {
  const { columnId, due, priority } = fields(value, [], ['columnId', 'due', 'priority']);
  const result: CardPlan = { ...(columnId !== undefined && { columnId: id(columnId) }),
    ...(due !== undefined && { due: maybe(due, day => typeof day === 'string' && validCalendarDate(day) ? day : refuse()) }),
    ...(priority !== undefined && { priority: CARD_PRIORITIES.some(item => item.value === priority) ? priority as CardPriority : refuse() }) };
  return Object.keys(result).length ? result : refuse();
}

export function checkedCardChange(value: unknown): TeamCardChange {
  const row = fields(value, ['cardId'], ['text', 'old', 'title', 'mark', 'plan']);
  const text = row.text === undefined ? undefined : body(TEAM_CHANGE_TEXT)(row.text);
  const old = row.old === undefined ? undefined : words(TEAM_CHANGE_TEXT)(row.old);
  const title = row.title === undefined ? undefined : line(TITLE)(row.title);
  const mark = row.mark === undefined || row.mark === 'info' || row.mark === 'task' ? row.mark : refuse();
  const wording = text !== undefined || title !== undefined;
  if (old !== undefined && text === undefined || text !== undefined && old === undefined && !text.trim() ||
      [wording, mark !== undefined, row.plan !== undefined].filter(Boolean).length !== 1) return refuse();
  return { cardId: id(row.cardId), ...(text !== undefined && { text }), ...(old !== undefined && { old }), ...(title !== undefined && { title }),
    ...(mark && { mark }), ...(row.plan !== undefined && { plan: plan(row.plan) }) };
}

/** The proposal for the one card that a person chose. Wording that found no place joins the end. */
export function changeForCard(cardId: string, { body: text, old, title, mark, plan: place }: ManagerCardChange): TeamCardChange {
  if (mark || place) return { cardId, ...(mark ? { mark } : { plan: place }) };
  return { cardId, ...((text || old !== undefined) && { text }), ...(old !== undefined && { old }), ...(title !== undefined && { title }) };
}

/** Everything in it can be submitted for each of its cards. */
export function checkedManagerChange(value: unknown): ManagerCardChange {
  const row = fields(value, ['cardIds', 'body'], ['old', 'title', 'mark', 'plan', 'unplaced', 'later']), { cardIds, unplaced, later } = row;
  if (!Array.isArray(cardIds) || !cardIds.length || cardIds.length > MAX_CHANGE_CARDS || new Set(cardIds).size !== cardIds.length ||
      [unplaced, later].some(flag => flag !== undefined && flag !== true)) return refuse();
  const change = { ...row, cardIds: cardIds.map(id), body: body(TEAM_CHANGE_TEXT)(row.body) } as ManagerCardChange;
  checkedCardChange(changeForCard(change.cardIds[0]!, change));
  return change;
}

/** Rebuilt on both sides of a team connection, so nothing travels that the command does not name. */
export function checkedChangeCommand(value: unknown): TeamCardChangeCommand {
  const action = value && typeof value === 'object' && 'action' in value ? value.action : undefined;
  const base = [...scopeKeys, 'action'];
  if (action === 'list') return { ...scope(fields(value, base)), action };
  if (action === 'submit' || action === 'apply') {
    const row = fields(value, [...base, 'replyId', 'change', 'reason', 'expectedRevision', 'mutationId', ...(action === 'apply' ? ['expectedAutoStart'] : [])],
      action === 'apply' ? ['taskTarget'] : []);
    const proposal = { ...scope(row), replyId: maybe(row.replyId, id), change: checkedCardChange(row.change),
      reason: words(TEAM_CHANGE_REASON)(row.reason), expectedRevision: number(row.expectedRevision), mutationId: id(row.mutationId) };
    if (action === 'submit') return { ...proposal, action };
    const taskTarget = row.taskTarget;
    if (taskTarget !== undefined && (!validTaskTarget(taskTarget) || taskTarget.id !== proposal.change.cardId ||
      taskTarget.revision !== proposal.expectedRevision || row.expectedAutoStart !== false || proposal.replyId !== null ||
      !proposal.change.text || Object.keys(proposal.change).length !== 2)) return refuse();
    return { ...proposal, action, expectedAutoStart: flag(row.expectedAutoStart), ...(taskTarget && { taskTarget }) };
  }
  if (action === 'accept') {
    const row = fields(value, [...base, 'requestId', 'expectedRevision', 'expectedAutoStart', 'mutationId']);
    return { ...scope(row), action, requestId: id(row.requestId), expectedRevision: number(row.expectedRevision),
      expectedAutoStart: flag(row.expectedAutoStart), mutationId: id(row.mutationId) };
  }
  if (action !== 'reject') return refuse();
  const row = fields(value, [...base, 'requestId', 'reason', 'mutationId']);
  return { ...scope(row), action, requestId: id(row.requestId), reason: words(TEAM_CHANGE_REASON)(row.reason), mutationId: id(row.mutationId) };
}

function item(value: unknown): TeamCardChangeRequest {
  const row = fields(value, ['id', 'cardId', 'cardTitle', 'authorId', 'authorName', 'replyId', 'change', 'reason', 'status', 'createdAt',
    'decidedAt', 'decidedByName', 'decisionReason']);
  const { status } = row, change = maybe(row.change, checkedCardChange), cardId = id(row.cardId);
  if (status !== 'pending' && status !== 'accepted' && status !== 'rejected' || change && change.cardId !== cardId) return refuse();
  return { id: id(row.id), cardId, cardTitle: line(200)(row.cardTitle), authorId: id(row.authorId), authorName: line(200)(row.authorName),
    replyId: maybe(row.replyId, id), change, reason: words(TEAM_CHANGE_REASON)(row.reason), status, createdAt: stamp(row.createdAt),
    decidedAt: maybe(row.decidedAt, stamp), decidedByName: maybe(row.decidedByName, line(200)),
    decisionReason: maybe(row.decisionReason, words(TEAM_CHANGE_REASON)) };
}

export function checkedChangeList(value: unknown, query: ArchiveScope): TeamCardChanges {
  const row = fields(value, [...scopeKeys, 'items', 'truncated', 'mayPropose', 'mayDecide', 'mayRead']), found = scope(row);
  if (found.workspaceId !== query.workspaceId || found.projectId !== query.projectId || found.expectedMemberId !== query.expectedMemberId ||
      !Array.isArray(row.items) || row.items.length > TEAM_CHANGE_LIST) return refuse();
  return { ...found, items: row.items.map(item), truncated: flag(row.truncated), mayPropose: flag(row.mayPropose),
    mayDecide: flag(row.mayDecide), mayRead: flag(row.mayRead) };
}

export function checkedChangeResult(value: unknown, command: TeamCardChangeDecision): TeamCardChangeResult {
  const row = fields(value, ['item', 'revision', 'repeated', 'agentLaunch']), saved = item(row.item), after = maybe(row.revision, number);
  const { action } = command, status = action === 'submit' ? 'pending' : action === 'reject' ? 'rejected' : 'accepted';
  // A repeated proposal may have been decided in the meantime.
  if (saved.status !== status && !(action === 'submit' && row.repeated === true) || (saved.status === 'accepted') !== (after !== null) ||
      ('change' in command ? saved.cardId !== command.change.cardId || saved.replyId !== command.replyId : saved.id !== command.requestId)) return refuse();
  return { item: saved, revision: after, repeated: flag(row.repeated), agentLaunch: maybe(row.agentLaunch, launch => {
    const { state, agentId, sessionId } = fields(launch, ['state', 'agentId', 'sessionId']);
    if (state !== 'pending' && state !== 'dispatching' && state !== 'started' && state !== 'failed') return refuse();
    return { state, agentId: line(200)(agentId), sessionId: maybe(sessionId, line(200)) };
  }) };
}
