import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { expect, it, vi } from 'vitest';
import { agentProbeEnvironment } from '../../src/main/agent-run-environment';
import { boardReviewData, pendingReview, requireBoardReviews } from '../../src/main/board-reviews';
import { saveCardWork } from '../../src/main/card-work-commit';
import { codexPackagedArgs, resolveAgentLauncher, resolveExecutable, SessionRunner } from '../../src/main/cli';
import { previewCardDiff } from '../../src/main/diff-review';
import * as integration from '../../src/main/integration-evidence';
import { enqueueIntegration } from '../../src/main/integration-queue';
import { integrateResultBatch, previewResultBatch, resultBatchHistory, testResultBatch } from '../../src/main/result-batch';
import { exactRunSave } from '../../src/main/run-saves';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { reviewedWorkflows } from '../../src/main/workflow-card-review';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { latestWorkflowRound } from '../../src/main/workflow-round-ledger';
import { workflowRoundResults } from '../../src/main/workflow-round-results';
import { checkRoundInputs } from '../../src/main/workflow-round-review';
import { WorkflowEngine } from '../../src/main/workflows';
import { gitOptions, localGitEnvironment } from '../../src/main/worktree-inspection';

// Three billable starts with one local login and two coding profiles. The test makes the
// manual workflow decisions and a separate required QA signature. No model signs the result.
const live = process.env.BRANCHLOOM_LIVE_STATION_CHAIN === '1' && !process.env.CI && !process.env.GITHUB_ACTIONS ? it : it.skip;

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', [...gitOptions, '-c', 'credential.helper=', ...args], { cwd,
    // Git for Windows accepts the POSIX null path, but rejects Node's Windows device path.
    env: { ...localGitEnvironment(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, encoding: 'utf8' }).trimEnd();
}

async function until(done: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 500));
  return done();
}

