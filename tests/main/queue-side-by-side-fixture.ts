import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { ReviewAnswer } from '../../src/shared/design-review';
import type { WorkflowStep } from '../../src/shared/types';
import { cardStartParts, composeStart } from '../../src/main/start-package';
import { AgentSpawnError, DONE_MARKER, type CardStart, type SessionRunner } from '../../src/main/cli';
import { releaseCardWaits } from '../../src/main/card-waits';
import type { CodexUsageLimit } from '../../src/main/codex-usage-limit';
import { CardTests } from '../../src/main/card-tests';
import { DesignAutomation } from '../../src/main/design-automation';
import { DesignChecks } from '../../src/main/design-check';
import { DesignReviews } from '../../src/main/design-reviews';
import { ReviewFailure } from '../../src/main/isolated-claude-review';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { reserveCardSession, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { ProjectQueueEngine, type testCompletedQueueCard } from '../../src/main/queue';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch, recordSessionStartPackage } from '../../src/main/session-evidence';
import { recordGitCaptureSettled, recordProcessExited } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';
import { UsageLimitMonitor } from '../../src/main/usage-limit-monitor';
import { WorkflowEngine } from '../../src/main/workflows';

const MINUTE = 60_000;
const open: Array<{ dispose: () => void }> = [];
export function closeBoards(): void { for (const board of open.splice(0)) board.dispose(); }

export interface BoardOptions {
  cards?: number; capacity?: number; git?: boolean; steps?: Partial<WorkflowStep>[]; check?: typeof testCompletedQueueCard;
  qa?: (store: StudioStore, projectId: string, workflowId: string, cardId: string) => Promise<void>;
}

