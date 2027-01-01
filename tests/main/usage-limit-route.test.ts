import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { agentProgramMessage } from '../../src/shared/agent-program-message';
import type { Session, WorkflowStep } from '../../src/shared/types';
import { queueLimitPause } from '../../src/shared/usage-limit';
import { agentQuestions, answerAgentQuestions, holdAnswers, recordAgentQuestion } from '../../src/main/agent-questions';
import * as launchers from '../../src/main/agent-launcher';
import { boardReviewData } from '../../src/main/board-reviews';
import { createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { approveCardWireframe, saveCardWireframe } from '../../src/main/card-wireframe';
import { AgentSpawnError, DONE_MARKER, type CardStart, SessionRunner } from '../../src/main/cli';
import { cardStartParts, composeStart } from '../../src/main/start-package';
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
import { recordSessionLaunch, recordSessionPromptWrite, recordSessionStartPackage } from '../../src/main/session-evidence';
import { recordProcessExited } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';
import { UsageLimitMonitor } from '../../src/main/usage-limit-monitor';
import { continueLimitedRun, markLimitedWorkflows, resumeLimitedStep } from '../../src/main/usage-limit-route';
import { askAboutLimitWait, endLimitWait, endedAtUsageLimit, limitWait, setLimitContinue } from '../../src/main/usage-limit-wait';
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
function fixture(options: { cards?: number; steps?: Partial<WorkflowStep>[]; kind?: 'codex' | 'claude'; beforeResume?: (id: string) => Promise<void> } = {}) {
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
      if (!input.conversation?.id || input.conversation.changed) {
        const drafts = cardStartParts(store, { cardId: input.cardId, checkout: { path, ownFolder: !!worktree } });
        recordSessionStartPackage(store, session.id, composeStart(drafts), drafts.find(part => part.id === 'answers')?.pendingQuestions);
      }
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
      look: async () => null, beforeResume: options.beforeResume,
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

  function manyAnswers(f = fixture()) {
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    const run = f.latest().sessionId, conversation = f.thread(f.latest());
    f.store.db.prepare('INSERT OR IGNORE INTO session_card_revisions (session_id, card_id, content_revision) SELECT ?, id, content_revision FROM cards WHERE id = ?').run(run, f.store.session(run).cardId);
    for (let n = 0; n < 8; n++) {
      const q = recordAgentQuestion(f.store, { sessionId: run, requestId: randomUUID(), question: 'Colour for bed ' + n + '?' });
      answerAgentQuestions(f.store, { projectId: f.project.id, questionIds: [q.id], expectedRevisions: { [q.id]: q.cardRevision },
        answer: ('Use green and white for section ' + n + '. ').repeat(130).slice(0, 3900) }, () => { throw new Error('one shot'); }, () => {});
    }
    return { f, conversation, flow };
  }

  it('keeps waiting for all eight answers if the resumed task left them out for size', async () => {
    const { f, conversation } = manyAnswers();
    await f.reachLimit();
    await f.at(62);
    expect(f.latest().conversation).toEqual({ id: conversation, changed: true });
    const receipt = f.store.db.prepare('SELECT left_json FROM session_start_packages WHERE session_id = ?').pluck().get(f.latest().sessionId) as string;
    expect(JSON.parse(receipt)).toContainEqual({ id: 'answers', reason: 'size' });
    expect(agentQuestions(f.store, f.project.id).map(q => q.delivery)).toEqual(Array(8).fill('prepared'));
    // A package from before individual receipts: five excerpts, three missing. No full response is proven.
    const db = f.store.db, second = f.latest().sessionId;
    db.prepare('UPDATE session_start_packages SET question_ids_json = NULL, parts_json = ?, left_json = ? WHERE session_id = ?')
      .run(JSON.stringify([{ id: 'answers', characters: 1450, count: 5 }]), JSON.stringify([{ id: 'answers', reason: 'size', count: 3 }]), second);
    const all = () => agentQuestions(f.store, f.project.id);
    expect(all().map(q => q.delivery)).toEqual(Array(8).fill('prepared'));
    const item = all()[0]!;
    const part = cardStartParts(f.store, { cardId: item.cardId, answered: [item.id], checkout: { path: f.project.path, ownFolder: false } })
      .find(draft => draft.id === 'answers');
    expect(part?.text).toContain(item.answer);
    db.prepare('UPDATE session_run_evidence SET prompt_delivery = ? WHERE session_id = ?').run('pty-delayed', second);
    db.prepare('UPDATE session_start_packages SET question_ids_json = ? WHERE session_id = ?').run(JSON.stringify({ [item.id]: item.answerId }), second);
    expect(all().map(q => q.delivery)).toEqual(Array(8).fill('prepared'));
    recordSessionPromptWrite(f.store, second);
    expect(all().filter(q => q.delivery === 'delivered').map(q => q.id)).toEqual([item.id]);
    await f.reachLimit();
    await f.at(62);
    expect(f.latest().conversation).toEqual({ id: conversation, changed: true });
  });

  it('stops before launching, survives reopening and actually passes the corrected replies to the executable once', async () => {
    const { f, conversation, flow } = manyAnswers();
    await f.reachLimit();
    const script = join(f.root, 'record.cjs'), log = join(f.root, 'args.jsonl');
    // Real SessionRunner, with a local argument recorder in place of the model.
    writeFileSync(script, `if (process.argv[2] !== '--version')
      require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');`);
    const program = vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
    let runner = new SessionRunner(f.store, () => {}, () => {}, null, null, async () => false);
    const start = vi.spyOn(f.runner, 'start').mockImplementation(input => runner.start(input));
    try {
      await f.at(62);
      expect(f.wait()).toMatchObject({ ask: 'blocked', resumeAt: null, detail: expect.stringContaining('Agentenfragen') });
      expect(start).toHaveBeenCalledTimes(1);
      expect(() => runner.start({ cardId: f.cards[0]!.id, agentId: f.codex.id, mode: 'one-shot',
        prompt: 'Continue', earlier: [], directCardStart: true })).toThrow('Agentenfragen');
      expect(existsSync(log)).toBe(false);
      runner.dispose();
      f.reopen();
      runner = new SessionRunner(f.store, () => {}, () => {}, null, null, async () => false);
      await f.at(5);
      const all = () => agentQuestions(f.store, f.project.id);
      expect(start).toHaveBeenCalledTimes(1);
      expect(all()).toHaveLength(8);
      const old = f.wait()!.detail;
      expect(f.store.workflow(flow.id).startError?.message).toBe(old);
      for (const [i, q] of all().entries()) {
        expect(q).toMatchObject({ canRevise: true, blocked: 'size', delivery: 'prepared' });
        answerAgentQuestions(f.store, { projectId: f.project.id, questionIds: [q.id], expectedRevisions: { [q.id]: q.cardRevision },
          expectedAnswerId: q.answerId!, answer: 'Corrected colour ' + i }, () => { throw new Error('terminal write'); }, () => { throw new Error('unexpected start'); });
        const detail = i < 7 ? old : 'Antworten gespeichert. Beim Fortsetzen prüft Branchloom den Auftrag erneut.';
        expect(f.wait()).toMatchObject({ ask: 'blocked', resumeAt: null, detail });
        expect(f.store.workflow(flow.id)).toMatchObject({ state: 'paused', startError: { message: detail } });
      }
      await f.at(2);
      expect(start).toHaveBeenCalledTimes(1);
      expect(existsSync(log)).toBe(false);
      const resumed = continueLimitedRun(f.store, { workflows: f.workflows, queue: f.queue }, f.latest().sessionId, 'person');
      await vi.waitFor(() => expect(f.store.session(resumed.id).state).not.toBe('running'), { timeout: 10_000 });
      const args = JSON.parse(readFileSync(log, 'utf8').trim()) as string[];
      expect(args).toContain(conversation);
      expect(args.join(' ')).not.toContain('Use green and white');
      for (let i = 0; i < 8; i++) expect(args.join(' ').split('Corrected colour ' + i)).toHaveLength(2);
      expect(all().every(item => item.receivedLater && item.delivery === 'delivered' && !item.canRevise)).toBe(true);
    } finally { runner.dispose(); start.mockRestore(); program.mockRestore(); }
  });

  it.each(['same', 'other failure', 'other hold'])('updates only the corresponding reason after a sensitive reply is corrected (%s)', async kind => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    const run = f.latest().sessionId;
    const q = recordAgentQuestion(f.store, { sessionId: run, requestId: randomUUID(), question: 'Which colour?' });
    const input = { projectId: f.project.id, questionIds: [q.id], expectedRevisions: { [q.id]: q.cardRevision } };
    const [reply] = answerAgentQuestions(f.store, { ...input, answer: 'Green' }, () => { throw new Error('one shot'); });
    await f.reachLimit();
    const pending = [{ id: q.id, answerId: reply!.answerId! }];
    expect(() => holdAnswers(f.store.db, q.cardId, pending, 'sensitive')).toThrow('Agentenfragen');
    const original = f.wait()!.detail!;
    f.store.saveWorkflowStartError(flow.id, new Error(kind === 'other failure' ? 'Another failure' : original));
    if (kind === 'other hold') askAboutLimitWait(f.store.db, run, 'blocked', 'Another hold');
    answerAgentQuestions(f.store, { ...input, expectedAnswerId: reply!.answerId!, answer: 'Only use green.', standalone: true },
      () => { throw new Error('unexpected input'); });
    f.reopen();
    const revised = 'Antworten gespeichert. Beim Fortsetzen prüft Branchloom den Auftrag erneut.';
    expect(f.wait()).toMatchObject({ ask: 'blocked', resumeAt: null, detail: kind === 'other hold' ? 'Another hold' : revised });
    const expected = kind === 'other failure' ? 'Another failure' : kind === 'other hold' ? original : revised;
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'paused', startError: { message: expected } });
    expect(f.starts).toHaveLength(1);
  });

  it.each(['corrected answer', 'other hold', 'worktree'])('shows the split parent hold on a blocked limit resume without losing another decision (%s)', async kind => {
    const f = kind === 'worktree' ? fixture({ steps: [{ parallel: true, useWorktree: true }] }) : fixture();
    const split = { cardId: f.cards[0]!.id, columnId: f.columns[0]!.id,
      items: ['Outline', 'Details'].map(title => ({ title, description: '', dependsOnIndex: null })) };
    const { cards } = createCardSplit(f.store, { ...split, token: previewCardSplit(f.store, split).token, confirm: true });
    const flow = f.flow([cards[0]!.id]);
    f.workflows.setState({ id: flow.id, state: 'running' });
    const run = f.latest().sessionId, conversation = f.thread(f.latest());
    const q = recordAgentQuestion(f.store, { sessionId: run, requestId: randomUUID(), question: 'Which colour?' });
    const input = { projectId: f.project.id, questionIds: [q.id], expectedRevisions: { [q.id]: q.cardRevision } };
    const [reply] = answerAgentQuestions(f.store, { ...input, answer: 'Green' }, () => { throw new Error('one shot'); });
    await f.reachLimit();
    // The failed launch has already cleared the progress row's session ID.
    const start = vi.spyOn(f.runner, 'start').mockImplementationOnce(() =>
      holdAnswers(f.store.db, q.cardId, [{ id: q.id, answerId: reply!.answerId! }], 'sensitive'));
    try { await f.at(62); } finally { start.mockRestore(); }
    expect(f.store.workflowProgress(flow.id, 0)).toMatchObject([{ state: 'pending', sessionId: null }]);
    answerAgentQuestions(f.store, { ...input, expectedAnswerId: reply!.answerId!, answer: 'Only use green.', standalone: true },
      () => { throw new Error('unexpected input'); });
    expect(f.wait(run)?.detail).toContain('Antworten gespeichert');
    if (kind === 'other hold') askAboutLimitWait(f.store.db, run, 'blocked', 'Another hold');
    const review = boardReviewData(f.store.db, f.project.id, { action: 'assign', revision: 0,
      cardIds: [split.cardId], role: 'qa', required: true }, true, null);
    // Upgrade a wait created before per-attempt feedback was stored separately.
    f.store.db.exec('ALTER TABLE session_limit_waits DROP COLUMN resume_blocker');
    f.reopen();
    const resume = () => resumeLimitedStep(f.store, { workflows: f.workflows, queue: f.queue }, f.store.session(run), async () => {});
    await resume();
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'paused', startError: { message: expect.stringContaining('Prüfung der Ausgangskarte') } });
    const detail = kind === 'other hold' ? 'Another hold' : expect.stringContaining('Prüfung der Ausgangskarte');
    expect(f.wait(run)).toMatchObject({ ask: 'blocked', resumeAt: null, detail });
    f.reopen();
    expect(f.wait(run)).toMatchObject({ ask: 'blocked', resumeAt: null, detail });
    expect(agentQuestions(f.store, f.project.id)[0]?.delivery).toBe('prepared');
    boardReviewData(f.store.db, f.project.id, { action: 'remove', revision: review.revision, ids: [review.reviews[0]!.id] }, true, null);
    if (kind === 'worktree') {
      const original = f.columns[0]!.id;
      f.store.moveCard({ id: cards[0]!.id, columnId: original });
      const missing = 'No base commit for the worktree';
      f.runner.checkWorktreeBase = vi.fn().mockImplementationOnce(() => { throw Error(missing); });
      await expect(resume()).rejects.toThrow(missing);
      f.reopen();
      expect(f.store.workflow(flow.id).startError?.message).toBe(missing);
      expect(f.wait(run)?.detail).toBe(missing);
      expect(f.store.card(cards[0]!.id).columnId).toBe(original);
    }
    if (kind === 'corrected answer') {
      const key = { projectId: f.project.id, cardId: split.cardId };
      f.store.updateCard({ id: split.cardId, wireframeRequired: true });
      const draft = saveCardWireframe(f.store, { ...key, title: 'Menu', expectedRevision: 0,
        elements: [{ id: 'title', kind: 'text', x: 20, y: 30, width: 340, height: 40, text: 'Menu', tone: 'plain' }] });
      await resume();
      const expectHoldAcrossRestart = (current: string, previous: string) => {
        const check = () => {
          const reason = expect.stringContaining(current);
          const paused = f.store.workflow(flow.id);
          const wait = f.wait(run);
          expect(paused).toMatchObject({ state: 'paused', currentStep: 0, startError: { message: reason } });
          expect(wait).toMatchObject({ ask: 'blocked', resumeAt: null, detail: reason });
          expect(paused.startError?.message).not.toContain(previous);
          expect(wait?.detail).not.toContain(previous);
          expect(agentQuestions(f.store, f.project.id)[0]?.delivery).toBe('prepared');
          expect(f.starts).toHaveLength(1);
        };
        check();
        f.reopen();
        check();
      };
      expectHoldAcrossRestart('Entwurf der Ausgangskarte', 'Prüfung der Ausgangskarte');
      approveCardWireframe(f.store, { ...key, expectedRevision: draft.revision });

      const missing = agentProgramMessage(f.codex.name, true);
      const check = vi.fn<SessionRunner['checkAgentProgram']>(() => { throw new Error(missing); });
      f.runner.checkAgentProgram = check;
      try { await resume(); } finally { Reflect.deleteProperty(f.runner, 'checkAgentProgram'); }
      expect(check).toHaveBeenCalledExactlyOnceWith(f.codex.id);
      expectHoldAcrossRestart(missing, 'Entwurf der Ausgangskarte');

      f.state.spawnFails = true;
      try { await expect(resume()).rejects.toThrow(AgentSpawnError); } finally { f.state.spawnFails = false; }
      expectHoldAcrossRestart('Synthetic start failure', missing);
    }
    await f.at(2);
    expect(f.starts).toHaveLength(1);
    await resume();
    expect(f.starts).toHaveLength(2);
    expect(f.latest().conversation).toEqual({ id: conversation, changed: true });
    expect(f.wait(run)).toBeNull();
    expect(agentQuestions(f.store, f.project.id)[0]?.delivery).toBe('delivered');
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

  it('blocks exactly the second timer when parallel work already resumed the first card', async () => {
    const f = fixture({ cards: 2, steps: [{ parallel: true, useWorktree: true }] });
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 2 });
    manyAnswers(f);
    expect(f.starts).toHaveLength(2);
    const [first, second] = f.starts as [CardStart & { sessionId: string }, CardStart & { sessionId: string }];
    await f.reachLimit(60, { sessionId: first.sessionId });
    await f.reachLimit(63, { sessionId: second.sessionId });
    const runner = new SessionRunner(f.store, () => {}, () => {});
    const program = vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: ['--version'] });
    const original = f.runner.start;
    const start = vi.spyOn(f.runner, 'start').mockImplementation(input => input.cardId === second.cardId ? runner.start(input) : original(input));
    try {
      await f.at(67);
      expect(f.wait(first.sessionId)).toBeNull();
      expect(f.wait(second.sessionId)).toMatchObject({ ask: 'blocked', resumeAt: null, detail: expect.stringContaining('Agentenfragen') });
      expect(f.store.latestSession(second.cardId)?.id).toBe(second.sessionId);
      expect(start).toHaveBeenCalledTimes(2);
      await f.at(5);
      expect(start).toHaveBeenCalledTimes(2);
    } finally { start.mockRestore(); program.mockRestore(); runner.dispose(); }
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

