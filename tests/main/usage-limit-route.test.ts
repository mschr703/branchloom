import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Session, WorkflowStep } from '../../src/shared/types';
import { queueLimitPause } from '../../src/shared/usage-limit';
import { agentQuestions, answerAgentQuestions, recordAgentQuestion } from '../../src/main/agent-questions';
import { AgentSpawnError, DONE_MARKER, type CardStart, type SessionRunner } from '../../src/main/cli';
import { workflowRoundResults } from '../../src/main/workflow-round-results';
import type { CodexUsageLimit } from '../../src/main/codex-usage-limit';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { setDeviceRunLimit } from '../../src/main/device-runs';
import { noticeSources } from '../../src/main/event-notice-source';
import { globalInboxItems } from '../../src/main/global-inbox';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { reserveCardSession, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueResults } from '../../src/main/queue-results';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { SessionRecoveryMonitor } from '../../src/main/session-recovery';
import { recordSessionLaunch, recordSessionStartPackage } from '../../src/main/session-evidence';
import { recordProcessExited } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';
import { UsageLimitMonitor } from '../../src/main/usage-limit-monitor';
import { continueLimitedRun, markLimitedWorkflows } from '../../src/main/usage-limit-route';
import { endLimitWait, endedAtUsageLimit, limitWait, setLimitContinue } from '../../src/main/usage-limit-wait';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { WorkflowEngine } from '../../src/main/workflows';

const roots: string[] = [];
const stores: StudioStore[] = [];
const queues: ProjectQueueEngine[] = [];
afterEach(() => {
  for (const queue of queues.splice(0)) queue.dispose();
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});

const MINUTE = 60_000;