/** Real board, workflows, queue and Git folders. Only the agent process, the record of Codex and the clock are replaced. */
export function board(options: BoardOptions = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-queue-side-'));
  const file = join(root, 'studio.sqlite');
  const path = join(root, 'project');
  mkdirSync(path);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const commit = (cwd: string, name: string, text: string) => {
    writeFileSync(join(cwd, name), text); git(cwd, 'add', '--', name); git(cwd, 'commit', '-qm', 'Synthetic change'); return git(cwd, 'rev-parse', 'HEAD');
  };
  if (options.git !== false) {
    git(path, 'init', '-q', '-b', 'main');
    commit(path, 'package.json', JSON.stringify({ name: 'synthetic', version: '1.0.0', scripts: { verify: 'node -e "process.exit(0)"' } }));
  }
  let store = new StudioStore(file);
  const project = store.createProject({ name: 'Beispielprojekt', path });
  const columns = store.snapshot(project.id).columns;
  const codex = store.agents().find(agent => agent.kind === 'codex')!;
  const claude = store.agents().find(agent => agent.kind === 'claude')!;
  const card = (title: string) => store.createCard({ projectId: project.id, columnId: columns[0]!.id, title, description: 'Synthetic task' });
  const cards = Array.from({ length: options.cards ?? 10 }, (_, index) => card(`Karte ${index + 1}`));
  if (options.capacity) setProjectRunCapacity(store, { projectId: project.id, capacity: options.capacity });
  const steps = (options.steps ?? [{}]).map((step, index) => ({ id: `step-${index}`, columnId: columns[index + 2]!.id, agentId: codex.id, requireApproval: false, ...step }));
  const templateCard = store.createCard({ projectId: project.id, columnId: columns[1]!.id, title: 'Vorlage' });
  const template = store.createWorkflow({ projectId: project.id, name: 'Ablauf', cardIds: [templateCard.id], steps });
  const state = { now: Date.now(), online: true, spawnFails: false, refuses: '', stops: [] as string[], limits: new Map<string, CodexUsageLimit>() };
  const starts: Array<CardStart & { sessionId: string; title: string; folder: string | null }> = [];

  const runner = {
    hasLiveProcess: (id: string) => store.session(id).state === 'running',
    hasUnsentInput: () => false,
    stop: (id: string) => { state.stops.push(store.card(store.session(id).cardId).title); store.finishSession(id, 'stopped', null); },
    resumeCodex: () => { throw new Error('A one-shot run is never opened in a terminal'); },
    start: (input: CardStart) => {
      if (state.spawnFails) throw new AgentSpawnError('Synthetic start failure');
      if (state.refuses === store.card(input.cardId).title) throw new Error('Synthetic refusal');
      const agent = store.agent(input.agentId!);
      const folder = input.useWorktree ? ensureCardWorktree(store, input.cardId).path : null;
      const session = reserveCardSession(store, { cardId: input.cardId, agentId: agent.id, worktreePath: folder ?? undefined, codexEphemeral: agent.kind === 'codex' });
      if (agent.kind === 'codex') store.linkCodexThread(session.id, input.conversation?.id ?? randomUUID());
      recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'argv',
        git: options.git === false ? { scope: 'project', head: null, dirty: null, checkedAt: new Date(state.now).toISOString() }
          : captureRunGit(folder ?? path, folder ? 'card-worktree' : 'project') });
      const hasAnswers = !input.readOnly && store.db.prepare('SELECT 1 FROM agent_questions WHERE card_id = ? AND answer_id IS NOT NULL').get(input.cardId);
      if (hasAnswers) {
        const drafts = cardStartParts(store, { cardId: input.cardId, checkout: { path: folder ?? path, ownFolder: !!folder } });
        recordSessionStartPackage(store, session.id, composeStart(drafts), drafts.find(part => part.id === 'answers')?.pendingQuestions);
      } else {
        recordSessionStartPackage(store, session.id, { characters: 1, parts: input.readOnly ? [{ id: 'review', characters: 1 }] : [], left: [] });
      }
      starts.push({ ...input, sessionId: session.id, title: store.card(input.cardId).title, folder });
      return store.session(session.id);
    },
  } as unknown as SessionRunner;

  /** Design reviews in the order in which they began. Nobody reviews until a test chooses somebody. */
  const reviewed: Array<{ title: string; prompt: string; answer: (value: ReviewAnswer) => void }> = [];
  /** Tests of finished cards in the order in which they began. */
  const tested: Array<{ end: (exitCode: number) => void }> = [];
  /** Only code gets a test. */
  let ending = 'txt';
  let workflows!: WorkflowEngine, queue!: ProjectQueueEngine, monitor!: UsageLimitMonitor, reviews!: DesignReviews, tests!: CardTests, design!: DesignAutomation;
  const wire = () => {
    workflows = new WorkflowEngine(store, runner, () => state.online);
    reviews = new DesignReviews(store, { every: 5, onFree: projectId => { queue.resumeWaiting(); queue.onBoardChanged(projectId); },
      run: ({ prompt, signal }) => new Promise((answer, refuse) => {
        signal.addEventListener('abort', () => refuse(new ReviewFailure('stopped')), { once: true });
        reviewed.push({ title: cards.find(item => prompt.includes(`${item.title}\n`))?.title ?? '', prompt, answer });
      }) });
    tests = new CardTests(store, { every: 5, onFree: projectId => { queue.resumeWaiting(); queue.onBoardChanged(projectId); },
      run: (_folder, _script, _time, signal) => new Promise(resolve => {
        const end = (exitCode: number | null) => resolve({ exitCode, output: '', timedOut: false });
        signal?.addEventListener('abort', () => end(null), { once: true });
        tested.push({ end });
      }) });
    design = new DesignAutomation(store, reviews, tests, input => runner.start(input));
    queue = new ProjectQueueEngine(store, workflows, () => state.online, options.check, options.qa, runner, design);
    monitor = new UsageLimitMonitor(store, runner, { now: () => state.now, routes: { workflows, queue, online: () => state.online },
      look: async () => null, limitOf: async ({ conversation }) => state.limits.get(conversation) ?? null });
  };
  wire();
  open.push({ dispose: () => { tests.dispose(); reviews.dispose(); queue.dispose(); if (store.db.open) store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } });

  const id = (title: string) => (store.db.prepare('SELECT id FROM cards WHERE project_id = ? AND title = ?').pluck().get(project.id, title) as string);
  const sessionOf = (title: string) => store.latestSession(id(title))!;
  const flowOf = (title: string) => {
    const flow = store.db.prepare('SELECT workflow_id FROM queue_runs WHERE card_id = ?').pluck().get(id(title)) as string | undefined;
    return flow ? store.workflow(flow) : null;
  };
  const end = async (title: string, exitCode: number, message: string | null, output = '') => {
    const { id: sessionId } = sessionOf(title);
    if (output) store.appendOutput(sessionId, output);
    recordProcessExited(store, sessionId, exitCode);
    const session = store.finishSession(sessionId, exitCode === 0 ? 'exited' : 'failed', exitCode);
    const captured = await recordSessionGitResult(store, sessionId, session.worktreePath ?? path);
    recordGitCaptureSettled(store, sessionId, captured);
    await monitor.runEnded(session);
    design.ending(session);
    workflows.onSessionFinished(session, message);
    design.ended(session);
    queue.onSessionFinished(session);
    queue.resumeWaiting();
  };
  return {
    root, path, git, commit, project, columns, codex, claude, cards, card, template, state, starts, id, sessionOf, flowOf, runner,
    get store() { return store; }, get workflows() { return workflows; }, get queue() { return queue; }, get monitor() { return monitor; },
    reviewed, tested, get design() { return design; },
    /** The chosen script runs after every card with code. */
    testsCards: async () => {
      ending = 'js';
      const checks = new DesignChecks(store), { revision, settings, tests: { command } } = await checks.handle({ action: 'settings', projectId: project.id });
      await checks.handle({ action: 'save', projectId: project.id, revision, settings: { ...settings, tests: command!.fingerprint } });
    },
    /** Codex reviews every card whose agent changed a text file. */
    reviewsDesign: async (change = {}) => {
      const checks = new DesignChecks(store), { revision, settings } = await checks.handle({ action: 'settings', projectId: project.id });
      await checks.handle({ action: 'save', projectId: project.id, revision, settings: { ...settings, mode: 'any', rules: { also: ['.txt'], except: [] }, ...change }, reviewer: { agentId: codex.id, model: null, effort: null } });
    },
    start: (input: Partial<Parameters<ProjectQueueEngine['setState']>[0]> = {}) => queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id, ...input }),
    pause: () => queue.setState({ projectId: project.id, state: 'paused' }),
    now: () => store.projectQueue(project.id),
    /** The cards an agent is working on, in the order in which it began. */
    running: () => store.runningSessionsForProject(project.id).map(session => store.card(session.cardId).title)
      .sort((a, b) => starts.findIndex(item => item.title === a) - starts.findIndex(item => item.title === b)),
    active: () => (store.projectQueue(project.id).activeWorkflowIds ?? []).map(flow => store.card(store.workflow(flow).cardIds[0]!).title),
    column: (title: string) => columns.find(item => item.id === store.card(id(title)).columnId)!.name,
    /** The run ends with this final message. */
    end,
    /** The agent committed its work and confirmed the end. */
    succeed: async (title: string, change = true) => {
      const folder = store.cardWorktree(id(title))?.path;
      if (change && folder && sessionOf(title).worktreePath) commit(folder, `${title}.${ending}`, `${title} ${starts.length}`);
      await end(title, 0, `Done\n${DONE_MARKER}`, `Done\n${DONE_MARKER}`);
    },
    fail: (title: string, output = '') => end(title, 1, null, output),
    /** The agent ends in the usual way, but says that it is not done. */
    stopShort: (title: string, output = 'I am waiting for an answer.') => end(title, 0, output, output),
    reachLimit: (title: string, minutes: number | null = 60) => {
      const session = sessionOf(title);
      // The store stamps a start with the real clock. A limit from before the start would belong to an earlier run.
      const reachedAt = new Date(Math.max(state.now, Date.parse(session.startedAt))).toISOString();
      state.limits.set(session.codexThreadId!, { reachedAt, reachedType: 'rate_limit_reached',
        windows: minutes === null ? [] : [{ usedPercent: 100, minutes: 300, resetsAt: new Date(state.now + minutes * MINUTE).toISOString() }] });
      return end(title, 1, null);
    },
    at: async (minutes: number) => { for (let passed = 0; passed < minutes; passed += 1) { state.now += MINUTE; if (vi.isFakeTimers()) vi.setSystemTime(state.now); await monitor.poll(); } },
    /** The app was closed and opened again. */
    reopen: () => { tests.dispose(); reviews.dispose(); queue.dispose(); store.close(); store = new StudioStore(file); wire(); },
  };
}
export type Board = ReturnType<typeof board>;

