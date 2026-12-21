import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { CardConversation, CardConversationBlockCode, CardConversationKey, CardConversationTurn, CreateConversationCardInput, SendCardMessageInput } from '../shared/card-conversation';
import type { SessionState } from '../shared/types';
import { agentBrowserPolicy } from './agent-browser-policy';
import { agentCardMetadataEnabled } from './agent-card-metadata';
import type { SessionRunner } from './cli';
import { directReviewRoute } from './direct-auto-review';
import { projectReport } from './local-session-report';
import { codexWorkflowProfileArgs, projectCodexWorkflowAccess } from './project-agent-rights';
import { projectPauseRequested } from './project-pause';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { confirmTaskRevision } from './task-revisions';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { openWorkflowRound, workflowRoundGeneration } from './workflow-round-ledger';
import { localProject } from './worktree-basis';
import { basisSessionBlocker } from './worktree-basis-receipts';

const historyLimit = 20;
const stale = 'The card, agent or session changed. Refresh the conversation before sending.';
const blockedReasons: Record<CardConversationBlockCode, string> = {
  'runner-unavailable': 'The local agent runner is unavailable.',
  'card-archived': 'Restore this card before sending a message.',
  'agent-unavailable': 'Choose an enabled local Codex agent.',
  'project-paused': 'Resume this project before sending a message.',
  'queue-or-workflow-active': 'Pause the project queue or workflow round first.',
  'interruption-unreviewed': 'Review the interrupted card run first.',
  'conflicting-session': 'Check the active sessions for this card before sending.',
  'workflow-required': 'Use the workflow controls for this run.',
  'run-unverified': 'The latest run must belong to this Codex agent and checkout.',
  'worktree-changed': 'The original card worktree is no longer linked or its base changed.',
  'process-stopping': 'Waiting for the local process to stop.',
  'git-recording': 'Recording the Git result. Refresh in a few seconds.',
  'process-unavailable': 'The original local process is no longer available.',
  'terminal-check': 'Check the current task and interactive session directly in the terminal.',
  'input-unverified': 'This run has no verified Codex input mode.',
  'unsupported-profile': 'Choose a Codex profile with supported one-shot arguments.',
};
const approvalKeys = new WeakMap<Database.Database, Buffer>();
type Runner = Pick<SessionRunner, 'start' | 'send' | 'hasLiveProcess' | 'hasPendingSessionCapture'>;

export function installCardConversation(db: Database.Database): void {
  // A crash between reserving a turn and delivering it leaves it uncertain. Never replay it.
  db.exec(`CREATE TABLE IF NOT EXISTS card_conversation_turns (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    revision_id TEXT REFERENCES task_revisions(id) ON DELETE SET NULL,
    body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1000),
    delivery TEXT NOT NULL CHECK(delivery IN ('started','submitted','prepared','uncertain')),
    created_at TEXT NOT NULL, context_hash TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_card_conversation ON card_conversation_turns(card_id);
  CREATE TABLE IF NOT EXISTS conversation_card_requests (
    request_id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL, fingerprint TEXT NOT NULL
  );`);
  // Older messages remain readable, but an unknown launch configuration cannot be reused.
  const columns = db.pragma('table_info(card_conversation_turns)') as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'context_hash')) db.exec('ALTER TABLE card_conversation_turns ADD COLUMN context_hash TEXT');
  approvalKeys.set(db, randomBytes(32));
}

function message(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000
    || /[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value))
    throw new Error('Enter 1–1000 characters without control characters.');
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
  reply: string | null;
}