live('starts a dependent station card only from the reviewed joint commit of the same plan', async () => {
  if (Object.keys(process.env).filter(key => key.startsWith('BRANCHLOOM_LIVE_STATION_') && process.env[key] === '1').length !== 1)
    throw Error('Enable only one live station exercise at a time.');
  if (process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY ||
    Object.keys(process.env).some(k => /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG.*|TEMPLATE_DIR)$/i.test(k)))
    throw Error('Run locally without API keys or Git overrides.');
  const env = agentProbeEnvironment('codex');
  const command = resolveExecutable('codex', env), cli = command && resolveAgentLauncher(command, env);
  if (!command || !cli) throw Error('Codex CLI unavailable');
  const root = mkdtempSync(join(tmpdir(), 'bl-chain-')), repo = join(root, 'station');
  let active: StudioStore | undefined, runner: SessionRunner | undefined, engine: WorkflowEngine | undefined;
  let stage = 'checking local login', project = '', stopping = false;
  const released = new Set<string>();
  const npm = vi.spyOn(integration, 'runNpm'); // Observe both real executions of the original checker.
  try {
    mkdirSync(repo);
    const login = spawnSync(cli.executable, [...cli.prefixArgs, ...codexPackagedArgs(cli, { kind: 'codex' }), 'login', 'status'],
      { cwd: repo, env, windowsHide: true, encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] });
    if (login.status !== 0 || !/Logged in using ChatGPT/i.test(login.stdout + login.stderr)) throw Error('ChatGPT login required');

    stage = 'creating the temporary station';
    git(repo, 'init', '-q', '--template=', '--initial-branch=development');
    stage = 'configuring the offline repository';
    for (const [key, value] of Object.entries({ 'core.hooksPath': join(root, 'no-hooks'), 'core.autocrlf': 'false',
      'credential.helper': '', 'commit.gpgSign': 'false', 'user.name': 'Fixture', 'user.email': 'test@example.invalid' }))
      git(repo, 'config', '--local', key, value);
    expect(git(repo, 'remote') === '').toBe(true);
    const files = ['platform.txt', 'zone.txt', 'sign.txt'];
    const values = ['P4', 'NORTH', 'P4 NORTH'];
    const checker = [
      "const read = f => require('node:fs').readFileSync(f, 'utf8').trimEnd();",
      "if (read('platform.txt') !== 'P4' || read('zone.txt') !== 'NORTH' || read('sign.txt') !== 'PENDING') process.exit(23);",
      "console.log('STATION_CHAIN_OK ' + read('.git/HEAD'));",
    ].join('\n');
    const script = 'node verify.cjs';
    for (const file of files) writeFileSync(join(repo, file), 'PENDING\n');
    writeFileSync(join(repo, 'verify.cjs'), checker);
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ private: true, scripts: { verify: script } }));
    stage = 'staging the three input files';
    git(repo, 'add', '--', ...files, 'verify.cjs', 'package.json');
    stage = 'creating the initial commit';
    git(repo, 'commit', '-qm', 'Station fixture');
    const base = git(repo, 'rev-parse', 'HEAD');
    const clean = (head: string) => {
      expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
      expect(git(repo, 'branch', '--show-current')).toBe('development');
      expect(git(repo, 'status', '--porcelain', '--ignored') === '').toBe(true);
      expect(readFileSync(join(repo, 'sign.txt'), 'utf8') === 'PENDING\n').toBe(true);
    };

    stage = 'opening the isolated project';
    const store = new StudioStore(join(root, 'state.sqlite'));
    active = store;
    const projectId = store.createProject({ name: 'Station', path: repo }).id;
    project = projectId;
    stage = 'selecting the verification script';
    integration.setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    const columns = store.snapshot(projectId).columns;
    const work = columns.find(c => c.name === 'Executing')!, review = columns.find(c => c.name === 'Review')!;
    stage = 'preparing two local profiles';
    const agents = ['Platform', 'Zone'].map(name => store.saveAgent({ name, kind: 'codex', role: 'coding',
      command, args: ['--ignore-user-config'], model: null, enabled: true }).id);
    expect(agents[0]).not.toBe(agents[1]);
    const tasks = ['platform', 'zone', 'sign'].map((id, i) => ({
      id, title: 'Station ' + id, after: i === 2 ? ['platform', 'zone'] : [],
      description: 'Read only the named files here. Keep the final newline. Leave your single edit unstaged. ' +
        'No Git commands, scripts, tests, network or other writes. Check the edited text.',
      steps: [{ columnId: work.id, role: 'coding' as const, agentId: agents[i % 2]!, useWorktree: true, requireApproval: false,
        instruction: i < 2 ? 'Replace PENDING in ' + files[i] + ' with exactly "' + values[i] + '" (without quotes).' :
          'Read platform.txt and zone.txt. If either is PENDING, stop. In sign.txt replace PENDING with the two values in that order separated by one space.' },
      { columnId: review.id, role: null, requireApproval: false, instruction: 'Review and accept the saved station change.' }],
    }));
    stage = 'saving the linked workflow';
    const saved = saveWorkflowPlan(store, { projectId, plan: { name: 'Station', tasks }, previous: null });
    stage = 'mapping the three original tasks';
    const runId = applyWorkflowPlan(store, { ...saved, requestId: 'live-station-chain',
      bindings: tasks.map(t => ({ taskId: t.id, card: null })) });
    const scope = { projectId, runId };
    runner = new SessionRunner(store, () => undefined, (s, message) => { if (!stopping) engine!.onSessionFinished(s, message); },
      null, null, undefined, null, undefined, id => { released.add(id); });
    engine = new WorkflowEngine(store, runner, () => true);
    const control = engine, rounds = engine.rounds;
    const preview = (maxStarts: number) => rounds.request({ ...scope, action: 'preview', limits: {
      maxStarts, approveSteps: false, continueIndependent: true, endAt: new Date(Date.now() + maxStarts * 180_000).toISOString(),
    } })!;
    stage = 'previewing the first two starts';
    const first = preview(2);
    expect(first.limits.maxStarts).toBe(2);
    expect(first.tasks.map(t => t.boundary)).toEqual(['manual', 'manual', 'blocked']);
    const parents = first.tasks.slice(0, 2), child = first.tasks[2]!, cardIds = parents.map(t => t.cardId);
    expect(child.after).toEqual(parents.map(t => t.workflowId));
    expect(new Set(first.tasks.map(t => t.cardId)).size).toBe(3);
    const childInputs = () => checkRoundInputs(store, store.workflow(child.workflowId));
    const untouched = () => {
      expect(store.workflow(child.workflowId).state).toBe('draft');
      expect(store.latestSession(child.cardId)).toBeFalsy();
      expect(store.cardWorktree(child.cardId)).toBeFalsy();
    };
    async function run(p: typeof first, start: number) {
      stage = 'starting approved station cards at index ' + start;
      const jobs = first.tasks.slice(start, start + p.limits.maxStarts);
      expect(p.usageLimit).toBeUndefined();
      expect(p.tasks.map(t => t.workflowId)).toEqual(first.tasks.map(t => t.workflowId));
      const launches = p.tasks.filter(t => t.steps.length);
      expect(launches.map(t => t.workflowId)).toEqual(jobs.map(t => t.workflowId));
      for (const task of launches) {
        expect(task.steps).toMatchObject([{ useWorktree: true, profile: { access: 'workspace' } }]);
        expect(store.cardWorktree(task.cardId)).toBeFalsy();
      }
      const latest = () => latestWorkflowRound(store.db, projectId);
      const old = latest()?.id;
      rounds.request({ ...scope, action: 'start', token: p.token, confirmed: true });
      expect(await until(() => {
        const activation = latest();
        return !!activation?.endedAt && activation.id !== old;
      }, p.limits.maxStarts * 180_000 + 15_000)).toBe(true);
      const status = latest()!;
      expect(status.runId).toBe(runId);
      expect(status.reason).toBe('budget');
      expect(status.attempts).toMatchObject(jobs.map(t => ({ workflowId: t.workflowId, completed: true })));
      expect(await until(() => released.size === start + jobs.length, 15_000)).toBe(true);
      expect(store.snapshot(projectId).sessions.length).toBe(start + jobs.length);
      return status;
    }

    const folders = new Set([realpathSync(repo)]);
    function accept(index: number, sessionId: string, parent: string) {
      const { cardId, workflowId: id } = first.tasks[index]!, file = files[index]!;
      stage = 'reviewing ' + file;
      const path = store.cardWorktree(cardId)!.path, actual = realpathSync(path);
      expect(actual.startsWith(realpathSync(root) + sep) && !folders.has(actual)).toBe(true);
      folders.add(actual);
      if (index === 2) for (const i of [0, 1]) expect(git(path, 'show', 'HEAD:' + files[i]) === values[i]).toBe(true);
      const s = store.session(sessionId), proof = sessionRunEvidence(store, { projectId, sessionId });
      expect(s.cardId === cardId && s.agentId === agents[index % 2] && s.worktreePath === path && released.has(s.id)).toBe(true);
      expect(s.state === 'exited' && s.exitCode === 0 && proof.launch?.agentKind === 'codex').toBe(true);
      expect(proof.tokens?.outputTokens ?? 0).toBeGreaterThan(0);
      expect(proof.launch?.git).toMatchObject({ scope: 'card-worktree', dirty: false, head: parent });
      expect(proof.gitResult?.git).toMatchObject({ scope: 'card-worktree', dirty: true, head: parent });
      expect(proof.gitResult?.preexistingChanges).toBe(false);
      const waiting = store.workflow(id);
      expect([waiting.state, waiting.currentStep, waiting.pauseReason]).toEqual(['paused', 1, 'manual']);
      const proceed = () => {
        const f = reviewedWorkflows(store, projectId, [store.workflow(id)])[0]!;
        return control.setStateFromView({ id, state: 'running', expected: { state: f.state, currentStep: f.currentStep,
          pauseReason: f.pauseReason, updatedAt: f.updatedAt, cardStamp: f.cardReview!.stamp } });
      };
      expect(proceed).toThrow('offenen Änderungen');
      expect(store.workflowProgress(id, 1)).toMatchObject([{ state: 'manual_wait', sessionId: null }]);
      expect(git(path, 'status', '--porcelain', '--untracked-files=all', '--ignored') === ' M ' + file).toBe(true);
      const edit = join(path, file), info = lstatSync(edit);
      expect(info.isFile() && info.nlink === 1 && info.size < 64).toBe(true);
      expect(readFileSync(edit, 'utf8').replace(/\r\n$/, '\n') === values[index] + '\n').toBe(true);
      const diff = previewCardDiff(store, cardId)!;
      expect(diff.open && diff.sourceHead === parent && diff.files.length === 1 && diff.files[0]!.path === file).toBe(true);
      const save = saveCardWork(store, { cardId, fingerprint: diff.fingerprint });
      expect(save.saved && save.same && exactRunSave(store.db, s.id, save.head)).toBe(true);
      expect(git(path, 'rev-parse', save.head + '^')).toBe(parent);
      expect(git(path, 'diff', '--name-only', parent, save.head) === file).toBe(true);
      expect(git(path, 'show', save.head + ':' + file) === values[index]).toBe(true);
      expect(enqueueIntegration(store, cardId).state).toBe('queued');
      expect(proceed().state).toBe('done');
      expect(store.workflowProgress(id, 1)).toMatchObject([{ state: 'complete', sessionId: null }]);
      console.info('Test acting as person accepted', file, save.head);
      return save.head;
    }

    const started = await run(first, 0);
    const heads = started.attempts.map((a, i) => {
      untouched();
      expect(childInputs).toThrow('Workflow wartet auf');
      return accept(i, a.sessionId!, base);
    });
    stage = 'testing the reviewed pair';
    // Use the same gate as rounds.reserve without turning the untouched draft into a paused workflow.
    expect(childInputs).toThrow('Worktree');
    const selected = { projectId, cardIds };
    const comparison = previewResultBatch(store, selected);
    expect(comparison.targetHead).toBe(base);
    expect(comparison.cards.map(c => c.sourceHead)).toEqual(heads);
    expect(comparison.script).toMatchObject({ name: 'verify', body: script, pre: null, post: null });
    expect(git(repo, 'show', base + ':verify.cjs') === checker).toBe(true);
    const approval = { ...selected, previewToken: comparison.previewToken };
    clean(base);
    const test = await testResultBatch(store, { ...approval, testOnly: true });
    const head = comparison.resultHead;
    const verified = async () => {
      expect(npm.mock.calls.length).toBe(1);
      const result = npm.mock.results[0]!;
      if (result.type !== 'return') throw Error('Missing station check');
      const check = await result.value;
      expect(!check.timedOut && check.exitCode === 0 && check.output.includes('STATION_CHAIN_OK ' + head)).toBe(true);
      npm.mockClear();
    };
    await verified();
    expect(test.resultHead).toBe(head);
    const report = () => workflowRoundResults(store, { ...scope, activationId: started.id })!.trial;
    expect(report()).toMatchObject({ resultHead: head, testedAt: test.testedAt, cardIds });
    await expect(integrateResultBatch(store, { ...approval, confirm: false })).rejects.toThrow();
    expect(resultBatchHistory(store, projectId)).toHaveLength(0);
    expect(npm.mock.calls.length).toBe(0);
    clean(base);
    untouched();
    expect(childInputs).toThrow('Worktree');

    // A real, previously tested preview must not override a newly required review.
    // The test acts as the person reviewing the platform change, without another model call.
    stage = 'checking a required QA decision on the tested platform commit';
    const platform = cardIds[0]!, source = heads[0]!;
    const current = boardReviewData(store.db, projectId, { action: 'list' }, true, null);
    const assigned = boardReviewData(store.db, projectId, { action: 'assign', revision: current.revision,
      role: 'qa', required: true, cardIds: [platform], instruction: 'Check the platform in the tested station.' }, true, null);
    const qa = assigned.reviews.find(item => item.cardId === platform && item.role === 'qa')!;
    expect(qa).toMatchObject({ required: true, status: 'ready', canSign: true });
    expect(childInputs).toThrow(pendingReview);
    await expect(integrateResultBatch(store, { ...approval, confirm: true })).rejects.toThrow(pendingReview);
    expect(npm.mock.calls.length).toBe(0);
    expect(resultBatchHistory(store, projectId)).toHaveLength(0);
    expect(report()?.resultHead).toBe(head);
    expect(store.snapshot(projectId).sessions.length).toBe(2);
    untouched();
    clean(base);

    const signed = boardReviewData(store.db, projectId, { action: 'sign', id: qa.id, revision: assigned.revision,
      version: qa.version, confirmed: true }, true, null);
    expect(signed.reviews.find(item => item.id === qa.id)?.status).toBe('approved');
    expect(() => requireBoardReviews(store.db, projectId, platform, undefined, source)).not.toThrow();
    expect(() => requireBoardReviews(store.db, projectId, platform, undefined, base)).toThrow('Pflichtprüfung');
    expect(childInputs).toThrow('Worktree');
    untouched();
    stage = 'confirming the tested merge into development';
    const checked = previewResultBatch(store, selected);
    expect(checked.targetHead).toBe(base);
    expect(checked.targetBranch).toBe('development');
    expect(checked.script).toEqual(comparison.script);
    expect(checked.resultHead).toBe(head);
    expect(checked.cards.map(card => card.sourceHead)).toEqual(heads);
    const receipt = await integrateResultBatch(store, { ...selected, previewToken: checked.previewToken, confirm: true });
    await verified();
    expect(receipt).toMatchObject({ cardIds, targetBranch: 'development', targetHead: base, integratedHead: head });
    expect(git(repo, 'show', '-s', '--format=%P', head).split(' ')).toEqual(heads);
    console.info('Test acting as person adopted the joint commit', head);
    clean(head);
    untouched();
    expect(childInputs()).toEqual(new Set(cardIds));
    const next = preview(1);
    expect(next.limits.maxStarts).toBe(1);
    expect(next.tasks.map(t => t.boundary)).toEqual(['done', 'done', 'manual']);
    const last = await run(next, 2);
    accept(2, last.attempts[0]!.sessionId!, head);
    clean(head);
    expect(resultBatchHistory(store, projectId)).toEqual([receipt]);
    expect(report()?.resultHead).toBe(head);
    expect(store.snapshot(projectId).sessions.length).toBe(3);
  } catch (error) {
    if (error instanceof Error && error.name === 'AssertionError') throw error;
    const frame = error instanceof Error ? error.stack?.match(/\b([\w-]+(?:\.test)?\.ts:\d+:\d+)\)?(?:\r?\n|$)/)?.[1] : undefined;
    throw Error('Station chain stopped while ' + stage + (frame ? ' at ' + frame : ''));
  } finally {
    stopping = true;
    npm.mockRestore();
    engine?.rounds.dispose();
    const sessions = active?.db.open && project ? active.snapshot(project).sessions : [];
    for (const s of sessions) if (!released.has(s.id) && (s.state === 'running' || s.state === 'stopped')) {
      try { runner?.stop(s.id); } catch { /* Wait for the process-exit callback below. */ }
    }
    const settled = await until(() => sessions.every(s => released.has(s.id)), 15_000);
    runner?.dispose();
    if (active?.db.open) active.close();
    if (settled) rmSync(root, { force: true, recursive: true, maxRetries: 10, retryDelay: 200 });
    else throw Error('Station process exit unconfirmed. The temporary fixture was retained.');
  }
}, 1_200_000);
