import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { CARD_MESSAGE_LIMIT, CARD_TALK_LIMIT } from '../shared/card-conversation';
import type { CardConversation, CardConversationBlockCode, CardConversationKey, CardConversationTurn, CreateConversationCardInput, SendCardMessageInput, TakenBackCardMessage } from '../shared/card-conversation';
import { claudeRunArgs } from '../shared/agent-run-rights';
import { suggestedRunAgent } from '../shared/card-agent-choice';
import type { AgentPreset, Session, SessionState } from '../shared/types';
import { agentBrowserPolicy } from './agent-browser-policy';
import { agentCardMetadataEnabled } from './agent-card-metadata';
import { cardTextHash } from './card-messages';
import { cardAgentChoice } from './card-agent-choice';
import { cardWorkspace } from './card-workspace';
import { startsInOwnFolder } from './git-defaults';
import { assertPredecessorCode } from './predecessor-code';
import { cardStudio, studioPlace, usesStudio } from './roblox-studio';
import { waitingStart } from './start-waits';
import { claudeCommands } from './claude-commands';
import { claudeConversationSaved } from './claude-conversation';
import { keepsClaudeConversation } from './claude-jsonl';
import { refuseDuringSetup } from './claude-terminal';
import type { SessionRunner } from './cli';
import { directReviewRoute } from './direct-auto-review';
import { projectReport } from './local-session-report';
import { phaseRules } from './phase-rules';
import { codexWorkflowProfileArgs, projectCodexWorkflowAccess } from './project-agent-rights';
import { projectPauseRequested } from './project-pause';
import { queueKeepsAlone } from './queue-width';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { ASKED_IN_CONVERSATION, confirmTaskRevision } from './task-revisions';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { openWorkflowRound, workflowRoundGeneration } from './workflow-round-ledger';
import { localProject } from './worktree-basis';
import { basisSessionBlocker } from './worktree-basis-receipts';

const historyLimit = 20;
const stale = 'The card, agent or session changed. Refresh the conversation before sending.';
const blockedReasons: Record<CardConversationBlockCode, string> = {
  'runner-unavailable': 'The local agent runner is unavailable.',
  'card-archived': 'Restore this card before sending a message.',
  'agent-unavailable': 'Choose an enabled local agent with Codex or Claude Code.',
  'project-paused': 'Resume this project before sending a message.',
  'queue-or-workflow-active': 'Pause the project queue or workflow round first.',
  'interruption-unreviewed': 'Review the interrupted card run first.',
  'conflicting-session': 'Check the active sessions for this card before sending.',
  'workflow-required': 'Use the workflow controls for this run.',
  'run-unverified': 'The latest run must belong to this agent and checkout.',
  'worktree-changed': 'The original card worktree is no longer linked or its base changed.',
  'process-stopping': 'Waiting for the local process to stop.',
  'git-recording': 'Recording the Git result. Refresh in a few seconds.',
  'process-unavailable': 'The original local process is no longer available.',
  'terminal-check': 'Check the current task and interactive session directly in the terminal.',
  'input-unverified': 'This run has no verified input mode.',
  'unsupported-profile': 'Choose a profile with supported one-shot arguments.',
};
const approvalKeys = new WeakMap<Database.Database, Buffer>();
type Runner = Pick<SessionRunner, 'start' | 'send' | 'hasLiveProcess' | 'hasPendingSessionCapture'>;

// A crash between reserving a turn and delivering it leaves it uncertain. Never replay it.
const turnsTable = `CREATE TABLE IF NOT EXISTS card_conversation_turns (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    revision_id TEXT REFERENCES task_revisions(id) ON DELETE SET NULL,
    body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND ${CARD_TALK_LIMIT}),
    delivery TEXT NOT NULL CHECK(delivery IN ('started','submitted','prepared','uncertain')),
    created_at TEXT NOT NULL, context_hash TEXT, task_hash TEXT
  );`;

