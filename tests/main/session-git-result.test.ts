import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch, sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import type { SessionEvent } from '../../src/shared/types';

it('records only bounded Git paths from the exact checkout after a real local CLI exits', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let store: StudioStore | null = null;
  let runner: SessionRunner | null = null;
  try {
    git('init', '-q');
    writeFileSync(join(root, '.gitignore'), 'studio.sqlite*\n');
    writeFileSync(join(root, 'baseline.txt'), 'initial\n');
    git('add', '.gitignore', 'baseline.txt');
    git('-c', 'user.name=Acceptance Test', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Baseline');
    store = new StudioStore(join(root, 'studio.sqlite'));
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Review output' });
    const agent = store.saveAgent({ name: 'Synthetic writer', kind: 'custom', command: process.execPath,
      args: ['-e', "require('fs').writeFileSync('result.txt', 'PRIVATE_FILE_CONTENT'); console.log('saved synthetic result')"],
      model: null, enabled: true });
    const events: SessionEvent[] = [];
    runner = new SessionRunner(store, (event) => events.push(event), () => undefined);
    const run = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    let evidence = sessionRunEvidence(store, { projectId: project.id, sessionId: run.id });
    for (let attempt = 0; attempt < 100 && !evidence.gitResult; attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      evidence = sessionRunEvidence(store, { projectId: project.id, sessionId: run.id });
    }
    expect(store.session(run.id).state).toBe('exited');
    expect(evidence.launch?.git).toMatchObject({ scope: 'project', dirty: false });
    expect(evidence.gitResult).toMatchObject({ fileCount: 1, files: ['result.txt'], truncated: false, preexistingChanges: false,
      git: { scope: 'project', dirty: true } });
    expect(JSON.stringify(evidence.gitResult)).not.toContain('PRIVATE_FILE_CONTENT');
    expect(() => sessionRunEvidence(store!, { projectId: 'other-project', sessionId: run.id })).toThrow();

    writeFileSync(join(root, 'later.txt'), 'different later work');
    await recordSessionGitResult(store, run.id, tmpdir());
    await recordSessionGitResult(store, run.id, root);
    expect(sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).gitResult?.files).toEqual(['result.txt']);
    const second = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    let secondEvidence = sessionRunEvidence(store, { projectId: project.id, sessionId: second.id });
    for (let attempt = 0; attempt < 100 && !secondEvidence.gitResult; attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      secondEvidence = sessionRunEvidence(store, { projectId: project.id, sessionId: second.id });
    }
    expect(secondEvidence.gitResult).toMatchObject({ preexistingChanges: true, fileCount: 2,
      files: ['later.txt', 'result.txt'] });
    expect(sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).gitResult?.files).toEqual(['result.txt']);
    const idle = store.saveAgent({ name: 'Synthetic idle process', kind: 'custom', command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const stopped = runner.start({ cardId: card.id, agentId: idle.id, prompt: '', mode: 'interactive', useWorktree: false });
    writeFileSync(join(root, 'stopped.txt'), 'saved before stop');
    runner.stop(stopped.id);
    let stoppedEvidence = sessionRunEvidence(store, { projectId: project.id, sessionId: stopped.id });
    for (let attempt = 0; attempt < 100 && !stoppedEvidence.gitResult; attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      stoppedEvidence = sessionRunEvidence(store, { projectId: project.id, sessionId: stopped.id });
    }
    expect(store.session(stopped.id).state).toBe('stopped');
    expect(stoppedEvidence.gitResult?.files).toContain('stopped.txt');
    expect(events.some((event) => event.type === 'evidence' && event.sessionId === stopped.id)).toBe(true);
    runner.dispose(); runner = null;
    store.close(); store = null;
    const reopened = new StudioStore(join(root, 'studio.sqlite'));
    try { expect(sessionRunEvidence(reopened, { projectId: project.id, sessionId: run.id }).gitResult?.files).toEqual(['result.txt']); }
    finally { reopened.close(); }
  } finally {
    runner?.dispose();
    if (store?.db.open) store.close();
    if (resolve(root).startsWith(resolve(tmpdir()) + '\\') || resolve(root).startsWith(resolve(tmpdir()) + '/'))
      rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}, 20_000);

it('keeps a file observation but no clean-start proof when the initial index was unknown', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-uncertain-index-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const { id: projectId } = store.createProject({ name: 'Synthetic', path: root });
    const task = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'After a slow start' });
    const agent = store.agents()[0]!, head = 'a'.repeat(40);
    const { id: sessionId } = store.createSession({ cardId: task.id, agentId: agent.id, worktreePath: root });
    recordSessionLaunch(store, { sessionId, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'],
      promptDelivery: 'argv', git: { scope: 'card-worktree', head, dirty: null, checkedAt: new Date().toISOString() } });
    const command = vi.fn(async (_cwd: string, [name, flag]: string[]) => {
      if (name === 'rev-parse') return head;
      if (name === 'cat-file') return 'commit';
      if (name === 'ls-files') return flag === '--cached' ? 'H item.txt\0' : '';
      if (name === 'status') return ' M item.txt';
      if (name === 'diff' && flag === '--name-only') return 'item.txt\0';
      return null;
    });
    expect(await recordSessionGitResult(store, sessionId, root, { command })).toBe(true);
    expect(sessionRunEvidence(store, { projectId, sessionId }).gitResult)
      .toMatchObject({ files: ['item.txt'], preexistingChanges: null, git: { dirty: true, head } });
    expect(store.db.prepare('SELECT 1 FROM session_run_git_result WHERE session_id=? AND preexisting_changes=0').get(sessionId)).toBeUndefined();
    expect(store.db.prepare('SELECT 1 FROM session_run_save_proofs WHERE session_id=?').get(sessionId)).toBeUndefined();
    command.mockClear();
    expect(await recordSessionGitResult(store, sessionId, root, { command })).toBe(false);
    expect(command).not.toHaveBeenCalled();
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
});