describe('parallel limit timers', () => {
  function pair(beforeResume?: (id: string) => Promise<void>) {
    const f = fixture({ cards: 2, steps: [{ parallel: true, useWorktree: true }], beforeResume });
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 2 });
    f.workflows.setState({ id: f.flow().id, state: 'running' });
    expect(f.starts).toHaveLength(2);
    return { f, first: f.starts[0]!, second: f.starts[1]! };
  }

  it.each(['first', 'second'] as const)('checks both cards before the %s timer can resume either one', async timer => {
    let blocked: string | undefined;
    const check = vi.fn(async (id: string) => {
      if (id === blocked) throw new Error('Der frühere Agent läuft noch.');
    });
    const { f, first, second } = pair(check);
    blocked = second.sessionId;
    await f.reachLimit(timer === 'first' ? 60 : 63, { sessionId: first.sessionId });
    await f.reachLimit(timer === 'second' ? 60 : 63, { sessionId: second.sessionId });
    await f.at(67);
    expect(f.starts).toHaveLength(2);
    expect(f.wait(first.sessionId)?.ask).toBeNull();
    expect(f.wait(second.sessionId)).toMatchObject({ ask: 'blocked', detail: 'Der frühere Agent läuft noch.', resumeAt: null });
    expect(check.mock.calls).toEqual([[first.sessionId], [second.sessionId]]);
    blocked = undefined;
    await f.at(3);
    expect(f.starts).toHaveLength(2);
    const resume = () => resumeLimitedStep(f.store, { workflows: f.workflows, queue: f.queue }, f.store.session(first.sessionId), check);
    blocked = second.sessionId;
    await expect(resume()).rejects.toThrow('läuft noch');
    expect(f.starts).toHaveLength(2);
    blocked = undefined;
    await resume();
    expect(f.starts).toHaveLength(4);
  });

  it('keeps a changed decision when the other card was being checked', async () => {
    const check = vi.fn(async (_id: string) => {});
    const { f, first, second } = pair(check);
    await f.reachLimit(60, { sessionId: first.sessionId });
    await f.reachLimit(63, { sessionId: second.sessionId });
    check.mockImplementation(async id => {
      if (id !== second.sessionId) return;
      askAboutLimitWait(f.store.db, first.sessionId, 'blocked', 'Neue Entscheidung');
      throw new Error('Stale process result');
    });
    await f.at(67);
    expect(f.starts).toHaveLength(2);
    expect(f.wait(first.sessionId)).toMatchObject({ ask: 'blocked', detail: 'Neue Entscheidung' });
    expect(f.wait(second.sessionId)?.ask).toBeNull();
    await expect(resumeLimitedStep(f.store, { workflows: f.workflows, queue: f.queue }, f.store.session(first.sessionId), async id => {
      if (id === second.sessionId) endLimitWait(f.store, { projectId: f.project.id, sessionId: first.sessionId });
    })).rejects.toThrow('geändert');
    expect(f.wait(first.sessionId)).toBeNull();
    expect(f.starts).toHaveLength(2);
  });

  it('checks a single card only once per automatic or manual continuation', async () => {
    const check = vi.fn(async (_id: string) => {});
    const f = fixture({ beforeResume: check });
    f.workflows.setState({ id: f.flow().id, state: 'running' });
    const first = f.latest().sessionId;
    await f.reachLimit();
    await f.at(62);
    expect(check.mock.calls).toEqual([[first]]);
    expect(f.starts).toHaveLength(2);
    const second = f.latest().sessionId;
    await f.reachLimit();
    await resumeLimitedStep(f.store, { workflows: f.workflows, queue: f.queue }, f.store.session(second), check);
    expect(check.mock.calls).toEqual([[first], [second]]);
    expect(f.starts).toHaveLength(3);
  });

  it.each(['changed', 'weekly'] as const)('does not let the first timer decide for a %s peer', async reason => {
    const { f, first, second } = pair();
    await f.reachLimit(60, { sessionId: first.sessionId });
    await f.reachLimit(63, { sessionId: second.sessionId, weekly: reason === 'weekly' });
    if (reason === 'changed') f.store.updateCard({ id: second.cardId, description: 'A new task' });
    f.reopen();
    // Both are due in the same poll in the changed case. The unchanged card is checked first.
    await f.at(67);
    expect(f.starts).toHaveLength(2);
    expect(f.wait(first.sessionId)?.ask).toBeNull();
    expect(f.wait(second.sessionId)).toMatchObject({ ask: reason, resumeAt: null });
    continueLimitedRun(f.store, { workflows: f.workflows, queue: f.queue }, second.sessionId, 'person');
    expect(f.starts).toHaveLength(4);
    expect(f.starts.slice(2).find(item => item.cardId === first.cardId)?.conversation).toEqual({ id: f.thread(first) });
    expect(f.starts.slice(2).find(item => item.cardId === second.cardId)?.conversation).toEqual({
      id: f.thread(second), ...(reason === 'changed' && { changed: true }),
    });
  });

  it('keeps the second timer waiting for the first decision after a failed parallel launch', async () => {
    const { f, first, second } = pair();
    await f.reachLimit(60, { sessionId: first.sessionId });
    await f.reachLimit(63, { sessionId: second.sessionId });
    f.state.spawnFails = true;
    await f.at(65);
    f.state.spawnFails = false;
    await f.at(3);
    expect(f.starts).toHaveLength(2);
    expect(f.wait(first.sessionId)).toMatchObject({ ask: 'blocked', detail: 'Synthetic start failure' });
    expect(f.wait(second.sessionId)?.ask).toBeNull();
    // Both rows were reset to pending and no longer carry their previous session IDs.
    const resume = (check: (id: string) => Promise<void>) =>
      resumeLimitedStep(f.store, { workflows: f.workflows, queue: f.queue }, f.store.session(first.sessionId), check);
    await expect(resume(async id => { if (id === second.sessionId) throw new Error('Second process still running'); }))
      .rejects.toThrow('Second process still running');
    expect(f.starts).toHaveLength(2);
    await resume(async () => {});
    expect(f.starts).toHaveLength(4);
  });
});