/** Real workflow, queue and saved state. Only the process, the record of Codex and the clock are replaced. No agent is started. */
function fixture(options: { cards?: number; steps?: Partial<WorkflowStep>[]; kind?: 'codex' | 'claude' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-limit-route-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const path = join(root, 'project');
  mkdirSync(path);
  let store = new StudioStore(file);
  stores.push(store);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: path, stdio: 'ignore' });
  if (options.steps?.some(step => step.parallel)) { git('init', '-b', 'main'); git('commit', '--allow-empty', '-m', 'Start'); }
  const project = store.createProject({ name: 'Limit', path });
  const columns = store.snapshot(project.id).columns;
  const codex = store.agents().find(agent => agent.kind === (options.kind ?? 'codex'))!;
  const begin = Date.now();
  const state = { now: begin, online: true, spawnFails: false, limits: new Map<string, CodexUsageLimit>(), changes: 0 };
  const starts: Array<CardStart & { sessionId: string }> = [];
  const card = (title: string) => store.createCard({ projectId: project.id, columnId: columns[0]!.id, title, description: 'Synthetic task' });
  const cards = Array.from({ length: options.cards ?? 1 }, (_, index) => card(`Card ${index + 1}`));
  const steps = (options.steps ?? [{}]).map((step, index) => ({ id: `step-${index}`, columnId: columns[index + 2]!.id, agentId: codex.id, requireApproval: false, ...step }));

  const runner = {
    hasLiveProcess: (id: string) => store.session(id).state === 'running',
    hasUnsentInput: () => false,
    stop: (id: string) => { store.finishSession(id, 'stopped', null); },
    usageLimit: (id: string) => state.limits.get(store.session(id).codexThreadId!) ?? null,
    resumeCodex: () => { throw new Error('A one-shot run is never opened in a terminal'); },
    start: (input: CardStart) => {
      if (state.spawnFails) throw new AgentSpawnError('Synthetic start failure');
      const agent = store.agent(input.agentId!);
      const worktree = input.useWorktree ? ensureCardWorktree(store, input.cardId) : null;
      input.beforeRoundSpawn?.();
      // Claude keeps a thread even when the round didn't ask to continue an existing one.
      const kept = agent.kind === 'codex' || Boolean(input.conversation) || (agent.kind === 'claude' && !!input.beforeRoundSpawn);
      const session = reserveCardSession(store, { cardId: input.cardId, agentId: agent.id, worktreePath: worktree?.path, codexEphemeral: kept });
      if (kept) store.linkCodexThread(session.id, input.conversation?.id ?? randomUUID());
      recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'argv',
        git: { scope: 'project', head: null, dirty: null, checkedAt: new Date(state.now).toISOString() } });
      // Like the app: a conversation that simply goes on is not told its task again.
      if (!input.conversation?.id || input.conversation.changed) recordSessionStartPackage(store, session.id, { characters: 0, parts: [], left: [] });
      store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(new Date(state.now).toISOString(), session.id);
      starts.push({ ...input, sessionId: session.id });
      return store.session(session.id);
    },
  } as unknown as SessionRunner;

  let workflows!: WorkflowEngine;
  let queue!: ProjectQueueEngine;
  let monitor!: UsageLimitMonitor;
  const open = () => {
    workflows = new WorkflowEngine(store, runner, () => state.online);
    queue = new ProjectQueueEngine(store, workflows, () => state.online, undefined, undefined, runner);
    queues.push(queue);
    monitor = new UsageLimitMonitor(store, runner, { now: () => state.now, routes: { workflows, queue, online: () => state.online },
      look: async () => null,
      limitOf: async ({ conversation }) => { if (options.kind === 'claude') throw new Error('Claude Code leaves no record of Codex'); return state.limits.get(conversation) ?? null; }, onChange: () => { state.changes += 1; } });
  };
  open();

  const latest = () => starts.at(-1)!;
  /** The process ends the way `codex exec` ends. The app then looks for a limit before it tells the workflow. */
  const end = async (sessionId: string, exitCode: number, message: string | null = null) => {
    recordProcessExited(store, sessionId, exitCode);
    const session = store.finishSession(sessionId, exitCode === 0 ? 'exited' : 'failed', exitCode);
    await monitor.runEnded(session);
    workflows.onSessionFinished(session, message);
    queue.onSessionFinished(session);
    return session;
  };
  const windows = (minutes: number, length: number) => [{ usedPercent: 100, minutes: length, resetsAt: new Date(state.now + minutes * MINUTE).toISOString() }];
  return {
    root, project, columns, codex, cards, card, state, starts, runner, steps, latest,
    get store() { return store; }, get workflows() { return workflows; }, get queue() { return queue; }, get monitor() { return monitor; },
    flow: (cardIds = cards.map(item => item.id)) => store.createWorkflow({ projectId: project.id, name: 'Route', cardIds, steps }),
    succeed: (sessionId = latest().sessionId) => end(sessionId, 0, `Done\n${DONE_MARKER}`),
    fail: (sessionId = latest().sessionId) => end(sessionId, 1),
    /** The run ends at the limit, which is over after so many minutes. */
    reachLimit: async (minutes = 60, { sessionId = latest().sessionId, weekly = false } = {}) => {
      state.limits.set(store.session(sessionId).codexThreadId!, { reachedAt: new Date(state.now).toISOString(), reachedType: 'rate_limit_reached',
        windows: windows(weekly ? 3 * 24 * 60 : minutes, weekly ? 10_080 : 300) });
      return end(sessionId, 1);
    },
    /** The app stays open. A gap between two looks would count as a sleeping computer. */
    at: async (minutes: number) => { for (let passed = 0; passed < minutes; passed += 1) { state.now += MINUTE; await monitor.poll(); } },
    wait: (sessionId = latest().sessionId) => limitWait(store.db, sessionId),
    thread: (session: Session | { sessionId: string }) => store.session('sessionId' in session ? session.sessionId : session.id).codexThreadId,
    shown: (id: string) => markLimitedWorkflows(store.db, [store.workflow(id)])[0]!.limitWait,
    inbox: () => globalInboxItems(store, {}).items.map(item => item.id),
    notices: (kind: 'waiting' | 'crash') => noticeSources(store, kind, new Date(begin - MINUTE).toISOString(), new Date(state.now), new Set(), []).map(item => item.key),
    paused: () => deviceRunOverview(store).paused.map(item => item.id),
    reopen: () => {
      queue.dispose(); store.close();
      store = new StudioStore(file);
      stores.push(store);
      open();
    },
  };
}