it('rejects a checkout that advances while collecting result paths and keeps independent reads concurrent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-move-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Moving checkout' });
    const agent = store.agents()[0]!;
    const session = store.createSession({ cardId: card.id, agentId: agent.id });
    let head = 'a'.repeat(40);
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind,
      mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      sources: ['card-text'], promptDelivery: 'argv',
      git: { scope: 'project', head, dirty: false, checkedAt: new Date().toISOString() } });
    let collecting = false;
    let overlapped = false;
    let advanced = false;
    const collect = () => recordSessionGitResult(store, session.id, root, { command: async (_, [name, flag]) => {
      if (name === 'ls-files' && flag === '--cached') return 'H tracked.txt\0';
      if (name === 'rev-parse') return head;
      if (name === 'cat-file') return 'commit';
      if (name === 'status') return '?? created.txt';
      if (name === 'merge-base') return '';
      if (name !== 'diff' && name !== 'ls-files') return null;
      if (collecting) overlapped = true;
      collecting = true;
      await new Promise<void>(resolveRead => setImmediate(resolveRead));
      collecting = false;
      advanced = true;
      head = 'b'.repeat(40);
      return name === 'diff' ? '' : 'created.txt\0';
    } });
    expect(await collect()).toBe(false);
    expect(advanced).toBe(true);
    expect(overlapped).toBe(true);
    const target = { projectId: project.id, sessionId: session.id };
    expect(sessionRunEvidence(store, target).gitResult).toBeNull();
    expect(await collect()).toBe(true);
    expect(sessionRunEvidence(store, target).gitResult).toMatchObject({ files: ['created.txt'], git: { head } });
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
});