/** Earlier versions allowed shorter messages. SQLite only changes such a rule with a new table. */
function widenTurns(db: Database.Database): void {
  const saved = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='card_conversation_turns'").pluck().get() as string;
  if (saved.includes(`AND ${CARD_TALK_LIMIT})`)) return;
  const names = 'id, project_id, card_id, session_id, revision_id, body, delivery, created_at, context_hash, task_hash';
  db.transaction(() => {
    db.exec(`ALTER TABLE card_conversation_turns RENAME TO card_conversation_turns_before; ${turnsTable}
      INSERT INTO card_conversation_turns (rowid, ${names}) SELECT rowid, ${names} FROM card_conversation_turns_before ORDER BY rowid;
      DROP TABLE card_conversation_turns_before; CREATE INDEX IF NOT EXISTS idx_card_conversation ON card_conversation_turns(card_id);`);
  }).immediate();
}

export function installCardConversation(db: Database.Database): void {
  db.exec(`${turnsTable}
  CREATE INDEX IF NOT EXISTS idx_card_conversation ON card_conversation_turns(card_id);
  CREATE TABLE IF NOT EXISTS conversation_card_requests (
    request_id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL, fingerprint TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS card_waiting_messages (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND ${CARD_TALK_LIMIT}), created_at TEXT NOT NULL
  );`);
  const waiting = db.pragma('table_info(card_waiting_messages)') as Array<{ name: string }>;
  if (!waiting.some(column => column.name === 'scope_hash')) db.exec('ALTER TABLE card_waiting_messages ADD COLUMN scope_hash TEXT');
  // Older messages remain readable, but an unknown launch configuration cannot be reused.
  const columns = db.pragma('table_info(card_conversation_turns)') as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'context_hash')) db.exec('ALTER TABLE card_conversation_turns ADD COLUMN context_hash TEXT');
  // Which text the card had when the message was sent. Unknown for older messages.
  if (!columns.some(column => column.name === 'task_hash')) db.exec('ALTER TABLE card_conversation_turns ADD COLUMN task_hash TEXT');
  widenTurns(db);
  approvalKeys.set(db, randomBytes(32));
}

function message(value: unknown, limit = CARD_MESSAGE_LIMIT): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit
    || /[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value))
    throw new Error(`Enter 1–${limit} characters without control characters.`);
  const text = value.trim();
  assertSafeModelContext([{ field: 'Card message', text }]);
  if (suspiciousTeamPlanText(text)) throw new Error('Check the message for sensitive content before sending.');
  return text;
}

/** Saving the preview never runs an agent or activates a project queue. */
export function createConversationCard(store: StudioStore, input: CreateConversationCardInput) {
  if (!input || typeof input.projectId !== 'string' || typeof input.columnId !== 'string'
    || typeof input.requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input.requestId))
    throw new Error('Invalid card creation request.');
  const { projectId, columnId } = input;
  const requestId = input.requestId.toLowerCase();
  const description = message(input.text);
  const fingerprint = createHash('sha256').update(JSON.stringify([projectId, columnId, description])).digest('hex');
  return store.db.transaction(() => {
    if (!localProject(store, projectId)) throw new Error('Choose a local project.');
    const saved = store.db.prepare('SELECT fingerprint, card_id FROM conversation_card_requests WHERE request_id=?')
      .get(requestId) as { fingerprint: string; card_id: string | null } | undefined;
    if (saved) {
      if (saved.fingerprint !== fingerprint || !saved.card_id) throw new Error('This request has already been used.');
      return store.card(saved.card_id);
    }
    const column = store.column(columnId);
    if (column.projectId !== projectId || column.autoStart) throw new Error('Choose a manual column in the selected project.');
    if (store.projectQueue(projectId).state === 'running' || openWorkflowRound(store.db, projectId))
      throw new Error('Pause the project queue or workflow round first.');
    const title = description.split('\n', 1)[0]!.slice(0, 80).replace(/[\ud800-\udbff]$/, '').trim();
    const card = store.createCard({ projectId, columnId, title, description });
    store.db.prepare('INSERT INTO conversation_card_requests (request_id, project_id, card_id, fingerprint) VALUES (?,?,?,?)')
      .run(requestId, projectId, card.id, fingerprint);
    return card;
  }).immediate();
}

interface Source {
  id: string;
  agentId: string;
  state: SessionState;
  startedAt: string;
  path: string | null;
  ephemeral: number;
  thread: string | null;
  origin: string | null;
  kind: string | null;
  mode: string | null;
  scope: string | null;
  delivery: string | null;
  profileArgs: number | null;
  revision: number | null;
  finalized: string | null;
  interrupted: string | null;
  reply: string | null;
  replyAt: string | null;
}