describe('a workflow after the usage limit', () => {
  it('goes on with the same conversation at that time and then with the next step', async () => {
    const f = fixture({ steps: [{}, {}] });
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    expect(f.latest().conversation).toEqual({ id: null });
    const first = f.latest();
    await f.reachLimit(60);
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'paused', currentStep: 0, pauseReason: 'review' });
    expect(f.store.workflow(flow.id).startError).toBeUndefined();
    expect(f.wait()).toMatchObject({ ask: null, resumeAt: new Date(f.state.now + 61 * MINUTE).toISOString() });
    expect(f.shown(flow.id)).toMatchObject({ resumeAt: f.wait()!.resumeAt });

    await f.at(60);
    expect(f.starts).toHaveLength(1);
    await f.at(2);
    expect(f.starts).toHaveLength(2);
    expect(f.latest()).toMatchObject({ cardId: f.cards[0]!.id, mode: 'one-shot', conversation: { id: f.thread(first) } });
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'running', currentStep: 0 });
    expect(f.wait(first.sessionId)).toBeNull();
    expect(endedAtUsageLimit(f.store.db, first.sessionId)).toBe(true);
    await f.at(2);
    expect(f.starts).toHaveLength(2);

    await f.succeed();
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'running', currentStep: 1 });
    expect(f.latest().conversation).toEqual({ id: null });
    await f.succeed();
    expect(f.store.workflow(flow.id).state).toBe('done');
  });

  it('is no failure and needs nobody while the continuation is planned', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    await f.reachLimit();
    // Like an interactive run at its limit, so that no list, colour or count calls it failed later on.
    expect(f.store.session(f.latest().sessionId)).toMatchObject({ state: 'stopped', exitCode: 1 });
    expect(f.inbox()).toEqual([]);
    expect(f.notices('crash')).toEqual([]);
    expect(f.notices('waiting')).toEqual([]);
    expect(f.paused()).toEqual([`limit:${f.latest().sessionId}`]);

    const other = f.flow([f.card('Other').id]);
    f.workflows.setState({ id: other.id, state: 'running' });
    await f.fail();
    expect(f.inbox()).toEqual([`workflow:${other.id}`]);
    expect(f.notices('crash')).toEqual([`crash:${f.latest().sessionId}`]);
    expect(f.shown(other.id)).toBeUndefined();
  });

  it('announces no failure before the app has looked for a limit', async () => {
    const f = fixture();
    f.workflows.setState({ id: f.flow().id, state: 'running' });
    f.store.finishSession(f.latest().sessionId, 'failed', 1);
    expect(f.notices('crash')).toEqual([]);
    f.workflows.onSessionFinished(f.store.session(f.latest().sessionId));
    expect(f.notices('crash')).toHaveLength(1);
  });

  it('starts nothing after a cancel. Continuing the workflow then gives the task again', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    await f.reachLimit();
    endLimitWait(f.store, { projectId: f.project.id, sessionId: f.latest().sessionId });
    await f.at(90);
    expect(f.starts).toHaveLength(1);
    expect(f.inbox()).toEqual([`workflow:${flow.id}`]);
    f.workflows.setState({ id: flow.id, state: 'running' });
    expect(f.latest().conversation).toEqual({ id: null });
    expect(f.starts).toHaveLength(2);
  });

  it('continues the conversation at once when the person asks for it on the card or in the workflow', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    const conversation = f.thread(f.latest());
    await f.reachLimit();
    continueLimitedRun(f.store, { workflows: f.workflows, queue: f.queue }, f.latest().sessionId, 'person');
    expect(f.latest().conversation).toEqual({ id: conversation });
    await f.reachLimit();
    f.workflows.setState({ id: flow.id, state: 'running' });
    expect(f.latest().conversation).toEqual({ id: conversation });
    expect(f.starts).toHaveLength(3);
  });

  it('continues three times in a row and then asks', async () => {
    const f = fixture();
    f.workflows.setState({ id: f.flow().id, state: 'running' });
    for (let round = 1; round <= 3; round += 1) {
      await f.reachLimit();
      expect(f.wait()!.ask).toBeNull();
      await f.at(62);
      expect(f.starts).toHaveLength(round + 1);
    }
    await f.reachLimit();
    expect(f.wait()).toMatchObject({ ask: 'rounds', resumeAt: null });
    await f.at(62);
    expect(f.starts).toHaveLength(4);
    continueLimitedRun(f.store, { workflows: f.workflows, queue: f.queue }, f.latest().sessionId, 'person');
    await f.reachLimit();
    expect(f.wait()!.ask).toBeNull();
  });

  it('asks first at the weekly limit and lists the card instead of the workflow', async () => {
    const f = fixture();
    f.workflows.setState({ id: f.flow().id, state: 'running' });
    await f.reachLimit(200, { weekly: true });
    expect(f.wait()!.ask).toBe('weekly');
    expect(f.inbox()).toEqual([`card:${f.cards[0]!.id}:${f.latest().sessionId}`]);
    expect(f.notices('waiting')).toEqual([`waiting:limit:${f.latest().sessionId}`]);
    await f.at(220);
    expect(f.starts).toHaveLength(1);
  });

  it('asks when the task changed meanwhile, and then goes on in the same conversation with the new task', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    const conversation = f.thread(f.latest());
    await f.reachLimit();
    f.store.updateCard({ id: f.cards[0]!.id, description: 'New task' });
    await f.at(62);
    expect(f.wait()).toMatchObject({ ask: 'changed', resumeAt: null });
    expect(f.starts).toHaveLength(1);
    f.workflows.setState({ id: flow.id, state: 'running' });
    expect(f.latest().conversation).toEqual({ id: conversation, changed: true });

    await f.reachLimit();
    f.store.moveCard({ id: f.cards[0]!.id, columnId: f.columns[1]!.id });
    await f.at(62);
    expect(f.wait()).toMatchObject({ ask: 'changed' });
    continueLimitedRun(f.store, { workflows: f.workflows, queue: f.queue }, f.latest().sessionId, 'person');
    expect(f.latest().conversation).toEqual({ id: conversation });
    expect(f.store.card(f.cards[0]!.id).columnId).toBe(f.steps[0]!.columnId);
  });

  it('tells the conversation an answer that came while the agent still worked, and needs only the short message after the next limit', async () => {
    const f = fixture();
    f.workflows.setState({ id: f.flow().id, state: 'running' });
    const run = f.latest().sessionId, conversation = f.thread(f.latest());
    f.store.db.prepare('INSERT OR IGNORE INTO session_card_revisions (session_id, card_id, content_revision) SELECT ?, id, content_revision FROM cards WHERE id = ?').run(run, f.cards[0]!.id);
    const { id } = recordAgentQuestion(f.store, { sessionId: run, requestId: randomUUID(), question: 'Which colour?' });
    answerAgentQuestions(f.store, { projectId: f.project.id, questionIds: [id], expectedRevisions: { [id]: agentQuestions(f.store, f.project.id)[0]!.cardRevision }, answer: 'Green' },
      () => { throw new Error('This one-shot run cannot accept terminal input.'); }, () => {});
    await f.reachLimit();
    await f.at(62);
    expect(f.starts).toHaveLength(2);
    expect(f.latest().conversation).toEqual({ id: conversation, changed: true });

    await f.reachLimit();
    await f.at(62);
    expect(f.starts).toHaveLength(3);
    expect(f.latest().conversation).toEqual({ id: conversation });
  });

  it('keeps the plan over a restart and leaves time to cancel', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    const conversation = f.thread(f.latest());
    await f.reachLimit();
    f.reopen();
    f.state.now += 120 * MINUTE;
    await f.monitor.poll();
    expect(f.starts).toHaveLength(1);
    expect(f.wait()!.resumeAt).toBe(new Date(f.state.now + 2 * MINUTE).toISOString());
    await f.at(2);
    expect(f.latest().conversation).toEqual({ id: conversation });
    expect(f.store.workflow(flow.id).state).toBe('running');
  });

  it('goes on with a planned card, and asks when its task changed after the review', async () => {
    for (const changed of [false, true]) {
      const f = fixture();
      const builder = f.store.saveAgent({ ...f.codex, id: undefined, name: 'Builder', role: 'coding' });
      const step = { columnId: f.columns[2]!.id, agentId: builder.id, instruction: 'Build it', role: 'coding' as const, requireApproval: false };
      const plan = saveWorkflowPlan(f.store, { projectId: f.project.id, plan: { name: 'Plan', tasks: [{ id: 'a', title: 'Task', after: [], description: '', steps: [step] }] }, previous: null });
      applyWorkflowPlan(f.store, { ...plan, requestId: 'request', bindings: [{ taskId: 'a', card: f.cards[0]! }] });
      const flow = f.store.snapshot(f.project.id).workflows.find(item => item.plan)!;
      f.workflows.setState({ id: flow.id, state: 'running' });
      const conversation = f.thread(f.latest());
      await f.reachLimit();
      if (changed) f.store.updateCard({ id: f.cards[0]!.id, description: 'Something else' });
      await f.at(62);
      expect(f.starts).toHaveLength(changed ? 1 : 2);
      if (changed) expect(f.wait()).toMatchObject({ ask: 'changed', resumeAt: null });
      else expect(f.latest().conversation).toEqual({ id: conversation });
    }
  });

  it('is over once the workflow was ended', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    await f.reachLimit();
    f.store.db.prepare("UPDATE workflows SET state = 'cancelled' WHERE id = ?").run(flow.id);
    await f.at(62);
    expect(f.starts).toHaveLength(1);
    expect(f.wait()).toBeNull();
  });

  it('waits without a question while the device is offline or no slot is free', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    await f.reachLimit();
    f.state.online = false;
    await f.at(62);
    expect(f.wait()).toMatchObject({ ask: null });
    f.state.online = true;
    setDeviceRunLimit(f.store.db, 1);
    const other = f.store.createProject({ name: 'Busy', path: f.root });
    const busy = reserveCardSession(f.store, { agentId: f.codex.id,
      cardId: f.store.createCard({ projectId: other.id, columnId: f.store.snapshot(other.id).columns[0]!.id, title: 'Busy' }).id });
    await f.at(1);
    expect(f.wait()).toMatchObject({ ask: null, waitsForSlot: true });
    expect(f.starts).toHaveLength(1);
    f.store.finishSession(busy.id, 'exited', 0);
    await f.at(1);
    expect(f.starts).toHaveLength(2);
    expect(f.store.workflow(flow.id).state).toBe('running');
  });

  it('tries once and then shows why it did not continue', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    const conversation = f.thread(f.latest());
    await f.reachLimit();
    f.state.spawnFails = true;
    await f.at(62);
    expect(f.wait()).toMatchObject({ ask: 'blocked', detail: 'Synthetic start failure', resumeAt: null });
    f.state.spawnFails = false;
    await f.at(5);
    expect(f.starts).toHaveLength(1);
    continueLimitedRun(f.store, { workflows: f.workflows, queue: f.queue }, f.latest().sessionId, 'person');
    expect(f.latest().conversation).toEqual({ id: conversation });
    expect(f.store.workflow(flow.id).startError).toBeUndefined();
  });

  it('goes on with parallel cards together, and asks while another card needs a decision', async () => {
    const f = fixture({ cards: 2, steps: [{ parallel: true, useWorktree: true }] });
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 2 });
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    expect(f.starts).toHaveLength(2);
    const [first, second] = f.starts.map(item => item.sessionId) as [string, string];
    await f.reachLimit(60, { sessionId: first });
    await f.reachLimit(63, { sessionId: second });
    await f.at(62);
    expect(f.starts).toHaveLength(2);
    expect(f.wait(first)!.ask).toBeNull();
    await f.at(4);
    expect(f.starts.slice(2).map(item => item.conversation?.id).sort()).toEqual([f.thread({ sessionId: first }), f.thread({ sessionId: second })].sort());
  });

  it.each(['claude', 'codex', 'offline', 'withdrawn'] as const)('leaves independent tasks untouched after a %s interruption', async mode => {
    const kind = mode === 'codex' ? mode : 'claude';
    const f = fixture({ kind, cards: 2 });
    const projectId = f.project.id;
    const builder = f.store.saveAgent({ ...f.codex, id: undefined, name: 'Builder', role: 'coding' });
    const step = { columnId: f.columns[2]!.id, agentId: builder.id, instruction: 'Build it', role: 'coding' as const, requireApproval: false };
    const plan = saveWorkflowPlan(f.store, { projectId, plan: { name: 'Plan', tasks: ['a', 'b'].map(id =>
      ({ id, title: 'Task ' + id, after: [], description: '', steps: [step] })) }, previous: null });
    const runId = applyWorkflowPlan(f.store, { ...plan, requestId: 'limit-test', bindings:
      [{ taskId: 'a', card: f.cards[0]! }, { taskId: 'b', card: f.cards[1]! }] });
    const scope = { projectId, runId };
    const limits = { maxStarts: 2, continueIndependent: true, approveSteps: false, endAt: new Date(Date.now() + 10 * MINUTE).toISOString() };
    const request = () => f.workflows.rounds.request({ ...scope, action: 'preview', limits })!;
    const start = (token: string) => f.workflows.rounds.request({ ...scope, action: 'start', confirmed: true, token });
    start(request().token);
    const first = f.latest().sessionId;
    if (mode === 'withdrawn') {
      f.store.db.prepare("INSERT INTO run_reference_access(run_id, member, source_id, withdrawn) VALUES (?,0,'ref',1)").run(first);
      await f.fail();
      expect(f.store.snapshot(projectId).workflowRound).toMatchObject({ reason: 'changed', attempts: [{ completed: false }] });
      expect(f.starts).toHaveLength(1);
      return;
    }
    const reason = mode === 'offline' ? 'offline' : 'usageLimit';
    if (mode === 'offline') new SessionRecoveryMonitor(f.store, () => false, () => true, () => {}).poll();
    await f.reachLimit(3);
    const usageLimit = { program: kind === 'codex' ? 'Codex' : 'Claude Code', resetsAt: new Date(f.state.now + 3 * MINUTE).toISOString() };
    const status = f.store.snapshot(projectId).workflowRound!;
    expect(status).toMatchObject({ reason, usageLimit, canReviewRemaining: true });
    expect(status.attempts).toHaveLength(1);
    expect(f.wait(first)).toBeNull();
    expect(f.store.session(first).state).toBe('failed');
    expect(f.starts).toHaveLength(1);
    f.workflows.rounds.dispose();
    f.reopen();
    expect(workflowRoundResults(f.store, scope)).toMatchObject({ reason, usageLimit });
    const remaining = () => f.workflows.rounds.request({ ...scope, action: 'remaining', activationId: status.id })!;
    expect(() => start(request().token)).toThrow();
    const beforeReset = remaining();
    expect(beforeReset.usageLimit).toEqual(usageLimit);
    expect(beforeReset.limits).toEqual({ ...limits, maxStarts: 1 });
    expect(beforeReset.tasks.filter(t => t.steps.length).map(t => t.cardId)).toEqual([f.cards[1]!.id]);
    const now = vi.spyOn(Date, 'now').mockReturnValue(f.state.now + 4 * MINUTE);
    try {
      await f.at(4);
      expect(f.starts).toHaveLength(1);
      expect(() => start(beforeReset.token)).toThrow();
      const reviewed = remaining();
      expect(reviewed.usageLimit).toBeUndefined();
      expect(f.starts).toHaveLength(1);
      start(reviewed.token);
      expect(f.starts).toHaveLength(2);
      expect(f.latest().cardId).toBe(f.cards[1]!.id);
      await f.succeed();
      expect(f.starts).toHaveLength(2);
    } finally { now.mockRestore(); }
  });

  it.each(['active', 'stopped', 'prior version'] as const)('does not renew a bounded round through a Claude limit wait (%s)', async mode => {
    const f = fixture({ kind: 'claude' });
    const projectId = f.project.id;
    const builder = f.store.saveAgent({ ...f.codex, id: undefined, name: 'Builder', role: 'coding' });
    const step = { columnId: f.columns[2]!.id, agentId: builder.id, instruction: 'Build it', role: 'coding' as const, requireApproval: false };
    const plan = saveWorkflowPlan(f.store, { projectId, plan: { name: 'Plan', tasks: [{ id: 'a', title: 'Task', after: [], description: '', steps: [step] }] }, previous: null });
    const runId = applyWorkflowPlan(f.store, { ...plan, requestId: 'request', bindings: [{ taskId: 'a', card: f.cards[0]! }] });
    const rounds = f.workflows.rounds;
    const limits = { maxStarts: 1, continueIndependent: false, approveSteps: false, endAt: new Date(Date.now() + 5 * MINUTE).toISOString() };
    const preview = rounds.request({ projectId, runId, action: 'preview', limits })!;
    rounds.request({ projectId, runId, action: 'start', confirmed: true, token: preview.token });
    const round = f.store.snapshot(projectId).workflowRound!;
    expect(round.attempts).toHaveLength(1);
    const first = f.latest().sessionId;
    expect(round.attempts[0]!.sessionId).toBe(first);
    expect(f.thread(f.latest())).toBeTruthy();
    if (mode !== 'active') rounds.request({ projectId, runId, action: 'stop', activationId: round.id });
    // Reproduce a pending wait written by an older app, which had no guard at run end.
    if (mode === 'prior version') f.store.db.prepare('UPDATE workflow_round_attempts SET session_id=NULL WHERE session_id=?').run(first);
    await f.reachLimit();
    if (mode === 'prior version') {
      expect(f.wait()).toMatchObject({ program: 'Claude Code' });
      f.store.db.prepare('UPDATE workflow_round_attempts SET session_id=? WHERE activation_id=?').run(first, round.id);
    } else {
      expect(f.wait()).toBeNull();
      expect(f.store.session(first).state).toBe('failed');
    }
    rounds.dispose();
    f.reopen();
    await f.at(64);
    expect(f.starts).toHaveLength(1);
    expect(f.wait()).toBeNull();
    expect(f.store.snapshot(projectId).workflowRound?.attempts).toHaveLength(1);
  });

  it('does the same for Claude Code, whose limit comes with the end of the run', async () => {
    const f = fixture({ kind: 'claude', steps: [{}, {}] });
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    const first = f.latest();
    expect(first.conversation).toEqual({ id: null });
    await f.reachLimit(60);
    expect(f.wait()).toMatchObject({ program: 'Claude Code', ask: null });
    expect(f.store.session(first.sessionId)).toMatchObject({ state: 'stopped' });
    expect(f.store.session(first.sessionId).output).toContain('Claude Code hat sein Nutzungslimit erreicht.');
    f.reopen();
    await f.at(64);
    expect(f.starts).toHaveLength(2);
    expect(f.latest()).toMatchObject({ cardId: first.cardId, conversation: { id: f.thread(first) } });
    await f.succeed();
    expect(f.store.workflow(flow.id).currentStep).toBe(1);
    // The next step is a new task and a new conversation.
    expect(f.latest().conversation).toEqual({ id: null });
  });

  it('fails like before when Claude Code ends for another reason', async () => {
    const f = fixture({ kind: 'claude' });
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    await f.fail();
    expect(f.wait()).toBeNull();
    expect(f.store.session(f.latest().sessionId).state).toBe('failed');
  });

  it('keeps no conversation when it is switched off, for a review and for other agents', async () => {
    const f = fixture();
    setLimitContinue(f.store.db, false);
    f.workflows.setState({ id: f.flow().id, state: 'running' });
    expect(f.latest().conversation).toBeUndefined();
    await f.succeed();
    setLimitContinue(f.store.db, true);
    // The profile of the second one takes care of its conversations itself.
    for (const profile of [{ kind: 'gemini', args: [] }, { kind: 'claude', args: ['--no-session-persistence'] }] as const) {
      const other = f.store.saveAgent({ name: 'Other', command: process.execPath, model: null, enabled: true, kind: profile.kind, args: [...profile.args] });
      const flow = f.store.createWorkflow({ projectId: f.project.id, name: 'Other', cardIds: [f.card('Other').id], steps: [{ ...f.steps[0]!, agentId: other.id }] });
      f.workflows.setState({ id: flow.id, state: 'running' });
      expect(f.latest()).toMatchObject({ agentId: other.id });
      expect(f.latest().conversation).toBeUndefined();
      await f.succeed();
    }
  });
});

