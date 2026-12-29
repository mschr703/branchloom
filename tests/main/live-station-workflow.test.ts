import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { agentProbeEnvironment } from '../../src/main/agent-run-environment';
import { prepareCardFolder } from '../../src/main/card-folder-preparation';
import { saveCardWork } from '../../src/main/card-work-commit';
import { codexPackagedArgs, resolveAgentLauncher, resolveExecutable, SessionRunner } from '../../src/main/cli';
import { previewCardDiff } from '../../src/main/diff-review';
import * as integration from '../../src/main/integration-evidence';
import { assertPredecessorCode } from '../../src/main/predecessor-code';
import { projectCodexWorkflowAccess } from '../../src/main/project-agent-rights';
import { integrateResultBatch, previewResultBatch, requireTrialTarget, resultBatchHistory, testResultBatch } from '../../src/main/result-batch';
import { lastResultTrial } from '../../src/main/result-trial';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { confirmTaskRevision, taskRevisionHistory } from '../../src/main/task-revisions';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { workflowRoundResults } from '../../src/main/workflow-round-results';
import { WorkflowEngine } from '../../src/main/workflows';
import { gitOptions, localGitEnvironment } from '../../src/main/worktree-inspection';

// Three billable Codex calls with local login. The test acts as the person approving the round,
// each reviewed save, the two test-only runs and a text revision followed by a direct card start.
// No Studio, publication, browser capture, simulated feedback receipt or agent-written scripts.
const live = process.env.BRANCHLOOM_LIVE_STATION_WORKFLOW === '1' && !process.env.CI && !process.env.GITHUB_ACTIONS ? it : it.skip;
// Separate opt-in: four billable calls, two rounds and one explicit local integration
// into the disposable development project. The original is never registered in Branchloom.
const next = process.env.BRANCHLOOM_LIVE_STATION_NEXT === '1' && !process.env.CI && !process.env.GITHUB_ACTIONS ? it : it.skip;
const seats = 'index.html', board = 'departures.html';
const original = {
  [seats]: '<!doctype html><h1>Alder Station</h1><h2>Seating</h2><dl><dt>Platform</dt><dd id="platform">PENDING</dd>' +
    '<dt>Zone</dt><dd id="zone">NORTH</dd><dt>Seats</dt><dd id="seats">8</dd></dl><a href="departures.html">Departures</a>',
  [board]: '<!doctype html><h1>Alder Station</h1><h2>Departures</h2><dl><dt>Platform</dt><dd id="platform">P4</dd>' +
    '<dt>Waiting zone</dt><dd id="zone">PENDING</dd><dt>Departure</dt><dd id="time">09:20</dd></dl><a href="index.html">Seating</a>',
};
const seating = original[seats].replace('PENDING', 'P4');
const firstBoard = original[board].replace('PENDING', 'NORTH');
const revisedBoard = firstBoard.replace('09:20', '09:35');
const signed = [seating, revisedBoard].map(page => page.replace('</h2>', ' (P4 NORTH)</h2>'));
const command = 'node verify.cjs';
const description = 'Only read and edit the named page in the current folder. Keep all other text and formatting unchanged. ' +
  'Leave the edit unstaged. No Git commands, scripts, tests, network or other writes. Check the resulting text without executing it.';

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', [...gitOptions, ...args], { cwd, env: localGitEnvironment(), windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, encoding: 'utf8' }).trimEnd();
}

