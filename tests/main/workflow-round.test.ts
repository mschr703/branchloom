import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { gitOptions, localGitEnvironment } from '../../src/main/worktree-inspection';
import { saveCardWorkspace } from '../../src/main/card-workspace';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { recordGitCaptureSettled, recordProcessExited } from '../../src/main/session-finalization';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { WorkflowPlanStep } from '../../src/shared/workflow-plan';
import type { WorkflowRoundLimits } from '../../src/shared/workflow-round';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { workflowRoundResults } from '../../src/main/workflow-round-results';
import { answerAgentQuestions, recordAgentQuestion } from '../../src/main/agent-questions';
import { recordAgentHandoff } from '../../src/main/run-handoff';
import { approveIntegration, cardFingerprint, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { attestIntegrationReview, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { suggestDecisions, decideDecisionDraft } from '../../src/main/decisions';
import { addStarterRules } from '../../src/main/review-rules';
import { managerDecisionStale } from '../../src/main/manager-run-decisions';
import { WorkflowEngine } from '../../src/main/workflows';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { CommandTerminalRunner } from '../../src/main/command-terminal';
import { SessionRecoveryMonitor } from '../../src/main/session-recovery';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { ProjectQueueEngine } from '../../src/main/queue';
import * as git from '../../src/main/git-worktree';
import { teamRunGate, TEAM_RUN_BLOCKED } from '../../src/main/team-run-gate';
import { setProjectStudio } from '../../src/main/roblox-studio';
import { saveRoundTrial, workflowRoundTrialPage } from '../../src/main/workflow-round-trial';
import { digest } from '../../src/main/workflow-round-review';
import { TrialFeedback } from '../../src/main/result-trial-feedback';
import { taskRevisionHistory } from '../../src/main/task-revisions';
import { beginTrial, lastResultTrial } from '../../src/main/result-trial';
import { StaticSite } from '../../src/main/team-joint-project';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function setup(mode: 'normal' | 'manual' | 'approval' | 'independent' | 'pairs' = 'normal', checkout?: 'project' | 'own' | 'switch') {
  const root = mkdtempSync(join(tmpdir(), 'workflow-round-'));
  const file = join(root, 'test.sqlite');
  const store = new StudioStore(file);
  const path = checkout ? join(root, 'repo') : root;
  if (checkout) mkdirSync(path);
  const projectId = store.createProject({ name: 'Local', path }).id;
  const [, work, check] = store.snapshot(projectId).columns;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['--task={prompt}', 'private-arg'],
    enabled: true, role: 'coding', model: null });
  const build: WorkflowPlanStep = { columnId: work!.id, role: 'coding', agentId: agent.id,
    requireApproval: false, instruction: 'Build a sample', ...(checkout === 'own' && { useWorktree: true }) };
  const review: WorkflowPlanStep = mode === 'manual'
    ? { columnId: check!.id, role: null, requireApproval: false, instruction: 'Check the sample' }
    : { ...build, columnId: check!.id, requireApproval: true, instruction: 'Review the sample',
      ...(checkout === 'switch' && { useWorktree: true }) };
  const task = (id: string, after: string[], steps: WorkflowPlanStep[] = [build]) =>
    ({ id, title: id, description: 'Sample', after, steps });
  const tasks = mode === 'independent' ? Array.from({ length: 10 }, (_, i) => task('part-' + i, []))
    : mode === 'pairs' ? ['one', 'two', 'three'].map(id => task(id, [], [build, review]))
    : [task('plan', [], [mode === 'approval' ? review : build, review]),
    task('logic', ['plan']), task('hud', ['plan']), task('join', ['logic', 'hud'])];
  const saved = saveWorkflowPlan(store, { projectId, plan: { name: 'Game', tasks }, previous: null });
  const runId = applyWorkflowPlan(store, { ...saved, requestId: 'run', bindings: tasks.map(item => ({ taskId: item.id, card: null })) });
  const flow = (name: string) => store.snapshot(projectId).workflows.find(item => item.plan?.task === name)!;
  const card = (name: string) => flow(name).cardIds[0]!;
  const start = vi.fn((input: Parameters<SessionRunner['start']>[0]) => {
    const tree = input.useWorktree ? git.ensureCardWorktree(store, input.cardId) : null;
    input.beforeRoundSpawn!();
    return reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId!, worktreePath: tree?.path });
  });
  const engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  const status = () => store.snapshot(projectId).workflowRound!;
  const scope = { projectId, runId };
  const preview = (options: Partial<WorkflowRoundLimits> = {}) => engine.rounds.request({
    ...scope, action: 'preview', limits: { approveSteps: true, continueIndependent: false,
      endAt: new Date(Date.now() + 60_000).toISOString(), maxStarts: 5, ...options },
  })!;
  const confirm = (token = preview().token) => engine.rounds.request({ ...scope, action: 'start', token, confirmed: true });
  const finish = (marker = DONE_MARKER) => {
    const active = store.activeSessionForProject(projectId)!;
    store.appendOutput(active.id, marker);
    const stopped = store.finishSession(active.id, 'exited', 0);
    engine.onSessionFinished(stopped);
    return stopped;
  };
  onTestFinished(() => {
    if (store.db.open) { engine.rounds.dispose(); store.close(); }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return { store, engine, file, agent, projectId, scope, status, flow, card, preview, confirm, finish, start };
}

function gitRound(mode: 'project' | 'own' | 'switch', steps: 'independent' | 'normal' | 'pairs' = 'independent') {
  const f = setup(steps, mode);
  const repo = f.store.project(f.projectId).path;
  const command = (cwd: string, ...args: string[]) => execFileSync('git', [...gitOptions, '-c', 'user.name=Round test',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', ...args],
    { cwd, env: localGitEnvironment(), windowsHide: true, encoding: 'utf8' }).trim();
  const run = (...args: string[]) => command(repo, ...args);
  const commit = (text: string) => {
    writeFileSync(join(repo, 'base.txt'), text + '\n');
    run('add', '--', 'base.txt');
    run('commit', '-qm', text);
    return run('rev-parse', 'HEAD');
  };
  run('init', '-q', '--template=', '--initial-branch=development');
  const first = commit('first');
  return { ...f, repo, command, run, commit, first };
}

async function finishGitStep(f: ReturnType<typeof gitRound>, path: string, edit: () => void, afterCapture?: () => void) {
  const session = f.store.activeSessionForProject(f.projectId)!;
  recordSessionLaunch(f.store, { sessionId: session.id, agentName: 'Build', agentKind: 'custom', mode: 'one-shot',
    configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'],
    promptDelivery: 'argv', git: captureRunGit(path, path === f.repo ? 'project' : 'card-worktree') });
  edit();
  f.store.appendOutput(session.id, DONE_MARKER);
  recordProcessExited(f.store, session.id, 0);
  const ended = f.store.finishSession(session.id, 'exited', 0);
  const captured = await recordSessionGitResult(f.store, session.id, path);
  expect(captured).toBe(true);
  recordGitCaptureSettled(f.store, session.id, captured);
  afterCapture?.();
  f.engine.onSessionFinished(ended);
}

/** The agent commits in the folder of its card. */
function finishOwnStep(f: ReturnType<typeof gitRound>, name: string) {
  const folder = f.store.cardWorktree(f.card(name))!.path;
  return finishGitStep(f, folder, () => {
    appendFileSync(join(folder, name + '.txt'), 'done\n');
    f.command(folder, 'add', '--', name + '.txt');
    f.command(folder, 'commit', '-qm', name);
  });
}

/** A person looks at a finished card and adopts it. Returns the new commit of the project. */
function adopt(f: ReturnType<typeof gitRound>, name: string) {
  const cardId = f.card(name);
  enqueueIntegration(f.store, cardId);
  expect(prepareIntegration(f.store, cardId).state).toBe('ready');
  attestIntegrationReview(f.store, { cardId, confirm: true });
  expect(approveIntegration(f.store, { cardId, confirm: true, withoutTest: true }).state).toBe('integrated');
  return f.run('rev-parse', 'HEAD');
}

function evidence(f: ReturnType<typeof setup>, a: ReturnType<typeof f.finish>, b: ReturnType<typeof f.finish>,
  targetHead: string, testedAt: string, seed = 0) {
  const db = f.store.db;
  return [a, b].map((session, index) => {
    const sourceHead = seed ? (seed * 2 + index).toString(16).padStart(40, '0') : (index ? 'c' : 'b').repeat(40);
    db.prepare(`INSERT OR REPLACE INTO session_run_evidence (session_id,agent_name,agent_kind,mode,
      profile_argument_count,sources_json,prompt_delivery,git_scope,git_head,git_dirty,git_checked_at,
      version_check,recorded_at) VALUES (?, 'Agent', 'custom', 'card', 0, '[]', 'none',
      'card-worktree', ?, 0, ?, 'none', ?)`).run(session.id, targetHead, testedAt, testedAt);
    db.prepare(`INSERT OR REPLACE INTO session_run_git_result
      (session_id,git_scope,git_head,git_dirty,git_checked_at,files_json,file_count,truncated,preexisting_changes)
      VALUES (?, 'card-worktree', ?, 0, ?, '["sample.txt"]', 1, 0, 0)`).run(session.id, sourceHead, testedAt);
    return { sessionId: session.id, card: { cardId: session.cardId!, sourceHead } };
  });
}

describe('explicit local workflow rounds', () => {
  it('reads one past activation even after later rounds and the 200 recent sessions, without changing state', () => {
    const f = setup();
    expect(workflowRoundResults(f.store, f.scope)).toBeNull();
    f.confirm(f.preview({ maxStarts: 2 }).token);
    const first = f.finish();
    f.finish();
    const previous = f.status().id;
    f.confirm();
    f.finish(); f.finish(); f.finish();
    const newest = f.status().id;
    const db = f.store.db;
    const later = new Date(Date.now() + 1000).toISOString();
    db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<201)
      INSERT INTO sessions(id,project_id,card_id,agent_id,state,started_at,ended_at,exit_code)
      SELECT 'later-' || i, ?, ?, ?, 'exited', ?, ?, 0 FROM seq`).run(f.projectId, f.card('plan'), f.agent.id, later, later);
    expect(f.store.snapshot(f.projectId).sessions.some(item => item.id === first.id)).toBe(false);
    const changes = () => db.prepare('SELECT total_changes()').pluck().get();
    const before = changes();
    const latest = workflowRoundResults(f.store, f.scope)!;
    expect(latest).toMatchObject({ id: newest, reason: 'complete', olderId: previous, newerId: null });
    const report = workflowRoundResults(f.store, { ...f.scope, activationId: previous })!;
    expect(report).toMatchObject({ id: previous, reason: 'budget', olderId: null, newerId: newest });
    expect(report.tasks[0]).toMatchObject({ currentIssue: 'changed', attempts: [
      { sessionId: first.id, outcome: 'completed', approved: false }, { outcome: 'completed', approved: true },
    ] });
    expect(report.tasks[1]?.attempts).toEqual([]);
    expect(JSON.stringify(report)).not.toMatch(/private-arg|worktreePath|output|sample|prompt|token/i);
    expect(changes()).toBe(before);
    expect(f.start).toHaveBeenCalledTimes(5);
  });

  it('keeps only explicit handoff assumptions from the verified attempt, even after reopening an earlier round', () => {
    const f = setup();
    f.confirm(f.preview({ maxStarts: 2 }).token);
    const first = f.store.activeSessionForProject(f.projectId)!;
    recordAgentHandoff(f.store, first.id, {
      use: 'Assumption: Two platforms.\nAnnahme: Zwei Richtungen.\n- Assumption: Two platforms.',
      open: 'No schedule yet.\nA tentative assumption: maybe later.\nHypothèse : Train court.\n假设：白天。\nДопущение: Лето.',
      checked: 'Do not quote this check.',
    });
    f.store.appendOutput(first.id, 'Assumption: terminal-only data.\n');
    f.finish(); f.finish();
    const activationId = f.status().id;
    f.confirm();
    f.finish(); f.finish(); f.finish();
    const read = () => workflowRoundResults(f.store, { ...f.scope, activationId })!;
    const report = read();
    expect(report.tasks[0]!.attempts[0]!.assumptions).toEqual(['Two platforms.', 'Zwei Richtungen.', 'Train court.', '白天。', 'Лето.']);
    expect(report.tasks[0]!.attempts[1]!.assumptions).toBeUndefined();
    expect(JSON.stringify(report)).not.toMatch(/schedule|tentative|quote this|terminal-only/);
    expect(JSON.stringify(workflowRoundResults(f.store, f.scope))).not.toContain('Two platforms.');
    f.store.db.prepare("UPDATE run_handoffs SET edited_at='later' WHERE session_id=?").run(first.id);
    expect(read().tasks[0]!.attempts[0]!.assumptions).toBeUndefined();
    f.store.db.prepare("UPDATE run_handoffs SET edited_at=NULL, notes_json='bad' WHERE session_id=?").run(first.id);
    expect(read().tasks[0]!.attempts[0]!.assumptions).toBeUndefined();
  });

  it('links unresolved questions to their attempt without exposing answers, private paths or withdrawn sources', () => {
    const f = setup();
    f.confirm();
    const sessionId = f.store.activeSessionForProject(f.projectId)!.id;
    const ask = (question: string) => recordAgentQuestion(f.store, { sessionId, requestId: randomUUID(), question });
    const answer = (question: ReturnType<typeof ask>, send: () => void) =>
      answerAgentQuestions(f.store, { projectId: f.projectId, questionIds: [question.id],
        expectedRevisions: { [question.id]: question.cardRevision }, answer: 'private answer' }, send);
    const open = ask('How wide is the door?');
    const pending = ask('Width in meters?');
    const testAccount = randomUUID();
    const hidden = ask(`Use ${posix.join('/home', testAccount, 'private.txt')}?`);
    answer(ask('Already settled?'), () => {});
    answer(pending, () => { throw Error('private transport error'); });
    recordAgentHandoff(f.store, sessionId, { open: 'Annahme: Eine Tür.' });
    f.engine.rounds.request({ ...f.scope, action: 'stop', activationId: f.status().id });
    f.finish();
    const read = () => workflowRoundResults(f.store, f.scope)!;
    const report = read();
    expect(report.unanswered).toBe(3);
    expect(report.tasks[0]!.attempts[0]!.questions).toEqual(expect.arrayContaining([
      { id: open.id, text: open.question, inbox: true, answered: false },
      { id: pending.id, text: pending.question, inbox: true, answered: true },
      { id: hidden.id, text: null, inbox: true, answered: false },
    ]));
    expect(JSON.stringify(report)).not.toContain(testAccount);
    expect(JSON.stringify(report)).not.toMatch(/private|settled/);
    expect(report.tasks[0]!.attempts[0]!.assumptions).toEqual(['Eine Tür.']);
    // Fill the inbox from unrelated sessions without losing or misdirecting this older question.
    const later = new Date(Date.now() + 1000).toISOString();
    const db = f.store.db;
    db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<5)
      INSERT INTO sessions(id,project_id,card_id,agent_id,state,started_at,ended_at,exit_code)
      SELECT 'other-' || i, ?, ?, ?, 'exited', ?, ?, 0 FROM seq`).run(f.projectId, f.card('hud'), f.agent.id, later, later);
    db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<100)
      INSERT INTO agent_questions(id,project_id,card_id,session_id,request_id,card_revision,question,asked_at)
      SELECT 'other-' || i, ?, ?, 'other-' || (1 + (i-1)/20), 'req-' || i, 0, 'Unrelated question', ? FROM seq`)
      .run(f.projectId, f.card('hud'), later);
    const older = read();
    expect(older.unanswered).toBe(3);
    // Its run ended with it, so the person can still answer. That keeps it before the ones nobody can answer anymore.
    expect(older.tasks[0]!.attempts[0]!.questions?.find(item => item.id === open.id)).toMatchObject({ text: open.question, inbox: true });
    expect(JSON.stringify(older)).not.toContain('Unrelated question');
    // The answer alone starts no card of a round. A person confirms the next one.
    const goOn = vi.fn();
    const [settled] = answerAgentQuestions(f.store, { projectId: f.projectId, questionIds: [open.id], expectedRevisions: { [open.id]: open.cardRevision }, answer: 'One meter.' }, () => {}, goOn);
    expect(settled).toMatchObject({ delivery: 'prepared', deliveryNote: null, inRound: true });
    expect(goOn).not.toHaveBeenCalled();
    f.store.db.prepare("UPDATE agent_questions SET answer_id = NULL, delivery = 'open' WHERE id = ?").run(open.id);
    f.store.db.prepare('INSERT INTO run_reference_access (run_id,member,source_id,withdrawn) VALUES (?,0,?,1)').run(sessionId, randomUUID());
    const withheld = read();
    expect(withheld.unanswered).toBe(3);
    expect(withheld.tasks[0]!.attempts[0]!.questions).toBeUndefined();
    expect(withheld.tasks[0]!.attempts[0]!.assumptions).toBeUndefined();
    f.store.db.prepare('DELETE FROM session_usage_origins WHERE session_id=?').run(sessionId);
    expect(read().unanswered).toBe(0);
    expect(JSON.stringify(read())).not.toContain(sessionId);
  });

  it('keeps ongoing work visible after a stop and withholds a session without its origin or local scope', () => {
    const f = setup();
    f.confirm();
    const activationId = f.status().id;
    expect(() => workflowRoundResults(f.store, { ...f.scope, activationId })).toThrow();
    f.engine.rounds.request({ ...f.scope, action: 'stop', activationId });
    const read = () => workflowRoundResults(f.store, f.scope)!;
    expect(read().tasks[0]).toMatchObject({ currentIssue: 'active', attempts: [{ outcome: 'running' }] });
    const session = f.finish();
    expect(read().tasks[0]?.attempts[0]).toMatchObject({ outcome: 'completed', sessionId: session.id });
    expect(f.start).toHaveBeenCalledTimes(1);
    expect(() => workflowRoundResults(f.store, { ...f.scope, projectId: 'other' })).toThrow();
    expect(() => workflowRoundResults(f.store, { ...f.scope, activationId: 'unknown' })).toThrow();
    f.store.db.prepare('UPDATE workflow_round_attempts SET step_index=1 WHERE session_id=?').run(session.id);
    expect(read().tasks[0]?.attempts[0]).toMatchObject({ outcome: 'missing', sessionId: null });
    f.store.db.prepare('UPDATE workflow_round_attempts SET step_index=0 WHERE session_id=?').run(session.id);
    f.store.db.prepare('UPDATE session_usage_origins SET workflow_id=? WHERE session_id=?').run(f.flow('hud').id, session.id);
    expect(read().tasks[0]).toMatchObject({ currentIssue: 'missing', attempts: [{ outcome: 'missing', sessionId: null }] });
    expect(JSON.stringify(read())).not.toContain(session.id);
    f.store.db.prepare("INSERT INTO team_workspaces (id,name,created_at) VALUES ('w','team','now')").run();
    f.store.db.prepare("INSERT INTO team_projects (project_id,workspace_id,added_at) VALUES (?,'w','now')").run(f.projectId);
    expect(read).toThrow();
  });

  it('reads saved card integration separately from workflow completion and rejects stale review, test and basis', () => {
    const f = setup();
    f.confirm(f.preview({ maxStarts: 2 }).token);
    const session = f.finish();
    f.finish();
    const db = f.store.db;
    const card = f.card('plan');
    const fp = cardFingerprint(f.store, card);
    const current = () => workflowRoundResults(f.store, f.scope)!.tasks[0]!;
    expect(current()).toMatchObject({ savedIntegration: null, currentIssue: null });
    const item = db.prepare(`INSERT INTO integration_items(project_id,card_id,repository_key,target_branch,source_head,
      target_head,card_fingerprint,state,created_at,updated_at) VALUES (?,?,'repo','main','src','dst',?,'ready','now','now')`)
      .run(f.projectId, card, fp).lastInsertRowid;
    db.prepare(`INSERT INTO integration_reviews(item_id,card_id,source_head,target_head,card_fingerprint,reviewed_at)
      VALUES (?,?,'old','dst',?,'now')`).run(item, card, fp);
    expect(current().savedIntegration).toBe('review');
    db.prepare("UPDATE integration_reviews SET source_head='src'").run();
    db.prepare("INSERT INTO integration_test_config VALUES (?, 'test')").run(f.projectId);
    db.prepare(`INSERT INTO integration_test_runs(item_id,card_id,source_head,target_head,card_fingerprint,script_name,
      script_hash,state,exit_code,output_tail,started_at) VALUES (?,?,'src','old',?,'test','hash','passed',0,'private','now')`)
      .run(item, card, fp);
    expect(current().savedIntegration).toBe('test');
    db.prepare("UPDATE integration_test_runs SET target_head='dst'").run();
    expect(current().savedIntegration).toBe('ready');
    db.prepare("UPDATE integration_test_runs SET state='failed',exit_code=1").run();
    expect(current().savedIntegration).toBe('testFailed');
    setIntegrationTestScript(f.store, { projectId: f.projectId, scriptName: '' });
    expect(current().savedIntegration).toBe('testFailed');
    setIntegrationTestScript(f.store, { projectId: f.projectId, scriptName: 'again' });
    db.prepare(`INSERT INTO integration_test_runs(item_id,card_id,source_head,target_head,card_fingerprint,script_name,
      script_hash,state,output_tail,started_at) VALUES (?,?,'src','dst',?,'again','hash','running','','now')`)
      .run(item, card, fp);
    expect(current().savedIntegration).toBe('testFailed');
    db.prepare("UPDATE integration_test_runs SET state='passed',exit_code=0 WHERE script_name='again'").run();
    expect(current().savedIntegration).toBe('ready');
    db.prepare('INSERT INTO run_reference_access (run_id,member,source_id,withdrawn) VALUES (?,0,?,1)').run(session.id, randomUUID());
    expect(current()).toMatchObject({ currentIssue: 'changed', savedIntegration: 'stale' });
    expect(current().attempts[0]?.outcome).toBe('completed');
    db.prepare("UPDATE integration_items SET state='integrated'").run();
    expect(current().savedIntegration).toBe('integrated');
    db.prepare('DELETE FROM run_reference_access WHERE run_id=?').run(session.id);
    db.prepare(`INSERT INTO worktree_basis_receipts (session_id,branch,worktree_created_at,previous_head,next_head,attempt_id,prepared_at)
      VALUES (?,'branch','now','old','new','attempt','now')`).run(session.id);
    expect(current()).toMatchObject({ currentIssue: 'basis', savedIntegration: 'stale' });
    expect(current().attempts[0]?.outcome).toBe('completed');
    db.prepare("UPDATE integration_items SET source_kind='member-transfer'").run();
    expect(current().savedIntegration).toBeNull();
    db.prepare('DELETE FROM worktree_basis_receipts').run();
    f.store.updateCard({ id: card, title: 'Edited' });
    expect(current().currentIssue).toBe('changed');
  });

  it('runs two steps and a fork and join serially, never treating a round grant as manual approval', () => {
    const f = setup();
    const preview = f.preview();
    expect(preview.tasks.map(item => item.title)).toEqual(['plan', 'logic', 'hud', 'join']);
    expect(JSON.stringify(preview)).not.toContain('private-arg');
    expect(f.start).not.toHaveBeenCalled();
    f.confirm(preview.token);
    expect(f.status().attempts).toHaveLength(1);
    const first = f.finish();
    f.engine.onSessionFinished(first);
    expect(f.status().attempts).toHaveLength(2);
    expect(f.store.isStepApproved(f.flow('plan').id, 1)).toBe(false);
    f.finish();
    expect(f.flow('logic').state).toBe('running');
    f.finish();
    expect(f.flow('join').state).toBe('draft');
    f.finish();
    expect(f.flow('join').state).toBe('running');
    f.finish();
    expect(f.status().reason).toBe('complete');
    expect(f.status().attempts.map(item => item.approved)).toEqual([false, true, false, false, false]);
    expect(f.status().attempts.every(row => row.completed && row.sessionId)).toBe(true);
    expect(f.start).toHaveBeenCalledTimes(5);
    expect(() => f.confirm(preview.token)).toThrow();
  });

  it('validates limits and rejects a changed review, stale stop, other workflow and competing queue', () => {
    const f = setup();
    expect(() => f.preview({ maxStarts: 101 })).toThrow();
    expect(() => f.preview({ maxStarts: 1.5 })).toThrow();
    expect(() => f.preview({ endAt: new Date(Date.now() + 86_405_000).toISOString() })).toThrow();
    const token = f.preview().token;
    f.store.updateCard({ id: f.card('hud'), title: 'Edited' });
    expect(() => f.confirm(token)).toThrow();
    expect(f.start).not.toHaveBeenCalled();
    f.confirm();
    expect(() => f.engine.rounds.request({ ...f.scope, action: 'stop', activationId: 'stale' })).toThrow();
    expect(() => f.engine.setState({ id: f.flow('logic').id, state: 'running' })).toThrow(/Arbeitsrunde/);
    expect(() => new ProjectQueueEngine(f.store, f.engine).setState({ projectId: f.projectId, state: 'running' })).toThrow(/Arbeitsrunde/);
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('charges failed starts, reports the blocker and never retries automatically', () => {
    const f = setup();
    f.start.mockImplementationOnce(() => { throw new Error('launcher unavailable'); });
    f.confirm();
    expect(f.status()).toMatchObject({ reason: 'blocked', attempts: [{ sessionId: null }] });
    expect(workflowRoundResults(f.store, f.scope)?.tasks[0]?.attempts[0]).toMatchObject({ outcome: 'unattached', sessionId: null });
    expect(f.flow('plan').startError?.message).toContain('launcher unavailable');
    expect(f.preview().tasks.every(task => !task.steps.length)).toBe(true);
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('enforces the cap inside a card and checks expiry again immediately before spawning', () => {
    const f = setup();
    f.confirm(f.preview({ maxStarts: 1 }).token);
    f.finish();
    expect(f.status().reason).toBe('budget');
    expect(f.flow('plan')).toMatchObject({ state: 'paused', currentStep: 1 });
    expect(f.start).toHaveBeenCalledTimes(1);
    const g = setup();
    vi.useFakeTimers();
    const spawn = vi.fn();
    g.start.mockImplementationOnce(input => {
      vi.setSystemTime(new Date(Date.now() + 70_000));
      input.beforeRoundSpawn!();
      spawn();
      throw new Error('unexpected');
    });
    g.confirm();
    expect(spawn).not.toHaveBeenCalled();
    expect(g.status().reason).toBe('expired');
  });

  it.each(['stop', 'offline', 'pause', 'deadline'] as const)('leaves the live process alone on %s and ignores a late exit', action => {
    vi.useFakeTimers();
    const f = setup();
    f.confirm(f.preview({ continueIndependent: true }).token);
    if (action === 'stop') f.engine.rounds.request({ ...f.scope, action, activationId: f.status().id });
    if (action === 'pause') setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
    if (action === 'offline') new SessionRecoveryMonitor(f.store, () => false, () => true, vi.fn()).poll();
    if (action === 'deadline') vi.advanceTimersByTime(60_001);
    expect(f.store.activeSessionForProject(f.projectId)).toBeTruthy();
    expect(f.status().endedAt).toBeTruthy();
    f.finish();
    expect(f.flow('plan').state).toBe('paused');
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('pauses an automatic route when its current card was completed (reopened=%s)', reopened => {
    vi.useFakeTimers();
    const f = setup();
    f.confirm();
    const id = f.card('plan');
    f.store.setCardCompleted({ id, completed: true });
    if (reopened) f.store.setCardCompleted({ id, completed: false });
    f.finish();
    expect(f.start).toHaveBeenCalledTimes(1);
    expect(f.flow('plan')).toMatchObject({ state: 'paused', currentStep: 0 });
    expect(f.status()).toMatchObject({ reason: 'blocked', attempts: [{ completed: false }] });
    expect(f.flow('logic').state).toBe('draft');
  });

  it('rejects a stale completion at the final authorization boundary before process spawn', () => {
    const f = setup();
    const spawn = vi.fn();
    f.start.mockImplementationOnce(input => {
      f.store.setCardCompleted({ id: input.cardId, completed: true });
      input.beforeRoundSpawn!();
      spawn();
      throw new Error('unexpected');
    });
    f.confirm();
    expect(spawn).not.toHaveBeenCalled();
    expect(f.status().reason).toBe('changed');
  });

  it('revokes an unused preview on pause even after immediate resume, without blocking a fresh approval', () => {
    vi.useFakeTimers();
    const f = setup();
    const token = f.preview().token;
    setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
    setProjectRunPause(f.store, { projectId: f.projectId, paused: false });
    expect(() => f.confirm(token)).toThrow();
    expect(f.start).not.toHaveBeenCalled();
    f.confirm();
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('never restores preview permission from a previous app lifetime', () => {
    const f = setup();
    const token = f.preview().token;
    f.store.close();
    const reopened = new StudioStore(f.file);
    try {
      const engine = new WorkflowEngine(reopened, { start: f.start } as unknown as SessionRunner);
      expect(() => engine.rounds.request({ ...f.scope, action: 'start', token, confirmed: true })).toThrow();
      expect(f.start).not.toHaveBeenCalled();
      expect(reopened.snapshot(f.projectId).workflowRound).toBeUndefined();
    } finally { reopened.close(); }
  });

  it('blocks command terminals before resolving any checkout while a round owns the project', () => {
    const f = setup();
    f.confirm();
    const spawn = vi.fn();
    const runner = new CommandTerminalRunner(f.store, vi.fn(), spawn);
    for (const cardId of [undefined, f.card('logic')]) {
      expect(() => runner.start({ projectId: f.projectId, cardId, shell: 'cmd' })).toThrow(/Arbeitsrunde/);
    }
    expect(spawn).not.toHaveBeenCalled();
    expect(f.store.commandTerminals(f.projectId)).toHaveLength(0);
    expect(f.status().endedAt).toBeNull();
  });

  it.skipIf(process.platform !== 'win32')('does not release a stopped command terminal to a round until its own PTY exits', () => {
    const f = setup();
    let exit!: (e: { exitCode: number }) => void;
    const child = { onData: vi.fn(), onExit: vi.fn(fn => { exit = fn; }), kill: vi.fn() };
    const runner = new CommandTerminalRunner(f.store, vi.fn(), vi.fn(() => child) as unknown as typeof import('node-pty').spawn);
    const shell = runner.start({ projectId: f.projectId, shell: 'cmd' });
    runner.stop(shell.id);
    try {
      expect(child.kill).toHaveBeenCalledOnce();
      expect(f.store.commandTerminal(shell.id).state).toBe('stopped');
      expect(() => f.preview()).toThrow('beschäftigt');
      expect(f.start).not.toHaveBeenCalled();
    } finally { exit({ exitCode: 143 }); runner.dispose(); }
    f.confirm();
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('requires a new review after an intervening terminal without locking out older stop receipts', () => {
    const f = setup();
    const token = f.preview().token;
    const shell = f.store.createCommandTerminal({ projectId: f.projectId, shell: 'cmd' });
    f.store.finishCommandTerminal(shell.id, 'stopped', null);
    expect(() => f.confirm(token)).toThrow('Freigabe');
    expect(f.start).not.toHaveBeenCalled();
    f.confirm();
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('rechecks the terminal at the final round launch boundary', () => {
    const f = setup();
    const spawned = vi.fn();
    f.start.mockImplementationOnce(input => {
      f.store.createCommandTerminal({ projectId: f.projectId, shell: 'cmd' });
      input.beforeRoundSpawn!();
      spawned();
      throw Error('unexpected');
    });
    f.confirm();
    expect(spawned).not.toHaveBeenCalled();
    expect(f.status().reason).toBe('changed');
  });

  it('preserves interrupted evidence across restart without a launch grant', () => {
    vi.useFakeTimers();
    const f = setup();
    f.confirm();
    f.store.close();
    const reopened = new StudioStore(f.file);
    try {
      const snapshot = reopened.snapshot(f.projectId);
      expect(snapshot.workflowRound).toMatchObject({ reason: 'restart', attempts: [{ completed: null }] });
      expect(snapshot.workflows.some(item => item.state === 'running')).toBe(false);
      expect(snapshot.interruptedSessions).toHaveLength(1);
      expect(workflowRoundResults(reopened, f.scope)).toMatchObject({ reason: 'restart', tasks: [
        { currentIssue: 'interrupted', attempts: [{ outcome: 'interrupted', sessionId: snapshot.workflowRound!.attempts[0]!.sessionId }] },
        { attempts: [] }, { attempts: [] }, { attempts: [] },
      ] });
    } finally { reopened.close(); }
  });

  it('pins a preview to the project commit and starts two cards after a freshly confirmed fast-forward', () => {
    const f = gitRound('own');
    const card = f.card('part-0');
    f.run('switch', '-q', '-c', 'approved');
    const second = f.commit('approved');
    f.run('switch', '-q', 'development');
    const old = f.preview().token;
    f.run('merge', '--ff-only', 'approved');
    expect(() => f.confirm(old)).toThrow('Freigabe');
    expect(f.start).not.toHaveBeenCalled();
    expect(f.store.cardWorktree(card)).toBeFalsy();
    f.confirm(f.preview({ maxStarts: 2 }).token);
    f.finish(); f.finish();
    expect(f.status().reason).toBe('budget');
    expect(f.start).toHaveBeenCalledTimes(2);
    for (const id of [card, f.card('part-1')])
      expect(f.command(f.store.cardWorktree(id)!.path, 'rev-parse', 'HEAD')).toBe(second);
  }, 90_000);

  it('checks the chosen base as well as the current project branch before confirmation', () => {
    const f = gitRound('own'), card = f.card('part-0');
    f.run('branch', 'selected');
    f.commit('second');
    saveCardWorkspace(f.store.db, card, { folder: 'own', baseRef: 'refs/heads/selected' });
    const old = f.preview().token;
    f.run('switch', '-q', 'selected');
    f.run('merge', '--ff-only', 'development');
    f.run('switch', '-q', 'development');
    expect(() => f.confirm(old)).toThrow('Freigabe');
    expect(f.start).not.toHaveBeenCalled();
    expect(f.store.cardWorktree(card)).toBeFalsy();
  }, 60_000);

  it('stops before moving a second step to a different project branch at the same commit', () => {
    const f = gitRound('project', 'normal');
    f.confirm();
    expect(f.start).toHaveBeenCalledOnce();
    const card = f.card('plan');
    const before = f.store.card(card).columnId;
    f.run('checkout', '-qb', 'another-task');
    f.finish();
    expect(f.start).toHaveBeenCalledOnce();
    expect(f.store.card(card).columnId).toBe(before);
    expect(f.status().reason).toBe('changed');
  });

  it('checks the branch again at the actual second launch boundary', () => {
    const f = gitRound('project', 'normal');
    f.confirm();
    const spawned = vi.fn();
    f.start.mockImplementationOnce(input => {
      f.run('checkout', '-qb', 'intervening-branch');
      input.beforeRoundSpawn!();
      spawned();
      throw Error('unexpected');
    });
    f.finish();
    expect(f.start).toHaveBeenCalledTimes(2);
    expect(spawned).not.toHaveBeenCalled();
    expect(f.status().reason).toBe('changed');
  });

  it('keeps the approved card checkout after the first agent commits its own work', async () => {
    const f = gitRound('own', 'normal');
    f.confirm();
    const folder = f.store.cardWorktree(f.card('plan'))!.path;
    await finishGitStep(f, folder, () => {
      writeFileSync(join(folder, 'added.txt'), 'new work');
      f.command(folder, 'add', '--', 'added.txt');
      f.command(folder, 'commit', '-qm', 'Build');
    });
    expect(f.start).toHaveBeenCalledTimes(2);
    expect(f.store.activeSessionForProject(f.projectId)?.worktreePath).toBe(folder);
  }, 90_000);

  it('creates a new checkout from the project step actually observed at exit', async () => {
    const f = gitRound('switch', 'normal');
    f.confirm();
    await finishGitStep(f, f.repo, () => f.commit('first delivered'));
    const folder = f.store.activeSessionForProject(f.projectId)?.worktreePath;
    expect(folder).toBeTruthy();
    expect(f.command(folder!, 'rev-parse', 'HEAD')).toBe(f.run('rev-parse', 'HEAD'));
  }, 90_000);

  it('holds a second step before moving when another commit appears after capture', async () => {
    const f = gitRound('project', 'normal');
    f.confirm();
    const before = f.store.card(f.card('plan')).columnId;
    await finishGitStep(f, f.repo, () => f.commit('sent'), () => f.commit('new'));
    expect(f.status().reason).toBe('changed');
    expect(f.store.card(f.card('plan')).columnId).toBe(before);
    expect(f.start).toHaveBeenCalledOnce();
  }, 90_000);

  it('holds a second launch when another commit appears after reservation', async () => {
    const f = gitRound('project', 'normal');
    f.confirm();
    const spawned = vi.fn();
    f.start.mockImplementationOnce(input => {
      f.commit('late');
      input.beforeRoundSpawn!();
      spawned();
      throw Error('unexpected');
    });
    await finishGitStep(f, f.repo, () => f.commit('sent'));
    expect(spawned).not.toHaveBeenCalled();
    expect(f.status().reason).toBe('changed');
  }, 90_000);

  it('checks the prepared card checkout just before spawn even on an independent first step', () => {
    const f = gitRound('own');
    const spawned = vi.fn();
    f.start.mockImplementationOnce(input => {
      const tree = git.ensureCardWorktree(f.store, input.cardId);
      f.command(tree.path, 'commit', '--allow-empty', '-qm', 'intervening commit');
      input.beforeRoundSpawn!();
      spawned();
      throw Error('unexpected');
    });
    f.confirm();
    expect(spawned).not.toHaveBeenCalled();
    expect(f.flow('part-0').startError?.message).toContain('Git-Basis');
    expect(f.status().reason).toBe('changed');
    expect(f.run('rev-parse', 'HEAD')).toBe(f.first);
  }, 60_000);

  it('does not silently approve another project commit just because the preceding tool exited successfully', async () => {
    const f = gitRound('project');
    f.confirm();
    await finishGitStep(f, f.repo, () => f.commit('manual change during work'));
    expect(f.status().reason).toBe('changed');
    expect(f.flow('part-1').state).toBe('draft');
    expect(f.flow('part-1').startError?.message).toContain('Git-Basis');
    expect(f.start).toHaveBeenCalledTimes(1);
    f.confirm();
    expect(f.start).toHaveBeenCalledTimes(2);
  }, 90_000);

  it('goes on after a person adopts a finished card, also with a card that begins later and commits its own work', async () => {
    const f = gitRound('own', 'pairs');
    f.confirm(f.preview({ maxStarts: 10 }).token);
    await finishOwnStep(f, 'one');
    await finishOwnStep(f, 'one');
    // The second card already works in a folder from before the adoption.
    const adopted = adopt(f, 'one');
    expect(adopted).not.toBe(f.first);
    await finishOwnStep(f, 'two');
    await finishOwnStep(f, 'two');
    expect(f.command(f.store.cardWorktree(f.card('three'))!.path, 'rev-parse', 'HEAD')).toBe(adopted);
    await finishOwnStep(f, 'three');
    await finishOwnStep(f, 'three');
    expect(f.start).toHaveBeenCalledTimes(6);
    expect(f.status().reason).toBe('complete');
  }, 180_000);

  it('still ends the round when another commit follows the adoption', async () => {
    const f = gitRound('own');
    f.confirm();
    await finishOwnStep(f, 'part-0');
    adopt(f, 'part-0');
    f.commit('by hand');
    await finishOwnStep(f, 'part-1');
    expect(f.start).toHaveBeenCalledTimes(2);
    expect(f.status().reason).toBe('changed');
  }, 120_000);

  it.each([[true, 3, null], [false, 2, 'changed']] as const)('follows cards adopted together only once that is recorded (%s)', async (recorded, starts, reason) => {
    const f = gitRound('own'), at = new Date().toISOString();
    f.confirm();
    await finishOwnStep(f, 'part-0');
    f.store.db.prepare(`INSERT INTO integration_batches (id,project_id,first_item_id,item_ids,cards,target_branch,target_head,result_head,script_name,tested_at,integrated_at)
      VALUES ('together',?,1,'[]','[]','development',?,?,'test',?,?)`).run(f.projectId, f.first, f.commit('two cards'), at, recorded ? at : null);
    await finishOwnStep(f, 'part-1');
    expect(f.start).toHaveBeenCalledTimes(starts);
    expect(f.status().reason).toBe(reason);
  }, 120_000);

  it('blocks remaining work at another commit after restart and permits the original basis after review', () => {
    // The old process's timer cannot outlive a real restart.
    vi.useFakeTimers();
    const f = gitRound('project');
    f.confirm(f.preview({ continueIndependent: true, maxStarts: 2 }).token);
    const activationId = f.status().id, sessionId = f.store.activeSessionForProject(f.projectId)!.id;
    f.store.close();
    const store = new StudioStore(f.file);
    const start = vi.fn((input: Parameters<SessionRunner['start']>[0]) => {
      input.beforeRoundSpawn!();
      return reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId! });
    });
    const engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
    try {
      store.acknowledgeInterruptedSession({ sessionId, projectId: f.projectId });
      const remaining = () => engine.rounds.request({ ...f.scope, action: 'remaining', activationId })!;
      f.run('switch', '-q', '-c', 'other');
      f.commit('unrelated');
      expect(remaining).toThrow('Prüfe die Arbeitsrunde neu');
      expect(start).not.toHaveBeenCalled();
      f.run('switch', '-q', 'development');
      const verified = remaining();
      expect(verified.limits.maxStarts).toBe(1);
      expect(start).not.toHaveBeenCalled();
      engine.rounds.request({ ...f.scope, action: 'start', token: verified.token, confirmed: true });
      expect(start).toHaveBeenCalledTimes(1);
      expect(start.mock.calls[0]![0].cardId).toBe(verified.tasks[1]!.cardId);
    } finally { engine.rounds.dispose(); store.close(); }
  }, 60_000);

  it('requires a new review after reopening SQLite and starts only the untouched independent branch with the original deadline', () => {
    vi.useFakeTimers();
    const f = setup();
    const limits = f.preview({ continueIndependent: true, maxStarts: 4 });
    f.confirm(limits.token);
    f.finish(); f.finish();
    const activationId = f.status().id;
    const sessionId = f.store.activeSessionForProject(f.projectId)!.id;
    const next = f.card('hud');
    expect(f.status().attempts).toHaveLength(3);
    const saved = f.store.db.prepare('SELECT remainder_json FROM workflow_rounds').pluck().get();
    expect(saved).not.toMatch(/private-arg|sample|prompt|synthetic/i);
    f.store.close();
    vi.advanceTimersByTime(10_000);
    const reopened = new StudioStore(f.file);
    const start = vi.fn((input: Parameters<SessionRunner['start']>[0]) => {
      input.beforeRoundSpawn!();
      return reserveCardSession(reopened, { cardId: input.cardId, agentId: input.agentId! });
    });
    const engine = new WorkflowEngine(reopened, { start } as unknown as SessionRunner);
    try {
      const remaining = () => engine.rounds.request({ ...f.scope, action: 'remaining', activationId })!;
      expect(reopened.snapshot(f.projectId).workflowRound).toMatchObject({ reason: 'restart', canReviewRemaining: true });
      expect(remaining).toThrow('unterbrochenen Sitzungen');
      reopened.acknowledgeInterruptedSession({ sessionId, projectId: f.projectId });
      const preview = remaining();
      expect(preview.limits).toEqual({ ...limits.limits, maxStarts: 1 });
      expect(preview.tasks.filter(item => item.steps.length).map(item => item.cardId)).toEqual([next]);
      expect(start).not.toHaveBeenCalled();
      const request = { ...f.scope, action: 'start', token: preview.token, confirmed: true } as const;
      engine.rounds.request(request);
      expect(start).toHaveBeenCalledTimes(1);
      expect(start.mock.calls[0]![0].cardId).toBe(next);
      expect(reopened.snapshot(f.projectId).workflowRound!.limits).toEqual(preview.limits);
      expect(() => engine.rounds.request(request)).toThrow();
      new SessionRecoveryMonitor(reopened, () => false, () => true, vi.fn()).poll();
      const latest = reopened.snapshot(f.projectId).workflowRound!;
      expect(latest).toMatchObject({ reason: 'offline' });
      expect(latest.canReviewRemaining).toBeUndefined();
      expect(remaining).toThrow();
      expect(() => engine.rounds.request({ ...f.scope, action: 'remaining', activationId: latest.id })).toThrow();
      expect(start).toHaveBeenCalledTimes(1);
    } finally { engine.rounds.dispose(); reopened.close(); }
  });

  it.each(['deadline', 'pause', 'card', 'rights', 'profile', 'receipt', 'budget', 'team', 'transfer', 'session', 'studio'] as const)(
    'rechecks the remaining scope after offline at confirmation when %s changed', change => {
      vi.useFakeTimers();
      const f = setup();
      f.confirm(f.preview({ continueIndependent: true }).token);
      f.finish(); f.finish();
      const activationId = f.status().id;
      new SessionRecoveryMonitor(f.store, () => false, () => true, vi.fn()).poll();
      const remaining = () => f.engine.rounds.request({ ...f.scope, action: 'remaining', activationId })!;
      expect(remaining).toThrow();
      f.finish();
      const preview = remaining();
      expect(preview.limits.maxStarts).toBe(2);
      expect(() => f.engine.rounds.request({ ...f.scope, action: 'remaining', activationId: 'earlier' })).toThrow();
      const db = f.store.db;
      if (change === 'deadline') vi.advanceTimersByTime(60_001);
      if (change === 'pause') {
        setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
        setProjectRunPause(f.store, { projectId: f.projectId, paused: false });
      }
      if (change === 'card') f.store.updateCard({ id: f.card('hud'), title: 'Revised' });
      if (change === 'session') db.prepare(`INSERT INTO sessions(id,project_id,card_id,agent_id,state,started_at,ended_at,exit_code)
        VALUES ('other', ?, ?, ?, 'exited', 'now', 'now', 0)`).run(f.projectId, f.card('hud'), f.agent.id);
      if (change === 'profile') f.store.saveAgent({ ...f.agent, enabled: false });
      if (change === 'rights') db.prepare("INSERT INTO phase_rules(column_id, access) VALUES (?, 'read-only')")
        .run(f.flow('hud').steps[0]!.columnId);
      if (change === 'receipt') db.prepare("UPDATE workflow_rounds SET remainder_json = NULL").run();
      if (change === 'budget') db.prepare("UPDATE workflow_rounds SET limits_json = json_set(limits_json, '$.maxStarts', 9)").run();
      if (change === 'team') {
        db.prepare("INSERT INTO team_workspaces (id,name,created_at) VALUES ('w','team','now')").run();
        db.prepare("INSERT INTO team_projects (project_id,workspace_id,added_at) VALUES (?,'w','now')").run(f.projectId);
      }
      if (change === 'transfer') {
        db.exec('CREATE TABLE project_team_transfers(project_id TEXT PRIMARY KEY)');
        db.prepare('INSERT INTO project_team_transfers(project_id) VALUES (?)').run(f.projectId);
      }
      if (change === 'studio') setProjectStudio(db, { projectId: f.projectId, shared: false, place: { key: 'id', name: 'Example' } });
      expect(() => f.confirm(preview.token)).toThrow();
      expect(remaining).toThrow();
      expect(f.start).toHaveBeenCalledTimes(3);
    });

  it('offers what is left after an interruption although its cards were sorted, but starts only the cards of the window', () => {
    vi.useFakeTimers();
    const f = setup();
    const label = (text: string) => { for (const name of ['plan', 'hud']) f.store.updateCard({ id: f.card(name), labels: [text] }); };
    const first = f.preview({ continueIndependent: true }).token;
    label('first');
    expect(() => f.confirm(first)).toThrow('Prüfe die Arbeitsrunde');
    f.confirm(f.preview({ continueIndependent: true }).token);
    f.finish(); f.finish();
    const activationId = f.status().id;
    new SessionRecoveryMonitor(f.store, () => false, () => true, vi.fn()).poll();
    f.finish();
    label('second');
    const remaining = () => f.engine.rounds.request({ ...f.scope, action: 'remaining', activationId })!;
    const { token } = remaining();
    label('third');
    expect(() => f.confirm(token)).toThrow('Prüfe die Arbeitsrunde');
    f.confirm(remaining().token);
    expect(f.start).toHaveBeenCalledTimes(4);
  });

  it('does not infer an unchanged Git checkout from a stored worktree path after an interruption', () => {
    const f = setup();
    const folder = f.store.project(f.projectId).path;
    f.store.saveCardWorktree({ projectId: f.projectId, cardId: f.card('hud'), branch: 'hud',
      path: join(folder, 'unverified'), sourceRoot: folder });
    f.confirm(f.preview({ continueIndependent: true }).token);
    f.finish(); f.finish();
    const activationId = f.status().id;
    new SessionRecoveryMonitor(f.store, () => false, () => true, vi.fn()).poll();
    f.finish();
    expect(() => f.engine.rounds.request({ ...f.scope, action: 'remaining', activationId })).toThrow('Worktree');
    expect(f.start).toHaveBeenCalledTimes(3);
  });

  it('blocks Studio when planning and again immediately before process launch, without connecting to Studio', () => {
    const f = setup();
    const configure = () => setProjectStudio(f.store.db, { projectId: f.projectId, shared: false, place: { key: 'id', name: 'Test' } });
    const spawn = vi.fn();
    f.start.mockImplementationOnce(input => {
      configure();
      input.beforeRoundSpawn!();
      spawn();
      throw Error('unexpected');
    });
    f.confirm();
    expect(spawn).not.toHaveBeenCalled();
    expect(f.status().reason).toBe('changed');
    expect(() => f.preview()).toThrow('Studio');
  });

  it('leaves manual steps, declined approvals and haltpoints for the user', () => {
    const f = setup('manual');
    expect(f.preview().tasks[0]?.boundary).toBe('manual');
    f.confirm();
    f.finish();
    expect(f.flow('plan').pauseReason).toBe('manual');
    expect(f.status().reason).toBe('blocked');
    const g = setup('approval');
    const blocked = g.preview({ approveSteps: false });
    expect(blocked.tasks[0]?.boundary).toBe('approval');
    expect(() => g.confirm(blocked.token)).toThrow();
    g.engine.setStepHaltpoint({ id: g.flow('plan').id, afterStepIndex: 0 });
    g.confirm();
    g.finish();
    expect(g.flow('plan').pauseReason).toBe('haltpoint');
    expect(g.start).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('continues independent work only with opt in (%s) and blocks the join on an unanswered question', allow => {
    const f = setup();
    f.confirm(f.preview({ continueIndependent: allow }).token);
    f.finish();
    f.finish();
    const active = f.store.activeSessionForProject(f.projectId)!;
    f.store.db.prepare(`INSERT INTO agent_questions
      (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at)
      VALUES ('q', ?, ?, ?, 'req', 0, 'Confirm?', ?)`).run(f.projectId, active.cardId, active.id, new Date().toISOString());
    f.finish();
    expect(f.flow('logic').startError?.message).toContain('Rückfrage');
    expect(f.flow('hud').state).toBe(allow ? 'running' : 'draft');
    if (allow) f.finish();
    expect(f.flow('join').state).toBe('draft');
    expect(f.status().reason).toBe('blocked');
    expect(workflowRoundResults(f.store, f.scope)?.tasks[1]).toMatchObject({ currentIssue: 'question', attempts: [{ outcome: 'incomplete' }] });
    expect(workflowRoundResults(f.store, f.scope)?.unanswered).toBe(1);
  });

  it.each(['before', 'during'] as const)('blocks the join on a failed ancestor test %s reservation', when => {
    const f = setup();
    f.confirm();
    f.finish(); f.finish(); f.finish();
    const db = f.store.db, cardId = f.card('plan'), fingerprint = cardFingerprint(f.store, cardId);
    const fail = () => {
      const item = db.prepare(`INSERT INTO integration_items(project_id,card_id,repository_key,target_branch,source_head,
        target_head,card_fingerprint,state,created_at,updated_at) VALUES (?,?,'repo','main','src','dst',?,'ready','now','now')`)
        .run(f.projectId, cardId, fingerprint).lastInsertRowid;
      db.prepare("INSERT INTO integration_test_config VALUES (?, 'test')").run(f.projectId);
      db.prepare(`INSERT INTO integration_test_runs(item_id,card_id,source_head,target_head,card_fingerprint,script_name,
        script_hash,state,exit_code,output_tail,started_at) VALUES (?,?,'src','dst',?,'test','hash','failed',1,'private','now')`)
        .run(item, cardId, fingerprint);
      setIntegrationTestScript(f.store, { projectId: f.projectId, scriptName: 'replacement' });
    };
    const spawn = vi.fn();
    if (when === 'before') fail();
    else f.start.mockImplementationOnce(input => {
      fail();
      input.beforeRoundSpawn!();
      spawn();
      throw Error('unexpected');
    });
    f.finish();
    expect(f.flow('join').state).toBe('paused');
    expect(f.flow('join').startError?.message).toContain('Vorgängerkarte');
    expect(spawn).not.toHaveBeenCalled();
    expect(f.store.latestSession(f.card('join'))).toBeNull();
    expect(f.status().attempts).toHaveLength(when === 'before' ? 4 : 5);
  });

  it('keeps older round receipts after preview eviction and ignores successful tests without pages for the limit', () => {
    const f = setup('independent');
    const { store, projectId } = f;
    const targetHead = 'f'.repeat(40);
    const ids: string[] = [];
    const read = (index: number) => workflowRoundResults(store, { ...f.scope, activationId: ids[index]! })!.trial!;
    for (let i = 1; i <= 5; i++) {
      f.confirm(f.preview({ maxStarts: 2 }).token);
      const a = f.finish(), b = f.finish(), testedAt = new Date().toISOString();
      ids.push(f.status().id);
      const sources = evidence(f, a, b, targetHead, testedAt, i);
      for (const session of [a, b])
        store.db.prepare(`INSERT OR REPLACE INTO session_run_git_lines
          (session_id, added, removed, uncounted, mixed, keys_json) VALUES (?,1,0,0,0,'[]')`).run(session.id);
      const site = new StaticSite();
      if (i !== 4) site.put('index.html', 'text/html', Buffer.from('<h1>Test ' + i + '</h1>'));
      const resultHead = String(i).repeat(40);
      store.db.transaction(() => saveRoundTrial(store, { projectId, targetHead, resultHead, testedAt, sources }, site, sources.map(s => s.sessionId))).immediate();
      expect(read(i - 1).resultHead).toBe(resultHead);
      if (i === 4) expect(read(0).pages).toEqual(['index.html']);
    }
    expect(new Set(ids).size).toBe(5);
    expect(read(0)).toMatchObject({ resultHead: '1'.repeat(40), pages: [] });
    expect(read(3).pages).toEqual([]);
    for (const index of [1, 2, 4]) expect(read(index).pages).toEqual(['index.html']);
    expect(store.db.prepare('SELECT COUNT(*) FROM workflow_round_trial_files').pluck().get()).toBe(3);
  });

  function trialWithEarlierRun() {
    const f = setup('independent');
    f.confirm(f.preview({ maxStarts: 3 }).token);
    const first = f.finish(), a = f.finish(), b = f.finish();
    const { store, projectId } = f, { db } = store;
    const targetHead = 'a'.repeat(40), now = Date.now(), earlier = new Date(now).toISOString();
    const testedAt = new Date(now + 1000).toISOString(), later = new Date(now + 2000).toISOString();
    evidence(f, first, a, targetHead, earlier, 3);
    const sources = evidence(f, a, b, targetHead, testedAt);
    for (const session of [a, b]) db.prepare(`INSERT OR REPLACE INTO session_run_git_lines
      (session_id, added, removed, uncounted, mixed, keys_json) VALUES (?,1,0,0,0,'[]')`).run(session.id);
    const test = { projectId, targetHead, resultHead: 'd'.repeat(40), testedAt, sources };
    const scope = { ...f.scope, activationId: f.status().id };
    const record = () => db.transaction(() => saveRoundTrial(store, test, new StaticSite(), [a.id, b.id])).immediate();
    const read = (source = store) => workflowRoundResults(source, scope)!.trial;
    return { f, first, a, store, db, earlier, later, testedAt, targetHead, head: sources[0]!.card.sourceHead, record, read };
  }

  it('does not credit a fast-forward to a commit saved for another session in this project, even after reopening', () => {
    const { f, first, store, db, earlier, targetHead, head, record, read } = trialWithEarlierRun();
    // The author stopped with open files. Only Branchloom's later save mentions the new head.
    db.prepare('UPDATE session_run_git_result SET git_head=?,git_dirty=1 WHERE session_id=?').run(targetHead, first.id);
    db.prepare(`INSERT INTO session_run_saves (head,parent,session_id,follows_run,saved_at,contents_json)
      VALUES (?,?,?,1,?,'{}')`).run(head, targetHead, first.id, earlier);
    record();
    expect(read()).toBeUndefined();
    db.prepare('UPDATE session_run_saves SET follows_run=0 WHERE head=?').run(head);
    record();
    expect(read()).toBeUndefined();

    const project = store.createProject({ name: 'Other', path: mkdtempSync(join(store.project(f.projectId).path, 'other-')) });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Unrelated' });
    const other = store.createSession({ cardId: card.id, agentId: f.agent.id });
    store.finishSession(other.id, 'exited', 0);
    db.prepare('UPDATE session_run_saves SET session_id=?,follows_run=1 WHERE head=?').run(other.id, head);
    record();
    const accepted = read();
    expect(accepted).toBeDefined();
    f.engine.rounds.dispose();
    store.close();
    const reopened = new StudioStore(f.file);
    try {
      expect(read(reopened)).toEqual(accepted);
      reopened.db.prepare('UPDATE session_run_saves SET session_id=? WHERE head=?').run(first.id, head);
      expect(read(reopened)).toBeUndefined();
    } finally { reopened.close(); }
  });

  it('orders overlapping runs by observations of the head and keeps a receipt valid for later readers', () => {
    const { db, first, a, testedAt, later, head, record, read } = trialWithEarlierRun();
    db.prepare('UPDATE sessions SET started_at=? WHERE id=?').run(a.startedAt, first.id);
    db.prepare('UPDATE session_run_git_result SET git_head=? WHERE session_id=?').run(head, first.id);
    record();
    expect(read()).toBeUndefined();
    const finish = (at: string) => db.prepare('UPDATE session_run_git_result SET git_checked_at=? WHERE session_id=?').run(at, first.id);
    finish(testedAt);
    record();
    expect(read()).toBeUndefined();
    finish(later);
    // Even if that other session ended later, it had already seen the same commit at launch.
    db.prepare('UPDATE session_run_evidence SET git_head=? WHERE session_id=?').run(head, first.id);
    record();
    expect(read()).toBeUndefined();
    db.prepare('UPDATE session_run_evidence SET git_checked_at=? WHERE session_id=?').run(later, first.id);
    record();
    expect(read()).toBeDefined();
  });

  it('only assigns tested work of the same closed activation and can still open it after another project test', async () => {
    const f = setup();
    f.confirm(f.preview({ maxStarts: 4 }).token);
    const planSession = f.finish(); f.finish();
    const a = f.finish(), b = f.finish();
    const activationId = f.status().id;
    const db = f.store.db;
    const targetHead = 'a'.repeat(40), testedAt = new Date().toISOString();
    const sources = evidence(f, a, b, targetHead, testedAt);
    const read = () => workflowRoundResults(f.store, { ...f.scope, activationId })!.trial;
    const test = { projectId: f.projectId, targetHead, resultHead: 'd'.repeat(40), testedAt, sources };
    const site = new StaticSite();
    site.put('index.html', 'text/html', Buffer.from('<h1>Sample</h1>'));
    site.put('help.html', 'text/html', Buffer.from('<h1>Help</h1>'));
    const record = (input = test, ids = input.sources.map(s => s.sessionId)) =>
      db.transaction(() => saveRoundTrial(f.store, input, site, ids)).immediate();
    record();
    expect(read()).toBeUndefined();
    for (const session of [a, b]) db.prepare(`INSERT OR REPLACE INTO session_run_git_lines
      (session_id, added, removed, uncounted, mixed, keys_json) VALUES (?, 1, 0, 0, 0, '[]')`).run(session.id);
    db.prepare('UPDATE session_run_git_result SET git_head=? WHERE session_id=?').run(sources[0]!.card.sourceHead, b.id);
    record({ ...test, sources: sources.map(row => ({ ...row, card: { ...row.card, sourceHead: sources[0]!.card.sourceHead } })) });
    expect(read()).toBeUndefined();
    db.prepare('UPDATE session_run_git_result SET git_head=? WHERE session_id=?').run(sources[1]!.card.sourceHead, b.id);
    record({ ...test, sources: [...sources].map(row => ({ ...row, sessionId: a.id })) });
    expect(read()).toBeUndefined();
    const update = (base: string) => db.prepare('UPDATE session_run_evidence SET git_head=? WHERE session_id=?').run(base, b.id);
    // A reviewer that started with the other author's commit may not claim it.
    update(sources[1]!.card.sourceHead);
    record();
    expect(read()).toBeUndefined();
    update(targetHead);
    db.prepare('UPDATE session_run_git_result SET git_dirty=1 WHERE session_id=?').run(b.id);
    record();
    expect(read()).toBeUndefined();
    db.prepare('UPDATE session_run_git_result SET git_dirty=0 WHERE session_id=?').run(b.id);
    record();
    const receipt = read()!;
    const extraWriter = { ...test, resultHead: '9'.repeat(40) };
    record(extraWriter, [a.id, b.id, planSession.id]);
    expect(read()).toEqual(receipt);
    record(extraWriter, [planSession.id, b.id]);
    expect(read()).toEqual(receipt);
    expect(receipt).toMatchObject({ resultHead: test.resultHead, testedAt, pages: ['help.html', 'index.html'],
      cardIds: sources.map(s => s.card.cardId) });
    expect(receipt.id).toMatch(/^[a-f0-9]{64}$/);
    const input = { ...f.scope, activationId, id: receipt.id!, page: 'index.html', viewport: 'desktop' as const };
    const frame = vi.spyOn(StaticSite.prototype, 'frame').mockResolvedValue({ kind: 'missing' });
    // The global project view changes without changing the historical receipt.
    beginTrial(f.store, f.projectId, [planSession.id])({ projectId: f.projectId, targetBranch: 'private-branch', targetHead,
      resultHead: 'f'.repeat(40), scriptName: 'private-test', testedAt, changes: [],
      cards: [{ cardId: f.card('plan'), title: 'Private', sourceHead: targetHead }] }, new StaticSite(), () => {});
    expect(read()).toEqual(receipt);
    await expect(workflowRoundTrialPage(f.store, { ...input, runId: 'other' })).rejects.toThrow();
    await expect(workflowRoundTrialPage(f.store, { ...input, activationId: 'other' })).rejects.toThrow();
    await expect(workflowRoundTrialPage(f.store, { ...input, page: '../index.html' })).rejects.toThrow();
    expect(frame).not.toHaveBeenCalled();
    const opening = workflowRoundTrialPage(f.store, input);
    const skipped = workflowRoundTrialPage(f.store, { ...input, viewport: 'mobile' });
    const latest = workflowRoundTrialPage(f.store, { ...input, page: 'help.html' });
    expect(frame).toHaveBeenCalledTimes(1);
    await expect(skipped).rejects.toThrow();
    const page = await opening;
    await expect(latest).resolves.toMatchObject({ page: 'help.html' });
    expect(frame).toHaveBeenCalledTimes(2);
    expect(page).toEqual({ ...input, frame: { kind: 'missing' } });
    expect(page).not.toHaveProperty('feedbackId');
    f.confirm(); f.finish();
    expect(workflowRoundResults(f.store, f.scope)!.trial).toBeUndefined();
    expect(read()).toEqual(receipt);
    db.prepare('INSERT INTO run_reference_access (run_id,member,source_id,withdrawn) VALUES (?,0,?,0)').run(b.id, randomUUID());
    frame.mockImplementationOnce(async () => {
      db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE run_id=?').run(b.id);
      return { kind: 'missing' as const };
    });
    await expect(workflowRoundTrialPage(f.store, input)).rejects.toThrow();
    expect(read()).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) FROM workflow_round_trials').pluck().get()).toBe(0);
    expect(db.prepare('SELECT COUNT(*) FROM workflow_round_trial_files').pluck().get()).toBe(0);
    expect(lastResultTrial(f.store, f.projectId)?.resultHead).toBe('f'.repeat(40));
  });

  // Use the real round database with synthetic Git receipts and checkout observations.
  function roundFeedbackFixture() {
    const f = setup('independent');
    f.confirm(f.preview({ maxStarts: 4 }).token);
    const sessions = [f.finish(), f.finish(), f.finish(), f.finish()];
    const { projectId, store } = f, { db } = store;
    const targetHead = 'a'.repeat(40), targetBranch = 'main', targetPath = store.project(projectId).path;
    const testedAt = new Date().toISOString(), resultHead = 'd'.repeat(40);
    const sources = [...evidence(f, sessions[0]!, sessions[1]!, targetHead, testedAt),
      ...evidence(f, sessions[2]!, sessions[3]!, targetHead, testedAt, 2)];
    const original = sources.slice(0, 2), scope = { ...f.scope, activationId: f.status().id };
    const site = new StaticSite();
    site.put('index.html', 'text/html', Buffer.from('<p>Original</p>'));
    const path = (cardId: string) => join(targetPath, cardId);
    for (const { id, cardId } of sessions) {
      db.prepare('UPDATE sessions SET worktree_path=? WHERE id=?').run(path(cardId!), id);
      db.prepare(`INSERT OR REPLACE INTO session_run_git_lines
        (session_id, added, removed, uncounted, mixed, keys_json) VALUES (?,1,0,0,0,'[]')`).run(id);
      db.prepare('INSERT INTO run_reference_access (run_id,member,source_id) VALUES (?,0,?)').run(id, randomUUID());
    }
    vi.spyOn(git, 'reviewCardWorktree').mockImplementation((_store, cardId) => ({
      cardId, path: path(cardId), targetBranch, targetHead, targetPath, ahead: 1, blockers: [], sourceStatus: [],
      sourceHead: sources.find(row => row.card.cardId === cardId)!.card.sourceHead,
    } as NonNullable<ReturnType<typeof git.reviewCardWorktree>>));
    const publish = (indices: number[], time = testedAt, head = resultHead) => {
      const rows = indices.map(i => {
        const { sessionId, card } = sources[i]!;
        return { card: { cardId: card.cardId, title: store.card(card.cardId).title, sourceHead: card.sourceHead },
          sessionId, endedAt: store.session(sessionId).endedAt, fingerprint: cardFingerprint(store, card.cardId),
          targetBranch, targetHead, targetPath };
      });
      return beginTrial(store, projectId, rows.map(item => item.sessionId))({
        projectId, targetBranch, targetHead, resultHead: head, testedAt: time, cards: rows.map(item => item.card),
        scriptName: 'sample', changes: [], feedbackSources: Object.fromEntries(rows.map(row =>
          [row.card.cardId, digest(row)])),
      }, site, () => {});
    };
    db.transaction(() => saveRoundTrial(store, { projectId, targetHead, resultHead, testedAt, sources: original },
      site, original.map(item => item.sessionId))).immediate();
    const png = vi.fn((bytes: Buffer) => bytes), feedback = new TrialFeedback(store, png);
    const report = () => workflowRoundResults(store, scope)!;
    const read = () => feedback.requestRound(projectId)(report())!.trial!.feedback;
    const offer = () => {
      const value = read();
      if (!value || typeof value === 'string') throw Error('Expected a verified feedback target.');
      return value;
    };
    const next = new Date(Date.parse(testedAt) + 1_000).toISOString();
    return { f, store, projectId, db, sessions, sources, publish, next, read, offer, report, png, feedback };
  }

  it('distinguishes the same test from a later test of the same commit, and names a missing intersection', () => {
    const { publish, next, read, offer, report, feedback, projectId } = roundFeedbackFixture();
    const saved = report().trial!;
    expect(read()).toBe('unavailable');
    const current = publish([0, 1]);
    expect(current.id).not.toBe(saved.id);
    expect(offer().round.kind).toBe('current');
    publish([0, 1], next);
    const repeat = offer();
    expect(repeat.round).toMatchObject({ kind: 'historical', resultHead: current.resultHead, testedAt: current.testedAt });
    expect(repeat.testedAt).toBe(next);
    const late = feedback.requestRound(projectId);
    publish([2, 3], next);
    expect(read()).toBe('unrelated');
    expect(late(report())!.trial).toEqual(saved);
    expect(report().trial).toEqual(saved);
  });

  it('comments once on the earlier copy, using only the verified common card and no old image or launch grant', () => {
    const { f, db, store, projectId, sessions, publish, next, offer, report, feedback, png } = roundFeedbackFixture();
    const saved = report().trial!, [a, b, c] = sessions;
    const bytes = () => db.prepare('SELECT * FROM workflow_round_trial_files').all();
    const before = bytes();
    expect(before).toHaveLength(1);
    const current = publish([1, 2], next, 'e'.repeat(40));
    const early = offer(), grant = offer();
    const cardId = b!.cardId!;
    expect(grant.cards.map(row => row.cardId)).toEqual([cardId]);
    const input = { source: 'report', round: grant.round, id: current.id, projectId, feedbackId: grant.reportFeedbackId,
      cardId, text: 'Keep the earlier ticket label.', confirm: true, withPicture: false, language: 'en' } as const;
    const normal = feedback.requestReport(projectId)()!.reportFeedbackId;
    for (const change of [{ id: saved.id }, { cardId: a!.cardId }, { cardId: c!.cardId }, { feedbackId: early.reportFeedbackId },
      { feedbackId: normal }, { withPicture: true }, { page: 'index.html' }, { confirm: false }, { round: undefined },
      { round: { ...grant.round, kind: 'current' } }, { round: { ...grant.round, activationId: 'other' } }])
      expect(() => feedback.save({ ...input, ...change } as typeof input)).toThrow('TRIAL_FEEDBACK_CHANGED');
    const history = () => taskRevisionHistory(store, input);
    const reject = (change: () => void) => {
      expect(() => db.transaction(() => { change(); feedback.save(input); })()).toThrow('TRIAL_FEEDBACK_CHANGED');
      expect(history().total).toBe(0);
    };
    // A occurs only in the earlier report. C occurs only in the current one.
    for (const contributor of [a!, c!])
      reject(() => db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE run_id=?').run(contributor.id));
    reject(() => db.prepare("UPDATE workflow_round_trials SET manifest='other'").run());
    reject(() => publish([1, 2], next, 'f'.repeat(40)));
    reject(() => store.updateCard({ id: cardId, description: 'Intervening edit' }));
    reject(() => {
      db.exec('CREATE TABLE project_team_transfers (project_id TEXT)');
      db.prepare('INSERT INTO project_team_transfers VALUES (?)').run(projectId);
    });
    reject(() => store.setCardArchived({ id: cardId, archived: true }));
    reject(() => db.exec("CREATE TEMP TRIGGER fail_round BEFORE INSERT ON task_revision_trials BEGIN SELECT RAISE(ABORT,'full'); END;"));
    const receipt = feedback.save(input);
    expect(receipt).toEqual({ source: 'report', id: current.id, projectId, resultHead: current.resultHead, testedAt: next,
      sourceHead: current.cards[0]!.sourceHead, cardId, revision: 1, recordedAt: history().revisions[0]!.createdAt, withPicture: false,
      round: { ...grant.round, kind: 'historical', id: saved.id, sourceHead: grant.cards[0]!.roundHead } });
    expect(history().revisions[0]).toMatchObject({ trial: receipt, delivery: 'prepared', sourceSessionId: null, targetSessionId: null });
    expect(store.card(cardId).description).toContain('Feedback on an earlier round test');
    expect(store.card(cardId).description).toContain(saved.testedAt);
    expect(JSON.stringify(history())).not.toContain(grant.reportFeedbackId);
    expect(() => feedback.save(input)).toThrow('TRIAL_FEEDBACK_CHANGED');
    expect(history().total).toBe(1);
    expect(report().trial).toEqual(saved);
    expect(bytes()).toEqual(before);
    expect(lastResultTrial(store, projectId)).toEqual(current);
    expect(png).not.toHaveBeenCalled();
    expect(f.start).toHaveBeenCalledTimes(4);
    expect(store.latestSession(cardId)?.id).toBe(b!.id);
  });

  it('removes the general static snapshot on withdrawal even before a new project trial', () => {
    const f = setup();
    f.confirm(f.preview({ maxStarts: 1 }).token);
    const session = f.finish();
    const db = f.store.db;
    const site = new StaticSite();
    site.put('index.html', 'text/html', Buffer.from('local content'));
    const record = () => beginTrial(f.store, f.projectId, [session.id])({
      projectId: f.projectId, targetBranch: 'local', targetHead: 'b'.repeat(40), resultHead: 'c'.repeat(40),
      scriptName: 'test', testedAt: new Date().toISOString(), changes: [],
      cards: [{ cardId: session.cardId!, title: 'Local', sourceHead: 'd'.repeat(40) }],
    }, site, () => {});
    const receipt = record();
    expect(lastResultTrial(f.store, f.projectId)?.id).toBe(receipt.id);
    db.prepare('INSERT INTO run_reference_access (run_id,member,source_id,withdrawn) VALUES (?,0,?,0)').run(session.id, randomUUID());
    db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE run_id=?').run(session.id);
    expect(lastResultTrial(f.store, f.projectId)).toBeNull();
    expect(db.prepare('SELECT COUNT(*) FROM result_trial_files').pluck().get()).toBe(0);
    expect(() => record()).toThrow();
    expect(lastResultTrial(f.store, f.projectId)).toBeNull();
  });

  it('never attributes a project test based on matching card ids alone', () => {
    const f = setup('independent');
    const limits = f.preview({ maxStarts: 2 }).limits;
    f.confirm(f.preview(limits).token);
    const sessions = [f.finish(), f.finish()];
    const read = () => workflowRoundResults(f.store, f.scope)!;
    expect(read()).toMatchObject({ limits, unanswered: 0 });
    expect(read().trial).toBeUndefined();
    const commit = (ids: string[]) => beginTrial(f.store, f.projectId, sessions.map(s => s.id))({
      projectId: f.projectId, targetBranch: 'private-branch', targetHead: 'b'.repeat(40),
      resultHead: 'a'.repeat(40), scriptName: 'private-test', testedAt: new Date().toISOString(),
      changes: [], cards: ids.map(cardId => ({ cardId, title: 'private-title', sourceHead: 'c'.repeat(40) })),
    }, new StaticSite(), () => {});
    const ids = sessions.map(s => s.cardId);
    commit(ids);
    expect(read().trial).toBeUndefined();
    expect(JSON.stringify(read())).not.toContain('private-');
    const other = f.store.createCard({ projectId: f.projectId, columnId: f.flow('part-0').steps[0]!.columnId, title: 'Other' });
    expect(() => commit([ids[0]!, other.id])).toThrow('geändert');
    expect(read().trial).toBeUndefined();
    expect(f.start).toHaveBeenCalledTimes(2);
  });

  it('does not trust an outdated finished branch or a changed profile between launches', () => {
    const f = setup();
    f.confirm();
    f.finish();
    f.finish();
    f.finish();
    f.store.updateCard({ id: f.card('logic'), description: 'Now changed' });
    f.finish();
    expect(f.status().reason).toBe('blocked');
    expect(f.flow('join').startError?.message).toContain('Abschluss');
    expect(() => f.engine.setState({ id: f.flow('join').id, state: 'running' })).toThrow('Abschluss');
    expect(() => reserveCardSession(f.store, { cardId: f.card('join'), agentId: f.agent.id })).toThrow('Abschluss');
    expect(() => teamRunGate(f.store, f.projectId, f.card('join'))).toThrow(TEAM_RUN_BLOCKED);
    expect(f.start).toHaveBeenCalledTimes(4);
    const g = setup();
    g.confirm();
    const active = g.store.activeSessionForProject(g.projectId)!;
    g.store.appendOutput(active.id, DONE_MARKER);
    const exited = g.store.finishSession(active.id, 'exited', 0);
    g.store.saveAgent({ ...g.agent, args: ['different={prompt}'] });
    g.engine.onSessionFinished(exited);
    expect(g.flow('plan').state).toBe('paused');
    expect(g.start).toHaveBeenCalledTimes(1);
  });

  it('rechecks the shared ancestor just before spawning the join, even after both branches passed', () => {
    const f = setup();
    f.confirm();
    f.finish();
    f.finish();
    f.finish();
    const spawned = vi.fn();
    f.start.mockImplementationOnce(input => {
      f.store.updateCard({ id: f.card('plan'), description: 'Revised during checkout preparation' });
      input.beforeRoundSpawn!();
      spawned();
      throw new Error('unexpected');
    });
    f.finish();
    expect(spawned).not.toHaveBeenCalled();
    expect(f.flow('join').state).toBe('paused');
    expect(f.flow('join').startError?.message).toContain('Abschluss');
    expect(f.status().reason).toBe('changed');
    expect(f.store.latestSession(f.card('join'))).toBeNull();
  });

  it('keeps accepted decisions from completed plan ancestors until they actually change', () => {
    const f = setup();
    const what = 'Keep three boarding lanes.';
    const draft = suggestDecisions(f.store, f.projectId,
      [{ decision: what, reason: '', cards: [f.card('plan')], words: what, replaces: [] }], what)[0]!;
    const kept = decideDecisionDraft(f.store, { projectId: f.projectId, id: draft.id, keep: true, language: 'en' })!;
    f.confirm();
    f.finish();
    f.finish();
    const logic = f.finish();
    expect(managerDecisionStale(f.store, logic.id)).toBe(false);
    f.finish();
    expect(f.flow('join').state).toBe('running');
    const last = f.finish();
    expect(f.status().reason).toBe('complete');
    expect(managerDecisionStale(f.store, last.id)).toBe(false);
    const changed = 'Allow two lanes instead.';
    const next = suggestDecisions(f.store, f.projectId,
      [{ decision: changed, reason: '', cards: [f.card('plan')], words: changed, replaces: [kept.id] }], changed)[0]!;
    decideDecisionDraft(f.store, { projectId: f.projectId, id: next.id, keep: true, language: 'en' });
    expect(managerDecisionStale(f.store, logic.id)).toBe(true);
    expect(managerDecisionStale(f.store, last.id)).toBe(true);
  });

  it.each(['recorded', 'adopted', 'withdrawn source'] as const)('rejects a stale ancestor while preparing the join (%s)', kind => {
    const f = setup();
    f.confirm();
    f.finish();
    const reviewed = f.finish();
    f.finish();
    const spawned = vi.fn();
    const parent = f.flow('plan');
    expect(managerDecisionStale(f.store, reviewed.id)).toBe(false);
    if (kind === 'adopted') {
      f.store.db.prepare(`INSERT INTO workflow_adoptions(workflow_id, card_id, content_revision, session_id, adopted_at)
        SELECT ?, id, content_revision, ?, ? FROM cards WHERE id=?`)
        .run(parent.id, reviewed.id, new Date().toISOString(), f.card('plan'));
    }
    f.start.mockImplementationOnce(input => {
      if (kind === 'withdrawn source' || kind === 'adopted') {
        f.store.db.prepare('INSERT INTO run_reference_access (run_id,member,source_id,withdrawn) VALUES (?,0,?,1)').run(reviewed.id, randomUUID());
      } else {
        addStarterRules(f.store, { projectId: f.projectId, rules: ['Keep routes private.'] });
      }
      input.beforeRoundSpawn!();
      spawned();
      throw new Error('unexpected');
    });
    f.finish();
    expect(managerDecisionStale(f.store, reviewed.id)).toBe(true);
    expect(spawned).not.toHaveBeenCalled();
    expect(f.flow('join').state).toBe('paused');
    // A project-wide rule already invalidates the first direct parent. A lost
    // source on the shared ancestor must be caught even if both branches stand.
    expect(f.flow('join').startError?.message).toContain(kind === 'recorded' ? f.flow('logic').name : parent.name);
    expect(f.status().reason).toBe('changed');
    expect(f.store.latestSession(f.card('join'))).toBeNull();
  });

  it('rejects a damaged receipt and retains stop information without granting any subsequent steps', () => {
    const f = setup();
    f.confirm();
    f.store.db.prepare("UPDATE workflow_rounds SET limits_json = 'broken'").run();
    expect(f.status().limits).toBeNull();
    f.finish();
    expect(f.status().reason).toBe('changed');
    expect(f.flow('plan').state).toBe('paused');
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('never retries a paused step when a fresh round starts and does not inherit approval after a safe pause', () => {
    const f = setup('approval');
    f.confirm();
    setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
    f.finish();
    setProjectRunPause(f.store, { projectId: f.projectId, paused: false });
    expect(f.preview().tasks.every(task => !task.steps.length)).toBe(true);
    f.engine.setState({ id: f.flow('plan').id, state: 'running' });
    expect(f.flow('plan')).toMatchObject({ state: 'paused', currentStep: 1, pauseReason: 'approval' });
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('does not advance from a modified task or count an exit without the final marker', () => {
    const f = setup();
    f.confirm();
    f.store.updateCard({ id: f.card('plan'), title: 'Edited while running' });
    f.finish();
    expect(f.status().attempts[0]?.completed).toBe(false);
    expect(f.start).toHaveBeenCalledTimes(1);
    const g = setup();
    g.confirm();
    g.finish('work is blocked');
    expect(g.status().attempts[0]?.completed).toBe(false);
    expect(g.start).toHaveBeenCalledTimes(1);
  });

  it('waits for separated Git results instead of integrating them or starting a join on stale code', () => {
    const f = setup();
    f.confirm();
    f.finish();
    f.finish();
    f.finish();
    const left = f.card('logic');
    let ahead = 1;
    vi.spyOn(git, 'reviewCardWorktree').mockImplementation((_store, id) => id === left
      ? { cardId: id, ahead, sourceStatus: [] } as NonNullable<ReturnType<typeof git.reviewCardWorktree>> : null);
    const merge = vi.spyOn(git, 'mergeCardWorktree');
    f.finish();
    expect(f.flow('join').startError?.message).toContain('Prüfe den Worktree und übernimm');
    expect(f.status().reason).toBe('blocked');
    const step = f.flow('join');
    vi.mocked(git.reviewCardWorktree).mockClear();
    expect(workflowRoundResults(f.store, f.scope)?.tasks.at(-1)).toMatchObject({ workflowId: step.id, attempts: [] });
    expect(git.reviewCardWorktree).not.toHaveBeenCalled();
    const before = f.store.card(f.card('join')).columnId;
    const run = () => f.engine.setState({ id: step.id, state: 'running' });
    expect(run).toThrow('Worktree');
    // Even a clean-looking review is not a handoff without the matching checkout record.
    ahead = 0;
    expect(run).toThrow('Zuordnung zum Worktree');
    expect(f.store.card(f.card('join')).columnId).toBe(before);
    expect(f.start).toHaveBeenCalledTimes(4);
    // Once the owner has integrated the work, one explicit retry can proceed.
    vi.mocked(git.reviewCardWorktree).mockReturnValue(null);
    f.start.mockImplementationOnce(input => reserveCardSession(f.store, { cardId: input.cardId, agentId: input.agentId! }));
    expect(run().state).toBe('running');
    expect(f.store.card(f.card('join')).columnId).toBe(step.steps[0]!.columnId);
    f.finish();
    expect(f.flow('join').state).toBe('done');
    expect(merge).not.toHaveBeenCalled();
    expect(f.start).toHaveBeenCalledTimes(5);
  });
});