describe('a queue after the usage limit', () => {
  const start = (f: ReturnType<typeof fixture>, input: { runUntil?: string } = {}) => {
    const template = f.flow([f.card('Template').id]);
    return f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: template.id, ...input });
  };

  it.each([['codex', 'Codex'], ['claude', 'Claude Code']] as const)('pauses, goes on with the same card and then takes the next one with %s', async (kind, program) => {
    const f = fixture({ cards: 2, kind });
    start(f);
    const first = f.latest();
    await f.reachLimit();
    expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'paused', pauseReason: queueLimitPause(program) });
    expect(f.inbox()).toEqual([]);
    expect(f.notices('waiting')).toEqual([]);
    expect(f.paused()).toEqual([`limit:${first.sessionId}`]);
    await f.at(62);
    expect(f.latest()).toMatchObject({ cardId: first.cardId, conversation: { id: f.thread(first) } });
    expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'running', pauseReason: null });
    await f.succeed();
    expect(f.latest()).toMatchObject({ cardId: f.cards[1]!.id, conversation: { id: null } });
  });

  it('counts the card as open while its continuation is planned, and as needing a check once somebody has to decide', async () => {
    const f = fixture({ cards: 2 });
    start(f);
    const counts = () => queueResults(f.store, f.project.id).latestActivation!.counts;
    await f.reachLimit();
    expect(counts()).toMatchObject({ pending: 1, 'needs-attention': 0 });
    setLimitContinue(f.store.db, false);
    expect(counts()).toMatchObject({ pending: 0, 'needs-attention': 1 });
    setLimitContinue(f.store.db, true);
    endLimitWait(f.store, { projectId: f.project.id, sessionId: f.latest().sessionId });
    expect(counts()).toMatchObject({ pending: 0, 'needs-attention': 1 });
  });

  it('does not put the card aside although it skips blocked cards', async () => {
    const f = fixture({ cards: 2 });
    f.store.setQueueContinueBlocked({ projectId: f.project.id, enabled: true });
    start(f);
    await f.reachLimit();
    expect(f.starts).toHaveLength(1);
    expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'paused', pauseReason: queueLimitPause('Codex') });
  });

  it('names the limit when the person starts it while its card still waits', async () => {
    const f = fixture({ cards: 2 });
    f.store.setQueueContinueBlocked({ projectId: f.project.id, enabled: true });
    start(f);
    const first = f.latest();
    await f.reachLimit();
    expect(() => f.queue.setState({ projectId: f.project.id, state: 'running' })).toThrow('Die aktive Karte wartet auf das Ende des Nutzungslimits. Setze zuerst diese Karte fort.');
    expect(f.starts).toHaveLength(1);
    await f.at(62);
    expect(f.latest()).toMatchObject({ cardId: first.cardId, conversation: { id: f.thread(first) } });
  });

  it('stays paused when the person paused or stopped it meanwhile', async () => {
    const f = fixture();
    start(f);
    await f.reachLimit();
    f.queue.setState({ projectId: f.project.id, state: 'off' });
    await f.at(62);
    expect(f.starts).toHaveLength(1);
    expect(f.wait()).toMatchObject({ ask: 'blocked' });
  });

  it('asks at once when its end time comes before the reset', async () => {
    const f = fixture();
    start(f, { runUntil: new Date(Date.now() + 30 * MINUTE).toISOString() });
    await f.reachLimit(60);
    expect(f.wait()).toMatchObject({ ask: 'blocked', resumeAt: null, detail: 'Die Endzeit der Warteschlange liegt vor dem Ende des Limits. Starte sie danach selbst neu.' });
    await f.at(62);
    expect(f.starts).toHaveLength(1);
    // One question at a time: first the card, then the queue that stopped with it.
    expect(f.inbox()).toEqual([`card:${f.cards[0]!.id}:${f.latest().sessionId}`]);
    expect(f.notices('waiting')).toEqual([`waiting:limit:${f.latest().sessionId}`]);
    continueLimitedRun(f.store, { workflows: f.workflows, queue: f.queue }, f.latest().sessionId, 'person');
    expect(f.store.projectQueue(f.project.id).state).toBe('paused');
    expect(f.inbox()).toEqual([`queue:${f.project.id}`]);
  });

  it('asks at once when it should stop its agent at the end time, because that promise ends with the pause', async () => {
    const f = fixture();
    const template = f.flow([f.card('Template').id]);
    const input = { projectId: f.project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 0 as const,
      endAt: new Date(Date.now() + 10 * 60 * MINUTE).toISOString(), requestStopAtDeadline: true as const };
    startReviewedProjectQueue(f.store, f.queue, { ...input, reviewToken: queueStartPreview(f.store, input).token });
    await f.reachLimit(60);
    expect(f.wait()).toMatchObject({ ask: 'blocked', resumeAt: null });
    expect(f.store.projectQueue(f.project.id).pauseReason).not.toBe(queueLimitPause('Codex'));
  });
});