function source(store: StudioStore, key: CardConversationKey, reservedId?: string) {
  // Never read sessions.output, JSONL or command logs into a conversation.
  return store.db.prepare(`SELECT s.id, s.agent_id agentId, s.state, s.started_at startedAt,
    s.worktree_path path, s.codex_ephemeral ephemeral, s.codex_thread_id thread,
    o.origin, e.agent_kind kind, e.mode, e.git_scope scope, e.prompt_delivery delivery,
    e.profile_argument_count profileArgs, c.content_revision revision, f.session_id finalized, r.message reply
    FROM sessions s LEFT JOIN session_usage_origins o ON o.session_id=s.id
    LEFT JOIN session_run_evidence e ON e.session_id=s.id
    LEFT JOIN session_card_revisions c ON c.session_id=s.id AND c.card_id=s.card_id
    LEFT JOIN session_finalizations f ON f.session_id=s.id
    LEFT JOIN session_local_reports r ON r.session_id=s.id AND s.state='exited' AND s.exit_code=0
      AND s.ended_at IS NOT NULL AND s.codex_ephemeral=1 AND e.agent_kind='codex' AND e.mode='one-shot'
    WHERE s.card_id=? AND s.project_id=? AND s.id<>? ORDER BY s.started_at DESC,s.rowid DESC LIMIT 1`)
    .get(key.cardId, key.projectId, reservedId ?? '') as Source | undefined;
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
  const agentId = key.agentId || latest?.agentId || column.agentId
    || store.agents().find(a => a.kind === 'codex' && a.enabled)?.id || '';
  const agent = agentId ? store.agent(agentId) : null;
  const tree = store.cardWorktree(cardId);
  const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
  const pending = store.db.prepare(`SELECT id FROM task_revisions WHERE card_id=? AND project_id=?
    AND committed_content_revision=? AND delivery='prepared' ORDER BY revision_number DESC LIMIT 1`)
    .pluck().get(cardId, projectId, revision) as string | undefined;
  const last = store.db.prepare('SELECT id FROM card_conversation_turns WHERE card_id=? ORDER BY rowid DESC LIMIT 1')
    .pluck().get(cardId);
  const access = projectCodexWorkflowAccess(store, projectId).mode;
  const checkout = latest ? (latest.path ? 'worktree' : 'project') : tree ? 'worktree' : 'project';
  const sessionId = latest?.id ?? null;
  const workflow = latest && latest.origin !== 'direct' && store.workflowForSession(latest.id);
  const readOnly = workflow && store.workflow(workflow.id).steps[workflow.stepIndex]?.qualityReview;
  const live = latest?.state === 'running';
  const terminal = live && (latest.mode === 'interactive' || latest.mode === 'resume');
  const view: Omit<CardConversation, 'turns' | 'truncated'> = {
    projectId, cardId, agentId, sessionId, checkout, pendingRevisionId: pending ?? null,
    access: readOnly ? 'read-only' : terminal ? 'terminal' : access,
    latestReply: projectReport(latest?.reply) ?? null,
    route: !latest ? 'start' : !live ? 'continue' : terminal ? 'interactive' : 'prepare',
    blockedCode: null, blockedReason: null, token: '',
  };
  if (!runner) view.blockedCode = 'runner-unavailable';
  else if (card.archivedAt) view.blockedCode = 'card-archived';
  else if (!agent?.enabled || agent.kind !== 'codex') view.blockedCode = 'agent-unavailable';
  else if (projectPauseRequested(store, projectId)) view.blockedCode = 'project-paused';
  else if (store.projectQueue(projectId).state === 'running' || openWorkflowRound(store.db, projectId))
    view.blockedCode = 'queue-or-workflow-active';
  else if (store.db.prepare(`SELECT 1 FROM sessions WHERE card_id=? AND interrupted_at IS NOT NULL
    AND interruption_reviewed_at IS NULL LIMIT 1`).get(cardId)) view.blockedCode = 'interruption-unreviewed';
  else if (store.db.prepare(`SELECT 1 FROM sessions WHERE card_id=? AND state='running'
    AND id<>? AND id<>? LIMIT 1`).get(cardId, sessionId ?? '', reservation?.sessionId ?? ''))
    view.blockedCode = 'conflicting-session';
  else if (latest) {
    if (latest.origin === 'workflow' || latest.origin === 'queue') view.blockedCode = 'workflow-required';
    else if (latest.origin !== 'direct' || latest.agentId !== agentId || latest.kind !== 'codex' || latest.scope !== (latest.path ? 'card-worktree' : 'project'))
      view.blockedCode = 'run-unverified';
    else if (latest.path && (!tree || tree.path !== latest.path || tree.projectId !== projectId || tree.createdAt > latest.startedAt
      || basisSessionBlocker(store, latest.id))) view.blockedCode = 'worktree-changed';
    else if (!live && runner.hasPendingSessionCapture(latest.id))
      view.blockedCode = runner.hasLiveProcess(latest.id) ? 'process-stopping' : 'git-recording';
    else if (live && (latest.finalized || !runner.hasLiveProcess(latest.id))) view.blockedCode = 'process-unavailable';
    else if (terminal && (latest.ephemeral || latest.profileArgs !== 0 || latest.revision !== revision
      || (latest.mode === 'resume' && (!latest.thread || latest.delivery !== 'resume'))))
      view.blockedCode = 'terminal-check';
    else if (live && !terminal && (latest.mode !== 'one-shot' || !latest.ephemeral || latest.delivery !== 'argv'))
      view.blockedCode = 'input-unverified';
  }
  if (!view.blockedCode && !live && agent) {
    // Fail before creating a worktree or reserving a session for an incompatible profile.
    try { codexWorkflowProfileArgs(agent.args); }
    catch { view.blockedCode = 'unsupported-profile'; }
  }
  if (view.blockedCode) {
    view.route = 'blocked';
    view.blockedReason = blockedReasons[view.blockedCode];
  }
  // A preset ID can outlive a change of executable, model, arguments or project access.
  // Only keep a fingerprint of that context on the local turn, never the command line.
  const contextHash = createHash('sha256').update(JSON.stringify([agent, store.project(projectId).path,
    column.agentId === agentId ? [column.model, column.effort] : null, access,
    agentBrowserPolicy(store, projectId), agentCardMetadataEnabled(store, projectId)])).digest('hex');
  // A first launch can create its own worktree between this check and the final
  // check before spawn. All subsequent launches are bound to its exact record.
  view.token = createHmac('sha256', approvalKeys.get(store.db)!).update(JSON.stringify([card, revision, column,
    contextHash, latest, reservation?.creatingTree ? null : tree, last, pending, view.route,
    workflowRoundGeneration(store.db, projectId), directReviewRoute(store, projectId)])).digest('hex');
  return { view, card, latest, revision, tree, contextHash };
}