it.each(['unrelated', 'clean with untracked files', 'clean with same-head changes', 'parallel timeout'] as const)(
  'does not save a result when Git reports %s', async reason => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-rejected-'));
    const store = new StudioStore(join(root, 'studio.sqlite'));
    try {
      const project = store.createProject({ name: 'Synthetic', path: root });
      const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Recheck' });
      const agent = store.agents()[0]!;
      const session = store.createSession({ cardId: card.id, agentId: agent.id });
      const head = 'a'.repeat(40);
      recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind,
        mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
        sources: ['card-text'], promptDelivery: 'argv',
        git: { scope: 'project', head, dirty: false, checkedAt: new Date().toISOString() } });
      const signals = new Set<AbortSignal>();
      const calls: string[] = [];
      let release = (_result: string) => {};
      const captured = await recordSessionGitResult(store, session.id, root, {
        deadlineMs: reason === 'parallel timeout' ? 100 : undefined,
        command: async (_, [name], signal) => {
          calls.push(name!);
          signals.add(signal);
          switch (name) {
            case 'rev-parse': return reason === 'clean with same-head changes' ? head : 'b'.repeat(40);
            case 'cat-file': return 'commit';
            case 'merge-base': return reason === 'unrelated' ? null : '';
            case 'diff': return 'edited.txt\0';
            case 'ls-files': return reason === 'clean with untracked files' ? 'new.txt\0' : '';
            case 'status': return reason === 'parallel timeout' ? new Promise<string>(resolve => { release = resolve; }) : '';
            default: return null;
          }
        },
      });
      expect(captured).toBe(false);
      // All questions of one look share its deadline. Only when time ran out is there another look.
      expect(signals.size).toBe(reason === 'parallel timeout' ? 3 : 1);
      if (reason === 'unrelated') {
        expect(calls).toContain('merge-base');
        expect(calls).not.toContain('diff');
      } else {
        expect(calls).toEqual(expect.arrayContaining(['diff', 'ls-files', 'status']));
      }
      if (reason === 'parallel timeout') {
        expect([...signals].every(signal => signal.aborted)).toBe(true);
        release(' M edited.txt');
        await new Promise<void>(resolveRead => setImmediate(resolveRead));
      }
      expect(sessionRunEvidence(store, { projectId: project.id, sessionId: session.id }).gitResult).toBeNull();
    } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
  },
);

it('bounds all Git result commands by one deadline without blocking the event loop', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-timeout-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'No Git response' });
    const agent = store.agents()[0]!;
    const session = store.createSession({ cardId: card.id, agentId: agent.id });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind,
      mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      sources: ['card-text'], promptDelivery: 'argv',
      git: { scope: 'project', head: 'a'.repeat(40), dirty: false, checkedAt: new Date().toISOString() } });
    let ticked = false;
    const pending = recordSessionGitResult(store, session.id, root, { deadlineMs: 30,
      command: async () => new Promise<string | null>(() => undefined) });
    await new Promise<void>((resolveTick) => setImmediate(() => { ticked = true; resolveTick(); }));
    expect(ticked).toBe(true);
    expect(await pending).toBe(false);
    expect(sessionRunEvidence(store, { projectId: project.id, sessionId: session.id }).gitResult).toBeNull();
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
});

it('records the finished work when Git answers slowly on a busy computer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-busy-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    git('init', '-q');
    writeFileSync(join(root, '.gitignore'), 'studio.sqlite*\n');
    git('add', '.gitignore');
    git('-c', 'user.name=Example', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Baseline');
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Four agents at once' });
    const agent = store.agents()[0]!;
    const session = store.createSession({ cardId: card.id, agentId: agent.id });
    const launch = captureRunGit(root, 'project');
    expect(launch.dirty, 'expected clean baseline before the simulated slow exit').toBe(false);
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind,
      mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      sources: ['card-text'], promptDelivery: 'argv', git: launch });
    writeFileSync(join(root, 'offen.mjs'), 'one\ntwo\n');
    git('add', 'offen.mjs');
    git('-c', 'user.name=Example', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Finished work');
    store.finishSession(session.id, 'exited', 0);
    const captured = await recordSessionGitResult(store, session.id, root, { command: async (cwd, args, signal) => {
      await new Promise(done => setTimeout(done, 900));
      // Real result scans overlap independent Git calls and share their cancellation signal.
      return new Promise<string | null>(resolveCommand => {
        execFile('git', args, { cwd, encoding: 'utf8', windowsHide: true, signal },
          (error, stdout) => resolveCommand(error ? null : stdout));
      });
    } });
    expect(captured).toBe(true);
    expect(sessionRunEvidence(store, { projectId: project.id, sessionId: session.id }).gitResult)
      .toMatchObject({ fileCount: 1, files: ['offen.mjs'], git: { head: git('rev-parse', 'HEAD').trim(), dirty: false } });
    expect(store.usageSessions({ projectId: project.id, since: new Date(Date.now() - 3_600_000).toISOString() }).sessions.find(run => run.id === session.id)?.changes).toMatchObject({ files: 1, added: 2, removed: 0 });
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
});