function source(store: StudioStore, key: CardConversationKey, reservedId?: string) {
  // Never read sessions.output, JSONL or command logs into a conversation. A finished review is no work to go on with.
  return store.db.prepare(`SELECT s.id, s.agent_id agentId, s.state, s.started_at startedAt,
    s.worktree_path path, s.codex_ephemeral ephemeral, s.codex_thread_id thread,
    o.origin, e.agent_kind kind, e.mode, e.git_scope scope, e.prompt_delivery delivery,
    e.profile_argument_count profileArgs, c.content_revision revision, f.session_id finalized, s.interrupted_at interrupted, r.message reply,
    CASE WHEN r.message IS NOT NULL THEN s.ended_at END replyAt
    FROM sessions s LEFT JOIN session_usage_origins o ON o.session_id=s.id
    LEFT JOIN session_run_evidence e ON e.session_id=s.id
    LEFT JOIN session_card_revisions c ON c.session_id=s.id AND c.card_id=s.card_id
    LEFT JOIN session_finalizations f ON f.session_id=s.id
    LEFT JOIN session_local_reports r ON r.session_id=s.id AND s.state='exited' AND s.exit_code=0
      AND s.ended_at IS NOT NULL AND e.mode='one-shot' AND (e.agent_kind='claude' OR e.agent_kind='codex' AND s.codex_ephemeral=1)
    WHERE s.card_id=? AND s.project_id=? AND s.id<>?
      AND (s.state='running' OR s.id NOT IN (SELECT session_id FROM queue_review_launches)) ORDER BY s.started_at DESC,s.rowid DESC LIMIT 1`)
    .get(key.cardId, key.projectId, reservedId ?? '') as Source | undefined;
}

const waitingMessage = (store: StudioStore, cardId: string) => store.db.prepare(`SELECT body text, created_at createdAt, session_id sessionId, scope_hash scopeHash
  FROM card_waiting_messages WHERE card_id=?`).get(cardId) as { text: string; createdAt: string; sessionId: string; scopeHash: string | null } | undefined;

const talks = (agent: AgentPreset): boolean => agent.kind === 'codex' || agent.kind === 'claude';

/** The saved conversation of Claude Code on this card and in this folder. A run that ended before it began to work leaves it as it was.
 * `moved`: since then the folder has got a newer version of the project. */
function savedConversation(store: StudioStore, key: CardConversationKey, agent: AgentPreset, latest: Source): { id: string; moved: boolean } | null {
  if (agent.kind !== 'claude' || !keepsClaudeConversation(agent.args)) return null;
  const runs = store.db.prepare(`SELECT s.id, s.agent_id agentId, s.worktree_path path, s.codex_thread_id conversation, s.state FROM sessions s
    WHERE s.card_id=? AND s.project_id=? AND s.started_at<=? AND s.id NOT IN (SELECT session_id FROM queue_review_launches) ORDER BY s.started_at DESC,s.rowid DESC LIMIT 10`)
    .all(key.cardId, key.projectId, latest.startedAt) as Array<Pick<Source, 'id' | 'agentId' | 'path' | 'state'> & { conversation: string | null }>;
  for (const run of runs) {
    if (run.agentId !== agent.id || run.path !== latest.path) return null;
    if (run.conversation) return claudeConversationSaved(run.conversation) ? { id: run.conversation, moved: basisSessionBlocker(store, run.id) !== null } : null;
    if (run.state === 'exited') return null;
  }
  return null;
}