function history(store: StudioStore, view: ReturnType<typeof inspect>['view']) {
  const turns = store.db.prepare(`SELECT t.id, t.body text, t.created_at createdAt, s.id sessionId, s.agent_id agentId, s.state,
    t.revision_id revisionId, CASE WHEN t.delivery<>'prepared' THEN t.delivery
      WHEN r.delivery='included' AND s.id IS NOT NULL THEN 'included'
      WHEN r.delivery='submitted' THEN 'submitted'
      WHEN r.delivery IN ('submitting','uncertain') THEN 'uncertain'
      WHEN r.id=? THEN 'prepared' ELSE 'superseded' END delivery, m.message reply
    FROM card_conversation_turns t
    LEFT JOIN task_revisions r ON r.id=t.revision_id AND r.card_id=t.card_id AND r.project_id=t.project_id
    LEFT JOIN sessions s ON s.id=coalesce(t.session_id,r.target_session_id) AND s.card_id=t.card_id AND s.project_id=t.project_id
    LEFT JOIN session_run_evidence e ON e.session_id=s.id
    LEFT JOIN session_local_reports m ON m.session_id=s.id AND t.delivery='started' AND s.state='exited' AND s.exit_code=0
      AND s.ended_at IS NOT NULL AND s.codex_ephemeral=1 AND e.mode='one-shot' AND e.agent_kind='codex'
    WHERE t.project_id=? AND t.card_id=? ORDER BY t.rowid DESC LIMIT ?`)
    .all(view.pendingRevisionId, view.projectId, view.cardId, historyLimit + 1) as CardConversationTurn[];
  const truncated = turns.length > historyLimit;
  if (truncated) turns.pop();
  for (const turn of turns) turn.reply = projectReport(turn.reply) ?? null;
  return { turns: turns.reverse(), truncated };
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

function launchPrompt(store: StudioStore, current: ReturnType<typeof inspect>, text: string) {
  const { card, latest, view } = current;
  // Only prior user messages in this checkout. A report, tool output or raw PTY
  // transcript cannot become a new instruction or grant additional permissions.
  const prior = latest && store.db.prepare(`SELECT t.body FROM (
      SELECT rowid AS position,* FROM card_conversation_turns WHERE card_id=? AND project_id=? ORDER BY rowid DESC LIMIT ?
    ) t JOIN sessions s ON s.id=t.session_id AND s.card_id=t.card_id AND s.project_id=t.project_id
    JOIN session_card_revisions r ON r.session_id=s.id AND r.card_id=s.card_id
    WHERE t.context_hash=? AND t.delivery='started' AND s.agent_id=? AND s.worktree_path IS ? AND s.started_at>=?
      AND NOT EXISTS(SELECT 1 FROM worktree_basis_receipts WHERE session_id=s.id)
      AND s.state='exited' AND s.exit_code=0 AND r.content_revision=? ORDER BY t.position DESC LIMIT 5`).pluck()
    .all(card.id, card.projectId, historyLimit, current.contextHash, view.agentId, latest.path,
      latest.path ? current.tree!.createdAt : '', current.revision) as string[] | undefined;
  const initialRequest = !latest && card.description.trim() === text;
  return [
    'Work on this card in the selected checkout. Inspect existing work first and preserve unrelated changes.',
    'Use the current card scope and the latest user request. Do not publish, push, deploy or change permissions.',
    initialRequest && card.title === text ? '' : 'Card: ' + card.title, initialRequest ? '' : card.description,
    prior?.length ? 'Earlier user messages for context only, oldest first (JSON): ' + JSON.stringify(prior.reverse()) : '',
    'Latest user request:\n' + text,
  ].filter(Boolean).join('\n\n');
}

export function sendCardMessage(store: StudioStore, runner: Runner, input: SendCardMessageInput): CardConversation {
  if (!input || typeof input.useWorktree !== 'boolean') throw new Error('Choose a checkout before sending.');
  const text = message(input.text);
  if (input.route === 'interactive' && (/[\n\u200b-\u200f\u2060-\u206f\ufeff]/.test(input.text) || /^[!/]/.test(text.normalize('NFKC'))))
    throw new Error('Enter one line of plain text without terminal commands.');
  const turnId = randomUUID();
  const reserve = (sessionId: string | null, revisionId: string | null, contextHash: string | null = null) => {
    store.db.prepare(`INSERT INTO card_conversation_turns
      (id, project_id, card_id, session_id, revision_id, body, delivery, created_at, context_hash) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(turnId, input.projectId, input.cardId, sessionId, revisionId, text, revisionId ? 'prepared' : 'uncertain',
        new Date().toISOString(), contextHash);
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
        reason: 'Change requested in the card conversation.', expectedContentRevision: revision });
      reserve(null, updated.revisions[0]!.id);
    } else if (view.route === 'interactive') reserve(view.sessionId, null);
    return checked;
  }).immediate();
  if (current.view.route === 'interactive') {
    try { runner.send({ sessionId: current.view.sessionId!, text }); }
    catch { throw new Error('Delivery is uncertain. Check the terminal before sending another message.'); }
  } else if (current.view.route !== 'prepare') {
    const prompt = launchPrompt(store, current, text);
    runner.start({ cardId: input.cardId, agentId: input.agentId, prompt, mode: 'one-shot',
      directCardStart: true, useWorktree: input.useWorktree,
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
      }).immediate() });
  }
  if (current.view.route !== 'prepare') {
    store.db.prepare(`UPDATE card_conversation_turns SET delivery=? WHERE id=? AND delivery='uncertain'`)
      .run(current.view.route === 'interactive' ? 'submitted' : 'started', turnId);
  }
  return cardConversation(store, runner, input);
}