describe('workflow view limit checks', () => {
  function fromView(f: ReturnType<typeof fixture>, id: string) {
    const { state, currentStep, pauseReason, updatedAt, cardReview } = f.store.workflow(id);
    const expected = { state, currentStep, pauseReason, updatedAt, ...(cardReview && { cardStamp: cardReview.stamp }) };
    return async (check: (sessionId: string) => Promise<void>) =>
      f.workflows.setStateFromView({ id, state: 'running', expected }, check);
  }

  it.each(['needs_review', 'pending'] as const)('checks the second card before releasing a %s step from the workflow', async state => {
    const f = fixture({ cards: 2, steps: [{ parallel: true, useWorktree: true }] });
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 2 });
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    const first = f.starts[0]!.sessionId, second = f.starts[1]!.sessionId;
    await f.reachLimit(60, { sessionId: first });
    await f.reachLimit(63, { sessionId: second });
    if (state === 'pending') {
      f.state.spawnFails = true;
      await f.at(65);
      f.state.spawnFails = false;
    }
    f.reopen();
    const progress = f.store.workflowProgress(flow.id, 0);
    expect(progress.map(row => row.state)).toEqual([state, state]);
    if (state === 'pending') expect(progress.map(row => row.sessionId)).toEqual([null, null]);
    const resume = fromView(f, flow.id);
    const check = vi.fn(async (id: string) => {
      if (id === second) throw new Error('Second process still running');
    });
    await expect(resume(check)).rejects.toThrow('Second process still running');
    expect(check.mock.calls).toEqual([[first], [second]]);
    expect(f.store.workflow(flow.id).state).toBe('paused');
    expect(f.store.workflowProgress(flow.id, 0)).toEqual(progress);
    expect(f.starts).toHaveLength(2);
    check.mockClear().mockResolvedValue(undefined);
    await resume(check);
    expect(check.mock.calls).toEqual([[first], [second]]);
    expect(f.starts).toHaveLength(4);
  });

  it('keeps a changed decision while the workflow view waits for the process check', async () => {
    const f = fixture();
    const flow = f.flow();
    f.workflows.setState({ id: flow.id, state: 'running' });
    await f.reachLimit();
    const resume = fromView(f, flow.id);
    await expect(resume(async id => {
      askAboutLimitWait(f.store.db, id, 'blocked', 'Neue Entscheidung');
    })).rejects.toThrow('geändert');
    expect(f.wait()).toMatchObject({ ask: 'blocked', detail: 'Neue Entscheidung' });
    expect(f.store.workflow(flow.id).state).toBe('paused');
    expect(f.starts).toHaveLength(1);
  });

  it('keeps ordinary starts and manual retries independent of limit checks', async () => {
    const f = fixture();
    const flow = f.flow();
    const check = vi.fn(async (_id: string) => { throw new Error('Unexpected limit check'); });
    await fromView(f, flow.id)(check);
    await f.fail();
    await fromView(f, flow.id)(check);
    expect(check).not.toHaveBeenCalled();
    expect(f.starts).toHaveLength(2);
  });

  it('requires a fresh process check and the original card stamp when a reviewed plan resumes', async () => {
    const { reviewedWorkflows } = await import('../../src/main/workflow-card-review');
    const f = fixture();
    const projectId = f.project.id;
    const builder = f.store.saveAgent({ ...f.codex, id: undefined, name: 'Builder', role: 'coding' });
    const step = { columnId: f.columns[2]!.id, agentId: builder.id, instruction: 'Build it', role: 'coding' as const, requireApproval: false };
    const plan = saveWorkflowPlan(f.store, { projectId, plan: { name: 'Plan', tasks: [{ id: 'a', title: 'Task', after: [], description: '', steps: [step] }] }, previous: null });
    applyWorkflowPlan(f.store, { ...plan, requestId: 'request', bindings: [{ taskId: 'a', card: f.cards[0]! }] });
    const { id } = f.store.snapshot(projectId).workflows.find(item => item.plan)!;
    const request = () => {
      const { state, currentStep, pauseReason, updatedAt, cardReview } = reviewedWorkflows(f.store, projectId, [f.store.workflow(id)])[0]!;
      return { id, state: 'running' as const, expected: { state, currentStep, pauseReason, updatedAt, cardStamp: cardReview!.stamp } };
    };
    f.workflows.setStateFromView(request());
    await f.reachLimit();
    // Both versions differ from the original wait. Only the displayed stamp distinguishes them.
    f.store.updateCard({ id: f.cards[0]!.id, description: 'First revision' });
    const shown = request();
    expect(() => f.workflows.setStateFromView(shown)).toThrow('Prozess');
    await expect(f.workflows.setStateFromView(shown, async () => {
      f.store.updateCard({ id: f.cards[0]!.id, description: 'Second revision' });
    })).rejects.toThrow('Kartenstand');
    expect(f.starts).toHaveLength(1);
    const check = vi.fn(async (_id: string) => {});
    await f.workflows.setStateFromView(request(), check);
    expect(check.mock.calls).toEqual([[f.starts[0]!.sessionId]]);
    expect(f.starts).toHaveLength(2);
  });
});