/** A person started an agent on this card without the queue. The process is replaced, what it left in Git is real. */
export async function runByHand(f: Board, title: string, leaves: { own?: boolean; commit?: string; loose?: string }): Promise<void> {
  const { store } = f, cardId = f.id(title), tree = leaves.own ? ensureCardWorktree(store, cardId) : null, folder = tree?.path ?? f.path;
  const { id } = reserveCardSession(store, { cardId, agentId: f.claude.id, worktreePath: tree?.path });
  recordSessionLaunch(store, { sessionId: id, agentName: f.claude.name, agentKind: 'claude', mode: 'one-shot', configuredModel: null,
    configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'none', git: captureRunGit(folder, tree ? 'card-worktree' : 'project') });
  if (leaves.commit) f.commit(folder, leaves.commit, title);
  if (leaves.loose) writeFileSync(join(folder, leaves.loose), title);
  recordProcessExited(store, id, 0);
  store.finishSession(id, 'exited', 0);
  recordGitCaptureSettled(store, id, await recordSessionGitResult(store, id, folder));
}

/** A person moves the card to the finished ones and confirms that the waiting card may start. */
export function finishByHand(f: Board, title: string, waiting: string): void {
  const done = f.columns.find(item => item.name === 'Done')!;
  f.store.moveCard({ id: f.id(title), columnId: done.id });
  releaseCardWaits(f.store, { prerequisiteCardId: f.id(title), cardIds: [f.id(waiting)], released: true,
    revision: f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.id(title)) as number });
}