function station(root: string, kind: 'main' | 'source' | 'development' = 'main') {
  const repo = join(root, kind === 'source' ? 'source' : 'station');
  mkdirSync(repo);
  const branch = kind === 'development' ? 'development' : 'main';
  git(repo, 'init', '-q', '--template=', '--initial-branch=' + branch);
  for (const [key, value] of Object.entries({ 'core.hooksPath': join(root, 'no-hooks'), 'core.autocrlf': 'false',
    'commit.gpgSign': 'false', 'user.name': 'Fixture', 'user.email': 'test@example.invalid' }))
    git(repo, 'config', '--local', key, value);
  // Only this base-commit verifier runs. Page data is read as text. The expected departure is
  // a separate test input, outside the checkouts, selected before each approval.
  const checker = [
    "const read = file => require('node:fs').readFileSync(file, 'utf8').trimEnd();",
    "const expected = read(require('node:path').join(require('node:os').tmpdir(), " + JSON.stringify(basename(root)) + ", 'expected.txt'));",
    "const seats = read('index.html'), board = read('departures.html');",
    `const value = (html, key) => html.split('<dd id="' + key + '">')[1]?.split('</dd>')[0];`,
    "if (value(seats, 'seats') !== '8' || value(seats, 'platform') !== 'P4' || value(seats, 'zone') !== 'NORTH' ||",
    "    value(board, 'platform') !== value(seats, 'platform') || value(board, 'zone') !== value(seats, 'zone') ||",
    "    value(board, 'time') !== expected) process.exitCode = 23;",
    ...(kind === 'main' ? [] : [
      "if (expected === '09:35' && (!seats.includes('<h2>Seating (P4 NORTH)</h2>') ||",
      "    !board.includes('<h2>Departures (P4 NORTH)</h2>'))) process.exitCode = 24;",
    ]),
    "if (!process.exitCode) console.log('STATION_VERIFIED ' + expected + ' ' + read('.git/HEAD'));",
  ].join('\n');
  const files = { ...original, 'verify.cjs': checker, 'package.json': JSON.stringify({ private: true, scripts: { verify: command } }) };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(repo, file), text + '\n');
  git(repo, 'add', '--', ...Object.keys(files));
  git(repo, 'commit', '-qm', 'Station exercise');
  const base = git(repo, 'rev-parse', 'HEAD');
  const clean = (head = base) => {
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(repo, 'branch', '--show-current')).toBe(branch);
    expect(git(repo, 'status', '--porcelain', '--ignored') === '', 'unexpected checkout changes').toBe(true);
    const expected = head === base ? files : { ...files, [seats]: seating, [board]: firstBoard };
    for (const [file, text] of Object.entries(expected)) {
      const path = join(repo, file);
      expect(lstatSync(path).isFile() && readFileSync(path, 'utf8') === text + '\n', 'unexpected station edit').toBe(true);
    }
  };
  return { repo, base, clean };
}

// Build the same synthetic tree twice. No clone, shared objects or worktree in the protected repository.
function protectSource(root: string, repo: string) {
  const source = station(root, 'source');
  source.clean();
  expect(git(source.repo, 'rev-parse', 'HEAD^{tree}')).toBe(git(repo, 'rev-parse', 'HEAD^{tree}'));
  const check = () => {
    for (const path of [source.repo, repo]) {
      const common = git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir');
      expect(realpathSync(common) === realpathSync(join(path, '.git'))).toBe(true);
      expect(existsSync(join(common, 'objects', 'info', 'alternates'))).toBe(false);
    }
    const hash = createHash('sha256');
    function record(path: string) {
      const entry = lstatSync(path, { bigint: true });
      if (entry.isDirectory()) {
        for (const file of readdirSync(path).sort()) record(join(path, file));
      } else {
        if (!entry.isFile() || entry.nlink !== 1n || entry.size > 1_000_000n) throw Error('Unexpected original entry');
        hash.update([path, entry.dev, entry.ino, entry.size].join('\0')).update(readFileSync(path));
      }
    }
    record(source.repo); // Includes .git, refs, reflogs, objects and the index.
    return hash.digest('hex');
  };
  for (const relative of ['.', '.git', '.git/objects']) {
    const identity = (path: string) => {
      const entry = lstatSync(join(path, relative), { bigint: true });
      expect(entry.isDirectory()).toBe(true);
      return [entry.dev, entry.ino].join('/');
    };
    expect(identity(source.repo)).not.toBe(identity(repo));
  }
  const before = check();
  return () => expect(check(), 'original checkout or Git metadata changed').toBe(before);
}