it.each(['checkAgentProgram', 'start'] as const)('keeps the split parent hold separate from a parallel launch failure in %s', async failure => {
  const f = fixture({ steps: [{ parallel: true, useWorktree: true }] });
  const projectId = f.project.id;
  // Only the split card reaches the limit. The other card has not had a turn yet.
  setProjectRunCapacity(f.store, { projectId, capacity: 1 });
  const split = { cardId: f.cards[0]!.id, columnId: f.columns[0]!.id,
    items: ['Outline', 'Details'].map(title => ({ title, description: '', dependsOnIndex: null })) };
  const { cards } = createCardSplit(f.store, { ...split, token: previewCardSplit(f.store, split).token, confirm: true });
  const part = cards[0]!, other = f.card('Independent');
  const flow = f.flow([part.id, other.id]);
  f.workflows.setState({ id: flow.id, state: 'running' });
  expect(f.starts.map(item => item.cardId)).toEqual([part.id]);
  const run = f.latest().sessionId;
  const q = recordAgentQuestion(f.store, { sessionId: run, requestId: randomUUID(), question: 'Which colour?' });
  const input = { projectId, questionIds: [q.id], expectedRevisions: { [q.id]: q.cardRevision } };
  const [reply] = answerAgentQuestions(f.store, { ...input, answer: 'Green' }, () => { throw new Error('one shot'); });
  await f.reachLimit();
  expect(() => holdAnswers(f.store.db, part.id, [{ id: q.id, answerId: reply!.answerId! }], 'sensitive')).toThrow('Agentenfragen');
  answerAgentQuestions(f.store, { ...input, expectedAnswerId: reply!.answerId!, answer: 'Only use green.', standalone: true },
    () => { throw new Error('unexpected input'); });
  boardReviewData(f.store.db, projectId, { action: 'assign', revision: 0, cardIds: [split.cardId], role: 'qa', required: true }, true, null);
  await f.at(62);
  expect(f.wait(run)?.detail).toContain('Antworten gespeichert');
  expect(f.starts).toHaveLength(1);

  const error = 'Independent card could not start';
  const check = vi.fn().mockImplementationOnce(() => { if (failure === 'checkAgentProgram') throw new Error(error); });
  f.runner.checkAgentProgram = check;
  const start = vi.spyOn(f.runner, 'start').mockImplementation(() => { throw new AgentSpawnError(error); });
  const resume = resumeLimitedStep(f.store, { workflows: f.workflows, queue: f.queue }, f.store.session(run), async () => {});
  if (failure === 'start') {
    await expect(resume).rejects.toThrow(error);
    expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: other.id }));
  } else {
    await resume;
    expect(start).not.toHaveBeenCalled();
  }
  start.mockRestore();
  expect(check).toHaveBeenCalledOnce();
  const paused = () => {
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'paused', startError: { message: error } });
    expect(f.store.latestSession(other.id)).toBeNull();
    expect(f.starts).toHaveLength(1);
    expect(f.wait(run)).toMatchObject({ cardId: part.id, ask: 'blocked', resumeAt: null, detail: expect.stringContaining('Prüfung der Ausgangskarte') });
    expect(agentQuestions(f.store, projectId)[0]?.delivery).toBe('prepared');
  };
  paused();
  f.reopen();
  await f.at(3);
  paused();
  expect(check).toHaveBeenCalledOnce();
  // An older application can still replace the decision without clearing the new column.
  f.store.db.prepare('UPDATE session_limit_waits SET detail = ? WHERE session_id = ?').run('Older decision', run);
  expect(f.wait(run)?.detail).toBe('Older decision');
  askAboutLimitWait(f.store.db, run, 'blocked', 'A different decision');
  f.reopen();
  expect(f.wait(run)?.detail).toBe('A different decision');
  expect(f.store.db.prepare('SELECT resume_blocker FROM session_limit_waits WHERE session_id = ?').pluck().get(run)).toBeNull();
});