function inspect(store: StudioStore, runner: Runner | null, key: CardConversationKey,
  reservation?: { sessionId: string; creatingTree: boolean }) {
  if (!key || typeof key.cardId !== 'string' || typeof key.projectId !== 'string' || typeof key.agentId !== 'string')
    throw new Error('Invalid card conversation.');
  const card = store.card(key.cardId);
  const { projectId, id: cardId } = card;
  if (projectId !== key.projectId || !localProject(store, projectId)) throw new Error('Choose a local card in the selected project.');
  const column = store.column(card.columnId);
  const latest = source(store, key, reservation?.sessionId);
  const choice = cardAgentChoice(store.db, cardId);
  const agents = store.agents();
  const agentId = key.agentId || latest?.agentId || suggestedRunAgent(choice?.agentId ?? column.agentId, agents,
    choice || column.agentId ? [] : store.db.prepare('SELECT agent_id agentId, started_at startedAt FROM sessions WHERE project_id=? ORDER BY started_at DESC LIMIT 200')
      .all(projectId) as { agentId: string; startedAt: string }[]);
  const agent = agents.find(profile => profile.id === agentId);
  const tree = store.cardWorktree(cardId);
  const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
  const pending = store.db.prepare(`SELECT id FROM task_revisions WHERE card_id=? AND project_id=?
    AND committed_content_revision=? AND delivery='prepared' ORDER BY revision_number DESC LIMIT 1`)
    .pluck().get(cardId, projectId, revision) as string | undefined;
  const last = store.db.prepare('SELECT id FROM card_conversation_turns WHERE card_id=? ORDER BY rowid DESC LIMIT 1')
    .pluck().get(cardId);
  const access = agent?.kind === 'claude' ? 'workspace' : projectCodexWorkflowAccess(store, projectId).mode;
  const onlyReads = phaseRules(store, column.id).access === 'read-only';
  const checkout = (latest ? latest.path : startsInOwnFolder(store, cardId)) ? 'worktree' : 'project';
  const sessionId = latest?.id ?? null;
  const workflow = latest && latest.origin !== 'direct' && store.workflowForSession(latest.id);
  // A workflow that is done, ended or waits for the person starts nothing by itself. Until then only it decides about this card.
  const routed = Boolean(store.db.prepare(`SELECT 1 FROM workflows w WHERE w.project_id=@projectId AND (w.state='running' AND EXISTS(
      SELECT 1 FROM json_each(w.card_ids_json) c WHERE c.value=@cardId) OR w.state='draft' AND w.id=@own) LIMIT 1`)
    .get({ projectId, cardId, own: workflow ? workflow.id : '' }));
  const readOnly = workflow && store.workflow(workflow.id).steps[workflow.stepIndex]?.qualityReview;
  const live = latest?.state === 'running';
  const terminal = live && (latest.mode === 'interactive' || latest.mode === 'resume');
  const waiting = waitingMessage(store, cardId);
  const view: Omit<CardConversation, 'turns' | 'truncated' | 'opening'> = {
    projectId, cardId, agentId, sessionId, checkout, pendingRevisionId: pending ?? null,
    access: readOnly || onlyReads && (!live || !terminal && agent?.kind === 'claude') ? 'read-only' : terminal ? 'terminal' : access,
    latestReply: projectReport(latest?.reply) ?? null, latestReplyAt: latest?.replyAt ?? null, remembers: false, interrupted: false,
    waiting: waiting ? { text: waiting.text, createdAt: waiting.createdAt } : null,
    route: !latest ? 'start' : !live ? 'continue' : terminal ? 'interactive' : agent?.kind === 'claude' ? 'wait' : 'prepare',
    blockedCode: null, blockedReason: null, token: '',
  };
  if (!runner) view.blockedCode = 'runner-unavailable';
  else if (card.archivedAt) view.blockedCode = 'card-archived';
  else if (!agent?.enabled || !talks(agent)) view.blockedCode = 'agent-unavailable';
  else if (projectPauseRequested(store, projectId)) view.blockedCode = 'project-paused';
  else if (openWorkflowRound(store.db, projectId) || !live && !reservation && queueKeepsAlone(store, projectId)) view.blockedCode = 'queue-or-workflow-active';
  else if (routed) view.blockedCode = 'workflow-required';
  // Claude Code goes on in its conversation and is told about the interruption. Like the start button, that waits for nothing.
  else if (agent.kind === 'codex' && store.db.prepare(`SELECT 1 FROM sessions WHERE card_id=? AND interrupted_at IS NOT NULL
    AND interruption_reviewed_at IS NULL LIMIT 1`).get(cardId)) view.blockedCode = 'interruption-unreviewed';
  else if (store.db.prepare(`SELECT 1 FROM sessions WHERE card_id=? AND state='running'
    AND id<>? AND id<>? LIMIT 1`).get(cardId, sessionId ?? '', reservation?.sessionId ?? ''))
    view.blockedCode = 'conflicting-session';
  else if (latest) {
    if (!latest.origin || latest.agentId !== agentId || latest.kind !== agent.kind || latest.scope !== (latest.path ? 'card-worktree' : 'project'))
      view.blockedCode = 'run-unverified';
    else if (latest.path && (!tree || tree.path !== latest.path || tree.projectId !== projectId || tree.createdAt > latest.startedAt
      || agent.kind === 'codex' && basisSessionBlocker(store, latest.id))) view.blockedCode = 'worktree-changed';
    else if (!live && runner.hasPendingSessionCapture(latest.id))
      view.blockedCode = runner.hasLiveProcess(latest.id) ? 'process-stopping' : 'git-recording';
    else if (live && (latest.finalized || !runner.hasLiveProcess(latest.id))) view.blockedCode = 'process-unavailable';
    else if (terminal && (latest.ephemeral || latest.profileArgs !== 0 || latest.revision !== revision
      || (latest.mode === 'resume' && (!latest.thread || latest.delivery !== 'resume'))))
      view.blockedCode = 'terminal-check';
    else if (live && !terminal && (latest.mode !== 'one-shot' || !latest.ephemeral && agent.kind === 'codex' || latest.delivery !== 'argv'))
      view.blockedCode = 'input-unverified';
  }
  if (!view.blockedCode && !live && agent) {
    // Fail before creating a worktree or reserving a session for an incompatible profile.
    try { (agent.kind === 'claude' ? claudeRunArgs : codexWorkflowProfileArgs)(agent.args); }
    catch { view.blockedCode = 'unsupported-profile'; }
  }
  if (view.blockedCode) {
    view.route = 'blocked';
    view.blockedReason = blockedReasons[view.blockedCode];
  }
  const conversation = view.route === 'continue' && agent && latest ? savedConversation(store, key, agent, latest) : null;
  view.remembers = conversation !== null;
  view.interrupted = view.route === 'continue' && agent?.kind === 'claude' && Boolean(latest?.interrupted);
  // A preset ID can outlive a change of executable, model, arguments or project access.
  // Only keep a fingerprint of that context on the local turn, never the command line.
  const game = cardStudio(store.db, { projectId, cardId }).uses ? studioPlace(store.db, projectId) : null;
  const contextHash = createHash('sha256').update(JSON.stringify([agent, store.project(projectId).path,
    column.agentId === agentId ? [column.model, column.effort] : null, agent?.kind === 'claude' ? claudeCommands(store.db, projectId).allowed : access,
    agentBrowserPolicy(store, projectId), agentCardMetadataEnabled(store, projectId),
    ...(choice ? [choice] : []), ...(game ? [[game.key, agent && usesStudio(store, cardId, agent)]] : [])])).digest('hex');
  // A delayed message can cross a run boundary, but never a change of destination or access.
  // Exclude the live state and reply, which naturally change when the original run finishes.
  const waitScope = createHash('sha256').update(JSON.stringify([projectId, cardId, sessionId, agentId, revision,
    column.id, contextHash, checkout, latest?.path, tree?.path, view.access, onlyReads,
    cardWorkspace(store.db, cardId), workflowRoundGeneration(store.db, projectId), directReviewRoute(store, projectId)])).digest('hex');
  view.destinationToken = createHmac('sha256', approvalKeys.get(store.db)!).update(waitScope).digest('hex');
  if (waiting && view.waiting) {
    view.waiting.sessionId = waiting.sessionId;
    view.waiting.matches = sessionId === waiting.sessionId && waitScope === waiting.scopeHash;
  }
  // A first launch can create its own worktree between this check and the final
  // check before spawn. All subsequent launches are bound to its exact record.
  view.token = createHmac('sha256', approvalKeys.get(store.db)!).update(JSON.stringify([card, revision, column,
    contextHash, latest, reservation?.creatingTree ? null : tree, last, pending, view.route, cardWorkspace(store.db, cardId),
    workflowRoundGeneration(store.db, projectId), directReviewRoute(store, projectId), conversation, onlyReads])).digest('hex');
  return { view, card, latest, revision, tree, contextHash, conversation, waitScope };
}