it('asks Git once more when the time ran out, so a finished run does not lose its result', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-again-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic', path: root }), agent = store.agents()[0]!;
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Reviewer on a busy computer' });
    const session = store.createSession({ cardId: card.id, agentId: agent.id }), head = 'a'.repeat(40);
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      sources: ['card-text'], promptDelivery: 'argv', git: { scope: 'project', head, dirty: false, checkedAt: new Date().toISOString() } });
    const signals: AbortSignal[] = [];
    const captured = await recordSessionGitResult(store, session.id, root, { deadlineMs: 200, command: async (_, [name], signal) => {
      if (!signals.includes(signal)) signals.push(signal);
      // The first look gets no answer in time.
      if (signals.length === 1) return new Promise<string | null>(() => undefined);
      return name === 'rev-parse' ? head : name === 'cat-file' ? 'commit' : '';
    } });
    expect(captured).toBe(true);
    expect(signals.map(signal => signal.aborted)).toEqual([true, false]);
    expect(sessionRunEvidence(store, { projectId: project.id, sessionId: session.id }).gitResult).toMatchObject({ fileCount: 0, git: { head, dirty: false } });
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
});

it('emits terminal state before Git evidence and advances a same-checkout follow-on once after the bounded result', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-order-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let runner: SessionRunner | null = null;
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Follow-on' });
    const otherCard = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Another card, same checkout' });
    const agent = store.saveAgent({ name: 'Quick process', kind: 'custom', command: process.execPath,
      args: ['-e', "console.log('done')"], model: null, enabled: true });
    const events: SessionEvent[] = [];
    let releaseFirst: ((saved: boolean) => void) | null = null;
    let completionCount = 0;
    let secondId: string | null = null;
    const recorder = vi.fn((_store: StudioStore, _id: string, _cwd: string) => {
      if (recorder.mock.calls.length === 1) return new Promise<boolean>((resolveResult) => { releaseFirst = resolveResult; });
      return Promise.resolve(false);
    });
    runner = new SessionRunner(store, (event) => events.push(event), () => {
      completionCount += 1;
      if (!secondId) secondId = runner!.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }).id;
    }, null, null, recorder);
    const first = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    for (let attempt = 0; attempt < 120 && !releaseFirst; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(releaseFirst).not.toBeNull();
    expect(store.session(first.id).state).toBe('exited');
    expect(events.some((event) => event.sessionId === first.id && event.type === 'state')).toBe(true);
    expect(completionCount).toBe(0);
    expect(secondId).toBeNull();
    expect(() => runner!.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }))
      .toThrow('Git-Ergebnisaufnahme');
    expect(() => runner!.start({ cardId: otherCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }))
      .toThrow('Git-Ergebnisaufnahme');
    releaseFirst!(true);
    for (let attempt = 0; attempt < 120 && completionCount < 2; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(completionCount).toBe(2);
    expect(secondId).not.toBeNull();
    const firstEvents = events.filter((event) => event.sessionId === first.id).map((event) => event.type);
    expect(firstEvents.indexOf('state')).toBeLessThan(firstEvents.indexOf('evidence'));
    expect(recorder).toHaveBeenCalledTimes(2);
    const independentCardRun = runner.start({ cardId: otherCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    for (let attempt = 0; attempt < 120 && store.session(independentCardRun.id).state === 'running'; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(store.session(independentCardRun.id).state).toBe('exited');
  } finally { runner?.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
}, 15_000);

it('shares a pending capture gate across Git root and nested project paths, then releases both', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-root-gate-'));
  const nested = join(root, 'packages', 'web');
  mkdirSync(nested, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let store: StudioStore | null = null;
  let runner: SessionRunner | null = null;
  try {
    git('init', '-q');
    writeFileSync(join(root, '.gitignore'), 'studio.sqlite*\n');
    writeFileSync(join(nested, 'index.txt'), 'synthetic');
    git('add', '.');
    git('-c', 'user.name=Acceptance Test', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Baseline');
    store = new StudioStore(join(root, 'studio.sqlite'));
    const rootProject = store.createProject({ name: 'Root', path: root });
    const nestedProject = store.createProject({ name: 'Nested', path: nested });
    const rootCard = store.createCard({ projectId: rootProject.id,
      columnId: store.snapshot(rootProject.id).columns[0]!.id, title: 'Root run' });
    const nestedCard = store.createCard({ projectId: nestedProject.id,
      columnId: store.snapshot(nestedProject.id).columns[0]!.id, title: 'Nested run' });
    const agent = store.saveAgent({ name: 'Quick process', kind: 'custom', command: process.execPath,
      args: ['-e', "console.log('done')"], model: null, enabled: true });
    let releaseRoot: ((saved: boolean) => void) | null = null;
    const completed: string[] = [];
    const recorder = vi.fn((_store: StudioStore, _id: string, _cwd: string) => {
      if (recorder.mock.calls.length === 1) return new Promise<boolean>((resolveResult) => { releaseRoot = resolveResult; });
      return Promise.resolve(false);
    });
    runner = new SessionRunner(store, () => undefined, (session) => completed.push(session.id), null, null, recorder);
    const rootRun = runner.start({ cardId: rootCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    for (let attempt = 0; attempt < 120 && !releaseRoot; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(releaseRoot).not.toBeNull();
    expect(store.session(rootRun.id).state).toBe('exited');
    expect(() => runner!.start({ cardId: nestedCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }))
      .toThrow('Git-Ergebnisaufnahme');
    expect(completed).toHaveLength(0);
    releaseRoot!(false);
    for (let attempt = 0; attempt < 120 && completed.length === 0; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(completed).toEqual([rootRun.id]);
    const nestedRun = runner.start({ cardId: nestedCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    for (let attempt = 0; attempt < 120 && store.session(nestedRun.id).state === 'running'; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(store.session(nestedRun.id).state).toBe('exited');
  } finally {
    runner?.dispose(); if (store?.db.open) store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}, 15_000);

it('keeps a manual stop immediate and emits no late evidence after runner disposal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-stop-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let runner: SessionRunner | null = null;
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Stop' });
    const agent = store.saveAgent({ name: 'Idle process', kind: 'custom', command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const events: SessionEvent[] = [];
    const onFinished = vi.fn();
    let releaseResult: ((saved: boolean) => void) | null = null;
    runner = new SessionRunner(store, (event) => events.push(event), onFinished, null, null,
      () => new Promise<boolean>((resolveResult) => { releaseResult = resolveResult; }));
    const run = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'interactive', useWorktree: false });
    runner.stop(run.id);
    expect(store.session(run.id).state).toBe('stopped');
    expect(events.some((event) => event.sessionId === run.id && event.type === 'state' && event.state === 'stopped')).toBe(true);
    const restart = () => runner!.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    expect(restart).toThrow(runner.hasLiveProcess(run.id) ? 'Stopp angefordert' : 'Git-Ergebnisaufnahme');
    await vi.waitFor(() => expect(releaseResult).not.toBeNull(), { timeout: 5_000, interval: 25 });
    expect(runner.hasLiveProcess(run.id)).toBe(false);
    expect(restart).toThrow('Git-Ergebnisaufnahme');
    expect(onFinished).not.toHaveBeenCalled();
    runner.dispose();
    releaseResult!(true);
    await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(events.some((event) => event.sessionId === run.id && event.type === 'evidence')).toBe(false);
    expect(onFinished).not.toHaveBeenCalled();
  } finally { runner?.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
}, 10_000);