async function waitFor(done: () => boolean, ms: number) {
  const until = Date.now() + ms;
  while (!done() && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 750));
  if (!done()) throw Error('Timed out');
}

live('keeps the first station trial after a confirmed change to the departures card and a second joint test',
  () => exercise(false), 1_100_000);
next('starts both new station cards at the explicitly integrated first trial in a separate development project',
  () => exercise(true), 1_550_000);

async function exercise(followUp: boolean) {
  if (Object.keys(process.env).filter(key => key.startsWith('BRANCHLOOM_LIVE_STATION_') && process.env[key] === '1').length !== 1)
    throw Error('Enable only one live station exercise at a time.');
  if (process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY ||
    Object.keys(process.env).some(k => /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG.*|TEMPLATE_DIR)$/i.test(k)))
    throw Error('Run locally without API keys or Git overrides.');
  const env = agentProbeEnvironment('codex');
  const executable = resolveExecutable('codex', env), cli = executable && resolveAgentLauncher(executable, env);
  if (!executable || !cli) throw Error('Codex CLI unavailable');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-station-')), db = join(root, 'state.sqlite');
  let active: StudioStore | undefined, runner: SessionRunner | undefined, engine: WorkflowEngine | undefined;
  const released = new Set<string>();
  let stage = 'create station', project = '', stopping = false;
  let checkSource: (() => void) | undefined;
  const npm = vi.spyOn(integration, 'runNpm');
  // Observe each real checker separately, including the fresh check before integration.
  async function verified(time: string, head: string) {
    expect(npm.mock.calls.length).toBe(1);
    const call = npm.mock.results[0]!;
    if (call.type !== 'return') throw Error('Missing npm result');
    const result = await call.value;
    expect(!result.timedOut && result.exitCode === 0 &&
      result.output.includes('STATION_VERIFIED ' + time + ' ' + head), 'missing station verification').toBe(true);
    npm.mockClear();
  }
  try {
    const { repo, base, clean } = station(root, followUp ? 'development' : 'main');
    const login = spawnSync(cli.executable, [...cli.prefixArgs, ...codexPackagedArgs(cli, { kind: 'codex' }), 'login', 'status'],
      { cwd: repo, env, windowsHide: true, encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] });
    if (login.status !== 0 || !/Logged in using ChatGPT/i.test(login.stdout + login.stderr)) throw Error('ChatGPT login required');
    if (followUp) checkSource = protectSource(root, repo);
    const store = new StudioStore(db);
    active = store;
    const projectId = store.createProject({ name: 'Alder Station', path: repo }).id;
    project = projectId;
    const columnId = store.snapshot(projectId).columns[2]!.id;
    integration.setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    const tasks = ([[seats, 'Seating', 'P4'], [board, 'Departures', 'NORTH']] as const).map(([file, title, value]) => {
      const agent = store.saveAgent({ name: title + ' editor', kind: 'codex', role: 'coding', command: executable,
        args: ['--ignore-user-config'], model: null, enabled: true });
      const instruction = 'In ' + file + ' replace PENDING with ' + value + ' exactly once.';
      return { id: title.toLowerCase(), title, after: [], description,
        steps: [{ columnId, role: 'coding' as const, agentId: agent.id, useWorktree: true, requireApproval: false, instruction }] };
    });
    runner = new SessionRunner(store, () => undefined, (session, message) => {
      if (!stopping) engine!.onSessionFinished(session, message);
    }, null, null, undefined, null, undefined, id => { released.add(id); });
    engine = new WorkflowEngine(store, runner, () => true);
    const rounds = engine.rounds;
    const agents = tasks.map(task => task.steps[0]!.agentId);
    expect(new Set(agents).size).toBe(2);
    const folders = new Set([realpathSync(repo)]);

    function reviewedSave(index: number, cardId: string, sessionId: string, parent: string, expected: string) {
      const file = index === 0 ? seats : board;
      const session = store.session(sessionId), path = store.cardWorktree(cardId)!.path;
      expect(session.agentId).toBe(agents[index]);
      expect(session.cardId).toBe(cardId);
      expect(session.state).toBe('exited');
      expect(session.exitCode).toBe(0);
      expect(session.worktreePath === path && released.has(sessionId)).toBe(true);
      const proof = sessionRunEvidence(store, { projectId, sessionId });
      expect(proof.launch?.agentKind).toBe('codex');
      expect(proof.tokens?.outputTokens ?? 0, 'missing provider usage receipt').toBeGreaterThan(0);
      expect(proof.launch?.git).toMatchObject({ scope: 'card-worktree', dirty: false, head: parent });
      expect(proof.gitResult?.git).toMatchObject({ scope: 'card-worktree', dirty: true, head: parent });
      expect(proof.gitResult?.preexistingChanges).toBe(false);
      expect(git(path, 'status', '--porcelain', '--untracked-files=all', '--ignored') === ' M ' + file,
        'expected only one unstaged edit in ' + file).toBe(true);
      const edit = join(path, file);
      expect(lstatSync(edit).isFile() && readFileSync(edit, 'utf8').trimEnd() === expected, 'wrong station data').toBe(true);
      const diff = previewCardDiff(store, cardId)!;
      expect(diff.open && diff.files.length === 1 && diff.files[0]!.path === file).toBe(true);
      expect(diff.sourceHead).toBe(parent);
      const saved = saveCardWork(store, { cardId, fingerprint: diff.fingerprint });
      expect(saved.saved && saved.same).toBe(true);
      expect(git(path, 'rev-parse', saved.head + '^')).toBe(parent);
      expect(git(path, 'diff', '--name-only', followUp ? parent : base, saved.head) === file).toBe(true);
      expect(git(path, 'show', saved.head + ':' + file) === expected).toBe(true);
      return saved.head;
    }

    async function runRound(target: string) {
      const later = target !== base, count = later ? 2 : 0;
      // The follow-up asks for both values without supplying either answer. Each is
      // read from the page changed by a different card in the previous round.
      stage = later ? 'review the station signs round' : 'review the station round';
      const jobs = later ? tasks.map((task, i) => ({
        ...task, title: task.title + ' sign',
        description: description.replace('Only read and edit the named page', 'Read both station pages and edit only the named page'),
        steps: [{ ...task.steps[0]!, instruction:
          'Read index.html and departures.html. Take X from dd#platform in index.html and Y from dd#zone in departures.html. ' +
          'Stop without writing if either is PENDING. In ' + (i === 0 ? seats : board) +
          ' only, append " (X Y)" to the existing h2 text, substituting both values.' +
          (i === 1 ? ' Also change 09:20 to 09:35 exactly once.' : '') }],
      })) : tasks;
      const plan = saveWorkflowPlan(store, { projectId, plan: { name: later ? 'Station signs' : 'Station', tasks: jobs }, previous: null });
      const runId = applyWorkflowPlan(store, { ...plan, requestId: later ? 'live-station-signs' : 'live-station',
        bindings: jobs.map(t => ({ taskId: t.id, card: null })) });
      const scope = { projectId, runId };
      const limits = { maxStarts: 2, approveSteps: false, continueIndependent: false,
        endAt: new Date(Date.now() + 300_000).toISOString() };
      const preview = rounds.request({ ...scope, action: 'preview', limits })!;
      expect(preview.usageLimit).toBeUndefined();
      expect(preview.limits).toEqual(limits);
      expect(preview.tasks).toHaveLength(2);
      const cardIds = preview.tasks.map(task => task.cardId);
      expect(new Set(cardIds).size).toBe(2);
      for (const task of preview.tasks) {
        expect(task.after).toHaveLength(0);
        expect(task.boundary).toBeNull();
        expect(task.steps).toHaveLength(1);
        expect(task.steps[0]!.useWorktree).toBe(true);
        expect(task.steps[0]!.profile.access).toBe('workspace');
        expect(store.cardWorktree(task.cardId)).toBeFalsy();
      }
      expect(store.snapshot(projectId).sessions.length).toBe(count);
      checkSource?.();
      clean(target);
      stage = later ? 'run two fresh cards from the first approved merge' : 'run two approved station cards';
      rounds.request({ ...scope, action: 'start', token: preview.token, confirmed: true });
      await waitFor(() => {
        const round = store.snapshot(projectId).workflowRound;
        return round?.runId === runId && !!round.endedAt;
      }, Math.max(0, Date.parse(limits.endAt) - Date.now()) + 15_000);
      const status = store.snapshot(projectId).workflowRound!;
      const states = store.snapshot(projectId).sessions.map(s => s.state + '/' + s.exitCode);
      expect(status.reason, 'station round ended with ' + states.join(', ')).toBe('complete');
      expect(status.attempts).toHaveLength(2);
      await waitFor(() => released.size >= count + 2, 15_000);
      expect(released.size).toBe(count + 2);
      expect(store.snapshot(projectId).sessions.length).toBe(count + 2);
      stage = later ? 'review the two station signs' : 'review the two isolated changes';
      clean(target);
      const heads = status.attempts.map((attempt, i) => {
        expect(attempt.workflowId).toBe(preview.tasks[i]!.workflowId);
        expect(attempt.completed).toBe(true);
        const cardId = cardIds[i]!, path = store.cardWorktree(cardId)!.path;
        folders.add(realpathSync(path));
        expect(folders.size).toBe(count + i + 2);
        if (later) {
          expect(git(path, 'show', 'HEAD:' + seats) === seating).toBe(true);
          expect(git(path, 'show', 'HEAD:' + board) === firstBoard).toBe(true);
        }
        return reviewedSave(i, cardId, attempt.sessionId!, target, later ? signed[i]! : i === 0 ? seating : firstBoard);
      });
      return { cardIds, heads, report: { ...scope, activationId: status.id }, status, target };
    }

    const initial = await runRound(base);
    const { cardIds, heads, report, status } = initial;
    const trial = async (round: typeof initial, time: string) => {
      const { cardIds, heads: sources, target } = round;
      const selection = { projectId, cardIds };
      clean(target);
      writeFileSync(join(root, 'expected.txt'), time);
      const row = previewResultBatch(store, selection);
      expect(row.targetHead).toBe(target);
      expect(row.targetBranch).toBe(followUp ? 'development' : 'main');
      expect(row.cards.map(card => card.sourceHead)).toEqual(sources);
      expect(row.script.name === 'verify' && row.script.body === command && row.script.pre === null && row.script.post === null).toBe(true);
      const expected = target === base ? [seating, firstBoard.replace('09:20', time)] : signed;
      for (const page of expected) expect(row.diff.includes('+' + page)).toBe(true);
      const result = await testResultBatch(store, { ...selection, previewToken: row.previewToken, testOnly: true });
      await verified(time, row.resultHead);
      expect(result.resultHead).toBe(row.resultHead);
      expect(result.targetHead).toBe(target);
      expect(result.cards.map(card => card.sourceHead)).toEqual(sources);
      expect(result.pages).toEqual([board, seats]);
      expect(result.changes.map(change => change.path).sort()).toEqual([board, seats]);
      expect(lastResultTrial(store, projectId)?.id).toBe(result.id);
      clean(target);
      checkSource?.();
      return { result, previewToken: row.previewToken };
    };

    stage = 'joint station test before feedback';
    const { result: first, previewToken } = await trial(initial, '09:20');
    const originalReceipt = workflowRoundResults(store, report)!.trial;
    expect(originalReceipt).toMatchObject({ resultHead: first.resultHead, testedAt: first.testedAt, cardIds, pages: [board, seats] });

    if (followUp) {
      stage = 'authorize only the reviewed development branch';
      const approval = { projectId, cardIds, previewToken };
      await expect(integrateResultBatch(store, { ...approval, confirm: false })).rejects.toThrow();
      expect(npm.mock.calls.length).toBe(0);
      expect(resultBatchHistory(store, projectId)).toHaveLength(0);
      clean();
      checkSource!();
      expect(lastResultTrial(store, projectId)).toEqual(first);
      expect(store.snapshot(projectId).sessions.length).toBe(2);
      // The test stands in for a separate, affirmative decision on the reviewed target,
      // source heads, script and diff. This is the only integration in this exercise.
      const adopted = await integrateResultBatch(store, { ...approval, confirm: true });
      await verified('09:20', first.resultHead);
      expect(adopted).toMatchObject({ projectId, cardIds, targetBranch: 'development', targetHead: base,
        integratedHead: first.resultHead, scriptName: 'verify' });
      expect(git(repo, 'show', '-s', '--format=%P', first.resultHead).split(' ')).toEqual(heads);
      clean(first.resultHead);
      checkSource!();

      stage = 'prepare a new round for the requested station signs';
      const later = await runRound(first.resultHead);
      expect(new Set([...cardIds, ...later.cardIds]).size).toBe(4);
      expect(later.report.activationId).not.toBe(report.activationId);
      stage = 'test both new signs against the combined first version';
      const { result: second } = await trial(later, '09:35');
      expect(second.resultHead).not.toBe(first.resultHead);
      expect(second.id).not.toBe(first.id);

      const verify = (current: StudioStore) => {
        expect(current.snapshot(projectId).sessions.length).toBe(4);
        expect(resultBatchHistory(current, projectId)).toEqual([adopted]);
        expect(lastResultTrial(current, projectId)).toEqual(second);
        expect(workflowRoundResults(current, report)!.trial).toEqual(originalReceipt);
        expect(workflowRoundResults(current, later.report)!.trial).toMatchObject({
          resultHead: second.resultHead, testedAt: second.testedAt, cardIds: later.cardIds, pages: [board, seats],
        });
        const page = current.db.prepare('SELECT content FROM workflow_round_trial_files WHERE activation_id=? AND path=?').pluck();
        for (const [i, file] of [seats, board].entries()) {
          const old = page.get(report.activationId, file), fresh = page.get(later.report.activationId, file);
          expect(Buffer.isBuffer(old) && old.toString('utf8').trimEnd() === [seating, firstBoard][i]).toBe(true);
          expect(Buffer.isBuffer(fresh) && fresh.toString('utf8').trimEnd() === signed[i]).toBe(true);
        }
        // No second integration. The second test lives only in the project and round receipts.
        clean(first.resultHead);
        checkSource!();
      };
      stage = 'verify both round receipts and the sole development integration';
      verify(store);
      engine.rounds.dispose(); engine = undefined;
      runner.dispose(); runner = undefined;
      store.close();
      active = new StudioStore(db);
      stage = 'reopen receipts for both confirmed rounds';
      verify(active);
      return;
    }

    stage = 'confirm text feedback on the departures card';
    const key = { projectId, cardId: cardIds[1]! };
    const card = store.card(key.cardId);
    // Manual text feedback via the card's task revision action. No Electron view was opened.
    const feedback = 'In departures.html change the departure from 09:20 to 09:35 exactly once.';
    requireTrialTarget(store, first, key.cardId);
    const revision = confirmTaskRevision(store, { ...key, title: card.title, description: description + '\n' + feedback,
      reason: 'Later departure after station trial ' + first.resultHead.slice(0, 12) + ' at ' + first.testedAt,
      expectedContentRevision: taskRevisionHistory(store, key).contentRevision }).revisions[0]!;
    expect(revision.delivery).toBe('prepared');
    expect(revision.trial).toBeUndefined();
    expect(store.snapshot(projectId).sessions.length).toBe(2);
    expect(() => requireTrialTarget(store, first, key.cardId)).toThrow();

    stage = 'explicitly run only the revised departures card';
    const start = { cardId: key.cardId, agentId: agents[1]!, mode: 'one-shot' as const, directCardStart: true, useWorktree: true };
    expect(runner.previewStart(start).text.includes(feedback)).toBe(true);
    assertPredecessorCode(store, key.cardId, true);
    await prepareCardFolder(store, key.cardId);
    expect(projectCodexWorkflowAccess(store, projectId).mode).toBe('workspace');
    const update = runner.start(start);
    await waitFor(() => released.has(update.id), 160_000);
    const delivery = sessionRunEvidence(store, { projectId, sessionId: update.id }).launch?.sources;
    expect(delivery).toContain('task-revision');
    expect(delivery).not.toContain('manual-prompt');
    expect(store.latestSession(cardIds[0]!)?.id).toBe(status.attempts[0]!.sessionId);
    stage = 'review the revised departures page';
    const revisedHead = reviewedSave(1, key.cardId, update.id, heads[1]!, revisedBoard);
    expect(revisedHead).not.toBe(heads[1]);

    stage = 'test original seating with the revised departure';
    const { result: second } = await trial({ ...initial, heads: [heads[0]!, revisedHead] }, '09:35');
    expect(second.resultHead).not.toBe(first.resultHead);
    expect(second.id).not.toBe(first.id);

    // One closed round, then a project trial containing a direct follow-up. Neither replaces
    // the other's attribution. Check the actual retained page bytes without faking a browser.
    const readBack = (current: StudioStore) => {
      expect(current.snapshot(projectId).sessions.length).toBe(3);
      expect(workflowRoundResults(current, report)!.trial).toEqual(originalReceipt);
      expect(lastResultTrial(current, projectId)).toEqual(second);
      // The old departures writer still contributes to the revised project trial.
      const sources = current.db.prepare('SELECT session_id FROM result_trial_sources WHERE project_id=?').pluck().all(projectId);
      expect(sources.sort()).toEqual([...status.attempts.map(a => a.sessionId), update.id].sort());
      const old = current.db.prepare('SELECT content FROM workflow_round_trial_files WHERE activation_id=? AND path=?')
        .pluck().get(report.activationId, board);
      const latest = current.db.prepare('SELECT content FROM result_trial_files WHERE project_id=? AND path=?')
        .pluck().get(projectId, board);
      expect(Buffer.isBuffer(old) && old.toString('utf8').trimEnd() === firstBoard).toBe(true);
      expect(Buffer.isBuffer(latest) && latest.toString('utf8').trimEnd() === revisedBoard).toBe(true);
      const history = taskRevisionHistory(current, key);
      expect(history.total).toBe(1);
      expect(history.revisions[0]).toMatchObject({ id: revision.id, reason: revision.reason, delivery: 'included', targetSessionId: update.id });
      expect(taskRevisionHistory(current, { projectId, cardId: cardIds[0]! }).total).toBe(0);
      expect(git(repo, 'show', heads[1] + ':' + board) === firstBoard).toBe(true);
      expect(git(repo, 'show', revisedHead + ':' + board) === revisedBoard).toBe(true);
      clean();
    };
    stage = 'compare both station receipts';
    readBack(store);
    stage = 'reopen both station receipts';
    engine.rounds.dispose(); engine = undefined;
    runner.dispose(); runner = undefined;
    store.close();
    active = new StudioStore(db);
    readBack(active);
  } catch (error) {
    // Never print CLI messages, unexpected page content, local paths or npm output.
    if (error instanceof Error && error.name === 'AssertionError') throw error;
    throw Error('Station exercise stopped during ' + stage);
  } finally {
    stopping = true;
    npm.mockRestore();
    engine?.rounds.dispose();
    const sessions = active?.db.open && project ? active.snapshot(project).sessions : [];
    for (const s of sessions) if (!released.has(s.id) && (s.state === 'running' || s.state === 'stopped')) {
      try { runner?.stop(s.id); } catch { /* Wait for the process-exit callback below. */ }
    }
    const settled = await waitFor(() => sessions.every(s => released.has(s.id)), 15_000).then(() => true, () => false);
    runner?.dispose();
    if (active?.db.open) active.close();
    if (!settled) throw Error('Station process exit unconfirmed. The temporary fixture was retained.');
    try { checkSource?.(); }
    finally { rmSync(root, { force: true, recursive: true, maxRetries: 10, retryDelay: 200 }); }
  }
}