function history(store: StudioStore, view: ReturnType<typeof inspect>['view']) {
  const turns = store.db.prepare(`SELECT t.id, t.body text, t.created_at createdAt, s.id sessionId, s.agent_id agentId, CASE WHEN s.interrupted_at IS NULL THEN s.state ELSE 'interrupted' END state,
    t.revision_id revisionId, CASE WHEN t.delivery<>'prepared' THEN t.delivery
      WHEN r.delivery='included' AND s.id IS NOT NULL THEN 'included'
      WHEN r.delivery='submitted' THEN 'submitted'
      WHEN r.delivery IN ('submitting','uncertain') THEN 'uncertain'
      WHEN r.id=? THEN 'prepared' ELSE 'superseded' END delivery, m.message reply,
    CASE WHEN m.message IS NOT NULL THEN s.ended_at END replyAt
    FROM card_conversation_turns t
    LEFT JOIN task_revisions r ON r.id=t.revision_id AND r.card_id=t.card_id AND r.project_id=t.project_id
    LEFT JOIN sessions s ON s.id=coalesce(t.session_id,r.target_session_id) AND s.card_id=t.card_id AND s.project_id=t.project_id
    LEFT JOIN session_run_evidence e ON e.session_id=s.id
    LEFT JOIN session_local_reports m ON m.session_id=s.id AND t.delivery='started' AND s.state='exited' AND s.exit_code=0
      AND s.ended_at IS NOT NULL AND e.mode='one-shot' AND (e.agent_kind='claude' OR e.agent_kind='codex' AND s.codex_ephemeral=1)
    WHERE t.project_id=? AND t.card_id=? ORDER BY t.rowid DESC LIMIT ?`)
    .all(view.pendingRevisionId, view.projectId, view.cardId, historyLimit + 1) as CardConversationTurn[];
  const truncated = turns.length > historyLimit;
  if (truncated) turns.pop();
  for (const turn of turns) turn.reply = projectReport(turn.reply) ?? null;
  const first = truncated ? undefined : turns.at(-1)?.sessionId;
  const opening = first ? store.db.prepare(`SELECT m.message text, s.id sessionId, s.agent_id agentId, s.ended_at replyAt FROM sessions s JOIN session_local_reports m ON m.session_id=s.id
    WHERE s.card_id=? AND s.state='exited' AND s.rowid<(SELECT rowid FROM sessions WHERE id=?) AND s.id NOT IN (SELECT session_id FROM queue_review_launches)
    ORDER BY s.rowid DESC LIMIT 1`).get(view.cardId, first) as CardConversation['opening'] | undefined : undefined;
  const text = projectReport(opening?.text);
  return { turns: turns.reverse(), truncated, opening: opening && text ? { ...opening, text } : null };
}

export function cardConversation(store: StudioStore, runner: Runner | null, key: CardConversationKey): CardConversation {
  return store.db.transaction(() => {
    const { view } = inspect(store, runner, key);
    return { ...view, ...history(store, view) };
  })();
}

function check(input: SendCardMessageInput, current: ReturnType<typeof inspect>) {
  const { view } = current;
  if (view.route === 'blocked') throw new Error(view.blockedReason ?? stale);
  if (view.token !== input.token || view.route !== input.route || view.agentId !== input.agentId
    || (view.route !== 'start' && input.useWorktree !== (view.checkout === 'worktree'))) throw new Error(stale);
}

/** Only prior user messages in this checkout, oldest first. A report, tool output or raw PTY
 * transcript cannot become a new instruction or grant additional permissions. */
function earlierMessages(store: StudioStore, { card, latest, view, tree, contextHash, revision }: ReturnType<typeof inspect>): string[] {
  if (!latest) return [];
  const messages = store.db.prepare(`SELECT t.body FROM (
      SELECT rowid AS position,* FROM card_conversation_turns WHERE card_id=? AND project_id=? ORDER BY rowid DESC LIMIT ?
    ) t JOIN sessions s ON s.id=t.session_id AND s.card_id=t.card_id AND s.project_id=t.project_id
    JOIN session_card_revisions r ON r.session_id=s.id AND r.card_id=s.card_id
    WHERE t.context_hash=? AND t.delivery='started' AND s.agent_id=? AND s.worktree_path IS ? AND s.started_at>=?
      AND NOT EXISTS(SELECT 1 FROM worktree_basis_receipts WHERE session_id=s.id)
      AND s.state='exited' AND s.exit_code=0 AND r.content_revision=? ORDER BY t.position DESC LIMIT 5`).pluck()
    .all(card.id, card.projectId, historyLimit, contextHash, view.agentId, latest.path,
      latest.path ? tree!.createdAt : '', revision) as string[];
  let left = 2 * CARD_TALK_LIMIT;
  return messages.filter(body => (left -= body.length) >= 0).reverse();
}

export function sendCardMessage(store: StudioStore, runner: Runner, input: SendCardMessageInput): CardConversation {
  if (!input || typeof input.useWorktree !== 'boolean') throw new Error('Choose a checkout before sending.');
  const talk = (input.route === 'continue' || input.route === 'wait') && store.agent(input.agentId).kind === 'claude';
  const text = talk && typeof input.text === 'string' ? message(input.text.replace(/\r\n?/g, '\n').replaceAll('\t', '  '), CARD_TALK_LIMIT) : message(input.text);
  if (input.route === 'interactive' && (/[\n\u200b-\u200f\u2060-\u206f\ufeff]/.test(input.text) || /^[!/]/.test(text.normalize('NFKC'))))
    throw new Error('Enter one line of plain text without terminal commands.');
  const turnId = randomUUID();
  const reserve = (sessionId: string | null, revisionId: string | null, contextHash: string | null = null) => {
    const { title, description } = store.card(input.cardId);
    store.db.prepare(`INSERT INTO card_conversation_turns
      (id, project_id, card_id, session_id, revision_id, body, delivery, created_at, context_hash, task_hash) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(turnId, input.projectId, input.cardId, sessionId, revisionId, text, revisionId ? 'prepared' : 'uncertain',
        new Date().toISOString(), contextHash, cardTextHash(title, description));
    // A waiting message that starts its run is no longer waiting, also when the app ends right now.
    if (sessionId) store.db.prepare('DELETE FROM card_waiting_messages WHERE card_id=? AND body=?').run(input.cardId, text);
  };
  const current = store.db.transaction(() => {
    const checked = inspect(store, runner, input);
    check(input, checked);
    const { card, revision, view } = checked;
    if (view.route === 'prepare') {
      const description = [card.description, 'Requested change:\n' + text].filter(Boolean).join('\n\n');
      if (description.length > 6000) throw new Error('The saved description and change exceed 6000 characters. Edit the task revision instead.');
      assertSafeModelContext([{ field: 'Title', text: card.title }, { field: 'Description', text: description }]);
      const updated = confirmTaskRevision(store, { projectId: card.projectId, cardId: card.id, title: card.title, description,
        reason: ASKED_IN_CONVERSATION, expectedContentRevision: revision });
      // The description only gained this wish. Earlier messages still belong to it.
      store.db.prepare('UPDATE card_conversation_turns SET task_hash=? WHERE card_id=? AND task_hash=?')
        .run(cardTextHash(card.title, description), card.id, cardTextHash(card.title, card.description));
      reserve(null, updated.revisions[0]!.id);
    } else if (view.route === 'wait') {
      if (view.waiting && !view.waiting.matches) throw new Error(stale);
      const body = [view.waiting?.text, text].filter(Boolean).join('\n\n');
      if (body.length > CARD_TALK_LIMIT) throw new Error(`Together the waiting messages exceed ${CARD_TALK_LIMIT} characters. Take them back and shorten them.`);
      store.db.prepare(`INSERT INTO card_waiting_messages (card_id, project_id, session_id, body, created_at, scope_hash) VALUES (?,?,?,?,?,?)
        ON CONFLICT(card_id) DO UPDATE SET session_id=excluded.session_id, body=excluded.body, created_at=excluded.created_at, scope_hash=excluded.scope_hash`)
        .run(card.id, card.projectId, view.sessionId, body, new Date().toISOString(), checked.waitScope);
    } else if (view.route === 'interactive') {
      refuseDuringSetup(store.db, view.sessionId!);
      reserve(view.sessionId, null);
    }
    return checked;
  }).immediate();
  if (current.view.route === 'wait') return cardConversation(store, runner, input);
  if (current.view.route === 'interactive') {
    try { runner.send({ sessionId: current.view.sessionId!, text }); }
    catch { throw new Error('Delivery is uncertain. Check the terminal before sending another message.'); }
  } else if (current.view.route !== 'prepare') {
    if (waitingStart(store, input.cardId)) throw new Error('Diese Karte wartet bereits auf einen freien Platz. Prüfe den Start in der Karte.');
    if (cardStudio(store.db, input).uses && !usesStudio(store, input.cardId, store.agent(input.agentId)))
      throw new Error('Der Agent hat keinen Zugriff auf Roblox Studio. Prüfe die Agentenwahl oder schalte Studio für diese Karte aus.');
    assertPredecessorCode(store, input.cardId, input.useWorktree);
    runner.start({ cardId: input.cardId, agentId: input.agentId, prompt: text, mode: 'one-shot', directCardStart: true,
      ...(input.expectedStudioKey !== undefined && { expectedStudioKey: input.expectedStudioKey }),
      // The conversation holds everything that came before.
      ...(current.conversation ? { conversation: { ...current.conversation, message: true, cutOff: current.view.interrupted } } : { earlier: earlierMessages(store, current) }), useWorktree: input.useWorktree,
      beforePlanSpawn: sessionId => store.db.transaction(() => {
        // Worktree preparation can take time. Revalidate the original binding
        // without counting the very session that the runner just reserved.
        const fresh = inspect(store, runner, input, { sessionId, creatingTree: !current.tree && input.useWorktree });
        check(input, fresh);
        const reserved = source(store, input);
        if (reserved?.id !== sessionId || reserved.state !== 'running' || reserved.agentId !== input.agentId
          || reserved.revision !== current.revision || Boolean(reserved.path) !== input.useWorktree
          || (reserved.path && reserved.path !== fresh.tree?.path)) throw new Error(stale);
        reserve(sessionId, null, fresh.contextHash);
        // The person has seen the interruption here and goes on. It is no longer an open decision.
        if (fresh.view.interrupted) store.db.prepare('UPDATE sessions SET interruption_reviewed_at=? WHERE id=? AND interruption_reviewed_at IS NULL').run(new Date().toISOString(), fresh.latest!.id);
      }).immediate() });
  }
  if (current.view.route !== 'prepare') {
    store.db.prepare(`UPDATE card_conversation_turns SET delivery=? WHERE id=? AND delivery='uncertain'`)
      .run(current.view.route === 'interactive' ? 'submitted' : 'started', turnId);
  }
  return cardConversation(store, runner, input);
}

/** A person who stopped the run decides again about the message that waited for it, and so does the person after a failure. */
export function messageWaitsFor(store: StudioStore, session: Session): boolean {
  return session.state === 'exited' && session.exitCode === 0 && waitingMessage(store, session.cardId)?.sessionId === session.id;
}

export function sendWaitingMessage(store: StudioStore, runner: Runner, session: Session): CardConversation | null {
  if (!messageWaitsFor(store, session)) return null;
  const { route, token, checkout, projectId, cardId, agentId, sessionId, waiting } = cardConversation(store, runner,
    { projectId: session.projectId, cardId: session.cardId, agentId: session.agentId });
  if (route !== 'continue' || sessionId !== session.id || !waiting?.matches) return null;
  return sendCardMessage(store, runner, { projectId, cardId, agentId, route, token, text: waiting.text, useWorktree: checkout === 'worktree' });
}

/** Before it is sent, a waiting message belongs to the person who wrote it. */
export function takeBackCardMessage(store: StudioStore, runner: Runner | null,
  key: CardConversationKey & { expectedText?: string; expectedSessionId?: string }): TakenBackCardMessage {
  return store.db.transaction(() => {
    const { view } = inspect(store, runner, key);
    const waiting = waitingMessage(store, view.cardId);
    if ((key.expectedText !== undefined && key.expectedText !== waiting?.text) ||
        (key.expectedSessionId !== undefined && key.expectedSessionId !== waiting?.sessionId)) throw Error(stale);
    const text = waiting?.text ?? null;
    store.db.prepare('DELETE FROM card_waiting_messages WHERE card_id=?').run(view.cardId);
    return { text, conversation: { ...view, waiting: null, ...history(store, view) } };
  }).immediate();
}
